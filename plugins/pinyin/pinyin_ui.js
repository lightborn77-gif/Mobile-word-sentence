/* =========================================================
 * plugins/pinyin/pinyin_ui.js — 카드 단어 아래 한어병음 줄 + 헤더 ⋯ 줄의 켜기/끄기 버튼(pīn)
 * - 화면 조각(DOM·CSS·문구)을 이 파일이 다 만든다. 본체와 만나는 곳: ① #cardWord 관찰과 그 뒤에 줄 삽입, #cardExtra 관찰과 예문 글자 뒤에 줄 삽입
 *   ② 헤더 펼침 줄(#headerTray)의 품사 버튼 옆에 버튼 삽입 ③ 메뉴 출처 상자(.credit-box)에 한 줄 — 없으면 조용히 건너뛴다.
 * - 학습 언어가 중국어일 때만 줄과 버튼이 나온다(헤더가 꽉 차서 영어·일본어 등에선 자리를 안 쓴다). IPA 버튼과 따로 둔다.
 * - 표기(성조 부호/숫자/성조 없음)와 띄어쓰기 단위(단어마다/글자마다)는 버튼을 길게 누르면(PC는 우클릭) 뜨는 작은 창 — 본체 설정 화면에 흔적을 남기지 않으려고.
 * - 펼친 예문 줄(#cardExtra) 아래에도 병음을 단다. 보여 주기만 한다(밑줄·고치기 없음) — 그 줄 누르기는 본체의 읽기 몫이다.
 * - 병음은 단어 글자와 다른 요소라 TTS·퀴즈 채점·검색·저장에 섞이지 않는다.
 * - 설정 창의 '글자 위에 병음'(루비, 기본 꺼짐)을 켜면 병음 줄 대신 #cardWord의 한자에 <ruby>를 덧입히고, 줄에는 🚩와 안내만 남는다.
 *   본체 그리기 코드를 안 고치려고 그린 뒤에 덧입히고, 다시 계산할 때는 원래 텍스트 노드로 되돌린 다음 시작한다. 고치기는 작은 병음(rt)을 눌러서 한다 — 글자 누르기는 본체 몫으로 남긴다.
 * - 카드에 "보이는" 글자로만 찾는다. 뒤→앞 퀴즈처럼 카드에 뜻이 문제로 나와 있으면 한자가 없어 안 뜨고,
 *   정답을 흘리지 않는다(IPA·한자 플러그인과 같은 원칙).
 * - 밑줄(추측한 읽기)이나 고친 자리를 누르면 안내 아래에 그 글자의 후보 읽기 버튼이 뜬다. 후보는 한자 플러그인(App.Kanji)과 병음 사전 단어(경성·드문 읽기)를
 *   합치고 지금 읽기의 경성을 늘 더한다. 고른 읽기는 "문장 + 글자 위치"로만 저장한다(다른 문장의 같은 글자로 번지지 않게). 한자 플러그인이 없어도 사전 후보로 고를 수 있다.
 * - 내 수정(AI 검수 포함)은 새 문장에도 번진다: 코어가 고친 자리의 세 글자 묶음(띄어쓰기 단어 경계까지)을 배워, 다른 문장의 밑줄 자리에만 그 읽기를 옮겨 적용한다.
 *   옮겨 적용한 자리는 '내가 고친' 회색 점과 다른 색 점으로 보이고, 누르면 안내와 후보가 뜨며 후보를 고르면 내 수정이 된다(배운 것은 따로 저장하지 않는다).
 * - 병음 설정 창(pīn 길게 누름) 맨 아래 입구로 "확인할 병음 n문장" 목록을 연다: 지금 열린 리스트에서 밑줄(또는 옮겨 적용한 자리)이 남은 문장만 모아 10개씩 보여 주고,
 *   밑줄을 누르면 위와 같은 고치기 흐름이 뜬다. 고치거나 확인한 문장은 바로 빠진다. 문장 찾기는 창을 열 때만, 조금씩 나눠서 한다(수천 문장도 화면이 안 멈추게).
 * - 목록 창의 "내보내기"는 목록의 문장(범위를 '리스트 전체'로 바꾸면 리스트의 모든 문장)을 N문장씩 JSON 파일로 저장하고(AI 검수용, 어디까지 내보냈는지는 리스트마다 저장, '리스트 전체'면 밑줄 없는 다음자도 check로 넣어 AI가 틀린 것만 답한다), "불러오기"는 AI가 돌려준 수정 JSON("글자:병음")을 고친 읽기로 한꺼번에 넣는다(밑줄 없던 확실한 읽기나 내가 고친 읽기를 AI가 바꾼 곳만 체크 창으로 먼저 묻는다. AI 답으로 들어온 자리는 테두리 점으로 따로 표시하고 다음 AI 답이 묻지 않고 덮는다) — 글자가 위치와 다르거나 목록에 없는 문장은 건너뛰고 센다. "내 수정 저장"은 저장된 고친 읽기 전체를 같은 모양으로 내려받는다.
 * - 병음 줄 끝의 🚩(단축키 Q)로 이상한 문장을 표시해 두고, 내보내기 범위 '🚩 문장만'으로 그 문장만 AI에게 보낸다. AI 답으로 고쳐진 문장은 표시가 풀리고, 답에 없는 문장은 남는다.
 * - 켜기/끄기·표기는 App.Storage의 자기 키(StorageKeys.PLUGIN_PINYIN_*)에 둔다 — 본체 설정(appSettings)은 등록된 키만 받아서.
 * ========================================================= */
(function () {
  'use strict';

  const P = window.App && window.App.Pinyin;
  if (!P || typeof P.convert !== 'function') return;

  const LABELS = {
    ko: { ruby: '글자 위에 병음', on: '병음 보기: 켜짐', off: '병음 보기: 꺼짐', hint: ' (길게 누르면 표기 설정)', credit: '병음 사전: ',
      mark: '성조 부호 (nǐ hǎo)', num: '숫자 (ni3 hao3)', none: '성조 없음 (ni hao)',
      char: '글자마다 (nǐ men)', word: '단어마다 (nǐmen)', guess: '밑줄 친 읽기는 문맥상 확인이 필요한 자리예요. 맞을 수도 있으니 교재로 확인해 보세요.',
      plain: '사전이 정한 읽기예요. 틀렸으면 고를 수 있어요.', fixed: '내가 고친 읽기예요. 소리(TTS)는 기기 음성이 읽어서 다를 수 있어요.', aiFixed: 'AI 검수로 고친(확인한) 읽기예요. 다음 AI 검수 답이 묻지 않고 덮어써요. 후보를 고르면 내가 고친 읽기가 돼요.', learned: '다른 문장에서 검수한 읽기를 옮겨 썼어요.', pick: '이 문장에서 이 글자의 읽기:', revert: '되돌리기', which: '목록에 넣을 것', whichGuess: '밑줄만', whichLearned: '옮겨 적용한 것만', whichBoth: '둘 다',
      review: '확인할 병음 {n}문장', reviewScan: '확인할 병음 문장 찾는 중…', reviewNone: '확인할 병음 문장이 없어요', reviewMore: '더 보기 ({n}개 남음)', close: '닫기',
      export: '내보내기', import: '불러오기', exportFixes: '내 수정 저장', fixesNone: '저장된 내 수정이 없어요', fixesExported: '내 수정 {n}문장을 저장했어요', exportGuide: '중국어 문장의 병음 검수 요청입니다. sentences의 각 항목은 문장(text), 앱이 붙인 병음(pinyin), 사전이 확정하지 못해 추측한 글자들(guess)입니다. '
      + 'guess의 i는 문장 안 글자 위치(0부터, 한자가 아닌 글자도 셉니다), ch는 그 글자, now는 지금 읽기, candidates는 참고용 후보입니다. '
      + '각 문장의 문맥에서 guess 글자의 올바른 읽기를 정해, 설명 없이 JSON 객체 하나로만 답해 주세요. 형식은 {"문장": {"위치": "글자:병음"}} 이고 예는 {"睡得好": {"1": "得:dei3"}} 입니다(글자가 그 위치의 글자와 다르면 버려집니다). 문장은 text를 한 글자도 바꾸지 말고 그대로 적어 주세요. '
      + '병음은 숫자 성조(경성은 5, ü는 v로 써도 됨)로 적고, 후보에 없어도 맞는 읽기면 써도 됩니다. 추측이 맞을 때도 "글자:now값"으로 적고, 모든 guess 자리에 답해 주세요. '
      + 'guess가 아닌 자리라도 pinyin에서 틀린 병음이 보이면 같은 형식으로 함께 고쳐 주세요. 단 실제로 틀린 읽기만 고치고, 경성 표기·띄어쓰기 같은 표기 습관 차이는 고치지 마세요. '
      + '문장 자체가 이상하면(오타, 없는 말, 어색한 문장) text는 절대 바꾸지 말고, 병음은 원문 그대로 읽어 같은 형식으로 답한 뒤, 같은 JSON 객체에 "_notes" 키로 [{"n": 그 문장의 n 값(없으면 생략), "text": 원문, "why": 한 줄 이유, "suggest": 고친 문장(모르면 빈 문자열), "fixes": {"위치": "글자:병음"}}] 를 덧붙여 주세요. fixes는 suggest(고친 문장) 기준 글자 위치이고 다음자처럼 읽기가 헷갈리는 글자만 적습니다(없으면 생략). 아주 확실히 틀린 문장만 적고 간체·번체 혼용 같은 표기 차이는 적지 마세요.',
      batch: '내보낼 개수', batchUnit: '문장씩', fileName: '파일 이름', exported: '{file} — {n}문장을 내보냈어요 (남은 문장 {left})', exportFail: '파일을 내보내지 못했어요. 다시 시도해 주세요', exportedAll: '모두 내보냈어요 (파일 {n}개). 다시 누르면 1번부터 새로 내보내요', imported: '{ok}곳 반영, {skip}곳 건너뜀', importFail: '읽을 수 없는 파일이에요', unknown: '목록에 없는 문장 {n}개', importApplyFail: '반영하다 오류가 났어요 (일부만 들어갔을 수 있어요)', notesSaved: '문장이 이상하다는 메모 {n}개를 파일로 저장했어요',
      editsTitle: '고친 문장으로 바꾸기', editsHint: '체크한 문장만 이 리스트에서 바뀌고, 바꾸기 전 원문은 파일로 저장돼요. 회화 리스트는 대상이 아니에요.', editsApply: '바꾸기', editsSkip: '바꾸지 않기', editsDone: '문장 {n}개를 바꿨어요 (원문은 파일로 저장)', editsBackupHead: '번호\t원문\t바꾼 문장', editsFixesDropped: '어느 리스트에도 없는 옛 문장의 내 수정 {n}곳은 정리했어요 (백업 파일 저장)',
      scope: '내보낼 문장', scopeGuess: '확인할 문장만', scopeAll: '리스트 전체', scopeFlag: '🚩 문장만', flagCount: '🚩 {n}문장', flagOn: '🚩 표시 (Q)', flagOff: '🚩 표시 풀기 (Q)', flagged: '🚩 표시했어요', unflagged: '🚩 표시를 풀었어요', flagNone: '🚩 표시한 문장이 없어요', flagCleared: '🚩 {n}개 해제', flagGuide: '아래 문장들은 학습자가 병음이나 문장이 이상하다고 표시한 것입니다. 어디가 이상한지 특히 꼼꼼히 봐 주세요. ',
      progress: '{sent} / {total}문장 내보냄',
      exportGuideAll: '중국어 학습 문장 리스트의 검수 요청입니다. sentences의 각 항목은 문장(text), 앱이 붙인 병음(pinyin), 앱이 확신하지 못해 추측한 글자들(guess, 없는 문장도 있음), 앱이 확신했지만 읽기가 여럿인 글자들(check, 없는 문장도 있음)입니다. '
      + 'guess·check의 i는 문장 안 글자 위치(0부터, 한자가 아닌 글자도 셉니다), ch는 그 글자, now는 지금 읽기, candidates는 참고용 후보입니다. 문장마다 먼저 문장 자체와 모든 글자의 병음을 처음부터 끝까지 읽고 두 가지를 봐 주세요. '
      + '(1) 병음: pinyin 전체에서 실제로 틀린 읽기를 찾아 고치고, guess 자리는 맞든 틀리든 모두 답해 주세요(맞으면 "글자:now값"). check는 빠뜨리기 쉬운 자리를 모은 최소 목록일 뿐이에요 — check에 없는 글자(단어 안 글자 포함)도 똑같이 검사하고, check 자리는 하나씩 문맥으로 확인해 틀린 것만 답에 넣으세요(맞으면 적지 않음). 경성 표기·띄어쓰기 같은 표기 습관 차이는 고치지 마세요. '
      + '형식은 {"문장": {"위치": "글자:병음"}} 이고 예는 {"睡得好": {"1": "得:dei3"}} 입니다(글자가 그 위치의 글자와 다르면 버려집니다). 문장은 text를 한 글자도 바꾸지 말고 그대로 적고, 병음은 숫자 성조(경성은 5, ü는 v로 써도 됨)로 적어 주세요. 고칠 것도 guess도 없는 문장은 적지 않습니다. '
      + '(2) 문장: 문장 자체가 이상하면(오타, 없는 말, 어색한 문장) text는 절대 바꾸지 말고, 같은 JSON 객체에 "_notes" 키로 [{"n": 그 문장의 n 값(없으면 생략), "text": 원문, "why": 한 줄 이유, "suggest": 고친 문장(모르면 빈 문자열), "fixes": {"위치": "글자:병음"}}] 를 덧붙여 주세요. fixes는 suggest(고친 문장) 기준 글자 위치이고 다음자처럼 읽기가 헷갈리는 글자만 적습니다(없으면 생략). 아주 확실히 틀린 문장만 적고 간체·번체 혼용 같은 표기 차이는 적지 마세요. '
      + '설명 없이 JSON 객체 하나로만 답해 주세요.',
      sureTitle: 'AI가 바꾼 확실한 읽기', sureHint: '앱이 밑줄 없이 확실하다고 본 읽기(또는 내가 고친 읽기)를 AI가 다르게 고친 곳이에요. 체크한 것만 반영돼요. AI도 틀릴 수 있으니 한 번 봐 주세요.', sureApply: '반영', sureSkip: '반영하지 않기', sureSkipped: '확실한 읽기 수정 {n}곳은 반영하지 않았어요' },
    en: { ruby: 'Pinyin above characters', on: 'Pinyin: on', off: 'Pinyin: off', hint: ' (long-press for options)', credit: 'Pinyin dictionary: ',
      mark: 'Tone marks (nǐ hǎo)', num: 'Tone numbers (ni3 hao3)', none: 'No tones (ni hao)',
      char: 'Per character (nǐ men)', word: 'Per word (nǐmen)', guess: 'Underlined readings need a contextual check. They may be correct; check your textbook.',
      plain: 'Reading from the dictionary. Pick another if it is wrong.', fixed: 'You changed this reading. The voice (TTS) is your device’s own and may still say it differently.', aiFixed: 'Set (or confirmed) by an AI review. The next AI review overwrites it without asking. Pick a reading to make it your own.', learned: 'Carried over from a reading you checked in another sentence.', pick: 'Reading of this character in this sentence:', revert: 'Undo', which: 'List', whichGuess: 'Underlined only', whichLearned: 'Carried over only', whichBoth: 'Both',
      review: '{n} sentences to check', reviewScan: 'Looking for sentences to check…', reviewNone: 'No sentences to check', reviewMore: 'Show more ({n} left)', close: 'Close',
      export: 'Export', import: 'Import', exportFixes: 'Save my fixes', fixesNone: 'No saved fixes', fixesExported: 'Saved my fixes for {n} sentences', exportGuide: 'This is a request to proofread pinyin for Chinese sentences. Each item in sentences has the sentence (text), the pinyin the app gave (pinyin), and the characters whose reading was only guessed (guess). '
      + 'In guess, i is the character position in the sentence (from 0, counting non-Han characters too), ch is the character, now is the current reading, and candidates are hints. '
      + 'Decide the correct reading of each guessed character from its sentence and reply with one JSON object only, no explanation. Format {"sentence": {"position": "character:pinyin"}}, e.g. {"睡得好": {"1": "得:dei3"}} (an entry is dropped if the character differs from the one at that position). Copy each sentence exactly as text, without changing any character. '
      + 'Write pinyin with tone numbers (5 for neutral; v is fine for ü); a reading outside the candidates is allowed if correct. Even when the guess is right, write "character:now value". Answer every guess position. '
      + 'If you see a wrong syllable in pinyin outside the guess positions, fix it too in the same format. Fix only readings that are actually wrong, not style differences such as neutral-tone marking or spacing. '
      + 'If a sentence itself looks wrong (typo, non-existent word, awkward), never change text; give the pinyin for the sentence as written in the same format, and add a "_notes" key to the same JSON object: [{"n": the n value of that sentence (omit if absent), "text": original, "why": one-line reason, "suggest": corrected sentence or empty string, "fixes": {"position": "character:pinyin"}}]. fixes uses character positions in suggest (the corrected sentence) and lists only characters with an ambiguous reading such as polyphones (omit if none). Only list clearly wrong sentences, not style differences such as simplified/traditional mixing.',
      batch: 'Export', batchUnit: 'sentences at a time', fileName: 'File name', exported: '{file} — exported {n} sentences ({left} left)', exportFail: 'Could not export the file. Please try again', exportedAll: 'All exported ({n} files). Press again to start over from 1', imported: '{ok} applied, {skip} skipped', importFail: 'Could not read that file', unknown: '{n} sentences not in this list', importApplyFail: 'Error while applying the fixes (some may have been applied)', notesSaved: 'Saved {n} notes about odd sentences to a file',
      editsTitle: 'Replace with corrected sentences', editsHint: 'Only checked sentences are changed in this list, and the originals are saved to a file first. Dialog lists are not covered.', editsApply: 'Replace', editsSkip: 'Do not replace', editsDone: 'Replaced {n} sentences (originals saved to a file)', editsBackupHead: 'no.\toriginal\treplaced', editsFixesDropped: 'Cleaned up your fixes for {n} old sentences no longer in any list (backup file saved)',
      scope: 'Export', scopeGuess: 'Sentences to check', scopeAll: 'Whole list', scopeFlag: '🚩 only', flagCount: '🚩 {n} sentences', flagOn: '🚩 Flag (Q)', flagOff: '🚩 Unflag (Q)', flagged: '🚩 Flagged', unflagged: '🚩 Flag removed', flagNone: 'No flagged sentences', flagCleared: '{n} flags cleared', flagGuide: 'A learner flagged the sentences below because the pinyin or the sentence looked odd. Check them especially carefully. ',
      progress: '{sent} / {total} sentences exported',
      exportGuideAll: 'This is a request to proofread a list of Chinese study sentences. Each item in sentences has the sentence (text), the pinyin the app gave (pinyin), the characters whose reading the app only guessed (guess; may be empty), and the characters the app was sure of but that have several readings (check; may be empty). '
      + 'In guess and check, i is the character position in the sentence (from 0, counting non-Han characters too), ch is the character, now is the current reading, and candidates are hints. For each sentence, first read the sentence itself and the pinyin of every character from start to end, then check two things. '
      + '(1) Pinyin: find and fix readings that are actually wrong anywhere in pinyin, and answer every guess position whether right or wrong (if right, "character:now value"). check is only a minimum list of easy-to-miss spots: characters not in check (including those inside words) must be checked just the same; check each check position against the context and answer only the wrong ones (leave out the right ones). Do not change style differences such as neutral-tone marking or spacing. '
      + 'Format {"sentence": {"position": "character:pinyin"}}, e.g. {"睡得好": {"1": "得:dei3"}} (an entry is dropped if the character differs from the one at that position). Copy each sentence exactly as text, and write pinyin with tone numbers (5 for neutral; v is fine for ü). Leave out sentences with nothing to fix and no guess. '
      + '(2) Sentences: if a sentence itself looks wrong (typo, non-existent word, awkward), never change text; add a "_notes" key to the same JSON object: [{"n": the n value of that sentence (omit if absent), "text": original, "why": one-line reason, "suggest": corrected sentence or empty string, "fixes": {"position": "character:pinyin"}}]. fixes uses character positions in suggest and lists only characters with an ambiguous reading such as polyphones (omit if none). Only list clearly wrong sentences, not style differences such as simplified/traditional mixing. '
      + 'Reply with one JSON object only, no explanation.',
      sureTitle: 'Confident readings the AI changed', sureHint: 'The AI changed readings the app was sure of (no underline) or that you fixed yourself. Only checked ones are applied. The AI can be wrong too, so take a look.', sureApply: 'Apply', sureSkip: 'Do not apply', sureSkipped: 'Did not apply {n} changes to confident readings' }
  };
  function L(key) {
    const lang = (window.App?.I18N?.currentUILang === 'en') ? 'en' : 'ko';
    return LABELS[lang][key];
  }

  const CSS = `
.pinyin-line { display: none; margin: -6px 0 6px; line-height: 1.35; text-align: center;
  color: var(--text-secondary); overflow-wrap: anywhere;
  font-family: 'Segoe UI', 'Noto Sans', Roboto, 'Lucida Sans Unicode', 'Arial Unicode MS', sans-serif; }
.pinyin-example { color: var(--text-secondary); font-size: 0.9em; line-height: 1.35; overflow-wrap: anywhere;
  font-family: 'Segoe UI', 'Noto Sans', Roboto, 'Lucida Sans Unicode', 'Arial Unicode MS', sans-serif; }
.pinyin-guess { text-decoration: underline dotted; text-decoration-color: var(--text-secondary); text-underline-offset: 3px; cursor: help; }
.pinyin-fixed { position: relative; cursor: pointer; }
.pinyin-fixed::after { content: ''; position: absolute; left: 50%; bottom: -3px; width: 4px; height: 4px; margin-left: -2px; border-radius: 50%;
  background: var(--text-secondary); opacity: 0.55; }
.pinyin-aifixed { position: relative; cursor: pointer; }
.pinyin-aifixed::after { content: ''; position: absolute; left: 50%; bottom: -4px; width: 4px; height: 4px; margin-left: -3px; border-radius: 50%;
  border: 1px solid var(--text-secondary); opacity: 0.75; }
.pinyin-plain { cursor: pointer; }
.pinyin-flag { font: inherit; font-size: 14px; border: 0; background: none; cursor: pointer; padding: 2px 8px; margin-left: 4px; opacity: 0.3; filter: grayscale(1); }
.pinyin-flag.on { opacity: 1; filter: none; }
.pinyin-learned { position: relative; cursor: pointer; }
.pinyin-learned::after { content: ''; position: absolute; left: 50%; bottom: -3px; width: 4px; height: 4px; margin-left: -2px; border-radius: 50%;
  background: var(--accent-color); opacity: 0.85; }
.pinyin-rubied { line-height: 1.7; }
.pinyin-rubied rt { font-size: max(12px, 0.4em); font-weight: 400; letter-spacing: 0; line-height: 1.2; color: var(--text-secondary);
  -webkit-user-select: none; user-select: none;
  font-family: 'Segoe UI', 'Noto Sans', Roboto, 'Lucida Sans Unicode', 'Arial Unicode MS', sans-serif; }
.pinyin-rubied rt, .pinyin-rubied rt span { white-space: nowrap; }
.pinyin-rubied ruby { padding: 0 1px; }
.pinyin-guess-hint { margin-top: 2px; font-size: 12px; color: var(--text-secondary); opacity: 0.85; -webkit-user-select: none; user-select: none; }
.header-tray .pinyin-toggle-btn { display: none; font-size: 13px; letter-spacing: -0.5px; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
.header-tray .pinyin-toggle-btn.zh { display: inline-flex; }
.pinyin-hint-btns { display: flex; flex-wrap: wrap; justify-content: center; margin-top: 4px; }
.pinyin-hint-btns button { font: inherit; font-size: 14px; padding: 4px 10px; margin: 3px; border-radius: 8px; cursor: pointer;
  background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-color); }
.pinyin-hint-btns button.on { font-weight: 700; border-color: var(--text-secondary); }
.pinyin-review { position: fixed; top: 0; left: 0; right: 0; bottom: 0; z-index: 10001; display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.45); }
.pinyin-review-box { box-sizing: border-box; width: 92vw; max-width: 560px; max-height: 82vh; overflow-y: auto; padding: 12px 14px; border-radius: 12px;
  background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-color); box-shadow: var(--shadow-md); }
.pinyin-review-head { display: flex; align-items: center; justify-content: space-between; font-weight: 700; margin-bottom: 6px; }
.pinyin-review-batch { margin-bottom: 4px; font-size: 14px; color: var(--text-secondary); }
.pinyin-review-which { margin-bottom: 4px; font-size: 14px; color: var(--text-secondary); }
.pinyin-review-which label { margin-right: 10px; white-space: nowrap; cursor: pointer; }
.pinyin-review-batch input.pinyin-review-name { width: 11em; max-width: 50vw; }
.pinyin-review-batch input { width: 4.5em; font: inherit; padding: 2px 4px; margin: 0 4px; }
.pinyin-review-row { padding: 8px 0; border-top: 1px solid var(--border-color); text-align: center; }
.pinyin-review-text { font-size: 18px; overflow-wrap: anywhere; }
.pinyin-review-py { margin-top: 2px; color: var(--text-secondary); font-size: 15px; overflow-wrap: anywhere; }
.pinyin-review-box button.pinyin-review-more, .pinyin-review-head button { font: inherit; padding: 6px 12px; border-radius: 8px; cursor: pointer;
  background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-color); }
.pinyin-review-more { display: block; margin: 8px auto 0; }
.pinyin-menu-entry { display: block; width: 100%; font: inherit; padding: 6px 0; text-align: left; cursor: pointer; border: 0; background: none; color: var(--text-primary); }
.pinyin-menu { position: fixed; z-index: 10000; padding: 8px 12px; border-radius: 10px; font-size: 15px;
  background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-color); box-shadow: var(--shadow-md); }
.pinyin-menu label { display: flex; align-items: center; gap: 8px; padding: 6px 0; cursor: pointer; white-space: nowrap; }
.pinyin-menu-sep { height: 1px; margin: 4px 0; background: var(--border-color); }
@media (max-width: 400px) {
  .header-tray { gap: 2px; }
  .header-tray .icon-btn { width: 32px; min-width: 32px; }
}
`;

  const STYLES = ['mark', 'num', 'none'];
  const StorageKeys = window.App.StorageKeys;
  const Storage = (StorageKeys && StorageKeys.PLUGIN_PINYIN_SHOW) ? window.App.Storage : null;
  function _readShow() { return !Storage || Storage.get(StorageKeys.PLUGIN_PINYIN_SHOW, '1') !== '0'; }
  function _writeShow(on) { if (Storage) Storage.set(StorageKeys.PLUGIN_PINYIN_SHOW, on ? '1' : '0'); }
  function _readStyle() {
    const v = Storage ? Storage.get(StorageKeys.PLUGIN_PINYIN_STYLE, 'mark') : 'mark';
    return STYLES.indexOf(v) >= 0 ? v : 'mark';
  }
  function _writeStyle() { if (Storage) Storage.set(StorageKeys.PLUGIN_PINYIN_STYLE, _style); }
  function _readRuby() { return !!(Storage && StorageKeys.PLUGIN_PINYIN_RUBY) && Storage.get(StorageKeys.PLUGIN_PINYIN_RUBY, '0') === '1'; }
  function _writeRuby() { if (Storage && StorageKeys.PLUGIN_PINYIN_RUBY) Storage.set(StorageKeys.PLUGIN_PINYIN_RUBY, _ruby ? '1' : '0'); }
  // 띄어쓰기 단위: 단어 목록 파일이 없어도 코어가 글자마다로 되돌리니 저장값만 지키면 된다.
  const UNITS = ['word', 'char'];
  function _readUnit() {
    const v = (Storage && StorageKeys.PLUGIN_PINYIN_UNIT) ? Storage.get(StorageKeys.PLUGIN_PINYIN_UNIT, 'word') : 'word';
    return UNITS.indexOf(v) >= 0 ? v : 'word';
  }
  function _readFixes() {
    const v = Storage && StorageKeys.PLUGIN_PINYIN_FIXES ? Storage.getJSON(StorageKeys.PLUGIN_PINYIN_FIXES, {}) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }
  const WHICH = ['guess', 'learned', 'both'];
  function _readWhich() {
    const v = Storage && StorageKeys.PLUGIN_PINYIN_REVIEW ? Storage.get(StorageKeys.PLUGIN_PINYIN_REVIEW, 'both') : 'both';
    return WHICH.indexOf(v) >= 0 ? v : 'both';
  }
  // 내보낼 범위: 'guess'(밑줄·옮겨 적용 자리가 있는 문장만, 예전 동작) | 'all'(리스트 전체를 N문장씩 — 병음 밑줄과 상관없는 문장 오류까지 AI가 보게)
  const SCOPES = ['guess', 'all', 'flag'];
  function _readScope() {
    const v = Storage && StorageKeys.PLUGIN_PINYIN_SCOPE ? Storage.get(StorageKeys.PLUGIN_PINYIN_SCOPE, 'guess') : 'guess';
    return SCOPES.indexOf(v) >= 0 ? v : 'guess';
  }
  function _readBatch() {
    const n = Storage && StorageKeys.PLUGIN_PINYIN_BATCH ? Number(Storage.get(StorageKeys.PLUGIN_PINYIN_BATCH, String(BATCH_DEFAULT))) : BATCH_DEFAULT;
    return n >= 1 && n <= 5000 ? Math.floor(n) : BATCH_DEFAULT;
  }
  function _readAiFixes() {
    const v = Storage && StorageKeys.PLUGIN_PINYIN_AI_FIXES ? Storage.getJSON(StorageKeys.PLUGIN_PINYIN_AI_FIXES, {}) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }
  function _readFlags() {
    const v = Storage && StorageKeys.PLUGIN_PINYIN_FLAGS ? Storage.getJSON(StorageKeys.PLUGIN_PINYIN_FLAGS, {}) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }
  function _writeFlags() { if (Storage && StorageKeys.PLUGIN_PINYIN_FLAGS) Storage.setJSON(StorageKeys.PLUGIN_PINYIN_FLAGS, _flags); }
  function _isFlagged(text) { return Object.prototype.hasOwnProperty.call(_flags, text); }
  function _toggleFlag(text) {
    if (_isFlagged(text)) delete _flags[text]; else _flags[text] = 1;
    _writeFlags();
    _toast(L(_isFlagged(text) ? 'flagged' : 'unflagged'));
    refresh();
    if (_reviewBox) _renderReview();
  }
  function _flagButton(text) {
    const on = _isFlagged(text);
    const b = _el('button', on ? 'pinyin-flag on' : 'pinyin-flag', '🚩');
    b.type = 'button';
    b.title = L(on ? 'flagOff' : 'flagOn');
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    // 카드의 누르기·길게 누르기 동작까지 번지지 않게
    b.addEventListener('click', (e) => { e.stopPropagation(); _toggleFlag(text); });
    return b;
  }

  // AI 표시는 고친 읽기가 남아 있는 자리에만 둔다(되돌리거나 문장이 빠지면 같이 지운다)
  function _isAi(text, i) { return !!(_aiFixes[text] && _aiFixes[text][i] && _fixes[text] && _fixes[text][i]); }
  function _markAi(text, i, on) {
    const own = _aiFixes[text] || {};
    if (on) own[i] = 1; else delete own[i];
    if (Object.keys(own).length) _aiFixes[text] = own; else delete _aiFixes[text];
  }
  function _writeFixes() {
    if (Storage && StorageKeys.PLUGIN_PINYIN_FIXES) Storage.setJSON(StorageKeys.PLUGIN_PINYIN_FIXES, _fixes);
    Object.keys(_aiFixes).forEach((text) => Object.keys(_aiFixes[text]).forEach((i) => { if (!_fixes[text] || !_fixes[text][i]) _markAi(text, i, false); }));
    if (Storage && StorageKeys.PLUGIN_PINYIN_AI_FIXES) Storage.setJSON(StorageKeys.PLUGIN_PINYIN_AI_FIXES, _aiFixes);
    P.setFixes(_fixes);
  }
  // syl=null이면 되돌린다. 문장에 고친 자리가 없어지면 문장 항목도 지운다.
  function _setFix(text, idx, syl) {
    const own = Object.prototype.hasOwnProperty.call(_fixes, text) ? _fixes[text] : {};
    if (syl) own[idx] = syl; else delete own[idx];
    if (Object.keys(own).length) _fixes[text] = own; else delete _fixes[text];
    _markAi(text, idx, false); // 내가 고르면 내 수정이 된다
    _writeFixes();
    refresh();
    _reviewAfterFix();
  }
  function _writeUnit() { if (Storage && StorageKeys.PLUGIN_PINYIN_UNIT) Storage.set(StorageKeys.PLUGIN_PINYIN_UNIT, _unit); }

  let _show = true;
  let _style = 'mark';
  let _unit = 'word';
  let _ruby = false;
  let _cardObserver = null;
  let _line = null;
  let _btn = null;
  let _menu = null;
  let _hint = null;
  let _hintTimer = null;
  let _text = '';
  let _fixes = {};
  let _aiFixes = {}; // 문장 → { 글자 위치: 1 } — _fixes 중 AI 답으로 들어온 자리
  let _flags = {};   // 문장 → 1 — 🚩 표시
  let _which = 'both'; // 확인할 병음 목록에 넣을 자리: guess | learned | both (옮겨 적용한 자리도 검수에서 빠지지 않게 기본은 both)

  function _isChinese() {
    const el = document.getElementById('studyLangSelect');
    return !!el && el.value === 'zh';
  }

  // 텍스트 노드만 모은다 — 카드 단어 뒤에 붙는 📖·🎬 링크(<a>)는 단어가 아니다.
  function _cardWordText(card) {
    let s = '';
    card.childNodes.forEach((n) => { if (n.nodeType === 3) s += n.nodeValue; });
    return s.trim();
  }

  function _refreshExample() {
    const box = document.getElementById('cardExtra');
    if (!box) return;
    box.querySelectorAll('.pinyin-example').forEach((el) => el.remove());
    const row = box.querySelector('div.card-extra-example');
    if (!row || !_show || !_isChinese()) return;
    const raw = Array.from(row.childNodes).find((n) => n.nodeType === 3);
    const pieces = raw ? P.convertMarked(raw.nodeValue.trim(), _style, _unit) : [];
    if (!pieces.length) return;
    const el = _el('div', 'pinyin-example');
    el.lang = 'zh-Latn-pinyin';
    _fillPinyin(el, pieces, '');
    const plain = el.textContent;   // 밑줄·누르기용 span을 걷는다(띄어쓰기는 병음 줄과 같게)
    el.textContent = plain;
    row.insertBefore(el, raw.nextSibling);
  }

  function refresh() {
    _refreshExample();
    if (_btn) _btn.classList.toggle('zh', _isChinese());
    if (!_line) return;
    const card = document.getElementById('cardWord');
    if (card) _removeRuby(card);
    let pieces = [];
    let rubied = false;
    _text = '';
    if (_show && card && _isChinese() && card.style.display !== 'none') {
      // 구간(/) 칩은 글자가 칩 안에 있어 카드 글자만으로는 원문 키를 못 만든다.
      const chipped = card.querySelector('.tts-seg-group') ? _dialogText() : '';
      const shown = chipped || _cardWordText(card);
      _text = chipped || _keyOf(shown);
      const hide = _text !== shown ? _parenIdx(_text) : null;
      pieces = P.convertMarked(_text, _style, _ruby ? 'char' : _unit, hide);
      if (_ruby && pieces.length) { _addRuby(card, _text, pieces, hide); rubied = true; }
    }
    if (_hint && _line.contains(_hint)) _hint = null;
    _fillPinyin(_line, rubied ? [] : pieces, _text);
    if (pieces.length && _text) _line.appendChild(_flagButton(_text));
    if (pieces.length) _line.style.fontSize = _lineSize(card) + 'px';
    _line.style.display = pieces.length ? 'block' : 'none';
    // 루비를 씌우고 벗긴 것은 우리가 만든 변화다 — 버리지 않으면 관찰자가 끝없이 다시 부른다.
    if (_cardObserver) _cardObserver.takeRecords();
  }

  function _dialogText() {
    const S = window.App.State;
    if (!S || !S.getCurrentMode || S.getCurrentMode() !== 'dialog') return '';
    const item = (S.getDialogScript() || [])[S.getCurrentIndex()];
    return item && typeof item.text === 'string' ? _keyText(item.text) : '';
  }

  const HAN_RE = /\p{Script=Han}/u;

  function _removeRuby(card) {
    card.querySelectorAll('.pinyin-rubied').forEach((el) => el.replaceWith(el._pinyinRaw));
  }

  // 카드의 글자를 앞에서부터 문장 키의 글자 위치에 맞춰 간다(괄호 숨김·칩으로 카드 글자가 키와 다를 수 있어 한자만 맞춘다).
  function _addRuby(card, text, pieces, hide) {
    const chars = Array.from(text);
    const at = new Map();
    pieces.forEach((segs) => segs.forEach((s) => { if (s.i !== undefined) at.set(s.i, s); }));
    const nodes = [];
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.parentElement.closest('a, button, .card-role-tag, .tts-seg-playall')) nodes.push(node);
    }
    let next = 0;
    nodes.forEach((raw) => {
      const own = Array.from(raw.nodeValue);
      const idx = own.map((c) => {
        if (!HAN_RE.test(c)) return -1;
        let j = next;
        while (j < chars.length && (chars[j] !== c || (hide && hide.has(j)))) j++;
        if (j >= chars.length) return -1;
        next = j + 1;
        return j;
      });
      if (!idx.some((j) => at.has(j))) return;
      const box = _el('span', 'pinyin-rubied');
      let plain = '';
      for (let k = 0; k < own.length; k++) {
        const j = idx[k];
        const s = at.get(j);
        if (!s) { plain += own[k]; continue; }
        if (plain) { box.appendChild(document.createTextNode(plain)); plain = ''; }
        let base = own[k];
        // 儿化는 r이 앞 음절에 붙어 와서 儿 자리에는 병음이 없다 — 두 글자 위에 하나를 얹는다.
        if (/r$/.test(s.t) && idx[k + 1] === j + 1 && (own[k + 1] === '儿' || own[k + 1] === '兒') && !at.has(j + 1)) base += own[++k];
        const rt = _el('rt');
        const syl = s.t.replace(/^’/, '');
        const cls = _sylClass(s, text, chars);
        if (cls) rt.appendChild(_sylSpan(s, cls, syl)); else rt.textContent = syl;
        const ruby = _el('ruby', '', base);
        ruby.appendChild(rt);
        box.appendChild(ruby);
      }
      if (plain) box.appendChild(document.createTextNode(plain));
      box._pinyinRaw = raw;
      raw.replaceWith(box);
    });
  }

  // 눌러 볼 것이 없는 음절은 '' — 밑줄·점이 없어도 후보 읽기가 둘 이상이면 눌러 고칠 수 있다.
  function _sylClass(s, text, chars) {
    if (s.u) return text && _isAi(text, s.i) ? 'pinyin-fixed pinyin-aifixed' : 'pinyin-fixed';
    if (s.l) return 'pinyin-learned';
    if (s.g) return 'pinyin-guess';
    return chars && s.s && chars[s.i] && _candidates(chars[s.i]).length > 1 ? 'pinyin-plain' : '';
  }
  function _sylSpan(s, cls, label) {
    const span = _el('span', cls, label);
    span.dataset.i = String(s.i);
    span.dataset.s = s.s || '';
    return span;
  }

  // text는 밑줄 없는 음절의 후보 읽기를 찾는 데 쓴다(후보가 둘 이상이면 눌러 고칠 수 있게 span으로 감싼다).
  function _fillPinyin(el, pieces, text) {
    const chars = text ? Array.from(text) : null;
    el.textContent = '';
    pieces.forEach((segs, k) => {
      // 닫는 부호 앞·여는 부호 뒤 공백은 지운다(코어는 한자 아닌 덩어리도 공백으로 이어 붙인다). 부호 종류는 코어가 segs의 c·o로 알려 준다.
      if (k && !segs[0].c && !(pieces[k - 1].slice(-1)[0] || {}).o && !/^[,.!?;:]/.test(segs[0].t)) el.appendChild(document.createTextNode(' '));
      segs.forEach((s) => {
        const cls = _sylClass(s, text, chars);
        el.appendChild(cls ? _sylSpan(s, cls, s.t) : document.createTextNode(s.t));
      });
    });
  }

  // 카드 단어 글자 크기를 따른다(IPA 줄과 같은 규칙) — 슬라이더를 움직이면 #cardWord의 style이 바뀌어 관찰자가 다시 부른다.
  function _lineSize(card) {
    const word = parseFloat(card.style.fontSize) || Number(window.App.State?.getSetting?.('fontSize')) || 48;
    return Math.max(14, Math.round(word * 0.45));
  }

  function _closeHint() {
    if (_hint) { _hint.remove(); _hint = null; }
    clearTimeout(_hintTimer);
  }

  // 한자 플러그인이 알려 주는 후보 읽기(숫자 성조). 플러그인이 없거나 글자를 못 찾으면 [].
  function _unihan(ch) {
    const K = window.App && window.App.Kanji;
    const info = K && typeof K.lookup === 'function' ? K.lookup(ch, 'zh') : null;
    const out = [];
    ((info && info.pinyin) || []).forEach((m) => { const n = P.fromMark(m); if (n && out.indexOf(n) < 0) out.push(n); });
    return out;
  }

  // 눌러 고칠 때 보이는 후보. 한자 플러그인이 없어도 병음 사전만으로 고를 수 있다.
  function _candidates(ch) {
    const out = _unihan(ch);
    P.charReadings(ch).forEach((n) => { if (out.indexOf(n) < 0) out.push(n); });
    return out;
  }

  // AI 검수 요청에 싣는 후보. 사전 단어의 경성까지 넣으면 子·友 같은 글자가 전부 '확인할 자리'가 돼 요청이 불어나서, 한자 플러그인이 있으면 그쪽만.
  function _reviewCandidates(ch) {
    const u = _unihan(ch);
    return u.length ? u : P.charReadings(ch);
  }

  function _onSpanClick(e, host, text) {
    const t = e.target;
    if (!t || !t.classList || !(t.classList.contains('pinyin-guess') || t.classList.contains('pinyin-fixed') || t.classList.contains('pinyin-learned') || t.classList.contains('pinyin-plain'))) return;
    const mine = !!_hint && host.contains(_hint);
    _closeHint();
    if (!mine) _openHint(t, host, text);
  }

  function _openHint(span, host, text) {
    const idx = Number(span.dataset.i);
    const fixed = span.classList.contains('pinyin-fixed');
    const learned = span.classList.contains('pinyin-learned');
    const ch = Array.from(text)[idx];
    const cands = ch ? _candidates(ch) : [];
    // 경성은 사전에 단어가 없으면 후보에 없다(구어 경성) — 지금 읽기의 경성을 늘 고를 수 있게
    const neutral = String(span.dataset.s || '').replace(/[1-4]$/, '5');
    if (/5$/.test(neutral) && cands.indexOf(neutral) < 0) cands.push(neutral);
    _hint = _el('div', 'pinyin-guess-hint');
    const plain = span.classList.contains('pinyin-plain');
    _hint.appendChild(_el('div', '', L(fixed ? (span.classList.contains('pinyin-aifixed') ? 'aiFixed' : 'fixed') : learned ? 'learned' : plain ? 'plain' : 'guess')));
    if (cands.length > 1 || fixed) {
      if (cands.length > 1) _hint.appendChild(_el('div', '', L('pick')));
      const row = _el('div', 'pinyin-hint-btns');
      if (cands.length > 1) cands.forEach((syl) => {
        const b = _el('button', syl === span.dataset.s ? 'on' : '', P.formatSyl(syl, _style));
        b.type = 'button';
        b.addEventListener('click', (e) => { e.stopPropagation(); _setFix(text, idx, syl); });
        row.appendChild(b);
      });
      if (fixed) {
        const b = _el('button', '', L('revert'));
        b.type = 'button';
        b.addEventListener('click', (e) => { e.stopPropagation(); _setFix(text, idx, null); });
        row.appendChild(b);
      }
      _hint.appendChild(row);
    } else {
      _hintTimer = setTimeout(_closeHint, 3000);
    }
    host.appendChild(_hint);
  }

  // ── 문장 키 ──
  // 고친 읽기·예외 표의 문장 키는 괄호까지 든 원문(품사 도장만 뗀 것)이다. "괄호 안 숨김"을 켜면 카드 글자가 달라지므로
  // 리스트에서 원문을 찾아 그걸로 계산하고 괄호 안만 화면에서 뺀다 — 토글에 따라 고친 읽기가 사라져 보이지 않게.
  function _listRows() {
    const S = window.App.State;
    if (!S) return [];
    const rows = S.getCurrentMode && S.getCurrentMode() === 'dialog' ? (S.getDialogScript() || []).map((x) => x && x.text) : (S.getVocabulary() || []).map((x) => x && x.word);
    return rows.filter((x) => typeof x === 'string');
  }
  function _keyText(raw) {
    const T = window.App.Text;
    return String(T && T.stripPosStamp ? T.stripPosStamp(raw) : raw).trim();
  }
  // 지금 열린 리스트의 카드 글자(단어장은 원단어, 회화는 대사)를 문장 키로.
  function _listTexts() {
    return _listRows().map(_keyText).filter(Boolean);
  }

  let _keyCache = null; // { rows, n, map: 숨김 화면 글자 → 원문 키 }
  function _keyOf(shown) {
    const T = window.App.Text;
    if (!T || !T.getHideParen || !T.getHideParen() || !T.displayText) return shown;
    const S = window.App.State;
    const rows = S && (S.getCurrentMode && S.getCurrentMode() === 'dialog' ? S.getDialogScript() : S.getVocabulary());
    if (!_keyCache || _keyCache.rows !== rows || _keyCache.n !== (rows || []).length) {
      const map = new Map();
      _listRows().forEach((raw) => { const d = String(T.displayText(raw)).trim(); if (d && !map.has(d)) map.set(d, _keyText(raw)); });
      _keyCache = { rows, n: (rows || []).length, map };
    }
    return _keyCache.map.get(shown) || shown;
  }

  // 원문 키에서 괄호 안(괄호 포함) 글자 위치. App.Text.stripParenthetical과 같은 네 가지 괄호·중첩 규칙이다.
  const PAREN_RES = [/\([^()]*\)/g, /（[^（）]*）/g, /\[[^[\]]*\]/g, /［[^［］]*］/g];
  function _parenIdx(text) {
    let s = text;
    let prev;
    do {
      prev = s;
      PAREN_RES.forEach((re) => { s = s.replace(re, (m) => '\u0000'.repeat(m.length)); });
    } while (s !== prev);
    const out = new Set();
    let off = 0;
    Array.from(text).forEach((c, k) => { if (s.charAt(off) === '\u0000') out.add(k); off += c.length; });
    return out;
  }

  const REVIEW_STEP = 10;
  let _scanWatch = null;
  const BATCH_DEFAULT = 100;
  let _batch = BATCH_DEFAULT;
  let _scope = 'guess';
  let _scan = null;     // { items, done, id } — 메뉴를 열 때마다 새로 만든다
  let _scanSeq = 0;
  let _reviewBox = null;
  let _reviewShown = REVIEW_STEP;

  // 한 번에 10ms쯤만 쓰고 다음 조각으로 넘긴다 — 수천 문장이어도 입력이 막히지 않는다.
  function _startScan(onProgress) {
    const texts = _listTexts();
    const seen = new Set();
    const scan = { items: [], done: false, id: ++_scanSeq };
    _scan = scan;
    let k = 0;
    const step = () => {
      if (_scan !== scan) return;
      const t0 = Date.now();
      while (k < texts.length && Date.now() - t0 < 10) {
        const t = texts[k++];
        if (seen.has(t)) continue;
        seen.add(t);
        if (P.hasGuess(t, _which)) scan.items.push(t);
      }
      scan.done = k >= texts.length;
      onProgress(scan);
      if (!scan.done) setTimeout(step, 0);
    };
    step();
  }

  function _entryLabel(scan) {
    if (!scan.done) return L('reviewScan');
    return scan.items.length ? L('review').replace('{n}', String(scan.items.length)) : L('reviewNone');
  }

  // 되돌리기·학습 충돌·문장 교체로 목록 밖의 문장도 다시 확인 대상이 될 수 있다.
  function _reviewAfterFix() {
    if (!_scan) return;
    _startScan((scan) => {
      const entry = _menu && _menu.querySelector('.pinyin-menu-entry');
      if (entry) entry.textContent = _entryLabel(scan);
    });
    if (_reviewBox) { _renderReview(); _watchScan(); }
  }

  function _closeReview() {
    _closeHint();
    clearInterval(_scanWatch);
    if (_reviewBox) { _reviewBox.remove(); _reviewBox = null; }
    document.removeEventListener('keydown', _onReviewKey, true);
  }
  function _onReviewKey(e) { if (e.key === 'Escape') _closeReview(); }

  function _openReview() {
    _closeMenu();
    if (_reviewBox || !_scan) return;
    _reviewShown = REVIEW_STEP;
    _reviewBox = _el('div', 'pinyin-review');
    _reviewBox.setAttribute('role', 'dialog');
    _reviewBox.addEventListener('click', (e) => { if (e.target === _reviewBox) _closeReview(); });
    document.body.appendChild(_reviewBox);
    document.addEventListener('keydown', _onReviewKey, true);
    _renderReview();
    _watchScan();
  }

  // 아직 찾는 중이면 찾는 대로 목록이 늘어난다.
  // 개수 입력 중이거나 후보 버튼을 띄워 둔 동안은 다시 그리지 않는다 — 다시 그리면 고르던 버튼이 사라진다.
  // 찾기가 끝났어도 마지막 한 번은 그린 뒤에 멈춘다(그동안 미뤘으면 개수가 "찾는 중"에 멈춰 남는다).
  function _watchScan() {
    clearInterval(_scanWatch);
    _scanWatch = setInterval(() => {
      if (!_reviewBox || !_scan) { clearInterval(_scanWatch); return; }
      const typing = document.activeElement && document.activeElement.tagName === 'INPUT' && document.activeElement.type !== 'radio';
      if (typing || (_hint && _reviewBox.contains(_hint))) return;
      _renderReview();
      if (_scan.done) clearInterval(_scanWatch);
    }, 300);
  }

  function _toast(msg) {
    const UI = window.App.UI;
    if (UI && typeof UI.showToast === 'function') UI.showToast(msg);
  }

  // 나눠 내보내기 상태(리스트·범위마다): 이미 내보낸 문장·파일 번호·파일 이름. 불러오기 전에 여러 번 눌러도 같은 문장이 다시 나가지 않게
  // 문장으로 기억한다(목록은 불러올 때마다 줄어 위치로는 못 센다). 앱을 닫았다 열어도 이어지게 저장하고(리스트 전체를 며칠에 걸쳐 검수할 수 있게),
  // 문장은 원문 대신 짧은 지문으로 둔다(수천 문장 리스트도 저장 공간을 덜 쓰게). 문장을 고치면 지문이 달라져 새 문장으로 다시 나간다.
  const EXP_KEEP = 30; // 기억하는 리스트 수 — 넘으면 오래 안 쓴 것부터 지운다
  let _exp = null;
  function _readExported() {
    const v = Storage && StorageKeys.PLUGIN_PINYIN_EXPORTED ? Storage.getJSON(StorageKeys.PLUGIN_PINYIN_EXPORTED, {}) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }
  function _expState() {
    const S = window.App.State;
    const file = S && S.getCurrentFileName ? (S.getCurrentFileName() || '') : '';
    const key = file + '|' + (S && S.getCurrentMode ? S.getCurrentMode() : '') + '|' + _scope;
    if (!_exp || _exp.key !== key) {
      const saved = _readExported()[key] || {};
      _exp = { key, sent: new Set(Array.isArray(saved.h) ? saved.h : []), seq: saved.seq > 0 ? Math.floor(saved.seq) : 0,
        name: _safeName(saved.name) || _safeName(file.replace(/\.[^.]*$/, '')) || 'pinyin_check' };
    }
    return _exp;
  }
  function _saveExp() {
    if (!_exp || !Storage || !StorageKeys.PLUGIN_PINYIN_EXPORTED) return;
    const all = _readExported();
    all[_exp.key] = { h: Array.from(_exp.sent), seq: _exp.seq, name: _exp.name, at: Date.now() };
    const keys = Object.keys(all).sort((a, b) => (all[b].at || 0) - (all[a].at || 0));
    keys.slice(EXP_KEEP).forEach((k) => { delete all[k]; });
    Storage.setJSON(StorageKeys.PLUGIN_PINYIN_EXPORTED, all);
  }
  // 문장 지문: FNV-1a 32비트를 36진수로(7자 안팎). 같은 리스트 안에서 겹칠 일은 사실상 없고, 겹쳐도 그 문장 하나가 한 번 덜 나갈 뿐이다.
  function _textId(t) {
    let h = 0x811c9dc5;
    for (let k = 0; k < t.length; k++) { h ^= t.charCodeAt(k); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(36);
  }
  // 리스트 전체 범위의 문장(같은 문장은 한 번만, 리스트 순서대로)
  function _uniqueListTexts() {
    const seen = new Set();
    return _listTexts().filter((t) => (seen.has(t) ? false : (seen.add(t), true)));
  }
  function _exportPool() {
    if (_scope === 'flag') return _uniqueListTexts().filter(_isFlagged);
    return _scope === 'all' ? _uniqueListTexts() : (_scan ? _scan.items : []);
  }
  function _safeName(s) { return String(s || '').replace(/[\\/:*?"<>|]/g, '_').trim(); }

  // 화면과 같은 규칙으로 이은 병음 한 줄(닫는 부호 앞·여는 부호 뒤 공백 없음). 코어 convert()는 덩어리를 공백으로만 이어 "nǐhǎo ." 꼴이 되어
  // AI가 부호 앞 공백을 오류로 보고 엉뚱한 지적을 하지 않게 내보내기에는 이것을 쓴다.
  function _plainPinyin(text) {
    const pieces = P.convertMarked(text, 'mark', _unit);
    let out = '';
    pieces.forEach((segs, k) => {
      if (k && !segs[0].c && !(pieces[k - 1].slice(-1)[0] || {}).o && !/^[,.!?;:]/.test(segs[0].t)) out += ' ';
      segs.forEach((x) => { out += x.t; });
    });
    return out;
  }

  // 검수용으로 내보낸다: 맨 앞에 AI에게 줄 지시문, 이어서 문장·지금 병음·확인할 자리(글자 위치·지금 읽기·후보). 옮겨 적용한 자리도 같은 guess 항목이다.
  // 범위가 '확인할 문장만'이면 목록의 문장에서, '리스트 전체'면 리스트의 모든 문장에서 아직 안 내보낸 것을 설정한 개수만큼(마지막은 남은 만큼)
  // "이름_번호.json"으로 내보낸다. 불러오기는 파일 이름을 보지 않는다.
  // 리스트 전체 범위의 check: 밑줄 없이 확신한 읽기 중 단어 밖(규칙·기본 읽기)에서 정한 다음자 — 외부 시험에서 밑줄 없이 틀린 자리가 거의 다 여기였다.
  // 전체·🚩 범위에서는 목록 필터와 무관하게 추측과 옮겨 적용을 모두 guess에 넣는다.
  // AI가 하나씩 보되 틀린 것만 답하게 한다(맞다는 답까지 받으면 모든 자리가 '내가 고친 읽기'로 쌓인다). 바꾼 답은 불러오기의 확실한 읽기 확인 창을 거친다.
  // 띄어쓰기 분할로 두 글자 이상 단어(经历·参加) 안에 든 글자는 뺀다 — 읽기 단어 표는 기본 읽기와 다른 단어만 담아 src로는 못 가른다.
  // 的·了·一·不처럼 어디에나 나오는 글자, 里·大·把·要처럼 단독이면 읽기가 사실상 하나인 글자도 파일만 키워서 뺀다
  const CHECK_SKIP = '的了一不个么们着过地得和里大把没要';
  function _inWordPositions(text) {
    const chars = Array.from(text);
    const inWord = new Set();
    let pos = 0;
    (P.wordCut(text) || []).forEach((w) => {
      const wc = Array.from(w);
      while (pos < chars.length && chars.slice(pos, pos + wc.length).join('') !== w) pos++;
      if (pos >= chars.length) return;
      if (wc.length >= 2) for (let k = 0; k < wc.length; k++) inWord.add(pos + k);
      pos += wc.length;
    });
    return inWord;
  }
  function _checkSlots(text, guess) {
    const taken = new Set(guess.map((g) => g.i));
    const inWord = typeof P.wordCut === 'function' ? _inWordPositions(text) : new Set();
    return P.readings(text).filter((t) => t.han && t.p && !t.g && !t.l && !t.u && !taken.has(t.i) && !inWord.has(t.i) && (t.src === 'default' || /^rule:/.test(t.src || '')) && CHECK_SKIP.indexOf(t.t) < 0)
      .map((t) => ({ i: t.i, ch: t.t, now: t.p, candidates: _reviewCandidates(t.t) }))
      .filter((c) => c.candidates.length > 1);
  }

  function _exportGuess() {
    const UI = window.App.UI;
    if (!UI || typeof UI.downloadFile !== 'function' || (_scope === 'guess' && !_scan)) return;
    // 아직 찾는 중이면 빈 중간 결과가 '모두 내보냄'으로 처리되지 않게 한다.
    if (_scope === 'guess' && !_scan.done) { _toast(L('reviewScan')); return; }
    const ex = _expState();
    const flag = _scope === 'flag';
    // 🚩는 몇십 개 수준이라 개수·진행 상태로 나누지 않고 늘 표시한 것 전부를 보낸다(다시 표시한 문장이 "이미 내보냄"에 걸리지 않게)
    const left = flag ? _exportPool() : _exportPool().filter((t) => !ex.sent.has(_textId(t)));
    if (flag && !left.length) { _toast(L('flagNone')); return; }
    if (!left.length) {
      _toast(L('exportedAll').replace('{n}', String(ex.seq)));
      ex.sent = new Set();
      ex.seq = 0;
      _saveExp();
      if (_reviewBox) _renderReview();
      return;
    }
    const part = flag ? left : left.slice(0, _batch);
    const nums = _numOfText();
    const rows = part.map((text) => {
      const guess = P.guessSlots(text, _scope === 'guess' ? _which : 'both').map((g) => ({ i: g.i, ch: g.ch, now: g.now, candidates: _reviewCandidates(g.ch) }));
      const check = _scope === 'guess' ? [] : _checkSlots(text, guess);
      return { ...(nums.has(text) ? { n: nums.get(text) } : {}), text, pinyin: _plainPinyin(text), guess, ...(check.length ? { check } : {}) };
    });
    const file = ex.name + '_' + (ex.seq + 1) + '.json';
    try {
      UI.downloadFile(file, JSON.stringify({ instructions: flag ? L('flagGuide') + L('exportGuideAll') : L(_scope === 'all' ? 'exportGuideAll' : 'exportGuide'), sentences: rows }, null, 1), 'application/json;charset=utf-8');
    } catch (e) {
      window.App.Diag.swallow('pinyin_ui._exportGuess.download', e);
      _toast(L('exportFail'));
      return;
    }
    ex.seq++;
    part.forEach((t) => ex.sent.add(_textId(t)));
    _saveExp();
    _toast(L('exported').replace('{file}', file).replace('{n}', String(rows.length)).replace('{left}', String(left.length - rows.length)));
    if (_reviewBox) _renderReview();
  }

  // 저장된 내 수정 전체를 저장 형식 그대로 내려받는다 — 불러오기가 다시 읽는다(기기를 옮기거나 백업하려고).
  function _exportMyFixes() {
    const UI = window.App.UI;
    if (!UI || typeof UI.downloadFile !== 'function') return;
    const texts = Object.keys(_fixes).filter((t) => Object.keys(_fixes[t]).length);
    if (!texts.length) { _toast(L('fixesNone')); return; }
    const fixes = {};
    const aiFixes = {};
    texts.forEach((t) => { fixes[t] = _fixes[t]; if (_aiFixes[t]) aiFixes[t] = _aiFixes[t]; });
    UI.downloadFile('pinyin_my_fixes.json', JSON.stringify({ type: 'pinyin_my_fixes', fixes, aiFixes }, null, 1), 'application/json;charset=utf-8');
    _toast(L('fixesExported').replace('{n}', String(texts.length)));
  }

  // 단어장 리스트(회화 제외)의 문장 → 리스트 번호. 같은 문장이 둘이면 먼저 나온 번호만 둔다.
  // 번호는 AI가 건드리지 않는 자리표시라, 고친 문장을 받아도 어느 자리인지 찾는다.
  function _numOfText() {
    const S = window.App.State;
    const map = new Map();
    if (!S || (S.getCurrentMode && S.getCurrentMode() === 'dialog')) return map;
    (S.getVocabulary() || []).forEach((v) => {
      const t = v && typeof v.word === 'string' ? _keyText(v.word) : '';
      if (t && !map.has(t)) map.set(t, v.num);
    });
    return map;
  }

  // 고친 문장 후보 → { e, item } 목록: 지금 열린 단어장에서 원문이 같은 항목이 있을 때만(번호가 달라졌으면 문장이 하나뿐일 때만).
  // 회화 리스트는 번호가 문장 해시라 바꾸면 학습 기록이 끊겨 이번 범위에서 뺀다.
  function _editTargets(edits) {
    const S = window.App.State;
    if (!S || (S.getCurrentMode && S.getCurrentMode() === 'dialog')) return [];
    const vocab = S.getVocabulary() || [];
    const used = new Set();
    const out = [];
    edits.forEach((e) => {
      const same = vocab.filter((v) => v && typeof v.word === 'string' && !used.has(v) && _keyText(v.word) === e.text);
      const item = same.find((v) => e.n !== null && v.num === e.n) || (same.length === 1 ? same[0] : null);
      if (item) { used.add(item); out.push({ e, item }); }
    });
    return out;
  }

  // 체크해서 고르는 창(문장 교체·확실한 읽기 수정이 같이 쓴다). rows: [{ main, sub }] → 체크 여부 배열. 취소·바깥 누르기·Esc는 모두 해제(반영 안 함)다.
  function _askPick(title, hint, rows, okLabel, noLabel) {
    return new Promise((resolve) => {
      const overlay = _el('div', 'popup-overlay show');
      const panel = _el('div', 'popup');
      panel.appendChild(_el('div', 'popup-title', title));
      panel.appendChild(_el('div', 'setting-hint', hint));
      const list = _el('div');
      list.style.cssText = 'max-height:50vh;overflow:auto;margin:8px 0;text-align:left';
      const checks = rows.map(({ main, sub }) => {
        const row = _el('label');
        row.style.cssText = 'display:block;margin:6px 0;word-break:break-all';
        const cb = _el('input');
        cb.type = 'checkbox';
        cb.checked = true;
        row.appendChild(cb);
        row.appendChild(_el('span', '', ' ' + main));
        if (sub) { const w = _el('div', 'setting-hint', sub); w.style.marginLeft = '22px'; row.appendChild(w); }
        list.appendChild(row);
        return cb;
      });
      panel.appendChild(list);
      const btns = _el('div', 'ask-dialog-buttons');
      let done = false;
      const finish = (picked) => {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        overlay.remove();
        resolve(picked);
      };
      const none = () => rows.map(() => false);
      const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); finish(none()); } };
      const ok = _el('button', 'option-btn active', okLabel);
      ok.type = 'button';
      ok.addEventListener('click', () => finish(checks.map((cb) => cb.checked)));
      const no = _el('button', 'option-btn', noLabel);
      no.type = 'button';
      no.addEventListener('click', () => finish(none()));
      btns.appendChild(ok);
      btns.appendChild(no);
      panel.appendChild(btns);
      overlay.appendChild(panel);
      overlay.addEventListener('click', (ev) => { if (ev.target === overlay) finish(none()); });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(overlay);
    });
  }

  // 바꿀 문장을 고르는 창. 체크한 것만 돌려준다.
  async function _askEdits(targets) {
    const picked = await _askPick(L('editsTitle'), L('editsHint'), targets.map(({ e, item }) => ({ main: item.num + '. ' + e.text + ' → ' + e.newText, sub: e.why || '' })), L('editsApply'), L('editsSkip'));
    return targets.filter((_, i) => picked[i]);
  }

  // AI 답 중 "앱이 확실하다고 본 자리"를 바꾸는 수정: 밑줄(추측)도 옮겨 적용도 아닌데 지금 읽기와 다른 것. 내가 고친 자리를 덮는 것도 여기 든다(지난 AI 답이 넣은 자리는 묻지 않고 덮는다).
  // 대부분은 AI가 맞지만 AI도 자신 있게 틀리므로, 엔진과 AI가 엇갈린 자리만 사람이 한 번 보게 한다(같은 읽기·밑줄 자리는 그대로 반영).
  function _sureChanges(fixes) {
    const out = [];
    Object.keys(fixes).forEach((text) => {
      const at = {};
      P.readings(text).forEach((t) => { if (t.han) at[t.i] = t; });
      Object.keys(fixes[text]).forEach((i) => {
        const t = at[i];
        if (t && !t.g && !t.l && t.p && t.p !== fixes[text][i] && !_isAi(text, Number(i))) out.push({ text, i, ch: t.t, now: t.p, syl: fixes[text][i] });
      });
    });
    return out;
  }

  // 고른 문장을 이 리스트에서 바꾼다. 바꾸기 전 원문은 먼저 파일로 내려받고, 항목의 번호는 그대로라 학습 기록은 번호로 이어진다.
  // 품사 도장 같은 앞머리는 그대로 두고 글자만 바꾼다. 같은 이름으로 저장된 리스트가 있으면 그 스냅샷도 같이 고친다(안 그러면 다시 불러올 때 옛 문장이 돌아온다).
  function _replaceSentences(chosen) {
    const UI = window.App.UI;
    const D = window.App.Data;
    const T = window.App.Text;
    const file = window.App.State.getCurrentFileName() || '';
    const lines = chosen.map(({ e, item }) => item.num + '\t' + e.text + '\t' + e.newText);
    if (!UI || typeof UI.downloadFile !== 'function') throw new Error('sentence backup unavailable');
    UI.downloadFile(_expState().name + '_문장교체_원문.txt', L('editsBackupHead') + '\n' + lines.join('\n') + '\n', 'text/plain;charset=utf-8');
    chosen.forEach(({ e, item }) => {
      const rest = T && T.stripPosStamp ? T.stripPosStamp(item.word) : item.word;
      item.word = item.word.slice(0, item.word.length - rest.length) + e.newText;
      delete _flags[e.text];
    });
    _writeFlags();
    _keyCache = null;
    if (D) {
      D.saveLocal();
      if (file && D.getSavedLists().some((x) => x.fileName === file)) D.saveList(file);
    }
  }

  // 바꾼 옛 문장의 내 수정을 정리한다. 수정은 문장 글자 단위로 전역 저장돼 어느 리스트에도 없는 문장의 수정이 남으면
  // _learn이 계속 다른 문장으로 번지게 한다. 같은 문장이 열린 리스트·회화·저장된 리스트 어디에든 있으면 쓰이는 중이라 남긴다.
  // 저장된 리스트를 하나라도 못 읽으면 판단할 수 없어 아무것도 지우지 않는다. 지운 수정은 '불러오기'로 되살릴 수 있게 내 수정 저장 형식으로 내려받는다.
  async function _dropOrphanFixes(oldTexts) {
    const UI = window.App.UI;
    const D = window.App.Data;
    const S = window.App.State;
    if (!D || !S || typeof D.getSavedListItemsAsync !== 'function') return 0;
    const gone = new Set(oldTexts.filter((t) => Object.prototype.hasOwnProperty.call(_fixes, t) && Object.keys(_fixes[t]).length));
    if (!gone.size) return 0;
    const seen = (raw) => { const t = typeof raw === 'string' ? _keyText(raw) : ''; if (t) gone.delete(t); };
    (S.getVocabulary() || []).forEach((v) => seen(v && v.word));
    (S.getDialogScript() || []).forEach((v) => seen(v && v.text));
    const names = D.getSavedLists().map((x) => x.fileName);
    for (let k = 0; k < names.length && gone.size; k++) {
      const r = await D.getSavedListItemsAsync(names[k]);
      if (!r) return 0;
      r.items.forEach((v) => seen(r.type === 'dialog' ? v && v.text : v && v.word));
    }
    if (!gone.size) return 0;
    const fixes = {};
    const aiFixes = {};
    gone.forEach((t) => { fixes[t] = _fixes[t]; if (_aiFixes[t]) aiFixes[t] = _aiFixes[t]; });
    if (!UI || typeof UI.downloadFile !== 'function') return 0;
    UI.downloadFile(_expState().name + '_문장교체_수정백업.json', JSON.stringify({ type: 'pinyin_my_fixes', fixes, aiFixes }, null, 1), 'application/json;charset=utf-8');
    gone.forEach((t) => { delete _fixes[t]; });
    _writeFixes();
    return gone.size;
  }

  // AI 답의 "_notes"(문장 자체가 이상하다는 메모) 중 바로 바꿀 수 없는 것(회화 리스트·열린 리스트에 없는 문장·고친 문장이 없는 것)은 파일로만 내려받는다 — 사용자가 보고 직접 고친다.
  function _saveNotes(data, skipTexts) {
    const UI = window.App.UI;
    const notes = (data && !Array.isArray(data) && Array.isArray(data._notes) ? data._notes.filter((n) => n && typeof n.text === 'string') : []).filter((n) => !(skipTexts && skipTexts.has(n.text.trim())));
    if (!notes.length || !UI || typeof UI.downloadFile !== 'function') return;
    const lines = notes.map((n) => n.text + '\t' + String(n.why || '') + '\t' + String(n.suggest || ''));
    UI.downloadFile(_expState().name + '_문장의심.txt', '문장\t이유\t제안\n' + lines.join('\n') + '\n', 'text/plain;charset=utf-8');
    _toast(L('notesSaved').replace('{n}', String(notes.length)));
  }

  // ai: AI 검수 답에서 온 수정이면 그 자리에 AI 표시를 단다. "내 수정 저장" 파일은 그 파일에 적힌 AI 표시(aiFixes)를 그대로 되살린다
  function _mergeFixes(fixes, ai) {
    Object.keys(fixes).forEach((text) => {
      const own = Object.prototype.hasOwnProperty.call(_fixes, text) ? _fixes[text] : {};
      Object.keys(fixes[text]).forEach((i) => {
        // 같은 읽기를 AI가 확인해도 기존 수동 수정의 승인 보호를 없애지 않는다.
        const incomingAi = typeof ai === 'function' ? ai(text, i) : !!ai;
        if (incomingAi && own[i] === fixes[text][i] && !_isAi(text, Number(i))) return;
        own[i] = fixes[text][i];
        _markAi(text, i, incomingAi);
      });
      _fixes[text] = own;
    });
  }

  // 원문 답과 교체 문장 답 모두 같은 승인 정책을 적용한다.
  async function _approveFixes(fixes) {
    const sure = _sureChanges(fixes);
    let declined = 0;
    if (sure.length) {
      const nums = _numOfText();
      const picked = await _askPick(L('sureTitle'), L('sureHint'), sure.map((c) => ({
        main: (nums.has(c.text) ? nums.get(c.text) + '. ' : '') + c.text,
        sub: c.ch + '  ' + P.toMark(c.now) + ' → ' + P.toMark(c.syl)
      })), L('sureApply'), L('sureSkip'));
      sure.forEach((c, k) => {
        if (picked[k]) return;
        delete fixes[c.text][c.i];
        if (!Object.keys(fixes[c.text]).length) delete fixes[c.text];
        declined++;
      });
    }
    return declined;
  }

  // JSON으로 읽혀도 숫자·문자열 또는 깨진 백업 봉투는 수정 파일이 아니다.
  function _validImport(data) {
    return !!data && typeof data === 'object' && (data.type !== 'pinyin_my_fixes' ||
      (!!data.fixes && typeof data.fixes === 'object' && !Array.isArray(data.fixes)));
  }

  // 읽은 답을 반영한다: 병음 수정은 바로, 고친 문장(_notes의 suggest)은 사용자가 체크한 것만 바꾼 뒤 그 문장 기준 병음 수정을 받는다.
  // 문장을 먼저 바꿔야 고친 문장이 "목록에 있는 문장"이 되어 병음 수정이 skip되지 않는다.
  async function _applyImport(data) {
    if (!_validImport(data)) throw new Error('invalid pinyin import');
    if (Storage && Storage.isReadOnly && Storage.isReadOnly()) throw new Error('storage is read-only');
    const known = new Set(_listTexts());
    const flaggedBefore = new Set(Object.keys(_flags));
    const r = P.parseFixes(data, { known: (t) => known.has(t) });
    let declined = await _approveFixes(r.fixes);
    const mine = data && !Array.isArray(data) && data.type === 'pinyin_my_fixes';
    const saved = mine && data.aiFixes && typeof data.aiFixes === 'object' ? data.aiFixes : null;
    _mergeFixes(r.fixes, mine ? (t, i) => !!(saved && saved[t] && saved[t][i]) : true);
    // 뒤에 문장 교체·백업 창이 실패해도 이미 승인한 읽기는 보존한다.
    _writeFixes();
    let ok = r.ok - declined, skipped = r.skipped, unknown = r.unknown, replaced = 0, dropped = 0;
    const handled = new Set();
    const targets = _editTargets(P.parseEdits(data));
    if (targets.length) {
      const chosen = await _askEdits(targets);
      if (chosen.length) {
        _replaceSentences(chosen);
        replaced = chosen.length;
        chosen.forEach(({ e }) => handled.add(e.text));
        dropped = await _dropOrphanFixes(chosen.map(({ e }) => e.text));
        const known2 = new Set(_listTexts());
        const r2 = P.parseFixes({ sentences: chosen.filter(({ e }) => e.fixes).map(({ e }) => ({ text: e.newText, fixes: e.fixes })) }, { known: (t) => known2.has(t) });
        const denied2 = await _approveFixes(r2.fixes);
        declined += denied2;
        _mergeFixes(r2.fixes, true);
        ok += r2.ok - denied2; skipped += r2.skipped; unknown += r2.unknown;
      }
    }
    const msg = L('imported').replace('{ok}', String(ok)).replace('{skip}', String(skipped)) + (unknown ? ' · ' + L('unknown').replace('{n}', String(unknown)) : '')
      + (replaced ? ' · ' + L('editsDone').replace('{n}', String(replaced)) : '')
      + (dropped ? ' · ' + L('editsFixesDropped').replace('{n}', String(dropped)) : '')
      + (declined ? ' · ' + L('sureSkipped').replace('{n}', String(declined)) : '');
    // 고쳐진 문장만 🚩를 푼다. 바꾸자는 제안을 안 받은 문장과 답에 없는 문장은 아직 이상한 채라 남긴다. "내 수정 저장" 파일은 검수가 아니라 그대로 둔다
    const odd = new Set((data && Array.isArray(data._notes) ? data._notes : []).map((n) => n && typeof n.text === 'string' ? n.text.trim() : ''));
    const cleared = mine ? [] : Object.keys(r.fixes).filter((t) => _isFlagged(t) && !odd.has(t));
    cleared.forEach((t) => { delete _flags[t]; });
    if (cleared.length) _writeFlags();
    _writeFixes();
    refresh();
    _reviewAfterFix();
    const unflagged = [...flaggedBefore].filter((t) => !_isFlagged(t)).length;
    _toast(unflagged ? msg + ' · ' + L('flagCleared').replace('{n}', String(unflagged)) : msg);
    _saveNotes(data, handled);
  }

  // 수정 JSON 불러오기: "내 수정 저장" 파일은 모든 문장을 받고, 표시 없는 옛 파일·AI 답은 열린 리스트 문장만 받는다.
  // 기존 고친 읽기에 합치고(같은 자리는 덮어씀) 목록을 다시 거른다.
  function _importFixes() {
    const input = _el('input');
    input.type = 'file';
    input.accept = '.json,application/json,.txt';
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const rd = new FileReader();
      // 읽기 실패(JSON을 못 뽑음)와 반영 중 버그를 나눠 기록·안내한다 — "읽을 수 없는 파일"로 뭉뚱그리면 버그가 파일 탓으로 보인다.
      // _applyImport는 async라 안에서 던진 오류는 거부된 Promise로만 나온다 — try/catch가 아니라 .catch로 받는다
      rd.onload = () => {
        let data;
        try {
          data = P.parseFixesText(rd.result);
          if (!_validImport(data)) throw new Error('invalid pinyin import');
        } catch (e) {
          window.App.Diag.swallow('pinyin_ui._importFixes.parse', e);
          _toast(L('importFail'));
          return;
        }
        _applyImport(data).catch((e) => {
          window.App.Diag.swallow('pinyin_ui._importFixes.apply', e);
          // 저장 중 일부 반영됐을 수 있으므로 캐시의 읽기·표시와 목록을 다시 맞춘다.
          if (Storage) { _fixes = _readFixes(); _aiFixes = _readAiFixes(); _flags = _readFlags(); P.setFixes(_fixes); }
          refresh();
          _reviewAfterFix();
          _toast(L('importApplyFail'));
        });
      };
      rd.onerror = () => {
        window.App.Diag.swallow('pinyin_ui._importFixes.read', rd.error);
        _toast(L('importFail'));
      };
      rd.readAsText(file);
    });
    input.click();
  }

  // 목록에 넣을 자리를 바꾸면 선택을 저장하고 문장을 다시 찾는다.
  function _pickWhich(w) {
    _which = w;
    if (Storage && StorageKeys.PLUGIN_PINYIN_REVIEW) Storage.set(StorageKeys.PLUGIN_PINYIN_REVIEW, w);
    _reviewShown = REVIEW_STEP;
    _startScan(() => {});
    if (_reviewBox) _renderReview();
    _watchScan();
  }

  // 내보낼 범위를 바꾸면 저장하고 다시 그린다(진행 상태는 범위마다 따로라 그 범위의 이어 내보내기가 나온다).
  function _pickScope(v) {
    _scope = v;
    if (Storage && StorageKeys.PLUGIN_PINYIN_SCOPE) Storage.set(StorageKeys.PLUGIN_PINYIN_SCOPE, v);
    if (_reviewBox) _renderReview();
  }

  function _renderReview() {
    const box = _el('div', 'pinyin-review-box');
    const head = _el('div', 'pinyin-review-head');
    head.appendChild(_el('span', '', _entryLabel(_scan)));
    const x = _el('button', '', L('close'));
    x.type = 'button';
    x.addEventListener('click', _closeReview);
    const tools = _el('span');
    [['export', _exportGuess], ['import', _importFixes], ['exportFixes', _exportMyFixes]].forEach(([key, fn]) => {
      const b = _el('button', '', L(key));
      b.type = 'button';
      b.style.marginRight = '6px';
      b.addEventListener('click', fn);
      tools.appendChild(b);
    });
    tools.appendChild(x);
    head.appendChild(tools);
    box.appendChild(head);
    const which = _el('div', 'pinyin-review-which');
    which.appendChild(_el('span', '', L('which') + ' '));
    WHICH.forEach((w) => {
      const label = _el('label');
      const radio = _el('input');
      radio.type = 'radio';
      radio.name = 'pinyinWhich';
      radio.checked = _which === w;
      radio.addEventListener('change', () => { _pickWhich(w); });
      label.appendChild(radio);
      label.appendChild(_el('span', '', ' ' + L('which' + w.charAt(0).toUpperCase() + w.slice(1))));
      which.appendChild(label);
    });
    box.appendChild(which);
    const bar = _el('div', 'pinyin-review-batch');
    const num = _el('input');
    num.type = 'number';
    num.min = '1';
    num.max = '5000';
    num.value = String(_batch);
    num.setAttribute('aria-label', L('batch'));
    num.addEventListener('change', () => {
      const n = Math.floor(Number(num.value));
      _batch = n >= 1 && n <= 5000 ? n : BATCH_DEFAULT;
      num.value = String(_batch);
      if (Storage && StorageKeys.PLUGIN_PINYIN_BATCH) Storage.set(StorageKeys.PLUGIN_PINYIN_BATCH, String(_batch));
    });
    bar.appendChild(_el('span', '', L('batch')));
    bar.appendChild(num);
    bar.appendChild(_el('span', '', L('batchUnit')));
    const scope = _el('div', 'pinyin-review-which');
    scope.appendChild(_el('span', '', L('scope') + ' '));
    SCOPES.forEach((v) => {
      const label = _el('label');
      const radio = _el('input');
      radio.type = 'radio';
      radio.name = 'pinyinScope';
      radio.checked = _scope === v;
      radio.addEventListener('change', () => { _pickScope(v); });
      label.appendChild(radio);
      label.appendChild(_el('span', '', ' ' + L('scope' + v.charAt(0).toUpperCase() + v.slice(1))));
      scope.appendChild(label);
    });
    const ex = _expState();
    const pool = _exportPool();
    const sentN = pool.filter((t) => ex.sent.has(_textId(t))).length;
    scope.appendChild(_el('span', '', _scope === 'flag' ? L('flagCount').replace('{n}', String(pool.length)) : L('progress').replace('{sent}', String(sentN)).replace('{total}', String(pool.length))));
    const nameBar = _el('div', 'pinyin-review-batch');
    const name = _el('input');
    name.type = 'text';
    name.className = 'pinyin-review-name';
    name.value = _expState().name;
    name.setAttribute('aria-label', L('fileName'));
    name.addEventListener('change', () => {
      const v = _safeName(name.value);
      if (v) { _expState().name = v; _saveExp(); }
      name.value = _expState().name;
    });
    nameBar.appendChild(_el('span', '', L('fileName')));
    nameBar.appendChild(name);
    nameBar.appendChild(_el('span', '', '_1, _2…'));
    box.appendChild(scope);
    if (_scope !== 'flag') box.appendChild(bar);
    box.appendChild(nameBar);
    const items = _scope === 'flag' ? pool : _scan.items;
    items.slice(0, _reviewShown).forEach((text) => {
      const row = _el('div', 'pinyin-review-row');
      row.appendChild(_el('div', 'pinyin-review-text', text));
      const py = _el('div', 'pinyin-review-py');
      py.lang = 'zh-Latn-pinyin';
      _fillPinyin(py, P.convertMarked(text, _style, _unit), text);
      py.addEventListener('click', (e) => _onSpanClick(e, py, text));
      row.appendChild(py);
      if (_scope === 'flag') row.appendChild(_flagButton(text));
      box.appendChild(row);
    });
    if (items.length > _reviewShown) {
      const more = _el('button', 'pinyin-review-more', L('reviewMore').replace('{n}', String(items.length - _reviewShown)));
      more.type = 'button';
      more.addEventListener('click', () => { _reviewShown += REVIEW_STEP; _renderReview(); });
      box.appendChild(more);
    }
    const old = _reviewBox.firstChild;
    const top = old ? old.scrollTop : 0;
    _hint = null;
    _reviewBox.textContent = '';
    _reviewBox.appendChild(box);
    box.scrollTop = top;
  }

  function _syncBtn() {
    if (!_btn) return;
    const t = L(_show ? 'on' : 'off');
    _btn.classList.toggle('on', _show);
    _btn.setAttribute('aria-pressed', _show ? 'true' : 'false');
    _btn.title = t + L('hint');
    _btn.setAttribute('aria-label', t);
  }

  function _closeMenu() {
    if (!_menu) return;
    _menu.remove();
    _menu = null;
    document.removeEventListener('pointerdown', _onOutside, true);
    document.removeEventListener('keydown', _onKey, true);
  }
  function _onOutside(e) { if (_menu && !_menu.contains(e.target) && e.target !== _btn) _closeMenu(); }
  function _onKey(e) { if (e.key === 'Escape') _closeMenu(); }

  function _openMenu() {
    if (_menu || !_btn) return;
    _menu = _el('div', 'pinyin-menu');
    _menu.id = 'pinyinMenu';
    _menu.setAttribute('role', 'dialog');
    const addGroup = (name, values, current, onPick) => {
      values.forEach((value) => {
        const label = _el('label');
        const input = _el('input');
        input.type = 'radio';
        input.name = name;
        input.checked = current() === value;
        input.addEventListener('change', () => { onPick(value); refresh(); });
        label.appendChild(input);
        label.appendChild(_el('span', '', L(value)));
        _menu.appendChild(label);
      });
    };
    addGroup('pinyinStyle', STYLES, () => _style, (v) => { _style = v; _writeStyle(); });
    _menu.appendChild(_el('div', 'pinyin-menu-sep'));
    addGroup('pinyinUnit', UNITS, () => _unit, (v) => { _unit = v; _writeUnit(); });
    _menu.appendChild(_el('div', 'pinyin-menu-sep'));
    const rubyLabel = _el('label');
    const rubyBox = _el('input');
    rubyBox.type = 'checkbox';
    rubyBox.checked = _ruby;
    rubyBox.addEventListener('change', () => { _ruby = rubyBox.checked; _writeRuby(); refresh(); });
    rubyLabel.appendChild(rubyBox);
    rubyLabel.appendChild(_el('span', '', L('ruby')));
    _menu.appendChild(rubyLabel);
    if (_show && _isChinese()) {
      _menu.appendChild(_el('div', 'pinyin-menu-sep'));
      const entry = _el('button', 'pinyin-menu-entry', L('reviewScan'));
      entry.type = 'button';
      entry.addEventListener('click', _openReview);
      _menu.appendChild(entry);
      // 짧은 리스트는 첫 조각에서 찾기가 끝나 메뉴를 화면에 붙이기 전에 알림이 온다 — isConnected로 거르면 "찾는 중"에 멈춰서 메뉴 안에 있는지로 본다
      _startScan((scan) => { if (_menu && _menu.contains(entry)) entry.textContent = _entryLabel(scan); });
    }
    document.body.appendChild(_menu);
    const r = _btn.getBoundingClientRect();
    _menu.style.top = Math.round(r.bottom + 6) + 'px';
    _menu.style.left = Math.round(Math.max(8, Math.min(r.left, window.innerWidth - _menu.offsetWidth - 8))) + 'px';
    document.addEventListener('pointerdown', _onOutside, true);
    document.addEventListener('keydown', _onKey, true);
  }

  // 폰은 터치 유지, PC는 우클릭(contextmenu). 안드로이드는 길게 누르면 contextmenu도 오지만 _openMenu가 한 번만 연다.
  // 손을 뗄 때 오는 click은 켜기/끄기로 먹지 않게 한 번 버린다.
  const LONG_PRESS_MS = 550;
  function _bindButton(btn) {
    let timer = null;
    let swallowClick = false;
    const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      cancel();
      swallowClick = false;   // 길게 누른 뒤 손가락이 버튼 밖에서 떨어져 남은 플래그가 다음 탭을 삼키지 않게
      timer = setTimeout(() => { timer = null; swallowClick = true; _openMenu(); }, LONG_PRESS_MS);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, cancel));
    btn.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); _openMenu(); });
    btn.addEventListener('click', () => {
      if (swallowClick) { swallowClick = false; return; }
      _closeMenu();
      _show = !_show;
      _writeShow(_show);
      _syncBtn();
      refresh();
    });
  }

  function _el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function _addCredit() {
    const box = document.querySelector('.credit-box');
    if (!box) return;
    const attr = P.attribution();
    const line = _el('div');
    [['lang-kr', LABELS.ko.credit], ['lang-en', LABELS.en.credit]].forEach(([cls, label]) => {
      const span = _el('span', cls, label);
      const a = _el('a', 'credit-link', attr.text);
      a.href = attr.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      span.appendChild(a);
      line.appendChild(span);
    });
    box.appendChild(line);
  }

  function init() {
    const card = document.getElementById('cardWord');
    if (!card || !card.parentNode) return;

    const style = document.createElement('style');
    style.id = 'pinyinPluginStyle';
    style.textContent = CSS;
    document.head.appendChild(style);

    _line = _el('div', 'pinyin-line');
    _line.id = 'pinyinLine';
    _line.lang = 'zh-Latn-pinyin';
    card.parentNode.insertBefore(_line, card.nextSibling);

    const pos = document.getElementById('posTagBtn');
    if (pos && pos.parentNode) {
      _btn = _el('button', 'icon-btn pinyin-toggle-btn', 'pīn');
      _btn.type = 'button';
      _btn.id = 'pinyinToggleBtn';
      _bindButton(_btn);
      pos.parentNode.insertBefore(_btn, pos.nextSibling);
      _syncBtn();
    }

    _addCredit();

    if (typeof MutationObserver === 'function') {
      _cardObserver = new MutationObserver(refresh);
      _cardObserver.observe(card, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style'] });
      const extra = document.getElementById('cardExtra');
      if (extra) _cardObserver.observe(extra, { childList: true, subtree: true });
      new MutationObserver(_syncBtn).observe(document.body, { attributes: true, attributeFilter: ['data-ui-lang'] });
    }
    // 터치에는 title 툴팁이 없어서 밑줄을 누르면 안내를 보인다(다시 누르면 닫힘). 후보 버튼이 있으면 고를 시간이 필요해 자동으로 닫지 않는다.
    _line.addEventListener('click', (e) => _onSpanClick(e, _line, _text));
    // 카드의 누르기·사전 말풍선보다 먼저 받아야 해서 capture로 건다.
    card.addEventListener('click', (e) => {
      if (!e.target.closest('.pinyin-rubied rt span')) return;
      e.stopPropagation();
      _onSpanClick(e, _line, _text);
    }, true);
    const lang = document.getElementById('studyLangSelect');
    if (lang) lang.addEventListener('change', refresh);
    refresh();
    // 저장소는 IndexedDB라 처음 읽기가 비동기다 — 다 읽힌 뒤에 저장값을 반영한다.
    Promise.resolve(Storage && Storage.ready).then(() => { _show = _readShow(); _style = _readStyle(); _unit = _readUnit(); _ruby = _readRuby(); _batch = _readBatch(); _fixes = _readFixes(); _aiFixes = _readAiFixes(); _flags = _readFlags(); _which = _readWhich(); _scope = _readScope(); P.setFixes(_fixes); _syncBtn(); refresh(); });
  }

  P.refreshLine = refresh;
  // Q 키(js/ui_keyboard.js). 병음 줄이 화면에 없으면 false로 양보한다
  P.toggleFlag = () => {
    if (!_line || _line.style.display === 'none' || !_text) return false;
    _toggleFlag(_text);
    return true;
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
