/* =========================================================
 * back_guard.js — 폰의 뒤로(취소) 버튼으로 앱이 실수로 꺼지지 않게 한다 (App.BackGuard)
 * - 뒤로를 누르면, 열린 것부터 닫는다:
 *   ① 종료 확인 창이 떠 있으면 → 그 창만 닫는다(앱에 남는다)
 *   ② 팝업/모달이 열려 있으면 → 맨 위 것만 닫는다(그 팝업의 × 버튼 또는 바깥 터치와 같은 동작)
 *   ③ 사전 말풍선이 떠 있으면 → 말풍선만 닫는다
 *   ④ 학습창 풀스크린이면 → 풀스크린만 끈다
 *   ⑤ 아무것도 없으면 → "앱을 종료할까요?" 창. [취소]는 남고, [종료]를 눌러야 나간다.
 * - 원리: 사용자가 화면을 만질 때 같은 주소의 "가짜 기록"(history.pushState)을 미리 몇 칸 쌓아 둔다.
 *   뒤로를 누르면 브라우저가 앱을 닫는 대신 그 한 칸을 소비하며 popstate를 알려 주고, 여기서 위 순서대로 처리한다.
 *   Chrome은 사용자 조작 없이 쌓은 기록을 뒤로가기 때 건너뛰어 버리므로(실수로 갇히는 것 방지 규칙),
 *   기록은 반드시 터치/클릭/키 입력 처리 중에만 쌓는다. 그래서 페이지를 열고 아무것도 안 만진 채
 *   바로 뒤로를 누르면 확인 없이 나갈 수 있다(브라우저 규칙상 어쩔 수 없음).
 * - [종료]: 쌓아 둔 기록을 걷어 내고 창 닫기를 시도한다. 브라우저가 스크립트로 닫는 걸 막으면(홈 화면 바로가기로 연 탭 등)
 *   앱 주소가 멈춘 채 탭에 남아 "열 수 없음"처럼 보이므로, 같은 탭을 빈 페이지(about:blank)로 바꿔 흔적을 정리한다.
 *   방문 기록에는 오르지 않고, 학습 기록은 종료 전에 이미 저장돼 있다.
 * - 파일 관리자 같은 다른 앱의 내장 뷰어로 열면 그 앱이 뒤로 버튼을 먼저 가로채서 이 기능이 안 먹을 수 있다.
 * - 이 동작은 tests/smoke-scenarios.js의 "뒤로 버튼" 시나리오가 실제 Chrome에서 확인한다.
 * ========================================================= */
(function () {
  'use strict';

  const App = window.App = window.App || {};

  const GUARD_DEPTH = 3;   // 미리 쌓아 둘 칸 수 — 팝업 닫기·확인 창 등으로 연달아 몇 번 눌러도 버티게
  let _depth = 0;          // 지금 기준 위로 쌓여 있는 가짜 기록 칸 수(기록의 state.wsGuard 값과 같다)
  let _leaving = false;    // [종료]를 누른 뒤 — 더는 막지 않는다(다음 조작 때 다시 켜진다)
  let _ignorePop = 0;      // 우리가 history.go()로 일으킨 popstate는 무시

  // 창이 안 닫힐 때 탭을 비우는 이동. 테스트가 실제로 이동하지 않고 호출만 보게 바꿔치기할 수 있도록 App.BackGuard.leaveTo로 부른다.
  function _leaveTo(url) { location.replace(url); }


  // 터치/클릭/키 입력 처리 중에만 부른다(위 Chrome 규칙). 모자란 칸만 채운다.
  function _arm() {
    if (_leaving) _leaving = false;
    while (_depth < GUARD_DEPTH) {
      _depth++;
      try { history.pushState({ wsGuard: _depth }, ''); } catch (e) { _depth--; console.warn('[back_guard.js]', e); return; }
    }
  }

  // ── 종료 확인 창 ──────────────────────────────────────────
  let _exitOverlay = null;

  function _closeExitConfirm() {
    if (_exitOverlay) { _exitOverlay.remove(); _exitOverlay = null; }
  }

  function _showExitConfirm() {
    if (_exitOverlay) return;
    const overlay = document.createElement('div');
    overlay.className = 'popup-overlay show';
    overlay.id = 'exitConfirmPopup';
    const panel = document.createElement('div');
    panel.className = 'popup';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'exitConfirmTitle');

    const title = document.createElement('div');
    title.className = 'popup-title';
    title.id = 'exitConfirmTitle';
    title.textContent = App.I18N.pick('앱을 종료할까요?', 'Close the app?');
    const hint = document.createElement('div');
    hint.className = 'setting-hint';
    hint.style.margin = '8px 0 16px';
    hint.textContent = App.I18N.pick('학습 기록은 자동으로 저장돼요.', 'Your progress is saved automatically.');

    const row = document.createElement('div');
    row.className = 'exit-confirm-row';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'option-btn active';
    cancel.id = 'exitConfirmCancel';
    cancel.textContent = App.I18N.pick('취소', 'Cancel');
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'option-btn';
    ok.id = 'exitConfirmOk';
    ok.textContent = App.I18N.pick('종료', 'Close');
    row.append(cancel, ok);

    panel.append(title, hint, row);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    _exitOverlay = overlay;

    // 취소/바깥 터치는 그 자체가 사용자 조작이라, 아래 전역 리스너가 기록 칸도 다시 채운다.
    cancel.addEventListener('click', _closeExitConfirm);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) _closeExitConfirm(); });
    ok.addEventListener('click', (e) => { e.stopPropagation(); _leave(); });
    try { cancel.focus({ preventScroll: true }); } catch { cancel.focus(); }
  }

  function _leave() {
    _closeExitConfirm();
    _leaving = true;
    const n = _depth;
    _depth = 0;
    if (n > 0) { _ignorePop++; history.go(-n); }
    // 스크립트로 창을 닫는 건 브라우저가 허락할 때만 된다(보통 다른 앱에서 연 탭). 안 닫히면 안내만.
    setTimeout(() => {
      try { window.close(); } catch (e) { console.warn('[back_guard.js]', e); }
      setTimeout(() => {
        if (document.visibilityState !== 'visible') return;
        try { window.App.BackGuard.leaveTo('about:blank'); } catch (e) { console.warn('[back_guard.js]', e); }
      }, 300);
    }, 150);
  }

  // ── 열린 것 닫기 ──────────────────────────────────────────
  // 맨 위(문서에서 가장 나중에 있는) 보이는 팝업/모달 하나를 그 팝업 자신의 닫기 방법으로 닫는다.
  // 닫기 버튼(×)이 있으면 그걸 누르고(각 팝업의 정리 코드가 그대로 돈다), 없으면 바깥 터치처럼 처리한다.
  // 진행 중 창(백업/복원 진행률 등)처럼 닫을 수 없는 창이면 아무것도 하지 않는다 — true를 돌려 종료 확인을 막는다.
  function _closeTopPopup() {
    const open = Array.from(document.querySelectorAll('.popup-overlay.show, .modal.show'))
      .filter((el) => el !== _exitOverlay && getComputedStyle(el).display !== 'none');
    if (!open.length) return false;
    const top = open[open.length - 1];
    const closeBtn = top.querySelector('.popup-close');
    if (closeBtn) closeBtn.click();
    else top.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return true;
  }

  function _onBack() {
    if (_exitOverlay) { _closeExitConfirm(); return; }
    if (_closeTopPopup()) return;
    if (App.DictBubble && App.DictBubble.close()) return;
    if (document.body.classList.contains('study-fullscreen') && App.UI && App.UI.toggleStudyFullscreen) {
      App.UI.toggleStudyFullscreen();
      return;
    }
    _showExitConfirm();
  }

  window.addEventListener('popstate', (e) => {
    if (_ignorePop > 0) { _ignorePop--; return; }
    const st = e.state && e.state.wsGuard;
    const before = _depth;
    _depth = (typeof st === 'number') ? st : 0;
    if (_leaving) return;
    if (_depth < before) _onBack();   // 뒤로(앞으로 가기는 무시)
  });

  // 사용자 조작 = 기록 칸을 채울 수 있는 때. capture로 받아서 다른 처리가 이벤트를 멈춰도 놓치지 않는다.
  ['click', 'keydown', 'touchend'].forEach((type) => {
    document.addEventListener(type, () => { _arm(); }, { capture: true, passive: true });
  });

  // 테스트·진단용: 지금 상태(쌓인 칸 수, 종료 중인지, 확인 창이 떠 있는지)
  window.App.BackGuard = {
    state() { return { depth: _depth, leaving: _leaving, confirmOpen: !!_exitOverlay }; },
    leaveTo: _leaveTo
  };
})();
