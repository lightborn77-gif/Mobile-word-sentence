/* =========================================================
 * quiz_engine_common.js — Quiz 실행 엔진
 * - startQuiz / resumeQuiz / showQuizQuestion / checkAnswer / finishQuiz
 * - 선택지는 4지선다(정답 1 + 오답 최대 3, 같은 텍스트 중복 없음)
 * - quizDirection / hint / delay / autoSpeak 등 설정값은 App.State → window.settings → 기본값 순으로 찾는다.
 *   앱에서는 App.State가 항상 답하고, window.settings는 App.State 없이 도는 core 테스트가 설정을 넣는 통로다.
 * - DOM을 모르고 진행·채점·기록만 한다. 화면(문제 카드·보기·주관식 입력칸·스크린리더 안내)은
 *   js/quiz_render.js(App.Quiz.View)가 그린다.
 * - 밖으로는 App.Quiz.*로만 노출한다(window 전역 없음).
 * - State 접근은 app_state.js의 메서드(getCurrentPool/setIsRunning/addQuizHistory 등)를 쓰고,
 *   State가 없는 환경(테스트 등)에서만 State 프로퍼티나 이 파일의 폴백 변수를 쓴다.
 *
 * 오답은 "비슷한 것 우선"이고 두 방향 모두 같은 품사(뜻 줄의 품사 도장, 없으면 뜻의 한국어 어미로 추정)를 최소 2개 넣는다 — 같은 품사가
 * 하나뿐이면 품사만 보고 찍을 수 있다. 단어 고르기(meaningToWord)는 형태가 비슷한 단어 1 + 같은 품사 2,
 * 뜻 고르기(wordToMeaning)는 철자 비슷한 단어의 뜻 1 + 같은 표식("(N3)"/"(동)") 1 + 같은 품사가 모두 2개(품사별 퀴즈 posFilter는 보기를 전부 같은 품사로 맞춘다). 혼합은 문제마다 둘 중 하나를 쓴다.
 * 후보가 없으면 무작위와 같고, 정답과 같다고 볼 항목은 오답에서 뺀다. 고르는 로직은 core/js/quiz_distractors_common.js.
 * ========================================================= */

(function () {
  'use strict';

  window.App = window.App || {};
  window.App.Quiz = window.App.Quiz || {};

  // 연타로 checkAnswer()가 같은 문제에 중복 실행되는 걸 막는 2차 방어선(1차는
  // js/quiz_render.js markButtons()의 버튼 disabled 처리). 다음 문제로 넘어가면 자연히 풀리고,
  // startQuiz()는 새 세션 시작 시 -1로 리셋한다.
  let _lastAnsweredIndex = -1;

  function _getState() {
    return window.App && window.App.State ? window.App.State : null;
  }

  // 화면(DOM)은 js/quiz_render.js(App.Quiz.View)가 그린다 — 이 파일은 진행·채점·기록만 한다.
  // View가 없으면(화면 없이 도는 core 테스트 등) 아무것도 그리지 않는 빈 View를 쓴다.
  const NO_VIEW = {
    setPlayIndicator() {}, notify() {}, renderChoice() {}, selectedText() { return ''; }, markButtons() {}, announce() {},
    renderTyping() {}, showTypedCorrect() {}, showTypedWrong() {}, renderOx() {}, showOxResult() {}
  };
  function _view() { return window.App.Quiz.View || NO_VIEW; }

  function _getVocabulary() {
    return window.App.Env.vocabulary();
  }

  function _getBundle() {
    try {
      if (window.App.I18N?.bundle) return window.App.I18N.bundle() || {};
    } catch (e) { console.warn('[quiz_engine_common.js]', e); }
    const lang = window.App.I18N?.current || window.App.I18N.currentUILang || 'ko';
    return window.App.I18N.UI_TEXT?.[lang] || window.App.I18N.UI_TEXT?.ko || {};
  }

  // 이번 한 판만 덮어쓰는 답 방식·방향(통계 창 추천 버튼). 저장된 설정은 안 건드리고, 엔진이 이 두 키를 읽을 때만 대신 돌려준다.
  // 판이 끝나거나 버려지면 지운다. 이 두 설정을 읽는 곳은 이 파일뿐이다(js/ui_handlers.js는 쓰기만, test_print는 다른 용도).
  let _cond = null;
  let _condNext = null;
  let _lastCond = null;
  const COND_KEYS = { quizAnswerMode: 'mode', quizDirection: 'direction' };

  function _getSetting(key, defaultValue) {
    if (_cond && COND_KEYS[key] && _cond[COND_KEYS[key]]) return _cond[COND_KEYS[key]];
    const value = window.App.Env.setting(key);
    if (value !== undefined) return value;

    // 앱에서는 App.State가 항상 값을 준다(모든 키가 js/app_state.js에 기본값으로 등록돼 있음). 여기까지 오는 건
    // App.State가 없는 core 테스트 샌드박스뿐이라, 호출한 쪽이 기본값을 안 넘긴 경우의 기본값만 둔다.
    const FALLBACK = { quizDirection: 'wordToMeaning', quizHint: true, quizDelay: 1, autoSpeak: false, startIdx: 1, endIdx: 9999 };
    return defaultValue !== undefined ? defaultValue : FALLBACK[key];
  }

  // App.State가 없는 환경(core 테스트 샌드박스 등)에서만 쓰는 폴백 저장소. window.X에 두지 않는다 — window 대입은
  // 전역 이름으로 집계된다. 실제 앱에서는 항상 아래 App.State 분기가 먼저 처리한다.
  let _fallbackCurrentPool = null;
  let _fallbackQuizPool = null;

  function _getCurrentPool() {
    const State = _getState();
    if (State?.getCurrentPool) return State.getCurrentPool() || [];
    if (Array.isArray(State?.currentPool)) return State.currentPool;
    return _fallbackCurrentPool || _fallbackQuizPool || [];
  }

  function _setCurrentPool(pool) {
    const State = _getState();
    if (State?.setCurrentPool) { State.setCurrentPool(pool); return; }
    if (State) State.currentPool = pool;
    _fallbackCurrentPool = pool;
  }

  function _setQuizPool(pool) {
    const State = _getState();
    if (State?.setQuizPool) { State.setQuizPool(pool); return; }
    if (State) State.quizPool = pool;
    _fallbackQuizPool = pool;
  }

  // App.State가 없는 환경(core 테스트 샌드박스)의 폴백 인덱스. 쓰기는 파일 안 지역 변수에만 한다(window.X 대입은
  // 전역 이름으로 집계된다). 읽기는 샌드박스가 직접 둔 window.currentIndex도 그대로 받아 준다.
  let _fallbackCurrentIndex = null;

  function _getCurrentIndex() {
    const State = _getState();
    if (State?.getCurrentIndex) return State.getCurrentIndex() || 0;
    return _fallbackCurrentIndex !== null ? _fallbackCurrentIndex : (window.currentIndex || 0);
  }

  function _setCurrentIndex(index) {
    const State = _getState();
    if (State?.setCurrentIndex) { State.setCurrentIndex(index); return; }
    _fallbackCurrentIndex = index;
  }

  function _setRunning(flag) {
    const State = _getState();
    // State가 없으면 저장할 곳이 없다 — 읽는 쪽도 없어서 폴백 변수를 따로 두지 않는다.
    if (State?.setIsRunning) State.setIsRunning(flag);
    else if (State) State.isRunning = flag;
  }

  // App.State가 없거나 add/set 함수가 없는 환경(core 테스트 샌드박스 등)에서만 쓰는 폴백 기록. window.X에 두지
  // 않는다 — window 대입은 전역 이름으로 집계된다. 실제 앱은 항상 State 분기가 먼저 처리한다.
  let _fallbackQuizHistory = [];
  let _fallbackTotalQuizHistory = {};

  function _clearQuizHistory() {
    const State = _getState();
    if (State?.setQuizHistory) { State.setQuizHistory([]); return; }
    if (State) State.quizHistory = [];
    _fallbackQuizHistory = [];
  }

  function _pushQuizHistory(item) {
    const State = _getState();
    if (State?.addQuizHistory) {
      State.addQuizHistory(item);
      return;
    }

    const history = Array.isArray(State?.quizHistory) ? State.quizHistory : _fallbackQuizHistory;
    history.push(item);
    if (State) State.quizHistory = history;
    _fallbackQuizHistory = history;
  }

  function _pushTotalQuizHistory(item) {
    const State = _getState();
    if (State?.addTotalQuizHistory) {
      State.addTotalQuizHistory(item);
      return;
    }

    // State.addTotalQuizHistory가 없는 극단적 상황(App.State 로드 실패 등)을
    // 위한 폴백 — 앱에선 항상 존재해 실제로 도달하지 않는 경로다.
    // ⚠️ 여기서 Storage.setJSON을 직접 쓰면 app_state.js의 _hydrated 가드를
    // 우회해 이력 유실 버그가 재현되므로, 메모리 상태만 갱신하고 디스크엔 안 쓴다.
    const T = window.App.Time;
    const total = (State?.totalQuizHistory && typeof State.totalQuizHistory === 'object' && !Array.isArray(State.totalQuizHistory))
      ? State.totalQuizHistory : _fallbackTotalQuizHistory;
    const key = T.toDateKey(item.date) || T.localDateKey();
    const day = total[key] || (total[key] = { c: 0, t: 0 });
    day.t++;
    if (item.ok) day.c++;
    if (State) State.totalQuizHistory = total;
    _fallbackTotalQuizHistory = total;
  }

  // 정답/오답 판정 직후 진행 기록 저장. 판정마다 단어장 전체를 저장하면 비용이 크므로 지연 저장(App.Data.saveLocalSoon,
  // js/data_unified.js)을 우선 쓰고, 없는 환경에서만 즉시 저장(App.Data.saveLocal)으로 대체한다.
  function _persistProgress() {
    const D = window.App && window.App.Data;
    if (D && typeof D.saveLocalSoon === 'function') D.saveLocalSoon();
    else if (typeof window.App?.Data?.saveLocal === 'function') window.App.Data.saveLocal();
  }

  function _clearCacheSafely() {
    const State = _getState();
    if (State?.clearCache) return State.clearCache();
    if (typeof window.App?.State?.clearCache === 'function') return window.App.State.clearCache();
  }

  function _setPlayIndicator() {
    _view().setPlayIndicator();
  }

  function _callTimeout(fn, ms) {
    const Timers = window.App && window.App.Timers ? window.App.Timers : null;
    if (Timers && typeof Timers.setTimeout === 'function') {
      try { return Timers.setTimeout(fn, ms); } catch (e) { console.warn('[quiz_engine_common.js]', e); }
    }
    return window.setTimeout(fn, ms);
  }

  function _speakWordText(text) {
    if (!text) return;

    if (typeof window.App?.TTS?.speakWord === 'function') {
      try { return window.App.TTS.speakWord(text); } catch (e) { console.warn('[quiz_engine_common.js]', e); }
    }
  }

  // 범위도 다른 설정과 같은 _getSetting() 경로로 읽는다(startIdx/endIdx는 js/app_state.js에 등록돼 있고
  // js/ui_handlers.js의 applyRange()가 갱신한다). DOM 입력칸은 읽지 않는다 — core는 DOM을 모른다.
  function _getRange() {
    const start = parseInt(_getSetting('startIdx', 1), 10) || 1;
    const end = parseInt(_getSetting('endIdx', 9999), 10) || 9999;
    return { start, end };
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

  function _buildOptions(item, direction) {
    const vocabulary = _getVocabulary();
    const { start, end } = _getRange();
    const correctText = direction === 'meaningToWord' ? item.word : item.meaning;

    // 정답과 같다고 볼 수 있는 항목은 오답 후보에서 뺀다(quiz_distractors_common.js의 "비슷한 오답" 설명 참고). 비교 값이 비어 있으면
    // (예: 뜻이 "(N3)"뿐) 같은지 알 수 없으므로 빼지 않는다.
    const D = window.App.QuizDistractors;
    const correctInfo = D.infoOf(item);
    const seenTexts = new Set([correctText]);
    const collect = (inRange) => {
      const candidates = [];
      vocabulary.forEach((v, index) => {
        if (!v || v === item) return;
        if (item.num !== undefined && v.num === item.num) return;
        const num = Number.isFinite(Number(v.num)) ? Number(v.num) : (index + 1);
        if ((num >= start && num <= end) !== inRange) return;
        const text = direction === 'meaningToWord' ? v.word : v.meaning;
        if (!text || seenTexts.has(text)) return;
        const info = D.infoOf(v);
        if (correctInfo.wordNorm && info.wordNorm === correctInfo.wordNorm) return;
        if (correctInfo.meaningNorm && info.meaningNorm === correctInfo.meaningNorm) return;
        seenTexts.add(text);
        candidates.push({ text, info });
      });
      return candidates;
    };

    let distractorTexts = D.pickDistractors(item, correctInfo, collect(true), direction, 3);
    // 범위가 좁으면(분할 라운드의 마지막 한 단어 등) 범위 안만으로는 보기가 모자란다 — 모자란 만큼만 리스트의 나머지에서 채운다.
    if (distractorTexts.length < 3) {
      distractorTexts = distractorTexts.concat(D.pickDistractors(item, correctInfo, collect(false), direction, 3 - distractorTexts.length));
    }

    const options = [correctText].concat(distractorTexts);

    // 정답 텍스트를 복제해 4개로 채우지 않는다 — 같은 텍스트 버튼이 여러 개
    // 뜨면 findIndex가 그중 첫 번째만 정답으로 인정해 다른 버튼이 오답 처리된다.
    // 오답이 3개 미만이면 그만큼 적게 보여준다.
    const finalOptions = _shuffle(options);
    const correctIndex = finalOptions.findIndex(text => text === correctText);

    return { finalOptions, correctIndex };
  }

  // ── 판 조건(_runMeta)과 총 소요 시간(객관식·OX만, 주관식은 재지 않는다) ──────────────
  // 시작 때 재기 시작해 결과지가 뜰 때(finishQuiz) 멈춘다. 일시정지·창을 벗어난 시간(setClockPaused)은 빼고,
  // OX 오답 뒤 정답 짝을 보여주는 시간은 학습 시간의 일부라 포함한다. 중간에 그만두면(finishQuiz를 안 거치면)
  // _lastRun이 비어 있어 결과지에 시간이 안 나온다. 화면의 경과 시간 표시는 이 시계를 읽기만 한다.
  let _clock = null;   // { accum: 지금까지 쌓인 ms, since: 돌고 있는 구간의 시작(멈춰 있으면 null) } — 주관식은 null
  let _runMeta = null; // 이번 판의 조건 { mode, direction, targetRate, retry, range, src, oxFake(OX만) } — 시계와 달리 주관식도 갖는다(기록 대상이라서)
  let _lastRun = null; // 마지막으로 끝까지 푼 판의 { ms(주관식은 null), count, retry, mode, compare }

  // 방향·목표 정답률은 시작 때 붙잡아 둔다 — 한 판 도중 설정이 바뀌어도 기록은 시작한 조건으로 남는다.
  // "틀린 것만 다시 풀기"로 시작하는 판은 문제 수가 매번 달라 조건 비교가 안 되므로 로그·최고 기록에서 뺀다. 풀은 시작할 때
  // 소비되어 나중엔 구분할 수 없어서, 결과지의 다시 풀기 버튼이 시작 직전에 표시해 두고 startQuiz가 바로 가져가 지운다.
  let _retryNext = false;
  // 풀의 출처('weak' 같은 값)도 같은 이유로 시작 직전에 표시해 두면 startQuiz가 가져가 지운다. 없으면 일회용 풀 여부로 정한다.
  let _srcNext = null;

  // 주관식은 showQuizQuestion의 분기와 같은 조건(Judge가 있어야 한다)으로 가른다 — 없으면 객관식 화면이 나오니 객관식으로 센다.
  function _runMode() {
    const m = _getSetting('quizAnswerMode', 'choice');
    if (m === 'ox') return 'ox';
    return (m === 'typing' && window.App.Quiz.Judge) ? 'typing' : 'choice';
  }

  // 판을 시작한 리스트 이름. 판이 끝나거나 버려져도 남겨 둬서, 리스트가 바뀐 뒤 옛 화면에서 들어온 답을 _recordAnswer가 가려낸다.
  let _runList;

  function _runStart(retry, forcedPool, src) {
    const S = _getState();
    _runList = S?.getCurrentFileName ? S.getCurrentFileName() : undefined;
    _runMeta = {
      mode: _runMode(),
      direction: _getSetting('quizDirection', 'wordToMeaning'),
      targetRate: _getSetting('quizTargetRate', 90),
      retry: !!retry,
      range: _getRange(),
      src: src || (forcedPool ? 'forced' : 'normal')
    };
    // 가짜 비율도 시작 때 잡는다 — 찍기 보정의 기준선이 판을 시작한 비율을 따라야 해서(풀다가 설정이 바뀌어도).
    if (_runMeta.mode === 'ox') _runMeta.oxFake = _oxFakeRatio();
    _clock = _runMeta.mode === 'typing' ? null : { accum: 0, since: Date.now() };
    _lastRun = null;
  }

  // 끝난 판을 로그에 남기고 같은 조건 최고 기록과 비교한 결과를 돌려준다. 저장 실패는 QuizRecords.record가 삼키고 결과는 돌려준다.
  // partial: 끝까지 못 풀고 버린 판 — 푼 문제 수(count)만큼의 정답률로 로그에만 남는다(QuizRecords가 표·최고 기록에서 뺀다).
  function _recordRun(ms, count, partial) {
    const QR = window.App?.QuizRecords;
    if (!QR) return null;
    const State = _getState();
    const history = State?.getQuizHistory ? (State.getQuizHistory() || []) : _fallbackQuizHistory;
    // 범위는 판을 시작할 때 잡아 둔 값 — 풀다 버린 판은 기록 시점에 새 판의 범위(분할 라운드가 덮어씀)로 바뀌어 있을 수 있다.
    const { start, end } = _runMeta.range || _getRange();
    // 방향별 정답 수 — 섞기 판을 방향마다 나눠 보려는 용도. 푼 적 없는 방향은 키를 만들지 않는다.
    const byDir = {};
    history.forEach(h => {
      if (!h || !h.dir) return;
      const d = byDir[h.dir] || (byDir[h.dir] = { c: 0, t: 0 });
      d.t++;
      if (h.ok) d.c++;
    });
    return QR.record(QR.makeEntry({
      ms, total: count, correct: history.filter(h => h && h.ok).length, byDir,
      mode: _runMeta.mode, direction: _runMeta.direction, targetRate: _runMeta.targetRate, src: _runMeta.src, oxFake: _runMeta.oxFake, partial: !!partial,
      list: State?.getCurrentFileName ? State.getCurrentFileName() : '',
      range: (start > 1 || end < 9999) ? { start, end } : null
    }));
  }

  // 끝나지 않은 판(_runMeta가 남아 있음)을 버리는 순간 — 새 판 시작·풀 교체 — 에 한 번 푼 만큼 남긴다. 한 문제도 안 풀었거나
  // 다시 풀기 판이면 남기지 않는다(다시 풀기는 원래 기록 제외). 남긴 뒤엔 _runMeta를 비워 같은 판이 두 번 남지 않게 한다.
  function _recordPartialRun() {
    if (!_runMeta) return;
    const State = _getState();
    const answered = (State?.getQuizHistory ? (State.getQuizHistory() || []) : _fallbackQuizHistory).length;
    if (answered > 0 && !_runMeta.retry) _recordRun(null, answered, true);
    _runMeta = null;
  }

  function setClockPaused(paused) {
    if (!_clock) return;
    if (paused && _clock.since !== null) { _clock.accum += Date.now() - _clock.since; _clock.since = null; }
    else if (!paused && _clock.since === null) _clock.since = Date.now();
  }

  function elapsedMs() {
    if (!_clock) return 0;
    return _clock.accum + (_clock.since !== null ? Date.now() - _clock.since : 0);
  }

  // skipSrs: OX는 오답 칸(w)·퀴즈 기록은 다른 방식과 똑같이 남기되 SRS 판정만 건너뛴다.
  function _updateItemProgress(originalItem, isCorrect, skipSrs) {
    if (!originalItem) return;

    // ① 퀴즈 기록 — SRS 스위치와 무관하게 항상 남긴다. 미테스트/오답만 필터와 "오답 부활"이 이 칸들을 본다.
    //    SRS는 이 칸들을 판정에 쓰지 않는다(SRS 전용 칸은 core/js/srs_common.js 머리말 참고) — 그래서 스위치를 끈 퀴즈는 SRS에 영향이 없다.
    //    깜박이 "외웠음"(m)도 건드리지 않는다 — m은 사용자가 깜박이에서 직접 찍는 표시다.
    originalItem.quizCount = (originalItem.quizCount || 0) + 1;
    if (isCorrect) {
      originalItem.w = Math.max(0, (originalItem.w || 0) - 1);
    } else {
      originalItem.w = (originalItem.w || 0) + 1;
      originalItem.totalWrong = (originalItem.totalWrong || 0) + 1;
      const T = window.App.Time;
      const todayIso = T.localDateKey();
      originalItem.wrongDates = (Array.isArray(originalItem.wrongDates) ? originalItem.wrongDates : [])
        .filter(function (d) { return T.daysBetween(T.toDateKey(d), todayIso) <= 90; });
      if (!originalItem.wrongDates.includes(todayIso)) {
        originalItem.wrongDates.push(todayIso);
        originalItem.wrongDayCount = (originalItem.wrongDayCount || 0) + 1;
      }
    }

    // ② SRS 판정 — SRS 마스터 스위치를 켰을 때만. 앱 전체에서 SRS 판정 입구는 여기 하나뿐이다
    //    (깜박이·SRS 탭의 "외웠음"/"다음", 회화 문장은 판정하지 않는다). 간격·안정권(연속 5번)은 updateSRS가 맡는다.
    //    App.State가 없는 core 테스트 샌드박스에선 스위치 꺼짐으로 친다. OX(skipSrs)는 SRS 판정을 거치지 않는다 —
    //    짝 맞히기는 기억 정도를 재는 판정으로 쓰기엔 찍기 요행이 크다.
    const State = window.App.State;
    const srsOn = !!(State && typeof State.getSrsEnabled === 'function' && State.getSrsEnabled());
    if (srsOn && !skipSrs && typeof window.App?.SRS?.updateSRS === 'function') {
      window.App.SRS.updateSRS(originalItem, isCorrect);
    }

    _persistProgress();
    _clearCacheSafely();
  }

  // 분할 라운드(core/js/split_round_common.js): 이번 판이 "리스트의 이번 라운드"이면 시작 때 붙잡아 두고, 끝까지 풀어
  // 결과지가 뜰 때(finishQuiz)만 위치를 넘긴다. 중간에 그만두면 finishQuiz를 안 거쳐 위치가 그대로다. 일회성 강제 풀
  // (검색 결과·SRS 복습·틀린 것만 다시 풀기)은 라운드가 아니라 위치를 움직이지 않는다. _lastSplit은 결과지의 "다음" 버튼용이며
  // 다시 풀기 판에서는 지우지 않는다 — 그 결과지에서도 다음 라운드로 갈 수 있어야 해서.
  let _splitRun = null;
  let _lastSplit = null;

  function startQuiz() {
    const bundle = _getBundle();
    const forcedPool = Array.isArray(window.App?.Pool?.forcedQuizPool);
    // 덮어쓰기는 풀이 있을 때만 적용하되, 빈 풀로 돌아가도 다음 판에 새지 않게 먼저 가져가 지운다.
    // "틀린 것만 다시 풀기"는 방금 판의 조건을 이어 받는다 — 객관식 판의 재도전이 저장된 설정(OX 등)으로 바뀌지 않게.
    const nextCond = _condNext || (_retryNext ? _lastCond : null);
    _condNext = null;
    _cond = null;
    _splitRun = null;
    if (!_retryNext) _lastSplit = null;
    const getPool = () => ((typeof window.App?.Pool?.getQuizPool === 'function') ? window.App.Pool.getQuizPool() : []);
    // 분할 라운드는 필터로 빈 라운드를 건너뛰며 범위와 풀을 같이 잡는다(core/js/split_round_common.js prepareRoundWithPool).
    const prepared = (!forcedPool && window.App?.SplitRounds?.prepareRoundWithPool)
      ? window.App.SplitRounds.prepareRoundWithPool(getPool) : { round: null, pool: getPool() };
    const splitRound = prepared.round;
    const pool = prepared.pool;

    if (!Array.isArray(pool) || pool.length === 0) {
      const msg = bundle.no_words_match || bundle.no_words_range || 'No quiz items available';
      _view().notify(msg);
      return [];
    }

    _cond = nextCond;
    _lastCond = nextCond;
    _splitRun = splitRound;
    _runPool = pool;
    _setQuizPool(pool);
    _recordPartialRun();
    _setCurrentPool(pool);
    _setCurrentIndex(0);
    _clearQuizHistory();
    _setRunning(true);
    _setPlayIndicator();
    _lastAnsweredIndex = -1; // 새 퀴즈 시작 시 연타 방지 플래그 초기화(이전 세션의 인덱스와 우연히 겹치는 것 방지)
    const retry = _retryNext;
    _retryNext = false;
    const src = _srcNext;
    _srcNext = null;
    _runStart(retry, forcedPool, src);
    _oxPlan = _getSetting('quizAnswerMode', 'choice') === 'ox' ? _buildOxPlan(pool.length) : null;

    showQuizQuestion();
    return pool;
  }

  // ── 일시정지·이어 풀기 ─────────────────────────────────────
  // 일시정지(stopApp)는 판을 버리지 않는다 — 결과지 기록·시계·OX 배정·분할 라운드를 그대로 두고 ▶가 resumeQuiz로 이어 간다.
  // 새로 시작하면 그때까지 푼 판이 결과지에서 사라진다. 끝나거나(finishQuiz) 풀이 바뀌면(abandonQuiz) 이어 갈 판이 없다.
  let _runPool = null;

  function _isRunning() {
    const State = _getState();
    return State?.getIsRunning ? !!State.getIsRunning() : !!State?.isRunning;
  }

  function _quizHistoryLength() {
    const State = _getState();
    const h = State?.getQuizHistory ? State.getQuizHistory() : (Array.isArray(State?.quizHistory) ? State.quizHistory : _fallbackQuizHistory);
    return Array.isArray(h) ? h.length : 0;
  }

  function isQuizPaused() {
    return !!_runPool && !_isRunning() && _getCurrentPool() === _runPool && _getCurrentIndex() < _runPool.length;
  }

  function resumeQuiz() {
    if (!isQuizPaused()) return startQuiz();
    // 답한 뒤 다음 문제로 넘어가기 전에 멈췄으면 그 답은 이미 기록됐다(넘어가는 타이머는 정지 때 지워진다).
    // 주관식 오답처럼 기록 전에 멈췄으면 같은 문제를 다시 낸다.
    if (_quizHistoryLength() > _getCurrentIndex()) _setCurrentIndex(_getCurrentIndex() + 1);
    _lastAnsweredIndex = -1;
    _setRunning(true);
    _setPlayIndicator();
    setClockPaused(false);
    showQuizQuestion();
    return _runPool;
  }

  function abandonQuiz() {
    _recordPartialRun();
    _runPool = null;
    _splitRun = null;
    _clock = null;
    _runMeta = null;
    _cond = null;
  }

  function showQuizQuestion() {
    const currentPool = _getCurrentPool();
    const currentIndex = _getCurrentIndex();

    if (!Array.isArray(currentPool) || currentIndex >= currentPool.length) {
      finishQuiz();
      return;
    }

    const item = currentPool[currentIndex];
    let direction = (_getSetting('quizDirection', 'wordToMeaning') || 'wordToMeaning').toString();
    if (direction === 'mixed') {
      direction = Math.random() < 0.5 ? 'wordToMeaning' : 'meaningToWord';
    }

    const questionText = direction === 'meaningToWord' ? item.meaning : item.word;
    // 주관식이면 선택지를 만들지 않고 입력칸을 그린다(js/quiz_render.js의 renderTyping).
    // Judge는 core/js/quiz_judge_common.js가 로드돼 있어야 있다 — 없으면 객관식으로 폴백.
    if (_oxPlan && _getSetting('quizAnswerMode', 'choice') === 'ox') {
      _showOxQuestion(item, direction, questionText, currentIndex);
    } else if (_getSetting('quizAnswerMode', 'choice') === 'typing' && window.App.Quiz.Judge) {
      _view().renderTyping(questionText, direction, function (text, skipped) { _submitTyped(item, direction, text, skipped); });
    } else {
      const { finalOptions, correctIndex } = _buildOptions(item, direction);
      // 보기가 정답 하나뿐이면 누르기만 해도 정답·SRS 연속 정답으로 남으므로 이 문제만 직접 입력으로 낸다.
      if (finalOptions.length < 2 && finalOptions[0] && window.App.Quiz.Judge) {
        _view().renderTyping(questionText, direction, function (text, skipped) { _submitTyped(item, direction, text, skipped); });
      } else {
        _view().renderChoice(questionText, finalOptions, function (i) { checkAnswer(i, correctIndex, direction); });
      }
    }

    const autoSpeak = !!_getSetting('autoSpeak', false);
    if (autoSpeak && direction === 'wordToMeaning') {
      _speakWordText(item.word);
    }
  }

  // 채점 결과를 기록하는 공통 경로 — 객관식(checkAnswer)과 주관식(_submitTyped)이 같이 쓴다.
  // 결과지용 기록, 누적 기록, 단어별 진행도(SRS 켜져 있으면 updateSRS), 학습 로그/통계,
  // 그리고 뒤→앞 방향의 정답 발음까지 여기서 처리한다. userText는 결과지의 "내 답"이다.
  function _recordAnswer(item, direction, isCorrect, userText, skipSrs) {
    // 원본 단어를 번호로만 찾으므로, 리스트가 바뀐 뒤 옛 문제의 답이 새 리스트의 같은 번호 단어에 붙지 않게 막는다.
    const S = _getState();
    if (_runList !== undefined && S?.getCurrentFileName && S.getCurrentFileName() !== _runList) return;
    const vocabulary = _getVocabulary();
    const originalItem = vocabulary.find(v => v && item && v.num === item.num) || item;
    const todayIso = new Date().toISOString();
    const questionText = direction === 'meaningToWord' ? item.meaning : item.word;
    const correctAnswer = direction === 'meaningToWord' ? item.word : item.meaning;

    _pushQuizHistory({
      num: item.num, // 결과지의 "틀린것만 재도전"이 원본 단어를 다시 찾을 때 씀(js/report_modal.js retryWrongQuiz)
      word: item.word,
      meaning: item.meaning,
      q: questionText,
      a: correctAnswer,
      u: userText,
      ok: isCorrect,
      dir: direction // 판 끝의 방향별 정답 수(_recordRun)용. 누적 기록엔 저장 크기 때문에 넣지 않는다
    });

    _pushTotalQuizHistory({ ok: isCorrect, date: todayIso });

    _updateItemProgress(originalItem, isCorrect, skipSrs);
    Object.assign(item, originalItem);

    try { window.App?.UI?.logStudy?.(1); } catch (e) { console.warn('[quiz_engine_common.js]', e); }
    try { window.App?.UI?.updateStats?.(); } catch (e) { console.warn('[quiz_engine_common.js]', e); }

    const autoSpeak = !!_getSetting('autoSpeak', false);
    if (direction === 'meaningToWord' && autoSpeak) {
      _callTimeout(function () { _speakWordText(item.word); }, 100);
    }
  }

  function _advanceQuiz() {
    _setCurrentIndex(_getCurrentIndex() + 1);
    showQuizQuestion();
  }

  // ── 주관식(직접 입력) ──────────────────────────────────────
  // 화면(입력칸·결과·버튼)은 App.Quiz.View가 그리고, 여기서는 채점과 기록·다음 문제만 정한다.
  // 정답이면 객관식처럼 잠깐 뒤 자동으로 넘어가고, 오답이면 사용자가 "정답으로 인정"(표기 차이 구제)이나
  // "다음"을 누를 때까지 기다린다. 기록(_recordAnswer)은 그 선택이 끝난 뒤 한 번만 한다 — "인정"을 누르면
  // 처음부터 정답으로 기록돼 SRS/오답 횟수가 어긋나지 않는다.
  function _submitTyped(item, direction, text, skipped) {
    const currentIndex = _getCurrentIndex();
    if (_lastAnsweredIndex === currentIndex) return; // 연타/이중 제출 방지(객관식과 같은 방어선)
    _lastAnsweredIndex = currentIndex;

    const Judge = window.App.Quiz.Judge;
    const multi = _getSetting('quizMultiMeaning', 'first') === 'all' ? 'all' : 'first';
    const res = skipped
      ? { ok: false, expected: Judge.judge(direction, item, '', { multi }).expected, judgeable: true }
      : Judge.judge(direction, item, text, { multi });
    const mine = skipped ? '' : String(text || '').trim();
    const view = _view();

    if (res.ok) {
      view.showTypedCorrect();
      view.announce(true, res.expected);
      _recordAnswer(item, direction, true, mine);
      _callTimeout(_advanceQuiz, 800);
      return;
    }

    // 오답 — 기록은 사용자가 고를 때까지 미룬다.
    view.announce(false, res.expected);
    // "첫 뜻만" 기준에서 뜻이 여러 개면 전체 뜻도 참고로 보여준다(어떤 뜻이 더 있는지 알 수 있게).
    const allMeanings = (direction === 'wordToMeaning' && multi === 'first' && !Judge.isSentencePair(item)) ? Judge.splitMeanings(item.meaning) : null;
    view.showTypedWrong({ mine, expected: res.expected, allMeanings, canAccept: !skipped && !!res.judgeable }, function (isCorrect) {
      _recordAnswer(item, direction, isCorrect, mine);
      _advanceQuiz();
    });
  }

  // ── OX(맞다/아니다) ───────────────────────────────────────
  // 한 판에서 가짜 짝이 될 문제를 시작할 때 개수로 정해 둔다: round(N×비율)개를 먼저 배정하고 섞는다(확률이 아니라
  // 실제 개수로 비율을 지키기 위해). 가짜 짝의 틀린 쪽은 객관식 오답 보기를 만드는 _buildOptions를 그대로 쓴다.
  let _oxPlan = null;
  let _oxSeq = 0; // 문제마다 올려서, 이전 문제의 제한시간 타이머가 다음 문제를 건드리지 못하게 한다.

  function _oxFakeRatio() {
    return window.App.QuizRecords.clampOxFake(_getSetting('oxFakeRatio', 50));
  }

  function _buildOxPlan(n) {
    const ratio = _oxFakeRatio();
    const fakeCount = Math.round(n * ratio / 100);
    const flags = [];
    for (let i = 0; i < n; i++) flags.push(i < fakeCount);
    return _shuffle(flags);
  }

  function _showOxQuestion(item, direction, questionText, index) {
    const realAnswer = direction === 'meaningToWord' ? item.word : item.meaning;
    let shown = realAnswer;
    let isFake = !!_oxPlan[index];
    if (isFake) {
      const { finalOptions } = _buildOptions(item, direction);
      const wrongs = finalOptions.filter(t => t !== realAnswer);
      // 헷갈리게 할 오답 단어가 하나도 없으면(단어장이 너무 작음) 이 문제는 진짜 짝으로 낸다.
      if (wrongs.length) shown = wrongs[Math.floor(Math.random() * wrongs.length)];
      else isFake = false;
    }
    const seq = ++_oxSeq;
    const limit = Math.max(0, Math.min(30, Number(_getSetting('oxTimeLimit', 0)) || 0));
    _view().renderOx(questionText, shown, limit, function (pickedO) {
      _submitOx(item, direction, questionText, realAnswer, isFake, pickedO, seq);
    });
    if (limit > 0) {
      _callTimeout(function () {
        _submitOx(item, direction, questionText, realAnswer, isFake, null, seq);
      }, limit * 1000);
    }
  }

  // pickedO: true=O(맞다) / false=X(아니다) / null=시간 초과(오답).
  function _submitOx(item, direction, questionText, realAnswer, isFake, pickedO, seq) {
    if (seq !== _oxSeq) return;
    const currentIndex = _getCurrentIndex();
    if (_lastAnsweredIndex === currentIndex) return;
    _lastAnsweredIndex = currentIndex;

    const isCorrect = pickedO !== null && pickedO === !isFake;
    const view = _view();
    view.announce(isCorrect, realAnswer);
    // 오답 칸(w)은 다른 방식과 같이 틀리면 +1, 맞히면 −1이다. SRS만 건너뛴다(마지막 인자).
    _recordAnswer(item, direction, isCorrect, pickedO === null ? '' : (pickedO ? 'O' : 'X'), true);

    let moved = false;
    const next = function () {
      if (moved) return;
      moved = true;
      _advanceQuiz();
    };
    if (isCorrect) {
      view.showOxResult({ ok: true, pickedO }, next);
      _callTimeout(next, 300);
      return;
    }
    const waitSec = Math.max(0.5, Number(_getSetting('oxWrongSec', 1.2)) || 1.2);
    view.showOxResult({
      ok: false, pickedO, timedOut: pickedO === null,
      question: questionText, answer: realAnswer, isFake
    }, next);
    _callTimeout(next, waitSec * 1000);
  }

  function checkAnswer(selected, correct, direction) {
    const currentPool = _getCurrentPool();
    const currentIndex = _getCurrentIndex();
    const item = currentPool[currentIndex];
    if (!item) return;
    if (_lastAnsweredIndex === currentIndex) return;
    _lastAnsweredIndex = currentIndex;

    const isCorrect = selected === correct;
    const showHint = !isCorrect && !!_getSetting('quizHint', true);
    const correctAnswer = direction === 'meaningToWord' ? item.word : item.meaning;
    const view = _view();
    const selectedText = view.selectedText(selected);

    view.markButtons(selected, correct, showHint);
    view.announce(isCorrect, correctAnswer);
    _recordAnswer(item, direction, isCorrect, selectedText);

    const delayMs = isCorrect ? 800 : Math.max(100, (_getSetting('quizDelay', 1) || 1) * 1000);

    _callTimeout(function () {
      _setCurrentIndex(_getCurrentIndex() + 1);
      showQuizQuestion();
    }, delayMs);
  }

  function finishQuiz() {
    _runPool = null;
    if (_runMeta) {
      setClockPaused(true);
      const count = (_getCurrentPool() || []).length;
      const ms = _clock ? _clock.accum : null;
      _lastRun = {
        ms, count, retry: _runMeta.retry, mode: _runMeta.mode,
        compare: _runMeta.retry ? null : _recordRun(ms, count)
      };
      _clock = null;
      _runMeta = null;
    }
    _cond = null;
    if (_splitRun) {
      const run = _splitRun;
      _splitRun = null;
      _lastSplit = window.App.SplitRounds.complete(run);   // 순수 계산 + 던지지 않는 App.Storage라 try가 필요 없다
    }
    if (typeof window.App?.Engine?.stopApp === 'function') {
      window.App.Engine.stopApp();
    } else {
      _setRunning(false);
    }

    window.App?.UI?.showReportModal?.();
  }


  // 보기 구성/편집 거리만 따로 확인·테스트하려는 용도(tests/run-core-tests.js)
  window.App.Quiz.buildOptions = _buildOptions;
  // 편집 거리/형태 거리는 core/js/quiz_distractors_common.js에 있다 — 테스트가 부르던 이름으로 여기서도 열어 둔다.
  window.App.Quiz.editDistanceWithin = (a, b, k) => window.App.QuizDistractors.editDistanceWithin(a, b, k);
  window.App.Quiz.formDistance = (a, b) => window.App.QuizDistractors.formDistance(a, b);
  window.App.Quiz.startQuiz = startQuiz;
  window.App.Quiz.resumeQuiz = resumeQuiz;
  window.App.Quiz.isQuizPaused = isQuizPaused;
  window.App.Quiz.abandonQuiz = abandonQuiz;
  window.App.Quiz.showQuizQuestion = showQuizQuestion;
  window.App.Quiz.checkAnswer = checkAnswer;
  // 단어별 진행도 갱신(퀴즈 기록 + 스위치 켰을 때 SRS 판정)만 — checkAnswer→_recordAnswer가 안에서 부르는 부분. 테스트가 결과지·로그 없이 이 부분만 직접 부른다.
  window.App.Quiz.recordAnswer = _updateItemProgress;
  window.App.Quiz.finishQuiz = finishQuiz;
  window.App.Quiz.elapsedMs = elapsedMs;
  window.App.Quiz.hasClock = function () { return !!_clock; };
  window.App.Quiz.setClockPaused = setClockPaused;
  window.App.Quiz.markNextRunRetry = function () { _retryNext = true; };
  window.App.Quiz.markNextRunSource = function (src) { _srcNext = src; };
  // 다음 startQuiz 한 판만 이 답 방식·방향으로 푼다(둘 다 선택). 저장된 설정은 그대로다.
  window.App.Quiz.markNextRunConditions = function (c) { _condNext = c ? { mode: c.mode, direction: c.direction } : null; };
  window.App.Quiz.getLastRun = function () { return _lastRun; };
  window.App.Quiz.getLastSplit = function () { return _lastSplit; };
})();
