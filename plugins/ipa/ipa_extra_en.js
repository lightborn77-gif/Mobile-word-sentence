/* =========================================================
 * ipa_extra_en.js — CMUdict(ipa_data_en.js)에 없는 단어의 발음 보충(extraEn) + 사전 첫 발음 우선 목록(firstEn). 사람이 직접 고치는 파일이다.
 * - extraEn은 사전에 있는 단어면 쓰이지 않는다(ipa_core.js가 사전을 먼저 본다).
 * - 표기는 CMUdict와 같은 ARPAbet: 음소를 띄어 쓰고 모음엔 강세 숫자(1 주강세, 2 부강세, 0 없음).
 * - 키는 소문자 단어(괄호 앞 부분). 숙어·구문은 비워 두는 게 기본이다.
 * ========================================================= */
window.App = window.App || {};
window.App.IPA = window.App.IPA || {};
window.App.IPA.firstEn = {};
// 사전에 없는 동사 발음(opts.pos가 verb일 때만 끼워 넣는다. 사전 발음은 그대로 남는다).
window.App.IPA.verbEn = {
  'house': 'HH AW1 Z'
};
window.App.IPA.extraEn = {};
