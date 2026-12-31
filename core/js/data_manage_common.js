/*
 * 역할 구분:
 * - 성격: 공통 로직(순수 함수 — 저장소/DOM 접근 없음)
 * - 주 책임: 저장된 키를 "지울 수 있는 항목"으로 분류하고, 선택한 항목에서 실제로 지울 키 목록을 계산한다
 * - DOM 직접 접근: 없음
 * - 화면(항목 보여 주기, 선택, 확인, 실행)은 js/data_manage_ui.js가 맡는다.
 */

/* ========== 🧹 Data Manage Common (지울 항목 분류) ========== */
(function () {
  "use strict";

  // 항목(category) 순서가 곧 화면 순서다. keys는 그 항목에 속한 저장소 키들.
  //  · lists    : 내 리스트 본문 + 목록 인덱스 (+ 그 리스트들의 학습 기록 — 리스트 없이 기록만 남는 건 쓸모가 없다)
  //  · progress : 학습 기록만(맞힘/틀림, ★, 복습 간격 등). 리스트는 그대로 두고 처음부터 다시 학습할 때
  //  · stats    : 학습 통계(공부한 날 기록, 퀴즈 이력, 퀴즈 한 판 기록과 최고 기록)
  //  · bookmarks: 검색 결과 북마크(☆로 담아 둔 문장)
  //  · settings : 앱 설정(글자 크기, 속도, 테마, 언어, 음성, 복습 기준 등) — 지우면 처음 값으로 돌아간다
  //  · backupMeta: 마지막 백업 날짜, 백업 알림 상태
  //  · other    : 위 어디에도 안 속하는 키(플러그인 등). 숨기지 않고 보여 줘서 "전체 삭제"가 정말 전부 지우게 한다.
  // 참고자료는 키가 아니라 별도 저장소(vocabRefDB)라서 여기 없고, 화면이 이름 목록을 따로 붙인다.
  const SETTING_KEYS = ['appSettings', 'srsEnabled', 'uiLang', 'studyLang', 'darkMode', 'uiTheme', 'ttsSkipParen', 'hideParenDisplay',
    'safeStreakThreshold', 'safeTotalThreshold', 'autoSaveList', 'savedListSort', 'savedListLang', 'headerMessage', 'backupRemindDays', 'ws_pdfbox_fitpage'];
  const STATS_KEYS = ['studyLog', 'totalQuizHistory', 'srsNewToday', 'quizRunLog', 'quizBest'];
  const BOOKMARK_KEYS = ['searchBookmarks'];
  const BACKUP_META_KEYS = ['lastBackupAt', 'backupRemindShownOn'];
  const IGNORED_KEYS = ['__healthcheck__'];   // 저장소 점검이 잠깐 쓰는 임시 키 — 목록에 보이지 않게

  const CATEGORY_IDS = ['lists', 'progress', 'stats', 'bookmarks', 'settings', 'backupMeta', 'other'];

  function classifyKeys(keys) {
    const out = {};
    CATEGORY_IDS.forEach((id) => { out[id] = []; });
    for (const k of keys || []) {
      if (IGNORED_KEYS.includes(k)) continue;
      if (k.startsWith('savedList_') || k === 'listIndex') out.lists.push(k);
      else if (k.startsWith('mem_') || k === 'splitRounds' || k === 'studySplitRounds') out.progress.push(k);   // 분할 라운드 위치도 리스트별 학습 진행이다
      else if (STATS_KEYS.includes(k)) out.stats.push(k);
      else if (BOOKMARK_KEYS.includes(k)) out.bookmarks.push(k);
      else if (SETTING_KEYS.includes(k) || k.startsWith('selectedVoice_')) out.settings.push(k);
      else if (BACKUP_META_KEYS.includes(k)) out.backupMeta.push(k);
      else out.other.push(k);
    }
    return out;
  }

  // 선택한 항목 id들 → 지울 키 목록(중복 없이).
  // "내 리스트"를 고르면 리스트와 학습 기록 키를 모두 지운다(기록만 남은 키는 의미가 없으므로).
  function keysToDelete(selectedIds, classification) {
    const sel = new Set(selectedIds || []);
    const keys = new Set();
    CATEGORY_IDS.forEach((id) => { if (sel.has(id)) (classification[id] || []).forEach((k) => keys.add(k)); });
    if (sel.has('lists')) (classification.progress || []).forEach((k) => keys.add(k));
    return Array.from(keys).sort();
  }

  // "전부 지우기"인가: 키가 있는 모든 항목과 모든 참고자료가 선택됐으면 true(더 강한 확인을 요구하려고).
  function isEverything(selectedIds, classification, selectedRefNames, allRefNames) {
    const sel = new Set(selectedIds || []);
    const hasAllCategories = CATEGORY_IDS.every((id) => (classification[id] || []).length === 0 || sel.has(id) || (id === 'progress' && sel.has('lists')));
    const refSet = new Set(selectedRefNames || []);
    const hasAllRefs = (allRefNames || []).every((n) => refSet.has(n));
    const nothing = CATEGORY_IDS.every((id) => (classification[id] || []).length === 0) && (allRefNames || []).length === 0;
    return !nothing && hasAllCategories && hasAllRefs;
  }

  window.App = window.App || {};
  window.App.DataManage = Object.assign(window.App.DataManage || {}, { CATEGORY_IDS, classifyKeys, keysToDelete, isEverything });
})();
