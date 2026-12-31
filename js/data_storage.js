/* =========================================================
 * App.DataStorage — 진행상태 저장 + 저장된 리스트 관리
 *
 * - 공개 이름은 App.Data.*다 —
 *   data_unified.js가 App.Data를 만들 때 여기 메서드를 그대로 옮겨 담는다(saveLocal, saveList,
 *   loadSavedList, getSavedLists …). 다른 파일은 App.DataStorage를 직접 부르지 말고 App.Data를 쓸 것.
 * - 하는 일: 학습 기록(mem_이름) 저장/지연 저장/복원, 저장된 리스트(savedList_이름)와 그 목록 인덱스
 *   (listIndex) 읽고 쓰기, 저장된 리스트를 현재 단어장/회화로 불러오기.
 * - 파일 파싱·검증·파일 입력은 data_unified.js(Loader)가 맡는다. Loader가 파일명을 정한 직후 loadProgress()로 기록을 입히고,
 *   여기 loadSavedList()는 Loader와 같은 후처리를 직접 한다.
 * - 로드 순서: core(storage/study_lang_detect/data_parser) 뒤, js/data_unified.js 앞.
 * ========================================================= */

(() => {
  'use strict';

  const W = window;
  const App = W.App = W.App || {};

  const _detectStudyLangFromWords = App.StudyLang.detectFromWords;
  const _dialogNumLegacy = App.DataParser.dialogNumLegacy;

  // 학습 언어를 감지된 값으로 자동 전환한다(값이 다를 때만, 조용히).
  function _autoSwitchStudyLang(detectedLang) {
    const target = App.StudyLang.switchTarget(detectedLang, App.I18N.currentStudyLang);
    if (target && typeof App.I18N.changeStudyLanguage === 'function') App.I18N.changeStudyLanguage(target);
  }

  // 저장된 리스트를 불러올 때의 학습 언어. 칩에서 직접 지정한 값(langSet)이 감지보다 우선한다(listLang과 같은 원칙) —
  // 가나 없는 일본어 한자어 단어장처럼 글자만으로 못 가르는 리스트를 사용자가 지정해 둘 수 있어야 TTS 언어도 따라간다.
  function _savedListLang(data, wordTexts) {
    if (data.langSet && App.StudyLang.isKnownLang(data.langSet)) return data.langSet;
    return _detectStudyLangFromWords(wordTexts);
  }

  // getSavedLists()가 리스트마다 뽑아 둔 이름/개수 정보 캐시 — key → { raw(저장 문자열), meta }.
  const _savedListMetaCache = new Map();
  // 읽을 수 없어 목록에서 빠진 리스트를 키마다 한 번만 알린다(메뉴를 열 때마다 getSavedLists가 다시 돌기 때문).
  const _unreadableListWarned = new Set();

  // ── 리스트 목록 인덱스 ──
  // 저장소가 hot/cold로 나뉘면(core/js/storage_common.js coldPrefixes) savedList_ 본문은 메모리에 없다.
  // 목록 화면은 이름/저장일/개수/종류만 필요하니, 그것만 담은 작은 키 하나(listIndex, hot)를 따로 둬서
  // 본문을 안 읽고 목록을 만든다. savedList_ 본문을 쓰고 지우는 곳은 _putSavedList/_dropSavedList 두 곳뿐이다(인덱스는 여기에 더해
  // ensureListIndex가 빠진 항목만 채운다) — 이 두 함수 밖에서 savedList_ 키를 직접 쓰면 인덱스가 어긋난다. 어긋나도 getSavedLists()가 "본문이 메모리에 있으면
  // 그 본문을 우선" 보고, 인덱스에 없는 이름은 ensureListIndex()가 본문을 읽어 채운다.
  const LIST_INDEX_KEY = App.StorageKeys.LIST_INDEX;

  // 저장 데이터 하나 → { savedAt, count, type, lang } (목록에 쓸 수 없는 모양이면 null).
  // lang은 원문에서 다시 계산할 수 있는 파생값(언어 칩용) — 감지 못 하면 'other'.
  function _metaOfListData(data) {
    if (!data) return null;
    // type이 'dialog'거나 dialog 배열이 있으면 회화 리스트로 인식한다
    // (하위호환: type 없이 words만 있는 예전 데이터는 vocab으로 처리).
    const isDialog = data.type === 'dialog' || Array.isArray(data.dialog);
    const items = isDialog ? data.dialog : data.words;
    if (!Array.isArray(items)) return null;
    return { savedAt: data.savedAt || null, count: items.length, type: isDialog ? 'dialog' : 'vocab', lang: App.StudyLang.listLang(data), langV: App.StudyLang.LIST_LANG_VERSION,
      manual: (data.langSet && App.StudyLang.isKnownLang(data.langSet)) ? true : undefined };
  }
  // 인덱스 항목의 lang이 없거나 옛 규칙으로 계산된 값이면 다시 계산해야 한다.
  function _langStale(m) { return !m || !m.lang || m.langV !== App.StudyLang.LIST_LANG_VERSION; }
  function _readListIndex() {
    const idx = App.Storage.getJSON(LIST_INDEX_KEY, null);
    return (idx && typeof idx === 'object' && !Array.isArray(idx)) ? idx : {};
  }
  function _putSavedList(fileName, listData) {
    App.Storage.setJSON(App.StorageKeys.savedList(fileName), listData);
    const meta = _metaOfListData(listData);
    const idx = _readListIndex();
    if (meta) idx[fileName] = meta; else delete idx[fileName];
    App.Storage.setJSON(LIST_INDEX_KEY, idx);
  }
  // 같은 이름으로 다시 저장할 때 사용자가 지정해 둔 언어(manual)를 이어 준다.
  function _keepManualLang(fileName, listData) {
    const prev = _readListIndex()[fileName];
    if (prev && prev.manual && prev.lang) listData.langSet = prev.lang;
  }
  function _dropSavedList(fileName) {
    App.Storage.del(App.StorageKeys.savedList(fileName));
    const idx = _readListIndex();
    if (fileName in idx) { delete idx[fileName]; App.Storage.setJSON(LIST_INDEX_KEY, idx); }
  }
  // 저장 데이터 → getSavedListItems()가 돌려주는 모양.
  function _itemsOfListData(data) {
    if (!data) return null;
    const isDialog = data.type === 'dialog' || Array.isArray(data.dialog);
    const items = isDialog ? data.dialog : data.words;
    if (!Array.isArray(items)) return null;
    return { type: isDialog ? 'dialog' : 'vocab', items };
  }
  let _indexRebuilding = null;

  // 항목 하나의 "학습 기록"(mem_이름에 저장되는 한 줄). 저장할 기록 필드는 반드시 여기 한 곳에만
  // 둔다(불러오기는 loadProgress()가 짝이다) — saveLocal()/saveList()의 단어장·회화 경로가 각자 복사해 만들면
  // 필드를 추가할 때 일부만 고치기 쉽고, 빠진 필드(예: easeFactor, SRS 난이도 계수)는 앱을 껐다 켜면 사라진다. 값이 없는(undefined) 필드는 JSON에서 빠지므로 회화 항목처럼 일부 필드가
  // 없는 항목에도 그대로 쓸 수 있다.
  function _toProgressRecord(v) {
    return {
      n: v.num,
      // 번호만으로 잇으면 리스트 중간 삽입·삭제 때 기록이 한 칸씩 밀려 다른 단어에 붙는다 — 단어를 같이 둬 loadProgress()가 대조한다.
      // 회화는 num이 문장 해시라 이미 문장 기준이므로 word가 없어 빠진다.
      wd: v.word,
      m: v.m,
      w: v.w,
      star: v.star,
      lastSeen: v.lastSeen,
      interval: v.interval,
      easeFactor: v.easeFactor,
      wrongDates: v.wrongDates,
      totalWrong: v.totalWrong,
      wrongDayCount: v.wrongDayCount,
      quizCount: v.quizCount,
      correctStreak: v.correctStreak,
      totalCorrect: v.totalCorrect,
      isSafe: v.isSafe,
      srsW: v.srsW, // SRS 전용 오답 가중치(퀴즈 기록용 w와 별개, core/js/srs_common.js의 _srsW 참고)
      srsPrevInterval: v.srsPrevInterval, // 틀리기 전 간격 — 다시 맞히면 이 값의 일부로 복귀(updateSRS). 평소엔 없다.
      // isSafeManual: 옛 깜박이 안정권 표시. "외웠음"은 m 하나로 쓰고 이 값은 읽지 않지만,
      // 되돌릴 때를 대비해 저장된 값은 그대로 들고 다닌다.
      isSafeManual: v.isSafeManual,
      typingStuckCount: v.typingStuckCount, // ✍️ 영작 타이핑 연습 "버벅임" 카운트(S키)
      readingStuckCount: v.readingStuckCount // 📖 독해 타이핑 연습 "버벅임" 카운트(typingStuckCount와 별개)
    };
  }

  // ============================================
  // 💾 Storage (로컬 저장 및 내보내기)
  // ============================================
  // "저장소에 기록 키는 있는데 값을 못 읽은 채" 열린 리스트의 mem_ 키. 이대로 저장하면 빈 기록이 진짜 기록을 덮어쓴다.
  // 그 키만 막고, 값을 제대로 읽거나 리스트를 지우면 풀린다.
  const _unreadProgressKeys = new Set();
  // mem_ 키 → 지금 리스트에 없는 단어의 기록. 저장은 mem_ 전체를 덮어쓰므로 같이 써 두지 않으면, 같은 이름의 다른 파일을
  // 잘못 열었거나 단어를 잠시 뺀 것만으로 기록이 사라진다. 그 단어가 다시 들어오면 loadProgress()가 단어로 이어 붙인다.
  const _detachedRecords = new Map();
  function _hasProgress(d) {
    return !!(d.m || d.w || d.star || d.quizCount || d.lastSeen || d.totalWrong || d.typingStuckCount || d.readingStuckCount);
  }
  function _writeProgress(key, items) {
    if (_unreadProgressKeys.has(key)) return;
    App.Storage.setJSON(key, items.map(_toProgressRecord).concat(_detachedRecords.get(key) || []));
  }

  // 번호는 같은데 단어가 다를 때 "고쳐 쓴 같은 단어"인가. 앞뒤로 같은 글자를 빼고 남는 가운데가 짧아야 한다 —
  // 편집 거리는 3만 문장이 통째로 바뀐 리스트에서 너무 느리다. 괄호 설명·부호·대소문자만 바뀐 것은 같은 단어로 본다.
  function _isSameWordEdited(a, b) {
    const norm = (s) => s.normalize('NFKC').toLowerCase().replace(/\([^()]*\)/g, '').replace(/[^\p{L}\p{N}]/gu, '');
    const x = norm(a), y = norm(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const max = Math.max(x.length, y.length), min = Math.min(x.length, y.length);
    let head = 0, tail = 0;
    while (head < min && x[head] === y[head]) head++;
    while (tail < min - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
    // 3자 이하는 한 글자만 달라도 다른 단어다(cat/car, 学生/学校).
    const allowed = max < 4 ? 0 : max < 6 ? 1 : Math.max(2, Math.floor(max / 5));
    return max - head - tail <= allowed;
  }

  // 지금 saveLocal()이 쓸 대상 { key, items }. 회화 모드는 vocabulary가 아니라 dialogScript를 쓴다 —
  // dialogFileName이 있으면(회화 로드됨) dialogScript 진행상태를, 아니면 vocabulary 진행상태를 저장한다.
  // 저장할 게 없으면 null.
  function _currentSaveTarget() {
    const dialogFileName = App.State.getDialogFileName();
    const dialogScript = App.State.getDialogScript();
    if (dialogFileName && dialogScript && dialogScript.length > 0) {
      return { key: App.StorageKeys.mem(dialogFileName), items: dialogScript };
    }
    const fileName = App.State.getCurrentFileName();
    if (!fileName) return null;
    return { key: App.StorageKeys.mem(fileName), items: App.State.getVocabulary() };
  }

  // saveLocalSoon()의 대기 상태. 같은 키에 대한 예약은 하나만 남는다(마지막 예약이 이긴다).
  const SAVE_DELAY_MS = 1500;
  let _pendingSave = null;
  let _pendingSaveTimer = null;
  // 이 키에 대한 대기 저장이 있으면 버린다(리스트를 지우거나 새로 만들 때). 기록을 지우는 자리라 읽기 실패 표시와 따로 둔 기록도 지운다.
  function _dropPendingSave(key) {
    _unreadProgressKeys.delete(key);
    _detachedRecords.delete(key);
    if (_pendingSave && _pendingSave.key === key) _cancelPendingSave();
  }
  function _cancelPendingSave() {
    clearTimeout(_pendingSaveTimer);
    _pendingSaveTimer = null;
    _pendingSave = null;
  }

  // 재생/퀴즈가 돌고 있으면 정지한다. 정지가 실패해도 이어지는 로드·삭제는 계속돼야 하므로 try를 유지한다.
  function _stopPlaybackIfRunning() {
    if (typeof App.State.getIsRunning !== 'function' || typeof App.Engine?.stopApp !== 'function') return;
    try {
      if (App.State.getIsRunning()) App.Engine.stopApp();
    } catch (e) { console.warn('[data_storage.js]', e); }
  }

  // "지금 열린 리스트가 바뀐다/사라진다"의 공용 정리. 안 치우면 옛 리스트의 퀴즈 화면·지난 결과(quizHistory)가 남아,
  // 번호만으로 단어를 찾는 기록 경로가 새 리스트의 같은 번호 단어에 학습 기록을 붙인다.
  function _releaseOpenList() {
    _stopPlaybackIfRunning();
    if (typeof App.Quiz?.abandonQuiz === 'function') App.Quiz.abandonQuiz();
    App.State.setQuizHistory([]);
  }

  // 회화 탭에 머문 채 단어장을 열면 빈 회화 화면이 남고, 범위도 회화 탭이라 맞춰지지 않는다.
  function _leaveDialogTab() {
    if (App.State.getCurrentMode() === 'dialog') App.Engine.selectMode('study');
  }

  const DataStorage = {
    /**
     * 로컬 스토리지에 저장
     * 참고: 저장 키 App.StorageKeys.mem(fileName) 규칙은 이 파일 안(saveLocal/loadProgress/
     * saveList/deleteList 등)에서만 쓰인다. 다른 파일은 값을 직접 읽고 쓰지 않는다(백업/복원은
     * 키 전체를 통째로 다루고, js/backup_restore.js·core/js/data_manage_common.js는 키 이름으로 분류만 한다).
     */
    saveLocal() {
      const target = _currentSaveTarget();
      // 같은 목록의 대기 저장은 이번 저장이 같은 내용을 포함하므로 취소하고, 다른 목록의
      // 대기 저장은 잃지 않도록 먼저 쓴다.
      if (_pendingSave && target && _pendingSave.key === target.key) _cancelPendingSave();
      else if (_pendingSave) DataStorage.flushPendingSave();
      if (target) _writeProgress(target.key, target.items);
    },

    /**
     * 판정마다 부르는 saveLocal의 지연판 — 수천~수만 개 직렬화 비용을 짧게 모아 한 번만 쓴다.
     * 이미 도는 타이머는 다시 시작하지 않는다. 답할 때마다 미루면 SAVE_DELAY_MS보다 빨리 푸는 동안 한 번도 저장되지 않는다.
     * 저장 대상(파일명+배열)은 예약 시점에 붙잡아 두므로 그 사이 다른 파일을 불러와도 엉뚱한 곳에 쓰지 않는다.
     * 앱 닫기/백그라운드/목록 전환/백업 때는 flushPendingSave()가 먼저 반영한다.
     */
    saveLocalSoon() {
      const target = _currentSaveTarget();
      if (!target) return;
      // 다른 목록의 저장이 대기 중이었다면 그것부터 쓰고(덮어쓰지 않는다) 새 예약으로 바꾼다.
      if (_pendingSave && _pendingSave.key !== target.key) DataStorage.flushPendingSave();
      _pendingSave = target;
      if (_pendingSaveTimer === null) _pendingSaveTimer = setTimeout(DataStorage.flushPendingSave, SAVE_DELAY_MS);
    },

    // 대기 중인 지연 저장을 지금 쓴다(없으면 아무것도 안 함).
    flushPendingSave() {
      clearTimeout(_pendingSaveTimer);
      _pendingSaveTimer = null;
      const target = _pendingSave;
      _pendingSave = null;
      // 백업 복원 중이면 메모리 값이 복원 전 것이라 방금 복원한 저장소를 덮어쓰지 않게 건너뛴다
      // (js/render_stats.js의 studyLog flush와 같은 이유 — 복원 직후 reload된다).
      if (!target || App.Backup?.restoreInProgress) return;
      _writeProgress(target.key, target.items);
    },

    /**
     * 저장된 진행 상태 불러오기
     * @param {string} fileName - 파일명
     * @param {Array} vocabulary - 단어 배열
     */
    loadProgress(fileName, vocabulary) {
      // 같은 목록을 곧바로 다시 불러오면 아직 안 쓴 마지막 판정이 빠진 저장본을 읽게 된다.
      DataStorage.flushPendingSave();
      const memKey = App.StorageKeys.mem(fileName);
      const saved = App.Storage.get(memKey);
      _unreadProgressKeys.delete(memKey);
      _detachedRecords.delete(memKey);
      if (!saved) {
        // 키는 저장소에 있는데 값만 못 읽었다(cold 키를 prefetch 없이 읽음) — 이대로 두면 다음 저장이 빈 기록으로 진짜 기록을 덮어쓴다.
        if (App.Storage.isCold(memKey) && App.Storage.peek(memKey) === undefined && App.Storage.keys().includes(memKey)) {
          _unreadProgressKeys.add(memKey);
          App.Storage.warn('badData', App.I18N.pick('이 리스트의 학습 기록을 아직 읽지 못해 저장을 잠시 막았어요(기록을 지키려는 것). 리스트를 다시 열어 주세요.',
            'The study progress for this list has not been read yet, so saving is paused to protect it. Please reopen the list.'));
        }
        return;
      }

      try {
        const savedData = JSON.parse(saved);

        // 기록마다 vocabulary.find()로 찾으면 항목 수 × 기록 수만큼 훑는다(O(n²) — 3만 개에서 1.5초,
        // 회화 옛 기록 폴백은 못 찾은 기록마다 전체를 다시 해시해 훨씬 느렸다). 번호·단어별 조회표를 한 번만
        // 만들어 쓴다. 같은 번호가 여러 개면 find()처럼 "처음 나온 것"이 이기도록 이미 있으면 덮지 않는다.
        const byNum = new Map();
        const byWord = new Map();   // 단어 → { arr: 같은 단어 항목들(등장 순), i: 아직 안 쓰인 첫 위치 후보 }
        vocabulary.forEach(v => {
          if (!byNum.has(v.num)) byNum.set(v.num, v);
          if (typeof v.word === 'string') {
            let e = byWord.get(v.word);
            if (!e) byWord.set(v.word, e = { arr: [], i: 0 });
            e.arr.push(v);
          }
        });
        // 옛 방식 num 조회표는 옛 기록이 실제로 나올 때만 만든다(대부분의 파일은 필요 없다).
        let legacyByNum = null;
        const findLegacy = (n) => {
          if (legacyByNum === null) {
            legacyByNum = new Map();
            for (let i = 0; i < vocabulary.length; i++) {
              const v = vocabulary[i];
              if (v.role === undefined || v.text === undefined) continue;
              const key = _dialogNumLegacy(i, v.role, v.text);
              if (!legacyByNum.has(key)) legacyByNum.set(key, v);
            }
          }
          return legacyByNum.get(n);
        };

        // 번호는 줄 순서로 매겨지므로 리스트 중간을 고치면 밀린다 — 단어가 든 기록은 단어로 먼저 짝짓는다.
        // ① 번호+단어가 둘 다 맞는 것을 모두 확정(같은 단어가 여럿이어도 제자리를 먼저 차지) → ② 번호는 달라도 단어가
        // 맞는 아직 안 쓰인 첫 항목 → ③ 단어 없는 옛 기록과 오타를 고친 정도로만 달라진 기록은 번호로(①②가 차지한 항목은 피한다).
        // 단어가 아예 다르면 붙이지 않는다 — 같은 이름의 다른 파일을 열면 한 번도 안 본 단어가 남의 기록을 물려받는다.
        savedData.forEach(d => {
          // 기존 저장 데이터 하위호환 처리 (eng/kor → word/meaning)
          if (d.eng && !d.word) d.word = d.eng;
          if (d.kor && !d.meaning) d.meaning = d.kor;
        });
        const claimed = new Set();
        const matched = new Array(savedData.length);
        savedData.forEach((d, k) => {
          if (typeof d.wd !== 'string') return;
          const it = byNum.get(d.n);
          if (it && it.word === d.wd && !claimed.has(it)) { claimed.add(it); matched[k] = it; }
        });
        savedData.forEach((d, k) => {
          if (matched[k] || typeof d.wd !== 'string') return;
          const e = byWord.get(d.wd);
          if (!e) return;
          while (e.i < e.arr.length && claimed.has(e.arr[e.i])) e.i++;
          if (e.i < e.arr.length) { claimed.add(e.arr[e.i]); matched[k] = e.arr[e.i]; }
        });

        const detached = [];
        savedData.forEach((d, k) => {
          let item = matched[k];
          if (!item) {
            item = byNum.get(d.n);
            if (item && claimed.has(item)) item = undefined;
            if (item && typeof d.wd === 'string' && typeof item.word === 'string' && !_isSameWordEdited(d.wd, item.word)) item = undefined;
            if (!item && typeof d.wd === 'string' && _hasProgress(d)) detached.push(d);
          }
          // 옛 회화 기록 호환: parseDialog()의 num 규칙이 "줄 위치+role+text" 해시에서
          // "role+text(+#등장횟수)" 해시로 바뀌었다. 위 조회로 못 찾았고 회화 배열이면 옛 방식 num을
          // 다시 계산해 비교하고, 매칭되면 적용 — 다음 saveLocal()이 새 num으로 다시 저장한다.
          if (!item && typeof d.n === 'string' && d.n.startsWith('sentence_')) {
            item = findLegacy(d.n);
          }
          if (item) {
            item.m = d.m;
            item.w = d.w;
            item.star = d.star || false;
            // 날짜 키가 아닌 값(ISO 시각 등)은 복습일 계산이 ''가 되어 영영 복습에 안 나온다.
            if (d.lastSeen) item.lastSeen = App.Time.toDateKey(d.lastSeen) || App.Time.localDateKey();
            if (d.interval) item.interval = d.interval;
            // 예전 저장 데이터엔 없는 필드 — 없으면(undefined) 안 건드려서 updateSRS()가 기본 계수로 시작한다.
            if (d.easeFactor !== undefined) item.easeFactor = d.easeFactor;
            if (d.wrongDates) item.wrongDates = d.wrongDates;
            // 누적 오답 칸이 없는 옛 기록: 날 수는 남은 wrongDates(최근 90일)로, 횟수는 그 이상으로 어림한다.
            // w > 0이면 적어도 하루는 틀렸으니 0일로 두지 않는다.
            if (d.wrongDayCount !== undefined) item.wrongDayCount = d.wrongDayCount;
            else item.wrongDayCount = (Array.isArray(d.wrongDates) ? d.wrongDates.length : 0) || (d.w > 0 ? 1 : 0);
            if (d.totalWrong !== undefined) item.totalWrong = d.totalWrong;
            else item.totalWrong = Math.max(d.w || 0, item.wrongDayCount);
            if (d.quizCount !== undefined) item.quizCount = d.quizCount;
            if (d.correctStreak !== undefined) item.correctStreak = d.correctStreak;
            if (d.totalCorrect !== undefined) item.totalCorrect = d.totalCorrect;
            if (d.isSafe !== undefined) item.isSafe = d.isSafe;
            // srsW(SRS 전용 오답 가중치)가 없는 옛 기록 중 SRS 판정을 받은 적 있는 것(lastSeen 있음)은
            // 그때 w를 SRS도 같이 썼으므로 한 번만 w 값을 옮긴다 — 다음 저장부터는 srsW가 따로 저장된다.
            if (d.srsW !== undefined) item.srsW = d.srsW;
            else if (d.lastSeen) item.srsW = d.w || 0;
            if (d.srsPrevInterval !== undefined) item.srsPrevInterval = d.srsPrevInterval;
            // isSafeManual(깜박이 안정권)/typingStuckCount(영작 버벅임, S키)/
            // readingStuckCount(독해 버벅임, S키·typingStuckCount와 별개) —
            // 셋 다 예전 저장 데이터엔 없는 필드라 undefined면 기본값을 그대로 둔다.
            if (d.isSafeManual !== undefined) item.isSafeManual = d.isSafeManual;
            if (d.typingStuckCount !== undefined) item.typingStuckCount = d.typingStuckCount;
            if (d.readingStuckCount !== undefined) item.readingStuckCount = d.readingStuckCount;
          }
        });
        if (detached.length) _detachedRecords.set(memKey, detached);
      } catch (e) {
        // 기록을 못 읽은 채로 이어 가면 다음 saveLocal()이 빈 기록으로 mem_ 키를 덮어써 학습 기록이 영영 사라진다.
        // 덮이기 전에 원본 문자열을 broken_ 키로 따로 남기고(데이터 관리 화면 "기타"에 보이고 백업에도 들어간다),
        // 사용자에게 한 번 알린다. broken_mem_ 이 아니라 mem_ 으로 시작하면 진행기록 키로 오인되므로 앞에 붙인다.
        console.error('진행 상태 로드 실패:', fileName, e);
        const keep = App.StorageKeys.brokenMem(fileName);
        if (App.Storage.get(keep, null) === null) App.Storage.set(keep, saved);
        const msg = App.I18N.pick('이 리스트의 학습 기록을 읽지 못해 빈 기록으로 시작합니다. 원본은 "' + keep + '"로 따로 보관했어요(데이터 관리 > 기타). 백업이 있다면 복원해 주세요.',
          'Could not read the study progress for this list, so it starts empty. The original was kept as "' + keep + '" (Data management > Other). Restore a backup if you have one.');
        App.Storage.warn('badData', msg);
      }
    },

    /**
     * saveList() — 현재 로드된 단어장(또는 회화 스크립트)을 "저장된 리스트"로 보관.
     *
     * 원문 텍스트가 아니라 파싱·검증이 끝난 word/meaning 배열을 JSON으로 저장한다(재로드 때 파싱 규칙
     * 변경에 영향받지 않음). 학습 이력은 mem_파일명 키에 따로 저장된다.
     * 회화가 로드되어 있으면(dialogFileName/dialogScript) dialog 항목, 아니면 vocabulary 항목(로드 시
     * 저장 데이터의 type 필드로 구분). 키는 App.StorageKeys.savedList(fileName)이고 목록용 이름/개수/종류는
     * listIndex에 같이 갱신한다(_putSavedList). 같은 이름이면 덮어쓴다(버전 관리 없음).
     *
     * @param {string} [customName] - 저장 이름. 생략하면 원본 파일명(getCurrentFileName / 회화면 getDialogFileName).
     *   같은 파일을 "영작독해용"/"회화용" 등 다른 이름으로 나눠 저장할 때 쓴다.
     * @returns {boolean} 저장할 게 없으면 false
     */
    saveList(customName) {
      const dialogFileName = App.State.getDialogFileName();
      const dialogScript = App.State.getDialogScript();
      const isDialog = !!dialogFileName && Array.isArray(dialogScript) && dialogScript.length > 0;

      const fileName = (typeof customName === 'string' && customName.trim())
        ? customName.trim()
        : (isDialog ? dialogFileName : App.State.getCurrentFileName());
      if (!fileName) return false;

      if (isDialog) {
        const listData = {
          type: 'dialog',
          dialog: dialogScript.map(v => ({
            num: v.num, role: v.role, text: v.text, translation: v.translation
          })),
          savedAt: new Date().toISOString()
        };
        _keepManualLang(fileName, listData);
        _putSavedList(fileName, listData);

        _writeProgress(App.StorageKeys.mem(fileName), dialogScript);

        return true;
      }

      const vocabulary = App.State.getVocabulary();
      if (!vocabulary || vocabulary.length === 0) return false;

      const listData = {
        type: 'vocab',
        // derivative/example/exampleTranslation(core/js/data_parser_common.js parseVocabulary()의
        // ③④번째 줄 필드)도 원문의 일부이므로 word/meaning과 동일하게 스냅샷에 포함한다 —
        // 안 넣으면 저장된 리스트를 다시 불러왔을 때 예문/파생어가 통째로 사라진다.
        words: vocabulary.map(v => ({
          num: v.num, word: v.word, meaning: v.meaning,
          derivative: v.derivative || '', example: v.example || '', exampleTranslation: v.exampleTranslation || ''
        })),
        savedAt: new Date().toISOString()
      };

      _keepManualLang(fileName, listData);
      _putSavedList(fileName, listData);

      // 학습 이력도 저장 이름 밑으로 스냅샷 떠 둔다. customName이 로드했던 파일명과 다르면 이력은
      // 여전히 mem_<원래 이름> 밑에만 있어서, 새 이름으로 loadSavedList 했을 때 이력이 없어 보인다.
      // saveLocal()과 같은 형식으로 mem_{fileName}에도 저장해 원문과 이력이 같은 이름 아래 붙게 한다.
      _writeProgress(App.StorageKeys.mem(fileName), vocabulary);

      return true;
    },

    /**
     * saveListFromItems() — 골라 둔 문장 배열로 "새 저장 리스트"를 만든다(검색 결과 북마크 → 새 리스트,
     * core/js/search_bookmark_common.js). saveList()와 달리 로드/활성 상태를 건드리지 않고 저장소에만 쓴다.
     * 문장 배열은 단어장(vocab) 형태(num/word/meaning + 선택 필드)다 — 회화 줄을 모은 경우도 원문/해석
     * 목록으로 저장한다(A/B 대화 흐름이 필요한 회화 리스트가 아님).
     *
     * ⚠️ 같은 이름의 옛 학습 기록(mem_이름)은 지운다. 기록은 문장 번호(num)로 짝지어지는데 덮어쓴 리스트의
     * 1..n은 옛 리스트와 다른 문장이라, 지우지 않으면 옛 맞힘/틀림/★가 엉뚱한 문장에 붙는다.
     *
     * @param {string} name
     * @param {Array<{word:string, meaning:string, derivative?:string, example?:string, exampleTranslation?:string}>} items
     * @returns {boolean} 이름이 비었거나 문장이 없으면 false
     */
    saveListFromItems(name, items) {
      const fileName = String(name == null ? '' : name).trim();
      if (!fileName || !Array.isArray(items) || items.length === 0) return false;

      const words = items
        .filter(v => v && String(v.word == null ? '' : v.word).trim())
        .map((v, i) => ({
          num: i + 1,
          word: String(v.word),
          meaning: String(v.meaning == null ? '' : v.meaning),
          derivative: String(v.derivative || ''),
          example: String(v.example || ''),
          exampleTranslation: String(v.exampleTranslation || '')
        }));
      if (words.length === 0) return false;

      _putSavedList(fileName, { type: 'vocab', words, savedAt: new Date().toISOString() });
      _dropPendingSave(App.StorageKeys.mem(fileName));   // 대기 중인 지연 저장이 지운 기록을 되살리지 않게
      App.Storage.del(App.StorageKeys.mem(fileName));
      return true;
    },

    /**
     * appendToList() — 저장된 단어장 리스트 뒤에 문장을 이어 붙인다(검색 결과 북마크 → 기존 리스트에 추가).
     * 이미 있는 문장(원문+뜻 동일)은 건너뛴다. 회화 리스트나 없는 리스트는 대상이 아니다 → null.
     *
     * 학습 기록(mem_이름)은 건드리지 않는다 — 새 문장은 기존 마지막 num 다음부터 매기므로 기존 기록이
     * 그대로 붙고, 새 문장은 처음부터 시작한다.
     *
     * ⚠️ 그 리스트가 지금 열려 있으면 메모리의 vocabulary에도 넣어야 한다. 저장소만 고치면 "현재 리스트
     * 저장" 때 옛 메모리가 저장소를 덮어써 방금 더한 문장이 사라진다. 재생 풀은 다음 재생 때 새로 만들도록
     * 초기화하되, 재생 중이면 그대로 둔다(진행 위치가 어긋난다).
     * @returns {{added:number, skipped:number, total:number, activeUpdated:boolean}|null}
     */
    appendToList(name, items) {
      const fileName = String(name == null ? '' : name).trim();
      if (!fileName || !Array.isArray(items) || items.length === 0) return null;
      const data = App.Storage.getJSON(App.StorageKeys.savedList(fileName), null);
      if (!data || data.type === 'dialog' || Array.isArray(data.dialog) || !Array.isArray(data.words)) return null;

      // 품사 도장은 떼고 비교한다 — 북마크 키(search_bookmark_common.js keyOf)와 같은 기준.
      const keyOf = v => String(v && v.word != null ? v.word : '').trim() + '\u0001' + App.PosStamp.strip(v && v.meaning).trim();
      const seen = new Set(data.words.map(keyOf));
      let maxNum = 0;
      data.words.forEach(w => { const n = Number(w.num); if (Number.isFinite(n) && n > maxNum) maxNum = n; });

      const added = [];
      let skipped = 0;
      items.forEach(v => {
        if (!v || !String(v.word == null ? '' : v.word).trim()) { skipped++; return; }
        const k = keyOf(v);
        if (seen.has(k)) { skipped++; return; }
        seen.add(k);
        added.push({
          num: ++maxNum,
          word: String(v.word),
          meaning: String(v.meaning == null ? '' : v.meaning),
          derivative: String(v.derivative || ''),
          example: String(v.example || ''),
          exampleTranslation: String(v.exampleTranslation || '')
        });
      });
      if (added.length === 0) return { added: 0, skipped, total: data.words.length, activeUpdated: false };

      _putSavedList(fileName, {
        ...data, type: 'vocab', words: data.words.concat(added), savedAt: new Date().toISOString()
      });

      let activeUpdated = false;
      const vocab = App.State.getVocabulary();
      if (App.State.getCurrentFileName() === fileName && Array.isArray(vocab)) {
        added.forEach(entry => vocab.push({
          ...entry,
          m: false, w: 0, star: false, lastSeen: null, interval: 1, wrongDates: [], totalWrong: 0, wrongDayCount: 0,
          quizCount: 0, correctStreak: 0, totalCorrect: 0, isSafe: false, isSafeManual: false,
          typingStuckCount: 0, readingStuckCount: 0
        }));
        App.State.setVocabulary(vocab);
        App.State.clearCache();
        const running = typeof App.State.getIsRunning === 'function' && App.State.getIsRunning();
        if (!running && typeof window.App.Engine.resetStudyShuffleAnchor === 'function') window.App.Engine.resetStudyShuffleAnchor();
        activeUpdated = true;
      }
      return { added: added.length, skipped, total: data.words.length + added.length, activeUpdated };
    },

    /**
     * getSavedLists() — 저장된 리스트 전체를 이름/저장일/단어수와 함께 반환.
     * vocab(words)/dialog(dialog) 두 타입을 모두 인식한다.
     * @returns {Array<{fileName:string, savedAt:string, count:number, type:string}>}
     */
    getSavedLists() {
      const keys = App.Storage.keys ? App.Storage.keys() : [];
      const result = [];
      const seenKeys = new Set();
      let needsIndex = false;
      const idx = _readListIndex();
      keys.forEach(k => {
        if (!k.startsWith(App.StorageKeys.SAVED_LIST_PREFIX)) return;
        seenKeys.add(k);
        const fileName = k.slice(App.StorageKeys.SAVED_LIST_PREFIX.length);

        // 본문이 메모리에 없으면(cold 저장소) 인덱스의 이름/개수를 쓴다. 인덱스에도 없으면 아직 못 읽은
        // 리스트라 일단 뺀다 — 아래에서 ensureListIndex()를 한 번 돌려 채운다.
        const raw = App.Storage.peek(k);   // 일부러 메모리만 본다 — get으로 읽으면 "cold 키를 동기로 읽었다" 경고가 매번 오인으로 뜬다
        if (typeof raw !== 'string') {
          const m = idx[fileName];
          if (m) result.push({ fileName, savedAt: m.savedAt, count: m.count, type: m.type, lang: _langStale(m) ? undefined : m.lang });
          if (_langStale(m)) needsIndex = true;   // 인덱스에 없거나, 언어 칩용 lang이 아직 없는 옛 항목 — 백그라운드로 채운다
          return;
        }
        // 메뉴를 열 때마다 모든 저장 리스트를 통째로 JSON 해석하면 리스트가 수십 MB로 쌓일 때 느려진다.
        // 이 목록에 필요한 건 이름/저장일/개수/종류뿐이라, 저장된 문자열이 지난번과 똑같으면(=바뀐 게
        // 없으면) 지난번에 뽑아 둔 값을 그대로 쓴다. 문자열이 하나라도 다르면 다시 해석하므로
        // 덮어쓰기/삭제/추가 뒤에 낡은 개수가 남는 일은 없다.
        let cached = _savedListMetaCache.get(k);
        if (!cached || cached.raw !== raw) {
          let meta = null;
          try {
            meta = _metaOfListData(JSON.parse(raw));
          } catch { /* 깨진 항목은 목록에서 빼되, 아래에서 한 번 알린다 */ }
          cached = { raw, meta };
          _savedListMetaCache.set(k, cached);
        }
        if (!cached.meta) {
          // 말없이 빠지면 사용자는 리스트가 사라진 줄 안다. 원본은 저장소에 그대로 있다(백업·데이터 관리에서 보인다).
          if (!_unreadableListWarned.has(k)) {
            _unreadableListWarned.add(k);
            App.Storage.warn('badData', App.I18N.pick('저장된 리스트 "' + fileName + '"을(를) 읽을 수 없어 목록에서 뺐어요. 원본은 지우지 않았으니 백업이 있다면 복원해 주세요.',
              'The saved list "' + fileName + '" could not be read, so it is hidden from the list. The original was not deleted; restore a backup if you have one.'));
          }
          return;
        }
        result.push({ fileName, savedAt: cached.meta.savedAt, count: cached.meta.count, type: cached.meta.type, lang: cached.meta.lang });
        if (_langStale(idx[fileName])) needsIndex = true;   // 본문은 읽혔지만 인덱스에 lang이 없다 — 인덱스도 채워 둔다
      });
      // 지워진 리스트의 캐시가 남아 메모리를 잡지 않게 정리한다.
      for (const k of Array.from(_savedListMetaCache.keys())) {
        if (!seenKeys.has(k)) _savedListMetaCache.delete(k);
      }
      // 인덱스에 없는 리스트가 있으면 백그라운드로 채우고, 끝나면 목록 화면을 다시 그린다.
      if (needsIndex && typeof App.Storage.getJSONAsync === 'function') {
        DataStorage.ensureListIndex().then((changed) => {
          const render = changed && App.UI && App.UI.renderSavedListsUI;
          if (typeof render === 'function') render();
        });
      }
      // 최근 저장한 것이 위로 오도록 정렬
      result.sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
      return result;
    },

    /**
     * loadSavedList(fileName) — 저장된 리스트를 불러와 현재 vocabulary(또는
     * 회화면 dialogScript)로 세팅. js/data_unified.js의 Loader.loadVocabulary()/loadDialog()와
     * 동일한 후처리(진행상태 복원, 인덱스 초기화, 캐시 초기화)를 그대로 탄다.
     * @param {string} fileName
     * @returns {boolean} 성공 여부
     */
    loadSavedList(fileName) {
      const data = App.Storage.getJSON(App.StorageKeys.savedList(fileName), null);
      if (!data) return false;

      // 회화로 저장된 데이터는 words가 아니라 dialog 배열을 갖는다 —
      // type/dialog 여부로 분기해 dialogScript로 복원한다.
      const isDialog = data.type === 'dialog' || Array.isArray(data.dialog);
      if (isDialog) {
        if (!Array.isArray(data.dialog)) return false;
        _releaseOpenList();

        const dialogScript = data.dialog.map(d => ({
          num: d.num,
          role: d.role,
          text: d.text,
          translation: d.translation,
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
        }));

        const detectedDialogLang = _savedListLang(data,
          dialogScript.map(d => d.text).filter(Boolean)
        );
        _autoSwitchStudyLang(detectedDialogLang);

        App.State.setDialogFileName(fileName);
        DataStorage.loadProgress(fileName, dialogScript);

        App.State.setDialogScript(dialogScript);
        App.State.setCurrentIndex(0);
        if (typeof window.App.Engine.resetStudyShuffleAnchor === 'function') window.App.Engine.resetStudyShuffleAnchor();

        App.State.setVocabulary([]);
        App.State.setCurrentFileName('');
        App.State.clearCache();

        // 모드 값만 바꾸면 아래 버튼 줄·전체화면 모드 버튼이 옛 탭에 남는다(loadDialog()와 같은 입구).
        App.Engine.selectMode('dialog');

        return true;
      }

      if (!Array.isArray(data.words)) return false;
      _releaseOpenList();

      const vocabulary = data.words.map(w => ({
        num: w.num,
        word: w.word,
        meaning: w.meaning,
        // 예전에 저장된 리스트(derivative/example 필드 도입 전)는 undefined이므로
        // 빈 문자열로 정규화 — parseVocabulary()가 만드는 항목과 형태를 맞춘다.
        derivative: w.derivative || '',
        example: w.example || '',
        exampleTranslation: w.exampleTranslation || '',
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
        isSafeManual: false,
        typingStuckCount: 0, // ✍️ 영작 타이핑 연습 모드 "버벅임" 카운트 — loadProgress()가 저장된 값이 있으면 덮어씀
        readingStuckCount: 0 // 📖 독해 타이핑 연습 모드 "버벅임" 카운트 — loadProgress()가 저장된 값이 있으면 덮어씀
      }));

      // 🌐 학습 언어 자동 감지/전환 — 저장된 리스트는 이미 word가 분리되어
      // 있으므로(_extractVocabWordCandidates 같은 재파싱 없이) word 필드를
      // 그대로 감지에 사용한다.
      const detectedSavedLang = _savedListLang(data,
        vocabulary.map(v => v.word).filter(Boolean)
      );
      _autoSwitchStudyLang(detectedSavedLang);

      App.State.setCurrentFileName(fileName);
      DataStorage.loadProgress(fileName, vocabulary);

      App.State.setVocabulary(vocabulary);
      App.State.setCurrentIndex(0);
      if (typeof window.App.Engine.resetStudyShuffleAnchor === 'function') window.App.Engine.resetStudyShuffleAnchor();
      // 🔀 저장된 리스트를 불러와도 랜덤재생은 항상 꺼진 상태로 시작한다.
      App.Settings.set('studyShuffle', false);
      if (typeof window.App.UI.uiUpdateStudyShuffleChip === 'function') window.App.UI.uiUpdateStudyShuffleChip(false);
      App.State.setDialogScript([]);
      App.State.setDialogFileName('');
      App.State.clearCache();
      _leaveDialogTab();

      return true;
    },

    /**
     * getSavedListItems(fileName) — 저장된 리스트의 원본 항목 배열을 읽기만 한다(활성 vocabulary/dialogScript도,
     * mem_ 학습 기록 합치기도 없음). loadSavedList()는 그 리스트로 전환하는 부수효과가 있어 통합검색의
     * 미리보기 용도로 못 쓰므로 순수 조회 전용으로 따로 둔다.
     * @param {string} fileName
     * @returns {{type: 'vocab'|'dialog', items: Array}|null}
     */
    getSavedListItems(fileName) {
      return _itemsOfListData(App.Storage.getJSON(App.StorageKeys.savedList(fileName), null));
    },

    /**
     * deleteList(fileName) — 저장된 리스트와 학습 이력을 함께 삭제한다.
     * 'savedList_'(원문)와 'mem_'(이력) 두 키만 지우면 그 리스트의 데이터가 전부 제거된다(같은 이름이 한 항목).
     * @param {string} fileName
     */
    deleteList(fileName) {
      // 열려 있는 리스트를 지우면 메모리 단어장도 비운다 — 남겨 두면 계속 공부할 때 mem_<이름>이 다시 생겨 리스트 없는 기록이 되고,
      // 나중에 같은 이름의 리스트가 그 기록을 물려받는다.
      const State = App.State;
      const isOpen = fileName === State.getCurrentFileName() || fileName === State.getDialogFileName();
      if (isOpen) {
        _releaseOpenList();
        // 재생했던 풀에 화면이 붙들려 있으면 지운 단어가 카드에 남아 ◀▶로 계속 넘겨진다.
        if (typeof App.Engine.resetStudyShuffleAnchor === 'function') App.Engine.resetStudyShuffleAnchor();
        State.setVocabulary([]);
        State.setDialogScript([]);
        State.setCurrentFileName('');
        State.setDialogFileName('');
        State.setCurrentIndex(0);
        State.clearCache();
      }
      _dropPendingSave(App.StorageKeys.mem(fileName));   // 대기 중인 지연 저장이 삭제한 리스트를 되살리지 않게
      _dropSavedList(fileName);
      App.Storage.del(App.StorageKeys.mem(fileName));
      if (isOpen && typeof App.UI?.updateDisplay === 'function') App.UI.updateDisplay();
    },

    /**
     * setListLang() — 고른 리스트들의 언어를 사용자가 지정한다(내 리스트의 "언어 지정"). lang이 null이면 지정을 풀어
     * 자동 감지로 되돌린다. 지정값은 리스트 본문(langSet)에 같이 저장돼 인덱스가 다시 만들어져도 남는다.
     * 저장일·학습기록은 건드리지 않는다. @returns {Promise<number>} 바꾼 리스트 수
     */
    async setListLang(names, lang) {
      if (lang && !App.StudyLang.isKnownLang(lang)) return 0;
      let n = 0;
      for (const name of names || []) {
        const data = await App.Storage.getJSONAsync(App.StorageKeys.savedList(name), null);
        if (!_metaOfListData(data)) continue;
        if (lang) data.langSet = lang; else delete data.langSet;
        _putSavedList(name, data);
        n++;
      }
      return n;
    },

    // ── 비동기 입구 ──
    // 저장소가 hot/cold로 나뉘면 리스트 본문/진행기록은 메모리에 없다. 아래 함수들이 입구에서 필요한 cold 키를
    // 미리 올려(prefetch) 두면, 안쪽의 동기 로직(loadSavedList/loadProgress/...)은 그대로 쓸 수 있다.
    // UI·파일 불러오기 같은 "사용자 동작" 경로는 반드시 이쪽을 부른다(동기판을 직접 부르면 값이 없는 것처럼 동작).
    prefetchProgress(fileName) {
      const n = String(fileName);
      return App.Storage.prefetch([App.StorageKeys.mem(n), App.StorageKeys.mem(n.replace('.txt', ''))]);
    },
    async loadSavedListAsync(fileName) {
      await App.Storage.prefetch([App.StorageKeys.savedList(fileName), App.StorageKeys.mem(fileName)]);
      return DataStorage.loadSavedList(fileName);
    },
    async appendToListAsync(name, items) {
      await App.Storage.prefetch([App.StorageKeys.savedList(String(name == null ? '' : name).trim())]);
      return DataStorage.appendToList(name, items);
    },
    async getSavedListItemsAsync(fileName) {
      return _itemsOfListData(await App.Storage.getJSONAsync(App.StorageKeys.savedList(fileName), null));
    },

    /**
     * 인덱스에 없는 저장 리스트의 본문을 하나씩 읽어 인덱스를 채운다(옛 데이터 첫 실행, 백업 복원 직후 등).
     * 이미 도는 중이면 그 작업을 그대로 기다린다. 채운 게 있으면 true.
     */
    ensureListIndex() {
      if (_indexRebuilding) return _indexRebuilding;
      _indexRebuilding = (async () => {
        try {
          await App.Storage.ready;
          const idx = _readListIndex();
          // 인덱스에 없는 리스트 + lang이 없거나 옛 감지 규칙(langV)으로 계산된 인덱스 항목(언어 칩 백필). lang은 한 번 채우면 저장돼 다시 안 읽는다.
          const missing = App.Storage.keys()
            .filter(k => k.startsWith(App.StorageKeys.SAVED_LIST_PREFIX)
              && _langStale(idx[k.slice(App.StorageKeys.SAVED_LIST_PREFIX.length)]));
          if (missing.length === 0) return false;
          const filled = {};
          for (const k of missing) {
            const meta = _metaOfListData(await App.Storage.getJSONAsync(k, null));
            if (meta) filled[k.slice(App.StorageKeys.SAVED_LIST_PREFIX.length)] = meta;
          }
          if (Object.keys(filled).length === 0) return false;
          // 읽는 동안 저장·삭제가 인덱스를 바꿨을 수 있어, 쓰기 직전에 다시 읽어 lang이 아직 빈 항목만 채운다.
          const cur = _readListIndex();
          const liveKeys = new Set(App.Storage.keys());
          let changed = false;
          for (const name of Object.keys(filled)) {
            if (!liveKeys.has(App.StorageKeys.savedList(name))) continue;   // 그 사이 삭제된 리스트
            if (_langStale(cur[name])) { cur[name] = filled[name]; changed = true; }
          }
          if (changed) App.Storage.setJSON(LIST_INDEX_KEY, cur);
          return changed;
        } catch (e) {
          console.warn('[data_storage.js] 리스트 인덱스 재구성 실패', e);
          return false;
        } finally {
          _indexRebuilding = null;
        }
      })();
      return _indexRebuilding;
    }
    // 전체 백업/복원은 js/backup_restore.js의 backupAllData()/restoreAllData()가 맡는다.
  };

  App.DataStorage = Object.assign({ autoSwitchStudyLang: _autoSwitchStudyLang, stopPlaybackIfRunning: _stopPlaybackIfRunning, releaseOpenList: _releaseOpenList, leaveDialogTab: _leaveDialogTab }, DataStorage);
})();
