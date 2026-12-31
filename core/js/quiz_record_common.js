/* =========================================================
 * 퀴즈 한 판 기록과 같은 조건 최고 기록 (App.QuizRecords)
 * - 객관식·OX·주관식을 끝까지 푼 판마다 로그 한 건을 쌓고(최근 500판), 결과지가 "같은 조건의 최고 기록"·"지난번 같은 조건 판"과
 *   비교해 보여 주게 한다. 중간에 버린 판은 partial:true(푼 문제 수만큼의 정답률)로 로그에만 남고, 표 집계·최고 기록·"지난번"에는
 *   들어가지 않는다 — 문제 수가 판마다 제각각이라 같은 조건이 아니어서. 일시정지 뒤 이어 푸는 판은 버린 게 아니다.
 * - 주관식은 시계를 안 재므로 sec이 null이고, 시간이 없어 최고 기록도 만들지 않는다(로그와 지난번 비교만).
 * - 로그 항목의 byDir({방향: {c, t}}, 푼 적 없는 방향은 키 없음)과 src('normal'|'forced'|'weak')는 나중에 붙은 필드다.
 *   옛 항목엔 없으므로 읽는 쪽은 "byDir 없으면 direction 하나로 전부 푼 것"으로 해석한다.
 * - OX 판엔 oxFake(가짜 짝 비율 %)도 남는다 — 찍기 보정의 기준선이 비율에 따라 달라서. 옛 항목엔 없으므로 50으로 읽는다.
 * - 비교 기준(= 최고 기록 키)은 문제 수 + 답 방식 + 목표 정답률 셋뿐이다. 방향·리스트·범위는 판마다 다르게 쓰는 일이 잦아
 *   기준에 넣으면 기록이 잘게 쪼개지므로 로그에만 남긴다. 시간을 줄이려고 아무렇게나 눌러 정답률이 떨어진 판이 최고
 *   기록을 차지하지 않도록, 정답률이 목표 이상인 판만 최고 기록 후보가 된다(미달 판도 로그엔 남는다).
 * - 로그·최고 기록 계산은 순수 함수라 DOM을 모른다(테스트: tests/run-core-tests.js). 저장만 App.Storage에 맡기고,
 *   비교 결과는 저장 전에 계산해 두므로 저장 문제가 결과지 표시를 막지 않는다.
 * - habit(통계 "습관" 탭)은 판 기록이 아니라 studyLog(날짜별 넘긴 카드·문제 수)를 읽는 집계다 — 판 날짜는 달력의 "그날 끝낸 판 수"에만 쓴다.
 * - 저장 키 두 개는 일반 App.Storage 키라 백업·복원에 자동으로 실린다(js/backup_restore.js는 Storage.keys() 전부를 담는다).
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};

  const LOG_KEY = window.App.StorageKeys.QUIZ_RUN_LOG;
  const BEST_KEY = window.App.StorageKeys.QUIZ_BEST;
  const LOG_MAX = 500;
  const TARGET_MIN = 10;
  const TARGET_MAX = 100;
  const TARGET_DEFAULT = 90;

  const OX_FAKE_MIN = 10;
  const OX_FAKE_MAX = 90;
  const OX_FAKE_DEFAULT = 50;

  // OX 가짜 짝 비율(%). 퀴즈 엔진의 _buildOxPlan과 같은 범위여야 한다 — 기록한 값이 실제 판의 비율과 어긋나면 찍기 기준선이 틀어진다.
  function clampOxFake(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n === 0) return OX_FAKE_DEFAULT;
    return Math.max(OX_FAKE_MIN, Math.min(OX_FAKE_MAX, n));
  }

  function clampTarget(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return TARGET_DEFAULT;
    return Math.max(TARGET_MIN, Math.min(TARGET_MAX, n));
  }

  // 로그 한 건 만들기. ms는 일시정지를 뺀 총 소요 시간. 목표 달성 여부는 반올림한 정답률이 아니라 맞힌 수로 센다
  // (89.6%가 "90%"로 보이는 판이 목표 90%를 채운 것으로 잘못 치이지 않게).
  function makeEntry(p) {
    const total = Math.max(0, Math.floor(Number(p.total) || 0));
    const correct = Math.max(0, Math.min(total, Math.floor(Number(p.correct) || 0)));
    const target = clampTarget(p.targetRate);
    const mode = p.mode === 'ox' || p.mode === 'typing' ? p.mode : 'choice';
    const entry = {
      date: p.dateIso || new Date().toISOString(),
      sec: (mode === 'typing' || typeof p.ms !== 'number' || !Number.isFinite(p.ms)) ? null : Math.round(p.ms / 100) / 10,
      rate: total > 0 ? Math.round(correct / total * 1000) / 10 : 0,
      correct,
      total,
      mode,
      direction: String(p.direction || 'wordToMeaning'),
      byDir: p.byDir && typeof p.byDir === 'object' ? p.byDir : {},
      src: p.src === 'forced' || p.src === 'weak' ? p.src : 'normal',
      partial: p.partial === true,
      targetRate: target,
      achieved: total > 0 && correct * 100 >= target * total,
      list: p.list ? String(p.list) : '',
      range: p.range && p.range.start != null ? { start: p.range.start, end: p.range.end } : null
    };
    if (mode === 'ox') entry.oxFake = clampOxFake(p.oxFake);
    return entry;
  }

  // 옛 항목(src 필드 없음)은 일반 판으로 본다(filterLogs와 같은 규칙).
  function _srcOf(e) { return (e && e.src) || 'normal'; }

  function bestKey(entry) {
    return entry.mode + '|' + entry.total + '|' + entry.targetRate;
  }

  // 이 판을 같은 조건의 최고 기록과 견준다. bests: { 키: { sec, date } }.
  // status: 'none'(주관식·일반 판이 아닌 판 — 최고 기록 없음) | 'missed'(목표 미달, 기록 제외) | 'first'(첫 기록) | 'record'(신기록) | 'slower'(최고보다 느리거나 같음)
  // diffSec: 이번 시간 − 최고 시간(첫 기록·미달이면 null). bestSec: 비교한 옛 최고(없으면 null).
  function compare(entry, bests) {
    if (entry.partial) return { status: 'none', targetRate: entry.targetRate, bestSec: null, diffSec: null, src: _srcOf(entry) };
    const base = { status: 'missed', targetRate: entry.targetRate, bestSec: null, diffSec: null, src: _srcOf(entry) };
    // 약한 단어·일회용 풀 판은 정답률·문제 구성이 일반 판과 달라 최고 기록에서 뺀다. 키(bestKey)는 이미 저장된 모양이라 안 바꾸고 여기서 거른다.
    if (_srcOf(entry) !== 'normal') return Object.assign(base, { status: 'none' });
    if (entry.mode === 'typing' || !Number.isFinite(entry.sec)) return Object.assign(base, { status: 'none' });
    if (!entry.achieved) return base;
    const prev = bests && bests[bestKey(entry)];
    if (!prev || !Number.isFinite(prev.sec)) return Object.assign(base, { status: 'first' });
    const diff = Math.round((entry.sec - prev.sec) * 10) / 10;
    return Object.assign(base, { status: diff < 0 ? 'record' : 'slower', bestSec: prev.sec, diffSec: diff });
  }

  // 같은 조건(bestKey)·같은 출처(src)의 바로 앞 판. 목표 미달 판도 "지난번"으로 친다 — 최고 기록과 달리 직전 상태를 보는 용도라서.
  // 출처를 맞추는 건 약한 단어만 푼 판이 다음 일반 판의 "지난번"이 되지 않게(또는 그 반대) 하려는 것.
  function previousSame(logs, entry) {
    const list = Array.isArray(logs) ? logs : [];
    const key = bestKey(entry);
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e && !e.partial && bestKey(e) === key && _srcOf(e) === _srcOf(entry)) return { rate: e.rate, sec: Number.isFinite(e.sec) ? e.sec : null, date: e.date };
    }
    return null;
  }

  // 로그에 한 건 더하고(500판 넘으면 오래된 것부터 버림), 신기록·첫 기록이면 최고 기록을 갈아 끼운다. 입력은 건드리지 않는다.
  // result.prev는 로그에 넣기 전에 찾아야 해서 여기서 붙인다(넣은 뒤엔 이번 판이 바로 앞 판이 된다).
  function apply(logs, bests, entry) {
    const result = compare(entry, bests);
    result.prev = entry.partial ? null : previousSame(logs, entry);
    const nextLogs = (Array.isArray(logs) ? logs : []).concat([entry]);
    const trimmed = nextLogs.length > LOG_MAX ? nextLogs.slice(nextLogs.length - LOG_MAX) : nextLogs;
    const nextBests = Object.assign({}, bests || {});
    if (result.status === 'first' || result.status === 'record') {
      nextBests[bestKey(entry)] = { sec: entry.sec, date: entry.date };
    }
    return { logs: trimmed, bests: nextBests, result };
  }

  // 로그를 조건으로 거르는 순수 함수(summarize가 쓴다). 주어진 조건만 본다(없는 조건은 통과).
  // cond: { mode, total, targetRate, direction, list, achieved, src } — src는 옛 항목(필드 없음)을 'normal'로 본다.
  function filterLogs(logs, cond) {
    const c = cond || {};
    return (Array.isArray(logs) ? logs : []).filter(function (e) {
      return (c.mode === undefined || e.mode === c.mode) &&
        (c.total === undefined || e.total === c.total) &&
        (c.targetRate === undefined || e.targetRate === c.targetRate) &&
        (c.direction === undefined || e.direction === c.direction) &&
        (c.list === undefined || e.list === c.list) &&
        (c.achieved === undefined || e.achieved === c.achieved) &&
        (c.src === undefined || (e.src || 'normal') === c.src);
    });
  }

  // ── 통계 창 "퀴즈 기록" 표 ────────────────────────────────
  // 칸 = 답 방식 × 방향. 한 판은 byDir이 있으면 방향별 c/t로 두 칸에 나뉘어 들어가고, 없는 옛 항목은 direction 한 칸에
  // 전부 들어간다. 옛 항목 중 direction이 'mixed'인 판은 나눌 수 없어 칸엔 못 넣고 mixed로 따로 센다(행 합계에는 포함).
  // adj(찍기 보정)는 보조 숫자다: (a−b)/(1−b), b는 찍어서 맞힐 몫(기준선) — 객관식 .25(보기 4개 기준이라 작은 리스트에서
  // 보기가 더 적게 나오면 실제보다 후하게 깎인다), 주관식 0, OX는 max(f, 1−f)(가짜 비율 f를 알고 한쪽만 누르는 보수적 추정이라
  // 반반으로 찍는 사람에겐 실제보다 낮게 나올 수 있다). 한 칸에 비율이 다른 판이 섞이면 문제 수로 가중한 평균 기준선을 쓴다.
  // 방식끼리 합친 총점은 의도적으로 만들지 않는다(가중치 보류).
  // secPerQ는 한 방향만 푼 판의 sec만 쓴다(섞기 판은 문제별 시간이 없어 행 합계에만 들어간다). 주관식은 sec이 없다.
  const SUM_MODES = ['choice', 'ox', 'typing'];
  const SUM_DIRS = ['wordToMeaning', 'meaningToWord'];

  function _newCell() { return { runs: 0, c: 0, t: 0, secSum: 0, secT: 0, guessSum: 0 }; }

  // 이 판이 문제 하나당 찍어서 맞힐 몫.
  function _baseline(mode, e) {
    if (mode === 'typing') return 0;
    if (mode === 'ox') { const f = clampOxFake(e.oxFake) / 100; return Math.max(f, 1 - f); }
    return 0.25;
  }

  // b는 최대 .9(OX 비율 클램프)라 분모가 0이 되지 않는다.
  function _adjusted(b, a) {
    return Math.max(0, (a - b) / (1 - b));
  }

  // 기록이 이만큼은 쌓여야 정답률을 믿고 비교한다(판 3 미만이거나 문제 30 미만이면 "기록 부족").
  const MIN_RUNS = 3;
  const MIN_QUESTIONS = 30;
  const REC_GAP_PTS = 10;

  function _finishCell(cell) {
    return {
      runs: cell.runs, c: cell.c, t: cell.t,
      enough: cell.runs >= MIN_RUNS && cell.t >= MIN_QUESTIONS,
      rate: cell.t > 0 ? cell.c / cell.t : null,
      adj: cell.t > 0 ? _adjusted(cell.guessSum / cell.t, cell.c / cell.t) : null,
      secPerQ: cell.secT > 0 ? cell.secSum / cell.secT : null
    };
  }

  // cond: { sinceKey('YYYY-MM-DD' 이후), list, src } — 없는 조건은 통과.
  function summarize(logs, cond) {
    const c = cond || {};
    let list = filterLogs(logs, { list: c.list, src: c.src }).filter(function (e) { return !e.partial; });
    if (c.sinceKey) list = list.filter(function (e) { return window.App.Time.toDateKey(e.date) >= c.sinceKey; });
    const cells = {};
    const rows = {};
    SUM_MODES.forEach(function (m) {
      cells[m] = { wordToMeaning: _newCell(), meaningToWord: _newCell() };
      rows[m] = _newCell();
    });
    const mixed = _newCell();
    list.forEach(function (e) {
      const mode = SUM_MODES.indexOf(e.mode) >= 0 ? e.mode : 'choice';
      const row = rows[mode];
      const hasSec = typeof e.sec === 'number' && Number.isFinite(e.sec) && mode !== 'typing';
      const b = _baseline(mode, e);
      row.runs++; row.c += e.correct; row.t += e.total; row.guessSum += e.total * b;
      if (hasSec) { row.secSum += e.sec; row.secT += e.total; }
      const byDir = e.byDir && typeof e.byDir === 'object' && Object.keys(e.byDir).length ? e.byDir : null;
      const parts = byDir
        ? SUM_DIRS.filter(function (d) { return byDir[d]; }).map(function (d) { return { d: d, c: byDir[d].c, t: byDir[d].t }; })
        : (SUM_DIRS.indexOf(e.direction) >= 0 ? [{ d: e.direction, c: e.correct, t: e.total }] : []);
      if (!parts.length) { mixed.runs++; mixed.c += e.correct; mixed.t += e.total; mixed.guessSum += e.total * b; return; }
      parts.forEach(function (p) {
        const cell = cells[mode][p.d];
        cell.runs++; cell.c += p.c; cell.t += p.t; cell.guessSum += p.t * b;
        if (hasSec && parts.length === 1) { cell.secSum += e.sec; cell.secT += p.t; }
      });
    });
    const out = { runs: list.length, cells: {}, rows: {}, mixed: mixed.runs > 0 ? _finishCell(mixed) : null };
    SUM_MODES.forEach(function (m) {
      out.cells[m] = {};
      SUM_DIRS.forEach(function (d) { out.cells[m][d] = _finishCell(cells[m][d]); });
      out.rows[m] = _finishCell(rows[m]);
    });
    return out;
  }

  // 추천 — 같은 답 방식 안에서 두 방향 칸이 모두 기록이 충분하고 정답률 차이가 10%p 이상이면 약한 방향을 알려 준다.
  // 답 방식끼리는 견주지 않는다(OX는 찍어도 반은 맞아 원래 높게 나온다). 여러 방식이 걸리면 차이가 가장 큰 하나만.
  // 반환: { mode, weakDir, gapPts(정수 %p), runs(두 방향 칸 중 판이 적은 쪽 — 섞기 판은 두 칸에 다 들어가므로 합치지 않는다) } | null
  function recommend(sum) {
    let best = null;
    SUM_MODES.forEach(function (m) {
      const a = sum.cells[m].wordToMeaning;
      const b = sum.cells[m].meaningToWord;
      if (!a.enough || !b.enough) return;
      const gap = Math.round(Math.abs(a.rate - b.rate) * 1000) / 10;
      if (gap < REC_GAP_PTS || (best && gap <= best.gap)) return;
      best = { gap: gap, mode: m, weakDir: a.rate < b.rate ? 'wordToMeaning' : 'meaningToWord', runs: Math.min(a.runs, b.runs) };
    });
    return best ? { mode: best.mode, weakDir: best.weakDir, gapPts: Math.round(best.gap), runs: best.runs } : null;
  }

  // ── 저장 ────────────────────────────────────────────────
  let _fallbackLogs = [];   // App.Storage가 없는 환경(테스트 등)에서만 쓰는 메모리 보관
  let _fallbackBests = {};

  function _storage() {
    const S = window.App && window.App.Storage;
    return (S && typeof S.getJSON === 'function' && typeof S.setJSON === 'function') ? S : null;
  }

  function getLogs() {
    const S = _storage();
    const v = S ? S.getJSON(LOG_KEY, []) : _fallbackLogs;
    return Array.isArray(v) ? v : [];
  }

  function getBests() {
    const S = _storage();
    const v = S ? S.getJSON(BEST_KEY, {}) : _fallbackBests;
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  }

  // 판이 끝날 때 한 번 부른다. 비교 결과는 저장 전에 이미 계산돼 있다. App.Storage는 쓰기 실패를 던지지 않고
  // 자체 재시도·경고로 처리하므로(core/js/storage_common.js) 여기서 따로 감싸지 않는다.
  function record(entry) {
    const out = apply(getLogs(), getBests(), entry);
    const S = _storage();
    if (S) { S.setJSON(LOG_KEY, out.logs); S.setJSON(BEST_KEY, out.bests); }
    else { _fallbackLogs = out.logs; _fallbackBests = out.bests; }
    return out.result;
  }

  // 습관 — 연속 공부 일수·최근 35일 달력·7일 평균. studyLog는 {'YYYY-MM-DD': 넘긴 카드+푼 문제+읽은 문장 수}(앱 전체, 리스트 구분 없음)라
  // "공부한 날" = 값 > 0이다. 오늘 아직 0이면 어제부터 센다(아침에 연속이 0일로 보이지 않게). runLogs는 판 날짜(ISO)만 쓴다.
  function habit(studyLog, runLogs, todayKey) {
    const T = window.App.Time;
    const log = (studyLog && typeof studyLog === 'object') ? studyLog : {};
    const cnt = function (k) { const n = Number(log[k]); return n > 0 && Number.isFinite(n) ? n : 0; };
    const runsBy = {};
    (Array.isArray(runLogs) ? runLogs : []).forEach(function (e) {
      const k = T.toDateKey(e && e.date);
      if (k) runsBy[k] = (runsBy[k] || 0) + 1;
    });
    const todayDone = cnt(todayKey) > 0;
    let streak = 0;
    for (let k = todayDone ? todayKey : T.addDays(todayKey, -1); cnt(k) > 0; k = T.addDays(k, -1)) streak++;
    let best = 0;
    let run = 0;
    let prev = '';
    Object.keys(log).filter(function (k) { return T.toDateKey(k) === k && cnt(k) > 0; }).sort().forEach(function (k) {
      run = (prev && T.addDays(prev, 1) === k) ? run + 1 : 1;
      if (run > best) best = run;
      prev = k;
    });
    const days = [];
    for (let i = 34; i >= 0; i--) {
      const key = T.addDays(todayKey, -i);
      days.push({ key: key, count: cnt(key), runs: runsBy[key] || 0 });
    }
    const avg7 = days.slice(-7).reduce(function (s, d) { return s + d.count; }, 0) / 7;
    return { streak: streak, todayDone: todayDone, bestStreak: Math.max(best, streak), days: days, avg7: avg7 };
  }

  window.App.QuizRecords = {
    LOG_MAX, TARGET_MIN, TARGET_MAX, TARGET_DEFAULT, OX_FAKE_MIN, OX_FAKE_MAX,
    clampTarget, clampOxFake, makeEntry, bestKey, compare, previousSame, apply, filterLogs, summarize, recommend, habit, getLogs, getBests, record
  };
})();
