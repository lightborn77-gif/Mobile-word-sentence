/* =========================================================
 * text_clean_common.js — 화면 표시·TTS 낭독 직전의 텍스트 정제(순수 함수) + 괄호 처리 켜짐/꺼짐 상태
 * - App.Text.{stripParenthetical, stripAlternateSlash, stripPosStamp, displayText, quizText, cleanTextForTTS}
 * - App.Text.{getSkipParen, setSkipParen, getHideParen, setHideParen}: 상태만 바꾼다(저장·버튼 표시 없음).
 *   저장/복원과 헤더 버튼(🔇()/🔊(), 🚫()/🔍())은 js/paren_toggle.js(App.Paren.*)가 맡는다.
 * ========================================================= */
(function () {
'use strict';

/* ── TTS 발음용 텍스트 정제 ──────────────────────────────────────
 * 언어별 유효 문자 범위를 화이트리스트로 두고 그 외(이모지, 괄호, 품사 표기 등 부가 기호)만 제거한다. 특정
 * 언어(영어) 문자만 허용하는 방식이 아니라 어떤 학습 언어든 본문 문자가 지워지지 않는다.
 * study_lang_detect_common.js의 SCRIPT_TEST(파싱 시 word/meaning "판별")와 목적이 달라 별도로 둔다 —
 * 이쪽은 "허용 문자 필터"다.
 */
// 문장부호는 TTS 억양/쉼에 직접 영향을 주므로 남긴다(물음표/마침표가 지워지면 의문문 억양이 안 나오고 문장 사이 쉼도 사라진다).
// 허용 부호는 언어별로 다르다: 라틴·키릴·한글·힌디는 ASCII ,.!?, 중국어·일본어는 전각 ，。！？ 등, 아랍어는 ،؟.! 만.
// 제거 대상은 어디까지나 이모지·품사표기 같은 "부가 기호"이지 구두점이 아니다.
const _PUNCT = "\\s\\-'’\".,!?;:…";

const TTS_ALLOWED_CHARS = {
    en: new RegExp("[^A-Za-zÀ-ÿ0-9" + _PUNCT + "]", 'g'),
    ko: new RegExp("[^가-힣ㄱ-ㅎㅏ-ㅣA-Za-z0-9" + _PUNCT + "]", 'g'),
    es: new RegExp("[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9¿¡" + _PUNCT + "]", 'g'),
    fr: new RegExp("[^A-Za-zÀ-ÿ0-9" + _PUNCT + "]", 'g'),
    de: new RegExp("[^A-Za-zÄÖÜäöüß0-9" + _PUNCT + "]", 'g'),
    it: new RegExp("[^A-Za-zÀ-ÿ0-9" + _PUNCT + "]", 'g'),
    pt: new RegExp("[^A-Za-zÀ-ÿ0-9" + _PUNCT + "]", 'g'),
    ru: new RegExp("[^\\u0400-\\u04FF0-9" + _PUNCT + "]", 'g'),
    // 중국어 문장엔 영어 이름·약어(Tom, WTO)와 3.5%·전각 숫자가 섞인다 — 지우면 그 자리가 빠지거나 다른 수로 읽힌다.
    zh: /[^\u4E00-\u9FFFA-Za-z0-9\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\s，。！？、；：,.!?;:%\uFF05&'\-·]/g,
    ja: /[^\u3040-\u30FF\u3005\u4E00-\u9FFFA-Za-z0-9\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A%\uFF05\s、。！？ー・]/g,
    ar: /[^\u0600-\u06FF0-9\s،؟.!]/g,
    hi: /[^\u0900-\u097F0-9\s।.,!?]/g
};

// 성조 부호가 하나라도 든 로마자 낱말.
const PINYIN_WORD = /[a-zü]*[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ][a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]*/gi;

// 괄호로 감싸인 내용(읽는 법/후리가나/병음/뜻 부기 등)을 통째로 제거한다.
// 반각 ()[] 와 전각 （）［］ 모두 지원. TTS 낭독·화면 괄호 숨김(displayText)·사전 검색어(dictSearchTerm)가
// 쓰는 순수 함수라 원문 데이터는 바꾸지 않는다.
// 예: "漢字(かんじ)" -> "漢字" / "行く（いく）意味" -> "行く 意味"
function stripParenthetical(text) {
    let s = String(text || '');
    let prev;
    // 중첩 괄호(예: "漢字(かんじ(kanji))")까지 안전하게 걷어내도록
    // 더 이상 바뀌지 않을 때까지 반복 적용한다.
    do {
        prev = s;
        s = s
            .replace(/\([^()]*\)/g, ' ')
            .replace(/（[^（）]*）/g, ' ')
            .replace(/\[[^[\]]*\]/g, ' ')
            .replace(/［[^［］]*］/g, ' ');
    } while (s !== prev);
    return s;
}

// 괄호 안 내용을 TTS에서 건너뛸지(_skipParen, 기본 true)와 화면(단어 카드)에서 숨길지(_hideParen, 기본 false).
// 둘은 별개다. 건너뛰기를 끌 수 있게 둔 이유: 일본어처럼 괄호 안에 읽는 법(후리가나)을 적어 두고 그걸
// 실제로 읽혀야 하는 경우가 있다(예: "暖かい/温かい (あたたかい)" — 끄면 あたたかい까지 읽는다).
// 값을 바꾸는 사용자 동작(헤더 버튼)·저장·복원은 js/paren_toggle.js에 있다.
let _skipParen = true;
let _hideParen = false;

function getSkipParen() { return _skipParen; }
function setSkipParen(value) { _skipParen = !!value; return _skipParen; }
function getHideParen() { return _hideParen; }
function setHideParen(value) { _hideParen = !!value; return _hideParen; }

// 뜻 줄 맨 앞의 품사 도장("〔v〕 ")은 데이터용이라 화면·낭독에 내보내지 않는다(core/js/pos_stamp_common.js).
// 이 파일만 따로 읽는 테스트도 있어 App.PosStamp가 없으면 그대로 둔다.
function _stripPosStamp(text) {
    const PS = window.App && window.App.PosStamp;
    return PS ? PS.strip(text) : String(text || '');
}

// 화면 표시용 텍스트 하나를 규칙에 맞게 가공한다 — js/render_stats.js(카드)와 js/quiz_render.js(퀴즈)가
// word/meaning/파생어/예문을 채우는 자리에서 원문 대신 이 함수를 거친 값을
// 쓴다(원문 자체를 바꾸는 게 아니라 "보여줄 때"만 가공하므로, 검색/괄호표식/저장은
// 항상 원문 기준으로 그대로 동작한다).
function displayText(text) {
    const s = _stripPosStamp(text);
    return _hideParen ? stripParenthetical(s) : s;
}

// 답하기 전 퀴즈 화면(문제·보기)용. 괄호 표기 자료의 "(rescue the economy=경제를 살려내다)"는 두 언어가 같이 적혀
// 문제에 있든 보기에 있든 답을 알려 주므로, 괄호 숨김 설정과 상관없이 "="가 든 괄호만 뺀다.
// 읽기(愛 (あい))·보충 설명 괄호는 답이 아니라 그대로 둔다.
// "(上回る(うわまわる)=웃돌다)", "(spend=(돈/시간을) 쓰다)"처럼 안에 괄호가 또 있는 자료가 절반이라, 정규식 대신 짝을 세어 바깥 괄호째 뺀다.
function quizText(text) {
    const s = displayText(text);
    let out = '', depth = 0, start = 0;
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (c === '(' || c === '（') { if (depth++ === 0) start = i; } else if ((c === ')' || c === '）') && depth > 0) {
            if (--depth > 0) continue;
            const group = s.slice(start, i + 1);
            out = /[=＝]/.test(group) ? out.trimEnd() : out + group;
        } else if (depth === 0) out += c;
    }
    if (depth > 0) out += s.slice(start);   // 안 닫힌 괄호는 어디까지가 괄호인지 몰라 그대로 둔다
    return out.trim() || s;
}

// "暖かい/温かい"처럼 "/"로 이은 대체 표기는 발음이 같아(둘 다 あたたかい) TTS가 그대로 읽으면 같은 발음을 두 번
// 읽는 것처럼 들린다. 화면 표시(단어 카드)는 대체 표기를 그대로 보여줘야 하므로 원본은 두고 발음 직전 텍스트에서만
// 슬래시를 정리한다.
// 문장 속 슬래시("24/7", "and/or", "他/她")는 첫 표기만 남기면 뒤가 통째로 사라지므로 띄어쓰기로 바꿔 다 읽는다.
// ⚠️ "/"는 항상 괄호(읽기 표기) *앞부분*에서만 나오므로 첫 여는 괄호 앞 구간에서만 자르고 괄호 이후(읽기 표기)는
// 보존해야 한다. 첫 "/" 뒤를 통째로 자르면 "괄호 안 내용 읽기"(_skipParen === false)일 때 읽기 발음(あたたかい)까지
// 날아가는 회귀가 생긴다.
function stripAlternateSlash(text) {
    const s = String(text || '');
    const parenIdx = s.search(/[(（[［]/);
    const head = parenIdx === -1 ? s : s.slice(0, parenIdx);
    const tail = parenIdx === -1 ? '' : s.slice(parenIdx);
    const slashIdx = head.indexOf('/');
    // 띄어쓰기나 문장부호가 있으면 대체 표기가 아니라 문장 속 슬래시다.
    if (/\s|[.!?。！？…]/.test(head.trim())) return s.replace(/\//g, ' ');
    const cleanedHead = (slashIdx === -1 ? head : head.slice(0, slashIdx)).trim();
    if (!cleanedHead) return tail;
    return tail ? cleanedHead + ' ' + tail : cleanedHead;
}

// 사전 링크용 검색어: 단어 칸에 읽기·설명을 괄호로 같이 적어 두거나("食べる（たべる）") 표기를 "/"로 여럿 적은
// ("colour/color") 단어는 그대로 넘기면 사전에서 결과가 안 나온다 — 괄호(반각·전각, 중첩 포함)를 걷어 내고
// 표기가 여럿이면 첫 번째만 쓴다. 대소문자·글자는 원문 그대로 둔다(퀴즈 채점용 정규화와 다름).
// 걷어 낸 뒤 아무것도 안 남으면(괄호뿐인 단어 등) 원문을 그대로 쓴다.
function dictSearchTerm(word) {
    const raw = String(word == null ? '' : word).trim();
    const first = stripParenthetical(raw).split('/')[0].replace(/\s+/g, ' ').trim();
    return first || raw;
}

// 낭독은 줄 가운데 도장(파생어 줄의 "〔adj〕")까지 뗀다 — 남기면 영어 학습에서 "adj"를 단어처럼 읽는다.
function _stripAllPosStamps(text) {
    const PS = window.App && window.App.PosStamp;
    return (PS && PS.stripAll) ? PS.stripAll(text) : _stripPosStamp(text);
}

// 띄어 쓴 " / "는 파생어 줄의 항목 구분이라 쉼표로 바꿔 모두 읽는다 — 대체 표기("暖かい/温かい", "colour/color")는
// 붙여 쓰므로 stripAlternateSlash가 첫 표기만 남기는 규칙과 겹치지 않는다.
function cleanTextForTTS(text, lang) {
    let s = stripAlternateSlash(_stripAllPosStamps(text).replace(/\s+\/\s+/g, ', '));
    s = _skipParen ? stripParenthetical(s) : s;
    // 중국어 줄에 괄호 없이 적은 병음(经济 jīngjì)은 영어 이름과 달리 읽으면 같은 말을 두 번 듣게 된다.
    if (lang === 'zh') s = s.replace(PINYIN_WORD, ' ');
    const disallowed = TTS_ALLOWED_CHARS[lang] || TTS_ALLOWED_CHARS.en;
    // 다른 언어 글자(파생어 줄의 한국어 뜻 "기업가, 실업가")를 지우면 쉼표만 줄줄이 남아 끊어 읽으므로 하나로 모은다.
    return s.replace(disallowed, ' ').replace(/\s*,(?:\s*,)*/g, ',').replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '').trim();
}

window.App = window.App || {};
window.App.Text = window.App.Text || {};
window.App.Text.stripParenthetical = stripParenthetical;
window.App.Text.stripAlternateSlash = stripAlternateSlash;
window.App.Text.displayText = displayText;
window.App.Text.quizText = quizText;
window.App.Text.stripPosStamp = _stripPosStamp;
window.App.Text.cleanTextForTTS = cleanTextForTTS;
window.App.Text.dictSearchTerm = dictSearchTerm;
window.App.Text.getSkipParen = getSkipParen;
window.App.Text.setSkipParen = setSkipParen;
window.App.Text.getHideParen = getHideParen;
window.App.Text.setHideParen = setHideParen;
})();
