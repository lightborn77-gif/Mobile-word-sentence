/* =========================================================
 * dict_bubble_common.js — 사전 말풍선의 순수 계산 (App.DictBubbleCommon)
 * - 학습 언어별 사전 주소, 문장 속 단어 찾기, 골라 담은 단어로 숙어 검색어 만들기, 화면별 말풍선 크기.
 * - DOM을 모른다. 화면 연결은 js/dict_bubble.js.
 * ========================================================= */
(function () {
  'use strict';

  const App = window.App = window.App || {};

  // 카드의 📖 링크(js/render_stats.js)와 말풍선이 같은 사전을 연다.
  const DICT_URLS = {};
  ['en', 'ja', 'zh', 'fr', 'es', 'de', 'ko', 'ru', 'it', 'pt', 'ar', 'hi'].forEach((lang) => {
    DICT_URLS[lang] = lang === 'ru' || lang === 'it' || lang === 'pt' || lang === 'ar' || lang === 'hi'
      ? 'https://dict.naver.com/' + lang + 'kodict/#/search?query='
      : 'https://' + lang + '.dict.naver.com/#/search?query=';
  });

  // ── 일본어 활용형 묶기 ──
  // Intl.Segmenter는 동사·형용사 어미를 문법 단위로 못 봐서 食|べら|れ|なか|った처럼 아무 데서나 자른다.
  // 한자 플러그인의 훈독(た.べる)에서 사전형을 알아내고, 그 활용형 중 문장과 가장 길게 맞는 것을 한 덩어리로
  // 묶는다. 별도 사전 없이 되는 대신 히라가나만 쓴 동사와 한자가 두 덩어리에 걸친 복합동사(落ち着く)는 못 묶는다.
  const GODAN = {   // 사전형 끝 → [未然, 連用, て형, た형, 仮定, 意向(う 앞)]
    'う': ['わ', 'い', 'って', 'った', 'え', 'お'], 'く': ['か', 'き', 'いて', 'いた', 'け', 'こ'],
    'ぐ': ['が', 'ぎ', 'いで', 'いだ', 'げ', 'ご'], 'す': ['さ', 'し', 'して', 'した', 'せ', 'そ'],
    'つ': ['た', 'ち', 'って', 'った', 'て', 'と'], 'ぬ': ['な', 'に', 'んで', 'んだ', 'ね', 'の'],
    'ぶ': ['ば', 'び', 'んで', 'んだ', 'べ', 'ぼ'], 'む': ['ま', 'み', 'んで', 'んだ', 'め', 'も'],
    'る': ['ら', 'り', 'って', 'った', 'れ', 'ろ']
  };
  // 이 칸들에서 끝나면 한 단어로 완결된다(未然·連用·仮定 같은 줄기만 남는 칸은 뒤에 뭔가 더 붙어야 한다).
  const J_END = { end: 1, ta: 1, te: 1, o: 1, ku: 1 };

  function mkWord(kind, dict, iku) { return { kind, base: dict.slice(0, -1), last: dict.slice(-1), iku: !!iku }; }

  function slotsOf(w) {
    const b = w.base;
    if (w.kind === 'irr') return w.slots;
    if (w.kind === 'ich') return { end: [b + 'る'], a: [b], i: [b], te: [b + 'て'], ta: [b + 'た'], e: [b + 'れ'], o: [b + 'よう'] };
    if (w.kind === 'adj') return { end: [b + 'い'], ku: [b + 'く'], te: [b + 'くて'], ta: [b + 'かった'], e: [b + 'けれ'], stem: [b] };
    const t = GODAN[w.last];
    // 行く는 て·た형이 って·った다.
    const te = w.iku ? [b + 'って', b + t[2]] : [b + t[2]];
    const ta = w.iku ? [b + 'った', b + t[3]] : [b + t[3]];
    return { end: [b + w.last], a: [b + t[0]], i: [b + t[1]], te, ta, e: [b + t[4]], o: [b + t[5] + 'う'] };
  }

  const _W = (kind, dict, only, iku) => ({ w: mkWord(kind, dict, iku), only });
  const _L = (lit) => ({ lit });
  const MASU = { kind: 'irr', slots: { end: ['ます', 'ません', 'ませんでした'], ta: ['ました'], te: ['まして'], o: ['ましょう'] } };
  const KURU = { kind: 'irr', slots: { end: ['くる'], a: ['こ'], i: ['き'], te: ['きて'], ta: ['きた'], e: ['くれ'], o: ['こよう'] } };
  // 활용 줄기 칸 → 뒤에 붙을 수 있는 말. only는 앞 단어의 종류(ich/godan) 제한.
  const AFTER = {
    a: [_W('adj', 'ない'), _W('ich', 'れる', 'godan'), _W('ich', 'られる', 'ich'), _W('ich', 'せる', 'godan'),
      _W('ich', 'させる', 'ich'), _L('ず'), _L('ぬ'), _L('なきゃ'), _L('なくちゃ'), _L('ないで')],
    i: [{ w: MASU }, _W('adj', 'たい'), _L('そう'), _L('ながら'), _L('なさい'), _W('ich', 'すぎる'), _W('ich', 'はじめる'),
      _W('ich', 'つづける'), _W('adj', 'やすい'), _W('adj', 'にくい'), _W('godan', 'ちゃう', 'ich')],
    te: [_W('ich', 'いる'), _W('godan', 'ある'), _W('godan', 'しまう'), _W('godan', 'おく'), _W('ich', 'みる'),
      { w: KURU }, _W('godan', 'いく', null, true), _W('godan', 'もらう'), _W('ich', 'あげる'), _W('ich', 'くれる'),
      _W('ich', 'る'), _W('adj', 'ほしい'), _L('ください'), _L('も')],
    ta: [_L('ら'), _L('り')],
    e: [_L('ば'), _W('ich', 'る', 'godan')],
    ku: [_W('adj', 'ない'), _W('godan', 'なる')],
    stem: [_L('そう'), _L('さ'), _W('ich', 'すぎる'), _W('godan', 'がる')]
  };
  // て/で를 뗀 자리에 붙는 줄임말(ちゃう·とく). 食べてる의 てる는 'ich る'로 이미 AFTER.te에 있다.
  const AFTER_TE_STRIP = [_W('godan', 'ちゃう'), _W('godan', 'とく')];
  const AFTER_DE_STRIP = [_W('godan', 'じゃう'), _W('godan', 'どく')];

  // text의 pos부터 w의 활용형이 이어지는 가장 긴 끝 위치(없으면 -1). 문장에 맞는 가지만 따라가므로 활용형을 미리 다 만들지 않는다.
  function matchWord(w, text, pos, depth) {
    let best = -1;
    const S = slotsOf(w);
    for (const slot in S) {
      for (const sf of S[slot]) {
        // 食べちゃった·読んじゃった: て/で형에서 て/で를 뗀 자리에 줄임말이 바로 붙는다.
        if (slot === 'te' && depth < 4 && /[てで]$/.test(sf) && text.startsWith(sf.slice(0, -1), pos)) {
          for (const x of (sf.endsWith('て') ? AFTER_TE_STRIP : AFTER_DE_STRIP)) best = Math.max(best, matchWord(x.w, text, pos + sf.length - 1, depth + 1));
        }
        if (!text.startsWith(sf, pos)) continue;
        const e = pos + sf.length;
        if (J_END[slot] && e > pos) best = Math.max(best, e);
        if (depth >= 4) continue;
        for (const x of AFTER[slot] || []) {
          if (x.only && x.only !== w.kind) continue;
          if (x.lit !== undefined) { if (text.startsWith(x.lit, e)) best = Math.max(best, e + x.lit.length); }
          else best = Math.max(best, matchWord(x.w, text, e, depth + 1));
        }
      }
    }
    return best;
  }

  // 한자 하나의 훈독 → 오쿠리가나로 만든 단어 후보. 사전형을 모르는 꼴(大いに)은 건너뛴다.
  const _kunCache = new Map();
  function _kunWords(ch) {
    if (_kunCache.has(ch)) return _kunCache.get(ch);
    const K = App.Kanji;
    if (!K || !K.lookup) return [];   // 플러그인이 아직 없으면 캐시하지 않는다
    const info = K.lookup(ch, 'ja');
    const list = [];
    for (const k of (info ? info.kun : [])) {
      const dot = k.indexOf('.');
      if (dot < 0 || k[0] === '-') continue;
      const okuri = k.slice(dot + 1).replace(/[.-]/g, '');
      if (!/^[ぁ-ゖ]+$/.test(okuri)) continue;
      const last = okuri.slice(-1);
      let words;
      if (last === 'い') words = [mkWord('adj', okuri)];
      else if (last === 'る') words = [mkWord('ich', okuri), mkWord('godan', okuri)];
      else if (GODAN[last]) words = [mkWord('godan', okuri, okuri === 'く')];
      else continue;
      list.push({ okuri, words });
    }
    _kunCache.set(ch, list);
    return list;
  }

  const HAN = /\p{Script=Han}/u;

  // 분할 조각 seg의 마지막 한자에서 활용형이 이어지면 {end, lemma}. 분할기가 이미 더 길게 묶었으면 null.
  function _inflectedAt(s, seg) {
    let p = -1;
    for (let k = seg.end - 1; k >= seg.start; k--) if (HAN.test(s[k])) { p = k; break; }
    if (p < 0) return null;
    let best = -1, okuri = '', bare = -1;
    for (const c of _kunWords(s[p])) {
      for (const w of c.words) {
        const m = matchWord(w, s, p + 1, 0);
        if (m > best) { best = m; okuri = c.okuri; }
        if (w.kind !== 'adj') for (const sf of slotsOf(w).i) if (s.startsWith(sf, p + 1)) bare = Math.max(bare, p + 1 + sf.length);
      }
    }
    const end = Math.max(best, bare);
    if (end < seg.end) return null;
    const lemma = best >= 0 ? s.slice(seg.start, p + 1) + okuri : '';
    return { end, lemma: lemma && lemma !== s.slice(seg.start, end) ? lemma : '' };
  }

  // 스마트폰처럼 분할기가 가타카나 복합어를 둘로 가르는 것을 다시 잇는다.
  function _joinKatakana(s, segs) {
    const KATA = /^[ァ-ヺー]+$/;
    const out = [];
    for (const seg of segs) {
      const prev = out[out.length - 1];
      if (prev && prev.end === seg.start && KATA.test(s.slice(prev.start, prev.end)) && KATA.test(s.slice(seg.start, seg.end))) prev.end = seg.end;
      else out.push({ start: seg.start, end: seg.end });
    }
    return out;
  }

  function _mergeJa(s, segs) {
    segs = _joinKatakana(s, segs);
    const out = [];
    let until = 0;
    for (const seg of segs) {
      if (seg.end <= until) continue;
      if (seg.start < until) { out.push({ start: until, end: seg.end }); until = seg.end; continue; }
      const hit = _inflectedAt(s, seg);
      const r = { start: seg.start, end: hit ? hit.end : seg.end };
      if (hit && hit.lemma) r.lemma = hit.lemma;
      out.push(r);
      until = r.end;
    }
    return out;
  }

  // 브라우저의 중국어 분할은 我的·很大를 한 단어로 묶고 出租车를 쪼갠다. 병음 플러그인이 있으면 한자는 그쪽 나누기를 쓰고,
  // 플러그인이 안 다루는 자리(영문·숫자)만 브라우저 조각으로 채운다.
  function _mergeZh(s, segs) {
    const P = App.Pinyin;
    const han = P && typeof P.tapRanges === 'function' ? P.tapRanges(s) : null;
    if (!han || !han.length) return segs;
    const out = han.slice();
    let h = 0;
    for (const seg of segs) {
      let at = seg.start;
      while (h < han.length && han[h].end <= at) h++;
      for (let k = h; k < han.length && han[k].start < seg.end; k++) {
        if (han[k].start > at) out.push({ start: at, end: han[k].start });
        at = Math.max(at, han[k].end);
      }
      if (at < seg.end) out.push({ start: at, end: seg.end });
    }
    return out.sort((a, b) => a.start - b.start);
  }

  // 일본어·중국어는 띄어쓰기가 없어 브라우저의 단어 분할(Intl.Segmenter)에서 시작한다. 일본어는 위 활용형 묶기로 보정하고,
  // 묶은 단어에는 검색용 사전형 lemma가 붙는다. 그래도 잘못 잘리면 말풍선의 숙어 모드로 골라 붙인다.
  const _segmenters = {};
  function words(text, lang) {
    const s = String(text || '');
    let out = [];
    if (lang === 'ja' || lang === 'zh') {
      const seg = _segmenters[lang] || (_segmenters[lang] = new Intl.Segmenter(lang, { granularity: 'word' }));
      for (const part of seg.segment(s)) {
        if (part.isWordLike) out.push({ start: part.index, end: part.index + part.segment.length });
      }
      out = lang === 'ja' ? _mergeJa(s, out) : _mergeZh(s, out);
    } else {
      const re = /[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*/gu;
      let m;
      while ((m = re.exec(s))) out.push({ start: m.index, end: m.index + m[0].length });
    }
    // 한국어를 배우는 게 아니면 한글은 뜻풀이라 사전에 넘기지 않는다.
    return lang === 'ko' ? out : out.filter((w) => /(?!\p{Script=Hangul})\p{L}/u.test(s.slice(w.start, w.end)));
  }

  // offset이 든 단어의 {start, end}. 단어 밖(띄어쓰기·문장부호·한글)이면 null.
  function wordAt(text, offset, lang) {
    return words(text, lang).find((w) => offset >= w.start && offset < w.end) || null;
  }

  // 숙어 모드에서 단어를 누를 때마다 넣고 뺀다. 마지막 하나는 남긴다(빈 검색어가 안 나오게).
  function togglePick(picked, index) {
    if (!picked.includes(index)) return picked.concat(index).sort((a, b) => a - b);
    return picked.length > 1 ? picked.filter((i) => i !== index) : picked;
  }

  // 고른 단어를 문장 순서대로 이은 검색어. 떨어진 단어(take … into)도 띄어 붙이고, 일본어·중국어의 이웃한
  // 단어만 붙여 쓴다.
  function phrase(list, picked, lang) {
    const tight = lang === 'ja' || lang === 'zh';
    return picked.slice().sort((a, b) => a - b)
      .map((i, n, all) => (n === 0 || (tight && all[n - 1] === i - 1) ? '' : ' ') + list[i]).join('');
  }

  // 단어 하나만 골랐고 사전형(lemma)이 있으면 그것으로 검색하고, 숙어 모드로 여럿을 담으면 문장 그대로 잇는다.
  function query(list, lemmas, picked, lang) {
    if (picked.length === 1 && lemmas && lemmas[picked[0]]) return lemmas[picked[0]];
    return phrase(list, picked, lang);
  }

  const HEAD = 36;     // 말풍선 머리줄 높이
  const BORDER = 2;
  const CROP = 120;     // 네이버 사전 위쪽(로고·검색창)을 가리는 높이의 기본값. 언어별 사전마다 화면이 달라 말풍선의 ▲▼로 맞춘다.
  const CROP_STEP = 20;
  const CROP_MAX = 400;

  // 저장된 언어별 값에 delta를 더한 가리기 높이(0~CROP_MAX). 저장값이 없거나 깨졌으면 기본값에서 시작한다.
  function cropFor(saved, lang, delta) {
    const v = saved && Number.isFinite(saved[lang]) ? saved[lang] : CROP;
    return Math.min(CROP_MAX, Math.max(0, v + (delta || 0)));
  }

  // 사전 페이지 글자를 줄이면 흐려지고 안 읽혀서 늘 100%로 두고, 창 크기만 화면에 맞춘다.
  //  float: 마우스 화면. 사전이 보이는 칸 455×253.
  //  side : 폰 가로. 아래쪽 창은 문장을 다 덮으므로 오른쪽에 세로로 꽉 채운다.
  //  bottom: 폰 세로·좁은 창. 가로로 꽉 채워 아래에 붙인다.
  function layout(vw, vh, touch) {
    let kind, width, height;
    if (touch && vw > vh && vh < 560) {
      kind = 'side';
      width = Math.round(Math.min(420, Math.max(320, vw * 0.52), vw));
      height = vh;
    } else if (touch || vw < 600) {
      kind = 'bottom';
      width = vw;
      height = Math.round(Math.min(360 + HEAD, vh * 0.6));
    } else {
      kind = 'float';
      width = 455 + BORDER * 2;
      height = Math.min(253 + HEAD + BORDER * 2, vh - 12);
    }
    return { kind, width, height, head: HEAD };
  }

  App.DictBubbleCommon = { DICT_URLS, words, wordAt, togglePick, phrase, query, layout, cropFor, CROP_STEP };
})();
