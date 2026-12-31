/* =========================================================
 * Shadowing 반복 플로팅 버튼(FAB) 제어
 * 쉐도잉 반복 설정(App.State shadowLoop, 체크박스 #shadowLoop)과 우하단 플로팅 버튼(#shadowLoopFloatingBtn)의
 * 상태/노출을 동기화한다. 세 함수를 App.UI로 노출한다(App.UI.syncShadowLoopFloatingBtn 등).
 *
 * 호출부(버튼 노출 타이밍이 이상하면 먼저 볼 곳):
 *   - js/engine_run.js: startApp/continueApp(표시 갱신), stopApp(숨김)
 *   - js/engine_nav.js: selectMode(모드 전환 시 갱신)
 *   - 이 파일 하단: shadowingMode/shadowLoop 설정 변경 이벤트, 초기 sync
 * ========================================================= */

(function () {
'use strict';

function syncShadowLoopFloatingBtn() {
            const btn = document.getElementById('shadowLoopFloatingBtn');
            if (!btn) return;
            const on = !!App.State.getSetting('shadowLoop');
            btn.classList.toggle('on', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        }

function refreshShadowLoopFloatingVisibility() {
            const btn = document.getElementById('shadowLoopFloatingBtn');
            if (!btn) return;
            const enabled = (App.State.getCurrentMode() === 'dialog') && !!App.State.getSetting('shadowingMode') && !!App.State.getIsRunning();
            btn.style.display = enabled ? 'flex' : 'none';
        }

function toggleShadowLoopFloating() {
            App.Settings.toggle('shadowLoop');
        }

window.App = window.App || {};
window.App.UI = window.App.UI || {};
window.App.UI.syncShadowLoopFloatingBtn = syncShadowLoopFloatingBtn;
window.App.UI.refreshShadowLoopFloatingVisibility = refreshShadowLoopFloatingVisibility;
window.App.UI.toggleShadowLoopFloating = toggleShadowLoopFloating;
})();

(function () {
  function onReady(fn){
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }
  onReady(() => {
    // 상태 이벤트에 붙여야 설정 팝업·FAB·저장값 복원(settings:updated) 어느 쪽으로 바뀌어도 버튼이 따라온다.
    const sync = (fnName) => {
      try { if (typeof window.App.UI[fnName] === 'function') window.App.UI[fnName](); }
      catch (e) { console.warn('[shadow_loop_fab.js]', e); }
    };
    App.State.on('setting:changed', (d) => {
      if (d && d.key === 'shadowingMode') sync('refreshShadowLoopFloatingVisibility');
      if (d && d.key === 'shadowLoop') sync('syncShadowLoopFloatingBtn');
    });
    App.State.on('settings:updated', () => { sync('syncShadowLoopFloatingBtn'); sync('refreshShadowLoopFloatingVisibility'); });

    try { if (typeof window.App.UI.syncShadowLoopFloatingBtn === 'function') window.App.UI.syncShadowLoopFloatingBtn(); }
    catch (e) { console.warn('[shadow_loop_fab.js]', e); }
    try { if (typeof window.App.UI.refreshShadowLoopFloatingVisibility === 'function') window.App.UI.refreshShadowLoopFloatingVisibility(); }
    catch (e) { console.warn('[shadow_loop_fab.js]', e); }
  });
})();
