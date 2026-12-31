/* =========================================================
 * plugins/ipa/ipa_core.js — 영어 단어 → 발음기호 조회·표기 변환(순수 함수)
 * - 선택 플러그인: plugins/ipa 폴더를 지우면 기능이 통째로 빠진다(index.html의 data-optional 줄은 남아도 된다).
 * - DOM에 의존하지 않는다(화면은 ipa_ui.js).
 * - 데이터: ipa_data_en.js(CMUdict 생성물, App.IPA.dataEn) + ipa_extra_en.js(사람이 고치는 보충, App.IPA.extraEn).
 *   보충(extraEn)은 사전에 없는 단어만 채운다 — 사전 값을 덮지 않아야 다시 빌드해도 결과가 흔들리지 않는다.
 *   사전의 첫 발음이 강의와 다른 몇 단어만 firstEn(우선 목록)이 맨 앞에 끼워 넣는다.
 * - 데이터는 ARPAbet(강세 숫자)이고 보일 때 표준 IPA로 바꾼다.
 * - window.App.IPA.{keyOf, lookup, toIPA, splitStress, attribution}
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};
  const P = window.App.IPA = window.App.IPA || {};

  const ATTRIBUTION = { text: 'CMU Pronouncing Dictionary (BSD, © 1993-2015 Carnegie Mellon University)', url: 'https://github.com/cmusphinx/cmudict' };

  // tools/build-ipa-data.js의 CODE를 뒤집은 것 — 생성 데이터는 음소 하나가 글자 하나(모음 뒤엔 강세 1·2).
  const DECODE = {
    A: 'AA', E: 'AE', U: 'AH', O: 'AO', W: 'AW', Y: 'AY', H: 'EH', R: 'ER', J: 'EY', I: 'IH', K: 'IY', G: 'OW', B: 'OY', V: 'UH', X: 'UW',
    b: 'B', c: 'CH', d: 'D', e: 'DH', f: 'F', g: 'G', h: 'HH', j: 'JH', k: 'K', l: 'L', m: 'M', n: 'N', q: 'NG', p: 'P',
    r: 'R', s: 'S', x: 'SH', t: 'T', o: 'TH', v: 'V', w: 'W', y: 'Y', z: 'Z', i: 'ZH'
  };

  // 둘 다 r·g는 보통 글자로 둔다 — ɹ·ɡ는 같은 소리인데 낯설어 읽기만 어렵다.
  const VOWELS = { AA: 'ɑ', AE: 'æ', AH: 'ə', AH1: 'ʌ', AO: 'ɔ', AW: 'aʊ', AY: 'aɪ', EH: 'ɛ', ER: 'ɚ', ER1: 'ɝ', EY: 'eɪ', IH: 'ɪ', IY: 'i', OW: 'oʊ', OY: 'ɔɪ', UH: 'ʊ', UW: 'u' };
  const CONSONANTS = { CH: 'tʃ', JH: 'dʒ', SH: 'ʃ', ZH: 'ʒ', TH: 'θ', DH: 'ð', NG: 'ŋ', HH: 'h', Y: 'j' };

  // 강세 기호는 음절 첫머리에 둔다. 앞 모음과의 사이 자음 중 영어 첫소리로 가능한 가장 긴 꼬리를 그 음절로 본다.
  const ONSETS2 = new Set(('P R,B R,T R,D R,K R,G R,F R,TH R,SH R,P L,B L,K L,G L,F L,S L,S P,S T,S K,S M,S N,S F,' +
    'S W,T W,D W,K W,G W,TH W,HH W,P Y,B Y,K Y,G Y,F Y,V Y,M Y,HH Y,D Y,T Y,N Y,TH Y,' +
    'S P R,S T R,S K R,S P L,S K W,S K Y,S P Y,S T Y').split(','));
  function _isOnset(cons) {
    if (cons.length === 0) return true;
    if (cons.length === 1) return cons[0] !== 'NG';
    return ONSETS2.has(cons.join(' '));
  }

  // ARPAbet 한 발음 → [{p, s}] (모음만 s에 '0'/'1'/'2'; 보충 파일만 '3'=강세 기호 없이 길게 적는 모음). 보충 파일은 띄어 쓴 ARPAbet, 생성 데이터는 줄인 글자다.
  // 둘은 글자 모양만으로 가를 수 없어("AE1"이 양쪽 다 된다) 어디서 왔는지로 고른다.
  function _tokens(raw, spaced) {
    const s = String(raw).trim();
    if (spaced) {
      return s.split(/\s+/).map((t) => {
        const m = /^([A-Z]+)([0123]?)$/.exec(t);
        return { p: m ? m[1] : t, s: m && m[2] ? m[2] : '' };
      });
    }
    const out = [];
    for (let i = 0; i < s.length; i++) {
      const p = DECODE[s[i]];
      if (!p) continue;
      const isVowel = s[i] >= 'A' && s[i] <= 'Z';
      let stress = isVowel ? '0' : '';
      if (isVowel && (s[i + 1] === '1' || s[i + 1] === '2')) stress = s[++i];
      out.push({ p, s: stress });
    }
    return out;
  }

  const isVowel = (t) => t.s !== '';
  const SYLLABIC_L_AFTER = new Set(['P', 'B', 'T', 'D', 'K', 'G']);
  // dis-·mis- 뒤 s는 접두사에 붙는다(misled mis-led, dislike dis-like). 영어 첫소리표대로면 mi-sled가 된다.
  const PREFIX_S_BEFORE = new Set(['L', 'M', 'N']);
  // 강세 모음이 이만큼만 다른 두 발음은 같은 단어의 흔한 변이라 두 번째로 보일 이유가 없다(get git, arrow erou, caution kɔːʃən).
  const SIMILAR_VOWELS = new Set(['AA AO', 'EH IH', 'AE EH', 'IH IY', 'AH IH']);
  // 규칙으로는 못 거르는 특이 두 번째 발음(fine ˈfinə, does diz, korea ˈkriːə).
  const NO_SECOND = new Set(['fine', 'does', 'korea']);
  // 규칙은 지우지만 뜻 있는 변이(tear ter·tir 눈물/찢다).
  const KEEP_SECOND = new Set(['tear']);

  // 표기와 상관없이 발음을 가다듬는다. 반환 토큰의 x는 화면에서 그리지 않을 것, r은 ER에서 떼어 낸 r이다.
  function _prepare(raw, spaced) {
    const toks = _tokens(raw, spaced);
    // 주강세가 둘이면 첫째만 남긴다(overhead ˈouvərˌhed) — 합성어는 사전이 1을 두 번 적는다.
    let seen = false;
    toks.forEach((t) => { if (t.s === '1') { if (seen) t.s = '2'; seen = true; } });
    // 맨 끝 모음이 부강세 IY면 약한 끝소리다(library, probably) — 짧은 i로 적고 강세 기호도 달지 않는다.
    const last = toks[toks.length - 1];
    if (last && last.p === 'IY' && last.s === '2') last.s = '0';
    // r이 다음 음절 첫소리라 강세 기호가 r 앞에 와야 한다(direction dəˈrekʃən). 강세 없는 ER가 강세 모음 앞에 올 때만 갈라 둔다 — 나머지는 표기가 그대로여야 한다.
    const out = [];
    toks.forEach((t, i) => {
      const next = toks[i + 1];
      if (t.p === 'ER' && t.s === '0' && next && (next.s === '1' || next.s === '2')) { out.push({ p: 'ER', s: t.s, noR: true }); out.push({ p: 'R', s: '' }); } else out.push(t);
    });
    const n = out.length;
    if (n >= 3 && out[n - 1].p === 'L' && out[n - 2].p === 'AH' && out[n - 2].s === '0' && SYLLABIC_L_AFTER.has(out[n - 3].p)) out[n - 2].x = true;
    return out;
  }

  // opts.stress: 강세 기호 ˈ/ˌ 보이기(기본 true)
  function _render(toks, opts) {
    const stress = !(opts && opts.stress === false);
    const V = VOWELS;
    const marks = {};
    // 1음절은 강세가 어디인지 고를 게 없어 기호가 잡음만 된다(CMUdict는 1음절도 강세 1로 적는다). 두 단어 표제도 발음 전체로 센다.
    if (stress && toks.filter((t) => t.s).length > 1) {
      let start = 0;
      toks.forEach((t, i) => {
        if (!t.s) return;
        if (t.s === '1' || t.s === '2') {
          let j = start;
          if (start > 0) while (j < i && !_isOnset(toks.slice(j, i).map((x) => x.p))) j++;
          if (j === 2 && start === 2 && (toks[0].p === 'M' || toks[0].p === 'D') && toks[1].p === 'IH' && toks[1].s === '0' &&
            toks[2].p === 'S' && toks[3] && PREFIX_S_BEFORE.has(toks[3].p)) j = 3;
          marks[j] = t.s === '1' ? 'ˈ' : 'ˌ';
        }
        start = i + 1;
      });
    }
    return toks.map((t, i) => {
      let sym;
      if (t.noR) sym = t.s !== '0' ? 'ɜ' : 'ə';
      else if (t.s) sym = ((t.s !== '0' && V[t.p + '1']) || V[t.p] || t.p.toLowerCase());
      else sym = CONSONANTS[t.p] || t.p.toLowerCase();
      return (marks[i] || '') + sym;
    }).join('');
  }

  // packed: raw가 생성 데이터의 줄인 글자(아니면 보충 파일처럼 띄어 쓴 ARPAbet)
  function toIPA(raw, opts, packed) {
    return _render(_prepare(raw, !packed), opts);
  }

  // 키 규칙은 tools/build-ipa-data.js와 같아야 한다(둘 다 App.Text.dictSearchTerm + 소문자).
  // 카드 글자 끝의 마침표·물음표 같은 문장부호와 굽은 따옴표(’)만 더 정리한다.
  function keyOf(word) {
    const T = window.App.Text;
    const raw = String(word == null ? '' : word);
    const term = (T && typeof T.dictSearchTerm === 'function') ? T.dictSearchTerm(raw) : raw.trim();
    return term.toLowerCase().replace(/[‘’]/g, "'").replace(/^[^a-z']+|[^a-z']+$/g, '');
  }

  // 같은 단어의 발음끼리 견주는 값: 주강세 모음이 몇 번째인지, 그 모음이 무엇인지, 강세·`ER` 쪼개기를 뺀 음소 줄.
  function _info(raw, packed) {
    const raws = _tokens(raw, !packed);
    const vowels = raws.filter(isVowel);
    let idx = vowels.findIndex((t) => t.s === '1');
    if (idx < 0) idx = Math.max(0, vowels.findIndex((t) => t.s === '2'));
    const lastV = vowels[vowels.length - 1];
    return {
      toks: _prepare(raw, !packed), idx, vowel: vowels[idx] ? vowels[idx].p : '',
      // 동사 -ate의 -ˌeit(estimate v)와 s/z 쌍의 z(use v)는 품사로 순서를 정하는 열쇠다.
      tailEit: !!lastV && lastV.p === 'EY' && lastV.s !== '1', zCount: raws.filter((t) => t.p === 'Z').length,
      vowelCount: vowels.length, primaries: raws.filter((t) => t.s === '1').length, sig: raws.map((t) => t.p).join(' ')
    };
  }

  // 두 발음을 견줄 때 없는 셈 치는 소리: 약화 모음(강세 없는 ə/i 차이 — EY0 같은 온전한 모음은 아니다), r이 빠진 변이,
  // 반모음 j, h(hw-), 자음 무리 안에서 빠지고 끼는 파열음(last læs, lengthen leŋkθən, enterprise ˈenərˌpraiz).
  const IGNORABLE = new Set(['R', 'Y', 'HH']);
  const REDUCED = new Set(['AH', 'IH', 'EH', 'AE', 'IY', 'ER', 'UH', 'UW']);
  const CLUSTER_STOPS = new Set(['T', 'K', 'D', 'P', 'G']);
  function _skeleton(toks) {
    const isCons = (t) => !!t && t.s === '';
    const base = toks.filter((t) => !(t.s === '0' && REDUCED.has(t.p)) && !IGNORABLE.has(t.p));
    // 약화 모음을 걷어 낸 뒤의 자음 무리로 판다 — 한쪽만 모음이 빠진 변이(literally litrəli)도 같은 모양이 되게.
    const kept = base.filter((t, i) => !(CLUSTER_STOPS.has(t.p) && (isCons(base[i - 1]) || isCons(base[i + 1]))));
    // 약화 모음이 통째로 빠진 변이(probably praːbli)는 같은 자음이 붙어 남으니 하나로 본다.
    return kept.filter((t, i) => !(t.s === '' && i > 0 && kept[i - 1].p === t.p));
  }
  const _similar = (a, b) => a === b || SIMILAR_VOWELS.has(a + ' ' + b) || SIMILAR_VOWELS.has(b + ' ' + a);

  // 두 번째 이후 발음을 보일 만한가. 지우는 건 강세 없는 모음만 다르거나 r이 빠진 변이, 강세 모음이 비슷한 소리(get git)일 때뿐이다.
  // 강세 자리·부강세 모음(ˌeit vs ət)·자음(use s/z)이 다르면 남긴다.
  function _worthShowing(first, o) {
    const a = _skeleton(first.toks), b = _skeleton(o.toks);
    if (a.length !== b.length) return true;
    return a.some((t, i) => {
      const u = b[i];
      if (t.s === '' || u.s === '') return t.p !== u.p;
      return t.s !== u.s || !_similar(t.p, u.p);
    });
  }

  // 발음 후보를 품사 순서까지 정렬해 돌려준다(없는 단어는 null).
  function _items(word, opts) {
    const key = keyOf(word);
    if (!key) return null;
    const data = P.dataEn && P.dataEn[key];
    const hit = data || (P.extraEn && P.extraEn[key]);
    if (!hit) return null;
    const first = P.firstEn && P.firstEn[key];
    // 사전에 동사 발음이 아예 없는 단어(house v hauz)는 동사 카드에서만 끼워 넣는다 — 명사 카드엔 없어야 한다.
    const verbOnly = opts && opts.pos === 'verb' && P.verbEn && P.verbEn[key];
    let items = String(hit).split('|').map((r) => _info(r, !!data));
    if (first) items.unshift(_info(first, false));
    if (verbOnly) items.push(_info(verbOnly, false));
    // 주강세가 둘인 쪽은 같은 음소에 주강세가 하나인 변이가 있으면 그쪽이 맞다(navigation: 사전이 AE1·AE2 두 줄로 적음).
    items = items.filter((a) => !(a.primaries > 1 && items.some((b) => b.primaries === 1 && b.sig === a.sig)));
    const pos = opts && opts.pos;
    const shortWord = items.every((it) => it.vowelCount <= 2);
    if (items.length > 1 && (pos === 'verb' || pos === 'noun' || pos === 'adj')) {
      const sign = pos === 'verb' ? -1 : 1;
      const byIdx = pos === 'verb' || shortWord;
      // 동사: 뒤 강세·-eit·z가 먼저, 명사·형용사: 앞 강세·-ət·s가 먼저. 앞 열쇠가 같을 때만 다음 열쇠를 본다.
      const rank = (x) => [byIdx ? sign * x.idx : 0, sign * (x.tailEit ? 1 : 0), sign * x.zCount];
      items = items.map((it, i) => ({ it, i })).sort((a, b) => {
        const ra = rank(a.it), rb = rank(b.it);
        for (let k = 0; k < ra.length; k++) if (ra[k] !== rb[k]) return ra[k] - rb[k];
        return a.i - b.i;
      }).map((x) => x.it);
    }
    return { key, items };
  }

  // 표기로 바꾼 발음 배열(앞이 기본) 또는 null. opts.pos(noun|verb|adj…, 카드의 품사 묶음)가 있으면
  // 강세 자리가 갈리는 단어(subject, record)에서 명사·형용사는 앞 음절 강세를, 동사는 뒤 음절 강세를 먼저 준다.
  function lookup(word, opts) {
    const found = _items(word, opts);
    if (!found) return null;
    const { key, items } = found;
    const shown = [];
    items.forEach((it, i) => {
      if (i > 0 && (NO_SECOND.has(key) || !(KEEP_SECOND.has(key) || _worthShowing(items[0], it)))) return;
      const s = _render(it.toks, opts);
      if (shown.indexOf(s) < 0) shown.push(s);
    });
    return shown;
  }

  function attribution() { return ATTRIBUTION; }

  // 화면이 강세 기호만 따로 키우도록 [글자, 'ˈ', 글자…]로 나눈다(빈 조각은 뺀다). toIPA 문자열은 그대로 둔다 — 테스트·다른 쓰임이 문자열을 기대해서.
  function splitStress(s) {
    return String(s).split(/([ˈˌ])/).filter((x) => x !== '');
  }

  P.keyOf = keyOf;
  P.lookup = lookup;
  P.toIPA = toIPA;
  P.splitStress = splitStress;
  P.attribution = attribution;
})();
