/*
 * 역할 구분:
 * - 성격: 공통 로직(순수 함수 — 저장소/DOM 접근 없음)
 * - 주 책임: "참고자료"(검색·예문 보기 전용 대용량 문장 모음)를 조각으로 나누고, 조각마다 검색 색인(블룸 필터)을
 *   만들고, 검색어로 읽어야 할 조각만 고른다.
 * - DOM 직접 접근: 없음
 * - 플랫폼 의존: 없음. 디스크 읽기/쓰기는 core/js/ref_store_db_common.js가 맡는다.
 */

/* ========== 📚 Ref Store Common (참고자료 조각 + 색인) ========== */
/**
 * 왜 일반 리스트(savedList_)와 따로 두는가: 일반 리스트는 "리스트 하나 = 값 하나"라서 33만 문장이면 열 때마다
 * 수십 MB를 읽고, 진행기록을 저장할 때마다 통째로 다시 쓰고, 통합검색은 입력할 때마다 통째로 훑는다.
 * 참고자료는 학습 기능(진행기록)이 없고 검색·예문 보기만 하므로, 문장을 조각(chunk)으로 나눠 저장하고
 * 조각마다 "이 조각에 들어 있는 2·3글자 조합" 목록(블룸 필터)을 붙여, 검색어의 글자 조합이 없는 조각은
 * 디스크에서 읽지도 않게 한다.
 *
 * 색인이 틀리면 안 되는 이유(필수 조건): 지금 검색(core/js/vocab_search_common.js의 _makeTierMatcher)은 전부
 * "소문자로 바꾼 뒤 검색어가 표제어/부가 텍스트에 부분 문자열로 들어 있는가"다. 검색어가 어떤 문장에 들어
 * 있으면 검색어의 모든 2·3글자 조합이 그 문장에도 들어 있으므로, 어느 하나라도 조각 색인에 없으면 그
 * 조각에는 결과가 없다고 확신하고 건너뛸 수 있다(블룸 필터는 "없다"는 항상 맞고, "있다"는 가끔 틀릴 뿐이라
 * 건너뛰는 쪽으로는 절대 틀리지 않는다 — 틀려도 쓸데없이 조각 하나를 더 읽을 뿐 결과가 빠지지는 않는다).
 */
(function () {
  "use strict";

  const CHUNK_SIZE = 500;        // 조각 하나의 문장 수(실측으로 정함 — 크면 흔한 글자 조합이 조각마다 다 들어 있어 거르는 힘이 약해진다)
  const BITS_PER_GRAM = 10;      // 블룸 필터: 서로 다른 글자 조합 하나당 비트 수(오탐 약 1%)
  const HASH_COUNT = 7;
  // 색인 만드는 방식(글자 조합 길이, 해시, 필터 크기 공식)의 버전. 이 중 하나라도 바꾸면 반드시 올린다 — 백업에 담긴 옛 색인을
  // 새 규칙으로 읽으면 검색 결과가 조용히 빠지므로, 복원할 때 버전이 다르면 색인을 다시 만든다(js/backup_refs.js).
  const INDEX_VERSION = 1;

  // ── 항목 ↔ 조각용 압축 표현 ──
  // 객체를 그대로 저장하면 키 이름이 문장마다 반복돼 용량이 커지므로 배열로 저장한다.
  // 순서를 바꾸면 이미 저장된 조각을 못 읽는다 — 필드를 늘릴 땐 뒤에만 붙이고 FORMAT_VERSION을 올릴 것.
  const FORMAT_VERSION = 1;

  function packItem(it) {
    return [
      it.num,
      String(it.word == null ? '' : it.word),
      String(it.meaning == null ? '' : it.meaning),
      String(it.derivative || ''),
      String(it.example || ''),
      String(it.exampleTranslation || '')
    ];
  }

  function unpackItem(a) {
    return { num: a[0], word: a[1], meaning: a[2], derivative: a[3], example: a[4], exampleTranslation: a[5] };
  }

  function splitIntoChunks(items, size) {
    const n = size || CHUNK_SIZE;
    const out = [];
    for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
    return out;
  }

  // ── 글자 조합 ──
  // 코드포인트 단위로 센다(이모지 같은 2칸짜리 글자가 반으로 쪼개지지 않게). 항목 쪽과 검색어 쪽이 같은 함수를 써야 한다.
  function _codePoints(s) { return Array.from(s); }

  const SURROGATE_RE = /[\ud800-\udfff]/;

  // into를 주면 그 Set에 바로 담는다(조각 하나의 모든 문장을 한 Set에 모을 때 중간 Set을 안 만들어 훨씬 빠르다).
  function gramsOfText(text, n, into) {
    const set = into || new Set();
    if (!SURROGATE_RE.test(text)) {
      // 대부분의 글자(영어·한글·일본어·중국어)는 코드 유닛 하나 = 코드포인트 하나라 문자열을 그대로 잘라도 같다(훨씬 빠르다).
      for (let i = 0; i + n <= text.length; i++) set.add(text.substr(i, n));
      return set;
    }
    const cps = _codePoints(text);
    for (let i = 0; i + n <= cps.length; i++) set.add(cps.slice(i, i + n).join(''));
    return set;
  }

  // 항목 하나에서 색인할 텍스트 두 덩어리 — 지금 검색(core/js/vocab_search_common.js)이 보는 것과 "똑같이" 만든다:
  //  · 표제어(word)
  //  · 부가 텍스트 = 뜻/파생어/예문/예문해석 중 비어 있지 않은 것을 공백 하나로 이은 것(_extraText)
  // 이어 붙이는 방식이 다르면 검색어가 필드 경계를 걸칠 때(예: 뜻 끝 + 예문 앞, "l know") 색인만 모르고 검색은
  // 찾는 거짓 음성이 생긴다(테스트가 이 경우를 검사한다). _extraText를 바꾸면 이 함수도 같이 바꿔야 한다.
  function indexTextsOf(it) {
    const extra = [it.meaning, it.derivative, it.example, it.exampleTranslation].filter(Boolean).join(' ');
    return [String(it.word == null ? '' : it.word).toLowerCase(), extra.toLowerCase()];
  }

  // ── 블룸 필터 ──
  function _hash(str, seed) {
    let h = (0x811c9dc5 ^ seed) >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  function _positions(gram, m) {
    const h1 = _hash(gram, 0);
    const h2 = (_hash(gram, 0x9e3779b9) | 1) >>> 0;   // 홀수여야 모든 위치를 돈다
    const pos = new Array(HASH_COUNT);
    for (let i = 0; i < HASH_COUNT; i++) pos[i] = ((h1 + Math.imul(i, h2)) >>> 0) % m;
    return pos;
  }

  // items(조각 하나의 항목 배열) → { m, bits(Uint8Array) }. 2글자와 3글자 조합을 한 필터에 같이 담는다.
  function buildBloom(items) {
    const grams = new Set();
    for (const it of items) {
      for (const text of indexTextsOf(it)) {
        gramsOfText(text, 2, grams);
        gramsOfText(text, 3, grams);
      }
    }
    const m = Math.max(1024, Math.ceil(grams.size * BITS_PER_GRAM / 8) * 8);
    const bits = new Uint8Array(m / 8);
    grams.forEach((g) => {
      const pos = _positions(g, m);
      for (let i = 0; i < pos.length; i++) bits[pos[i] >> 3] |= (1 << (pos[i] & 7));
    });
    return { m, bits };
  }

  function bloomHas(bloom, gram) {
    const pos = _positions(gram, bloom.m);
    for (let i = 0; i < pos.length; i++) {
      if (!(bloom.bits[pos[i] >> 3] & (1 << (pos[i] & 7)))) return false;
    }
    return true;
  }

  // ── 검색 계획 ──
  // 검색어(이미 trim·소문자) → 조각을 거를 방법.
  //  · 3글자 이상: 3글자 조합 전부가 있어야 통과(더 잘 걸러진다)
  //  · 2글자: 2글자 조합 하나
  //  · 1글자: 걸러낼 수 없다 → 전부 읽어야 한다(scanAll). 한 글자 검색은 "그 글자로 시작"만 보고 결과도 많아 어차피
  //    앞부분만 보여 주는 용도라 허용한다.
  function planQuery(q) {
    const cps = _codePoints(String(q));
    if (cps.length >= 3) return { grams: Array.from(gramsOfText(q, 3)) };
    if (cps.length === 2) return { grams: [cps.join('')] };
    return { scanAll: true };
  }

  // 여러 검색어 중 하나라도 맞으면 되는 경우(표식 묶음 "(N5) (N4)")의 계획: 각 검색어 계획 중 하나라도 통과하면 통과.
  function planAnyOf(queries) {
    return { anyOf: queries.map((q) => planQuery(q)) };
  }

  function chunkMayMatch(bloom, plan) {
    if (!plan || plan.scanAll) return true;
    if (plan.anyOf) return plan.anyOf.some((p) => chunkMayMatch(bloom, p));
    return plan.grams.every((g) => bloomHas(bloom, g));
  }

  window.App = window.App || {};
  window.App.RefStore = Object.assign(window.App.RefStore || {}, {
    CHUNK_SIZE, FORMAT_VERSION, INDEX_VERSION,
    packItem, unpackItem, splitIntoChunks,
    gramsOfText, indexTextsOf, buildBloom, bloomHas,
    planQuery, planAnyOf, chunkMayMatch
  });
})();
