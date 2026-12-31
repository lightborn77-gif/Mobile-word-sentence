/*
 * 역할 구분:
 * - 성격: 플랫폼(UI) 연결 — "저장소 점검" 화면과 저장 공간 표시
 * - 주 책임: 브라우저에서 저장소 상태를 모아(용량, 삭제 방지, 저장 시험, 데이터 개수, 참고자료 무결성, 최근 오류, 기능 지원)
 *   점검 창에 보여 주고, 진단 정보를 복사하게 한다.
 * - DOM 직접 접근: 있음(점검 창, 메뉴의 저장 공간 줄)
 * - 판단 규칙과 진단 글은 core/js/storage_health_common.js, 사라짐 감시는 아래쪽 같은 파일(App.StorageWatch).
 */

(function () {
  "use strict";

  const App = window.App;
  if (!App || !App.StorageHealth || !App.Storage || !App.RefStore) return;
  const H = App.StorageHealth;

  async function readEstimate() {
    try { const sm = navigator.storage; return sm && sm.estimate ? await sm.estimate() : null; } catch { return null; }
  }
  async function readPersisted() {
    try { const sm = navigator.storage; return sm && sm.persisted ? await sm.persisted() : null; } catch { return null; }
  }

  // ── 메뉴의 한 줄 표시: "저장 공간: 사용 N MB / 한도 M MB (P%)" ──
  async function refreshUsage() {
    const el = document.getElementById('storageUsageLine');
    if (!el) return;
    const lv = H.usageLevel(await readEstimate());
    if (!lv) { el.textContent = ''; return; }
    el.textContent = App.I18N.pick(`💽 저장 공간: 사용 ${lv.usedMB}MB / 한도 ${lv.quotaMB}MB (${lv.pct}%)`, `💽 Storage: used ${lv.usedMB} MB / limit ${lv.quotaMB} MB (${lv.pct}%)`) + (lv.level === 'ok' ? '' : (lv.level === 'warn' ? ' ⚠️' : ' ❌'));
    el.style.color = lv.level === 'danger' ? 'var(--color-wrong)' : (lv.level === 'warn' ? 'var(--color-warn)' : '');
  }

  // ── 점검 ──
  // 각 단계가 끝날 때마다 onStep(rows)로 지금까지의 결과를 넘겨 화면이 차례로 채워지게 한다.
  async function runChecks(onStep) {
    const rows = [];
    const add = (status, title, detail) => { rows.push({ status, title, detail }); if (onStep) onStep(rows); };
    const nav = navigator;
    const info = {
      at: new Date().toISOString(), userAgent: nav.userAgent, secureContext: !!window.isSecureContext,
      features: {
        indexedDB: !!window.indexedDB, webLocks: !!nav.locks,
        compression: !!(App.BackupStream && App.BackupStream.canCompress()),
        filePicker: typeof window.showSaveFilePicker === 'function',
        wakeLock: 'wakeLock' in nav, clipboard: !!(nav.clipboard && nav.clipboard.writeText)
      },
      storage: null, counts: {}, selfTest: null, refChecks: [], writeErrors: App.Storage.getWriteErrors(), swallowed: App.Diag.getSwallowed(),
      tabState: App.TabGuard && App.TabGuard.instance ? App.TabGuard.instance.state : 'unknown',
      loss: H.lastLoss || null
    };

    // 1) 저장 공간
    const est = await readEstimate();
    const persisted = await readPersisted();
    const lv = H.usageLevel(est);
    if (lv) {
      info.storage = { usedMB: lv.usedMB, quotaMB: lv.quotaMB, pct: lv.pct, persisted };
      add(lv.level === 'ok' ? 'ok' : (lv.level === 'warn' ? 'warn' : 'fail'), App.I18N.pick('저장 공간', 'Storage space'),
        App.I18N.pick(`사용 ${lv.usedMB}MB / 한도 ${lv.quotaMB}MB (${lv.pct}%)`, `Used ${lv.usedMB} MB / limit ${lv.quotaMB} MB (${lv.pct}%)`) + (lv.level === 'ok' ? '' : App.I18N.pick(' — 여유가 적어요. 안 쓰는 리스트를 지우거나 백업 후 정리하세요.', ' — running low. Delete unused lists or back up first.')));
    } else {
      add('warn', App.I18N.pick('저장 공간', 'Storage space'), App.I18N.pick('이 브라우저는 사용량을 알려 주지 않아요.', 'This browser does not report usage.'));
    }
    // 2) 삭제 방지
    if (persisted === true) add('ok', App.I18N.pick('저장 보호', 'Storage protection'), App.I18N.pick('켜짐 — 브라우저가 저장 공간이 부족해도 자동으로 지우지 않아요.', 'On — the browser will not delete data automatically.'));
    else if (persisted === false) add('warn', App.I18N.pick('저장 보호', 'Storage protection'), App.I18N.pick('꺼짐 — 저장 공간이 부족하면 브라우저가 지울 수 있어요. 주기적으로 백업해 두세요.', 'Off — the browser may delete data when space runs low. Back up regularly.'));
    else add('warn', App.I18N.pick('저장 보호', 'Storage protection'), App.I18N.pick('이 브라우저에서는 확인할 수 없어요.', 'Cannot be determined in this browser.'));

    // 3) 저장 시험: 임시 키를 쓰고 → 읽고 → 지운다(디스크에 다 쓰일 때까지 기다린다)
    if (App.Storage.isReadOnly()) {
      add('warn', App.I18N.pick('저장 시험', 'Write test'), App.I18N.pick('다른 탭이 저장 권한을 가지고 있어 건너뛰었어요.', 'Skipped: another tab owns saving.'));
    } else {
      const key = App.StorageKeys.HEALTHCHECK, token = String(Date.now()), t0 = performance.now();
      try {
        await App.Storage.setAsync(key, token);
        const back = await App.Storage.getAsync(key, null);
        App.Storage.del(key);
        const ms = Math.round(performance.now() - t0);
        const ok = back === token;
        info.selfTest = { ok, ms };
        add(ok ? 'ok' : 'fail', App.I18N.pick('저장 시험', 'Write test'), ok ? App.I18N.pick(`쓰고 다시 읽기 성공 (${ms}ms)`, `Wrote and read back (${ms} ms)`) : App.I18N.pick('쓴 값을 다시 읽지 못했어요. 저장이 제대로 안 되고 있을 수 있어요.', 'Could not read back the written value. Saving may not work.'));
      } catch (e) {
        info.selfTest = { ok: false, ms: Math.round(performance.now() - t0), error: (e && e.name) || String(e) };
        add('fail', App.I18N.pick('저장 시험', 'Write test'), App.I18N.pick(`저장에 실패했어요 (${info.selfTest.error})`, `Saving failed (${info.selfTest.error})`));
      }
    }

    // 4) 데이터 개수
    const keys = App.Storage.keys();
    let metas = [];
    try { metas = await App.RefStore.db.listRefs(); } catch (e) { console.warn('[storage_health_ui.js]', e); }
    info.counts = { keys: keys.length, lists: keys.filter((k) => k.startsWith(App.StorageKeys.SAVED_LIST_PREFIX)).length, refs: metas.length, refItems: metas.reduce((s, m) => s + (m.count || 0), 0) };
    add('ok', App.I18N.pick('저장된 데이터', 'Stored data'), App.I18N.pick(`내 리스트 ${info.counts.lists}개, 참고자료 ${info.counts.refs}개(${info.counts.refItems.toLocaleString()}문장)`, `${info.counts.lists} lists, ${info.counts.refs} reference sets (${info.counts.refItems.toLocaleString()} sentences)`));

    // 5) 참고자료 무결성
    if (metas.length > 0) {
      try {
        info.refChecks = await App.RefStore.db.verifyAll();
        const bad = info.refChecks.filter((r) => !r.ok);
        if (bad.length === 0) add('ok', App.I18N.pick('참고자료 점검', 'Reference check'), App.I18N.pick('모든 조각과 검색 색인이 온전해요.', 'All chunks and search indexes are intact.'));
        else add('fail', App.I18N.pick('참고자료 점검', 'Reference check'), App.I18N.pick(`문제가 있는 참고자료: ${bad.map((r) => r.name).join(', ')} — 원본 파일에서 다시 불러와 주세요.`, `Problems in: ${bad.map((r) => r.name).join(', ')} — please import them again from the original files.`));
      } catch (e) {
        add('fail', App.I18N.pick('참고자료 점검', 'Reference check'), App.I18N.pick(`점검하지 못했어요 (${(e && e.name) || e})`, `Could not check (${(e && e.name) || e})`));
      }
    }

    // 6) 최근 저장 오류
    if (info.writeErrors.length === 0) add('ok', App.I18N.pick('최근 저장 오류', 'Recent save errors'), App.I18N.pick('없어요.', 'None.'));
    else {
      const last = info.writeErrors[info.writeErrors.length - 1];
      add('fail', App.I18N.pick('최근 저장 오류', 'Recent save errors'), App.I18N.pick(`${info.writeErrors.length}건 — 마지막: ${last.name} (${last.at.slice(0, 16).replace('T', ' ')})`, `${info.writeErrors.length} — last: ${last.name} (${last.at.slice(0, 16).replace('T', ' ')})`));
    }

    // 6-2) 삼킨 예외(일부러 넘긴 실패의 기록) — 앱은 정상 동작 중이라 실패가 아니라 주의로만 표시한다
    const sw = info.swallowed.items;
    if (sw.length === 0) add('ok', App.I18N.pick('삼킨 예외', 'Swallowed errors'), App.I18N.pick('없어요.', 'None.'));
    else add('warn', App.I18N.pick('삼킨 예외', 'Swallowed errors'), App.I18N.pick(`${sw.length}종 — 진단 정보 복사에 자세히 있어요.`, `${sw.length} kinds — details in the copied report.`));

    // 7) 이 브라우저의 기능(폰에서 어떤 기능이 되는지)
    const f = info.features;
    const names = [['compression', App.I18N.pick('백업 압축', 'Backup compression')], ['filePicker', App.I18N.pick('백업 덮어쓰기', 'Backup overwrite')], ['webLocks', App.I18N.pick('탭 보호', 'Tab guard')], ['wakeLock', App.I18N.pick('화면 꺼짐 방지', 'Keep screen on')]];
    add('ok', App.I18N.pick('이 브라우저의 기능', 'Browser features'), names.map(([k, label]) => `${label} ${f[k] ? '✓' : '✗'}`).join(' · '));
    return { rows, info };
  }

  // ── 점검 창 ──
  let lastInfo = null;

  async function copyText(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch { /* 아래 대체 방법으로 */ }
    const ta = document.createElement('textarea');
    ta.value = text; ta.className = 'sh-copy-buffer';
    document.body.appendChild(ta); ta.select();
    let ok;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }

  function open() {
    const overlay = document.createElement('div');
    overlay.className = 'popup-overlay show';
    overlay.style.zIndex = '100003';
    const box = document.createElement('div');
    box.className = 'popup';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const title = document.createElement('div');
    title.className = 'sh-title';
    title.textContent = App.I18N.pick('🩺 저장소 점검', '🩺 Storage check');
    const list = document.createElement('div');
    const status = document.createElement('div');
    status.className = 'sh-status';
    const btnRow = document.createElement('div');
    btnRow.className = 'sh-btn-row';
    const mk = (text) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'option-btn'; b.textContent = text; return b; };
    const again = mk(App.I18N.pick('다시 점검', 'Check again'));
    const copy = mk(App.I18N.pick('진단 정보 복사', 'Copy diagnostics'));
    const close = mk(App.I18N.pick('닫기', 'Close'));
    btnRow.append(again, copy, close);
    box.append(title, list, status, btnRow);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const render = (rows) => {
      list.textContent = '';
      rows.forEach((r) => {
        const row = document.createElement('div');
        row.className = 'sh-row';
        const head = document.createElement('div');
        head.className = 'sh-row-head';
        head.textContent = H.statusIcon(r.status) + ' ' + r.title;
        const body = document.createElement('div');
        body.className = 'sh-row-body';
        body.textContent = r.detail;
        row.append(head, body);
        list.appendChild(row);
      });
    };
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      again.disabled = true;
      status.textContent = App.I18N.pick('점검 중…', 'Checking…');
      try {
        const res = await runChecks(render);
        lastInfo = res.info;
        status.textContent = '';
      } catch (e) {
        console.warn('[storage_health_ui.js]', e);
        status.textContent = App.I18N.pick('점검하지 못했어요.', 'The check failed.');
      }
      again.disabled = false;
      running = false;
      refreshUsage();
    };
    again.addEventListener('click', run);
    copy.addEventListener('click', async () => {
      if (!lastInfo) await run();
      if (!lastInfo) return;
      const text = H.buildReport(lastInfo);
      if (await copyText(text)) {
        if (App.UI && App.UI.showToast) App.UI.showToast(App.I18N.pick('진단 정보를 복사했어요', 'Diagnostics copied'), 3000);
      } else {
        // 복사를 못 하는 환경: 글을 보여 주고 직접 선택해서 복사하게 한다.
        const ta = document.createElement('textarea');
        ta.value = text; ta.readOnly = true; ta.className = 'sh-report-text';
        box.insertBefore(ta, btnRow);
        ta.focus(); ta.select();
      }
    });
    const closeAll = () => overlay.remove();
    close.addEventListener('click', closeAll);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeAll(); });
    run();
  }

  const btn = document.getElementById('btnStorageCheck');
  if (btn) btn.addEventListener('click', open);
  Promise.resolve(App.Storage.ready).then(refreshUsage).catch(() => { /* 표시만 비워 둔다 */ });

  Object.assign(App.StorageHealth, { refreshUsage, runChecks, openCheck: open });
})();

/*
 * 저장소 경고줄 — 저장 실패·용량 부족·저장소 초기화 실패·읽지 못한 기록 안내 (플랫폼(UI) 연결)
 * - core(App.Storage.onWarning)가 내보내는 { kind, message } 신호를 화면 맨 위의 경고줄로 그린다.
 * - 토스트·alert 대신 줄로 두는 이유: 토스트는 놓치기 쉽고, alert는 앱 안 브라우저나 "추가 대화상자 막기"에서 아예 안 뜬다.
 *   학습 기록이 저장 안 되고 있다는 사실은 사용자가 닫을 때까지 보여야 한다.
 * - 닫은 뒤에 새 경고가 오면 다시 보인다. 줄이 있는 동안 헤더(sticky)가 줄 아래에 붙도록 --storage-warn-h를 건다.
 */
(function () {
  "use strict";

  const App = window.App;
  if (!App || !App.Storage || typeof App.Storage.onWarning !== 'function') return;

  let bar = null, listEl = null;
  let messages = [];

  function syncHeight() {
    document.documentElement.style.setProperty('--storage-warn-h', (bar && !bar.hidden ? bar.offsetHeight : 0) + 'px');
  }

  function ensureBar() {
    if (bar) return bar;
    bar = document.createElement('div');
    bar.id = 'storageWarnBar';
    bar.className = 'storage-warn-bar';
    bar.setAttribute('role', 'alert');
    listEl = document.createElement('div');
    listEl.className = 'storage-warn-text';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'storage-warn-btn';
    open.textContent = App.I18N.pick('저장소 점검 열기', 'Open storage check');
    open.addEventListener('click', () => { if (App.StorageHealth && App.StorageHealth.openCheck) App.StorageHealth.openCheck(); });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'storage-warn-btn';
    close.textContent = App.I18N.pick('닫기', 'Close');
    close.addEventListener('click', () => { messages = []; bar.hidden = true; syncHeight(); });
    bar.append(listEl, open, close);
    document.body.insertBefore(bar, document.body.firstChild);
    if (typeof ResizeObserver === 'function') new ResizeObserver(syncHeight).observe(bar);
    return bar;
  }

  function show(w) {
    if (!w || !w.message) return;
    const el = ensureBar();
    if (!messages.includes(w.message)) messages.push(w.message);
    listEl.textContent = '';
    messages.forEach((m) => { const line = document.createElement('div'); line.textContent = m; listEl.appendChild(line); });
    el.hidden = false;
    syncHeight();
  }

  // 구독 전에 쌓인 경고(예: 저장소 초기화 실패)는 이 호출에서 한꺼번에 넘어온다.
  // 줄은 <body> 맨 앞에 붙이므로 body가 아직 없으면 DOM이 준비된 뒤에 구독한다.
  function subscribe() { App.Storage.onWarning(show); }
  if (document.body) subscribe(); else document.addEventListener('DOMContentLoaded', subscribe, { once: true });

  App.StorageWarnBar = { show };
})();

/*
 * 사라짐 감시 — "저장된 데이터가 사라졌는지" 감시 (플랫폼(UI) 연결, DOM 직접 접근 없음: 알림창만)
 * - 앱의 저장소(IndexedDB)와 다른 곳(실제 localStorage)에 "예전에 데이터가 있었다"는 증거를 남기고,
 *   시작할 때 저장소가 비어 있는데 증거가 있으면 사용자에게 알린다.
 * - 판정 규칙은 core/js/storage_health_common.js(evaluateLoss)에 있다.
 */
(function () {
  "use strict";

  const App = window.App;
  if (!App || !App.StorageHealth || !App.Storage || !App.RefStore) return;

  // 앱 데이터는 IndexedDB에 있으므로, 증거는 그와 따로 사는 진짜 localStorage에 둔다.
  // 한계: 브라우저가 사이트 데이터를 통째로 지우면 이 증거도 같이 사라져서 알 수 없다 — 저장소만 비는 경우(손상, 부분 삭제)를 잡는다.
  // ⚠️ 키 이름이 index.html의 legacyKeyFilter(정확한 키 목록 + 'ws_' 등 접두어)에 걸리면 안 된다: 걸리면 앱을 켤 때
  // 옛 localStorage 키로 보고 IndexedDB로 옮긴 뒤 진짜 localStorage에서 지워 버려서, 저장소가 비면 증거도 같이 사라진다
  // (예: 'ws_data_witness'는 접두어 'ws_'에 걸린다). tests/run-storage-tests.js가 이 이름을 검사한다.
  const WITNESS_KEY = App.StorageKeys.DATA_WITNESS;
  const real = () => window.localStorage || null;

  function readWitness() {
    try {
      const raw = real() && real().getItem(WITNESS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  function writeWitness(counts) {
    try { if (real()) real().setItem(WITNESS_KEY, JSON.stringify({ at: new Date().toISOString(), lists: counts.lists, refs: counts.refs })); } catch { /* 증거를 못 남겨도 앱은 그대로 쓴다 */ }
  }

  // 지금 저장소에 있는 내 리스트/참고자료 개수. 리스트는 키 이름만 세므로 본문을 읽지 않는다.
  async function currentCounts() {
    const lists = App.Storage.keys().filter((k) => k.startsWith(App.StorageKeys.SAVED_LIST_PREFIX)).length;
    let refs = 0;
    try { refs = (await App.RefStore.db.listRefs()).length; } catch (e) { console.warn('[storage_health_ui.js]', e); }
    return { lists, refs };
  }

  async function check() {
    const now = await currentCounts();
    const verdict = App.StorageHealth.evaluateLoss(readWitness(), now);
    if (verdict.lost) {
      App.StorageHealth.lastLoss = verdict;
      // 한 번 알린 뒤에는 현재(빈 상태)로 증거를 갱신해서 매번 반복해 알리지 않는다.
      writeWitness(now);
      App.UI.notify(App.I18N.pick(`⚠️ 저장된 데이터가 사라진 것 같아요. 이전에는 내 리스트 ${verdict.was.lists}개, 참고자료 ${verdict.was.refs}개가 있었어요.\n브라우저가 저장 공간을 정리했을 수 있어요. 백업 파일이 있으면 "백업 파일로 복원"을 해 주세요.`,
        `⚠️ Your saved data seems to have disappeared. Before, you had ${verdict.was.lists} lists and ${verdict.was.refs} reference sets.\nThe browser may have cleaned up storage. If you have a backup file, use "Restore from backup".`));
      return verdict;
    }
    // 다른 탭이 저장 권한을 가진 동안(읽기 전용)은 이 탭의 개수가 옛것일 수 있어 증거를 건드리지 않는다.
    if (!(App.Storage.isReadOnly && App.Storage.isReadOnly())) writeWitness(now);
    return verdict;
  }

  // 앱을 열 때 한 번 판정하고, 앱을 닫거나 백그라운드로 보낼 때마다 개수를 다시 적어 둔다
  // (리스트를 지우거나 만든 걸 증거에 반영해야 "사용자가 지운 것"을 사라짐으로 오해하지 않는다).
  Promise.resolve(App.Storage.ready).then(() => App.Data && App.Data.ensureListIndex ? App.Data.ensureListIndex() : null).catch(() => null)
    .then(check)
    .catch((e) => console.warn('[storage_health_ui.js]', e));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    if (App.Storage.isReadOnly && App.Storage.isReadOnly()) return;
    currentCounts().then(writeWitness).catch(() => { /* 다음 기회에 */ });
  });

  // 사용자가 직접 데이터를 지운 뒤(데이터 관리) 증거를 지금 상태로 맞춘다 — 안 하면 다음 실행 때 "사라졌다"고 잘못 알린다.
  async function reset() { writeWitness(await currentCounts()); }

  App.StorageWatch = { check, currentCounts, readWitness, reset };
})();
