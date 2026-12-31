/*
 * 역할 구분:
 * - 성격: 플랫폼(UI) 연결 — "데이터 관리·초기화" 화면
 * - 주 책임: 저장된 데이터를 지울 수 있는 항목(리스트, 학습 기록, 참고자료, 통계, 북마크, 설정 …)으로 보여 주고,
 *   선택/전체 삭제를 확인 단계와 함께 실행한다.
 * - DOM 직접 접근: 있음(관리 창)
 * - 항목 분류와 삭제 계획 계산은 core/js/data_manage_common.js, 키 삭제는 App.Storage.deleteMany, 참고자료 삭제는 App.RefStore.db.deleteRef.
 */

(function () {
  "use strict";

  const App = window.App;
  if (!App || !App.DataManage || !App.Storage || !App.RefStore) return;
  const DM = App.DataManage;

  // 1MB 미만은 KB로(작은 항목이 전부 "0.1MB"로만 보이지 않게).
  const MB = (bytes) => (bytes >= 1048576 ? String(Math.round(bytes / 104857.6) / 10) + 'MB' : Math.max(1, Math.round(bytes / 1024)) + 'KB');

  // 항목 한 줄의 라벨(번역 문구는 줄마다 App.I18N.pick 안에 둔다).
  function labelOf(id) {
    switch (id) {
      case 'lists': return App.I18N.pick('내 리스트 (학습 기록 포함)', 'My lists (with study progress)');
      case 'progress': return App.I18N.pick('학습 기록만 (리스트는 유지)', 'Study progress only (keep lists)');
      case 'stats': return App.I18N.pick('학습 통계 (공부한 날, 퀴즈 이력)', 'Study statistics (days studied, quiz history)');
      case 'bookmarks': return App.I18N.pick('검색 북마크', 'Search bookmarks');
      case 'settings': return App.I18N.pick('앱 설정 (처음 값으로)', 'App settings (back to defaults)');
      case 'backupMeta': return App.I18N.pick('백업 알림 기록 (마지막 백업 날짜)', 'Backup reminder record (last backup date)');
      default: return App.I18N.pick('기타 데이터', 'Other data');
    }
  }

  async function measureBytes(keys) {
    let bytes = 0;
    for (let i = 0; i < keys.length; i++) {
      const v = await App.Storage.getRawAsync(keys[i], '');
      bytes += new Blob([v]).size;
      if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));   // 큰 값이 많아도 화면이 멈추지 않게 숨 쉴 틈을 준다
    }
    return bytes;
  }

  async function open() {
    const cls = DM.classifyKeys(App.Storage.keys());
    let refMetas = [];
    try { refMetas = await App.RefStore.db.listRefs(); } catch (e) { console.warn('[data_manage_ui.js]', e); }
    const allRefNames = refMetas.map((m) => m.name);

    // 보여 줄 줄: 키가 있는 항목 + 참고자료마다 한 줄. detail은 크기를 계산하는 동안 "계산 중…"이다.
    const rows = [];
    DM.CATEGORY_IDS.forEach((id) => {
      if (cls[id].length === 0) return;
      const count = id === 'lists' ? cls.lists.filter((k) => k.startsWith('savedList_')).length : cls[id].length;
      rows.push({ kind: 'cat', id, label: labelOf(id), count, detail: '', bytes: null });
    });
    refMetas.forEach((m) => rows.push({ kind: 'ref', id: m.name, label: App.I18N.pick(`📚 참고자료: ${m.name}`, `📚 Reference: ${m.name}`), count: m.count, detail: App.I18N.pick(`${Number(m.count).toLocaleString()}문장`, `${Number(m.count).toLocaleString()} sentences`), bytes: null }));
    const selected = new Set();

    const overlay = document.createElement('div');
    overlay.className = 'popup-overlay show';
    overlay.style.zIndex = '100000';
    const box = document.createElement('div');
    box.className = 'popup';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const title = document.createElement('div');
    title.className = 'dm-title';
    title.textContent = App.I18N.pick('🧹 데이터 관리·초기화', '🧹 Manage / reset data');
    const note = document.createElement('div');
    note.className = 'dm-note';
    note.textContent = App.I18N.pick('지울 항목을 고르세요. 지운 데이터는 되돌릴 수 없어요 — 먼저 백업을 권해요.', 'Choose what to delete. Deleted data cannot be recovered — back up first.');
    const list = document.createElement('div');
    const status = document.createElement('div');
    status.className = 'dm-status';
    const btnRow = document.createElement('div');
    btnRow.className = 'dm-btn-row';
    const mk = (text) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'option-btn'; b.textContent = text; return b; };
    const bAll = mk(App.I18N.pick('전체 선택', 'Select all'));
    const bNone = mk(App.I18N.pick('선택 해제', 'Clear'));
    const bBackup = mk(App.I18N.pick('💾 먼저 백업', '💾 Back up first'));
    const bDelete = mk(App.I18N.pick('삭제 (0)', 'Delete (0)'));
    bDelete.classList.add('dm-delete-btn');
    bDelete.disabled = true;
    const bClose = mk(App.I18N.pick('닫기', 'Close'));
    btnRow.append(bAll, bNone, bBackup, bDelete, bClose);
    box.append(title, note, list, status, btnRow);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const keyOf = (r) => r.kind + ':' + r.id;
    const render = () => {
      list.textContent = '';
      rows.forEach((r) => {
        const label = document.createElement('label');
        label.className = 'dm-item';
        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.className = 'dm-check';
        cb.checked = selected.has(keyOf(r));
        cb.addEventListener('change', () => { if (cb.checked) selected.add(keyOf(r)); else selected.delete(keyOf(r)); refreshButtons(); });
        const text = document.createElement('div');
        const head = document.createElement('div');
        head.className = 'dm-item-head';
        head.textContent = r.label;
        const body = document.createElement('div');
        body.className = 'dm-item-body';
        body.textContent = r.detail || App.I18N.pick('크기 계산 중…', 'Calculating size…');
        text.append(head, body);
        label.append(cb, text);
        list.appendChild(label);
      });
      if (rows.length === 0) list.textContent = App.I18N.pick('지울 데이터가 없어요.', 'Nothing to delete.');
    };
    const chosen = () => rows.filter((r) => selected.has(keyOf(r)));
    const refreshButtons = () => {
      const n = chosen().length;
      bDelete.disabled = n === 0;
      bDelete.textContent = App.I18N.pick(`삭제 (${n})`, `Delete (${n})`);
    };
    render();

    // 크기 계산: 항목별로 저장된 값의 크기를 더한다. "내 리스트"는 지울 때 그 학습 기록도 같이 지워지므로 기록 크기를 합친다.
    (async () => {
      const bytesOf = {};
      for (const id of DM.CATEGORY_IDS) { if (cls[id].length > 0) bytesOf[id] = await measureBytes(cls[id]); }
      rows.forEach((r) => {
        if (r.kind !== 'cat') return;
        const b = r.id === 'lists' ? (bytesOf.lists || 0) + (bytesOf.progress || 0) : bytesOf[r.id];
        r.bytes = b;
        r.detail = App.I18N.pick(`${r.count}개 · 약 ${MB(b)}`, `${r.count} · about ${MB(b)}`);
      });
      render();
    })().catch((e) => console.warn('[data_manage_ui.js]', e));

    bAll.addEventListener('click', () => { rows.forEach((r) => selected.add(keyOf(r))); render(); refreshButtons(); });
    bNone.addEventListener('click', () => { selected.clear(); render(); refreshButtons(); });
    bBackup.addEventListener('click', () => { App.UI.backupAllData().catch((e) => console.warn('[data_manage_ui.js]', e)); });
    const closeAll = () => overlay.remove();
    bClose.addEventListener('click', closeAll);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeAll(); });

    bDelete.addEventListener('click', async () => {
      if (App.Storage.isReadOnly()) { App.UI.notify(App.I18N.pick('다른 탭에서 이 앱이 열려 있어서 이 탭에서는 지울 수 없어요.', 'This app is open in another tab, so deleting is blocked here.')); return; }
      const picked = chosen();
      const ids = picked.filter((r) => r.kind === 'cat').map((r) => r.id);
      const refNames = picked.filter((r) => r.kind === 'ref').map((r) => r.id);
      const keys = DM.keysToDelete(ids, cls);
      if (keys.length === 0 && refNames.length === 0) return;
      const lines = picked.map((r) => '· ' + r.label + (r.detail && !/계산|Calculating/.test(r.detail) ? ' — ' + r.detail : '')).join('\n');
      if (!(await App.UI.confirmAction(App.I18N.pick(`다음 항목을 삭제할까요?\n\n${lines}\n\n되돌릴 수 없어요. 백업은 하셨나요?`, `Delete the following?\n\n${lines}\n\nThis cannot be undone. Have you backed up?`), { okLabel: App.I18N.pick('삭제', 'Delete') }))) return;
      // 전부 지우는 경우는 한 번 더: 실수로 눌러도 단어를 직접 쳐야만 진행된다.
      if (DM.isEverything(ids, cls, refNames, allRefNames)) {
        const word = App.I18N.pick('삭제', 'DELETE');
        const typed = await App.UI.askText({
          title: App.I18N.pick('전체 삭제 확인', 'Confirm delete everything'),
          message: App.I18N.pick(`모든 데이터를 지웁니다. 계속하려면 "${word}"라고 입력하세요.`, `This deletes everything. Type "${word}" to continue.`),
          defaultValue: ''
        });
        if (String(typed == null ? '' : typed).trim() !== word) { if (App.UI.showToast) App.UI.showToast(App.I18N.pick('삭제를 취소했어요', 'Deletion canceled'), 2500); return; }
      }
      // 지연 저장·통계·설정 저장은 "복원 중" 표시가 있으면 건너뛴다 — 지운 직후 새로고침(pagehide)에서 메모리의 옛 값이 되살아나지 않게.
      window.App.Backup = window.App.Backup || {};
      window.App.Backup.restoreInProgress = true;
      bDelete.disabled = true;
      status.textContent = App.I18N.pick('삭제 중…', 'Deleting…');
      try {
        await App.Storage.deleteMany(keys);
        for (const name of refNames) await App.RefStore.db.deleteRef(name);
        if (App.StorageWatch && App.StorageWatch.reset) await App.StorageWatch.reset();   // 사용자가 지운 걸 "사라짐"으로 오해하지 않게
        await App.UI.notify(App.I18N.pick('삭제했어요. 앱을 새로고침합니다.', 'Deleted. Reloading the app.'));
        location.reload();
      } catch (e) {
        console.warn('[data_manage_ui.js]', e);
        window.App.Backup.restoreInProgress = false;
        status.textContent = App.I18N.pick('삭제하지 못했어요. 일부만 지워졌을 수 있어요 — 다시 열어서 확인해 주세요.', 'Could not delete. Some items may have been removed — reopen to check.');
        bDelete.disabled = false;
      }
    });
  }

  const btn = document.getElementById('btnDataManage');
  if (btn) btn.addEventListener('click', () => { open().catch((e) => App.UI.reportActionError('data_manage_ui.open', e)); });

  App.DataManage.open = open;
})();
