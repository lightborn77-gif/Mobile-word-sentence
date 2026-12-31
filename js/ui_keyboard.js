/* =========================================================
 * UI Keyboard (단축키)
 * - 모든 keydown 단축키는 이 파일 하나의 라우터(bindKeyRoutes)를 거친다.
 *   등록 순서 = 우선순위이며, 순서표는 아래 라우터 주석에 있다.
 * - 버튼/입력 연결(js/ui_bindings.js)과는 서로 안 얽혀 있어 따로 둔다.
 *   연결 시점: ui_bindings.js의 initUIBindings()가 App.UI.bindKeyRoutes()를 부른다.
 * ========================================================= */
(function () {
'use strict';

// 모든 단축키가 공통으로 지켜야 하는 "지금 키를 가로채도 되는가" 판정.
// 아래 keydown 핸들러들이 모두 이 판정을 쓴다.
// opts.allowInInput=true 면 입력창 포커스 여부는 검사하지 않는다
// (타이핑 연습 단축키처럼 입력창 안에서도 동작해야 하는 경우).
// ⚠️ handleQuizKey는 IME 조합(isComposing/keyCode 229) 중에도 숫자키를 받는다
//    (아래 호출부의 skipIme 참고). 이 동작을 지키려는 예외이니 임의로 없애지 말 것.
function _shortcutBlocked(e, opts) {
  opts = opts || {};
  if (!opts.skipIme && (e.isComposing || e.keyCode === 229)) return true;   // IME 조합 중
  if (document.querySelector('.popup-overlay.show, .modal.show')) return true;
  if (opts.allowInInput) return false;
  const a = document.activeElement;
  if (!a) return false;
  return a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable;
}
window.App = window.App || {};
window.App.UI = window.App.UI || {};
window.App.UI._shortcutBlocked = _shortcutBlocked;

/*
 * ⌨️ 단축키 라우터
 * Space/Enter처럼 여러 모드가 공유하는 키의 우선순위를 이 배열의 등록 순서로 명시한다(리스너 등록 순서에
 * 기대지 않음). 핸들러는 (e) => boolean — true면 "내가 처리했다"이고 뒤 핸들러는 실행되지 않는다.
 * 순서를 바꾸면 공유 키 동작이 바뀌니 아래 표도 함께 갱신할 것.
 *
 * 우선순위(바꾸지 말 것):
 *   1. typing-practice      (kor-eng-type 재생 중 — Enter/Space/←/→를 가장 먼저 가져감)
 *   2. quiz                 (1/2/3/4)
 *   3. reading-enter        (Enter — 독해/영작 모드, kor-eng-type 제외)
 *   4. dialog-enter         (Enter)
 *   5. dialog-star          (M)
 *   6. dialog-restart-line  (F)
 *   7. dialog-arrow         (←/→ — 소리 없이 이동만. 회화에서 스페이스는 "다음으로"를 겸하지 않는다)
 *   8. space-playpause      (Space — 위에서 아무도 안 가져갔을 때만)
 *   9. fs-bar               (B — 전체화면에서 캡슐 바 열기/접기. 다른 키와 안 겹쳐 순서 무관)
 *  10. card-extra           (D/E — 카드 파생어/예문 펼치며 읽기. 그 줄이 화면에 있을 때만 가져감, 순서 무관)
 *  11. dict-link            (N — 카드 사전 링크 열기. 링크가 있을 때만 가져감, 순서 무관)
 *  12. pinyin-flag          (Q — 병음 플러그인의 🚩 표시. 병음 줄이 있을 때만 가져감, 순서 무관)
 *  13. list-arrow           (←/→ — 멈춰 있는 단어장에서 이전/다음 단어. 회화는 7번이 먼저 가져감)
 *
 * reading-enter(readingMode가 kor-eng-type이 아닐 때)와 dialog-enter(currentMode==='dialog')는 서로
 * 배타적이라 같은 Enter를 동시에 처리할 일이 없다.
 */
const _keyRoutes = [];
function registerKeyRoute(name, fn) { _keyRoutes.push({ name, fn }); }
function bindKeyRoutes() {
  registerKeyRoute('typing-practice', handleTypingPracticeKey);
  registerKeyRoute('quiz', handleQuizKey);
  registerKeyRoute('reading-enter', handleReadingEnterKey);
  registerKeyRoute('dialog-enter', handleDialogEnterKey);
  registerKeyRoute('dialog-star', handleDialogStarKey);
  registerKeyRoute('dialog-restart-line', handleDialogRestartLineKey);
  registerKeyRoute('dialog-arrow', handleDialogArrowKey);
  registerKeyRoute('space-playpause', handleSpacePlayPauseKey);
  registerKeyRoute('fs-bar', handleFsBarKey);
  registerKeyRoute('card-extra', handleCardExtraKey);
  registerKeyRoute('dict-link', handleDictLinkKey);
  registerKeyRoute('pinyin-flag', handlePinyinFlagKey);
  registerKeyRoute('list-arrow', handleListArrowKey);

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    for (const r of _keyRoutes) {
      // 핸들러는 키를 가져간 뒤(preventDefault)에 동작을 부르므로 실패해도 여기서 멈춘다 — 다음 핸들러로 넘기면
      // 같은 키가 두 번 처리된다. 실패는 버튼과 같은 길(reportActionError)로 알린다.
      try { if (r.fn(e) === true) return; }
      catch (err) { App.UI.reportActionError('keyroute ' + r.name, err); return; }
    }
  });
}

/**
 * handleQuizKey() (라우터 등록명 'quiz') — PC에서 퀴즈 정답을 1/2/3/4 키로 고른다.
 * checkAnswer를 따로 호출하지 않고 화면의 .quiz-btn을 .click()으로 위임해 클릭과 판정이 똑같다.
 */
function handleQuizKey(e) {
  if (!['1', '2', '3', '4'].includes(e.key)) return false;

  // 텍스트 입력 중이거나 팝업/모달이 열려 있으면 무시 (다른 입력과 충돌 방지)
  // ⚠️ IME 조합 중에도 숫자키를 받도록 skipIme: true를 쓴다(위 _shortcutBlocked 주석 참고).
  if (_shortcutBlocked(e, { skipIme: true })) return false;

  // 퀴즈 진행 중이 아니면 무시
  if (typeof App === 'undefined' || !App.State) return false;
  if (App.State.getCurrentMode() !== 'quiz' || !App.State.getIsRunning()) return false;

  const quizOpt = document.getElementById('quizOpt');
  if (!quizOpt || quizOpt.style.display === 'none') return false;

  const btns = quizOpt.querySelectorAll('.quiz-btn');
  if (!btns.length) return false;

  // 이미 정답/오답이 표시된 상태(다음 문제로 넘어가는 대기 중)면 중복 입력 무시
  if (quizOpt.querySelector('.quiz-btn.correct, .quiz-btn.wrong')) return false;

  const idx = Number(e.key) - 1;
  const btn = btns[idx];
  if (!btn) return false;

  e.preventDefault();
  btn.click();
  return true;
}

/*
 * ⌨️ 영작/독해 타이핑 연습 키보드 진행 (kor-eng-type, 방향 무관 공통 로직)
 * - Enter: 정답 안 보이면 정답보기(자동 1회 발음) / 보이면 다음 문제
 * - Space: 정답이 보인 상태에서만 발음 다시듣기. 아직 안 보이면(타이핑 중) 평소처럼 스페이스 입력.
 * - Shift+Enter: 입력창 안에서 줄바꿈 허용(가로채지 않음)
 * - ← / →: 이전/다음 문제. 입력창 안에서는 커서 이동과 충돌하지 않게 입력값이 비어 있을 때만.
 * - S / R: 버벅임 표시/리셋. 영작/독해 어느 필드에 반영할지는 typingPracticeMarkStuck()/ResetStuck()가
 *   typingPracticeDirection으로 분기하므로 여기선 방향을 몰라도 된다.
 * - IME 조합 중에는 Enter/Space를 변환 확정용으로 IME에 양보한다.
 */
function handleTypingPracticeKey(e) {
  // 타이핑 연습 모드 + 재생 중이 아니면 전부 무시
  if (App.State.getSetting('readingMode') !== 'kor-eng-type') return false;
  if (!App.State.getIsRunning()) return false;

  // IME(일본어/중국어 등) 변환 조합 중이면 Enter/Space를 가로채지 않고
  // 그대로 IME에 양보한다. keyCode 229는 조합 중 keydown에 대해
  // 일부 브라우저(특히 iOS Safari 구버전)가 보내는 호환용 신호.
  // 팝업/모달 체크와 함께 공통 가드로 처리한다. 이 핸들러는 입력창 안에서도
  // 동작해야 하므로 allowInInput: true (입력창 포커스 여부는 아래 inInput이
  // 개별 판단한다).
  if (_shortcutBlocked(e, { allowInInput: true })) return false;

  const active = document.activeElement;
  const input = document.getElementById('typingPracticeInput');
  const inInput = active === input;

  if (e.key === 'Enter') {
    if (e.shiftKey) return false; // Shift+Enter는 입력창 줄바꿈으로 그대로 둠
    e.preventDefault();
    if (App.Reading.typingRevealed) {
      App.Reading.typingPracticeGoNext();
    } else {
      App.Reading.revealTypingOriginal();
    }
    return true;
  }

  if (e.key === ' ' || e.code === 'Space') {
    // 입력창 안에서는 항상 공백 문자가 입력되어야 한다(TTS 재생으로 가로채면 안 됨).
    if (inInput) return false;
    // 원문을 아직 안 본 상태(한창 타이핑 중)면 평소처럼 스페이스 문자로 입력되게 둔다.
    if (!App.Reading.typingRevealed) return false;
    e.preventDefault();
    App.Reading.replayTypingOriginal();
    return true;
  }

  if (e.key === 'ArrowRight') {
    // 입력창 안에서 텍스트가 있으면 커서 이동을 우선시켜 방해하지 않는다.
    if (inInput && input && input.value.length > 0) return false;
    e.preventDefault();
    App.Reading.typingPracticeGoNext();
    return true;
  }

  if (e.key === 'ArrowLeft') {
    if (inInput && input && input.value.length > 0) return false;
    e.preventDefault();
    App.Reading.typingPracticeGoPrev();
    return true;
  }

  if (e.code === 'KeyS') {
    // 입력창 안에서는 실제로 's'/'S' 글자를 입력해야 하므로 절대 가로채지 않는다.
    // (예: "essay" 같은 단어를 타이핑할 때 s를 눌러도 정상 입력되어야 함)
    if (inInput) return false;
    e.preventDefault();
    App.Reading.typingPracticeMarkStuck();
    return true;
  }

  if (e.code === 'KeyR') {
    // 입력창 안에서는 실제로 'r'/'R' 글자를 입력해야 하므로 절대 가로채지 않는다.
    // (예: "report" 같은 단어를 타이핑할 때 r을 눌러도 정상 입력되어야 함)
    if (inInput) return false;
    e.preventDefault();
    App.Reading.typingPracticeResetStuck();
    return true;
  }

  return false;
}

/*
 * 👁️ 독해/영작 모드(eng-kor/kor-eng, 타이핑 연습 제외)에서 Enter로 진행.
 * - readingStep=0(문제) → Enter → 답 공개. 생각시간이 0이 아니어도 동작한다("수동 답보기" 버튼과 같은 동작).
 * - readingStep=1(답) → Enter → 다음 문장(App.Reading.next). 생각시간/답보는시간을 둘 다 0으로 둔
 *   수동모드에서는 이 핸들러가 유일한 진행 수단이다(runReadingMobile()이 0이면 타이머를 안 건다).
 * - kor-eng-type은 handleTypingPracticeKey(1순위)가 먼저 가져가 여기 오지 않는다.
 */
function handleReadingEnterKey(e) {
  if (e.key !== 'Enter' || e.shiftKey) return false;
  const mode = App.State.getSetting('readingMode');
  if (mode !== 'eng-kor' && mode !== 'kor-eng') return false;
  if (!App.State.getIsRunning()) return false;
  if (typeof App.Reading.readingStep === 'undefined') return false;
  if (_shortcutBlocked(e)) return false;
  e.preventDefault();
  if (App.Reading.readingStep === 0) App.Reading.reveal();
  else App.Reading.next();
  return true;
}

/*
 * 🗣️ 회화 재생 중 Enter 키로 다음 단계/줄로 넘기기. 수동 모드(대기시간 0초)에서는 유일한 진행 수단이다
 * (js/dialog_flow.js runDialog()의 수동 모드는 타이머를 걸지 않고 이 키를 기다린다).
 */
function handleDialogEnterKey(e) {
  if (e.key !== 'Enter' || e.shiftKey) return false;
  if (App.State.getCurrentMode() !== 'dialog') return false;
  if (!App.State.getIsRunning()) return false;
  if (_shortcutBlocked(e)) return false;
  e.preventDefault();
  // dialogEnter: 원문이 가려진 단계가 남아 있으면 그 단계부터(해석만/블라인드 → 원문 공개), 아니면 다음 줄.
  App.Engine.dialogEnter();
  return true;
}

/*
 * 🗣️ 회화 모드에서 M 키로 현재 줄 ★ 토글.
 * 'S'(타이핑 연습의 버벅임 키)와 'A'(역할 A 설정)는 헷갈려서 피했고 'M'(Mark)은 충돌이 없다.
 * 별표는 진행 흐름과 무관한 "지금 보는 줄" 표시라 재생 중/정지 모두 동작한다(isRunning 무관).
 * 입력창 포커스 중에는 'm' 문자 입력을 위해 가로채지 않는다.
 */
function handleDialogStarKey(e) {
  if (e.code !== 'KeyM') return false;
  if (App.State.getCurrentMode() !== 'dialog') return false;
  if (_shortcutBlocked(e)) return false;
  e.preventDefault();
  App.Engine.toggleStar();
  return true;
}

/*
 * 🔁 회화 모드에서 F 키로 지금 줄(currentIndex)을 처음부터 다시 재생. isRunning과 무관하게 동작한다.
 * 쉐도잉 자동반복 도중에 눌러도 되며, 그러면 자동루프는 멈추고 수동 조작으로 전환되어 지금 줄만 1회
 * 재생된다(dialog_controls.js의 restartCurrentDialogLine/_takeManualShadowControl 참고).
 */
function handleDialogRestartLineKey(e) {
  if (e.code !== 'KeyF') return false;
  if (App.State.getCurrentMode() !== 'dialog') return false;
  if (_shortcutBlocked(e)) return false;
  e.preventDefault();
  App.Engine.restartCurrentDialogLine();
  return true;
}

/*
 * 🅱 전체화면에서 B 키로 캡슐 바(컨트롤·모드·세부 메뉴) 열기/접기 — 터치의 "카드 길게 누르기"와 같은 동작.
 * PC(마우스·키보드)에는 길게 누르기가 없어 이 키로 바를 연다.
 * e.key가 아니라 e.code(키 위치)로 본다: 한글 입력 상태에서는 e.key가 'ㅠ'로 와서 글자로 보면 안 먹는다.
 * 입력창 안에서는 가로채지 않는다(_shortcutBlocked). Ctrl/Alt/Cmd 조합은 브라우저 단축키라 건드리지 않는다.
 */
function handleFsBarKey(e) {
  if (e.code !== 'KeyB' || e.ctrlKey || e.altKey || e.metaKey) return false;
  if (!document.body.classList.contains('study-fullscreen')) return false;
  if (_shortcutBlocked(e)) return false;
  if (!App.UI.toggleFsControls) return false;
  e.preventDefault();
  App.UI.toggleFsControls();
  return true;
}

// D = 파생어, E = 예문(js/render_stats.js openCardExtra). 그 칸이 있는 카드가 화면에 없으면 false로 양보한다.
function handleCardExtraKey(e) {
  if ((e.code !== 'KeyD' && e.code !== 'KeyE') || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return false;
  if (_shortcutBlocked(e)) return false;
  if (!App.UI.openCardExtra || !App.UI.openCardExtra(e.code === 'KeyD' ? 'derivative' : 'example')) return false;
  e.preventDefault();
  return true;
}

// N = 카드의 사전 링크(📖 .card-ext-link-dict) 열기. D는 파생어가 쓰고 있어 Naver의 N으로 했다.
// 링크를 직접 열지 않고 .click()으로 위임해 마우스 클릭과 같은 주소·새 탭 동작을 쓴다.
// e.code로 봐서 한글 입력 상태(ㅜ)에서도 먹는다.
function handleDictLinkKey(e) {
  if (e.code !== 'KeyN' || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return false;
  if (_shortcutBlocked(e)) return false;
  const link = document.querySelector('#cardWord a.card-ext-link-dict');
  if (!link) return false;
  e.preventDefault();
  link.click();
  return true;
}

// Q = 병음 🚩 표시(plugins/pinyin). e.code로 봐서 한글 입력 상태(ㅂ)에서도 먹는다.
function handlePinyinFlagKey(e) {
  if (e.code !== 'KeyQ' || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return false;
  if (_shortcutBlocked(e, { skipIme: true })) return false;
  const P = window.App.Pinyin;
  if (!P || !P.toggleFlag || !P.toggleFlag()) return false;
  e.preventDefault();
  return true;
}

// 멈춰 있는 단어장 카드(깜박이·SRS·독해 준비 화면)에서 ←/→로 이전/다음 단어. 재생 중이면 가로채지 않는다
// (재생 중 위치 이동은 ◀▶ 버튼 몫). 회화는 dialog-arrow가 먼저 가져가고, 퀴즈는 prevWord/nextWord가 막는다.
// SELECT·range 슬라이더는 방향키가 값을 바꾸므로 양보한다.
function handleListArrowKey(e) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return false;
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  if (App.State.getIsRunning() || App.State.getCurrentMode() === 'dialog') return false;
  if (_shortcutBlocked(e)) return false;
  const a = document.activeElement;
  if (a && (a.tagName === 'SELECT' || a.getAttribute('role') === 'slider')) return false;
  if (!App.Pool.getVisiblePool().length) return false;
  e.preventDefault();
  if (e.key === 'ArrowLeft') App.Engine.prevWord(); else App.Engine.nextWord();   // 예외는 라우터가 잡는다
  return true;
}

/*
 * ◀▶ 회화 모드에서 좌우 방향키로 이전/다음 줄로 "조용히" 이동한다(★ 필터 반영, 소리·자동진행 없음).
 * typing-practice(1순위)가 kor-eng-type 재생 중의 ←/→를 먼저 가져가므로 여기선 그 모드가 아니다.
 * ⚠️ 모바일 ◀/▶ 버튼이 쓰는 App.Engine.prevWord()/nextWord()와는 일부러 다르다 — 그쪽은 재생 중이면
 * nextDialogLine()→runDialog()로 이어져 도착한 줄을 즉시 읽는다(쉐도잉이면 runShadowing()까지 재시작).
 * 방향키는 위치만 옮기려는 것이라 dialog_controls.js의 App.Engine.moveDialogLineSilently()
 * (자동진행 타이머·쉐도잉 루프를 정리하고 재생은 안 함)를 쓴다.
 */
function handleDialogArrowKey(e) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return false;
  if (App.State.getCurrentMode() !== 'dialog') return false;
  if (_shortcutBlocked(e)) return false;
  e.preventDefault();
  App.Engine.moveDialogLineSilently(e.key === 'ArrowLeft' ? -1 : 1);
  return true;
}

/*
 * ⌨️ Space바 = 재생/일시정지 (+ 끝까지 다 돈 뒤라면 처음부터 재생)
 * 깜박이/SRS/독해모드는 풀을 다 돌고 자동 정지할 때 currentIndex를 0으로 돌려두므로(engine_run.js의
 * playbackFinished, reading_playback.js의 runReadingMobile 종료 처리) togglePlayPause()만 부르면 된다.
 * 아래 경우는 가로채지 않고 평소 동작에 양보한다:
 *   1) 입력창/textarea/contentEditable 포커스 중
 *   2) 타이핑 연습 재생 중 — Space는 handleTypingPracticeKey()(1순위)가 "다시듣기"로 쓴다
 *   3) 팝업/모달이 열려 있을 때
 *   4) 버튼/링크 등 포커스 가능한 요소에 포커스 중 — 브라우저 기본 스페이스 클릭과 충돌하지 않게
 */
function handleSpacePlayPauseKey(e) {
  if (e.key !== ' ' && e.code !== 'Space') return false;
  // IME 조합 중 체크는 공통 가드에서 처리. 이 핸들러는 SELECT/BUTTON도
  // 추가로 막아야 하므로(브라우저 기본 스페이스 동작 양보) 입력창 체크는
  // 아래에서 별도로 한다 — allowInInput: true로 공통 가드의 입력창 체크는 건너뛴다.
  if (_shortcutBlocked(e, { allowInInput: true })) return false;

  // 스페이스바를 누르고 있으면 브라우저가 keydown을 반복 발생시켜(키 반복)
  // togglePlayPause()가 매번 호출되며 continueApp()/stopApp()이 겹쳐 실행될
  // 수 있다 — e.repeat인 반복 keydown은 무시하고 최초 한 번만 처리한다.
  if (e.repeat) return false;

  // 공통 가드(allowInInput: true)는 INPUT/TEXTAREA/isContentEditable을
  // 검사하지 않으므로, 이 핸들러 고유 조건인 SELECT/BUTTON까지 포함해
  // 여기서 전체 태그셋을 다시 확인한다(브라우저 기본 스페이스 동작 양보).
  const active = document.activeElement;
  if (active) {
    const tag = active.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || active.isContentEditable) return false;
  }

  // 영작/독해 타이핑 연습 모드가 재생 중이면 Space는 "다시듣기" 전용으로
  // handleTypingPracticeKey()(라우터 1순위)가 처리한다. 그런데 그 핸들러는
  // "재생 중이나 아직 원문 미공개"일 때 Space를 일부러 false로 돌려(스페이스 문자로
  // 입력되게 양보) 이 핸들러까지 내려오므로, 여기서 다시 막지 않으면 타이핑 도중
  // 재생이 멈춰버린다 — 중복이 아니라 필수 예외다.
  const isTypingPracticeRunning = App.State.getSetting('readingMode') === 'kor-eng-type'
    && App.State.getIsRunning();
  if (isTypingPracticeRunning) return false;

  if (typeof App.Reading.togglePlayPause !== 'function') return false;

  // e.repeat는 "누르고 있는" 경우만 막는다 — 빠른 연타는 매번 별개의 keydown이라
  // 안 걸러지므로, 150ms 내 중복 호출도 추가로 무시해 안전 마진을 둔다.
  const now = Date.now();
  if (handleSpacePlayPauseKey._lastToggleAt && now - handleSpacePlayPauseKey._lastToggleAt < 150) return false;
  handleSpacePlayPauseKey._lastToggleAt = now;

  e.preventDefault();
  App.Reading.togglePlayPause();
  return true;
}

Object.assign(window.App.UI, {
  bindKeyRoutes,
  registerKeyRoute,
  handleQuizKey,
  handleTypingPracticeKey,
  handleReadingEnterKey,
  handleDialogEnterKey,
  handleDialogStarKey,
  handleDialogRestartLineKey,
  handleDialogArrowKey,
  handleSpacePlayPauseKey,
  handleFsBarKey,
  handleCardExtraKey,
  handleDictLinkKey,
  handleListArrowKey,
});
})();
