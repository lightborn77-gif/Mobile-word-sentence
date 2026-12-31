/* =========================================================
 * plugins/kanji/kanji_core.js — 한자 조회(부수/획수/음훈독·병음) 순수 함수 + 부수 검색 등록
 * - 이 폴더(plugins/kanji)는 "선택 플러그인"이다. 폴더째 지우면(index.html의 data-optional
 *   스크립트 줄은 남아도 된다) 앱 본체는 한자 기능 없이 그대로 동작한다 — 본체는 이 플러그인을
 *   전혀 모르고, 플러그인이 있을 때만 스스로 본체의 확장 지점에 붙는다(아래 참고).
 * - DOM/전역 상태에 의존하지 않는다(화면은 kanji_ui.js). 본체와 만나는 곳은 딱 하나,
 *   App.Search.registerQueryMatcher(core/js/vocab_search_common.js)로 "부수:…"·"한자:…" 검색을 등록하는 것.
 * - 데이터(언어별, 부수 체계는 둘 다 강희 214부수라 kanji_radicals.js의 표를 같이 쓴다):
 *   · 'ja' — kanji_data_ja.js: 일본 상용한자 2,136자 + JLPT 단어 글자 212자(KANJIDIC2 가공본)
 *   · 'zh' — kanji_data_zh.js: 중국어 간체자 GB2312 1급 3,755자 + 일상·HSK 글자 360자(Unihan 가공본)
 *   뜻의 한국어 번역은 kanji_ko_ja.js / kanji_ko_zh.js(직접 관리, 있으면 화면에서 영어 뜻 위에 보인다).
 *   각 파일 머리말에 출처/라이선스가 있고, K.attribution(lang)이 화면용 출처 문구를 준다.
 * - 언어는 인자로 넘기며, 안 넘기면 window.App?.I18N?.currentStudyLang가 'zh'일 때만 중국어, 그 외엔 일본어다
 *   (kanji_ui.js와 부수 검색은 지금 학습 언어를 그대로 따른다).
 * - window.App.Kanji.{extract, lookup, radicalInfo, radicalsByQuery, kanjiByRadical, wordHasRadical, wordHasKanji, attribution}
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};
  const K = window.App.Kanji = window.App.Kanji || {};

  const ATTRIBUTION = {
    ja: { text: '한자 데이터: KANJIDIC2 (EDRDG, CC BY-SA 4.0)', url: 'https://www.edrdg.org/edrdg/licence.html' },
    zh: { text: '한자 데이터: Unicode Unihan Database (© Unicode, Inc.) · 한글 음 일부: libhangul (© Choe Hwanjin, BSD-3)', url: 'https://www.unicode.org/terms_of_use.html' }
  };

  const HAN_RE = /\p{Script=Han}/gu;

  function _lang(lang) {
    if (lang === 'ja' || lang === 'zh') return lang;
    return window.App?.I18N?.currentStudyLang === 'zh' ? 'zh' : 'ja';
  }

  function _data(lang) { return (_lang(lang) === 'zh' ? K.dataZh : K.dataJa) || {}; }

  // 한국어 뜻은 별도 파일(kanji_ko_*.js)이라 없어도 되고, 글자 일부가 비어도 된다.
  function _meaningKo(lang, ch) { return ((lang === 'zh' ? K.dataKoZh : K.dataKoJa) || {})[ch] || ''; }

  function attribution(lang) { return ATTRIBUTION[_lang(lang)]; }

  // 텍스트에서 한자만 순서대로, 중복 없이 뽑는다("温かい温泉" → ["温","泉"]).
  function extract(text) {
    const seen = new Set();
    const out = [];
    (String(text == null ? '' : text).match(HAN_RE) || []).forEach((ch) => {
      if (!seen.has(ch)) { seen.add(ch); out.push(ch); }
    });
    return out;
  }

  // 부수 번호(1~214) → { num, char, strokes, names[], variants[] } 또는 null
  function radicalInfo(num) {
    const row = (K.radicals || [])[Number(num) - 1];
    if (!row || row[0] !== Number(num)) return null;
    return {
      num: row[0],
      char: row[1],
      strokes: row[2],
      names: String(row[3] || '').split('/').map((s) => s.trim()).filter(Boolean),
      variants: Array.from(row[4] || '')
    };
  }

  function _splitBar(s) { return s ? String(s).split('|') : []; }

  // 번체 → 간체 역방향 표. 중국어 데이터의 번체 칸에서 처음 찾을 때 한 번 만든다(데이터가 바뀌면 다시).
  // 병음 플러그인은 지울 수 있는 선택 플러그인이라 거기 표를 빌리지 않는다.
  let _tradMap = null;
  let _tradMapSrc = null;
  function _simpOf(trad) {
    const d = K.dataZh;
    if (!d) return undefined;
    if (_tradMapSrc !== d) {
      _tradMapSrc = d;
      _tradMap = new Map();
      Object.keys(d).forEach((simp) => Array.from(d[simp][5] || '').forEach((t) => { if (!_tradMap.has(t)) _tradMap.set(t, simp); }));
    }
    return _tradMap.get(trad);
  }

  // 중국어 데이터의 항목: 간체 키로 먼저, 없으면 번체를 간체로 바꿔서, 그래도 없으면 이체자(妳→你·牀→床·舖→铺)의 대표 간체로.
  // { e, simp, variant }(simp는 번체·이체자로 찾았을 때만, variant는 이체자로 찾았을 때만). 妳는 你의 번체가 아니라 따로 쓰는 글자라 둘을 나눠 표시한다.
  function _zhEntry(ch) {
    const d = _data('zh');
    if (d[ch]) return { e: d[ch], simp: '', variant: false };
    const simp = _simpOf(ch);
    if (simp && d[simp]) return { e: d[simp], simp, variant: false };
    const v = K.variantsZh && K.variantsZh[ch];
    return v && d[v] ? { e: d[v], simp: v, variant: true } : null;
  }

  // KANJIDIC2의 숫자 병음(xue2, lu:4)을 중국어 데이터와 같은 성조 부호(xué, lǜ)로 바꾼다 — 한 화면에서 표기가 둘이면 안 된다.
  // 부호는 a·e에, ou는 o에, 그 밖엔 마지막 모음에 붙는다. 5성(경성)과 숫자 없는 값은 부호 없이 둔다.
  const _TONES = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', 'ü': 'ǖǘǚǜ' };
  function _toneMarked(p) {
    const m = /^([a-z:]+)([1-5])$/i.exec(p || '');
    if (!m || m[2] === '5') return (m ? m[1] : p || '').replace(/u:/g, 'ü');
    const syl = m[1].replace(/u:/g, 'ü');
    const lower = syl.toLowerCase();
    let i = lower.search(/[ae]/);
    if (i < 0) i = lower.indexOf('ou') >= 0 ? lower.indexOf('ou') : -1;
    if (i < 0) for (let k = lower.length - 1; k >= 0; k--) if (_TONES[lower[k]]) { i = k; break; }
    if (i < 0) return syl;
    return syl.slice(0, i) + _TONES[lower[i]][Number(m[2]) - 1] + syl.slice(i + 1);
  }

  // 한자 한 글자 → 화면용 정보. 그 언어 데이터에 없는 글자면 null.
  // 공통: radical, strokes, hangul, meaning(영어), meaningKo(한국어, 없으면 ''), pinyin. 일본어는 on/kun, 중국어는 trad(번체)가 채워진다.
  // 중국어는 번체를 눌러도 찾는다: ch는 누른 글자 그대로, simp는 어느 간체로 찾았는지(간체를 눌렀으면 '').
  function lookup(ch, lang) {
    const l = _lang(lang);
    const hit = l === 'zh' ? _zhEntry(ch) : null;
    const e = hit ? hit.e : _data(l)[ch];
    if (!e) return null;
    if (l === 'zh') {
      return {
        lang: l, ch,
        simp: hit.simp,
        variant: hit.variant,
        radical: radicalInfo(e[0]),
        strokes: e[1],
        pinyin: _splitBar(e[2]),
        meaning: e[3] || '',
        meaningKo: _meaningKo('zh', hit.simp || ch),
        senses: (K.sensesZh || {})[hit.simp || ch] || [], // 병음별 뜻(kanji_senses_zh.js). 있으면 화면이 meaning·meaningKo 대신 쓴다
        hangul: _splitBar(e[4]),
        trad: e[5] || '',
        on: [], kun: []
      };
    }
    return {
      lang: l, ch,
      radical: radicalInfo(e[0]),
      strokes: e[1],
      on: _splitBar(e[2]),
      kun: _splitBar(e[3]),
      hangul: _splitBar(e[4]),
      meaning: e[5] || '',
      meaningKo: _meaningKo('ja', ch),
      pinyin: _splitBar(e[6]).map(_toneMarked),
      trad: ''
    };
  }

  // "부수:" 뒤에 사용자가 쓴 말 → 해당하는 부수 번호 배열(없으면 []).
  // 받는 것: 번호(85), 부수 글자(水)나 그 변형(氵·간체 讠), 이름(물수/삼수변 — 띄어쓰기 무시).
  // 阝처럼 여러 부수(邑/阜)가 같은 모양을 쓰면 해당하는 번호를 전부 돌려준다.
  // 못 찾으면 끝의 변·방·머리·발·엄·몸을 뗀 말로 한 번 더 찾는다(데이터는 "사람 인", 사람들은 "사람인변"이라 부름).
  function radicalsByQuery(query) {
    const q = String(query == null ? '' : query).replace(/\s+/g, '');
    if (!q) return [];
    if (/^\d+$/.test(q)) {
      const n = Number(q);
      return radicalInfo(n) ? [n] : [];
    }
    const nums = radicalsByName(q);
    if (nums.length) return nums;
    const bare = q.replace(/(변|방|머리|발|엄|몸)$/, '');
    return bare !== q && bare.length >= 2 ? radicalsByName(bare) : [];
  }

  function radicalsByName(q) {
    const nums = [];
    (K.radicals || []).forEach((row) => {
      const num = row[0];
      const chars = [row[1]].concat(Array.from(row[4] || ''));
      const names = String(row[3] || '').split('/').map((s) => s.replace(/\s+/g, ''));
      const hit = chars.includes(q) || names.some((n) => n === q || (q.length >= 2 && n.startsWith(q)));
      if (hit) nums.push(num);
    });
    return nums;
  }

  // 그 부수를 가진 한자 목록(그 언어 데이터 안에서, 획수 → 글자 순).
  function kanjiByRadical(num, lang) {
    const d = _data(lang);
    return Object.keys(d)
      .filter((ch) => d[ch][0] === Number(num))
      .sort((a, b) => d[a][1] - d[b][1] || a.codePointAt(0) - b.codePointAt(0));
  }

  // 단어(문자열) 안에 주어진 부수 번호들 중 하나를 가진 한자가 있는가.
  function wordHasRadical(word, nums, lang) {
    const set = nums instanceof Set ? nums : new Set(nums);
    const d = _data(lang);
    // 중국어 단어장에 번체로 적힌 단어도 같은 부수로 걸리게 한다.
    const zh = _lang(lang) === 'zh';
    return extract(word).some((ch) => {
      const e = zh ? (_zhEntry(ch) || {}).e : d[ch];
      return e && set.has(e[0]);
    });
  }

  // 단어 안에 그 한자(ch)가 들어 있는가. 중국어는 간체/번체를 같은 글자로 본다(河 ↔ 河, 学 ↔ 學).
  function wordHasKanji(word, ch, lang) {
    const key = _lang(lang) === 'zh' ? (c) => _simpOf(c) || c : (c) => c;
    const want = key(ch);
    return Array.from(String(word == null ? '' : word)).some((c) => key(c) === want);
  }

  // 한자정보 팝업의 "이 한자가 든 단어"가 searchAllListsAsync로 저장 리스트까지 훑기 위한 검색어. 한 글자 검색은 일반
  // 검색에서 "그 글자로 시작"만 잡으므로, 특수 검색어("한자:河")로 등록해 글자가 어디에 있든 잡는다.
  const KANJI_QUERY_RE = /^\s*한자\s*[:：]\s*(\S)\s*$/u;

  // 부수 검색 등록: "부수:氵" / "부수:삼수변" / "부수:85"처럼 쓰면 그 부수를 가진 한자가 든 단어를
  // 모은다. "부수:" 접두어가 있는 검색어만 가로채므로 다른 검색과 겹치지 않고, 그런 부수가 없으면
  // 빈 결과다. 본체에 확장 지점이 없으면(옛 버전 등) 조용히 건너뛴다.
  const RADICAL_QUERY_RE = /^\s*(?:부수|radical)\s*[:：]\s*(.+)$/i;
  const search = window.App.Search;
  if (search && typeof search.registerQueryMatcher === 'function') {
    search.registerQueryMatcher(function (raw) {
      const m = RADICAL_QUERY_RE.exec(String(raw || ''));
      if (!m) return null;
      const nums = new Set(radicalsByQuery(m[1]));
      return function (item) { return nums.size > 0 && wordHasRadical(item && item.word, nums); };
    });
    search.registerQueryMatcher(function (raw) {
      const m = KANJI_QUERY_RE.exec(String(raw || ''));
      if (!m) return null;
      return function (item) { return wordHasKanji(item && item.word, m[1]); };
    });
  }

  K.attribution = attribution;
  K.extract = extract;
  K.lookup = lookup;
  K.radicalInfo = radicalInfo;
  K.radicalsByQuery = radicalsByQuery;
  K.kanjiByRadical = kanjiByRadical;
  K.wordHasRadical = wordHasRadical;
  K.wordHasKanji = wordHasKanji;
})();
