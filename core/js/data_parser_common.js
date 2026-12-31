/* =========================================================
 * 파일 형식 감지 + 단어장/회화 파싱 (App.DataParser)
 * - 순수 로직: 파일 형식 감지, 단어장/회화 파싱,
 *   회화 문장 num 해시, 감지용 후보 추출, 번호 형식 txt 만들기(formatNumberedVocab, numberUnnumberedVocab).
 * - DOM/저장소/App.State에 의존하지 않는다. 현재 학습 언어(App.I18N.currentStudyLang)만 읽어 문자셋 판별
 *   (core/js/study_lang_detect_common.js의 App.StudyLang)에 쓴다.
 * - parseVocabulary는 호출 뒤 lastMissingMeaning(뜻이 빠진 번호 목록)·lastSkippedLines·lastSkippedTexts(번호 없어 버린 줄 수와 내용)·lastDuplicateNums(떨어진 곳에 다시 나와 합쳐진 번호)를 남기고, 로더가 읽어 알린다.
 * - 테스트: tests/run-data-unified-tests.js(파싱/왕복 회귀 대부분), tests/run-core-tests.js(단독 규칙).
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};

  function _studyScriptTest() {
    const lang = (typeof window.App?.I18N?.currentStudyLang !== 'undefined' && window.App.I18N.currentStudyLang) ? window.App.I18N.currentStudyLang : 'en';
    return window.App.StudyLang.scriptTest(lang);
  }

  // "번호로 시작하는 줄"/"A:·B:로 시작하는 줄"이 파일 전체 줄의 이 비율 이상일 때만
  // 번호(A/B) 형식 파일로 본다. 한 줄이라도 있다고 그 형식으로 단정하지 않는다 —
  // 순수 2줄 문장 파일(예: 사전 문장 수만 개)에는 "3 people…", "100달러…"처럼
  // 우연히 숫자로 시작하는 줄이나 "A: …"로 시작하는 문장이 섞여 있어서, 그 몇 줄 때문에
  // 순수 2줄 폴백이 꺼지고 나머지 줄이 통째로 엉뚱하게 묶인다. 진짜 번호 단어장은
  // 항목마다 번호 줄이 있어 (파생어/예문 줄이 붙어도) 최소 1/4 이상이라 0.2면 안전하다.
  const LABELED_MIN_RATIO = 0.2;
  // 번호 줄: 1번째 묶음 = 번호, 2번째 = 내용. 번호 뒤 구분자(". " / " - " / "-" / 공백)만 떼어야 한다 —
  // 내용 앞의 "-ful"·"...에 따라"·파생어 줄 "-sad"의 기호는 원문이다.
  const NUMBERED_LINE_RE = /^(\d+)(?:\s*\.\s*(?:-\s+)?|\s*-\s+|-|\s+|)([\s\S]+)/;
  // 파생어 없음 표시(내보내기 ↔ parseVocabulary). 손으로 치기 쉬운 '.'로 쓰고, 예전 내보내기의 '·'도 읽는다.
  const DERIVATIVE_PLACEHOLDER = '.';
  function _isDerivativePlaceholder(s) { return s === DERIVATIVE_PLACEHOLDER || s === '·'; }
  function _isMostlyLabeled(labeledCount, totalCount) {
    return labeledCount > 0 && labeledCount >= totalCount * LABELED_MIN_RATIO;
  }
  // 번호 줄의 번호가 "앞과 같거나 +1"로 이어지는 비율의 하한. 비율(20%)만으로는 "2026年5月…"·"100달러…"처럼
  // 숫자로 시작하는 문장이 많은 번호 없는 파일을 번호 파일로 착각한다. 진짜 번호 파일은 같은 번호가
  // 줄마다 반복되다 1씩 늘어나고(번호가 몇 개 건너뛰어도 대부분은 이어진다), 날짜·통계 문장의 숫자는 뒤죽박죽이다.
  const NUMBER_SEQ_MIN_RATIO = 0.8;
  // 같은 번호가 이보다 길게 이어지면 한 항목의 줄이 아니라 "2026年…"이 줄마다 반복된 것이다
  // (항목 한 개는 단어·뜻·파생어·예문 + 넘친 줄 정도).
  const NUMBER_RUN_MAX = 8;
  // 두 번째 통과 조건: 번호 줄이 거의 전부이고(≥90%) 번호가 줄어들지 않으면(전환의 ≥90%) 번호가 듬성듬성해도
  // 번호 파일이다 — 오답만 추리거나 손으로 문장을 지운 파일(5, 9, 13…). 날짜·통계 문장 파일은 번호 줄 비율이 이에
  // 못 미치고 숫자도 뒤죽박죽이라 다시 열리지 않는다.
  const NUMBERED_DENSE_RATIO = 0.9;
  // nums: 번호 줄의 번호들(줄 순서), totalLines: 전체 줄 수.
  function _numbersLookNumbered(nums, totalLines) {
    if (!_isMostlyLabeled(nums.length, totalLines)) return false;
    // 번호 형식은 줄마다 번호가 붙으므로, 여러 줄 중 하나만 숫자로 시작하면 "2026 was good." 같은 문장이다.
    // 1번만은 번호로 본다 — 뜻 줄에 번호를 빼먹은 한 단어짜리 파일("1. apple" / "사과").
    if (nums.length < 2) return totalLines < 2 || nums[0] === 1;
    let seq = 0, nonDecreasing = 0, run = 1;
    for (let i = 1; i < nums.length; i++) {
      if (nums[i] === nums[i - 1]) {
        run++;
        if (run <= NUMBER_RUN_MAX) { seq++; nonDecreasing++; }
      } else {
        run = 1;
        if (nums[i] === nums[i - 1] + 1) seq++;
        if (nums[i] > nums[i - 1]) nonDecreasing++;
      }
    }
    const transitions = nums.length - 1;
    if (seq >= transitions * NUMBER_SEQ_MIN_RATIO) return true;
    return nums.length >= totalLines * NUMBERED_DENSE_RATIO && nonDecreasing >= transitions * NUMBERED_DENSE_RATIO;
  }
  // 줄 중 "숫자 + 구분자(. 또는 공백)"로 시작하는 비율 — 줄 구성을 고른 뒤 이미 번호가 붙은 파일인지 보는 데 쓴다.
  function _numberedLineRatio(lines) {
    if (!lines.length) return 0;
    return lines.filter(l => /^\d+[.\s]/.test(l)).length / lines.length;
  }
  // 번호 파일 판정(파서·감지용 후보·파일 열기 공통). force는 사용자가 "이미 번호가 붙은 파일"이라고 확인한 경우.
  function _isNumberedFile(lines, force) {
    if (force) return true;
    const nums = [];
    lines.forEach(l => { const m = l.match(NUMBERED_LINE_RE); if (m) nums.push(parseInt(m[1], 10)); });
    return _numbersLookNumbered(nums, lines.length);
  }

  // 번호 없는 파일(순수 폴백)에서 항목 하나가 몇 줄인지 정한다: 2줄(단어/뜻) 또는
  // 3줄(단어/뜻/"(설명)"). 3줄은 "3번째 자리 줄이 전부 괄호로 시작해 닫히고, 그 밖의 줄에는
  // 괄호로 감싼 줄이 하나도 없을 때"만 인정한다 — 기존 2줄 파일에서 뜻 줄이 우연히 "(N4)"
  // 같은 모양이어도 자리가 어긋나 있으면 2줄로 남는다.
  // 4줄 이상은 신호가 없어 자동으로는 판정하지 않는다 — 번호를 붙여 쓰거나, 불러올 때 사람이 줄 수를
  // 고른다(numberUnnumberedVocab).
  function _isParenLine(l) { return l.length >= 2 && l[0] === '(' && l[l.length - 1] === ')'; }
  function _fallbackGroupSize(lines) {
    if (lines.length < 3) return 2;
    const groups = Math.floor(lines.length / 3);
    let parenAll = 0, parenAtThird = 0;
    lines.forEach((l, i) => {
      if (!_isParenLine(l)) return;
      parenAll++;
      if (i % 3 === 2) parenAtThird++;
    });
    return (parenAtThird === groups && parenAll === parenAtThird) ? 3 : 2;
  }

// 단어장 원문(content)에서 "번호별 첫 줄"만 뽑아 감지용 후보로 삼는다(뜻 줄에 섞인 "(N4)" 같은 부가 표기의
// 알파벳 때문에 언어가 잘못 감지되는 것을 막으려고 첫 줄만 본다).
// ⚠️ 반드시 Parser.parseVocabulary()를 부르기 *전에* 실행해 학습 언어를 먼저 맞춘다 — parseVocabulary()는
// 현재 currentStudyLang 문자셋으로 word/meaning을 나누므로, 언어 전환이 파싱 뒤면 이미 잘못된 문자셋으로
// 끝나 word가 통째로 비고 항목이 유효성 검사에서 사라진다.
  function _extractVocabWordCandidates(content, opts) {
    const lines = String(content || '')
      .trim()
      .split('\n')
      .map(line => line.trim())
      .filter(line => line);

    const seenNums = {};
    const candidates = [];
    const hasNumbered = _isNumberedFile(lines, opts && opts.forceNumbered);
    lines.forEach(line => {
      if (!hasNumbered) return;
      const match = line.match(NUMBERED_LINE_RE);
      if (!match) return;
      const num = match[1];
      if (seenNums[num]) return;
      seenNums[num] = true;
      candidates.push(match[2].trim());
    });
    // 번호 파일이 아니면(번호 줄이 LABELED_MIN_RATIO 미만) parseVocabulary()의 순수 2줄 폴백과 같은 전제
    // (앞줄=단어)로 첫 줄만 후보로 삼는다 — 뒷줄(뜻) 문자셋과 안 섞이게.
    if (!hasNumbered) {
      const step = _fallbackGroupSize(lines);
      for (let i = 0; i < lines.length; i += step) candidates.push(lines[i]);
    }
    return candidates;
  }

  // 회화 원문(content)에서 "A:/B: 뒤의 원문 줄"만 뽑아 감지용 후보로 삼는다.
  // (번역 줄은 항상 그 다음 줄에 오므로 제외 — parseDialog와 동일 규칙)
  function _extractDialogWordCandidates(content) {
    const lines = String(content || '').split(/\r?\n/);
    const candidates = [];
    let labeledCount = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const match = line.match(/^(A|B):\s*(.+)/i);
      if (match) { labeledCount++; candidates.push(match[2].trim()); }
    }
    const hasLabeled = _isMostlyLabeled(labeledCount, lines.filter(l => l.trim()).length);
    if (!hasLabeled) candidates.length = 0;
    // A:/B: 라벨 파일이 아니면(라벨 줄이 LABELED_MIN_RATIO 미만) parseDialog()의 순수 2줄 폴백과 같은 전제로
    // 첫 줄(원문)만 후보로 삼는다.
    if (!hasLabeled) {
      const nonEmpty = lines.map(l => l.trim()).filter(l => l);
      for (let i = 0; i < nonEmpty.length; i += 2) candidates.push(nonEmpty[i]);
    }
    return candidates;
  }

  // ── 회화 문장 num 해시 (Parser.parseDialog / DataStorage.loadProgress 공유) ──
  // 문자열 하나를 받아 sentence_ 뒤에 붙는 짧은 해시를 만든다. 새 방식이든
  // (loadProgress의) 옛 방식 호환 계산이든 항상 이 함수 하나로 계산해야
  // 결과가 어긋나지 않는다.
  function _dialogHash(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) { h = (Math.imul(31, h) + str.charCodeAt(i)) | 0; }
    return (h >>> 0).toString(36);
  }

  // 줄 위치 기반 num 계산 — loadProgress()가 이 방식으로 저장된 기존 회화
  // 진행 기록을 새 num으로 매칭하지 못할 때만 폴백으로 쓴다.
  function _dialogNumLegacy(index, role, text) {
    return 'sentence_' + _dialogHash(index + ':' + role + ':' + text);
  }

  // parseDialog()의 정상 경로(A:/B: 라벨)와 라벨 없는 순수 2줄 폴백이 같은
  // 항목 구조(+num 해시 규칙)를 만들도록 공유하는 헬퍼.
  function _pushDialogTurn(dialogScript, seen, role, text, translation) {
    const baseKey = role + ':' + text;
    const occ = seen[baseKey] = (seen[baseKey] || 0) + 1;
    dialogScript.push({
      num: 'sentence_' + _dialogHash(occ > 1 ? baseKey + '#' + occ : baseKey),
      role,
      text,
      translation,
      m: false,
      w: 0,
      star: false,
      lastSeen: null,
      interval: 1,
      wrongDates: [],
      totalWrong: 0,
      wrongDayCount: 0,
      quizCount: 0,
      correctStreak: 0,
      totalCorrect: 0,
      isSafe: false
    });
  }

  // ============================================
  // 🔍 Parser (파일 형식 감지 및 파싱)
  // ============================================
  const Parser = {
    /**
     * 파일 형식 자동 감지
     * @param {Array} lines - 파일 줄 배열
     * @returns {string} 'vocabulary' | 'dialog' | 'unknown'
     */
    detectFileType(lines) {
      const sampleLines = lines
        .slice(0, 20)
        .map(l => l.trim())
        .filter(l => l.length > 0);

      let vocabLines = 0;
      let dialogLines = 0;
      const vocabNums = [];

      for (const line of sampleLines) {
        const m = line.match(/^(\d+)\s*[.\s-]+/);
        if (m) { vocabLines++; vocabNums.push(parseInt(m[1], 10)); }
        if (/^[AB]\s*:\s*.+/i.test(line)) dialogLines++;
      }

      // 샘플 줄 중 일정 비율 이상일 때만 그 형식으로 본다(LABELED_MIN_RATIO 설명 참고) —
      // 순수 2줄 파일 첫머리에 숫자로 시작하는 문장이 하나 끼어도 'unknown'이어야 한다.
      // 번호가 이어지지 않으면(날짜 문장 "2026.5.1起…" 등) 번호 파일이 아니다(NUMBER_SEQ_MIN_RATIO·NUMBERED_DENSE_RATIO 설명 참고).
      const vocabOk = _numbersLookNumbered(vocabNums, sampleLines.length);
      const dialogOk = _isMostlyLabeled(dialogLines, sampleLines.length);
      if (vocabOk && vocabLines > dialogLines) return 'vocabulary';
      if (dialogOk && dialogLines > vocabLines) return 'dialog';
      return 'unknown';
    },

/**
     * 단어장 파싱
     * @param {string} content - 파일 내용
     * @returns {Array} 파싱된 단어 배열
     *
     * 번호당 줄 구성은 자리(순서)로 고정: ①word ②meaning ③derivative(선택) ④example(선택, "문장>해석"이면
     * example/exampleTranslation으로 분리). word 판정만 학습 언어 문자셋 검사를 거치고(비라틴 학습언어 지원),
     * 나머지 줄은 번호 안에 나온 "순서"대로 meaning→derivative→example에 배정한다(meaning에 콤마로 누적하지 않음).
     * 반의어/유의어 접두사(-/=/&) 같은 세부 구분은 안 하고 파생어 줄 전체를 원문 그대로 저장한다 — 표시/검색만
     * 하면 되고 종류별 컬럼으로 나누는 UI가 없다.
     */
    parseVocabulary(content, opts) {
      const lines = content
        .trim()
        .split('\n')
        .map(line => line.trim())
        .filter(line => line);

      const groups = {};

      // 번호 줄이 일부(LABELED_MIN_RATIO 미만)뿐이거나 번호가 이어지지 않으면 번호 파일이
      // 아니라 우연히 숫자로 시작한 문장들이다 — 아래 순수 2줄 폴백으로 넘긴다.
      const isNumberedFile = _isNumberedFile(lines, opts && opts.forceNumbered);
      let skippedLines = 0;
      const skippedTexts = [];
      // 다른 번호가 사이에 끼고 나서 이미 나온 번호가 다시 나오면(파일 두 개를 이어 붙인 경우 등) 뒤쪽 줄이
      // 앞 항목에 합쳐진다. 번호를 바꾸면 학습 기록과 어긋나므로 합치기는 그대로 두고 알리기만 한다.
      const dupNums = [];
      let prevNum = null;

      lines.forEach(line => {
        if (!isNumberedFile) return;
        const match = line.match(NUMBERED_LINE_RE);
        // '#' 줄은 파일에 적어 둔 설명(출처 등)이라 빠뜨린 내용으로 알리지 않는다.
        if (!match && line[0] !== '#') { skippedLines++; skippedTexts.push(line); }
        if (match) {
          const num = parseInt(match[1]);
          const text = match[2].trim();

          if (!groups[num]) {
            groups[num] = { num, word: '', extras: [] };
          } else if (num !== prevNum && !dupNums.includes(num)) {
            dupNums.push(num);
          }
          prevNum = num;

          // 학습 언어(currentStudyLang) 문자셋에 맞고 아직 word가 비어있으면 word로,
          // 그 외(문자셋이 다르거나 / 이미 word가 채워져 학습언어-학습언어 폴백이 필요한
          // 경우 모두 포함)는 extras에 순서대로 쌓아 나중에 자리별로 배정한다.
          // (비라틴 학습언어 지원 — "영문자 있고 한글 없으면 word" 같은 고정 규칙으로 바꾸지 말 것:
          //  학습언어가 비라틴이면 word가 채워지지 않는다)
          if (_studyScriptTest()(text) && !groups[num].word) {
            groups[num].word = text;
          } else {
            groups[num].extras.push(text);
          }
        }
      });

      // 번호 파일이 아닌(위에서 번호로 읽은 항목이 없는) 순수 2줄(단어/뜻) 파일 폴백 — 사용자가 쓰던 별도
      // "변환기" 앱과 같은 전제(번호·메타데이터 없는 깔끔한 2줄 쌍)로, 두 줄씩(3번째 줄이 전부 "(설명)"이면 세 줄씩, _fallbackGroupSize
      // 혼재모드처럼 모호한 자료를 재구성하는 게 아니라 이미 깔끔한 2줄이라는
      // 전제라, 학습 언어 문자셋 판별(_studyScriptTest)만 그대로 재사용한다.
      if (Object.keys(groups).length === 0 && lines.length > 0) {
        const step = _fallbackGroupSize(lines);
        for (let i = 0; i < lines.length; i += step) {
          const num = i / step + 1;
          const first = lines[i];
          const second = lines[i + 1];
          const group = { num, word: '', extras: [] };
          if (step === 3) {
            // 3줄(단어/뜻/(설명)): 순서가 고정이라 문자셋으로 앞뒤를 바로잡지 않는다.
            group.word = first;
            if (second !== undefined) group.extras.push(second);
            if (lines[i + 2] !== undefined) group.extras.push(lines[i + 2]);
          } else if (_studyScriptTest()(first)) {
            group.word = first;
            if (second !== undefined) group.extras.push(second);
          } else if (second !== undefined && _studyScriptTest()(second)) {
            group.word = second;
            group.extras.push(first);
          } else {
            // 언어 판별이 안 되면(문자셋이 같거나 미확정) 변환기와 같은 전제대로
            // "앞줄=단어, 뒷줄=뜻" 순서를 그대로 따른다.
            group.word = first;
            if (second !== undefined) group.extras.push(second);
          }
          groups[num] = group;
        }
      }

      // "24/7"·"911"처럼 학습 언어 글자가 없는 단어는 word가 비어 아래에서 경고 없이 사라지므로 첫 줄을 올린다.
      // 한글 줄은 올리지 않는다 — 단어 줄을 빠뜨린 항목의 뜻이 단어가 되고, 한글뿐인 엉뚱한 파일도 단어장으로 읽힌다.
      Object.values(groups).forEach(item => {
        if (!item.word && item.extras.length >= 2 && !/[가-힣]/.test(item.extras[0])) item.word = item.extras.shift();
      });

      // word만 있고 meaning(extras 첫 줄)이 빠진 항목도 살린다 — 누락된 번호는
      // lastMissingMeaning에 담아 호출부(Loader.loadVocabulary)가 알릴 수 있게 한다.
      const missingMeaningNums = Object.values(groups)
        .filter(item => item.word && item.extras.length === 0)
        .map(item => item.num)
        .sort((a, b) => a - b);
      Parser.parseVocabulary.lastMissingMeaning = missingMeaningNums;
      // 번호 파일로 읽으며 번호 없는 줄은 버렸다 — 로더가 많이 버렸을 때 알린다.
      Parser.parseVocabulary.lastSkippedLines = skippedLines;
      Parser.parseVocabulary.lastSkippedTexts = skippedTexts;
      Parser.parseVocabulary.lastDuplicateNums = dupNums;

      return Object.values(groups)
        .filter(item => item.word)
        .sort((a, b) => a.num - b.num)
        .map(item => {
          // 5번째 줄 이상(비정상적으로 많은 줄)은 버리지 않고 example 뒤에
          // 이어붙인다 — 줄이 넘쳐도 내용을 잃지 않게 하는 안전망.
          const [meaning = '', derivativeRaw = '', exampleRaw = '', ...overflow] = item.extras;
          // 내보내기(formatNumberedVocab)가 "파생어는 없고 예문만 있는" 항목에서 파생어 자리를
          // 채우는 자리표시자 — 번호만 있는 빈 줄은 이 파서가 읽지 못해서 쓴다.
          const derivative = _isDerivativePlaceholder(derivativeRaw) ? '' : derivativeRaw;
          let example, exampleTranslation = '';
          // 예문 안에 '>'가 있을 수 있다("3 > 2 is true>3이 2보다 크다") — 뒤에 한글이 오는 마지막 '>'에서 자른다.
          // 한글 해석이 없는 줄은 예전처럼 첫 '>'에서 자른다.
          let gtIdx = -1;
          for (let k = exampleRaw.length - 1; k >= 0; k--) {
            if (exampleRaw[k] === '>' && /[가-힣]/.test(exampleRaw.slice(k + 1))) { gtIdx = k; break; }
          }
          if (gtIdx === -1) gtIdx = exampleRaw.indexOf('>');
          if (gtIdx !== -1) {
            example = exampleRaw.slice(0, gtIdx).trim();
            exampleTranslation = exampleRaw.slice(gtIdx + 1).trim();
          } else {
            example = exampleRaw;
          }
          if (overflow.length > 0) {
            example = example ? example + ', ' + overflow.join(', ') : overflow.join(', ');
          }

          return {
            num: item.num,
            word: item.word,
            meaning,
            derivative,
            example,
            exampleTranslation,
            m: false,
            w: 0,
            star: false,
            lastSeen: null,
            interval: 1,
            wrongDates: [],
            totalWrong: 0,
            wrongDayCount: 0,
            quizCount: 0,
            correctStreak: 0,
            totalCorrect: 0,
            isSafe: false,
            typingStuckCount: 0, // ✍️ 영작 타이핑 연습 모드 전용 "버벅임" 누적 카운트 (S키). 단어 오답(w)과 별개.
            readingStuckCount: 0 // 📖 독해 타이핑 연습 모드 전용 "버벅임" 누적 카운트 (S키). typingStuckCount와 별개.
          };
        });
    },

    /**
     * 회화 스크립트 파싱
     * @param {string} content - 파일 내용
     * @returns {Array} 파싱된 회화 배열
     */
    parseDialog(content) {
      const lines = content.split(/\r?\n/);
      const dialogScript = [];
      // role+text가 같은 줄이 몇 번째로 등장했는지 세어 중복 줄만 구분한다.
      // (라인 "위치"를 해시에 넣지 않는다 — 파일 중간에 줄 하나만 추가해도
      // 그 뒤 모든 문장의 num이 바뀌어 진행 기록이 전부 끊긴다. 첫 등장은
      // role+text 해시 그대로(기존 진행 기록과 같은 num) 두고, 실제 중복
      // (2번째 이후 등장)에만 #횟수를 붙여 충돌만 막는다.)
      const seen = {};

      // parseVocabulary와 같은 이유: A:/B:로 시작하는 줄이 일부뿐이면 라벨 파일이 아니라
      // 우연히 그렇게 시작한 문장이므로 아래 순수 2줄 폴백으로 넘긴다.
      const labeledCount = lines.filter(l => /^(A|B):\s*(.+)/i.test(l.trim())).length;
      const isLabeledFile = _isMostlyLabeled(labeledCount, lines.filter(l => l.trim()).length);

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        const match = isLabeledFile ? line.match(/^(A|B):\s*(.+)/i) : null;

        if (match) {
          const role = match[1].toUpperCase();
          const text = match[2].trim();

          let translation = '';
          if (i + 1 < lines.length) {
            const nextLine = lines[i + 1].trim();
            if (nextLine && !nextLine.match(/^(A|B):/i)) {
              translation = nextLine;
              i++;
            }
          }

// role+text만 해시하면 같은 대사("Thank you."/"You're welcome.")가 여러 번 나올 때 num이 충돌해,
// loadProgress()의 vocabulary.find(v => v.num === d.n)가 첫 항목만 찾아 이후 등장의 진행 기록(m/w/star 등)이
// 뒤섞인다. 첫 등장(occ===1)은 그대로 두고 중복(occ>1)에만 #occ를 덧붙인다 — 그래야 중복 없는 파일에서
// num이 줄 위치와 무관해져 중간에 줄을 추가/삭제해도 기존 문장의 진행 기록이 안 끊긴다.
          _pushDialogTurn(dialogScript, seen, role, text, translation);
        }
      }

      // A:/B: 라벨 파일이 아닌(위에서 읽은 줄이 없는) 순수 2줄(원문/해석) 파일 폴백 — 화자 표시가
      // 없어도 대화는 번갈아 진행된다고 보고 두 줄씩 짝지어 A/B를 교대로 매긴다.
      // num은 위와 같은 해시 규칙(_pushDialogTurn)을 그대로 쓰므로 별도 번호
      // 매김이 필요 없다.
      if (dialogScript.length === 0) {
        const nonEmpty = lines.map(l => l.trim()).filter(l => l);
        for (let i = 0; i < nonEmpty.length; i += 2) {
          const role = ((i / 2) % 2 === 0) ? 'A' : 'B';
          const text = nonEmpty[i];
          const translation = nonEmpty[i + 1] || '';
          _pushDialogTurn(dialogScript, seen, role, text, translation);
        }
      }

      return dialogScript;
    }
  };


  // 이 앱의 번호 형식은 한 항목의 "모든 줄"에 같은 번호를 붙인다("1. 단어" / "1. 뜻").
  // parseVocabulary()는 번호 없는 줄을 무시하므로, 뜻 줄에 번호를 빼먹으면 변환본을
  // 다시 불러올 때 뜻이 전부 사라진다(pdf_table_extract.js의 출력도 같은 형식).
  function formatNumberedVocab(items) {
    return items.map(v => {
      const lines = [`${v.num}. ${v.word}`];
      if (v.meaning) lines.push(`${v.num}. ${v.meaning}`);
      // 파생어/예문은 "자리"로 배정되므로(뜻→파생어→예문) 파생어가 비고 예문만 있으면
      // 자리표시자로 채워야 다시 불러올 때 밀리지 않는다 — 뒤 칸이 있을 때만 채운다.
      const ex = v.example ? (v.exampleTranslation ? `${v.example}>${v.exampleTranslation}` : v.example) : '';
      if (v.derivative || ex) lines.push(`${v.num}. ${v.derivative || DERIVATIVE_PLACEHOLDER}`);
      if (ex) lines.push(`${v.num}. ${ex}`);
      return lines.join('\n');
    });
  }

  // 번호 없는 단어장을 사용자가 고른 줄 구성대로 번호 형식으로 바꾼다. 자동 판정(_fallbackGroupSize)과 달리
  // 사람이 줄 수를 정하므로 괄호 같은 신호가 필요 없다. blankAt(1부터)은 원본에 없는 칸의 자리 — 거기에
  // 자리표시자를 끼워 뒤 줄이 제 칸으로 가게 한다(예: 단어/뜻/예문 3줄 → 3번째 파생어 칸을 비움).
  // 줄 수가 묶음으로 나누어떨어지지 않으면 어딘가 줄이 빠지거나 더 들어가 뒤가 전부 밀린 것이라 바꾸지 않는다.
  function numberUnnumberedVocab(lines, groupSize, blankAt) {
    const remainder = lines.length % groupSize;
    if (remainder !== 0) return { ok: false, remainder };
    const blocks = [];
    for (let i = 0; i < lines.length; i += groupSize) {
      const num = i / groupSize + 1;
      const group = lines.slice(i, i + groupSize);
      if (blankAt) group.splice(blankAt - 1, 0, DERIVATIVE_PLACEHOLDER);
      blocks.push(group.map(l => `${num}. ${l}`).join('\n'));
    }
    return { ok: true, text: blocks.join('\n\n') + '\n' };
  }

  window.App.DataParser = {
    detectFileType: Parser.detectFileType,
    parseVocabulary: Parser.parseVocabulary,
    parseDialog: Parser.parseDialog,
    extractVocabWordCandidates: _extractVocabWordCandidates,
    numberedLineRatio: _numberedLineRatio,
    extractDialogWordCandidates: _extractDialogWordCandidates,
    fallbackGroupSize: _fallbackGroupSize,
    dialogNumLegacy: _dialogNumLegacy,
    formatNumberedVocab,
    numberUnnumberedVocab,
    DERIVATIVE_PLACEHOLDER
  };
})();
