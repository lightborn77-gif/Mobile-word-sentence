/* =========================================================
 * 전체 백업/복원 (backup_restore.js)
 *
 * Storage.keys()로 나열한 모든 키를 값 그대로 내보내고 원본 문자열 그대로 복원한다. 필드를 하나하나 알
 * 필요가 없어서 새 설정/데이터가 생겨도 자동으로 포함된다. 기본 백업 파일은 압축 + 한 줄씩 형식(v2,
 * js/backup_refs.js)이고, 이 파일의 JSON 하나 형식(v1)은 그 모듈을 못 쓸 때의 예비 경로와 옛 v1 복원용이다.
 *
 * ⚠️ 복원은 현재 브라우저 데이터를 전부 지우고 백업 내용으로 "완전히 교체"한다(병합 아님). 여러 기기의 기록을
 * 합치는 용도가 아니라, 데이터를 다른 브라우저/기기로 옮기거나 초기화 전에 보관하는 용도다.
 * 그래서 지우기 직전에 현재 데이터를 backup_before_restore_날짜.json으로 내려받아 둔다(saveBeforeRestore).
 * ========================================================= */

(function () {
  'use strict';

  // ⚠️ window.Storage가 아닌 App.Storage로 참조한다 — 저장소는 App.Storage뿐이고
  // (core/js/storage_common.js 참고), window.Storage는 브라우저 내장 Storage
  // 생성자를 가리는 전역이라 instanceof Storage 같은 코드와 혼동하기 쉽다.
  // 프로젝트 전체가 App.Storage로 통일돼 있다.
  function _storage() {
    return window.App && window.App.Storage;
  }

  const LAST_BACKUP_KEY = App.StorageKeys.LAST_BACKUP_AT;
  const REMIND_SHOWN_KEY = App.StorageKeys.BACKUP_REMIND_SHOWN_ON;
  const REMIND_DAYS_KEY = App.StorageKeys.BACKUP_REMIND_DAYS; // 알림 간격(일), 0=끄기. 전체 백업에도 자동으로 들어간다.

  async function backupAllData() {
    const Storage = _storage();
    if (!Storage || typeof Storage.keys !== 'function') {
      App.UI.notify(App.I18N.t('backupUnavailable', '백업 기능을 사용할 수 없습니다.'));
      return;
    }

    // 덮어쓸 백업 파일(PC 크롬/엣지: 처음 한 번 고르면 이후 같은 파일에 덮어써서 백업이 안 쌓인다)을 "지금" 확보한다 — 파일 선택창과
    // 권한 요청은 버튼을 누른 직후 몇 초 안에만 열리는데, 아래에서 데이터를 읽는 데 오래 걸릴 수 있기 때문이다. 못 쓰면 null → 일반 다운로드.
    const includeRefs = !!(window.App.BackupRefs && window.App.BackupRefs.includeChecked());
    const target = (window.App.BackupTarget && window.App.BackupTarget.acquire) ? await window.App.BackupTarget.acquire(includeRefs ? 'refs' : 'full') : null;

    // ⚠️ Storage.ready(IndexedDB 최초 로드)를 반드시 기다린다 — 안 그러면 부팅
    // 직후(예: 새로고침 직후 바로 메뉴를 열어 백업) _cache가 아직 비어있어
    // Storage.keys()가 빈 배열을 반환하고 내용이 텅 빈 백업 파일이 만들어진다.
    if (Storage.ready && typeof Storage.ready.then === 'function') {
      await Storage.ready;
    }

    // 지연 저장(saveLocalSoon)이 대기 중이면 먼저 반영해야 마지막 판정이 백업에 들어간다.
    if (window.App.Data && window.App.Data.flushPendingSave) window.App.Data.flushPendingSave();

    // 백업 날짜를 "파일에 담기기 전에" 기록한다 — 그래야 이 파일로 복원한 기기에도 같은 날짜가
    // 들어가, 복원 직후 "백업한 지 오래됐다"는 알림이 엉뚱하게 뜨지 않는다(알림: 아래 _remindIfStale).
    // 취소되거나 실패하면 되돌린다 — 안 그러면 백업이 없는데도 그만큼 알림이 안 뜬다.
    const prevBackupAt = Storage.get(LAST_BACKUP_KEY, null);
    Storage.set(LAST_BACKUP_KEY, new Date().toISOString());

    const how = await _writeBackup(Storage, target, includeRefs).catch((e) => {
      console.warn('[backup_restore.js]', e);
      if (App.UI.showToast) App.UI.showToast(App.I18N.pick('백업을 만들지 못했어요. 다시 시도해 주세요.', 'Could not create the backup. Please try again.'), 4000);
      return 'failed';
    });
    if (how === 'cancelled' || how === 'failed') {
      if (prevBackupAt === null) Storage.del(LAST_BACKUP_KEY); else Storage.set(LAST_BACKUP_KEY, prevBackupAt);
      return;
    }
    if (window.App.UI.closePopup) window.App.UI.closePopup('menuPopup');
  }

  // v1 파일을 이루는 조각들. empty=담을 키가 하나도 없음.
  async function _v1Parts(Storage, excludedRefs) {
    const parts = [`{"app":"ws_mobile_typing_practice","backupVersion":1,"savedAt":${JSON.stringify(new Date().toISOString())},"excludedRefs":${JSON.stringify(excludedRefs)},"data":{`];
    let first = true;
    for (const k of Storage.keys()) {
      const v = (typeof Storage.getRawAsync === 'function') ? await Storage.getRawAsync(k, null) : Storage.getRaw(k, null);
      if (v === null) continue;
      parts.push((first ? '' : ',') + JSON.stringify(k) + ':' + JSON.stringify(v));
      first = false;
    }
    parts.push('}}');
    return { parts, empty: first };
  }

  // 반환: BackupTarget.deliver의 결과('overwritten' | 'download' | 'download-fallback' | 'cancelled').
  async function _writeBackup(Storage, target, includeRefs) {
    // 백업은 압축 + 한 줄씩 형식(v2, js/backup_refs.js)으로 만든다. "참고자료 포함"이 체크돼 있으면 참고자료도 담는다.
    // 아래 v1(압축 없는 JSON 하나)은 그 모듈을 못 쓸 때만 쓰는 예비 경로다(복원은 옛 v1 파일도 계속 읽는다).
    if (window.App.BackupRefs && window.App.BackupRefs.backup) {
      return window.App.BackupRefs.backup(target, includeRefs);
    }
    // 참고자료는 따로 저장된 별도 DB라 이 파일에는 안 들어간다. 대신 "어떤 참고자료가 있었는지"만 적어 두어, 복원할 때
    // "참고자료는 다시 불러와야 한다"고 정확히 안내할 수 있게 한다(옛 복원 코드는 모르는 키라 무시한다).
    let excludedRefs = [];
    try { excludedRefs = (await window.App.RefStore.db.listRefs()).map((m) => ({ name: m.name, count: m.count })); } catch (e) {
      console.warn('[backup_restore.js]', e);
      // 빈 목록으로 두면 복원 때 "참고자료가 있었다"는 안내가 조용히 빠진다 — 백업은 계속하되 사용자에게 알린다.
      if (window.App.UI && window.App.UI.showToast) window.App.UI.showToast(window.App.I18N.pick('참고자료 목록을 읽지 못해 백업 파일에 참고자료 정보가 빠졌어요.', 'Could not read the reference list, so the backup file lacks reference info.'), 6000);
    }

    // 파일 내용을 "{머리, 키:값 조각들..., 꼬리}"로 조각조각 만들어 Blob으로 넘긴다. 전부를 하나의 객체/문자열로
    // 모으면 데이터 크기의 2~3배가 메모리에 동시에 올라가, 수십~수백 MB에서 폰 탭이 죽는다.
    // 이렇게 하면 한 번에 메모리에 있는 건 "지금 읽은 값 하나"뿐이다.
    // 결과는 {app, backupVersion, savedAt, excludedRefs, data} 객체를 JSON.stringify한 것과 같은 JSON이라 복원 쪽은 그대로다.
    // cold 키(리스트 본문/진행기록)는 메모리에 없어서 하나씩 디스크에서 읽는다(getRawAsync는 hot도 읽는다).
    const parts = (await _v1Parts(Storage, excludedRefs)).parts;

    const dateStr = App.Time.localDateKey();   // savedAt(UTC)을 자르면 한국 오전 9시 전 백업에 전날 날짜가 붙는다
    const blob = new Blob(parts, { type: 'application/json' });
    if (window.App.BackupTarget && window.App.BackupTarget.deliver) {
      return window.App.BackupTarget.deliver({ handle: null, kind: 'plain', parts: blob, name: `backup_${dateStr}.json`, mime: 'application/json' });
    }
    App.UI.downloadFile(`backup_${dateStr}.json`, [blob], 'application/json');
    return 'download';
  }

  // 복원은 기존 데이터를 지우고 채우는 방식이라 중간에 실패하면(저장 공간 부족 등) 원래 데이터가 사라진다.
  // 지우기 직전에 현재 데이터를 v1 형식 파일로 내려받아 둔다(이 파일도 복원에 그대로 쓸 수 있다). 덮어쓸 파일을 고르는 BackupTarget은
  // 일부러 안 쓴다 — 지금 복원하려는 그 백업 파일을 덮어쓸 수 있다. 참고자료는 따로 저장된 DB라 담지 않는다.
  async function saveBeforeRestore() {
    const Storage = _storage();
    if (Storage.ready && typeof Storage.ready.then === 'function') await Storage.ready;
    if (window.App.Data && window.App.Data.flushPendingSave) window.App.Data.flushPendingSave();
    const { parts, empty } = await _v1Parts(Storage, []);
    if (!empty) App.UI.downloadFile(`backup_before_restore_${App.Time.localDateKey()}.json`, [new Blob(parts, { type: 'application/json' })], 'application/json');
  }

  // 복원 확인 직후 부른다. 자동 백업이 안 됐으면 그래도 계속할지 한 번 더 묻는다.
  async function confirmAfterAutoBackup() {
    const saved = await saveBeforeRestore().then(() => true, (e) => { console.warn('[backup_restore.js]', e); return false; });
    if (saved) return true;
    return App.UI.confirmAction(App.I18N.pick('복원 전 현재 데이터를 자동으로 저장하지 못했어요. 그래도 복원할까요?', 'Could not save a safety copy of the current data. Restore anyway?'), { okLabel: App.I18N.pick('그래도 복원', 'Restore anyway') });
  }

  // 파일 앞부분으로 형식을 가려, 참고자료 포함 백업(v2)은 js/backup_refs.js가 스트림으로 복원하고 기존 JSON(v1)은 아래 그대로 간다.
  async function restoreAllData(input) {
    const file = input.files[0];
    if (!file) return;
    // 다른 탭이 저장 권한을 가진 탭(읽기 전용)에서는 복원이 저장소 쓰기에서 막혀 "잘못된 백업 파일"로 잘못 안내된다 — 먼저 사실대로 알린다.
    const Storage = _storage();
    if (Storage && Storage.isReadOnly && Storage.isReadOnly()) {
      App.UI.notify(App.I18N.pick('이 앱이 다른 탭에서 열려 있어서 이 탭에서는 복원할 수 없어요. 위 배너의 "이 탭에서 사용"을 누른 뒤 다시 복원해 주세요.',
        'This app is open in another tab, so restoring is blocked here. Tap "Use in this tab" on the banner, then restore again.'));
      input.value = '';
      return;
    }
    if (window.App.BackupRefs) {
      let kind = 'v1';
      try { kind = await window.App.BackupRefs.sniff(file); } catch (e) { console.warn('[backup_restore.js]', e); }
      if (kind === 'v2') { await window.App.BackupRefs.restore(file, input); return; }
    }
    restoreV1Backup(input);
  }

  function restoreV1Backup(input) {
    const Storage = _storage();
    const file = input.files[0];
    if (!file) return;

    const _t = App.I18N.bundle();

    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const payload = JSON.parse(e.target.result);
        if (!payload || typeof payload.data !== 'object' || !payload.data) {
          throw new Error('invalid backup structure');
        }
        // app/backupVersion을 확인하지 않으면, data 객체만 있으면 이 앱이 만든
        // 백업이 아닌(또는 나중에 포맷이 바뀐) JSON도 그대로 통과해 Storage.clear()로
        // 기존 데이터를 지운 뒤 엉뚱한 내용을 채워 넣는다.
        if (payload.app !== 'ws_mobile_typing_practice' || payload.backupVersion !== 1) {
          throw new Error('unsupported backup app/version');
        }
        // Storage.setRaw()가 String(value)로 강제 변환하므로, 문자열이 아닌 값이
        // 섞여 있으면 에러 없이 "[object Object]" 같은 문자열로 조용히 깨져
        // 저장된다 — 저장 전에 값 타입을 검증해 그런 백업은 거부한다.
        for (const k of Object.keys(payload.data)) {
          if (typeof payload.data[k] !== 'string') {
            throw new Error('invalid backup value for key: ' + k);
          }
        }

        let confirmMsg = _t.restoreConfirm
          || '백업 파일로 복원하면 현재 기기의 모든 데이터(단어장, 학습기록, 설정 등)가 백업 시점 내용으로 완전히 교체됩니다. 계속할까요?';
        // 이 파일에는 참고자료가 없다는 걸 먼저 알린다 — 백업할 때 참고자료가 있었거나(excludedRefs) 이 기기에 지금 참고자료가 있을 때만(안 쓰는 사람에겐 군더더기).
        const excluded = Array.isArray(payload.excludedRefs) ? payload.excludedRefs : [];
        let deviceHasRefs = false;
        try { deviceHasRefs = (await window.App.RefStore.db.listRefs()).length > 0; } catch (e) {
          deviceHasRefs = true;   // 못 읽은 것을 "없음"으로 치면 안내가 빠진다 — 있을 수 있다고 보고 안내한다
          console.warn('[backup_restore.js]', e);
        }
        if (window.App.BackupRefs && (excluded.length > 0 || deviceHasRefs)) {
          confirmMsg += '\n\n' + window.App.BackupRefs.refsNoticeText([]);
          if (excluded.length > 0) confirmMsg += '\n(' + excluded.map((m) => m.name).join(', ') + ')';
        }
        if (!(await App.UI.confirmAction(confirmMsg, { okLabel: App.I18N.pick('복원', 'Restore') })) || !(await confirmAfterAutoBackup())) {
          input.value = '';
          return;
        }

        // 카드 학습 직후 800ms 디바운스 중(js/render_stats.js의 _logStudyFlushTimer)에
        // 복원이 끝나면, 곧이은 location.reload()가 pagehide를 발생시켜
        // _flushStudyLog()가 복원 전 메모리 studyLog로 방금 복원한 값을 덮어쓸
        // 수 있다 — 복원 시작을 알려 그 flush를 건너뛰게 한다.
        window.App.Backup = window.App.Backup || {};
        window.App.Backup.restoreInProgress = true;

        // 기존 데이터를 전부 지우고 백업 내용으로 교체한다(병합 아님).
        // clear+put을 트랜잭션 하나로 묶어 완료를 기다리는 restoreAll을 우선 쓴다.
        // (구버전 Storage 호환용 폴백만 개별 호출 유지 — 완료 보장 없음)
        if (typeof Storage.restoreAll === 'function') {
          await Storage.restoreAll(payload.data);
        } else {
          if (typeof Storage.clear === 'function') Storage.clear();
          Object.keys(payload.data).forEach(k => {
            Storage.setRaw(k, payload.data[k]);
          });
        }

        await App.UI.notify(_t.restoreDone || '복원이 완료되었습니다. 앱을 새로고침합니다.');
        location.reload();
      } catch (err) {
        console.warn('[backup_restore.js]', err);
        App.UI.notify(_t.restoreFailed || '잘못된 백업 파일입니다.');
        // 복원 실패 시 reload로 이어지지 않으므로, 이후 정상적인 studyLog flush가
        // 계속 막히지 않도록 플래그를 되돌린다.
        window.App.Backup.restoreInProgress = false;
      } finally {
        input.value = '';
      }
    };
    // 읽기 실패는 onload로 오지 않는다 — 안 달면 아무 안내 없이 끝나 복원된 줄 알 수 있다.
    reader.onerror = () => {
      console.warn('[backup_restore.js]', reader.error);
      App.UI.notify(_t.fileReadError || '파일 읽기 실패');
      input.value = '';
    };
    reader.readAsText(file);
  }

  // 앱을 켠 뒤 저장소가 준비되면, 마지막 백업이 오래됐을 때 토스트 한 줄로 알려 준다(하루 한 번).
  // 파일을 만들거나 지우지는 않는다 — 판단 규칙은 core/js/backup_reminder_common.js.
  async function _remindIfStale() {
    const Storage = _storage();
    const BR = window.App && window.App.BackupReminder;
    if (!Storage || !BR) return;
    try {
      await Storage.ready;
      const hasData = Storage.keys().some(k => k.startsWith(App.StorageKeys.MEM_PREFIX) || k.startsWith(App.StorageKeys.SAVED_LIST_PREFIX));
      const r = BR.check({
        lastBackupAt: Storage.get(LAST_BACKUP_KEY, null),
        shownOn: Storage.get(REMIND_SHOWN_KEY, null),
        intervalDays: Storage.get(REMIND_DAYS_KEY, null),
        hasData
      });
      if (!r.remind) return;
      Storage.set(REMIND_SHOWN_KEY, BR.localDateKey(Date.now()));
      const _t = App.I18N.bundle();
      const msg = r.days === null
        ? (_t.backupReminderNever || '💾 아직 백업한 적이 없습니다 · 탭하면 바로 백업')
        : (_t.backupReminderDays || '💾 마지막 백업이 {n}일 전입니다 · 탭하면 바로 백업').replace('{n}', r.days);
      // 토스트를 탭하면 메뉴를 열 필요 없이 바로 백업한다(알림이 시작할 때만 뜨므로 그 자리에서 해결).
      if (window.App.UI && window.App.UI.showToast) window.App.UI.showToast(msg, 8000, backupAllData);
    } catch (err) {
      console.warn('[backup_restore.js]', err);
    }
  }
  // 메뉴의 "백업 알림 간격" 선택칸: 저장된 값을 보여 주고, 바꾸면 바로 저장한다(알림 판단은 _remindIfStale).
  function _remindSelect() { return document.getElementById('backupRemindSelect'); }
  function syncBackupRemindSelect() {
    const sel = _remindSelect();
    const Storage = _storage();
    if (!sel || !Storage) return;
    // 옵션 글자는 <option> 안에서 lang 토글 span을 못 쓰므로 UI 언어에 맞춰 JS로 채운다.
    Array.prototype.forEach.call(sel.options, (o) => {
      o.textContent = o.value === '0' ? App.I18N.pick('끄기', 'Off') : App.I18N.pick(o.value + '일마다', 'Every ' + o.value + (o.value === '1' ? ' day' : ' days'));
    });
    const saved = Storage.get(REMIND_DAYS_KEY, null);
    const cur = (saved === null || saved === undefined || saved === '') ? String(window.App.BackupReminder.INTERVAL_DAYS) : String(saved);
    sel.value = Array.prototype.some.call(sel.options, (o) => o.value === cur) ? cur : String(window.App.BackupReminder.INTERVAL_DAYS);
  }
  function setBackupRemindDays() {
    const sel = _remindSelect();
    const Storage = _storage();
    if (!sel || !Storage) return;
    Storage.set(REMIND_DAYS_KEY, Number(sel.value));
  }
  // 저장소가 준비돼야 저장된 값을 읽을 수 있다(앱 시작 직후에는 메모리 캐시가 비어 있을 수 있음).
  (async () => {
    try { const S = _storage(); if (S) await S.ready; } catch { /* 아래 sync가 기본값을 보여 줌 */ }
    syncBackupRemindSelect();
  })();

  // 브라우저의 "저장 보호"(storage.persist) 허락 여부를 백업 영역에 보여 준다. 꺼져 있으면 저장 공간이
  // 모자랄 때 브라우저가 기록을 지울 수 있어서, 사용자가 백업의 필요성을 알아차리게 하려는 것이다.
  // 요청 자체는 core/js/storage_common.js가 시작 시 한 번 한다(여기서는 결과만 읽는다).
  async function syncStorageProtectStatus() {
    const el = document.getElementById('storageProtectStatus');
    const Storage = _storage();
    if (!el || !Storage || typeof Storage.getPersistState !== 'function') return;
    try { await Storage.persistReady; } catch { /* 상태는 아래에서 'unknown'으로 보임 */ }
    const state = Storage.getPersistState();
    el.textContent = state === 'granted' ? App.I18N.t('storageProtectOn', '🛡️ 저장 보호: 켜짐')
      : state === 'denied' ? App.I18N.t('storageProtectOff', '⚠️ 저장 보호: 꺼짐')
      : App.I18N.t('storageProtectUnknown', '저장 보호 상태를 확인할 수 없습니다.');
  }
  syncStorageProtectStatus();

  // 부팅 직후 다른 시작 안내/복원과 겹치지 않게 잠깐 늦춘다.
  setTimeout(_remindIfStale, 2500);

  window.App.UI = window.App.UI || {};
  window.App.UI.backupAllData = backupAllData;
  window.App.UI.restoreAllData = restoreAllData;
  window.App.Backup = window.App.Backup || {};
  window.App.Backup.confirmAfterAutoBackup = confirmAfterAutoBackup;
  window.App.UI.setBackupRemindDays = setBackupRemindDays;
  window.App.UI.syncBackupRemindSelect = syncBackupRemindSelect;
  // 저장 보호 줄도 그 순간의 UI 언어로 채우므로 언어 전환 때 updateUILanguage가 다시 부른다.
  window.App.UI.syncStorageProtectStatus = syncStorageProtectStatus;
})();
