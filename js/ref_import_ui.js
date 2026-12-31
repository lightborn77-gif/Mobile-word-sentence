/*
 * 역할 구분:
 * - 성격: 플랫폼(UI) — 참고자료 가져오기 흐름
 * - 주 책임: 큰 텍스트 파일을 고를 때 "참고자료로 저장할지" 묻고, 이름 입력·진행률 표시·취소를 처리한다
 * - DOM 직접 접근: 있음(진행률 창 한 개)
 * - 저장 자체는 core/js/ref_store_db_common.js, 파싱은 App.Data.parseForReference.
 */

(function () {
  "use strict";

  const App = window.App;
  if (!App || !App.RefStore || !App.RefStore.createDb) return;

  // 이 문장 수 이상이면 일반 리스트 대신 참고자료로 저장하기를 권한다(일반 리스트는 한 덩어리라 이보다 크면 열 때마다 느리다).
  const REF_THRESHOLD = 50000;
  // 파일 크기 합이 이보다 작으면 문장 수를 세려고 파일을 미리 읽지도 않는다(5만 문장은 보통 수 MB).
  const QUICK_SKIP_BYTES = 1.5 * 1024 * 1024;

  const db = App.RefStore.createDb();
  App.RefStore.db = db;

  // 앱을 켠 뒤 한 번: 가져오다 끊긴 흔적을 치운다(조용히, 실패해도 앱에는 영향 없음).
  Promise.resolve(App.Storage && App.Storage.ready).then(() => db.cleanupOrphans()).catch((e) => console.warn('[ref_import_ui.js]', e));

  function countPairs(text) {
    let lines = 0;
    const parts = text.split('\n');
    for (let i = 0; i < parts.length; i++) if (parts[i].trim()) lines++;
    return Math.floor(lines / 2);
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  // 파일 이름들 → 제안 이름. 여러 파일이면 "jpn-eng_01.txt … jpn-eng_24.txt" → "jpn-eng"처럼 공통 앞부분(번호 떼고)을 쓴다.
  function suggestName(files) {
    const bases = files.map((f) => f.name.replace(/\.[^.]+$/, ''));
    if (bases.length === 1) return bases[0];
    let prefix = bases[0];
    for (const b of bases) { while (prefix && !b.startsWith(prefix)) prefix = prefix.slice(0, -1); }
    prefix = prefix.replace(/[\s_\-.]*\d*$/, '').trim();
    return prefix || bases[0];
  }

  // 자연 정렬(file2 < file10) — 여러 파일을 번호순으로 이어 붙이려고.
  function sortFiles(files) {
    return files.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  // ── 진행률 창 ──
  let overlay = null;
  // title/cancellable은 선택: 백업 만들기·복원도 같은 창을 쓴다(그땐 취소 버튼 없음).
  function showProgress(onCancel, titleText, cancellable) {
    overlay = document.createElement('div');
    overlay.className = 'popup-overlay show';
    overlay.style.alignItems = 'center';
    overlay.style.zIndex = '100002';
    const box = document.createElement('div');
    box.className = 'popup ref-progress-box';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const title = document.createElement('div');
    title.className = 'ref-progress-title';
    title.textContent = titleText || App.I18N.pick('참고자료 저장 중', 'Saving reference data');
    const status = document.createElement('div');
    status.className = 'ref-import-status';
    const bar = document.createElement('progress');
    bar.max = 100; bar.value = 0; bar.className = 'ref-progress-bar';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'option-btn';
    cancel.style.marginTop = '14px';
    cancel.textContent = App.I18N.pick('취소', 'Cancel');
    cancel.addEventListener('click', () => { cancel.disabled = true; onCancel(); });
    box.append(title, status, bar);
    if (cancellable !== false) box.append(cancel);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    return {
      set(text, pct) { status.textContent = text; if (pct != null) bar.value = pct; },
      close() { if (overlay) { overlay.remove(); overlay = null; } }
    };
  }

  // 참고자료 목록이 바뀌었음을 알린다(내 리스트 화면 등이 다시 그리게).
  function notifyChanged() {
    const render = App.UI && App.UI.renderSavedListsUI;
    if (typeof render === 'function') render();
  }

  async function importFiles(files, name) {
    let cancelled = false;
    const ui = showProgress(() => { cancelled = true; });
    try {
      // 1) 파일을 하나씩 읽고 파싱해 이어 붙인다(파일 사이마다 화면이 숨 쉴 틈을 준다).
      const all = [];
      const broken = [];
      let usedEucKr = false;
      for (let i = 0; i < files.length; i++) {
        if (cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
        ui.set(App.I18N.pick(`파일 읽는 중 (${i + 1}/${files.length})`, `Reading files (${i + 1}/${files.length})`), (i / files.length) * 30);
        await tick();
        const { text, note } = await App.Data.readTextFile(files[i]);
        if (note === 'euckr') usedEucKr = true;
        else if (note === 'broken') broken.push(files[i].name);
        const items = App.Data.parseForReference(text);
        // 파일이 여럿이면 번호가 겹치므로 이어서 새로 매긴다(한 파일이면 원래 번호를 그대로 둔다).
        if (files.length > 1) { const base = all.length; items.forEach((it, k) => { it.num = base + k + 1; }); }
        for (let k = 0; k < items.length; k++) all.push(items[k]);
      }
      if (all.length === 0) throw new Error('EMPTY');
      // 2) 조각 저장 + 색인(진행률은 30~100%)
      const meta = await db.importRef({
        name, items: all,
        isCancelled: () => cancelled,
        onProgress: (done, total) => ui.set(App.I18N.pick(`저장 중 ${done}/${total}`, `Saving ${done}/${total}`), 30 + (done / total) * 70)
      });
      ui.close();
      notifyChanged();
      const done = App.I18N.pick(`📚 참고자료 "${name}" ${meta.count}문장을 저장했어요`, `📚 Saved reference "${name}": ${meta.count} sentences`);
      if (App.UI && App.UI.showToast) App.UI.showToast(usedEucKr ? done + ' · ' + App.Data.eucKrNotice() : done, usedEucKr ? 7000 : 4000);
      if (broken.length) App.UI.notify(App.Data.brokenTextNotice(broken));
      return true;
    } catch (err) {
      ui.close();
      if (err && err.cancelled) return false;
      console.warn('[ref_import_ui.js]', err);
      const quota = err && (err.name === 'QuotaExceededError' || /quota/i.test(String(err.message)));
      App.UI.notify(err && err.message === 'EMPTY'
        ? App.I18N.pick('불러올 문장이 없어요. 파일 형식을 확인해 주세요.', 'No sentences found. Please check the file format.')
        : quota
          ? App.I18N.pick('저장 공간이 부족해서 참고자료를 저장하지 못했어요. 이미 저장된 자료는 그대로예요.', 'Not enough storage space. Existing data is unchanged.')
          : App.I18N.pick('참고자료를 저장하지 못했어요. 이미 저장된 자료는 그대로예요.', 'Could not save the reference data. Existing data is unchanged.'));
      return false;
    }
  }

  /**
   * 파일 선택 직후 호출한다. 'handled'면 이 흐름이 끝까지 처리했으니(저장했거나 사용자가 취소) 호출한 쪽은 더 할 일이 없고,
   * 'continue'면 일반 리스트로 불러오면 된다.
   */
  async function offer(files) {
    if (App.Storage && App.Storage.isReadOnly && App.Storage.isReadOnly()) return 'continue';   // 다른 탭이 저장 권한을 가진 동안은 저장 안 함
    const textFiles = files.filter((f) => !/\.pdf$/i.test(f.name));
    if (textFiles.length === 0) return 'continue';
    if (textFiles.reduce((s, f) => s + f.size, 0) < QUICK_SKIP_BYTES) return 'continue';

    let total = 0;
    for (const f of textFiles) total += countPairs((await App.Data.readTextFile(f)).text);
    if (total < REF_THRESHOLD) return 'continue';

    const big = total.toLocaleString();
    const choice = await App.UI.ask({
      title: App.I18N.pick('큰 자료를 어떻게 불러올까요?', 'How to import this large set?'),
      message: App.I18N.pick(`${big}문장이에요. 이렇게 큰 자료는 "참고자료"로 저장하면 빠르게 검색할 수 있어요.\n(검색·예문 보기 전용이라 깜박이/퀴즈 학습 기능은 없어요. 필요한 범위만 골라 학습 리스트로 복사할 수 있어요.)\n\n일반 리스트로 불러오면 이렇게 커서 열 때 느릴 수 있어요.`,
        `${big} sentences. A large set like this searches fast as a "reference".\n(Search and examples only — no flashcards or quizzes; you can copy a range into a study list.)\n\nLoading it as a regular list may open slowly because it is so large.`),
      buttons: [
        { id: 'ref', label: App.I18N.pick('참고자료로 저장', 'Save as reference'), primary: true },
        { id: 'list', label: App.I18N.pick('일반 리스트로 불러오기', 'Load as regular list') },
        { id: 'stop', label: App.I18N.pick('그만두기', 'Cancel') }
      ],
      cancelId: 'stop'
    });
    if (choice === 'list') return 'continue';
    if (choice !== 'ref') return 'handled';

    const sorted = sortFiles(textFiles);
    const entered = await App.UI.askText({ title: App.I18N.pick('참고자료 이름', 'Reference name'), message: App.I18N.pick('참고자료 이름을 정해 주세요', 'Name this reference'), defaultValue: suggestName(sorted) });
    const name = entered == null ? '' : entered.trim();
    if (!name) return 'handled';
    const existing = await db.getMeta(name);
    if (existing && !(await App.UI.confirmAction(App.I18N.pick(`"${name}" 참고자료가 이미 있어요. 새 자료로 바꿀까요?`, `A reference named "${name}" already exists. Replace it?`), { okLabel: App.I18N.pick('바꾸기', 'Replace') }))) return 'handled';

    await importFiles(sorted, name);
    return 'handled';
  }

  // ── 내 리스트 화면의 "참고자료" 목록 ──
  let _renderSeq = 0;

  async function renderRefListsUI() {
    const container = document.getElementById('refListsContainer');
    if (!container) return;
    const seq = ++_renderSeq;   // 연달아 불리면 마지막 호출만 화면에 반영한다
    let metas = [];
    try { metas = await db.listRefs(); } catch (e) { console.warn('[ref_import_ui.js]', e); }
    if (seq !== _renderSeq) return;
    if (App.BackupRefs && App.BackupRefs.refresh) App.BackupRefs.refresh();   // 백업 화면의 "참고자료 포함" 줄도 목록에 맞춘다
    if (metas.length === 0) { container.textContent = ''; return; }
    metas = App.ListTools.sortLists(metas, App.Storage.get(App.StorageKeys.SAVED_LIST_SORT, 'recent'), (m) => m.name);   // 내 리스트와 같은 정렬 기준
    const h = App.DOM.h;
    const unit = App.I18N.pick('문장', 'sentences');
    App.DOM.setChildren(container,
      h('div', { class: 'ref-list-caption' }, App.I18N.pick('참고자료 (검색·예문 보기 전용)', 'Reference data (search & examples only)')),
      metas.map((m) => h('div', { class: 'saved-list-item ref-list-item' },
        h('div', { class: 'saved-list-body' },
          h('div', { class: 'saved-list-name' }, '📚 ' + m.name),
          h('div', { class: 'saved-list-meta' }, Number(m.count).toLocaleString() + ' ' + unit + ' · ' + (m.savedAt ? App.Time.toDateKey(m.savedAt) : ''))),
        h('div', {
          class: 'saved-list-icon-btn', dataset: { refAct: 'copy', name: m.name },
          title: App.I18N.pick('범위를 골라 학습 리스트로 복사', 'Copy a range into a study list')
        }, '✂️'),
        h('div', { class: 'saved-list-icon-btn saved-list-icon-del', dataset: { refAct: 'delete', name: m.name } }, '🗑️'))));
  }

  function blockedByOtherTab() {
    if (App.Storage && App.Storage.isReadOnly && App.Storage.isReadOnly()) {
      App.UI.notify(App.I18N.pick('다른 탭에서 이 앱이 열려 있어서 이 탭에서는 바꿀 수 없어요.', 'This app is open in another tab, so changes are blocked here.'));
      return true;
    }
    return false;
  }

  // 참고자료의 순번 범위(예: 1-5000)를 새 학습 리스트(일반 리스트)로 복사한다. 원본 참고자료는 그대로 둔다.
  async function copyRange(name) {
    if (blockedByOtherTab()) return;
    const meta = await db.getMeta(name);
    if (!meta) return;
    const max = REF_THRESHOLD - 1;
    // 틀린 범위는 창을 닫지 않고 그 자리에서 알려서, 처음부터 다시 열지 않고 고치게 한다.
    const parseRange = (text) => {
      const m = text.match(/^\s*(\d+)\s*[-~,]\s*(\d+)\s*$/);
      if (!m) return { error: App.I18N.pick('범위를 "1-5000"처럼 입력해 주세요.', 'Please enter a range like "1-5000".') };
      const f = Math.max(1, Number(m[1])), t = Math.min(meta.count, Number(m[2]));
      if (!(f <= t)) return { error: App.I18N.pick('범위가 맞지 않아요.', 'Invalid range.') };
      if (t - f + 1 > max) return { error: App.I18N.pick(`한 번에 최대 ${max}개까지 복사할 수 있어요.`, `You can copy up to ${max} at a time.`) };
      return { from: f, to: t };
    };
    const input = await App.UI.askText({
      title: App.I18N.pick('복사할 범위', 'Range to copy'),
      message: App.I18N.pick(`복사할 범위를 "시작-끝" 순번으로 입력하세요 (전체 1-${meta.count}, 한 번에 최대 ${max}개)`,
        `Enter the range as "start-end" (1-${meta.count}, up to ${max} at a time)`),
      defaultValue: `1-${Math.min(meta.count, 5000)}`,
      validate: (text) => parseRange(text).error || ''
    });
    if (input == null) return;
    const { from, to } = parseRange(input);
    const entered = await App.UI.askText({ title: App.I18N.pick('새 학습 리스트', 'New study list'), message: App.I18N.pick('새 학습 리스트 이름', 'Name for the new study list'), defaultValue: `${name}_${from}-${to}` });
    const listName = entered == null ? '' : entered.trim();
    if (!listName) return;
    // 열려 있는 리스트를 덮어쓰면 메모리의 옛 리스트가 같은 이름의 학습 기록을 다시 써서 새 문장에 옛 기록이 붙는다(북마크 저장과 같은 규칙).
    const activeNames = [App.State.getCurrentFileName(), App.State.getDialogFileName()].filter(Boolean);
    if (activeNames.includes(listName)) {
      App.UI.notify(App.I18N.pick('지금 열려 있는 리스트와 같은 이름은 쓸 수 없어요. 다른 이름을 입력해 주세요.',
        'That name is the currently open list. Please choose another name.'));
      return;
    }
    if (App.Data.getSavedLists().some((l) => l.fileName === listName) &&
      !(await App.UI.confirmAction(App.I18N.pick(`"${listName}" 리스트가 이미 있어요. 덮어쓸까요? (그 리스트의 학습 기록은 지워져요)`, `A list named "${listName}" exists. Overwrite? (its study progress will be erased)`), { okLabel: App.I18N.pick('덮어쓰기', 'Overwrite') }))) return;
    const items = await db.readRange(meta, from, to);
    if (!App.Data.saveListFromItems(listName, items)) { App.UI.notify(App.I18N.pick('복사할 문장이 없어요.', 'Nothing to copy.')); return; }
    notifyChanged();
    if (App.UI && App.UI.showToast) App.UI.showToast(App.I18N.pick(`📌 "${listName}" 리스트에 ${items.length}문장을 복사했어요`, `📌 Copied ${items.length} sentences into "${listName}"`), 3500);
  }

  async function deleteRef(name) {
    if (blockedByOtherTab()) return;
    if (!(await App.UI.confirmAction(App.I18N.pick(`참고자료 "${name}"을(를) 삭제할까요? 원본 파일이 있으면 다시 가져올 수 있어요.`, `Delete reference "${name}"? You can import it again from the original file.`), { okLabel: App.I18N.pick('삭제', 'Delete') }))) return;
    await db.deleteRef(name);
    notifyChanged();
  }

  // 선택한 일반 리스트(단어장)들을 참고자료 하나로 합쳐 옮긴다. 리스트를 하나씩 읽어 조각으로 써 내려가므로(전체를 메모리에 모으지 않는다)
  // 수십 개·수십만 문장도 부담이 없다. 참고자료를 다 만든 뒤에야 "원래 리스트를 지울까요?"를 묻는다 — 도중에 실패해도 원래 리스트는 그대로다.
  async function moveListsToReference(names) {
    if (blockedByOtherTab()) return;
    const R = App.RefStore;
    const picked = App.Data.getSavedLists().filter((l) => names.includes(l.fileName));
    // 이름의 숫자 순서대로 이어 붙인다(사전_2가 사전_10보다 앞) — 화면 정렬과 상관없이 항상 같은 순서가 되게.
    const vocab = App.ListTools.sortLists(picked.filter((l) => l.type === 'vocab'), 'name');
    const skipped = picked.length - vocab.length;
    if (vocab.length === 0) { App.UI.notify(App.I18N.pick('단어장 리스트만 참고자료로 옮길 수 있어요(회화 리스트는 안 돼요).', 'Only vocabulary lists can be moved (not dialog lists).')); return; }
    const total = vocab.reduce((s, l) => s + (Number(l.count) || 0), 0);
    if (!(await App.UI.confirmAction(App.I18N.pick(`리스트 ${vocab.length}개(총 ${total.toLocaleString()}문장)를 참고자료 하나로 합쳐요.${skipped ? ` (회화 ${skipped}개는 제외)` : ''}\n참고자료는 검색·예문 보기 전용이라 깜박이/퀴즈는 안 돼요.\n\n계속할까요?`,
      `Merge ${vocab.length} lists (${total.toLocaleString()} sentences) into one reference.${skipped ? ` (${skipped} dialog lists skipped)` : ''}\nReferences are for search and examples only — no flashcards or quizzes.\n\nContinue?`), { okLabel: App.I18N.pick('합치기', 'Merge') }))) return;
    const entered = await App.UI.askText({ title: App.I18N.pick('참고자료 이름', 'Reference name'), message: App.I18N.pick('참고자료 이름', 'Reference name'), defaultValue: App.ListTools.commonPrefix(vocab.map((l) => l.fileName)) });
    const name = entered == null ? '' : entered.trim();
    if (!name) return;
    if ((await db.getMeta(name)) && !(await App.UI.confirmAction(App.I18N.pick(`"${name}" 참고자료가 이미 있어요. 새 자료로 바꿀까요?`, `A reference named "${name}" already exists. Replace it?`), { okLabel: App.I18N.pick('바꾸기', 'Replace') }))) return;

    let cancelled = false;
    const ui = showProgress(() => { cancelled = true; }, App.I18N.pick('참고자료로 옮기는 중', 'Moving to reference'));
    try {
      let li = 0, num = 0, buffer = [];
      const nextChunk = async () => {
        while (buffer.length < R.CHUNK_SIZE && li < vocab.length) {
          if (cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
          ui.set(App.I18N.pick(`리스트 읽는 중 (${li + 1}/${vocab.length})`, `Reading lists (${li + 1}/${vocab.length})`), null);
          const got = await App.Data.getSavedListItemsAsync(vocab[li].fileName);
          li++;
          if (!got || got.type !== 'vocab') continue;
          for (const it of got.items) buffer.push({ num: ++num, word: it.word, meaning: it.meaning, derivative: it.derivative || '', example: it.example || '', exampleTranslation: it.exampleTranslation || '' });
        }
        return buffer.splice(0, R.CHUNK_SIZE);
      };
      const meta = await db.importRefChunks({
        name, count: total, chunkCount: Math.ceil(total / R.CHUNK_SIZE), nextChunk,
        isCancelled: () => cancelled,
        onProgress: (done, tot) => ui.set(App.I18N.pick(`저장 중 ${done}/${tot}`, `Saving ${done}/${tot}`), (done / tot) * 100)
      });
      ui.close();
      notifyChanged();
      // 원래 리스트를 지울지 묻는다(학습 기록도 같이 지워진다). 남겨 두면 통합검색에 같은 문장이 두 번 나올 수 있다.
      if (await App.UI.confirmAction(App.I18N.pick(`참고자료 "${name}"(${meta.count.toLocaleString()}문장)로 옮겼어요.\n원래 리스트 ${vocab.length}개를 지울까요?\n(학습 기록도 같이 지워져요. 남겨 두면 검색 결과에 같은 문장이 두 번 나올 수 있어요.)`,
        `Moved to reference "${name}" (${meta.count.toLocaleString()} sentences).\nDelete the ${vocab.length} original lists?\n(Their study progress is deleted too. If you keep them, search may show the same sentence twice.)`),
      { okLabel: App.I18N.pick('지우기', 'Delete'), cancelLabel: App.I18N.pick('남겨 두기', 'Keep') })) {
        vocab.forEach((l) => App.Data.deleteList(l.fileName));
        notifyChanged();
      }
    } catch (err) {
      ui.close();
      if (err && err.cancelled) return;
      console.warn('[ref_import_ui.js]', err);
      App.UI.notify(App.I18N.pick('참고자료로 옮기지 못했어요. 원래 리스트는 그대로예요.', 'Could not move to reference. Your original lists are unchanged.'));
    }
  }

  // 내 리스트 화면(다시 그려지는 컨테이너)에 위임 리스너: "참고자료로 옮기기" 버튼, 정렬 선택.
  const savedListEl = document.getElementById('savedListsContainer');
  if (savedListEl) {
    savedListEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ref-move]');
      if (!btn || !savedListEl.contains(btn)) return;
      const names = Array.from(savedListEl.querySelectorAll('input[data-bind="select-saved-list"]')).filter((el) => el.checked).map((el) => el.dataset.filename);
      if (names.length === 0) return;
      moveListsToReference(names).catch((err) => { console.warn('[ref_import_ui.js]', err); App.UI.notify(App.I18N.pick('작업하지 못했어요.', 'The action failed.')); });
    });
    savedListEl.addEventListener('change', (e) => {
      if (!e.target || e.target.id !== 'savedListSort') return;
      App.Storage.set(App.StorageKeys.SAVED_LIST_SORT, e.target.value);
      if (App.UI.renderSavedListsUI) App.UI.renderSavedListsUI();   // 정렬 기준이 바뀌면 일반 리스트와 참고자료 목록 모두 다시 그린다
    });
  }

  const refListEl = document.getElementById('refListsContainer');
  if (refListEl) {
    refListEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ref-act]');
      if (!btn || !refListEl.contains(btn)) return;
      const act = btn.dataset.refAct, name = btn.dataset.name;
      const job = act === 'copy' ? copyRange(name) : act === 'delete' ? deleteRef(name) : null;
      if (job) job.catch((err) => { console.warn('[ref_import_ui.js]', err); App.UI.notify(App.I18N.pick('작업하지 못했어요.', 'The action failed.')); });
    });
  }
  App.UI = App.UI || {};
  App.UI.renderRefListsUI = renderRefListsUI;
  // 처음 한 번 그린다(저장소 정리 뒤).
  Promise.resolve(App.Storage && App.Storage.ready).then(renderRefListsUI).catch(() => { /* 목록은 비어 있게 둔다 */ });

  App.RefImport = { offer, REF_THRESHOLD, suggestName, sortFiles, copyRange, deleteRef, progress: showProgress };
})();
