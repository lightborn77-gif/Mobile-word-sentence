/*
 * 역할 구분:
 * - 성격: 공통 로직(순수 함수)
 * - 주 책임: 내 리스트/참고자료 목록 정렬·언어 칩 집계/필터, 여러 리스트를 하나로 합칠 때 쓸 이름 제안
 * - DOM 직접 접근: 없음
 */

/* ========== 🗂️ List Tools Common (목록 정렬·이름 제안) ========== */
(function () {
  "use strict";

  // 이름 비교는 "숫자를 크기로" 본다: 사전_2 < 사전_10 (그냥 글자 순이면 사전_10이 사전_2보다 앞에 온다).
  // sensitivity 'base'라 대소문자·악센트 차이로 순서가 뒤섞이지 않는다.
  const _collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  function compareNames(a, b) { return _collator.compare(String(a == null ? '' : a), String(b == null ? '' : b)); }

  const SORT_MODES = ['recent', 'oldest', 'name', 'nameDesc', 'countDesc', 'countAsc'];

  // 항목은 { name, savedAt, count } 모양이면 된다(내 리스트는 fileName, 참고자료는 name — nameOf로 맞춘다).
  // 같은 값끼리는 이름 순으로 정해서(안정 정렬) 새로 그릴 때마다 순서가 달라지지 않는다. 원본 배열은 건드리지 않는다.
  function sortLists(lists, mode, nameOf) {
    const getName = nameOf || ((x) => x.fileName);
    const byName = (a, b) => compareNames(getName(a), getName(b));
    const date = (x) => String(x.savedAt || '');
    const count = (x) => Number(x.count) || 0;
    const m = SORT_MODES.includes(mode) ? mode : 'recent';
    const cmp = {
      recent: (a, b) => date(b).localeCompare(date(a)) || byName(a, b),
      oldest: (a, b) => date(a).localeCompare(date(b)) || byName(a, b),
      name: byName,
      nameDesc: (a, b) => byName(b, a),
      countDesc: (a, b) => count(b) - count(a) || byName(a, b),
      countAsc: (a, b) => count(a) - count(b) || byName(a, b)
    }[m];
    return (lists || []).slice().sort(cmp);
  }

  // 여러 이름("일한사전_01" … "일한사전_69")의 공통 앞부분에서 끝의 번호·구분 문자를 떼어 제안 이름("일한사전")을 만든다.
  // 공통 앞부분이 없으면 첫 이름을 쓴다.
  function commonPrefix(names) {
    const list = (names || []).map(String).filter(Boolean);
    if (list.length === 0) return '';
    if (list.length === 1) return list[0];
    let prefix = list[0];
    for (const n of list) { while (prefix && !n.startsWith(prefix)) prefix = prefix.slice(0, -1); }
    const trimmed = prefix.replace(/[\s_\-.]*\d*$/, '').trim();
    return trimmed || list[0];
  }

  // ── 언어 칩(내 리스트 필터) ──
  // 항목의 lang은 저장할 때/백필할 때 채운 값(코드 또는 'other'). lang이 아직 없는 항목은 "감지 대기"라
  // 전체에만 보이고 어느 칩 개수에도 안 센다(백필이 끝나면 채워져 칩이 갱신된다).
  const LANG_ALL = 'all';
  const LANG_OTHER = 'other';

  // → { total, other, langs:[{ lang, count }] } (langs는 개수 많은 순, 같으면 코드 순)
  function countByLang(lists) {
    const counts = new Map();
    let total = 0;
    (lists || []).forEach((x) => {
      total++;
      const l = x && x.lang;
      if (l) counts.set(l, (counts.get(l) || 0) + 1);
    });
    const other = counts.get(LANG_OTHER) || 0;
    counts.delete(LANG_OTHER);
    const langs = Array.from(counts, ([lang, count]) => ({ lang, count }))
      .sort((a, b) => b.count - a.count || (a.lang < b.lang ? -1 : 1));
    return { total, other, langs };
  }

  // 칩 선택값으로 거른다. 'all'이거나 모르는 값이면 그대로 전부 돌려준다. 원본 배열은 건드리지 않는다.
  function filterByLang(lists, lang) {
    const arr = (lists || []).slice();
    if (!lang || lang === LANG_ALL) return arr;
    return arr.filter((x) => x && x.lang === lang);
  }

  // 저장된 선택값이 지금 목록에 없는 언어면(그 언어 리스트를 다 지운 경우 등) 'all'로 돌린다.
  function effectiveLang(selected, counts) {
    if (!selected || selected === LANG_ALL) return LANG_ALL;
    if (selected === LANG_OTHER) return counts.other > 0 ? LANG_OTHER : LANG_ALL;
    return counts.langs.some((e) => e.lang === selected) ? selected : LANG_ALL;
  }

  window.App = window.App || {};
  window.App.ListTools = { compareNames, sortLists, commonPrefix, SORT_MODES, LANG_ALL, LANG_OTHER, countByLang, filterByLang, effectiveLang };
})();
