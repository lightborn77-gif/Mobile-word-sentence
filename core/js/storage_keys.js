/* =========================================================
 * 저장 키 이름 모음 (App.StorageKeys)
 * - 왜: Storage.get('darkMode')처럼 키를 문자열로 흩어 쓰면 한 글자만 틀려도 에러 없이 기본값이 돌아와
 *   사용자 데이터가 "없는 것처럼" 보인다. 이름을 한 곳에 두고 각 파일은 이 상수를 쓴다.
 * - ⚠️ 값은 이미 사용자 기기에 저장된 키 이름이다. 값을 바꾸면 저장된 데이터를 못 읽는다(키 이름 변경 금지).
 *   목록 정답은 tests/storage-keys.golden.json (tools/storage-keys-scan.js --check 가 대조).
 * - 로드 순서: 키를 쓰는 모든 파일(theme.js 포함)보다 앞. 다른 파일에 의존하지 않는다.
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};

  window.App.StorageKeys = Object.freeze({
    DARK_MODE: 'darkMode',
    UI_THEME: 'uiTheme',
    UI_LANG: 'uiLang',
    STUDY_LANG: 'studyLang',
    HEADER_MESSAGE: 'headerMessage',
    SEARCH_BOOKMARKS: 'searchBookmarks',
    SRS_NEW_TODAY: 'srsNewToday',
    SAFE_STREAK_THRESHOLD: 'safeStreakThreshold',
    LIST_INDEX: 'listIndex',
    SRS_ENABLED: 'srsEnabled',
    TOTAL_QUIZ_HISTORY: 'totalQuizHistory',
    STUDY_LOG: 'studyLog',
    QUIZ_RUN_LOG: 'quizRunLog',
    QUIZ_BEST: 'quizBest',
    SPLIT_ROUNDS: 'splitRounds',
    STUDY_SPLIT_ROUNDS: 'studySplitRounds',
    PRINT_SHEET: 'printSheet',
    LAST_BACKUP_AT: 'lastBackupAt',
    BACKUP_REMIND_SHOWN_ON: 'backupRemindShownOn',
    BACKUP_REMIND_DAYS: 'backupRemindDays',
    FS_STACK_POS: 'fsStackPos',
    HEALTHCHECK: '__healthcheck__',
    DATA_WITNESS: 'dataWitness.v1',
    AUTO_SAVE_LIST: 'autoSaveList',
    APP_SETTINGS: 'appSettings',
    SAVED_LIST_SORT: 'savedListSort',
    SAVED_LIST_LANG: 'savedListLang',
    TTS_SKIP_PAREN: 'ttsSkipParen',
    HIDE_PAREN_DISPLAY: 'hideParenDisplay',
    PDF_BOX_FITPAGE: 'ws_pdfbox_fitpage',
    // 선택 플러그인(plugins/ipa) 켜기/끄기·표기·강세·
    PLUGIN_IPA_SHOW: 'pluginIpaShow',
    
    PLUGIN_IPA_STRESS: 'pluginIpaStress',
    
    // 선택 플러그인(plugins/pinyin) 켜기/끄기·표기·띄어쓰기 단위(글자마다/단어마다)·사용자가 고친 읽기(문장 → 글자 위치 → 병음)
    PLUGIN_PINYIN_SHOW: 'pluginPinyinShow',
    PLUGIN_PINYIN_STYLE: 'pluginPinyinStyle',
    PLUGIN_PINYIN_UNIT: 'pluginPinyinUnit',
    // 병음을 병음 줄 대신 글자 위(루비)에 얹기 — '1'일 때만 켜짐
    PLUGIN_PINYIN_RUBY: 'pluginPinyinRuby',
    PLUGIN_PINYIN_FIXES: 'pluginPinyinFixes',
    PLUGIN_PINYIN_BATCH: 'pluginPinyinBatch',
    PLUGIN_PINYIN_REVIEW: 'pluginPinyinReview',
    // AI 검수 내보내기 범위(확인할 문장만/리스트 전체)와 리스트마다 어디까지 내보냈는지(문장 지문·파일 번호·파일 이름) — 며칠에 걸쳐 나눠 검수해도 이어지게
    PLUGIN_PINYIN_SCOPE: 'pluginPinyinScope',
    PLUGIN_PINYIN_EXPORTED: 'pluginPinyinExported',
    // 고친 읽기 중 AI 검수 답으로 들어온 자리(문장 → 글자 위치) — 다음 AI 답은 이 자리를 묻지 않고 덮고, 내가 직접 고친 자리는 확인 창으로 지킨다
    PLUGIN_PINYIN_AI_FIXES: 'pluginPinyinAiFixes',
    // 사용자가 🚩로 "병음·문장이 이상하다"고 표시한 문장(문장 → 1). 카드 ★(학습 기록)와 섞지 않으려고 따로 둔다
    PLUGIN_PINYIN_FLAGS: 'pluginPinyinFlags',
    // 선택 플러그인(plugins/videoscript) 쉐도잉 설정(쉼·반복·속도·가리기 등)과 영상별 기록(구간 다듬기·★·마지막 위치)
    PLUGIN_VIDEOSCRIPT_SETTINGS: 'pluginVideoscriptSettings',
    PLUGIN_VIDEOSCRIPT_VIDEOS: 'pluginVideoscriptVideos',

    // IndexedDB 데이터베이스 이름(저장 키가 아니라 DB 이름. 바꾸면 저장된 자료를 못 찾는다)
    VOCAB_REF_DB: 'vocabRefDB',
    BACKUP_TARGET_DB: 'backupTargetDB',

    // 파일 이름 앞에 붙는 접두어 키. 접두어 값은 접두어끼리 겹치면 안 된다
    // (broken_mem_ 을 mem_ 로 시작하게 만들면 진행기록 키로 오인되므로 앞에 broken_ 을 붙인 것).
    MEM_PREFIX: 'mem_',
    SAVED_LIST_PREFIX: 'savedList_',
    BROKEN_MEM_PREFIX: 'broken_mem_',
    SELECTED_VOICE_PREFIX: 'selectedVoice_',
    // 헬퍼 이름 = 접두어 상수 이름의 camelCase 판 (tools/storage-keys-scan.js가 이 규칙으로 접두어를 해석한다)
    mem: function (name) { return 'mem_' + name; },
    savedList: function (name) { return 'savedList_' + name; },
    brokenMem: function (name) { return 'broken_mem_' + name; },
    selectedVoice: function (lang) { return 'selectedVoice_' + lang; }
  });
})();
