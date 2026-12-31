/* =========================================================
 * 분할 라운드 — 퀴즈(App.SplitRounds)·깜박이(App.StudyRounds)
 * - 리스트를 R개씩 쪼개 진행 위치를 리스트마다 기억하고, 결과지의 "다음"만 눌러 이어 가게 한다.
 *   세트 개념은 없다. 리스트마다 { r: 라운드 크기, pos: 다음 시작 번호, rpos: 거꾸로 진행 때의 위치, laps: 끝까지 돈 바퀴 수 } 넷뿐이다.
 * - 위치(pos)는 순서(몇 번째)가 아니라 단어 번호(num)다. 범위(startIdx/endIdx)가 번호로 걸러지므로 시작 번호가 1이
 *   아닌 리스트(501~550 등)에서도 같은 말이 된다. 번호가 듬성듬성해도 pos 이상인 첫 번호부터 R개를 센다.
 * - 라운드 계산(plan)·위치 이동(advance)은 순수 함수라 DOM을 모른다(테스트: tests/run-core-tests.js).
 *   위치는 라운드를 끝까지 마칠 때(complete — 퀴즈 결과지, 깜박이 자연 종료)만 넘어간다. 중간에 그만두거나 "틀린 것만 다시 풀기"는 부르지 않는다.
 * - 켜져 있으면 prepareRound가 이번 라운드를 기존 범위·문제 수 설정(startIdx/endIdx/quizCount, 깜박이는 범위만)에 써 넣는다.
 *   범위를 읽는 곳이 여럿(필터·풀·보기 후보·칩)이라 한 곳에서 덮어쓰는 쪽이 가장 단순하고 서로 어긋나지 않는다.
 *   그래서 분할 모드를 끈 뒤에도 마지막 라운드의 범위·문제 수가 남는다.
 * - 거꾸로 진행(splitRoundReverse)을 켜면 맨 뒤 번호부터 R개씩 앞으로 거슬러 간다. 정방향 위치(pos)와 섞이면 한쪽을 되돌릴 때
 *   자리가 엉키므로 거꾸로 위치(rpos = 다음 라운드의 가장 큰 번호, 0이면 맨 뒤)를 따로 기억하고, 바퀴 수(laps)만 같이 센다.
 * - 저장 키(splitRounds·studySplitRounds)는 일반 App.Storage 키라 백업·복원에 자동으로 실린다. 저장 실패가 퀴즈를 막지 않도록
 *   App.Storage가 던지지 않는 점(core/js/storage_common.js)을 그대로 믿고, 읽기 쪽은 모양이 틀리면 기본값으로 돌린다.
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};

  const KEY = window.App.StorageKeys.SPLIT_ROUNDS;
  const STUDY_KEY = window.App.StorageKeys.STUDY_SPLIT_ROUNDS;
  const R_DEFAULT = 100;
  const R_MAX = 100000;
  const NO_NAME = '(no name)';

  function clampR(v) {
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n)) return R_DEFAULT;
    return Math.max(1, Math.min(R_MAX, n));
  }

  // 정렬된 중복 없는 번호 배열. 숫자가 아닌 번호(회화 문장 해시 등)는 빠진다.
  function numsOf(vocab) {
    const seen = new Set();
    (Array.isArray(vocab) ? vocab : []).forEach(function (v, i) {
      const n = Number(v && v.num !== undefined ? v.num : i + 1);
      if (Number.isFinite(n)) seen.add(n);
    });
    return Array.from(seen).sort(function (a, b) { return a - b; });
  }

  // 이번 라운드. pos가 비었거나 0 이하면 처음, 마지막 번호를 넘었으면 처음으로 맞춘다(리스트 길이가 바뀐 경우).
  // 반환: { r, pos(맞춘 값), start, end, count, last(이 라운드가 리스트 끝까지인가), corrected } — 번호가 없으면 null.
  // rev가 참이면 거꾸로: pos는 라운드의 가장 큰 번호(비었거나 범위 밖이면 맨 뒤), last는 리스트 처음까지 닿았는가.
  function plan(nums, r, pos, rev) {
    if (!Array.isArray(nums) || nums.length === 0) return null;
    const R = clampR(r);
    if (rev) {
      let q = Math.floor(Number(pos));
      if (!Number.isFinite(q) || q < 1) q = nums[nums.length - 1];
      let hi = -1;
      for (let i = nums.length - 1; i >= 0; i--) { if (nums[i] <= q) { hi = i; break; } }
      if (hi < 0) hi = nums.length - 1;
      const lo = Math.max(hi - R + 1, 0);
      return {
        r: R, pos: nums[hi], start: nums[lo], end: nums[hi], count: hi - lo + 1,
        last: lo === 0, corrected: nums[hi] !== Math.floor(Number(pos)), rev: true
      };
    }
    let p = Math.floor(Number(pos));
    if (!Number.isFinite(p) || p < 1) p = 1;
    let idx = nums.findIndex(function (n) { return n >= p; });
    if (idx < 0) idx = 0;
    const endIdx = Math.min(idx + R, nums.length) - 1;
    return {
      r: R, pos: nums[idx], start: nums[idx], end: nums[endIdx], count: endIdx - idx + 1,
      last: endIdx === nums.length - 1, corrected: nums[idx] !== Math.floor(Number(pos))
    };
  }

  // 라운드를 끝까지 푼 뒤의 상태. 리스트 끝까지 풀었으면 처음으로 돌리고 바퀴 수를 센다. 입력은 건드리지 않는다.
  // state.rev가 참이면 거꾸로: pos는 거꾸로 위치(rpos)이고, 한 바퀴를 돌면 맨 뒤로 돌아간다.
  function advance(nums, state) {
    const rev = !!(state && state.rev);
    const cur = plan(nums, state && state.r, state && state.pos, rev);
    const laps = Math.max(0, Math.floor(Number(state && state.laps)) || 0);
    if (!cur) return { state: { r: clampR(state && state.r), pos: rev ? 0 : 1, laps }, wrapped: false, round: null };
    if (rev) {
      if (cur.last) return { state: { r: cur.r, pos: nums[nums.length - 1], laps: laps + 1 }, wrapped: true, round: cur };
      let prev = nums[0];
      for (let i = nums.length - 1; i >= 0; i--) { if (nums[i] < cur.start) { prev = nums[i]; break; } }
      return { state: { r: cur.r, pos: prev, laps }, wrapped: false, round: cur };
    }
    if (cur.last) return { state: { r: cur.r, pos: nums[0], laps: laps + 1 }, wrapped: true, round: cur };
    const nextIdx = nums.findIndex(function (n) { return n > cur.end; });
    return { state: { r: cur.r, pos: nums[nextIdx], laps }, wrapped: false, round: cur };
  }

  // ── 퀴즈용·깜박이용 두 벌 ───────────────────────────────
  // 깜박이로 먼저 훑고 퀴즈는 따로 따라가는 식으로 쓰므로 진행 위치·켜짐을 따로 둔다. 계산(plan/advance)만 같이 쓴다.
  // 저장 키를 매개변수로 넘기지 않고 둘 중 하나를 고르는 건 tools/storage-keys-scan.js가 키 이름을 따라가게 하려는 것이다.
  function make(study) {
    const onKey = study ? 'studyRoundOn' : 'splitRoundOn';
    const revKey = study ? 'studyRoundReverse' : 'splitRoundReverse';
    let _fallback = {};   // App.Storage가 없는 환경(테스트 등)에서만 쓰는 메모리 보관

    function _storage() {
      const S = window.App && window.App.Storage;
      return (S && typeof S.getJSON === 'function' && typeof S.setJSON === 'function') ? S : null;
    }

    function _all() {
      const S = _storage();
      const v = S ? (study ? S.getJSON(STUDY_KEY, {}) : S.getJSON(KEY, {})) : _fallback;
      return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
    }

    function getState(listName) {
      const s = _all()[nameKey(listName)];
      const laps = s ? Math.max(0, Math.floor(Number(s.laps)) || 0) : 0;
      const pos = s ? Math.floor(Number(s.pos)) : 1;
      const rpos = s ? Math.floor(Number(s.rpos)) : 0;
      return { r: clampR(s && s.r !== undefined ? s.r : R_DEFAULT), pos: Number.isFinite(pos) && pos >= 1 ? pos : 1, rpos: Number.isFinite(rpos) && rpos >= 1 ? rpos : 0, laps };
    }

    function setState(listName, state) {
      const all = Object.assign({}, _all());
      const laps = Math.max(0, Math.floor(Number(state && state.laps)) || 0);
      const pos = Math.floor(Number(state && state.pos));
      // rpos를 안 넘기는 호출(크기·정방향 위치만 바꾸는 곳)이 거꾸로 위치를 지우지 않게 이미 저장된 값을 이어 둔다.
      const rpos = Math.floor(Number(state && state.rpos !== undefined ? state.rpos : getState(listName).rpos));
      all[nameKey(listName)] = { r: clampR(state && state.r), pos: Number.isFinite(pos) && pos >= 1 ? pos : 1, rpos: Number.isFinite(rpos) && rpos >= 1 ? rpos : 0, laps };
      const S = _storage();
      if (!S) _fallback = all;
      else if (study) S.setJSON(STUDY_KEY, all);
      else S.setJSON(KEY, all);
    }

    // ── 앱 상태와 잇는 부분 (App.State만 읽고 DOM은 모른다) ──
    function isOn() {
      const State = window.App && window.App.State;
      return !!(State && State.getSetting && State.getSetting(onKey));
    }

    function isReverse() {
      const State = window.App && window.App.State;
      return !!(State && State.getSetting && State.getSetting(revKey));
    }

    // 지금 리스트의 이번 라운드(꺼져 있거나 번호가 없으면 null). 저장된 위치가 범위를 벗어났으면 맞춰 다시 저장한다.
    function currentRound() {
      if (!isOn()) return null;
      const name = _listName();
      const st = getState(name);
      const rev = isReverse();
      const p = plan(_nums(), st.r, rev ? st.rpos : st.pos, rev);
      if (!p) return null;
      if (p.pos !== (rev ? st.rpos : st.pos)) setState(name, rev ? { r: st.r, pos: st.pos, rpos: p.pos, laps: st.laps } : { r: st.r, pos: p.pos, laps: st.laps });
      return Object.assign({ listName: name, laps: st.laps }, p);
    }

    // 이번 라운드를 범위 설정(startIdx/endIdx, 퀴즈면 문제 수 quizCount도)에 써 넣고 필터 캐시를 비운다. 켜져 있지 않으면 null(아무것도 안 건드림).
    function prepareRound() {
      const round = currentRound();
      if (!round) return null;
      const State = window.App.State;
      const Settings = window.App.Settings;
      if (Settings && Settings.set) {
        Settings.set('startIdx', round.start);
        Settings.set('endIdx', round.end);
        if (!study) Settings.set('quizCount', round.count);
      }
      if (State && State.clearCache) State.clearCache();
      const UI = window.App.UI;
      if (UI) {
        if (UI.uiUpdateRangeLabels) UI.uiUpdateRangeLabels(round.start, round.end);
        if (!study && UI.uiUpdateQuizCountLabel) UI.uiUpdateQuizCountLabel(round.count);
      }
      return round;
    }

    // 라운드를 끝까지 마쳤을 때(퀴즈 결과지·깜박이 자연 종료) 한 번 부른다. 위치를 넘기고 알림에 보일 다음 라운드를 돌려준다.
    function complete(round) {
      if (!round) return null;
      const nums = _nums();
      const rev = !!round.rev;
      const out = _moveOn(round, nums);
      const next = plan(nums, out.state.r, out.state.pos, rev);
      // 칩에는 다음 라운드를 보여 준다. 범위·문제 수 설정은 일부러 그대로 둔다 — 결과지의 "틀린 것만 다시 풀기"가 방금 끝난
      // 라운드의 단어로 보기를 만들게 하려는 것이고, 다음 시작 때 prepareRound가 맞춘다.
      const UI = window.App.UI;
      if (next && UI) {
        if (UI.uiUpdateRangeLabels) UI.uiUpdateRangeLabels(next.start, next.end);
        if (!study && UI.uiUpdateQuizCountLabel) UI.uiUpdateQuizCountLabel(next.count);
      }
      return {
        listName: round.listName, start: round.start, end: round.end, count: round.count,
        wrapped: out.wrapped, laps: out.state.laps, next: next ? { start: next.start, end: next.end, count: next.count } : null
      };
    }

    // 저장된 위치를 이 라운드 다음으로 넘긴다(거꾸로면 rpos만, 정방향 위치는 그대로).
    function _moveOn(round, nums) {
      const rev = !!round.rev;
      const out = advance(nums, { r: round.r, pos: rev ? round.end : round.start, laps: round.laps, rev });
      setState(round.listName, rev ? { r: out.state.r, pos: getState(round.listName).pos, rpos: out.state.pos, laps: out.state.laps } : out.state);
      return out;
    }

    // 이번 라운드를 범위에 써 넣고 poolFn()으로 풀을 만든다. 필터(외운 것 빼기 등)로 풀이 비면 그 라운드에 계속 멈춰 있게 되므로
    // 볼 것이 있는 라운드까지 위치를 넘기고 알린다. 한 바퀴를 다 돌아도 비면 위치를 되돌리고 빈 풀을 돌려준다(부른 쪽이 "없음" 안내).
    // 반환: { round(꺼져 있으면 null), pool, skipped(건너뛴 라운드 수) }.
    function prepareRoundWithPool(poolFn) {
      let round = prepareRound();
      let pool = poolFn();
      if (!round || pool.length) return { round, pool, skipped: 0 };
      const name = round.listName;
      const saved = getState(name);
      const nums = _nums();
      const rounds = Math.ceil(nums.length / round.r);
      let skipped = 0;
      while (!pool.length && skipped < rounds - 1) {
        _moveOn(round, nums);
        skipped++;
        round = prepareRound();
        pool = poolFn();
      }
      if (!pool.length) {
        setState(name, saved);
        return { round: prepareRound(), pool, skipped: 0 };
      }
      const UI = window.App.UI;
      const I18N = window.App.I18N;
      if (UI && UI.showToast && I18N && I18N.t) {
        UI.showToast(I18N.t('splitSkipped', '볼 단어가 없는 라운드 {n}개를 건너뛰고 {start}-{end}로 넘어갑니다', { n: skipped, start: round.start, end: round.end }), 4000);
      }
      return { round, pool, skipped };
    }

    return { R_DEFAULT, clampR, numsOf, plan, advance, getState, setState, isOn, isReverse, currentRound, prepareRound, prepareRoundWithPool, complete };
  }

  function nameKey(listName) { return listName ? String(listName) : NO_NAME; }

  function _listName() {
    const State = window.App && window.App.State;
    return State && State.getCurrentFileName ? State.getCurrentFileName() : '';
  }

  function _nums() {
    const State = window.App && window.App.State;
    return numsOf(State && State.getVocabulary ? State.getVocabulary() : []);
  }

  window.App.SplitRounds = make(false);
  window.App.StudyRounds = make(true);
})();
