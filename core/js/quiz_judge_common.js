/* =========================================================
 * quiz_judge_common.js — 주관식(직접 입력) 퀴즈의 정답 판정
 * - DOM/전역 상태에 의존하지 않는 순수 함수만 둔다(core 레이어 규칙).
 *   화면(입력칸/버튼)은 js/quiz_render.js, 기록/SRS 반영은 quiz_engine_common.js가 맡는다.
 * - window.App.Quiz.Judge = { splitMeanings, normalize, wordAnswers, judge, isSentencePair }
 *
 * 판정 원칙: "완전히 같아야 정답". 사람이 눈으로 구분하지 않는 차이만 무시한다
 *   - 앞뒤·연속 공백, 한글 뜻의 띄어쓰기, 영문 대소문자, 전각/반각(NFKC)·물결표 〜/～ 차이
 *   - 맨 앞의 "~"("~을 당기다"를 "을 당기다"로)
 *   - 맨 끝의 문장부호 . ? ! 。(빠지거나 달라도 됨. 문장 가운데 부호와 쉼표는 그대로 비교한다)
 *   - 괄호 안 내용 — 뜻의 "(동)", "(명사)" 같은 품사/보충 설명은 정답에 안 들어간다
 * 그 밖의 차이(영어의 띄어쓰기 위치, 조사, 유의어, 장음 ー와 하이픈 -)는 오답이다. 맞는 표현이 틀림 처리되면
 * 화면의 "정답으로 인정" 버튼이 구제한다(js/quiz_render.js 버튼 → quiz_engine_common.js 기록).
 *
 * 뜻이 여럿인 단어: , ; / · (전각 포함)로 나눠 "앞에 나온 뜻 = 메인 뜻"으로 본다.
 *   - 'first'(첫 뜻만): 입력이 첫 뜻과 같아야 정답. 다른 뜻이나 여러 개를 쓰면 오답. 쉼표·세미콜론 앞의 첫 덩어리를
 *     보이는 그대로("사회·경제적인")나 괄호 기호만 걷어("기대하다") 쳐도 정답이고, 정답 칸에도 그 덩어리를 보여 준다.
 *   - 'all'(모두 쓰기): 입력을 같은 구분자로 나눈 집합이 전체 뜻 집합과 같아야 정답(순서 무관).
 * 원문이 문장이면 번역의 쉼표는 뜻 구분이 아니라 문장 부호다 — 나누지 않고 번역 전체와 견주며, 쉼표를 빼고 쳐도 정답이다(isSentencePair).
 * 뒤→앞 방향(뜻을 보고 단어 입력)은 위 규칙 없이 단어 하나와 같아야 한다.
 *   - "colour/color"처럼 / 로 표기가 둘이면 둘 중 하나만 써도 정답("and/or", "1/2"는 나누지 않음 — _slashVariants),
 *     "look (at)"은 괄호를 뺀 "look"과 기호만 뺀 "look at"도 정답.
 *   - 일본어 "愛 (あい)"처럼 맨 끝 괄호 안이 가나뿐이면 그 읽기도 정답(읽기를 쳐서 한자로 바꾸므로
 *     변환 전에 내도 맞혀 준다). 읽기가 여럿이면("言う (いう/ゆう)") 각각 정답, 히라가나/가타카나 차이는
 *     무시, 앞뒤 "-"는 뗀다. 괄호 안이 가나가 아니면("look (at)"의 "at") 따로 정답이 안 된다.
 *   - 단어 중간 괄호("編(み)物 (あみもの)"의 오쿠리가나)는 읽기가 아니다("み"만 쓰면 오답). 괄호만
 *     걷은 "編み物"과 괄호째 뺀 "編物"이 정답이다.
 *   - 가나 규칙은 학습 언어 설정이 아니라 글자(가나)로 판단한다(영어 단어엔 안 걸리고, 설정이
 *     리스트와 어긋나도 틀리지 않는다). 중국어 병음은 아직 다루지 않는다.
 * ========================================================= */

(function () {
  'use strict';

  window.App = window.App || {};
  window.App.Quiz = window.App.Quiz || {};

  const PAREN_RE = /\([^()]*\)|（[^（）]*）/g;
  // 읽기(히라가나·가타카나·장음)뿐인지 — NFKC 뒤라 반각 가타카나도 여기 들어온다.
  const KANA_ONLY_RE = /^[\u3040-\u309f\u30a0-\u30ff]+$/;
  // 단어 맨 끝 괄호(읽기 자리)와, 바로 뒤에 글자가 붙은 단어 중간 괄호(오쿠리가나 자리).
  const TAIL_PAREN_RE = /\s*(?:\(([^()]*)\)|（([^（）]*)）)\s*$/;
  const MID_PAREN_RE = /(?:\(([^()]*)\)|（([^（）]*)）)(?=\S)/g;
  const READING_SEP_RE = /[・/,、，]/;
  const MEANING_SEP_RE = /[,;/·、，；]/;

  // NFKC: 전각/반각(３０↔30, ＡＢＣ↔ABC, ｶﾅ↔カナ, 전각 공백)을 같은 글자로 본다 — 일본어 키보드·PDF에서
  // 폭만 다른 글자가 섞여 들어와 맞는 답이 틀리는 걸 막는다. 물결표 〜(U+301C)는 NFKC가 ～(U+FF5E)와
  // 달리 그대로 두므로 따로 ~ 로 통일한다. 정답과 입력 양쪽에 같은 규칙을 적용하므로 표기 차이만 사라진다.
  // 굽은 따옴표(’‘“”)는 곧은 따옴표로 통일한다 — 아이폰 키보드가 ' 를 ’ 로 자동 바꿔서, 맞게 쳐도 오답이 된다.
  function normalize(s) {
    return String(s == null ? '' : s).normalize('NFKC').replace(/[〜～]/g, '~')
      .replace(/[’‘]/g, "'").replace(/[“”]/g, '"')
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }

  // normalize를 거친 글자에 쓴다(전각 ？！는 거기서 반각이 된다). 부호뿐이면 그대로 둔다.
  function _dropEndMark(n) {
    return n.replace(/[\s.?!。]+$/, '') || n;
  }

  // 한글 뜻은 띄어쓰기 위치가 사람마다 달라("포기 하다"/"포기하다") 공백을 뺀 채 비교한다. 영어는 공백이 뜻을 가르므로 그대로.
  const HANGUL_RE = /[가-힣]/;
  // 맨 앞 "~"("~을 당기다")는 자리 표시라 빼고 쳐도 정답.
  function _key(s) {
    const n = _dropEndMark(normalize(s).replace(/^~\s*/, ''));
    return HANGUL_RE.test(n) ? n.replace(/\s+/g, '') : n;
  }

  function _stripParens(s) {
    // 겹친 괄호("(take=걸리다(시간))")는 안쪽부터 걷어야 닫는 괄호가 남지 않는다.
    let out = String(s == null ? '' : s), prev;
    do { prev = out; out = out.replace(PAREN_RE, ' '); } while (out !== prev);
    return out;
  }

  // "a/b"가 같은 낱말의 두 표기인가 — 첫 글자만 보면 "his/her", "this/that"도 한쪽만 쳐서 맞는다.
  // 한 글자 차이(인접 글자 뒤바뀜 포함: color, grey, center)이거나, 5자 이상이면 두 글자 차이(program/programme)까지.
  function _isSpellingPair(a, b) {
    if (a[0] !== b[0]) return false;
    const d = [];
    for (let i = 0; i <= a.length; i++) {
      d.push([i]);
      for (let j = 1; j <= b.length; j++) {
        if (i === 0) { d[0][j] = j; continue; }
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    const diff = d[a.length][b.length];
    return diff <= 1 || (diff === 2 && Math.min(a.length, b.length) >= 5);
  }

  // 뜻 구분자로 나누되, 영문자·숫자 사이의 '/'는 철자 변형(colour/color)일 때만 자른다 —
  // "24/7", "TCP/IP", "and/or"의 한쪽만 쳐도 맞는 것을 막는다(단어 쪽 _slashVariants와 같은 기준).
  // Safari 15.4에는 lookbehind가 없어 글자를 하나씩 보며 판단한다.
  function _splitMeaningSeps(s) {
    const out = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (!MEANING_SEP_RE.test(c)) { cur += c; continue; }
      if (c === '/') {
        const l = cur.match(/[A-Za-z0-9]+$/);
        const r = s.slice(i + 1).match(/^[A-Za-z0-9]+/);
        if (l && r && (/\d/.test(l[0] + r[0]) || !_isSpellingPair(l[0].toLowerCase(), r[0].toLowerCase()))) { cur += c; continue; }
      }
      out.push(cur); cur = '';
    }
    out.push(cur);
    return out;
  }

  // 뜻 문자열 → 뜻 목록(앞에 나온 것이 메인). 괄호 내용은 빼고 구분자로 나눈다.
  // 전체가 괄호뿐이라 다 지워지면 원문을 하나의 뜻으로 돌려준다(빈 정답이 되지 않게).
  function splitMeanings(text) {
    // 뜻 줄 앞의 품사 도장(core/js/pos_stamp_common.js)은 정답이 아니다.
    const PS = window.App && window.App.PosStamp;
    const raw = String(PS ? PS.strip(text) : (text == null ? '' : text)).trim();
    if (!raw) return [];
    const parts = _splitMeaningSeps(_stripParens(raw))
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return parts.length ? parts : [raw.replace(/\s+/g, ' ')];
  }

  // 괄호 밖의 구분자에서만 나눈다 — "look (at/into)", "(~을, ~를) 당기다"의 괄호 속 구분자로 조각이 깨지지 않게.
  function _splitOutsideParens(s, seps) {
    const out = [];
    let depth = 0, cur = '';
    for (const c of String(s)) {
      if (c === '(' || c === '（') depth++;
      else if ((c === ')' || c === '）') && depth > 0) depth--;
      if (depth === 0 && seps.includes(c)) { out.push(cur); cur = ''; } else cur += c;
    }
    out.push(cur);
    return out.map((p) => p.trim()).filter(Boolean);
  }

  // 단어의 '/'는 표기 차이(colour/color)일 때만 "둘 중 하나"로 본다. 라틴 글자·숫자가 든 조각은 _isSpellingPair로
  // 가린다 — "and/or", "his/her", "1/2"는 통째로 한 답이다. 한자·가나뿐인 조각("言う/云う")은 예전처럼 나눈다.
  function _slashVariants(f) {
    const parts = _splitOutsideParens(f, '/').map(normalize).filter(Boolean);
    if (parts.length < 2) return [];
    if (parts.every((p) => !/[a-z0-9]/.test(p))) return parts;
    return parts.every((p) => _isSpellingPair(parts[0], p)) ? parts : [];
  }

  // 화면에 보이는 첫 뜻 덩어리(쉼표·세미콜론 앞, 괄호·가운뎃점·'/' 그대로). "사회·경제적인", "기대(하다)"를
  // 보이는 그대로 치거나 정답 칸에 온전히 보여 주려고 splitMeanings의 첫 조각("사회", "기대")과 따로 둔다.
  function _firstChunk(text) {
    const PS = window.App && window.App.PosStamp;
    const raw = String(PS ? PS.strip(text) : (text == null ? '' : text)).trim();
    return (_splitOutsideParens(raw, ',;、，；')[0] || '').replace(/\s+/g, ' ');
  }

  // 가타카나 → 히라가나(장음 ー 등 그 밖의 글자는 그대로). 읽기끼리 비교할 때만 쓴다.
  function toHiragana(s) {
    return String(s).replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  }

  // 단어 맨 끝 괄호 안의 가나 읽기 목록(히라가나로 맞춤). 가나가 아닌 조각은 버린다.
  function _readings(raw) {
    const m = raw.match(TAIL_PAREN_RE);
    if (!m) return [];
    return String(m[1] != null ? m[1] : m[2]).split(READING_SEP_RE)
      .map((r) => normalize(r).replace(/^[-*\s]+|[-*\s]+$/g, ''))
      .filter((r) => r && KANA_ONLY_RE.test(r))
      .map(toHiragana);
  }

  // 단어 하나에 대해 정답으로 인정하는 정규화된 표기 목록.
  function wordAnswers(word) {
    const raw = String(word == null ? '' : word).trim();
    if (!raw) return [];
    // 괄호 기호만 걷은 형태도 둔다 — "look (at)"를 "look at"으로 쳐도 맞게.
    // 괄호 안 '/'는 선택지라 하나씩 펼친다("look (at/into)" → "look at", "look into"). 통째로 걷으면 '/'로 쪼개져 "into"만 정답이 된다.
    const forms = [raw, _stripParens(raw)];
    const pm = raw.match(/\(([^()]*)\)|（([^（）]*)）/);
    if (pm) String(pm[1] != null ? pm[1] : pm[2]).split('/').forEach((alt) => forms.push(raw.replace(pm[0], alt)));
    else forms.push(raw.replace(/[()（）]/g, ''));
    // 단어 중간 괄호(오쿠리가나): 괄호만 걷은 형태(編み物)와 괄호째 뺀 형태(編物), 각각 끝 괄호(읽기)를 뗀 것까지.
    // (MID_PAREN_RE는 g 플래그라 test()가 lastIndex를 남기므로 확인은 g 없는 복사본으로 한다.)
    if (new RegExp(MID_PAREN_RE.source).test(raw)) {
      [raw.replace(MID_PAREN_RE, (_, a, b) => (a != null ? a : b)), raw.replace(MID_PAREN_RE, '')].forEach((f) => {
        forms.push(f, f.replace(TAIL_PAREN_RE, ''));
      });
    }
    // 끝 괄호 안 가나 읽기(머리말 참고).
    _readings(raw).forEach((r) => forms.push(r));
    const out = [];
    // 맨 앞 "~"를 빼고 쳐도 정답(뜻 쪽 _key와 같은 기준).
    forms.push(...forms.map((f) => f.replace(/^\s*[~〜～]\s*/, '')));
    forms.forEach((f) => {
      const n = normalize(f);
      if (n && !out.includes(n)) out.push(n);
      _slashVariants(f).forEach((na) => { if (!out.includes(na)) out.push(na); });
    });
    return out;
  }

  function _sameSet(a, b) {
    if (a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false;
    return true;
  }

  // 단어/문장 기준은 검색 필터와 같은 entryTextKind를 쓴다. 첫 덩어리가 이미 문장으로 끝났으면("잘 지내?, 어떻게 지내?")
  // 쉼표 뒤는 다른 번역이므로 단어처럼 나눠 본다.
  function isSentencePair(item) {
    const kindOf = window.App.Search && window.App.Search.entryTextKind;
    const meaning = String((item && item.meaning) || '').trim();
    if (!meaning || !kindOf || kindOf(item.word) !== 'sentence') return false;
    return !/[.?!。？！]\s*[,;、，；]/.test(meaning);
  }

  /**
   * @param {'wordToMeaning'|'meaningToWord'} direction 문제로 보여준 쪽 기준
   * @param {{word:string, meaning:string}} item
   * @param {string} input 사용자가 입력한 문자열
   * @param {{multi?:'first'|'all'}} [opts]
   * @returns {{ok:boolean, expected:string, judgeable:boolean}} expected는 화면에 보여줄 정답
   */
  function judge(direction, item, input, opts) {
    const multi = (opts && opts.multi === 'all') ? 'all' : 'first';
    const typed = normalize(input);

    if (direction === 'meaningToWord') {
      const answers = wordAnswers(item && item.word).map(_dropEndMark);
      const typedWord = _dropEndMark(typed);
      // 가나로만 입력했으면 가타카나를 히라가나로 바꾼 것도 맞춰 본다(읽기는 히라가나로 들어 있다).
      const typedHira = KANA_ONLY_RE.test(typedWord) ? toHiragana(typedWord) : typedWord;
      return {
        ok: !!typed && (answers.includes(typedWord) || answers.includes(typedHira)),
        expected: String((item && item.word) || '').trim(),
        judgeable: answers.length > 0
      };
    }

    const meanings = splitMeanings(item && item.meaning);
    if (!meanings.length) return { ok: false, expected: '', judgeable: false };

    if (isSentencePair(item)) {
      const PS = window.App.PosStamp;
      const whole = String(PS ? PS.strip(item.meaning) : item.meaning).trim();
      const key = (s) => _key(String(s).replace(/[,，、]/g, ' '));
      const accept = [_stripParens(whole), whole, whole.replace(/[()（）]/g, '')].map(key);
      const typedKeys = [key(input), key(_stripParens(input))].filter(Boolean);
      return { ok: typedKeys.some((k) => accept.includes(k)), expected: whole, judgeable: true };
    }

    if (multi === 'all') {
      const want = new Set(meanings.map(_key));
      const got = new Set(splitMeanings(input).map(_key));
      return { ok: got.size > 0 && _sameSet(want, got), expected: meanings.join(', '), judgeable: true };
    }
    // 첫 조각(괄호 뺌) 외에 보이는 첫 덩어리 그대로·괄호 기호만 걷은 꼴("기대하다", "~을 당기다")도 받는다.
    // 입력의 괄호 내용도 빼 본다("달리다 (빨리)"를 그대로 쳐도 정답).
    const chunk = _firstChunk(item && item.meaning) || meanings[0];
    const accept = [meanings[0], chunk, chunk.replace(/[()（）]/g, '')].map(_key);
    const typedKeys = [_key(input), _key(_stripParens(input))].filter(Boolean);
    return { ok: typedKeys.some((k) => accept.includes(k)), expected: chunk, judgeable: true };
  }

  window.App.Quiz.Judge = { splitMeanings, normalize, wordAnswers, judge, isSentencePair };
})();
