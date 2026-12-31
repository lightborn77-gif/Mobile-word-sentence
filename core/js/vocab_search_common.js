/* =========================================================
 * vocab_search_common.js — 단어 검색 / 표식(카테고리) 추출
 * - 철자검색(searchVocabulary)과 표식검색(extractVocabTags/getVocabularyByTag)은 별개 함수다. 검색 팝업
 *   (js/vocab_search_ui.js)은 "(N3)" 같은 표식 텍스트를 직접 입력받아 searchVocabulary()만 쓰므로,
 *   extractVocabTags/getVocabularyByTag는 UI에서 호출되지 않고 tests/run-core-tests.js 회귀 테스트로만 보존돼 있다.
 * - 표식은 word/meaning 안에 사용자가 적은 "(...)" 괄호 텍스트를 그대로 쓴다(예: 일본어 "(N4)" JLPT 등급).
 *   별도 필드나 포맷 변경이 없어 기존 단어장과 호환된다. 대소문자를 통일하지 않는다 — "N4"와 "n4"를 구분해
 *   쓰면 구분된 표식으로 남아야 "괄호+정확한 텍스트"라는 조건이 표식으로서 믿을 만하다.
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};
  window.App.Search = window.App.Search || {};

  const MIN_QUERY_LEN = 1;
  const TAG_RE = /\(([^()]+)\)/g;

  function _getState() {
    return window.App && window.App.State ? window.App.State : null;
  }

  function _getVocabulary() {
    return window.App.Env.vocabulary();
  }

  // meaning뿐 아니라 파생어/예문/예문해석(core/js/data_parser_common.js의 parseVocabulary()가
  // ③④번째 줄로 채우는 필드들 — 없는 항목/옛날 2줄짜리 파일은 그냥 빈 문자열)도
  // "그 단어에 딸린 부가 텍스트"로 한데 묶어 검색·표식 추출 대상에 포함시킨다.
  function _extraText(item) {
    return [item?.meaning, item?.derivative, item?.example, item?.exampleTranslation]
      .filter(Boolean)
      .join(' ');
  }

  // "(...)" 안의 텍스트만 trim해서 뽑는다. extractVocabTags()와 getVocabularyByTag()가
  // 둘 다 이 함수 하나로 파싱해야, 추출된 표식 문자열로 다시 검색했을 때 항상 맞아
  // 떨어진다(공백 등 원문 표기 차이로 추출/조회 결과가 어긋나는 걸 원천적으로 막음).
  function _extractTagsFromText(text) {
    const tags = [];
    let match;
    TAG_RE.lastIndex = 0;
    while ((match = TAG_RE.exec(text))) {
      const tag = match[1].trim();
      if (tag) tags.push(tag);
    }
    return tags;
  }

// 알파벳 한 글자 입력은 "시작 일치"만 본다 — 큰 리스트에서 한 글자 "포함"은 대부분의 단어에 걸려 의미가 없고,
// "이 글자로 시작하는 단어 훑어보기" 용도로만 쓴다(결과는 word 알파벳순; 관련성 단계 정렬은 searchVocabulary의 tier).
// 한자·가나 한 글자는 그 자체가 단어·조사라("得"·"把"·"了") 시작 일치만 보면 문장 속 글자를 거의 못 찾으므로 포함 검색이다.
// 한 글자 토큰을 공백으로 여러 개 입력하면("a b c") 각 글자로 시작하는 단어를 합쳐서(OR) 돌려준다.
  const CJK_CHAR_RE = /[぀-ヿ㐀-䶿一-鿿]/;
  function _startsWithOnlyQuery(q) { return q.length === 1 && !CJK_CHAR_RE.test(q); }
// 토큰이 하나라도 2글자 이상이면 일반 검색이다("on account of" 같은 구문 검색과 충돌하지 않게).
  function _searchByLetterGroup(tokens) {
    const letters = tokens.map((t) => t.toLowerCase());
    const results = [];
    _getVocabulary().forEach((item) => {
      const word = String(item?.word || '').toLowerCase();
      if (letters.some((l) => (CJK_CHAR_RE.test(l) ? word.includes(l) : word.startsWith(l)))) results.push(item);
    });
    results.sort((a, b) => String(a?.word || '').localeCompare(String(b?.word || '')));
    return results;
  }

// 표식 묶음 검색: "(N5) (N4) (N3)"처럼 괄호 표식만 2개 이상을 공백/쉼표/슬래시로 구분해 입력하면 그중
// 하나라도 붙은 단어를 모두(OR) 모은다. 괄호 밖에 다른 글자가 섞이면("look (at)") 일반 검색이다 — 원문
// 구문 검색과 충돌하지 않게. 표식이 하나뿐이면 일반 검색이 그 텍스트를 포함 검색한다.
// 괄호 없는 "N5 N4 N3"도 모든 토큰이 "글자 1~5개 + 숫자 1~3개"(N4, HSK3, B2 등 급수 표기)일 때만 묶음으로
// 본다("on account of"나 "a4 paper"와 안 부딪히게 좁힘). 이때는 괄호 없는 글자 그대로 포함 검색한다.
// 반환은 소문자 표식 배열, 해당 없으면 null.
  const BARE_TAG_RE = /^[a-z]{1,5}\d{1,3}$/i;

  function _parseTagGroup(raw) {
    const s = String(raw || '');
    const parens = s.match(/\([^()]+\)/g);
    if (parens && parens.length >= 2) {
      const leftover = s.replace(/\([^()]+\)/g, '').replace(/[\s,/|+]+/g, '');
      if (!leftover) return parens.map((t) => t.toLowerCase());
    }
    const bare = s.split(/[\s,|+]+/).filter(Boolean);
    if (bare.length >= 2 && bare.every((t) => BARE_TAG_RE.test(t))) {
      return bare.map((t) => t.toLowerCase());
    }
    return null;
  }

  function _searchByTagGroup(tags) {
    const results = _getVocabulary().filter((item) => {
      const text = `${item?.word || ''} ${_extraText(item)}`.toLowerCase();
      return tags.some((t) => text.includes(t));
    });
    results.sort((a, b) => (a?.num || 0) - (b?.num || 0));
    return results;
  }

  // 확장 지점(플러그인용): 특별한 검색어 형식을 따로 처리하고 싶은 모듈이
  // App.Search.registerQueryMatcher(fn)으로 등록한다. fn(검색어) → 그 검색어를 자기가 처리하면
  // "단어 하나를 받아 맞는지 돌려주는 함수", 아니면 null. 어느 등록자든 함수를 돌려주면 그
  // 검색어는 그 함수로만 거른 결과(번호 순)가 되고 일반 검색으로 안 간다 — 플러그인이 없으면
  // 등록자가 없어 그 형식도 그냥 일반 검색어로 취급된다(본체는 어떤 플러그인이 있는지 모른다).
  // 예: plugins/kanji가 "부수:氵" 형식을 등록한다.
  const _queryMatchers = [];

  function registerQueryMatcher(fn) {
    if (typeof fn === 'function') _queryMatchers.push(fn);
  }

  function _customMatcher(raw) {
    for (const fn of _queryMatchers) {
      try {
        const predicate = fn(raw);
        if (typeof predicate === 'function') return predicate;
      } catch (e) { console.warn('[vocab_search_common.js] query matcher', e); }
    }
    return null;
  }

// ── 관련성 단계 ────────────────────────────────────────────────────────
// "taken"으로 찾을 때 "mistaken"/"undertaken"처럼 글자만 우연히 든 것이 단어가 실제로 쓰인 문장과 같은 층에
// 섞이지 않게, 일치를 6단계(tier)로 나누고 3층(level)으로 묶는다. 단어 경계 구분은 영어(알파벳) 검색어일 때만
// 의미가 있어 그때만 쓰고, 한글·일본어 검색어는 시작 일치 → 포함 → 뜻 순으로만 본다.
//   tier 0  표제어가 그 단어로 시작            ("taken into custody"  ← taken)
//   tier 1  표제어 안에 그 단어가 통째로 있음   ("I was taken into custody")
//   tier 2  표제어의 어떤 단어가 그 글자로 시작  ("takenote" 같은 더 긴 단어의 앞부분)
//   tier 3  표제어 단어 속에 글자가 포함됨      ("mistaken", "undertaken")
//   tier 4  뜻/예문 등 부가 텍스트에 그 단어가 통째로 있음
//   tier 5  뜻/예문 등 부가 텍스트 속에 글자가 포함됨
// level 1 = tier 0~1(그 단어 자체), level 2 = tier 2~3(글자만 포함), level 3 = tier 4~5(뜻/예문에서만).
  function _escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function _tierLevel(tier) { return tier <= 1 ? 1 : (tier <= 3 ? 2 : 3); }

  // 검색어 하나에 대한 판정 함수를 만든다: (main, extra) => tier(0~5) 또는 -1.
  // main = 표제어(소문자), extra = 부가 텍스트(소문자). 정규식은 검색어마다 한 번만 만든다 — 항목마다
  // 새로 만들면 수십만 문장을 훑는 검색(참고자료, 큰 리스트)이 1초 넘게 걸린다.
  function _makeTierMatcher(q, startsWithOnly) {
    if (startsWithOnly) return (main) => (main.startsWith(q) ? 0 : -1);
    const latin = /^[a-z0-9][a-z0-9' .,\-!?]*$/.test(q);
    if (latin) {
      const esc = _escapeRegExp(q);
      const whole = new RegExp('(^|[^a-z0-9])' + esc + "(?![a-z0-9])");
      const starts = new RegExp('^' + esc + "(?![a-z0-9])");
      const wordStart = new RegExp('(^|[^a-z0-9])' + esc);
      return (main, extra) => {
        if (whole.test(main)) return starts.test(main) ? 0 : 1;
        if (wordStart.test(main)) return 2;
        if (main.includes(q)) return 3;
        if (whole.test(extra)) return 4;
        return extra.includes(q) ? 5 : -1;
      };
    }
    return (main, extra) => {
      if (main.startsWith(q)) return 0;
      if (main.includes(q)) return 3;
      return extra.includes(q) ? 5 : -1;
    };
  }

  function searchVocabulary(query) {
    const raw = String(query || '').trim();
    if (!raw) return [];
    const custom = _customMatcher(raw);
    if (custom) {
      const results = _getVocabulary().filter((item) => custom(item));
      results.sort((a, b) => (a?.num || 0) - (b?.num || 0));
      return results;
    }
    const tagGroup = _parseTagGroup(raw);
    if (tagGroup) return _searchByTagGroup(tagGroup);
    const tokens = raw.split(/\s+/);
    if (tokens.length > 1 && tokens.every((t) => t.length === 1)) {
      return _searchByLetterGroup(tokens);
    }

    const q = raw.toLowerCase();
    if (q.length < MIN_QUERY_LEN) return [];
    const startsWithOnly = _startsWithOnlyQuery(q);
    const tierOf = _makeTierMatcher(q, startsWithOnly);

    const scored = [];
    _getVocabulary().forEach((item) => {
      const word = String(item?.word || '').toLowerCase();
      const score = tierOf(word, startsWithOnly ? '' : _extraText(item).toLowerCase());
      if (score < 0) return;
      scored.push({ item, score });
    });

    scored.sort((a, b) => _tierLevel(a.score) - _tierLevel(b.score) || a.score - b.score || (a.item.num || 0) - (b.item.num || 0));
    return scored.map((s) => s.item);
  }

  // 표식(태그) 목록 추출. 빈도수 내림차순(자주 쓰는 표식이 위로) 정렬.
  function extractVocabTags() {
    const counts = new Map();
    _getVocabulary().forEach((item) => {
      const text = `${item?.word || ''} ${_extraText(item)}`;
      _extractTagsFromText(text).forEach((tag) => {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      });
    });

    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  // extractVocabTags()가 뽑은 표식 문자열 그대로로 그 표식이 붙은 단어만 가져온다.
  function getVocabularyByTag(tag) {
    if (!tag) return [];
    return _getVocabulary().filter((item) => {
      const text = `${item?.word || ''} ${_extraText(item)}`;
      return _extractTagsFromText(text).includes(tag);
    });
  }

  function _getActiveFileName() {
    const State = _getState();
    return State?.getCurrentFileName ? (State.getCurrentFileName() || '') : '';
  }

  function _getActiveDialogFileName() {
    const State = _getState();
    return State?.getDialogFileName ? (State.getDialogFileName() || '') : '';
  }

  function _getActiveDialogScript() {
    const State = _getState();
    return State?.getDialogScript ? (State.getDialogScript() || []) : [];
  }

// 통합검색: 열려있는 단어장/회화뿐 아니라 저장된 리스트(App.Data.getSavedLists/getSavedListItems) 전체를 훑어
// 같은 표현이 여러 자료의 어디에 있는지 찾는다. 결과에 sourceFileName/sourceType('vocab'|'dialog')/isActive를
// 담아 UI가 어느 리스트의 매치인지 구분하게 한다.
//
// ⚠️ 여러 리스트에 걸친 매치를 묶어 깜박이/퀴즈 "일괄 시작"하는 기능은 의도적으로 없다. 비활성 리스트의
// 항목은 mem_ 진행기록이 안 합쳐진 스냅샷이라, 퀴즈로 정답/오답을 기록해도 저장 위치(활성 vocabulary가
// 아님)가 없어 saveLocal()이 조용히 날린다. 비활성 결과는 "그 위치로 이동(리스트를 활성으로 전환 후 이동)"
// 까지만 안전하다 — UI에서 일괄 학습 버튼은 활성 리스트 결과에만 열 것.
// 검색 한 번의 상태(검색어 해석 + 결과 배열)를 만든다. 저장 리스트 내용을 동기로 읽느냐(searchAllLists)
// 비동기로 읽느냐(searchAllListsAsync)만 다르고 매칭/정렬은 같아야 하므로 한 곳에 둔다.
// 빈 검색어면 null.
  function _allListsSearcher(query) {
    const raw = String(query || '').trim();
    if (!raw) return null;
    const q = raw.toLowerCase();
    const startsWithOnly = _startsWithOnlyQuery(q);
    const tierOf = _makeTierMatcher(q, startsWithOnly);
    const tagGroup = _parseTagGroup(raw); // 표식 묶음이면 각 표식 중 하나라도 포함된 것(OR)
    const custom = _customMatcher(raw); // 플러그인이 등록한 특수 검색어(registerQueryMatcher 참고)
    const results = [];

    // isReference: 참고자료(js/ref_import_ui.js)에서 온 결과 — 결과에 isReference:true를 붙여 화면이 일반 리스트와 구분한다.
    function pushVocabMatches(items, sourceFileName, isActive, isReference) {
      const extra = isReference ? { isReference: true } : null;
      const start = results.length;
      (items || []).forEach((item) => {
        const word = String(item?.word || '').toLowerCase();
        let score;
        if (custom) {
          if (custom(item)) results.push(Object.assign({ sourceFileName, sourceType: 'vocab', isActive, score: 1, item }, extra));
          return;
        }
        if (tagGroup) {
          const text = `${word} ${_extraText(item).toLowerCase()}`;
          if (!tagGroup.some((t) => text.includes(t))) return;
          results.push(Object.assign({ sourceFileName, sourceType: 'vocab', isActive, score: 1, item }, extra));
          return;
        }
        score = tierOf(word, startsWithOnly ? '' : _extraText(item).toLowerCase());
        if (score < 0) return;
        results.push(Object.assign({ sourceFileName, sourceType: 'vocab', isActive, score, item }, extra));
      });
      _tagLang(results, start, items, 'word');
    }

    function pushDialogMatches(items, sourceFileName, isActive) {
      if (custom) return; // 플러그인 특수 검색어는 단어장 전용(회화 문장은 대상 아님)
      const start = results.length;
      (items || []).forEach((item) => {
        const text = String(item?.text || '').toLowerCase();
        let score;
        if (tagGroup) {
          const both = `${text} ${String(item?.translation || '').toLowerCase()}`;
          if (!tagGroup.some((t) => both.includes(t))) return;
          results.push({ sourceFileName, sourceType: 'dialog', isActive, score: 1, item });
          return;
        }
        score = tierOf(text, startsWithOnly ? '' : String(item?.translation || '').toLowerCase());
        if (score < 0) return;
        results.push({ sourceFileName, sourceType: 'dialog', isActive, score, item });
      });
      _tagLang(results, start, items, 'text');
    }

    const activeFileName = _getActiveFileName();
    const activeDialogFileName = _getActiveDialogFileName();

    return {
      pushActive() {
        pushVocabMatches(_getVocabulary(), activeFileName, true);
        pushDialogMatches(_getActiveDialogScript(), activeDialogFileName, true);
      },
      // 지금 활성 파일과 같은 이름의 저장 리스트는 건너뛴다(활성 쪽에서 이미
      // 검색했고, 활성 쪽은 실시간 상태라 저장된 스냅샷보다 최신이다).
      shouldSkip(meta) {
        return (meta.type === 'vocab' && meta.fileName === activeFileName)
          || (meta.type === 'dialog' && meta.fileName === activeDialogFileName);
      },
      // 참고자료 조각 하나의 항목들을 결과에 더한다.
      pushRef(name, items) { pushVocabMatches(items, name, false, true); },
      // 이 검색어로 참고자료의 어떤 조각을 읽어야 하는지(core/js/ref_store_common.js planQuery 등). 조각 색인으로 걸러낼 수 없는
      // 검색(플러그인 특수 검색어, 한 글자 시작 검색, 공백 든 표식)은 전부 읽는다.
      refPlan() {
        const RS = window.App && window.App.RefStore;
        if (!RS || custom || startsWithOnly) return { scanAll: true };
        if (tagGroup) return tagGroup.some((t) => /\s/.test(t)) ? { scanAll: true } : RS.planAnyOf(tagGroup);
        return RS.planQuery(q);
      },
      pushSaved(meta, content) {
        if (!content) return;
        if (content.type === 'vocab') pushVocabMatches(content.items, meta.fileName, false);
        else pushDialogMatches(content.items, meta.fileName, false);
      },
      finish() {
        // 정렬: ① 관련성 층(level: 그 단어 자체 → 글자만 포함 → 뜻/예문에서만) ② 같은 층 안에서
        // 종류(단어·숙어가 먼저, 문장이 나중) ③ 세부 일치 단계(tier) ④ 번호.
        // 층을 종류보다 먼저 보는 이유: 그렇지 않으면 "mistaken" 같은 글자만 포함된 단어가 "taken"이
        // 실제로 쓰인 문장보다 위에 오게 된다. 번호(num) 비교 방식은 아래 _compareNum 참고.
        results.forEach((r) => { r.kind = _resultKind(r); });
        // 번호 비교: 둘 다 숫자면 그냥 뺀다(결과 수만 건을 정렬할 때 localeCompare가 대부분의 시간을 먹는다 — 순서는 같다),
        // 문자열이 섞이면 numeric 옵션 Collator로 비교한다(localeCompare를 매번 부르는 것보다 훨씬 빠르고 같은 규칙이다).
        results.sort((a, b) => _tierLevel(a.score) - _tierLevel(b.score)
          || (a.kind === b.kind ? 0 : (a.kind === 'word' ? -1 : 1))
          || a.score - b.score
          || _compareNum(a.item?.num, b.item?.num));
        return results;
      }
    };
  }

  function searchAllLists(query) {
    const S = _allListsSearcher(query);
    if (!S) return [];
    S.pushActive();
    const Data = window.App && window.App.Data;
    if (Data && typeof Data.getSavedLists === 'function' && typeof Data.getSavedListItems === 'function') {
      Data.getSavedLists().forEach((meta) => {
        if (S.shouldSkip(meta)) return;
        S.pushSaved(meta, Data.getSavedListItems(meta.fileName));
      });
    }
    return S.finish();
  }

  // searchAllLists의 비동기판 — 저장소가 hot/cold로 나뉘면 저장 리스트 본문이 메모리에 없어서, 리스트를
  // 하나씩 디스크에서 읽어 가며 훑는다(전부 한꺼번에 올리면 지연 로딩의 의미가 없다). isStale()이 true를
  // 돌려주면(그 사이 검색어가 바뀜) 남은 리스트를 안 읽고 null로 끝낸다. listsOnly면 참고자료는 뺀다.
  async function searchAllListsAsync(query, isStale, listsOnly) {
    const S = _allListsSearcher(query);
    if (!S) return [];
    S.pushActive();
    const Data = window.App && window.App.Data;
    if (Data && typeof Data.getSavedLists === 'function') {
      const read = typeof Data.getSavedListItemsAsync === 'function' ? Data.getSavedListItemsAsync : Data.getSavedListItems;
      for (const meta of Data.getSavedLists()) {
        if (isStale && isStale()) return null;
        if (S.shouldSkip(meta)) continue;
        S.pushSaved(meta, await read(meta.fileName));
      }
    }
    // 참고자료: 조각 색인으로 걸러서, 결과가 있을 수 있는 조각만 디스크에서 읽는다.
    const RS = window.App && window.App.RefStore;
    if (!listsOnly && RS && RS.db) {
      let metas = [];
      try { metas = await RS.db.listRefs(); } catch (e) { console.warn('[vocab_search_common.js] 참고자료 목록 읽기 실패', e); }
      const plan = S.refPlan();
      const PARALLEL = 6;   // 조각을 한 번에 여러 개 읽는다(디스크 읽기를 겹쳐서 흔한 검색어가 훨씬 빨라진다)
      for (const meta of metas) {
        const blooms = await RS.db.readIndex(meta);
        const wanted = [];
        for (let i = 0; i < meta.chunkCount; i++) if (RS.chunkMayMatch(blooms[i], plan)) wanted.push(i);
        for (let s = 0; s < wanted.length; s += PARALLEL) {
          if (isStale && isStale()) return null;
          const packs = await Promise.all(wanted.slice(s, s + PARALLEL).map((i) => RS.db.readChunk(meta, i)));
          packs.forEach((p) => S.pushRef(meta.name, p.map(RS.unpackItem)));   // 읽은 순서(조각 번호 순)대로 더한다
        }
      }
    }
    if (isStale && isStale()) return null;
    return S.finish();
  }

  // 결과의 언어(통합검색의 언어 필터용): 'en' | 'zh' | 'ja' | 'other'. 원문 글자로 판정한다 — 가나가 있으면 일본어,
  // 한자만 있으면 중국어, 라틴 문자면 영어. 단, 일본어 단어장에도 한자만으로 된 단어(勉強 등)가 있으므로 그 항목이 나온
  // 리스트(참고자료는 조각) 안에 가나가 든 항목이 하나라도 있으면 일본어로 본다(검색 결과가 아니라 리스트 전체를 본다).
  const _KANA_RE = /[\u3040-\u30ff\u31f0-\u31ff]/;
  const _HAN_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
  function _tagLang(results, start, items, field) {
    let listHasKana = null;   // 한자 전용 결과가 있을 때만 리스트를 훑는다
    for (let i = start; i < results.length; i++) {
      const t = String(results[i].item?.[field] || '');
      let lang;
      if (_KANA_RE.test(t)) lang = 'ja';
      else if (_HAN_RE.test(t)) {
        if (listHasKana === null) listHasKana = (items || []).some((it) => _KANA_RE.test(String(it?.[field] || '')));
        lang = listHasKana ? 'ja' : 'zh';
      } else lang = /[A-Za-z]/.test(t) ? 'en' : 'other';
      results[i].lang = lang;
    }
  }

  const _numCollator = new Intl.Collator(undefined, { numeric: true });
  function _compareNum(x, y) {
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) return x - y;
    return _numCollator.compare(String(x ?? ''), String(y ?? ''));
  }

// 결과 한 건이 "단어·숙어"('word')인지 "문장"('sentence')인지. 회화(dialog)는 항상 문장이고, 단어장 항목은
// 단어장 형식으로 올린 리스트를 가려내려는 것.
//  · 영어 문장은 대문자로, 일본어·중국어 문장은 한자/가나로 시작하므로 소문자 시작이 아니다.
//  · 숙어 표제어는 소문자로 시작한다("break a leg!", "how long is a piece of string?"). 단, 소문자로 시작해도
//    ("she pulls down the blind."). 숙어는 마침표로 끝나지 않으므로(! ?는 숙어에도 있어 제외) 기준이 그대로다.
//    "etc."로 끝나는 건 숙어로 둔다.
//  · 끝에 붙은 "(설명)"은 떼고 본다 — 문장 뒤에 한글 설명이 붙으면 마지막 글자가 ")"라 문장부호를 못 찾는다.
//  · "give or take ..."처럼 줄임표(...·…)로 끝나는 건 자리표시 숙어라 단어로 둔다.
// 대문자로 시작하는 숙어 의문문("Is the Pope (a) Catholic?")은 문장으로 분류될 수 있다(드물어 허용).
// ⚠️ 이 기준은 단어 카드 🎬(idiomYouglishTerm)도 같이 쓴다. 바꿀 땐 숙어 자료(idioms_all 등)로 바뀌는 개수를 재 볼 것.
  function _resultKind(result) {
    if (result.sourceType === 'dialog') return 'sentence';
    return entryTextKind(result.item?.word);
  }

  const _SENTENCE_END = /[.!?。！？]["'”’)\]」』]*$/;
  function entryTextKind(word) {
    const w = String(word == null ? '' : word).trim();
    const core = w.replace(/(\s*\([^()]*\))+\s*$/, '').trim() || w;   // 끝의 "(설명)" 떼기
    if (/(\.\.\.|…)\s*$/.test(core)) return 'word';
    if (/^[a-z]/.test(core)) {
      return (/\s/.test(core) && /[a-z0-9'’][.。]["'”’]*$/.test(core) && !/\betc\.$/i.test(core)) ? 'sentence' : 'word';
    }
    return (_SENTENCE_END.test(core) || _SENTENCE_END.test(w)) ? 'sentence' : 'word';
  }

  // 단어 카드의 🎬(YouGlish) 링크에 쓸 숙어 검색어. 위 entryTextKind()가 '단어·숙어'로 보는 항목 중
  // 띄어쓰기가 있는 것(여러 단어 = 숙어·구동사)만 대상이다 — 숙어 기준을 여기서 따로 만들지 않고
  // 검색 필터와 같은 기준을 쓴다. 한 단어는 📖 사전 링크로 충분하고, 문장은 회화 카드에 이미 🎬가 있다.
  // 검색어는 📖 사전 링크와 같은 정리(괄호 설명·"/" 대체 표기 제거)를 거친다. 대상이 아니면 ''.
  function idiomYouglishTerm(word) {
    if (entryTextKind(word) !== 'word') return '';
    const Text = window.App.Text;
    const term = (Text && typeof Text.dictSearchTerm === 'function') ? Text.dictSearchTerm(word) : String(word || '').trim();
    return /\S\s+\S/.test(term) ? term : '';
  }


  window.App.Search.searchVocabulary = searchVocabulary;
  window.App.Search.extractVocabTags = extractVocabTags;
  window.App.Search.getVocabularyByTag = getVocabularyByTag;
  window.App.Search.searchAllLists = searchAllLists;
  window.App.Search.searchAllListsAsync = searchAllListsAsync;
  window.App.Search.registerQueryMatcher = registerQueryMatcher;
  window.App.Search.entryTextKind = entryTextKind;
  window.App.Search.idiomYouglishTerm = idiomYouglishTerm;
})();
