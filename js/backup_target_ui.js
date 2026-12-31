/*
 * 역할 구분:
 * - 성격: 플랫폼(UI) 연결 — 백업 덮어쓰기 파일(핸들) 보관, 안내 줄, 기존 파일보다 훨씬 작은 백업의 덮어쓰기 확인창
 * - 주 책임: core/js/backup_target_common.js에 브라우저 기능(파일 선택창, IndexedDB)을 연결한다
 * - DOM 직접 접근: 있음(백업 버튼 아래 안내 줄)
 * - 백업을 실제로 만드는 쪽은 js/backup_restore.js(기본)와 js/backup_refs.js(참고자료 포함)다.
 */

(function () {
  "use strict";

  const App = window.App;
  if (!App || !App.BackupTarget || !App.BackupTarget.create) return;

  // ── 핸들 보관: 백업 파일 핸들은 학습 데이터와 별도 DB에 둔다(백업/복원이 건드리지 않는다) ──
  let _dbPromise = null;
  function openDb() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve, reject) => {
      const req = window.indexedDB.open(App.StorageKeys.BACKUP_TARGET_DB, 1);
      req.onupgradeneeded = (e) => { if (!e.target.result.objectStoreNames.contains('h')) e.target.result.createObjectStore('h'); };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = (e) => reject(e.target.error);
    });
    _dbPromise.catch(() => { _dbPromise = null; });
    return _dbPromise;
  }
  async function idb(mode, fn) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('h', mode);
      let out;
      tx.oncomplete = () => resolve(out);
      tx.onerror = tx.onabort = (e) => reject(e.target.error);
      out = fn(tx.objectStore('h'));
    });
  }
  const load = async (kind) => {
    const box = await idb('readonly', (st) => { const b = {}; st.get(kind).onsuccess = (e) => { b.v = e.target.result; }; return b; });
    return box.v || null;
  };
  const save = (kind, handle) => idb('readwrite', (st) => { st.put(handle, kind); });
  const forget = (kind) => idb('readwrite', (st) => { st.delete(kind); });
  // "선택창을 닫았다"는 표시는 동기로 읽어야 해서 메모리에도 둔다(처음엔 DB에서 불러온다).
  let _declined = false;
  idb('readonly', (st) => { const b = {}; st.get('__declined').onsuccess = (e) => { _declined = !!e.target.result; }; return b; }).catch(() => { /* 기본값 false */ });
  function setDeclined(v) { _declined = !!v; idb('readwrite', (st) => { st.put(!!v, '__declined'); }).catch(() => { /* 다음 실행엔 다시 물어도 된다 */ }); }

  const MB = (n) => (n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0);

  const instance = App.BackupTarget.create({
    picker: typeof window.showSaveFilePicker === 'function' ? window.showSaveFilePicker.bind(window) : null,
    load, save, forget,
    declined: () => _declined, setDeclined,
    confirmShrink: (oldBytes, newBytes) => App.UI.confirmAction(App.I18N.pick(`새 백업(${MB(newBytes)}MB)이 지금 파일(${MB(oldBytes)}MB)보다 훨씬 작아요. 이 기기에 데이터가 비어 있는 건 아닌지 확인해 주세요.\n\n그래도 덮어쓸까요?`, `The new backup (${MB(newBytes)} MB) is much smaller than the existing file (${MB(oldBytes)} MB). Make sure this device is not missing data.\n\nOverwrite anyway?`), { okLabel: App.I18N.pick('덮어쓰기', 'Overwrite') }),
    download: (name, parts, mime) => App.UI.downloadFile(name, parts, mime)
  });
  App.BackupTarget.instance = instance;

  // 백업 종류별 파일 선택창 설정
  App.BackupTarget.options = function (kind) {
    if (kind === 'refs' || kind === 'full') {
      const gz = App.BackupStream && App.BackupStream.canCompress();
      const base = kind === 'refs' ? 'backup_ws_mobile_refs.ndjson' : 'backup_ws_mobile.ndjson';
      return { suggestedName: gz ? base + '.gz' : base, types: [{ description: 'Backup', accept: gz ? { 'application/gzip': ['.gz'] } : { 'application/x-ndjson': ['.ndjson'] } }] };
    }
    return { suggestedName: 'backup_ws_mobile.json', types: [{ description: 'Backup', accept: { 'application/json': ['.json'] } }] };
  };

  // 백업 버튼을 누른 즉시 부른다(파일 선택창/권한은 클릭 직후에만 열린다). 못 쓰면 null → 일반 다운로드.
  App.BackupTarget.acquire = function (kind) {
    const o = App.BackupTarget.options(kind);
    return instance.acquire(kind, o.suggestedName, o.types).catch((e) => { console.warn('[backup_target_ui.js]', e); return null; });
  };

  // 저장한 뒤 결과를 알린다.
  App.BackupTarget.deliver = async function ({ handle, kind, parts, name, mime }) {
    const how = await instance.deliver({ handle, kind, parts, name, mime });
    const toast = App.UI && App.UI.showToast;
    if (toast && how === 'overwritten') toast(App.I18N.pick('💾 이전 백업 파일에 덮어썼어요', '💾 Overwrote the previous backup file'), 3500);
    if (toast && how === 'cancelled') toast(App.I18N.pick('백업을 취소했어요(기존 파일 그대로)', 'Backup canceled (existing file kept)'), 3500);
    return how;
  };

  // ── 안내 줄: 지원하면 덮어쓰기 안내 + 위치 바꾸기, 미지원이면 직접 지우라는 안내 ──
  // 문구를 그 순간의 UI 언어로 채우므로, 언어를 바꾸면 mobile_i18n_apply.js의
  // updateUILanguage가 App.UI.renderBackupTargetInfo()로 다시 그린다.
  function renderBackupTargetInfo() {
    const infoEl = document.getElementById('backupTargetInfo');
    if (!infoEl) return;
    if (instance.supported()) {
      infoEl.textContent = '';
      const note = document.createElement('span');
      note.textContent = App.I18N.pick('처음 한 번 저장 위치를 정하면, 다음부터 같은 파일에 덮어써서 백업이 쌓이지 않아요. ', 'Pick a file once; later backups overwrite it so they do not pile up. ');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option-btn backup-change-btn';
      // 안내문 끝에 붙여 두면 줄바꿈 위치에 따라 버튼이 윗줄에 바짝 붙어 보인다 — 자기 줄로 내리고 저장소 점검 버튼과 같은 크기로.
      btn.textContent = App.I18N.pick('위치 바꾸기', 'Change location');
      btn.addEventListener('click', async () => {
        await Promise.all([forget('full'), forget('refs')]).catch(() => { /* 없으면 그만 */ });
        setDeclined(false);
        if (App.UI.showToast) App.UI.showToast(App.I18N.pick('다음 백업 때 저장 위치를 다시 물어봐요', 'You will be asked for a location on the next backup'), 3000);
      });
      infoEl.append(note, btn);
    } else {
      infoEl.textContent = App.I18N.pick('이 기기에서는 이전 백업 파일을 직접 지워 주세요(브라우저가 앱에서 파일을 지우는 걸 허용하지 않아요).', 'On this device, please delete old backup files yourself (browsers do not let apps delete files).');
    }
  }
  renderBackupTargetInfo();
  App.UI = App.UI || {};
  App.UI.renderBackupTargetInfo = renderBackupTargetInfo;
})();
