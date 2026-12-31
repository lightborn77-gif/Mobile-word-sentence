/* =========================================================
 * UI Render helpers (DOM update only)
 * - 순수 DOM 갱신 함수만 모아둠(상태 변경/이벤트 바인딩은
 *   ui_handlers.js / ui_bindings.js 참고).
 * ========================================================= */
(function () {
'use strict';
window.App = window.App || {};
window.App.UI = window.App.UI || {};

/**
 * isMobileDevice() — 터치 지원 + 좁은 화면을 함께 봐서 폰/PC를 구분한다(터치만 보면 터치스크린 노트북이,
 * 폭만 보면 좁힌 PC 브라우저가 오탐된다). fontSizeSlider의 max 조정에 쓴다(uiApplyFontSizeSliderRange).
 * 리사이즈에 반응하지 않는 정적 판별이지만 그 시나리오는 지원 대상이 아니라 로드 시 1회로 충분하다.
 */
function isMobileDevice(){
  const hasTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
  const narrowScreen = window.matchMedia && window.matchMedia('(max-width: 768px)').matches;
  return hasTouch && narrowScreen;
}

/**
 * uiApplyFontSizeSliderRange() — #fontSizeSlider의 max를 기기에 맞게 조정한다. 폰은 HTML의 min/max(24~72)
 * 그대로, PC는 카드 폭이 넓어 72px로는 체감이 약해 120까지 허용한다. 팝업을 열기 전에 속성이 맞도록
 * index.html에서 이 파일 로드 직후(다른 초기화보다 먼저) 즉시 실행된다.
 */
function uiApplyFontSizeSliderRange(){
  const slider = document.getElementById('fontSizeSlider');
  const meaningSlider = document.getElementById('meaningFontSizeSlider');
  if (!isMobileDevice()) {
    if (slider) slider.max = '120';
    // 해석 슬라이더도 원문과 동일한 규칙으로 PC에서 상한을 넓혀준다 (폰: 20~56 그대로 유지).
    if (meaningSlider) meaningSlider.max = '96';
  }
  // 폰이면 HTML의 max="72"(원문) / max="56"(해석)를 그대로 두고 아무것도 하지 않는다.
}
uiApplyFontSizeSliderRange();

/** Show a popup/modal by id (adds .show) */
function uiShowPopup(id){
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('show');
}

/** Hide a popup/modal by id (removes .show) */
function uiHidePopup(id){
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('show');
}

/** Set textContent safely */
function uiSetText(id, text){
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
}

/** Update multiple range labels */
function uiUpdateRangeLabels(start, end){
  const t = `${start}-${end}`;
  uiSetText('rangeText', t);
  uiSetText('rangeText2', t);
  uiSetText('rangeText3', t);
}

/** Update font size UI */
function uiUpdateFontSize(size){
  uiSetText('fontSizeValue', size + 'px');
  uiSetText('sizeText', size + 'px');
  const cw = document.getElementById('cardWord');
  if (cw) cw.style.fontSize = size + 'px';
}

/** Update word(cardWord) font weight — 500(가늘게)/600(보통)/700(굵게) */
function uiUpdateWordFontWeight(weight){
  const cw = document.getElementById('cardWord');
  if (cw) cw.style.fontWeight = weight;
}

/** Update meaning(translation) font size UI — 원문(cardWord)과 독립적으로 조절 */
function uiUpdateMeaningFontSize(size){
  uiSetText('meaningFontSizeValue', size + 'px');
  const cm = document.getElementById('cardMeaning');
  if (cm) cm.style.fontSize = size + 'px';
}

/** Update quiz count label */
function uiUpdateQuizCountLabel(count){
  const txt = App.I18N.t('problems', '문제');
  uiSetText('quizCountText', count + txt);
}

/** 🔀 깜박이 랜덤재생 칩의 켜짐/꺼짐 표시를 실제 설정값과 맞춘다 */
function uiUpdateStudyShuffleChip(on){
  const chip = document.getElementById('studyShuffleChip');
  if (!chip) return;
  chip.classList.toggle('primary', !!on);
  chip.setAttribute('aria-pressed', on ? 'true' : 'false');
}

/**
 * 모달/팝업 접근성: role="dialog" 패널이 .show를 얻으면 포커스를 안으로 옮기고 Tab을 가두고 Escape로 닫는다.
 * render_stats.js의 showStatsModal처럼 classList를 직접 건드리는 곳도 있어, 호출부마다 손대지 않고
 * MutationObserver로 .show 클래스 변화 한 곳만 감시한다.
 */
const _dialogFocusStack = [];

function _dialogPanel(container) {
  return container.querySelector('[role="dialog"]');
}

function _dialogTrapKeydown(e) {
  const panel = e.currentTarget;
  if (e.key === 'Escape') {
    e.stopPropagation();
    const overlay = panel.closest('.popup-overlay, .modal');
    if (overlay) overlay.classList.remove('show');
    return;
  }
  if (e.key !== 'Tab') return;
  const nodes = panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  const list = Array.prototype.filter.call(nodes, (el) => !el.disabled && el.offsetParent !== null);
  if (!list.length) return;
  const first = list[0];
  const last = list[list.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function _onDialogShown(container) {
  const panel = _dialogPanel(container);
  if (!panel) return;
  _dialogFocusStack.push(document.activeElement);
  panel.addEventListener('keydown', _dialogTrapKeydown);
  // display:none → flex 직후엔 아직 레이아웃 전이라 포커스가 안 먹는 브라우저가 있어 한 프레임 미룬다.
  requestAnimationFrame(() => { try { panel.focus(); } catch (e) { App.Diag.swallow('ui_render._onDialogShown.focus', e); } });
}

function _onDialogHidden(container) {
  const panel = _dialogPanel(container);
  if (panel) panel.removeEventListener('keydown', _dialogTrapKeydown);
  const prev = _dialogFocusStack.pop();
  if (prev && typeof prev.focus === 'function') {
    try { prev.focus(); } catch (e) { App.Diag.swallow('ui_render._onDialogHidden.focus', e); }
  }
}

function _initDialogA11y() {
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((m) => {
      if (m.attributeName !== 'class') return;
      const el = m.target;
      if (!(el.classList.contains('popup-overlay') || el.classList.contains('modal'))) return;
      const isShown = el.classList.contains('show');
      const wasShown = !!m.oldValue && m.oldValue.split(' ').includes('show');
      if (isShown && !wasShown) _onDialogShown(el);
      else if (!isShown && wasShown) _onDialogHidden(el);
    });
  });
  document.querySelectorAll('.popup-overlay, .modal').forEach((el) => {
    observer.observe(el, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  });
}
_initDialogA11y();

/**
 * showToast(msg, ms) — 화면 하단에 잠깐 떴다 사라지는 안내(탭 불필요). 로드/저장 "성공" 같은 놓쳐도 되는
 * 알림 전용이다. 반드시 읽고 판단해야 하는 오류·경고·확인 질문은 App.UI.notify/confirmAction을 쓴다. 학습 기록이 위험하다는
 * 저장소 경고는 닫을 때까지 남는 경고줄(js/storage_health_ui.js)로 알린다. 연달아 호출되면 새 메시지로 교체한다.
 */
let _toastTimer = null;
function showToast(msg, ms, onClick) {
  let el = document.getElementById('appToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'appToast';
    el.className = 'app-toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.textContent = String(msg);
  // onClick을 주면 탭할 수 있는 토스트가 된다(탭하면 실행 후 바로 닫힘). 안 주면 터치가
  // 통과하는 단순 안내 — 연달아 호출될 때 이전 토스트의 동작이 남지 않게 매번 덮어쓴다.
  el.classList.toggle('actionable', typeof onClick === 'function');
  el.onclick = typeof onClick === 'function'
    ? () => { el.classList.remove('show'); onClick(); }
    : null;
  el.classList.add('show');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2500);
}

// 텍스트/JSON을 파일로 내려받게 한다(내보내기·저장 버튼 공용). 일부 브라우저는 DOM에 안 붙은 앵커의
// click()을 무시하고, blob 주소를 너무 일찍 해제하면 다운로드가 끊겨 빈 파일이 받아진다 — 그래서
// 앵커를 문서에 붙여 클릭하고, 정리(앵커 제거 + 주소 해제)는 다운로드가 시작될 시간을 둔 뒤 한다.
// 이 순서는 틀리기 쉬워 한 곳에서만 관리한다 — 파일 내려받기는 이 함수로만 한다.
// content: 문자열, 또는 문자열/Blob 조각의 배열(큰 파일을 한 덩어리 문자열로 만들지 않으려고 조각째 넘긴다).
function downloadFile(fileName, content, mimeType) {
  const blob = new Blob(Array.isArray(content) ? content : [content], { type: mimeType || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
}

Object.assign(window.App.UI, {
  showToast,
  downloadFile,
  isMobileDevice,
  uiApplyFontSizeSliderRange,
  uiShowPopup,
  uiHidePopup,
  uiSetText,
  uiUpdateRangeLabels,
  uiUpdateFontSize,
  uiUpdateMeaningFontSize,
  uiUpdateWordFontWeight,
  uiUpdateQuizCountLabel,
  uiUpdateStudyShuffleChip,
});
})();
