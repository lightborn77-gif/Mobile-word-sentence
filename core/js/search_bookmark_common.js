/* =========================================================
 * 검색 결과 북마크 (App.SearchBookmarks)
 * - 통합검색 결과에서 마음에 드는 문장만 골라 담아 두었다가, 한 번에 "새 리스트"로 만들기 위한
 *   임시 보관함이다(js/vocab_search_ui.js가 화면을, js/data_storage.js의 saveListFromItems()(App.Data.saveListFromItems)가
 *   리스트 저장을 맡는다).
 * - ⚠️ 카드의 ★(item.star)와는 별개다. ★는 각 리스트의 학습 기록(mem_리스트이름)에 저장되는데,
 *   다른 리스트의 문장에 표시를 하려면 그 리스트의 기록을 고쳐야 해서 기록 유실 위험이 있다.
 *   그래서 여기서는 문장 "내용"을 복사해 담아 둘 뿐, 어떤 리스트의 학습 기록도 건드리지 않는다.
 * - 같은 문장(원문+뜻이 같음)은 어느 리스트에서 왔든 한 번만 담긴다.
 * - 저장은 App.Storage(IndexedDB)의 'searchBookmarks' 키 하나라서 앱을 껐다 켜도 유지된다.
 * - core 계층이라 DOM에 의존하지 않는다(테스트: tests/run-core-tests.js).
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};

  const STORAGE_KEY = window.App.StorageKeys.SEARCH_BOOKMARKS;
  let _fallbackList = [];   // App.Storage가 없는 환경(테스트 등)에서만 쓰는 메모리 보관

  function _storage() {
    const S = window.App && window.App.Storage;
    return (S && typeof S.getJSON === 'function' && typeof S.setJSON === 'function') ? S : null;
  }

  function _read() {
    const S = _storage();
    if (!S) return _fallbackList.slice();
    const v = S.getJSON(STORAGE_KEY, []);
    return Array.isArray(v) ? v : [];
  }

  function _write(list) {
    const S = _storage();
    if (S) S.setJSON(STORAGE_KEY, list);
    else _fallbackList = list.slice();
  }

  const _s = (v) => String(v == null ? '' : v);

  // 같은 문장 판정 키 — 어느 리스트에서 왔는지는 보지 않는다(여러 리스트에 같은 문장이
  // 있어도 새 리스트에 두 번 들어가지 않게). 품사 도장은 떼고 본다: 도장 찍은 리스트로 바꿔 불러와도
  // 전에 담아 둔 북마크가 같은 항목으로 남게.
  function keyOf(entry) {
    const PS = window.App.PosStamp;
    const meaning = _s(entry && entry.meaning);
    return _s(entry && entry.word).trim() + '\u0001' + (PS ? PS.strip(meaning) : meaning).trim();
  }

  // 검색 결과 항목 → 보관용 항목. vocab(word/meaning)과 dialog(text/translation)를 모두 받는다.
  function fromVocabItem(item, source) {
    return {
      word: _s(item && item.word), meaning: _s(item && item.meaning),
      derivative: _s(item && item.derivative), example: _s(item && item.example),
      exampleTranslation: _s(item && item.exampleTranslation),
      source: _s(source)
    };
  }
  function fromDialogItem(item, source) {
    // 회화는 A/B 순서가 있는 대화라 흩어진 줄을 모으면 흐름이 끊긴다 — 문장 목록(원문/해석)으로만 담는다.
    return {
      word: _s(item && item.text), meaning: _s(item && item.translation),
      derivative: '', example: '', exampleTranslation: '',
      source: _s(source)
    };
  }

  function has(entry) {
    const k = keyOf(entry);
    return _read().some((e) => keyOf(e) === k);
  }

  // 없으면 담고(true), 이미 있으면 뺀다(false). 원문이 비어 있는 항목은 담지 않는다.
  function toggle(entry) {
    if (!entry || !_s(entry.word).trim()) return false;
    const k = keyOf(entry);
    const list = _read();
    const idx = list.findIndex((e) => keyOf(e) === k);
    if (idx >= 0) {
      list.splice(idx, 1);
      _write(list);
      return false;
    }
    list.push(_stored(entry));
    _write(list);
    return true;
  }

  function _stored(entry) {
    return {
      word: _s(entry.word), meaning: _s(entry.meaning),
      derivative: _s(entry.derivative), example: _s(entry.example),
      exampleTranslation: _s(entry.exampleTranslation), source: _s(entry.source)
    };
  }

  // 검색 결과 여러 개를 한 번에 담는다("결과 전체 담기"). 이미 담긴 문장·원문이 빈 항목은 건너뛴다. 저장은 한 번만 한다.
  function addMany(entries) {
    const list = _read();
    const seen = new Set(list.map(keyOf));
    let added = 0;
    (Array.isArray(entries) ? entries : []).forEach((entry) => {
      if (!entry || !_s(entry.word).trim()) return;
      const k = keyOf(entry);
      if (seen.has(k)) return;
      seen.add(k);
      list.push(_stored(entry));
      added++;
    });
    if (added) _write(list);
    return added;
  }

  // 여러 개를 한 번에 뺀다("결과 전체 빼기", 북마크 보기에서 하나씩 빼기). 뺀 개수를 돌려준다.
  function removeMany(entries) {
    const drop = new Set((Array.isArray(entries) ? entries : []).filter(Boolean).map(keyOf));
    const list = _read();
    const kept = list.filter((e) => !drop.has(keyOf(e)));
    if (kept.length !== list.length) _write(kept);
    return list.length - kept.length;
  }

  function count() { return _read().length; }
  function list() { return _read(); }
  function clear() { _write([]); }

  // 새 리스트로 저장할 문장 배열(번호는 1부터 새로 매긴다 — 원래 리스트의 번호와 무관).
  function toListItems() {
    return _read().map((e, i) => ({
      num: i + 1, word: e.word, meaning: e.meaning,
      derivative: e.derivative || '', example: e.example || '', exampleTranslation: e.exampleTranslation || ''
    }));
  }

  window.App.SearchBookmarks = {
    keyOf, fromVocabItem, fromDialogItem, has, toggle, addMany, removeMany, count, list, clear, toListItems
  };
})();
