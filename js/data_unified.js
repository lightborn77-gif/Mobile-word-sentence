/* =========================================================
 * App.Data - 통합 데이터 관리 모듈
 *
 * - Validator/Parser: 로직은 core/js/data_validator_common.js·data_parser_common.js에 있고 여기서 App.Data로 함께 내보낸다.
 *   저장된 리스트 관리(DataStorage)는 js/data_storage.js, 전체 백업/복원은 js/backup_restore.js.
 * - 내보내기(buildListExport/exportListAsText/exportListsAsZip), Loader(파일 로드 메인 로직).
 * - 하단: 파일 입력(change)·자동 저장 체크·visibilitychange/pagehide 리스너와, core(srs_common)가 부르는
 *   App.Settings.getSettingsHash. 저장은 App.Data.saveLocal, 캐시 비우기는 App.State.clearCache.
 *
 * 비라틴 학습언어 파싱: Parser.parseVocabulary()는 App.I18N.currentStudyLang에 대응하는 문자셋
 * (core/js/study_lang_detect_common.js의 App.StudyLang.scriptTest)으로 "이 줄이 학습 언어(word)인지"를
 * 판별한다. 학습 언어와 뜻 언어가 같은 문자셋이라 구분이 안 되는 조합은 "번호당 첫 줄=word, 나머지=meaning"
 * 순서 폴백으로 처리한다.
 * ========================================================= */

(() => {
  'use strict';

  const W = window;
  const App = W.App = W.App || {};

  // 학습 언어 문자셋 판별/자동 감지 판단은 core/js/study_lang_detect_common.js(App.StudyLang)가 맡는다.
  // 현재 학습 언어 조회와 실제 전환(changeStudyLanguage)은 아래 autoSwitchStudyLang(js/data_storage.js)이 한다.
  const _detectStudyLangFromWords = App.StudyLang.detectFromWords;

  // 학습 언어 자동 전환은 저장된 리스트 불러오기와 같이 쓰므로 js/data_storage.js에 있다.
  const _autoSwitchStudyLang = App.DataStorage.autoSwitchStudyLang;

  // ============================================
  // 🔧 보조 함수 + Validator/Parser 연결
  // ============================================
  // 재생/퀴즈 정지는 js/data_storage.js와 같은 함수를 쓴다(App.Engine.stopApp은 로더가 실행될 때는 항상 있다).
  function _releaseOpenList() { App.DataStorage.releaseOpenList(); }

  let _dropNote = '';   // 방금 불러온 단어장에서 뺀 줄 안내. 뒤이은 토스트가 덮으므로 파일 입력 쪽이 다시 붙인다

  // 로드 성공 같은 단순 안내는 화면을 막는 알림창 대신 토스트로 띄운다
  // (showToast가 없으면 알림창으로 폴백).
  function _toast(msg, ms) {
    if (W.App && W.App.UI && W.App.UI.showToast) W.App.UI.showToast(msg, ms);
    else if (W.App && W.App.UI && W.App.UI.notify) W.App.UI.notify(msg);
  }

  // 검증/정규화는 core/js/data_validator_common.js(App.DataValidator)가 맡는다.
  const Validator = App.DataValidator;

  // 파일 형식 감지/파싱/번호 형식 만들기는 core/js/data_parser_common.js(App.DataParser)가 맡는다.
  const Parser = App.DataParser;
  const _extractVocabWordCandidates = Parser.extractVocabWordCandidates;
  const _extractDialogWordCandidates = Parser.extractDialogWordCandidates;
  const formatNumberedVocab = Parser.formatNumberedVocab;

  // 저장/저장된 리스트 관리(DataStorage)는 js/data_storage.js가 맡는다(이 파일보다 먼저 로드된다).
  const DataStorage = App.DataStorage;

  // ============================================
  // 📂 Loader (파일 로드 메인 로직)
  // ============================================
  const Loader = {
    /**
     * 단어장 로드
     * @param {string} content - 파일 내용
     * @param {string} fileName - 파일명
     */
    loadVocabulary(content, fileName, opts) {
      const cleanFileName = fileName.replace('.txt', '');

      // 🌐 학습 언어 자동 감지/전환 — 반드시 parseVocabulary()보다 먼저 실행한다.
      // (이유는 _extractVocabWordCandidates 주석 참고: 파싱이 현재 학습 언어의
      // 문자셋을 기준으로 word/meaning을 나누기 때문)
      const detectedLang = _detectStudyLangFromWords(_extractVocabWordCandidates(content, opts));
      _autoSwitchStudyLang(detectedLang);

      // 파싱
      let vocabulary = Parser.parseVocabulary(content, opts);
      const missingMeaningNums = Parser.parseVocabulary.lastMissingMeaning || [];

      // 검증
      const validation = Validator.validateVocabulary(vocabulary);
      vocabulary = validation.items;

      if (!validation.ok) {
        // loadDialog()와 동일하게 여기서 중단해야 한다 — return 없이 아래로
        // 흘러가면 vocabulary가 빈 배열인 채로 setVocabulary()가 실행되어
        // 기존에 로드돼 있던 단어장을 지워버리고, 곧이어 "✅ 단어장 로드: 0개"
        // 라는 모순된 성공 알림까지 뜬다.
        App.UI.notify(App.I18N.t('invalidWordFile', '단어 파일 형식이 올바르지 않습니다'));
        return;
      } else if (missingMeaningNums.length > 0) {
        // 뜻 줄이 빠진 항목도 목록엔 포함되지만(단어만, 뜻은 빈 채로), 실수로
        // 뜻을 안 적었을 수 있으니 번호를 짚어 알려준다.
        App.UI.notify(App.I18N.t('missingMeaningWarning',
          '⚠️ 다음 번호는 뜻(의미) 줄이 없어 빈 뜻으로 로드되었습니다: {nums}',
          { nums: missingMeaningNums.join(', ') }));
      }

      // 번호 형식으로 읽으면서 번호 없는 줄이 여럿 버려졌으면 조용히 넘기지 않는다 — 번호 없는 파일을 번호 파일로
      // 잘못 본 것일 수 있다.
      const skippedLines = Parser.parseVocabulary.lastSkippedLines || 0;
      if (skippedLines >= 3) {
        App.UI.notify(App.I18N.t('skippedLinesWarning',
          '⚠️ 번호가 없는 {n}줄은 읽지 못했어요. 번호 없는 파일이라면 번호를 붙이거나 줄 구성을 확인해 주세요.',
          { n: skippedLines }));
      }

      const dupNums = Parser.parseVocabulary.lastDuplicateNums || [];
      if (dupNums.length > 0) {
        App.UI.notify(App.I18N.t('duplicateNumWarning',
          '⚠️ 같은 번호가 떨어진 곳에 또 나와 하나로 합쳐졌어요: {nums}',
          { nums: dupNums.slice(0, 10).join(', ') + (dupNums.length > 10 ? ' …' : '') }));
      }

      // 재생 중에 새 파일을 불러오면 재생이 안 멈추고, 옛 파일의 재생 풀(currentPool)을
      // 계속 읽는다 — 화면/데이터는 새 파일인데 소리는 옛 파일이 나고, 여러 파일을
      // 연달아 불러올 땐 읽기 시작/취소가 뒤엉켜 "씹히고 끊기는" 소리가 난다.
      // 풀이 통째로 바뀌므로 로드가 확정된 이 시점에 먼저 정지시킨다. 옛 리스트의 퀴즈·지난 결과도 함께 치운다
      // (남으면 "틀린 것만 다시 풀기"가 새 리스트의 같은 번호 단어로 시작한다).
      _releaseOpenList();

      // 검증을 통과한 뒤에만 현재 파일명을 갱신한다(형식이 잘못된 파일이면 위에서
      // 이미 return했으므로, 여기 도달했다는 건 로드가 실제로 진행된다는 뜻).
      App.State.setCurrentFileName(cleanFileName);

      // 저장된 진행 상태 로드
      DataStorage.loadProgress(cleanFileName, vocabulary);

      // 상태 업데이트
      App.State.setVocabulary(vocabulary);
      App.State.setCurrentIndex(0);
      if (typeof window.App.Engine.resetStudyShuffleAnchor === 'function') window.App.Engine.resetStudyShuffleAnchor();
      // 🔀 새 파일을 불러오면 랜덤재생은 항상 꺼진 상태로 시작한다.
      App.Settings.set('studyShuffle', false);
      if (typeof window.App.UI.uiUpdateStudyShuffleChip === 'function') window.App.UI.uiUpdateStudyShuffleChip(false);

      // 회화 데이터 초기화
      App.State.setDialogScript([]);
      App.State.setDialogFileName('');

      // 캐시 초기화
      App.State.clearCache();
      App.DataStorage.leaveDialogTab();

      // UI 업데이트
      // 끝번호는 vocabulary.length(개수)가 아니라 실제 로드된 num의 최솟값/
      // 최댓값을 써야 한다 — 시작번호가 1이 아니면(예: 501~550) 개수(50)를
      // 끝번호로 넣었을 때 범위가 어긋나 필터에 하나도 안 걸린다.
      const startIdxInput = document.getElementById('startIdx');
      const endIdxInput = document.getElementById('endIdx');
      const { min: minLoadedNum, max: maxLoadedNum } = App.Env.loadedNumRange(vocabulary);
      if (startIdxInput) {
        startIdxInput.value = minLoadedNum;
      }
      if (endIdxInput) {
        endIdxInput.value = maxLoadedNum;
      }
      // ⚠️ 이 경로는 범위 팝업의 "적용" 버튼을 거치지 않으므로 상태(App.State의
      // startIdx/endIdx)도 직접 갱신한다 — 안 하면 state를 우선 읽는 core/js/srs_common.js
      // 등이 파일 로드 직후에도 옛(적용 안 된) 범위를 계속 쓴다.
      App.Settings.set('startIdx', minLoadedNum);
      App.Settings.set('endIdx', maxLoadedNum);
      if (typeof window.App.UI.uiUpdateRangeLabels === 'function') window.App.UI.uiUpdateRangeLabels(minLoadedNum, maxLoadedNum);

      if (W.App.UI.setRangeAll) W.App.UI.setRangeAll();
      // 새 리스트에도 분할 라운드가 켜져 있으면 그 리스트의 이번 라운드로 범위를 다시 잡는다.
      if (W.App.UI.syncSplitRound) W.App.UI.syncSplitRound();
      if (W.App.UI.syncStudyRound) W.App.UI.syncStudyRound();

      const cardWord = document.getElementById('cardWord');
      if (cardWord) {
        cardWord.textContent = '';
        cardWord.style.fontSize = App.State.getSetting('fontSize') + 'px';
      }

      if (App.UI.updateDisplay) App.UI.updateDisplay();
      if (App.UI.updateStats) App.UI.updateStats();
      if (W.App.UI.closePopup) W.App.UI.closePopup('menuPopup');

      {
        const _t = App.I18N.bundle();
        const _msg = _t.vocab_loaded ? `✅ ${_t.vocab_loaded}: ${vocabulary.length}` : `✅ ${App.I18N.pick('단어장 로드', 'Vocabulary loaded')}: ${vocabulary.length}`;
        // 1~2줄은 제목일 때가 많아 확인창 대신 성공 안내에 버린 줄을 붙여 보여 준다.
        const _dropped = (skippedLines > 0 && skippedLines < 3) ? Parser.parseVocabulary.lastSkippedTexts : [];
        if (_dropped.length) {
          _dropNote = `${App.I18N.pick('번호가 없어 뺀 줄', 'Skipped (no number)')}: ${_dropped.map(l => l.slice(0, 30)).join(' / ')}`;
          _toast(`${_msg} · ${_dropNote}`, 6000);
        } else {
          _toast(_msg);
        }
      }
      return true; // 호출부(파일 입력 핸들러)가 "실제로 로드됐는지" 판단해 자동 저장 여부를 정한다
    },

    /**
     * 회화 스크립트 로드
     * @param {string} content - 파일 내용
     * @param {string} fileName - 파일명
     */
    loadDialog(content, fileName) {
      // ⚠️ setDialogFileName()은 여기서 부르지 않는다 — 검증 실패로 아래에서
      // return하면 "이름만 새 파일, 데이터는 옛 파일"인 상태가 되어, 이후
      // saveLocal()이 옛 대본의 진행 기록을 새 파일 키(mem_B)에 써버린다.
      // (loadVocabulary()도 같은 이유로 검증 뒤에 갱신한다.)

      // 🌐 학습 언어 자동 감지/전환 — loadVocabulary와 동일한 이유로 파싱 전에 실행.
      // parseDialog 자체는 문자셋을 안 쓰지만(A/B: 뒤 원문을 그대로 word로 쓰므로
      // 파싱 정확도엔 영향 없음), TTS가 이전 언어 보이스에 고정되는 문제는 회화
      // 모드에도 동일하게 있으므로 여기서도 전환해준다.
      const detectedDialogLang = _detectStudyLangFromWords(_extractDialogWordCandidates(content));
      _autoSwitchStudyLang(detectedDialogLang);

      // 파싱
      let dialogScript = Parser.parseDialog(content);

      // 검증
      const validation = Validator.validateDialog(dialogScript);
      dialogScript = validation.items;

      if (!validation.ok || dialogScript.length === 0) {
        App.UI.notify((App.I18N.bundle().noValidDialog) || '유효한 대화를 찾을 수 없습니다.\n형식: A: 영어문장\n한글해석');
        return;
      }

      // loadVocabulary와 같은 이유로, 재생·퀴즈·지난 결과를 먼저 치운다.
      _releaseOpenList();

      // ✅ 여기부터가 "로드가 실제로 진행된다"는 뜻 — 이제 이름을 갱신한다.
      App.State.setDialogFileName(fileName);

      // 상태 업데이트
      App.State.setDialogScript(dialogScript);
      App.State.setCurrentIndex(0);
      if (typeof window.App.Engine.resetStudyShuffleAnchor === 'function') window.App.Engine.resetStudyShuffleAnchor();

      // 회화도 vocabulary처럼 mem_{fileName}에 저장된 진행 상태(⭐/★ 등)를 복원한다.
      DataStorage.loadProgress(fileName, App.State.getDialogScript());

      // 단어장 데이터 초기화
      App.State.setVocabulary([]);
      App.State.setCurrentFileName('');

      // 캐시 초기화
      App.State.clearCache();

      // 모드 값만 바꾸면 아래 버튼 줄·전체화면 모드 버튼이 옛 탭에 남는다.
      App.Engine.selectMode('dialog');

      // UI 업데이트
      if (App.UI.updateDisplay) App.UI.updateDisplay();
      if (W.App.UI.closePopup) W.App.UI.closePopup('menuPopup');

      {
        const _t = App.I18N.bundle();
        const _msg = _t.dialog_loaded ? `✅ ${_t.dialog_loaded}: ${dialogScript.length}` : `✅ ${App.I18N.pick('회화 로드', 'Dialog loaded')}: ${dialogScript.length}`;
        _toast(_msg);
      }
      return true; // loadVocabulary와 같은 이유(성공 여부를 호출부에 알림)
    }
  };

/**
   * 참고자료 가져오기용 파싱 — 파일 내용 → [{num, word, meaning, derivative, example, exampleTranslation}].
   * loadVocabulary()와 같은 파서/검증을 쓰되 화면과 상태를 건드리지 않는다: 감지한 학습 언어는 파싱하는 동안만
   * 적용했다가 되돌리고, 알림창·토스트·현재 단어장 변경이 없다. 회화(A:/B:) 파일은 대사를 원문/해석 쌍으로 담는다.
   * @returns {Array} 항목 배열(비어 있을 수 있다)
   */
  function parseForReference(content) {
    const type = Parser.detectFileType(content.split(/\r?\n/));
    if (type === 'dialog') {
      return Validator.validateDialog(Parser.parseDialog(content)).items
        .map((t, i) => ({ num: i + 1, word: t.text, meaning: t.translation || '', derivative: '', example: '', exampleTranslation: '' }));
    }
    const cur = App.I18N.currentStudyLang;
    const target = App.StudyLang.switchTarget(_detectStudyLangFromWords(_extractVocabWordCandidates(content)), cur) || cur;
    App.I18N.currentStudyLang = target;
    try {
      return Validator.validateVocabulary(Parser.parseVocabulary(content)).items;
    } finally {
      App.I18N.currentStudyLang = cur;
    }
  }

  // ============================================
  // 🎯 Public API
  // ============================================
  App.Data = {
    parseForReference: parseForReference,
    // Validator
    validateVocabulary: Validator.validateVocabulary,
    validateDialog: Validator.validateDialog,

    // Parser
    detectFileType: Parser.detectFileType,
    parseVocabulary: Parser.parseVocabulary,
    parseDialog: Parser.parseDialog,
    formatNumberedVocab: formatNumberedVocab,
    buildListExport: buildListExport,
    exportListAsText: exportListAsText,
    exportListsAsZip: exportListsAsZip,

    // Storage
    saveLocal: DataStorage.saveLocal,
    saveLocalSoon: DataStorage.saveLocalSoon,
    flushPendingSave: DataStorage.flushPendingSave,
    loadProgress: DataStorage.loadProgress,
    saveList: DataStorage.saveList,
    saveListFromItems: DataStorage.saveListFromItems,
    appendToList: DataStorage.appendToList,
    getSavedLists: DataStorage.getSavedLists,
    getSavedListItems: DataStorage.getSavedListItems,
    loadSavedList: DataStorage.loadSavedList,
    deleteList: DataStorage.deleteList,
    prefetchProgress: DataStorage.prefetchProgress,
    loadSavedListAsync: DataStorage.loadSavedListAsync,
    appendToListAsync: DataStorage.appendToListAsync,
    getSavedListItemsAsync: DataStorage.getSavedListItemsAsync,
    ensureListIndex: DataStorage.ensureListIndex,
    setListLang: DataStorage.setListLang,

    // Loader
    loadVocabulary: Loader.loadVocabulary,
    loadDialog: Loader.loadDialog
  };

  // 저장된 리스트 하나를 이 앱이 다시 읽을 수 있는 txt 내용으로 만든다(순수 함수 + 저장소 읽기).
  // 반환: { text, fileName } 또는 비어 있으면 null. 저장 시점의 스냅샷이다.
  function buildListExport(name) {
    const saved = DataStorage.getSavedListItems(name);
    if (!saved || !saved.items || !saved.items.length) return null;
    const blocks = saved.type === 'dialog'
      ? saved.items.map(t => `${t.role}: ${t.text}\n${t.translation || ''}`)
      : formatNumberedVocab(saved.items);
    const base = String(name).replace(/\.txt$/i, '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'list';
    return { text: blocks.join('\n\n') + '\n', fileName: base + '.txt' };
  }

  async function exportListAsText(name) {
    await App.Storage.prefetch(['savedList_' + name]);   // buildListExport는 동기라 본문을 먼저 올려 둔다
    const out = buildListExport(name);
    if (!out) return false;
    App.UI.downloadFile(out.fileName, out.text);
    return true;
  }

  // 여러 리스트를 리스트마다 txt 하나씩 담은 zip으로 내려받는다. 반환: 담은 개수(비어 있는 리스트는 뺀다).
  // 본문은 하나씩 올린다 — 한꺼번에 prefetch하면 전체 선택 때 모든 리스트 본문이 메모리에 고정된다.
  async function exportListsAsZip(names, zipName) {
    const files = [];
    for (const name of names) {
      await App.Storage.prefetch(['savedList_' + name]);
      const out = buildListExport(name);
      if (out) files.push(out);
    }
    if (files.length) App.UI.downloadFile(zipName, App.Zip.build(files), 'application/zip');
    return files.length;
  }

  // 번호 없는 파일을 번호("1. 단어" + 뜻) 또는 A/B("A: 원문" + 해석) 형식 txt로
  // 만들어 내려받는다. 내려받기 방식은 pdf_import.js의 저장 버튼과 같다.
  function _downloadConvertedTxt(content, fileName, asDialog) {
    let blocks;
    if (asDialog) {
      blocks = Parser.parseDialog(content).map(t => `${t.role}: ${t.text}\n${t.translation}`);
    } else {
      blocks = formatNumberedVocab(Parser.parseVocabulary(content));
    }
    if (!blocks.length) return;

    App.UI.downloadFile(fileName.replace(/\.txt$/i, '') + App.I18N.pick('_변환.txt', '_converted.txt'), blocks.join('\n\n') + '\n');
  }

// ============================================
// 📁 파일 입력 이벤트 리스너
// ============================================
// 여러 파일을 한 번에 골라도 된다(index.html의 input에 multiple). 한 파일씩 "불러오기"를 반복하므로 단일 파일과
// 동작이 같고 마지막 파일이 화면에 남는다. 메뉴의 "불러온 뒤 리스트로 자동 저장"이 켜져 있으면 파일마다 로드 직후
// saveList()까지 이어서 한다(학습 없이 보관/검색용으로 쌓아둘 때 편함).
  const AUTO_SAVE_KEY = App.StorageKeys.AUTO_SAVE_LIST;
  function _isAutoSaveOn() { return App.Storage.get(AUTO_SAVE_KEY, '0') === '1'; }

  // 부팅 때 한 번: 옛 데이터(인덱스 도입 전)나 복원된 백업에서 인덱스에 없는 저장 리스트를 채워 둔다.
  App.Data.ensureListIndex();

  const autoSaveChk = document.getElementById('autoSaveListChk');
  if (autoSaveChk) {
    // Storage는 IndexedDB에서 비동기로 채워지므로 준비된 뒤 저장된 값으로 표시를 맞춘다.
    Promise.resolve(App.Storage.ready).then(() => { autoSaveChk.checked = _isAutoSaveOn(); }, () => { });
    autoSaveChk.addEventListener('change', () => {
      App.Storage.set(AUTO_SAVE_KEY, autoSaveChk.checked ? '1' : '0');
    });
  }

  // 옛 윈도 메모장의 "ANSI"(한국어 = CP949/EUC-KR) 파일을 UTF-8로 읽으면 한글이 전부 깨진 채 조용히 로드된다.
  // UTF-8로는 깨지는데 EUC-KR로는 안 깨지면 EUC-KR로 읽는다. UTF-16 BOM 파일은 FileReader.readAsText처럼 그 인코딩을 따른다.
  // note: 부른 쪽이 알려야 할 것('euckr' | 'broken' | null) — 여기서 바로 띄우면 불러오기 뒤의 토스트에 덮인다.
  function _decodeText(buf) {
    const b = new Uint8Array(buf);
    const as = (label) => new TextDecoder(label).decode(buf);
    if (b[0] === 0xFF && b[1] === 0xFE) return { text: as('utf-16le'), note: null };
    if (b[0] === 0xFE && b[1] === 0xFF) return { text: as('utf-16be'), note: null };
    const utf8 = as('utf-8');
    // 파일에 원래 들어 있던 U+FFFD(EF BF BD)는 깨진 게 아니다 — 디코딩이 새로 만든 것이 있을 때만 인코딩을 의심한다.
    let given = 0;
    for (let i = 0; i + 2 < b.length; i++) if (b[i] === 0xEF && b[i + 1] === 0xBF && b[i + 2] === 0xBD) given++;
    if (utf8.split('\uFFFD').length - 1 === given) return { text: utf8, note: null };
    const kr = as('euc-kr');
    return kr.includes('\uFFFD') ? { text: utf8, note: 'broken' } : { text: kr, note: 'euckr' };
  }

  function _readTextFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('READ_FAILED'));
      reader.onload = e => resolve(_decodeText(e.target.result));
      reader.readAsArrayBuffer(file);
    });
  }

  // 중국어(GBK)처럼 EUC-KR이 아닌데도 오류 없이 풀리는 파일이 있어, 글자가 이상할 때 할 일까지 적는다.
  function _eucKrNotice() {
    return App.I18N.pick('UTF-8이 아니라서 EUC-KR(ANSI)로 읽었어요. 글자가 이상하면 UTF-8로 저장해 다시 불러와 주세요.',
      'Not UTF-8, so read as EUC-KR (ANSI). If the text looks wrong, save it as UTF-8 and load again.');
  }
  function _brokenNotice(names) {
    return App.I18N.pick('⚠️ 읽을 수 없는 글자가 있어 일부가 깨져 보일 수 있어요. UTF-8로 저장했는지 확인해 주세요:',
      '⚠️ Some characters could not be read and may look broken. Check that the file is saved as UTF-8:') + '\n' + names.join('\n');
  }
  Object.assign(App.Data, { decodeText: _decodeText, readTextFile: _readTextFile, eucKrNotice: _eucKrNotice, brokenTextNotice: _brokenNotice });

  // 번호 없는 단어장의 줄 구성(묻는 창의 버튼 id → [한 항목 줄 수, 자리표시자를 끼울 칸]).
  // 끼울 칸은 원본에 없는 파생어 칸뿐이다 — 단어/뜻은 항상 있고, 맨 끝 칸이 비는 건 채울 필요가 없다.
  const VOCAB_LAYOUTS = {
    vocab: [2, 0],     // 단어/뜻
    vocab3d: [3, 0],   // 단어/뜻/파생어
    vocab3e: [3, 3],   // 단어/뜻/예문 → 3번째(파생어) 칸을 비운다
    vocab4: [4, 0]     // 단어/뜻/파생어/예문
  };

  // 파일 하나의 내용을 형식에 맞게 불러온다.
  // 반환: 'ok'(불러옴) | 'failed'(검증 실패 등 — 이유는 로더가 이미 알림) | 'skipped'(형식 인식 불가) | 'cancelled'(사용자가 그만둠).
  // batch.askDialog: 번호/라벨 없는 파일에서 고른 형식('dialog' | VOCAB_LAYOUTS의 id | 'cancel')을 한 번만 묻고
  // 같은 배치의 나머지 파일에 재사용한다(파일마다 묻지 않게). 묻는 창이 비동기라 이 함수도 async다.
  async function _loadTextContent(file, content, batch) {
    const lines = content.split(/\r?\n/);

    // 파일 형식 자동 감지
    const fileType = App.Data.detectFileType(lines);

    if (fileType === 'vocabulary') {
      return App.Data.loadVocabulary(content, file.name) ? 'ok' : 'failed';
    }
    if (fileType === 'dialog') {
      return App.Data.loadDialog(content, file.name) ? 'ok' : 'failed';
    }

    // 번호도 A:/B: 라벨도 없는 파일 — "단어장 2줄"과 "회화 2줄"은 내용만 봐선 구분이 안 되고(둘 다
    // 원문/번역 한 쌍), 단어장 3·4줄은 2줄과 구분할 신호가 없어 사람에게 한 번만 물어본다
    // 그냥 인식 불가로 안내한다.
    const nonEmptyLines = lines.map(l => l.trim()).filter(l => l);
    if (nonEmptyLines.length < 2) return 'skipped';

    // 3번째 줄이 전부 "(설명)"인 3줄 파일은 단어장 전용이다(회화는 설명 줄을 담을 자리가 없어
    // 읽다가 버린다) — 회화/단어장을 묻지 않고 단어장으로 불러온다. 질문 결과(batch.askDialog)도
    // 건드리지 않아 같은 배치의 다른 2줄 파일 질문에는 영향이 없다.
    const isTriple = Parser.fallbackGroupSize(nonEmptyLines) === 3;
    if (!isTriple && batch.askDialog === undefined) {
      const _t2b = App.I18N.bundle();
      batch.askDialog = await App.UI.ask({
        title: App.I18N.pick('어떤 형식으로 불러올까요?', 'Which format?'),
        message: _t2b.unknownFormatAskDialog ||
          App.I18N.pick('번호나 A/B 표시가 없는 파일입니다. 한 항목이 몇 줄인지 골라 주세요.', 'No numbers or A/B labels. How many lines make one entry?'),
        buttons: [
          { id: 'dialog', label: App.I18N.pick('회화 (원문/번역)', 'Dialog (text/translation)'), primary: true },
          { id: 'vocab', label: App.I18N.pick('단어장 2줄 (단어/뜻)', 'Vocab 2 lines (word/meaning)') },
          { id: 'vocab3d', label: App.I18N.pick('단어장 3줄 (단어/뜻/파생어)', 'Vocab 3 lines (word/meaning/derivative)') },
          { id: 'vocab3e', label: App.I18N.pick('단어장 3줄 (단어/뜻/예문)', 'Vocab 3 lines (word/meaning/example)') },
          { id: 'vocab4', label: App.I18N.pick('단어장 4줄 (단어/뜻/파생어/예문)', 'Vocab 4 lines (word/meaning/derivative/example)') },
          { id: 'cancel', label: App.I18N.pick('그만두기', 'Cancel') }
        ],
        cancelId: 'cancel'
      });
    }
    // 그만두기를 고른 배치는 이 질문이 필요한 파일을 더 묻지 않고 건너뛴다.
    if (!isTriple && batch.askDialog === 'cancel') return 'cancelled';
    const asDialog = !isTriple && batch.askDialog === 'dialog';
    const layout = !isTriple && VOCAB_LAYOUTS[batch.askDialog];
    let loadContent = content;
    let loadOpts;
    if (layout) {
      // 줄 대부분이 이미 번호로 시작하면(번호가 듬성듬성해 번호 없는 파일로 판정된 경우 등) 번호를 한 번 더 붙이면
      // "5. 5. 苹果"가 되고 원래 번호·학습 기록 연결이 사라진다 — 먼저 확인한다.
      if (Parser.numberedLineRatio(nonEmptyLines) >= 0.8) {
        const choice = await App.UI.ask({
          title: App.I18N.pick('이미 번호가 붙은 파일 같아요', 'This file looks already numbered'),
          message: App.I18N.pick('줄 대부분이 번호로 시작합니다. 번호를 그대로 쓰고 단어장으로 불러올까요? (번호를 새로 붙이면 원래 번호와 학습 기록 연결이 바뀝니다)',
            'Most lines start with a number. Load it as a numbered vocab list as-is? (Renumbering changes the original numbers and the link to study records.)'),
          buttons: [
            { id: 'asis', label: App.I18N.pick('번호 그대로 불러오기', 'Load as-is'), primary: true },
            { id: 'renumber', label: App.I18N.pick('번호 새로 붙이기', 'Renumber') },
            { id: 'cancel', label: App.I18N.pick('그만두기', 'Cancel') }
          ],
          cancelId: 'cancel'
        });
        if (choice === 'cancel') return 'cancelled';
        if (choice === 'asis') loadOpts = { forceNumbered: true };
      }
    }
    if (layout && !loadOpts) {
      const r = Parser.numberUnnumberedVocab(nonEmptyLines, layout[0], layout[1]);
      if (!r.ok) {
        const n = nonEmptyLines.length, g = layout[0], rest = r.remainder;
        App.UI.notify(App.I18N.pick(`⚠️ 줄 수가 맞지 않아 불러오지 않았습니다: ${file.name}\n\n전체 ${n}줄을 ${g}줄씩 묶으면 ${rest}줄이 남습니다.\n중간에 줄이 빠졌거나 더 들어간 곳이 있는지 원본을 확인해 주세요.`,
          `⚠️ Line count doesn't match, so nothing was loaded: ${file.name}\n\n${n} lines in groups of ${g} leaves ${rest} over.\nCheck the source for a missing or extra line.`));
        return 'failed';
      }
      loadContent = r.text;
    }
    const ok = asDialog
      ? App.Data.loadDialog(loadContent, file.name)
      : App.Data.loadVocabulary(loadContent, file.name, loadOpts);
    // 로드는 메모리에서만 변환되므로, 원본은 그대로 두고 번호/A·B가 붙은
    // 변환본을 새 txt로 내려받게 한다(다음부터는 이 파일을 바로 로드).
    // 검증 실패로 로드가 중단된 경우는 파싱 결과가 비어 내려받지 않는다.
    // 여러 파일을 한꺼번에 불러올 땐 내려받기가 파일 수만큼 연달아 뜨므로 생략한다.
    if (!batch.multi && !loadOpts) _downloadConvertedTxt(loadContent, file.name, asDialog);
    return ok ? 'ok' : 'failed';
  }

  const fileInput = document.getElementById('fileInput');
  if (fileInput) {
    fileInput.addEventListener('change', async function (event) {
      const files = Array.from(event.target.files || []);
      // 같은 파일을 연달아 다시 선택해도 change 이벤트가 뜨도록 값을 비운다
      // (안 비우면 브라우저가 값이 안 바뀌었다고 보고 두 번째 선택 시 이벤트가 안 뜬다).
      // files는 위에서 배열로 복사해 뒀으므로 File 객체는 그대로 유효하다.
      event.target.value = '';
      if (files.length === 0) return;

      const multi = files.length > 1;

      // PDF는 텍스트로 읽지 않고 PDF 불러오기 흐름(js/pdf_import.js: 미리보기 → 추출 →
      // 아래 txt와 같은 loadVocabulary 경로)으로 넘긴다. 미리보기 팝업을 거치는
      // 흐름이라 여러 파일과 섞어 처리하지 않는다(단일 선택일 때만).
      if (!multi && /\.pdf$/i.test(files[0].name) && W.App.PDF && W.App.PDF.Import) {
        W.App.PDF.Import.open(files[0]);
        return;
      }

      // 아주 큰 자료(5만 문장 이상)는 일반 리스트 대신 참고자료로 저장할지 먼저 묻는다(js/ref_import_ui.js).
      // 'handled'면 거기서 끝까지 처리했거나 사용자가 취소한 것이라 여기서는 더 하지 않는다.
      if (W.App.RefImport && await W.App.RefImport.offer(files) === 'handled') return;

      const batch = { multi, askDialog: undefined };
      const autoSave = _isAutoSaveOn();
      const skipped = [];
      const failed = [];
      const broken = [];
      let usedEucKr = false;
      let saved = 0;
      const dropNotes = [];

      for (const file of files) {
        if (multi && /\.pdf$/i.test(file.name)) { skipped.push(file.name); continue; }
        try {
          const { text: content, note } = await _readTextFile(file);
          if (note === 'euckr') usedEucKr = true;
          else if (note === 'broken') broken.push(file.name);
          await App.Data.prefetchProgress(file.name);   // 같은 이름으로 쌓아 둔 진행기록(cold)을 loadProgress가 읽을 수 있게
          _dropNote = '';
          const result = await _loadTextContent(file, content, batch);
          if (result === 'ok') {
            if (_dropNote) dropNotes.push(multi ? file.name : _dropNote);
            if (autoSave && App.Data.saveList()) saved++;
          } else if (result === 'skipped') {
            skipped.push(file.name);
          }
        } catch (err) {
          const _t3 = App.I18N.bundle();
          const msg = err && err.message === 'READ_FAILED'
            ? (_t3.fileReadError || '파일 읽기 실패!')
            : (_t3.fileProcessError || '파일 처리 중 오류') + ': ' + (err && err.message);
          if (multi) failed.push(file.name + ' — ' + msg);
          else App.UI.notify(msg);
        }
      }

      const toasts = [];
      if (saved > 0) {
        const renderSaved = W.App.UI && W.App.UI.renderSavedListsUI;
        if (typeof renderSaved === 'function') renderSaved();
        toasts.push(multi
          ? App.I18N.pick(`📌 ${saved}개 파일을 리스트로 저장했습니다`, `📌 Saved ${saved} files as lists`)
          : App.I18N.pick('📌 리스트로도 저장했습니다', '📌 Also saved as a list'));
      }
      // 토스트는 하나뿐이라 따로 띄우면 앞의 것이 덮인다.
      if (usedEucKr) toasts.push(_eucKrNotice());
      if (dropNotes.length && multi) toasts.push(App.I18N.pick('번호 없는 줄을 뺀 파일', 'Files with skipped lines (no number)') + ': ' + dropNotes.slice(0, 3).join(', ') + (dropNotes.length > 3 ? ' …' : ''));
      else if (dropNotes.length && toasts.length) toasts.push(dropNotes[0]);
      if (toasts.length) _toast(toasts.join(' · '), dropNotes.length ? 6000 : undefined);
      if (broken.length) App.UI.notify(_brokenNotice(broken));

      if (!multi) {
        if (skipped.length > 0) {
          const _t2 = App.I18N.bundle();
          App.UI.notify(
            _t2.unknown_file_format ||
            '파일 형식을 인식할 수 없습니다.\n\n단어장: "1. apple"\n회화: "A: Hello"'
          );
        }
      } else if (skipped.length > 0 || failed.length > 0) {
        const parts = [];
        if (skipped.length) parts.push(App.I18N.pick('형식을 인식하지 못해 건너뜀:', 'Skipped (unrecognized format):') + '\n' + skipped.join('\n'));
        if (failed.length) parts.push(App.I18N.pick('처리 실패:', 'Failed:') + '\n' + failed.join('\n'));
        App.UI.notify(parts.join('\n\n'));
      }
    });
  }

  // ============================================
  // 🔗 이벤트 리스너 + core가 부르는 설정 해시
  // ============================================
  // 지연 저장(saveLocalSoon)이 대기 중일 때 앱을 백그라운드로 보내거나 닫으면 바로 반영한다.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') DataStorage.flushPendingSave();
  });
  W.addEventListener('pagehide', () => DataStorage.flushPendingSave());
  W.App.Settings.getSettingsHash = () => {
    const settings = App.State.getSettings();
    const mode = App.State.getCurrentMode();
    // startIdx/endIdx가 해시 계산에서 빠지면 범위를 바꿔도 캐시가 갱신되지 않아
    // getFiltered()/getSRSItems()가 옛 결과를 반환한다 — App.State/settings가
    // 아직 모르는 경우까지 대비해 DOM(#startIdx/#endIdx) 값도 fallback으로 반영한다.
    const startIdxEl = (typeof document !== 'undefined') ? document.getElementById('startIdx') : null;
    const endIdxEl = (typeof document !== 'undefined') ? document.getElementById('endIdx') : null;
    const startIdx = settings.startIdx !== undefined ? settings.startIdx : (startIdxEl ? startIdxEl.value : undefined);
    const endIdx = settings.endIdx !== undefined ? settings.endIdx : (endIdxEl ? endIdxEl.value : undefined);
    // today: SRS 복습 목록(getSRSItems)은 날짜에 따라 달라지므로, 앱을 켜 둔 채
    // 자정이 지나면 전날 캐시를 버리도록 키에 넣는다.
    return JSON.stringify({
      today: App.Time.localDateKey(),
      mode,
      startIdx,
      endIdx,
      unmem: settings.unmem,
      star: settings.star,
      safe: settings.safe,
      wrongOnly: settings.wrongOnly,
      memOnly: settings.memOnly,
      memExclude: settings.memExclude,
      posFilter: settings.posFilter,
      typingStuck: settings.typingStuck,
      readingStuck: settings.readingStuck,
      wrongRevive: settings.wrongRevive,
      wrongDays: settings.wrongDays,
      srsNew: settings.srsNewOnly,
      srsHard: settings.srsHardOnly
    });
  };

})();
