/* =========================================================
 * settings_persist.js
 * App.State.settings를 Storage의 appSettings 키 하나에 저장·복원하고, 설정 팝업 입력칸(BOUND_IDS)과 상태를 맞춘다. darkMode/uiLang/studyLang/ttsSkipParen/
 * srsEnabled/학습이력(mem_*)은 각자 자기 키에 따로 저장된다.
 * ========================================================= */
(function () {
  'use strict';
  const KEY = App.StorageKeys.APP_SETTINGS;
  // BOUND_IDS: 엔진이 읽는 입력칸 — 진짜 값은 App.State 설정(js/app_state.js)이고 화면은 그걸 비춘다.
  // 화면 값을 이벤트 없이 바꾸면 엔진과 화면이 어긋나므로, 코드에서 바꿀 땐 App.Settings.set(id, v)만 쓴다.
  const BOUND_IDS = ['readingMode', 'thinkTime', 'answerTime', 'thinkTimeCustomInput', 'answerTimeCustomInput',
    'dialogRoleA', 'dialogRoleB', 'dialogCompSpeed', 'dialogUserSpeed', 'dialogRevealWait',
    'dialogViewComp', 'dialogViewUser', 'dialogAutoLength',
    'shadowingMode', 'shadowMyTime', 'shadowRate', 'shadowLoop', 'shadowLoopCount', 'segAutoAdvance',
    'ttsRate', 'ttsPitch'];
  let _restoring = false, _t = null;

  function _writeNow() {
    // 백업 복원 중이면 저장하지 않는다. 복원 직후의 location.reload()가 pagehide를 일으키고, 그러면 아래
    // 저장이 "복원 전" 메모리 설정으로 방금 복원한 appSettings를 덮어쓸 수 있다(js/render_stats.js의
    // studyLog flush와 같은 방어 — 복원은 곧 새로고침되므로 여기서 건너뛴 저장이 사라져도 문제없다).
    if (App.Backup?.restoreInProgress) return;
    try {
      // 저장소는 App.Storage다(core/js/storage_common.js). window.Storage는 브라우저 내장 Storage 생성자라 이름이 같아 혼동하기 쉬우니 쓰지 않는다.
      App.Storage.setJSON(KEY, { settings: App.State.getSettings() });
    } catch (e) { console.warn('[settings_persist]', e); }
  }

  function save() {
    if (_restoring) return;
    clearTimeout(_t);
    _t = setTimeout(_writeNow, 250);
  }

  // 디바운스 없이 즉시 저장. 앱이 백그라운드로 가거나 닫힐 때 사용.
  save.now = function () {
    clearTimeout(_t);
    if (_restoring) return;
    _writeNow();
  };

  function _boundToDom(id) {
    const el = document.getElementById(id);
    if (!el) return;
    const v = App.State.getSetting(id);
    if (el.type === 'checkbox') { el.checked = !!v; return; }
    // 정리한 값이 같으면 안 건드린다 — '3.0'이 '3'으로 바뀌거나, 입력 중인 칸('', '1.')이 되써지는 걸 막는다.
    if (App.State.normalizeSetting(id, el.value) === v) return;
    if (typeof v === 'boolean') el.value = v ? '1' : '0';
    else el.value = v === null ? '' : String(v);
  }
  function _allBoundToDom() { BOUND_IDS.forEach(_boundToDom); }

  // 문서 capture 단계라 요소에 붙은 data-change 처리(updateReadingMode 등)보다 먼저 상태가 바뀐다.
  function _boundFromDom(e) {
    const el = e.target;
    if (!el || !el.id || !BOUND_IDS.includes(el.id)) return;
    const v = App.State.normalizeSetting(el.id, el.type === 'checkbox' ? el.checked : el.value);
    if (App.State.getSetting(el.id) !== v) App.Settings.set(el.id, v);
  }
  document.addEventListener('change', _boundFromDom, true);
  document.addEventListener('input', _boundFromDom, true);

  function applyToUI() {
    const s = App.State.getSettings();
    // 슬라이더/라벨
    const fs = document.getElementById('fontSizeSlider');
    if (fs) { fs.value = s.fontSize; if (typeof App.UI.uiUpdateFontSize === 'function') App.UI.uiUpdateFontSize(s.fontSize); }
    const ms = document.getElementById('meaningFontSizeSlider');
    if (ms) { ms.value = s.meaningFontSize; if (typeof App.UI.uiUpdateMeaningFontSize === 'function') App.UI.uiUpdateMeaningFontSize(s.meaningFontSize); }
    // 버튼형 설정
    if (typeof App.UI.setWordFontWeight === 'function') App.UI.setWordFontWeight(s.wordFontWeight || 600);
    if (typeof App.UI.setSpeed === 'function') App.UI.setSpeed(s.speed);
    if (typeof App.UI.setQuizDelay === 'function') App.UI.setQuizDelay(s.quizDelay);
    if (typeof App.UI.setQuizDirection === 'function') App.UI.setQuizDirection(s.quizDirection);
    if (typeof App.UI.setQuizAnswerMode === 'function') App.UI.setQuizAnswerMode(s.quizAnswerMode || 'choice');
    if (typeof App.UI.setQuizMultiMeaning === 'function') App.UI.setQuizMultiMeaning(s.quizMultiMeaning || 'first');
    if (typeof App.UI.setStudyRevealMode === 'function') App.UI.setStudyRevealMode(s.studyRevealMode || 'off');
    if (typeof App.UI.setStudyAutoRead === 'function') App.UI.setStudyAutoRead(s.studyAutoRead || 'word');
    if (typeof App.UI.setWrongDays === 'function') App.UI.setWrongDays(s.wrongDays);
    if (typeof App.UI.setEaseMode === 'function') App.UI.setEaseMode(s.easeMode);
    if (typeof App.UI.setLapseMode === 'function') App.UI.setLapseMode(s.lapseMode);
    if (typeof App.UI.setSrsNewPerDay === 'function') App.UI.setSrsNewPerDay(s.srsNewPerDay);
    if (typeof App.UI.uiUpdateQuizCountLabel === 'function') App.UI.uiUpdateQuizCountLabel(s.quizCount);
    if (typeof App.UI.uiUpdateStudyShuffleChip === 'function') App.UI.uiUpdateStudyShuffleChip(s.studyShuffle);
    // ⚠️ select 값만 넣으면 "직접입력"으로 저장돼 있어도 옆 숫자칸이 숨겨진 채라 입력할 방법이 없다.
    ['thinkTime', 'answerTime'].forEach(id => {
      if (typeof App.Reading.onReadingTimeSelectChange === 'function') App.Reading.onReadingTimeSelectChange(id, { silent: true });
    });
    // 체크박스형 설정
    const CB = {
      quizHint: 'quizHint', quizShowElapsed: 'quizShowElapsed', quizShuffle: 'quizShuffle', splitRoundOn: 'quizSplitOn', splitRoundReverse: 'quizSplitReverse', studyRoundOn: 'studyRoundOnBox', studyRoundReverse: 'studyRoundRevBox', wrongRevive: 'quizWrongRevive',
      unmem: 'filterUnmem', star: 'filterStar', safe: 'filterSafe', wrongOnly: 'filterWrongOnly', memOnly: 'filterMemOnly', memExclude: 'filterMemExclude',
      typingStuck: 'filterTypingStuck', readingStuck: 'filterReadingStuck',
      colorLearning: 'filterColorLearning', colorWrong: 'filterColorWrong',
      colorSafe: 'filterColorSafe', autoSpeak: 'filterAutoSpeak', studyBlind: 'filterStudyBlind',
      readingAutoSpeak: 'filterReadingAutoSpeak',
      srsNewOnly: 'srsNewOnly', srsHardOnly: 'srsHardOnly',
      dialogStarOnly: 'filterDialogStarOnly', dialogAutoSpeak: 'filterDialogAutoSpeak'
    };
    Object.keys(CB).forEach(k => {
      const el = document.getElementById(CB[k]);
      if (el) el.classList.toggle('checked', !!s[k]);
    });
    if (typeof App.UI.syncPosChips === 'function') App.UI.syncPosChips();
    const dir = document.getElementById('typingPracticeDirection');
    if (dir) dir.value = s.typingPracticeDirection || 'kor-eng';
    // 📍 단어 범위는 상태만 복원돼 있고 #startIdx/#endIdx와 범위 칩은 저절로 안 바뀐다.
    const startIdxEl = document.getElementById('startIdx');
    const endIdxEl = document.getElementById('endIdx');
    if (startIdxEl && s.startIdx !== undefined) startIdxEl.value = s.startIdx;
    if (endIdxEl && s.endIdx !== undefined) endIdxEl.value = s.endIdx;
    if (typeof App.UI.uiUpdateRangeLabels === 'function' && s.startIdx !== undefined && s.endIdx !== undefined) {
      App.UI.uiUpdateRangeLabels(s.startIdx, s.endIdx);
    }
    if (typeof App.State.clearCache === 'function') App.State.clearCache();
  }

  function restore() {
    const saved = App.Storage.getJSON(KEY, null);
    if (!saved) { _allBoundToDom(); return; }
    _restoring = true;
    try {
      // 옛 저장값·백업은 화면 값을 dom 쪽에 따로 갖고 있다 — settings에 없으면 거기서 옮겨 담는다(wrongDaysInput은 settings.wrongDays가 있어 버린다).
      const settings = Object.assign({}, saved.settings);
      if (saved.dom) BOUND_IDS.forEach(id => {
        if (!(id in settings) && id in saved.dom) settings[id] = saved.dom[id];
      });
      App.State.updateSettings(settings);
      applyToUI();
      // readingMode는 값만 복원하면 화면이 안 따라온다 — 생각시간/방향/설명 패널의
      // 표시 여부가 updateReadingMode()에서 결정되므로 함께 호출해야 한다.
      if (typeof App.Reading.updateReadingMode === 'function') {
          try { App.Reading.updateReadingMode(); } catch (e) { console.warn('[settings_persist]', e); }
      }
    } finally { _restoring = false; }
    // 슬라이더 값 표시 갱신
    const tr = document.getElementById('ttsRate'), trv = document.getElementById('ttsRateValue');
    if (tr && trv) trv.textContent = tr.value;
    const tp = document.getElementById('ttsPitch'), tpv = document.getElementById('ttsPitchValue');
    if (tp && tpv) tpv.textContent = tp.value;
  }

  // 저장 트리거: State 이벤트 + DOM 입력
  App.State.on('setting:changed', save);
  App.State.on('settings:updated', save);
  App.State.on('setting:changed', (d) => { if (d && BOUND_IDS.includes(d.key)) _boundToDom(d.key); });
  App.State.on('settings:updated', _allBoundToDom);
  App.State.on('settings:reset', _allBoundToDom);
  document.addEventListener('DOMContentLoaded', () => {
    ['fontSizeSlider', 'meaningFontSizeSlider'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', save);
    });
    // 팝업 클릭 시 save()도 걸어두는 안전망 — App.Settings.set()/toggle()을 안
    // 거치는 경로가 남아있어도 저장을 놓치지 않는다(이중 방어라 해는 없음).
    // save()는 250ms 디바운스라 연타해도 저장은 한 번만 일어난다.
    document.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('.popup-overlay, .modal')) save();
    }, true);   // capture 단계 — 팝업이 닫히면서 DOM에서 빠져도 놓치지 않음
  });

  // 앱이 백그라운드로 가거나 닫힐 때 확실히 저장
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save.now();
  });
  window.addEventListener('pagehide', () => save.now());
  // ⚠️ 여기서 Storage.ready에 직접 붙이지 않는다. 복원 순서는
  //    js/settings_restore_mobile.js가 한 곳에서 통제한다
  //    (두 파일이 각자 Storage.ready에 붙으면 순서가 <script> 로드
  //     순서에 암묵적으로 의존하게 된다).
  window.App = window.App || {};
  window.App.Settings = window.App.Settings || {};
  window.App.Settings.restorePersisted = restore;
})();
