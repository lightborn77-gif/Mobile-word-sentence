/* =========================================================
 * 학습 언어 문자셋 판별 + 자동 감지 (App.StudyLang)
 * - 순수 판단 로직이다. 파일 로드 때 원문 문자셋을 보고
 *   "일본어 리스트 → 영어 리스트"처럼 확실한 전환만 학습 언어(TTS가 읽는 언어)에 반영하기 위한 것.
 * - 이 파일은 판단만 한다. 실제 언어 전환(changeStudyLanguage)과 현재 언어(App.I18N.currentStudyLang)
 *   조회는 호출하는 js/data_unified.js·js/data_storage.js가 맡는다 — core 계층이라 DOM/전역 상태에 의존하지 않는다.
 * - 테스트: tests/run-data-unified-tests.js(언어 감지/파싱 회귀)가 이 파일까지 함께 로드해 검증한다.
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};

  // studyLangSelect에 존재하는 코드 전체를 커버한다: en/es/fr/de/it/pt(라틴),
  // ru(키릴), zh(중국어 한자), ja(일본어 히라가나/가타카나/한자), ar(아랍어), hi(힌디어).
  const SCRIPT_TEST = {
    // 라틴 계열
    en: s => /[A-Za-z]/.test(s),
    es: s => /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(s),
    fr: s => /[A-Za-zÀ-ÿ]/.test(s),
    de: s => /[A-Za-zÄÖÜäöüß]/.test(s),
    it: s => /[A-Za-zÀ-ÿ]/.test(s),
    pt: s => /[A-Za-zÀ-ÿ]/.test(s),
    // 키릴 (러시아어)
    ru: s => /[Ѐ-ӿ]/.test(s),
    // 중국어 (한자)
    zh: s => /[一-鿿]/.test(s),
    // 일본어 (히라가나·가타카나·한자)
    ja: s => /[぀-ヿ一-鿿]/.test(s),
    // 아랍어
    ar: s => /[؀-ۿ]/.test(s),
    // 데바나가리 (힌디어)
    hi: s => /[ऀ-ॿ]/.test(s),
    // 한글 (완성형 + 자모) — 학습 언어가 한국어인 경우 전용.
    // core/js/i18n_common.js의 shouldSkipTTS()가 "meaning에 한글이 섞이면
    // TTS 스킵"하는 로직과 별개다 — 그쪽은 currentStudyLang !== 'ko'일 때만
    // 적용되도록 분기되어 있으니 이 항목과 충돌하지 않는다.
    ko: s => /[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(s)
  };

  // 해당 언어의 문자셋 판별 함수. 모르는 언어 코드는 영어로 취급한다.
  function scriptTest(lang) {
    return SCRIPT_TEST[lang] || SCRIPT_TEST.en;
  }

// 목적: "일본어 리스트 학습 중 → 영어 리스트를 불러옴"에서 currentStudyLang(=TTS가 읽는 언어)이 이전 언어에
// 고정된 채 남아 TTS가 무음이 되는 문제를 막는다. 파일을 불러올 때마다 원문의 문자셋을 스캔해 학습 언어를 맞춘다.
//
// 라틴 계열(en/es/fr/de/it/pt)은 알파벳을 공유해 구분할 수 없으므로 어느 라틴 언어인지는 감지하지 않는다
// (en↔es 전환 등은 학습 언어 선택 UI로 사용자가 직접 한다). 대신 "비라틴 문자셋(ja/zh/ru/ar/hi/ko) ↔ 라틴"처럼
// 확실히 구분되는 전환은 자동으로 잡는다.
  const NON_LATIN_LANGS = ['ja', 'zh', 'ru', 'ar', 'hi', 'ko'];
  const LATIN_FALLBACK_LANG = 'en';
  const LATIN_LANGS = ['en', 'es', 'fr', 'de', 'it', 'pt'];

// meaning(뜻) 줄에 섞인 부가 표기(예: "(N4)"의 N, "⇔" 옆 로마자)가 오탐을 일으키지 않도록 "각 항목의 원문(word)
// 후보 텍스트"만 감지에 쓴다 — meaning 텍스트는 넣지 않는다.
//
// ja/zh는 둘 다 한자(U+4E00-U+9FFF)를 써서 배열 순회만으로는 구분이 안 된다(중국어 "你好/谢谢/银行"이 ja로 오판됨).
// 가나(U+3040-U+30FF)는 일본어에만 있으므로 가나 유무로 ja를 먼저 확정하고, 가나 없이 한자만 있는 텍스트는
// 별도로 세어 뒤에서 처리한다.
  // 가운뎃점 ・(U+30FB)는 가타카나 구역에 있지만 唐纳德・特朗普처럼 중국어 번역 이름에도 쓰여 가나 증거로 세지 않는다.
  const HAS_KANA = /[぀-ヺー-ヿ]/;
  // 리스트에 가나가 든 항목이 이 정도(0.5%, 최소 1개)는 되어야 일본어 리스트로 본다 — 중국어 6천 문장에 섞인 오타 を 하나로 전체가 일본어가 되지 않게.
  const KANA_MIN_SHARE = 0.005;
  const kanaMin = n => Math.max(1, Math.ceil(n * KANA_MIN_SHARE));
  const HAS_HAN = /[一-鿿]/;
  // 이만큼의 항목이 한 언어면 섞인 소수를 무시한다.
  const LIST_LANG_MAJORITY = 0.8;

  // 괄호 주석은 뺀다 — "I'll make coffee.(make=만들다)"처럼 원문 뒤에 붙는 한글 뜻풀이가 영어 리스트를 한국어로 오판하게 한다.
  // 괄호를 빼면 남는 글자가 없는 항목("(한글만)")은 원래 텍스트를 쓴다.
  // 안쪽 괄호부터 반복해서 벗긴다("(spend=(돈을) 쓰다)"처럼 겹친 경우).
  function stripNote(t) {
    let r = t;
    for (let prev = null; prev !== r;) { prev = r; r = r.replace(/[(（][^()（）]*[)）]/g, ' '); }
    r = r.trim();
    return r || t;
  }

  function detectFromWords(wordTexts) {
    if (!wordTexts || !wordTexts.length) return null;
    const scores = {};
    NON_LATIN_LANGS.forEach(l => { scores[l] = 0; });
    let latinCount = 0;
    let hanOnlyCount = 0;

    wordTexts.forEach(raw => {
      // 가나는 괄호 안(읽기)에 있어도 일본어 증거라 괄호를 벗기기 전 원문으로 본다.
      if (HAS_KANA.test(raw)) { scores.ja++; return; }
      const text = stripNote(raw);
      if (HAS_HAN.test(text)) { hanOnlyCount++; return; }
      for (const lang of NON_LATIN_LANGS) {
        if (lang === 'ja' || lang === 'zh') continue; // 위에서 가나/한자로 이미 처리
        if (SCRIPT_TEST[lang](text)) {
          scores[lang]++;
          return; // 한 항목당 첫 매치 언어만 카운트
        }
      }
      // 어떤 비라틴 문자셋에도 안 걸렸는데 라틴 알파벳은 있으면 라틴 후보로 집계
      if (SCRIPT_TEST.en(text)) latinCount++;
    });

    // 가나 없이 한자만 있는 텍스트는 스크립트만으로 zh/ja를 확정할 수 없다. 리스트 전체에서 가나가 든 항목이
    // kanaMin(0.5%, 최소 1개) 이상이면 일본어 단어장(銀行·学生 같은 한자어 명사가 섞인 것)이므로 ja로, 아니면 zh로 센다 —
    // listLang(내 리스트 언어 칩)과 같은 규칙이라 칩과 TTS 언어가 어긋나지 않는다.
    // "현재 학습 언어가 ja면 유지" 방식은 일본어 리스트 뒤에 진짜 중국어 리스트를 불러와도 ja로 남아서 쓰지 않는다.
    if (hanOnlyCount > 0) {
      if (scores.ja >= kanaMin(wordTexts.length)) scores.ja += hanOnlyCount; else scores.zh += hanOnlyCount;
    }

    let best = null;
    let bestScore = 0;
    NON_LATIN_LANGS.forEach(l => {
      if (scores[l] > bestScore) { best = l; bestScore = scores[l]; }
    });

    const half = Math.ceil(wordTexts.length * 0.5);

    // 비라틴 문자셋 중 하나가 과반이면 그 언어로 확신
    if (best && bestScore >= half) {
      return best;
    }
    // 세부 라틴 언어(en/es/...)는 구분할 수 없어 대표값 en을 돌려준다(이미 라틴 계열이면 switchTarget이 그대로 둔다).
    // 비라틴이 섞여도 압도적 다수가 라틴이면 영어다 — 영어 숙어장의 "agree with + 人" 같은 몇 항목 때문에
    // 판단을 포기하면 직전의 일본어·중국어가 남는다.
    if ((bestScore === 0 && latinCount >= half) || latinCount >= wordTexts.length * LIST_LANG_MAJORITY) {
      return LATIN_FALLBACK_LANG;
    }
    // 판단하기 애매한 경우(혼합/부족한 데이터)는 기존 언어를 유지한다.
    return null;
  }

  // 감지된 언어로 실제 전환해야 하면 그 언어를, 아니면 null을 돌려준다(값이 다를 때만, 조용히).
  function switchTarget(detectedLang, currentLang) {
    if (!detectedLang) return null;
    if (detectedLang === currentLang) return null;
    // detectedLang === 'en'은 "세부 라틴 언어를 구분 못 해 대표값으로 en을
    // 반환한" 경우일 수 있다. 이미 라틴 계열(es/fr/de/it/pt/en) 언어로 학습
    // 중이라면 그 세부 선택(예: es)을 존중해서 굳이 en으로 덮어쓰지 않는다 —
    // 라틴 문자셋만으로는 en인지 es인지 구분할 수 없기 때문.
    if (detectedLang === LATIN_FALLBACK_LANG && LATIN_LANGS.indexOf(currentLang) !== -1) return null;
    return detectedLang;
  }

  // 저장 리스트 한 개(vocab: words[].word / dialog: dialog[].text)의 언어 코드. "내 리스트" 언어 칩이 쓴다.
  // 원문(word/text)만 본다 — 뜻(meaning/translation)은 다른 언어라 섞이면 안 된다.
  // 감지 못 하면(혼합·빈 리스트) 'other'. 라틴 계열은 구분 못 해 en으로 묶인다.
  const OTHER_LANG = 'other';
  // listIndex에 저장된 lang이 어느 판의 감지 규칙으로 계산됐는지. 규칙을 고치면 올려서 옛 값을 다시 계산하게 한다.
  const LIST_LANG_VERSION = 5;
  function listLang(data) {
    if (!data) return OTHER_LANG;
    // 사용자가 "언어 지정"으로 직접 고른 값(langSet)이 있으면 감지보다 우선한다.
    if (data.langSet && SCRIPT_TEST[data.langSet]) return data.langSet;
    const isDialog = data.type === 'dialog' || Array.isArray(data.dialog);
    const items = isDialog ? data.dialog : data.words;
    if (!Array.isArray(items)) return OTHER_LANG;
    const raw = items.map(it => (it && (isDialog ? it.text : it.word)) || '').map(String).filter(t => t.trim());
    const texts = raw.map(stripNote);
    // 항목마다 따로 감지해 "압도적 다수"(80%)인 언어를 고른다. 리스트 전체를 한 번에 감지하면 한글 한 줄만 섞여도
    // 영어 리스트가 기타로 떨어진다(detectFromWords는 비라틴이 하나라도 있으면 라틴 판정을 포기한다).
    if (texts.length === 0) return OTHER_LANG;
    const votes = {};
    // 가나는 괄호 안에 있어도 일본어 증거다("与件 (よけん)"의 읽기). 그래서 가나 유무는 괄호를 벗기기 전 원문으로 본다.
    texts.forEach((t, i) => { const l = HAS_KANA.test(raw[i]) ? 'ja' : detectFromWords([t]); if (l) votes[l] = (votes[l] || 0) + 1; });
    // 한자 계열 규칙: 리스트에 가나(히라가나·가타카나)가 든 항목이 kanaMin(0.5%, 최소 1개) 이상이면 일본어, 아니면 중국어.
    // 한자만 있는 항목(愛, 銀行 …)은 일본어 사전에도 섞여 있어 항목 단위로는 구분할 수 없기 때문이다.
    // 가나가 든 항목이 극소수(0.5% 미만)면 오타·표기 잔재로 보고 한자 항목과 같은 중국어로 센다.
    if (votes.ja && votes.ja < kanaMin(texts.length)) { votes.zh = (votes.zh || 0) + votes.ja; delete votes.ja; }
    if (votes.ja && votes.zh) { votes.ja += votes.zh; delete votes.zh; }
    let best = OTHER_LANG, bestN = 0;
    Object.keys(votes).forEach(l => { if (votes[l] > bestN) { best = l; bestN = votes[l]; } });
    return bestN >= texts.length * LIST_LANG_MAJORITY ? best : OTHER_LANG;
  }

  window.App.StudyLang = { scriptTest, detectFromWords, switchTarget, listLang, OTHER_LANG, LIST_LANG_VERSION, isKnownLang: l => !!SCRIPT_TEST[l] };
})();
