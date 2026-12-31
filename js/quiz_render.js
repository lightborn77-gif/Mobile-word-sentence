/* =========================================================
 * quiz_render.js — 퀴즈 화면 그리기 (App.Quiz.View)
 * - 퀴즈 진행·채점·기록은 core/js/quiz_engine_common.js(App.Quiz)가 하고, 화면(DOM)은 전부 여기서 만진다.
 *   core는 화면을 모른다는 규칙 때문에 엔진과 나뉘어 있다.
 * - 엔진이 부르는 것: setPlayIndicator, notify, renderChoice, selectedText, markButtons, announce,
 *   renderTyping, showTypedCorrect, showTypedWrong, renderOx, showOxResult.
 *   사용자의 선택(보기 클릭, 주관식 제출/인정/다음)은 엔진이 넘긴 콜백으로 돌려준다.
 * - 화면 자리: #cardWord/#cardMeaning(문제, #cardExtra 동의어·예문 줄은 숨김), #quizOpt(보기 버튼이나 주관식 입력칸), #quizAriaLive(스크린리더 안내).
 *   #quizOpt는 풀스크린 스와이프/단축키 가드가 이미 "퀴즈 조작 영역"으로 인식하는 자리다.
 * - 이 동작은 tests/smoke-scenarios.js의 퀴즈 시나리오(객관식 뒤→앞 한 판, 주관식 한 판, OX 한 판)가 실제 Chrome에서 확인한다.
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};
  window.App.Quiz = window.App.Quiz || {};

  const numberEmojis = ['①', '②', '③', '④'];

  function _el(id) { return document.getElementById(id); }

  function _bundle() {
    try { if (window.App.I18N?.bundle) return window.App.I18N.bundle() || {}; } catch (e) { console.warn('[quiz_render.js]', e); }
    return {};
  }

  // "괄호 안 내용 화면 숨김" 토글이 켜져 있을 때만 괄호를 걷어낸다(core/js/text_clean_common.js의 displayText).
  // 퀴즈는 인덱스로 정답을 비교하므로(엔진의 checkAnswer selected/correct) 화면 표시만 가공해도 채점에는 영향이 없다.
  function _displayText(s) {
    return (typeof window.App?.Text?.displayText === 'function') ? window.App.Text.displayText(s) : s;
  }

  // 답하기 전에 보이는 글자(문제·보기)는 답이 적힌 괄호까지 뺀다. 답한 뒤의 정답 표시는 _displayText로 온전히 보여 준다.
  const _quizText = (s) => window.App.Text.quizText(s);

  const esc = (s) => window.App.Text.escapeHtml(s);

  function _updateDisplay() {
    try { window.App?.UI?.updateDisplay?.(); } catch (e) { console.warn('[quiz_render.js]', e); }
  }

  // ── 경과 시간 표시 ────────────────────────────────────────
  // 시계는 엔진(App.Quiz.elapsedMs)이 갖고, 여기는 카드 번호(#cardNumber) 바로 옆 #quizElapsed에 읽어 보이기만 한다.
  // 설정 "경과 시간 표시"를 꺼도 시계는 계속 돌고 칸만 숨긴다. 창을 벗어난 동안(document.hidden)은 시계를 세운다.
  let _elapsedTimer = null;

  function _fmtClock(ms) {
    const total = Math.floor(ms / 1000);
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }

  function _tickElapsed() {
    const el = _el('quizElapsed');
    const live = !!(window.App.Quiz.hasClock && window.App.Quiz.hasClock()) && window.App.State.getIsRunning();
    if (!live) {
      if (el) el.style.display = 'none';
      if (_elapsedTimer) { clearInterval(_elapsedTimer); _elapsedTimer = null; }
      return;
    }
    if (!el) return;
    const show = window.App.State.getSetting('quizShowElapsed') !== false;
    el.style.display = show ? '' : 'none';
    if (show) el.textContent = '⏱ ' + _fmtClock(window.App.Quiz.elapsedMs());
  }

  function _ensureElapsedTimer() {
    _tickElapsed();
    if (!_elapsedTimer) _elapsedTimer = setInterval(_tickElapsed, 500);
  }

  // 일시정지한 판은 창으로 돌아와도 시계를 다시 돌리지 않는다(재개는 resumeQuiz가 한다).
  document.addEventListener('visibilitychange', function () {
    if (window.App.Quiz.setClockPaused) window.App.Quiz.setClockPaused(document.hidden || !window.App.State.getIsRunning());
  });

  function setPlayIndicator() {
    const playPauseBtn = _el('playPauseBtn');
    if (playPauseBtn) playPauseBtn.textContent = '⏸';
    const startBtn = _el('startBtn');
    const stopBtn = _el('stopBtn');
    if (startBtn) startBtn.disabled = true;
    if (stopBtn) stopBtn.disabled = false;
  }

  function notify(msg) { App.UI.notify(msg); }

  function _renderCard(questionText) {
    const cardWord = _el('cardWord');
    const cardMeaning = _el('cardMeaning');
    if (cardWord) cardWord.textContent = _quizText(questionText);
    if (cardMeaning) cardMeaning.textContent = '';
    // 카드 아래 동의어·파생어·예문 줄(#cardExtra)은 깜박이 화면이 채운다. 퀴즈 중엔 그 화면 코드가 안 돌아서
    // 퀴즈 시작 직전 카드의 동의어가 문제가 바뀌어도 계속 떠 있게 된다 — 정답 힌트도 되므로 문제마다 숨긴다.
    const cardExtra = _el('cardExtra');
    if (cardExtra) { cardExtra.style.display = 'none'; cardExtra.textContent = ''; }
  }

  // 문장이 길면 설정 크기 그대로는 보기가 하단 바 아래로 밀려 문제마다 스크롤해야 한다 — 보기 여백을 먼저 좁히고(글자는 그대로), 그래도 넘치면
  // 보기가 다 보일 때까지 문제 글자를 줄인다.
  // 두 줄 이하면 더 줄여도 얻는 자리가 거의 없어 멈춘다. 카드를 다시 그릴 때마다 크기가 설정값으로 돌아가므로
  // js/render_stats.js의 _applyCardFontSizes가 부른다.
  const MIN_QUESTION_PX = 20;
  function fitQuestion() {
    const card = _el('cardWord');
    const quizOpt = _el('quizOpt');
    const last = quizOpt?.lastElementChild;
    if (!card || !last) return;
    const nav = document.querySelector('.bottom-nav');
    const limit = (nav && nav.offsetHeight) ? nav.getBoundingClientRect().top : window.innerHeight;
    const overflows = () => last.getBoundingClientRect().bottom + window.scrollY > limit;
    quizOpt.classList.remove('compact');
    if (overflows()) quizOpt.classList.add('compact');
    let size = parseFloat(card.style.fontSize) || 0;
    while (size > MIN_QUESTION_PX && overflows() &&
        card.offsetHeight > parseFloat(getComputedStyle(card).lineHeight) * 2.5) {
      size = Math.max(MIN_QUESTION_PX, size - 2);
      card.style.fontSize = size + 'px';
    }
  }

  // ── 객관식 ────────────────────────────────────────────────
  // onPick(i): i번째 보기를 눌렀을 때 엔진에 알린다(엔진이 정답 여부를 판단).
  function renderChoice(questionText, optionTexts, onPick) {
    _renderCard(questionText);
    _ensureElapsedTimer();
    const quizOpt = _el('quizOpt');
    if (quizOpt) {
      quizOpt.style.display = 'grid';
      App.DOM.setChildren(quizOpt, optionTexts.map((txt, i) => {
        const prefix = numberEmojis[i] || ((i + 1) + '.');
        return App.DOM.h('button', { class: 'quiz-btn', dataset: { quizIndex: i }, onclick: function () { onPick(i); } },
          prefix + ' ' + _quizText(txt));
      }));
    }
    _updateDisplay();
  }

  function _buttons() {
    const root = _el('quizOpt') || document;
    return root.querySelectorAll('.quiz-btn');
  }

  // 결과지의 "내 답"으로 남길, 화면에 보인 보기 글자(번호 포함).
  function selectedText(i) {
    const btns = _buttons();
    return btns[i] ? btns[i].textContent : '';
  }

  function markButtons(selected, correct, showHint) {
    const btns = _buttons();
    if (!btns || !btns.length) return;
    if (btns[selected]) btns[selected].classList.add(selected === correct ? 'correct' : 'wrong');
    if (showHint && btns[correct]) btns[correct].classList.add('correct');
    // 다음 문제로 넘어가기 전 대기 딜레이(~0.8~1초) 동안의 연타로 checkAnswer()가
    // 중복 실행되지 않도록 모든 선택지 버튼을 비활성화한다(disabled는 click
    // 이벤트 발생 자체를 막아 확실하다).
    btns.forEach((b) => { b.disabled = true; });
  }

  // .quiz-btn의 .correct/.wrong 색은 시각 피드백뿐이라 스크린리더는 정답/오답을
  // 알 수 없다 — index.html의 #quizAriaLive(aria-live="polite")에 문장으로
  // 채워 넣어 읽히게 한다.
  function announce(isCorrect, correctAnswer) {
    const el = _el('quizAriaLive');
    if (!el) return;
    const bundle = _bundle();
    el.textContent = isCorrect
      ? (bundle.quizAriaCorrect || '정답입니다.')
      : (bundle.quizAriaWrong || '오답입니다. 정답: {answer}').replace('{answer}', _displayText(correctAnswer));
  }

  // ── 주관식(직접 입력) ──────────────────────────────────────
  // 답 방식이 'typing'이면 선택지 버튼 대신 입력칸을 #quizOpt 안에 그린다.
  // 정답이면 객관식처럼 잠깐 뒤 자동으로 넘어가고(엔진), 오답이면 내 답/정답을 보여주고
  // 사용자가 "정답으로 인정"(표기 차이 구제)이나 "다음"을 누를 때까지 기다린다.
  function _typingText() {
    const bundle = _bundle();
    return {
      placeholderMeaning: bundle.quizTypePlaceholderMeaning || '뜻을 입력하세요',
      placeholderWord: bundle.quizTypePlaceholderWord || '단어를 입력하세요',
      submit: bundle.quizTypeSubmit || '확인',
      skip: bundle.quizTypeSkip || '모르겠어요',
      accept: bundle.quizTypeAccept || '정답으로 인정',
      next: bundle.quizTypeNext || '다음 ▶',
      mine: bundle.quizTypeMine || '내 답',
      answer: bundle.quizTypeAnswer || '정답',
      allMeanings: bundle.quizTypeAllMeanings || '전체 뜻',
      correct: bundle.quizTypeCorrect || '정답!',
      empty: bundle.quizTypeEmpty || '(입력 없음)',
      keyHint: bundle.quizTypeKeyHint || '← → 로 선택 · Enter 확정'
    };
  }

  // onSubmit(text, skipped): 확인/Enter(skipped=false) 또는 모르겠어요(skipped=true)를 엔진에 알린다.
  function renderTyping(questionText, direction, onSubmit) {
    const quizOpt = _el('quizOpt');
    if (!quizOpt) return;
    const T = _typingText();
    _renderCard(questionText);

    const placeholder = esc(direction === 'meaningToWord' ? T.placeholderWord : T.placeholderMeaning);
    quizOpt.style.display = 'grid';
    quizOpt.innerHTML =
      '<div class="quiz-typing">' +
        '<input type="text" id="quizTypedInput" class="quiz-typed-input" autocomplete="off" autocapitalize="off" ' +
          'autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="' + placeholder + '" aria-label="' + placeholder + '">' +
        '<div class="quiz-typed-actions" id="quizTypedActions">' +
          '<button type="button" class="quiz-typed-btn primary" id="quizTypedSubmit">' + esc(T.submit) + '</button>' +
          '<button type="button" class="quiz-typed-btn" id="quizTypedSkip">' + esc(T.skip) + '</button>' +
        '</div>' +
        '<div class="quiz-typed-feedback" id="quizTypedFeedback" aria-live="polite"></div>' +
      '</div>';

    const input = _el('quizTypedInput');
    const submit = function (skipped) { onSubmit(input ? input.value : '', skipped); };
    _el('quizTypedSubmit').addEventListener('click', function () { submit(false); });
    _el('quizTypedSkip').addEventListener('click', function () { submit(true); });
    input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      // 한글 등 IME 조합 중 Enter는 마지막 글자를 확정하는 키라, 확정된 값을 읽으려면
      // 한 틱 뒤에 제출한다(바로 읽으면 마지막 글자가 빠진 채 채점된다).
      if (e.isComposing || e.keyCode === 229) setTimeout(function () { submit(false); }, 30);
      else submit(false);
    });

    _updateDisplay();
    try { input.focus({ preventScroll: true }); } catch { input.focus(); }
  }

  // 제출한 뒤에는 입력칸을 잠그고 확인/모르겠어요 버튼을 숨긴다.
  function _lockTyping() {
    const input = _el('quizTypedInput');
    if (input) input.disabled = true;
    const actions = _el('quizTypedActions');
    if (actions) actions.style.display = 'none';
  }

  function showTypedCorrect() {
    _lockTyping();
    const feedback = _el('quizTypedFeedback');
    if (feedback) feedback.innerHTML = '<div class="quiz-typed-result ok">✅ ' + esc(_typingText().correct) + '</div>';
  }

  // r = { mine: 입력한 글자('' = 입력 없음), expected: 정답, allMeanings: 전체 뜻 배열(보여줄 때만) 또는 null,
  //       canAccept: "정답으로 인정" 버튼을 보일지(건너뛰기·판정 불가면 false) }
  // onDecide(isCorrect): 인정(true) 또는 다음(false) — 한 번만 부른다.
  function showTypedWrong(r, onDecide) {
    _lockTyping();
    const T = _typingText();
    const feedback = _el('quizTypedFeedback');
    const allLine = (r.allMeanings && r.allMeanings.length > 1)
      ? '<div class="quiz-typed-result all"><span>' + esc(T.allMeanings) + '</span> ' + esc(_displayText(r.allMeanings.join(', '))) + '</div>'
      : '';
    if (feedback) {
      feedback.innerHTML =
        '<div class="quiz-typed-result wrong">❌ <span>' + esc(T.mine) + '</span> <b>' +
          esc(r.mine ? _displayText(r.mine) : T.empty) + '</b></div>' +
        '<div class="quiz-typed-result answer">✅ <span>' + esc(T.answer) + '</span> <b>' + esc(_displayText(r.expected)) + '</b></div>' +
        allLine +
        '<div class="quiz-typed-actions">' +
          (r.canAccept ? '<button type="button" class="quiz-typed-btn" id="quizTypedAccept">' + esc(T.accept) + '</button>' : '') +
          '<button type="button" class="quiz-typed-btn primary" id="quizTypedNext">' + esc(T.next) + '</button>' +
        '</div>' +
        (r.canAccept ? '<div class="quiz-typed-keyhint">' + esc(T.keyHint) + '</div>' : '');
    }

    let decided = false;
    const decide = function (isCorrect) {
      if (decided) return;
      decided = true;
      onDecide(isCorrect);
    };
    const acceptBtn = _el('quizTypedAccept');
    const nextBtn = _el('quizTypedNext');
    if (acceptBtn) acceptBtn.addEventListener('click', function () { decide(true); });
    if (nextBtn) {
      nextBtn.addEventListener('click', function () { decide(false); });
      try { nextBtn.focus({ preventScroll: true }); } catch { nextBtn.focus(); } // Enter로 바로 다음 문제로
    }
    // 키보드 조작(PC): 두 버튼 사이를 ←/→/↑/↓ 와 Tab/Shift+Tab으로 오가고, Enter/Space는
    // 브라우저 기본 동작(포커스된 버튼 클릭)에 맡긴다. Tab은 이 둘 안에서만 순환시킨다 —
    // 그냥 두면 포커스가 하단 바 같은 화면 밖 요소로 나가 버려서 다시 돌아오기 번거롭다.
    // 다른 전역 단축키(1~4, 스페이스 재생/정지 등)는 버튼에 포커스가 있으면 이미 양보하므로
    // 여기서는 방향키/Tab만 처리한다.
    if (acceptBtn && nextBtn) {
      const btns = [acceptBtn, nextBtn];
      btns.forEach(function (btn, i) {
        btn.addEventListener('keydown', function (e) {
          let to = -1;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') to = 0;
          else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') to = 1;
          else if (e.key === 'Tab') to = (i + 1) % 2; // 버튼이 둘뿐이라 Tab/Shift+Tab 모두 반대편
          if (to < 0) return;
          e.preventDefault();
          e.stopPropagation();
          btns[to].focus();
        });
      });
    }
  }

  // ── OX(맞다/아니다) ────────────────────────────────────────
  // 카드에는 문제를, #quizOpt에는 "이 짝이 맞나요?" 칸(보여준 답)과 O/X 버튼, 제한시간 바를 그린다.
  // 맞히면 고른 버튼에 색만 입히고 엔진이 0.3초 뒤 다음 문제를 그린다. 틀리면 정답 짝을 보여준 뒤 화면 아무 데나 탭하거나 아무 키나 누르면 넘어간다.
  let _oxKeyHandler = null;
  let _oxTapHandler = null;

  function _oxText() {
    const bundle = _bundle();
    return {
      ask: bundle.quizOxAsk || '이 짝이 맞나요?',
      o: bundle.quizOxTrue || 'O 맞다',
      x: bundle.quizOxFalse || 'X 아니다',
      timeUp: bundle.quizOxTimeUp || '시간 초과',
      answer: bundle.quizTypeAnswer || '정답',
      tapNext: bundle.quizOxTapNext || '화면을 탭하면 다음으로',
      pair: bundle.quizOxPair || '정답 짝'
    };
  }

  function _oxDetach() {
    if (_oxKeyHandler) { document.removeEventListener('keydown', _oxKeyHandler, true); _oxKeyHandler = null; }
    if (_oxTapHandler) { document.removeEventListener('click', _oxTapHandler, true); _oxTapHandler = null; }
  }

  // onPick(pickedO): O(true)/X(false)를 눌렀을 때 엔진에 알린다. limitSec>0이면 바가 그 시간 동안 줄어든다(시간 초과 판정은 엔진).
  function renderOx(questionText, shownAnswer, limitSec, onPick) {
    const quizOpt = _el('quizOpt');
    if (!quizOpt) return;
    const T = _oxText();
    _oxDetach();
    _renderCard(questionText);
    _ensureElapsedTimer();
    quizOpt.style.display = 'grid';
    quizOpt.innerHTML =
      '<div class="quiz-ox" id="quizOx">' +
        '<div class="quiz-ox-timer" id="quizOxTimer"><div class="quiz-ox-timer-bar" id="quizOxBar"></div></div>' +
        '<div class="quiz-ox-ask">' + esc(T.ask) + '</div>' +
        '<div class="quiz-ox-shown" id="quizOxShown">' + esc(_quizText(shownAnswer)) + '</div>' +
        '<div class="quiz-ox-btns" id="quizOxBtns">' +
          '<button type="button" class="quiz-ox-btn o" id="quizOxO">' + esc(T.o) + '</button>' +
          '<button type="button" class="quiz-ox-btn x" id="quizOxX">' + esc(T.x) + '</button>' +
        '</div>' +
        '<div class="quiz-ox-feedback" id="quizOxFeedback" aria-live="polite"></div>' +
      '</div>';

    let picked = false;
    const pick = function (v) {
      if (picked) return;
      picked = true;
      onPick(v);
    };
    _el('quizOxO').addEventListener('click', function () { pick(true); });
    _el('quizOxX').addEventListener('click', function () { pick(false); });

    // 키보드(PC): ← / O = 맞다, → / X = 아니다. 다른 전역 단축키(1~4, 스페이스 등)보다 먼저 받아 가로챈다.
    // 퀴즈가 끝나 #quizOx가 화면에서 사라지면 스스로 걷는다.
    _oxKeyHandler = function (e) {
      if (!document.getElementById('quizOx')) { _oxDetach(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const k = e.key;
      let v = null;
      // 한글 입력 상태에서는 key가 자모로 오므로 물리 키(code)로 O/X 자리를 함께 본다.
      if (k === 'ArrowLeft' || e.code === 'KeyO') v = true;
      else if (k === 'ArrowRight' || e.code === 'KeyX') v = false;
      if (v === null) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      pick(v);
    };
    document.addEventListener('keydown', _oxKeyHandler, true);

    const timer = _el('quizOxTimer');
    if (timer) timer.style.display = limitSec > 0 ? '' : 'none';
    if (limitSec > 0) {
      const bar = _el('quizOxBar');
      if (bar) {
        bar.style.transition = 'none';
        bar.style.width = '100%';
        void bar.offsetWidth; // 위 100%를 먼저 적용해야 줄어드는 전환이 시작된다
        bar.style.transition = 'width ' + limitSec + 's linear';
        bar.style.width = '0%';
      }
    }
    _updateDisplay();
  }

  // r = { ok, pickedO, timedOut, question, answer, isFake }. 정답이면 고른 버튼에 색만 입히고(엔진이 0.3초 뒤 넘긴다),
  // 틀리면 정답 짝(문제+진짜 답)을 보여준다. onNext: 탭/키로 바로 넘길 때 부르는 엔진 콜백(한 번만 실행되게 엔진이 막는다).
  function showOxResult(r, onNext) {
    const T = _oxText();
    _oxDetach();
    const btns = _el('quizOxBtns');
    const o = _el('quizOxO');
    const x = _el('quizOxX');
    [o, x].forEach(function (b) { if (b) b.disabled = true; });
    const bar = _el('quizOxBar');
    if (bar) { // 답한 뒤에는 바를 그 자리에 멈춘다
      bar.style.width = getComputedStyle(bar).width;
      bar.style.transition = 'none';
    }
    const mark = r.pickedO === true ? o : (r.pickedO === false ? x : null);
    if (mark) mark.classList.add(r.ok ? 'correct' : 'wrong');
    if (r.ok) return;

    const fb = _el('quizOxFeedback');
    if (fb) {
      fb.innerHTML =
        (r.timedOut ? '<div class="quiz-ox-result wrong">⏰ ' + esc(T.timeUp) + '</div>' : '') +
        '<div class="quiz-ox-result answer">✅ <span>' + esc(T.pair) + '</span> <b>' +
          esc(_displayText(r.question)) + ' — ' + esc(_displayText(r.answer)) + '</b></div>' +
        '<div class="quiz-ox-keyhint">' + esc(T.tapNext) + '</div>';
    }
    if (btns) btns.classList.add('settled');

    // 화면 아무 데나 탭 → 바로 다음. 답한 그 클릭이 아직 퍼지는 중이라 다음 틱에 건다.
    setTimeout(function () {
      _oxTapHandler = function (e) {
        // 상단·하단 조작 버튼(⏸ 등)은 가로채지 않고 제 일을 하게 둔다.
        if (e.target.closest && e.target.closest('.header, .bottom-nav')) return;
        e.preventDefault();
        e.stopPropagation();
        _oxDetach();
        onNext();
      };
      document.addEventListener('click', _oxTapHandler, true);
      _oxKeyHandler = function (e) {
        if (!document.getElementById('quizOx')) { _oxDetach(); return; }
        if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Shift') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        _oxDetach();
        onNext();
      };
      document.addEventListener('keydown', _oxKeyHandler, true);
    }, 0);
  }

  window.App.Quiz.View = {
    setPlayIndicator, notify, renderChoice, selectedText, markButtons, announce,
    renderTyping, showTypedCorrect, showTypedWrong, renderOx, showOxResult,
    fitQuestion,
    detachOx: _oxDetach   // 정지 때 "아무 데나 탭하면 다음" 가로채기가 숨은 퀴즈에 답을 기록하지 않게
  };
})();
