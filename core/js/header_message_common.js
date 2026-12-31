/* =========================================================
 * 헤더 한 줄 메시지 (App.HeaderMessage)
 * - 헤더 제목을 눌러 한 줄 메시지(오늘의 목표/다짐 등)를 적어 두고, 제목 대신 그 메시지를 보이게 할 수 있다.
 * - 메시지는 하나만 보관한다: 새로 저장하면 이전 것은 지워지고, 새 메시지를 저장하기 전까지는 그대로 남는다.
 *   빈 글로 저장하면 메시지가 삭제되어 제목이 보인다.
 * - 저장은 App.Storage(IndexedDB)의 'headerMessage' 키 하나({ text, show })라서 앱을 껐다 켜도 남고, 전체
 *   백업/복원에도 자동으로 포함된다.
 * - core 계층이라 DOM에 의존하지 않는다(화면 연결은 js/ui_bindings.js의 bindHeaderMessage, 테스트는
 *   tests/run-core-tests.js).
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};

  const STORAGE_KEY = window.App.StorageKeys.HEADER_MESSAGE;
  const MAX_LEN = 40;   // 글자 수(코드포인트) 상한. 헤더는 한 줄이고 좁은 폰에서는 더 줄어든다.
  let _fallback = null; // App.Storage가 없는 환경(테스트 등)에서만 쓰는 메모리 보관

  function _storage() {
    const S = window.App && window.App.Storage;
    return (S && typeof S.getJSON === 'function' && typeof S.setJSON === 'function' && typeof S.del === 'function') ? S : null;
  }

  // 줄바꿈/연속 공백을 한 칸으로 합치고 앞뒤를 자른 뒤 MAX_LEN 글자까지만 남긴다(이모지 등 2칸 글자도 한 글자).
  function normalize(text) {
    const s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    return Array.from(s).slice(0, MAX_LEN).join('');
  }

  // 저장된 메시지. 없으면 { text: '', show: false }. 글이 없으면 show는 항상 false다.
  function get() {
    const S = _storage();
    const raw = S ? S.getJSON(STORAGE_KEY, null) : _fallback;
    const text = normalize(raw && raw.text);
    return { text, show: !!(text && raw && raw.show) };
  }

  // 새 메시지를 저장한다(이전 것은 덮어써서 사라짐). 정리한 뒤 글이 비면 삭제한다. 저장된 값을 돌려준다.
  function save(text, show) {
    const clean = normalize(text);
    if (!clean) { clear(); return { text: '', show: false }; }
    const value = { text: clean, show: !!show };
    const S = _storage();
    if (S) S.setJSON(STORAGE_KEY, value); else _fallback = value;
    return { text: value.text, show: value.show };
  }

  // 메시지만 켜고 끈다(글은 그대로). 글이 없으면 아무것도 안 한다.
  function setShow(show) {
    const cur = get();
    if (!cur.text) return cur;
    return save(cur.text, show);
  }

  function clear() {
    const S = _storage();
    if (S) S.del(STORAGE_KEY); else _fallback = null;
  }

  window.App.HeaderMessage = { MAX_LEN, normalize, get, save, setShow, clear };
})();
