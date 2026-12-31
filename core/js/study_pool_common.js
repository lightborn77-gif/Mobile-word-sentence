/* =========================================================
 * study_pool_common.js — 깜박이(study) 풀 결정
 * - getStudyPool: 재생을 새로 시작할 때 쓸 풀. 단어 검색/표식(카테고리) 결과에서
 *   "이 단어들만 깜박이 시작"을 누르면 담기는 window.App.Pool.forcedStudyPool은
 *   quiz_pool_common.js의 forcedQuizPool과 같은 일회성 트리거라, 한 번 쓰이면 비워진다.
 * - getVisiblePool: 화면 카드·◀/▶·⭐/★·카드 발음이 가리키는 풀(아래 선언부 참고).
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};
  window.App.Pool = window.App.Pool || {};

  function _currentMode() {
    const State = window.App && window.App.State ? window.App.State : null;
    return State?.getCurrentMode ? State.getCurrentMode() : window.currentMode;
  }

  // srs 모드는 getSRSItems(), 나머지 모드는 getFiltered() — 모드 위에 SRS를 얹는 오버레이는 두지 않는다.
  function _basePool() {
    if (_currentMode() === 'srs' && typeof window.App?.SRS?.getSRSItems === 'function') return window.App.SRS.getSRSItems();
    if (typeof window.App?.SRS?.getFiltered === 'function') return window.App.SRS.getFiltered();
    return [];
  }

  function getStudyPool() {
    if (Array.isArray(window.App.Pool.forcedStudyPool)) {
      const forced = window.App.Pool.forcedStudyPool;
      window.App.Pool.forcedStudyPool = null;
      return forced;
    }
    return _basePool();
  }

  // 일시정지 중에도 이 풀에서 재생을 시작한 적이 있으면(멈춰 둔 퀴즈 판 포함) currentPool을 보여준다. 원래 순서 목록으로
  // 돌아가면 랜덤재생·검색결과 풀의 같은 번호 자리에 다른 카드가 떠서 ⭐/★가 엉뚱한 단어에 찍힌다.
  // 원래 목록으로 돌아가는 시점은 js/engine_run.js의 resetStudyShuffleAnchor(모드·범위·필터·파일 변경)가 정한다.
  function getVisiblePool() {
    const State = window.App?.State;
    const hasPlayed = window.App?.Engine?.hasPlayedThisPool;
    const quizPaused = window.App?.Quiz?.isQuizPaused;
    const anchored = (State?.getIsRunning && State.getIsRunning()) || (typeof hasPlayed === 'function' && hasPlayed())
      || (typeof quizPaused === 'function' && quizPaused());
    if (anchored && State?.getCurrentPool) return State.getCurrentPool();
    return _basePool();
  }

  window.App.Pool.getStudyPool = getStudyPool;
  window.App.Pool.getVisiblePool = getVisiblePool;
})();
