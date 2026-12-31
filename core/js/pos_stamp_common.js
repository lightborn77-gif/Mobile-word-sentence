/* =========================================================
 * pos_stamp_common.js — 단어 리스트 뜻 줄의 품사 도장 "〔v〕 고문하다" 읽기/떼기/찍기(순수 함수)
 * - App.PosStamp.{parse, strip, stripAll, group, label, format, CODES}
 * - 도장은 리스트에 미리 찍어 둔 품사라 뜻 어미로 추정한 것보다 믿을 만하다 — 퀴즈 품사는 도장이 있으면 도장,
 * - 화면·TTS·채점·"같은 뜻" 비교에서는 strip()으로 떼고 본다(TTS는 파생어 줄 가운데 도장까지 stripAll())(카드는 "품사 보기"를 켜면 label()을 꼬리표로 따로 붙인다). 저장·편집·내보내기 원문에는 그대로 남는다
 *   (도장 없는 옛 리스트와 같은 단어로 보여야 해서 북마크 키도 뗀 값으로 만든다).
 * - 대괄호 모양을 〔〕로 한 이유: ( )·[ ]는 이미 뜻의 일부("사각(형)", "(N3)")로 쓰여 겹친다.
 * ========================================================= */
(function () {
  'use strict';

  // 코드 → 퀴즈가 쓰는 4묶음. 4개 밖의 코드는 가장 가까운 묶음으로 읽는다(대명사·수사는 명사처럼 쓰이는 등).
  const CODES = {
    n: 'noun', pron: 'noun', num: 'noun',
    v: 'verb', aux: 'verb',
    adj: 'adj', prenom: 'adj',
    adv: 'adv', conj: 'adv', interj: 'adv', prep: 'adv', part: 'adv'
  };
  // 세부(일본어 활용형 등)는 앱이 묶음만 쓰므로 모양만 검사한다: 5/1/suru/kuru(동사), i/na(형용사) 등.
  const ONE = '(?:' + Object.keys(CODES).join('|') + ')(?::[a-z0-9]+)?';
  const STAMP_RE = new RegExp('^\\s*〔(' + ONE + '(?:·' + ONE + ')*)〕 ?');

  // 뜻 줄 → { pos: [{ code, detail }], rest } | null(도장 없음). 맨 앞에 있는 것만 도장으로 본다.
  function parse(meaning) {
    const s = String(meaning == null ? '' : meaning);
    const m = s.match(STAMP_RE);
    if (!m) return null;
    const pos = m[1].split('·').map((p) => {
      const i = p.indexOf(':');
      return i === -1 ? { code: p, detail: '' } : { code: p.slice(0, i), detail: p.slice(i + 1) };
    });
    return { pos, rest: s.slice(m[0].length) };
  }

  function strip(meaning) {
    const p = parse(meaning);
    return p ? p.rest : String(meaning == null ? '' : meaning);
  }

  // 줄 안의 도장을 모두 뗀다 — 파생어 줄("industrial 〔adj〕 산업의 / ...")은 도장이 가운데에도 있어 strip()으로는
  // 남고, TTS가 "adj"를 영어로 읽는다. 화면은 파생어 품사를 보여 줘야 하므로 낭독 직전에만 쓴다.
  const STAMP_ANY_RE = new RegExp('\\s*〔' + ONE + '(?:·' + ONE + ')*〕', 'g');
  function stripAll(text) {
    return String(text == null ? '' : text).replace(STAMP_ANY_RE, ' ');
  }

  // 대표 품사 묶음('noun'|'verb'|'adj'|'adv') — 품사가 여럿이면 첫 번째. 도장이 없으면 null.
  function group(meaning) {
    const p = parse(meaning);
    return p ? CODES[p.pos[0].code] : null;
  }

  // 카드 꼬리표 글자("명·する동"). 영어 화면은 코드 그대로. 도장이 없으면 '' — 추정값은 틀릴 수 있어 보이지 않는다.
  // 일본어 세부는 활용을 외울 때 필요해 묶음 대신 세부 이름으로 보인다.
  const KO = {
    n: '명', pron: '대', num: '수', v: '동', aux: '조동', adj: '형', prenom: '연체',
    adv: '부', conj: '접속', interj: '감탄', prep: '전치', part: '조사'
  };
  const KO_DETAIL = { 'v:5': '5단동', 'v:1': '1단동', 'v:suru': 'する동', 'v:kuru': 'くる동', 'adj:i': 'い형', 'adj:na': 'な형' };
  function label(meaning, uiLang) {
    const p = parse(meaning);
    if (!p) return '';
    return p.pos.map(({ code, detail }) => {
      const full = detail ? code + ':' + detail : code;
      return uiLang === 'en' ? full : (KO_DETAIL[full] || KO[code]);
    }).join('·');
  }

  // 도장 찍기(이미 있으면 바꿔 찍는다). posText는 "n·v:suru" 같은 도장 속 글자. 모양이 틀리면 null.
  function format(posText, meaning) {
    const stamp = '〔' + String(posText || '').trim() + '〕 ';
    const rest = strip(meaning);
    const out = stamp + rest;
    const p = parse(out);
    return (p && p.rest === rest) ? out : null;
  }

  window.App = window.App || {};
  window.App.PosStamp = { parse, strip, stripAll, group, label, format, CODES };
})();
