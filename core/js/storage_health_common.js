/*
 * 역할 구분:
 * - 성격: 공통 로직(순수 함수 — 저장소/DOM 접근 없음)
 * - 주 책임: 저장소 상태 판단(용량 단계, "데이터가 사라졌나" 판정)과 진단 정보 글 만들기
 * - DOM 직접 접근: 없음
 * - 실제로 브라우저에서 값을 모으고 화면에 보여 주는 건 js/storage_health_ui.js, 사라짐 증거 보관도 같은 파일.
 */

/* ========== 🩺 Storage Health Common (저장소 상태 판단) ========== */
(function () {
  "use strict";

  const WARN_PCT = 70;    // 이 이상이면 "여유가 줄었다"
  const DANGER_PCT = 90;  // 이 이상이면 "곧 가득 찬다"

  const MB = (bytes) => Math.round(bytes / 1048576);

  // navigator.storage.estimate()의 결과 → 사용량/한도/비율/단계. 쓸 수 없는 값이면 null.
  // (iOS Safari처럼 한도를 크게 잡아 주는 브라우저도 있고, 실제로 쓸 수 있는 양은 그보다 적을 수 있다 — 어림값이다.)
  function usageLevel(est) {
    if (!est || !(est.quota > 0) || !(est.usage >= 0)) return null;
    const pct = est.usage / est.quota * 100;
    return {
      usedMB: MB(est.usage),
      quotaMB: MB(est.quota),
      pct: Math.round(pct * 10) / 10,
      level: pct >= DANGER_PCT ? 'danger' : (pct >= WARN_PCT ? 'warn' : 'ok')
    };
  }

  // "예전에 데이터가 있었는데 지금은 없다"를 판정한다.
  //  · witness = 이전에 본 개수 { at, lists, refs } (js/storage_health_ui.js의 사라짐 감시가 앱의 저장소와 다른 곳에 남겨 둔 증거)
  //  · current = 지금 개수 { lists, refs }
  // 브라우저가 사이트 데이터를 전부 지우면 증거도 같이 사라져 알 수 없다 — 이 판정은 "저장소(IndexedDB)만 비었을 때"를 잡는다.
  // 내 리스트·참고자료가 둘 다 0개가 됐을 때만 "사라짐"으로 본다(일부만 줄어든 건 사용자가 지운 것일 수 있다).
  function evaluateLoss(witness, current) {
    if (!witness) return { lost: false };
    const wasLists = Number(witness.lists) || 0, wasRefs = Number(witness.refs) || 0;
    const nowLists = Number(current && current.lists) || 0, nowRefs = Number(current && current.refs) || 0;
    const lost = (wasLists + wasRefs) >= 1 && (nowLists + nowRefs) === 0;
    return { lost, was: { lists: wasLists, refs: wasRefs, at: witness.at || null }, now: { lists: nowLists, refs: nowRefs } };
  }

  // 점검 결과 하나(통과/주의/실패)를 줄 표시용 기호로.
  function statusIcon(status) { return status === 'ok' ? '✅' : (status === 'warn' ? '⚠️' : '❌'); }

  // 진단 정보 글. 폰에서 문제가 났을 때 사용자가 복사해서 보내면 원인을 파악할 수 있게, 기기·브라우저 기능·저장소 상태·최근 오류를 한 번에 담는다.
  // 리스트 이름 같은 개인 내용은 넣지 않는다(개수만). 참고자료는 이름과 문장 수만(자료 종류를 알아야 해서).
  // info = { at, userAgent, secureContext, features:{이름:bool}, storage:{usedMB,quotaMB,pct,persisted}|null,
  //          counts:{keys,lists,refs,refItems}, selfTest:{ok,ms,error}|null, refChecks:[{name,count,ok,problems}],
  //          writeErrors:[{at,key,name,message}], swallowed:{since,items:[{tag,count,lastMessage,lastAt}]}|없음,
  //          tabState, loss:{lost,was,now}|null }
  function buildReport(info) {
    const L = [];
    const yn = (v) => (v ? 'yes' : 'no');
    L.push('ws_mobile storage report');
    L.push('time: ' + (info.at || ''));
    L.push('userAgent: ' + (info.userAgent || ''));
    L.push('secureContext: ' + yn(info.secureContext));
    const f = info.features || {};
    L.push('features: ' + Object.keys(f).sort().map((k) => k + '=' + yn(f[k])).join(', '));
    if (info.storage) {
      L.push(`storage: used ${info.storage.usedMB} MB / quota ${info.storage.quotaMB} MB (${info.storage.pct}%), persisted=${info.storage.persisted}`);
    } else {
      L.push('storage: estimate unavailable');
    }
    const c = info.counts || {};
    L.push(`counts: keys=${c.keys}, lists=${c.lists}, references=${c.refs} (${c.refItems} sentences)`);
    L.push('tab: ' + (info.tabState || 'unknown'));
    if (info.selfTest) L.push(`selfTest: ${info.selfTest.ok ? 'ok' : 'FAILED'} (${info.selfTest.ms} ms)${info.selfTest.error ? ' ' + info.selfTest.error : ''}`);
    else L.push('selfTest: skipped');
    (info.refChecks || []).forEach((r) => L.push(`reference "${r.name}" (${r.count}): ${r.ok ? 'ok' : 'PROBLEM ' + r.problems.join(',')}`));
    if (info.loss && info.loss.lost) L.push(`dataLoss: suspected (was lists=${info.loss.was.lists}, refs=${info.loss.was.refs} at ${info.loss.was.at})`);
    const errs = info.writeErrors || [];
    L.push('writeErrors: ' + (errs.length === 0 ? 'none' : ''));
    errs.forEach((e) => L.push(`  ${e.at} ${e.name} key=${e.key} ${e.message}`));
    if (info.swallowed) {
      // since를 날짜까지 찍는 이유: 기록은 메모리에만 있어서 앱이 닫혔다 열리면 사라진다 — since가 바뀐 걸로 사용자가 그 사실을 알아챈다.
      const pad = (n) => String(n).padStart(2, '0');
      const d = new Date(info.swallowed.since); // date-lint: 시각 표시용 ISO 타임스탬프
      const since = isNaN(d.getTime()) ? '?' : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      const items = info.swallowed.items || [];
      L.push(`swallowed (since ${since}): ` + (items.length === 0 ? 'none' : items.length + ' kinds'));
      items.forEach((it) => {
        const t = new Date(it.lastAt); // date-lint: 시각 표시용 ISO 타임스탬프
        const last = isNaN(t.getTime()) ? '?' : `${pad(t.getHours())}:${pad(t.getMinutes())}`;
        L.push(`  ${it.tag} x${it.count} last=${last} ${it.lastMessage}`);
      });
    }
    return L.join('\n');
  }

  window.App = window.App || {};
  window.App.StorageHealth = Object.assign(window.App.StorageHealth || {}, { usageLevel, evaluateLoss, statusIcon, buildReport, WARN_PCT, DANGER_PCT });
})();
