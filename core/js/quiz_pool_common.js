/* =========================================================
 * quiz_pool_common.js — Quiz Pool 생성기
 * - getFiltered() 기반 basePool + revivePool(오답 복습 대상) 통합
 * - 설정값 조회 순서: App.State → window.settings → 기본값. 앱에서는 App.State가 항상 답하고,
 *   window.settings는 앱에 없는 이름으로 App.State 없이 도는 core 테스트가 설정을 넣는 통로다.
 * - App.Pool.getQuizPool 로 노출(일회성 풀 트리거는 App.Pool.forcedQuizPool)
 * - App.Pool.getWeakWords(통계 약한 단어 탭)·App.Pool.shuffle(강제 풀은 섞이지 않아 호출 쪽이 섞는다)도 노출
 * ========================================================= */

(function () {
  'use strict';

  window.App = window.App || {};
  window.App.Pool = window.App.Pool || {};

  function _getVocabulary() {
    return window.App.Env.vocabulary();
  }

  // 범위는 다른 설정과 같은 _getSetting() 경로로 읽는다(App.State → window.settings → 기본값).
  function _getRange() {
    const start = parseInt(_getSetting('startIdx', 1), 10) || 1;
    const end = parseInt(_getSetting('endIdx', 9999), 10) || 9999;
    return { start, end };
  }

  function _getSetting(key, defaultValue) {
    const value = window.App.Env.setting(key);
    if (value !== undefined) return value;

    // 앱에서는 App.State가 항상 값을 준다(모든 키가 js/app_state.js에 기본값으로 등록돼 있음). 여기까지 오는 건
    // App.State가 없는 core 테스트 샌드박스뿐이라, 호출한 쪽이 기본값을 안 넘긴 경우의 기본값만 둔다.
    const FALLBACK = { quizCount: 20, quizShuffle: true, wrongRevive: false, wrongDays: 7, startIdx: 1, endIdx: 9999 };
    return defaultValue !== undefined ? defaultValue : FALLBACK[key];
  }

  function _shuffle(arr) {
    // sort 비교함수에 무작위 값을 넣는 옛 방식은 비교 결과가 일관되지 않아 원래 위치 근처 항목이 유리한 편향이 있다 —
    // "앞 N개만 뽑는" 용도(퀴즈 문제/보기)에서 목록 앞쪽이 더 자주 나온다. Fisher-Yates는 균일하다.
    const copy = Array.isArray(arr) ? arr.slice() : [];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = copy[i]; copy[i] = copy[j]; copy[j] = t;
    }
    return copy;
  }

  function _getFilteredSafe() {
    try {
      if (typeof window.App?.SRS?.getFiltered === 'function') {
        const result = window.App.SRS.getFiltered();
        if (Array.isArray(result)) return result;
      }
    } catch (e) { console.warn('[quiz_pool_common.js]', e); }

    const vocabulary = _getVocabulary();
    const { start, end } = _getRange();
    return vocabulary.filter((item, index) => {
      const num = Number.isFinite(Number(item?.num)) ? Number(item.num) : (index + 1);
      return num >= start && num <= end;
    });
  }

  function getQuizPool() {
    // 결과지의 "틀린것만 재도전"(js/report_modal.js retryWrongQuiz) 같은 일회성
    // 강제 풀 — quizCount/quizShuffle/wrongRevive 등 평소 설정을 완전히 건너뛰고
    // 그 배열 그대로를 쓴다. 쓰고 나면 바로 비워서 다음 "일반" 퀴즈에는 전혀
    // 영향을 안 준다(설정으로 남지 않는 순수 일회성 트리거).
    if (Array.isArray(window.App.Pool.forcedQuizPool)) {
      const forced = window.App.Pool.forcedQuizPool;
      window.App.Pool.forcedQuizPool = null;
      return forced;
    }

    const vocabulary = _getVocabulary();
    const filtered = _getFilteredSafe();
    const { start, end } = _getRange();

    const quizCount = Math.max(1, parseInt(_getSetting('quizCount', 20), 10) || 20);
    const quizShuffle = !!_getSetting('quizShuffle', true);
    const wrongRevive = !!_getSetting('wrongRevive', false);
    const wrongDays = Math.max(1, parseInt(_getSetting('wrongDays', 7), 10) || 7);

    const filteredCopy = Array.isArray(filtered) ? filtered.slice() : [];
    // 거꾸로 분할 라운드에서 섞지 않으면 라운드 안에서도 큰 번호부터 낸다(문제 수가 라운드 크기와 같아 자르는 단어는 그대로).
    const SR = window.App.SplitRounds;
    if (!quizShuffle && SR && SR.isOn() && SR.isReverse()) filteredCopy.reverse();
    const limitedBase = (quizShuffle ? _shuffle(filteredCopy) : filteredCopy).slice(0, Math.min(quizCount, filteredCopy.length));

    let revivePool = [];
    if (wrongRevive) {
      const T = window.App.Time;
      const today = T.localDateKey();
      const baseNums = new Set(limitedBase.map(v => v?.num));

      revivePool = vocabulary.filter((v, index) => {
        const num = Number.isFinite(Number(v?.num)) ? Number(v.num) : (index + 1);
        if (num < start || num > end) return false;
        if (baseNums.has(v?.num)) return false;
        if (!Array.isArray(v?.wrongDates) || v.wrongDates.length === 0) return false;

        return v.wrongDates.some(dateStr => T.daysBetween(T.toDateKey(dateStr), today) <= wrongDays);
      }).map(v => Object.assign({}, v, { isRevived: true }));

      revivePool = _shuffle(revivePool);
    }

    const finalPool = limitedBase.concat(revivePool);

    return finalPool;
  }

  // 통계 "약한 단어" 탭용. w(현재 약점)는 몇 번 맞히면 0으로 빠지므로 누적 칸(틀린 날 수 → 횟수)으로 거른다 —
  // 하루에 몰아 반복하면 횟수만 부풀어서 날 수가 1차 기준. 설정 범위는 보지 않고 리스트 전체에서 뽑는다.
  // 원본 단어 객체를 그대로 돌려줘 forcedQuizPool로 바로 쓸 수 있다.
  function getWeakWords(vocabulary, opt) {
    const o = opt || {};
    const minDays = Math.max(1, parseInt(o.minDays, 10) || 2);
    const limit = parseInt(o.limit, 10) > 0 ? parseInt(o.limit, 10) : Infinity;
    const lastWrong = function (v) {
      const d = Array.isArray(v.wrongDates) ? v.wrongDates : [];
      return d.length ? String(d[d.length - 1]) : '';
    };
    const list = (Array.isArray(vocabulary) ? vocabulary : []).filter(function (v) {
      return v && v.word && (v.wrongDayCount || 0) >= minDays;
    });
    list.sort(function (a, b) {
      return ((b.wrongDayCount || 0) - (a.wrongDayCount || 0))
        || ((b.totalWrong || 0) - (a.totalWrong || 0))
        || (((b.w || 0) > 0 ? 1 : 0) - ((a.w || 0) > 0 ? 1 : 0))
        || (lastWrong(b) < lastWrong(a) ? -1 : lastWrong(b) > lastWrong(a) ? 1 : 0);
    });
    return list.slice(0, limit);
  }

  window.App.Pool.getQuizPool = getQuizPool;
  window.App.Pool.getWeakWords = getWeakWords;
  window.App.Pool.shuffle = _shuffle;
})();
