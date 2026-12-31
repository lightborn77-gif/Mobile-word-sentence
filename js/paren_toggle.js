/* =========================================================
 * paren_toggle.js — 헤더의 괄호 버튼 2개: 🔇()/🔊()(TTS가 괄호 안을 읽을지), 🚫()/🔍()(카드에서 괄호를 숨길지)
 * - 상태 자체와 텍스트 가공은 core/js/text_clean_common.js(App.Text.get/setSkipParen, get/setHideParen)에 있고,
 *   여기는 버튼 표시·저장(App.Storage)·복원만 한다.
 * - 밖으로 내보내는 이름: App.Paren.*
 *   쓰는 곳: js/ui_bindings.js(버튼 클릭·언어 전환 후 표시), js/settings_restore_mobile.js(저장값 복원).
 * - 버튼 툴팁(title)의 언어별 문구는 js/mobile_i18n_apply.js의 updateUILanguage()가 버튼의 on 클래스를 보고
 *   쓴다. 그래서 여기서는 아이콘·on 클래스만 바꾸고 updateUILanguage()를 불러 툴팁을 맞춘다.
 * ========================================================= */
(function () {
'use strict';

function _refreshTitles() {
    try {
        if (typeof window.App?.I18N?.updateUILanguage === 'function') window.App.I18N.updateUILanguage();
    } catch (e) { console.warn('[paren_toggle.js]', e); }
}

function _save(key, on) {
    try {
        const Storage = window.App && window.App.Storage;
        if (Storage && typeof Storage.set === 'function') Storage.set(key, on ? 'enabled' : 'disabled');
    } catch (e) { console.warn('[paren_toggle.js]', e); }
}

// 저장값('enabled'/'disabled')이 있으면 true/false, 없거나 못 읽으면 null.
// Storage(IndexedDB)는 비동기 초기화라 로드 시점엔 값이 없을 수 있어, js/settings_restore_mobile.js의
// _reapplySettings가 준비된 뒤 restore*()를 다시 부른다(theme.js의 다크모드 복원과 같은 패턴).
function _load(key) {
    try {
        const Storage = window.App && window.App.Storage;
        if (Storage && typeof Storage.get === 'function') {
            const saved = Storage.get(key);
            if (saved === 'enabled' || saved === 'disabled') return saved === 'enabled';
        }
    } catch (e) { console.warn('[paren_toggle.js]', e); }
    return null;
}

// ── TTS 괄호 건너뛰기: on(스킵) = 강조 배경 + 🔇() / off(다 읽음) = 기본 배경 + 🔊()
function updateTTSSkipParenBtn() {
    const btn = document.getElementById('ttsSkipParenBtn');
    if (!btn) return;
    const on = App.Text.getSkipParen();
    btn.classList.toggle('on', on);
    btn.textContent = on ? '🔇()' : '🔊()';
    _refreshTitles();
}

function setTTSSkipParen(value) {
    const on = App.Text.setSkipParen(value);
    _save(App.StorageKeys.TTS_SKIP_PAREN, on);
    updateTTSSkipParenBtn();
    return on;
}

function toggleTTSSkipParen() {
    return setTTSSkipParen(!App.Text.getSkipParen());
}

function restoreTTSSkipParen() {
    const saved = _load(App.StorageKeys.TTS_SKIP_PAREN);
    if (saved !== null) App.Text.setSkipParen(saved);
    updateTTSSkipParenBtn();
    return App.Text.getSkipParen();
}

// ── 카드 괄호 숨김: on(숨김) = 강조 배경 + 🚫() / off(다 보임) = 기본 배경 + 🔍()
// 원본 데이터는 안 건드린다 — 카드에 보여줄 때만 App.Text.displayText()가 괄호를 걷어 낸다.
function updateHideParenBtn() {
    const btn = document.getElementById('hideParenBtn');
    if (!btn) return;
    const on = App.Text.getHideParen();
    btn.classList.toggle('on', on);
    btn.textContent = on ? '🚫()' : '🔍()';
    _refreshTitles();
}

function getHideParenDisplay() {
    return App.Text.getHideParen();
}

function setHideParenDisplay(value) {
    const on = App.Text.setHideParen(value);
    _save(App.StorageKeys.HIDE_PAREN_DISPLAY, on);
    updateHideParenBtn();
    try { window.App?.UI?.updateDisplay?.(); } catch (e) { console.warn('[paren_toggle.js]', e); }
    return on;
}

function toggleHideParenDisplay() {
    return setHideParenDisplay(!App.Text.getHideParen());
}

function restoreHideParenDisplay() {
    const saved = _load(App.StorageKeys.HIDE_PAREN_DISPLAY);
    if (saved !== null) App.Text.setHideParen(saved);
    updateHideParenBtn();
    return App.Text.getHideParen();
}

window.App = window.App || {};
window.App.Paren = window.App.Paren || {};
window.App.Paren.setTTSSkipParen = setTTSSkipParen;
window.App.Paren.toggleTTSSkipParen = toggleTTSSkipParen;
window.App.Paren.restoreTTSSkipParen = restoreTTSSkipParen;
window.App.Paren.updateTTSSkipParenBtn = updateTTSSkipParenBtn;
window.App.Paren.getHideParenDisplay = getHideParenDisplay;
window.App.Paren.setHideParenDisplay = setHideParenDisplay;
window.App.Paren.toggleHideParenDisplay = toggleHideParenDisplay;
window.App.Paren.restoreHideParenDisplay = restoreHideParenDisplay;
window.App.Paren.updateHideParenBtn = updateHideParenBtn;
})();
