/* =========================================================
 * App State Management
 * 전역 변수 대신 State 객체 패턴을 사용한다. 상태 읽기/쓰기는 모두 App.State.getX()/setX()를
 * 거친다(vocabulary, currentIndex 같은 bare 전역 별명은 두지 않는다).
 * ========================================================= */

(() => {
  'use strict';

  const W = window;
  const App = W.App = W.App || {};
  // ============================================
  // 📦 State 초기화
  // ============================================
  const createInitialState = () => ({
    // 📚 단어장 데이터
    vocabulary: [],
    currentIndex: 0,
    currentPool: [],
    currentFileName: '',

    // 🏃 실행 상태
    isRunning: false,
    autoTimer: null,
    currentMode: 'study',

    // ✍️ 퀴즈 관련
    quizPool: [],
    quizHistory: [],
// ⚠️ 여기서 Storage.getJSON()을 바로 호출하지 않는다: Storage는 IndexedDB 기반이라 로드가 비동기(Storage.ready)이고
// 이 파일은 그보다 먼저 실행된다. 그때 읽으면 캐시가 비어 항상 [] 인데, 이후 addTotalQuizHistory()가 그 위에
// push해 저장하면 IndexedDB의 이전 기록을 통째로 덮어써 지운다. 빈 값으로 시작하고 Storage.ready 이후
// (js/settings_restore_mobile.js)에 hydrateFromStorage()로 실제 값을 채운다.
    totalQuizHistory: {},

    // 📊 학습 로그 (위와 동일한 이유로 hydrateFromStorage()에서 채움)
    studyLog: {},

    // 💬 회화 모드
    dialogScript: [],
    dialogFileName: '',

    // 💡 캐싱
    cache: {},
    currentSettingsHash: ''
  });

  // ============================================
  // ⚙️ Settings 초기화
  // ============================================
  const createInitialSettings = () => ({
    // 학습 설정
    speed: 2.0,
    fontSize: 48,
    meaningFontSize: 34, // ✍️ 해석(cardMeaning) 전용 글자 크기 — 원문 크기의 비율이 아닌 독립 값
    // 🔤 원문(cardWord) 글자 굵기 500/600/700. 기본은 600(보통) — 700(굵게)이면 장문독해처럼
    // 문장이 길 때 굵은 글씨 + 좁은 자간이 겹쳐 빽빽해 보인다.
    wordFontWeight: 600,
    // 🔀 깜박이(study) 랜덤재생(js/engine_run.js 참고). 파일/리스트를 새로
    // 불러오면 항상 false로 리셋된다(js/data_unified.js, js/data_storage.js).
    studyShuffle: false,
    autoSpeak: true,
    // 🃏 깜박이(study, readingMode==='off') 카드 공개 방식. 기본(off)은 단어/뜻을
    // 항상 동시에 보여준다. wordFirst/meaningFirst는 한쪽을 먼저 보여주고
    // 재생속도(speed)의 절반 뒤에 나머지를 마저 보여준다. mixed는 카드마다 그 둘 중
    // 하나를 무작위로 고른다. js/render_stats.js의 updateDisplay() 참고.
    studyRevealMode: 'off',
    // 🃏 깜박이 자동 재생에서 단어 뒤에 이어 읽을 줄: word(단어만) / derivative / example / both.
    // autoSpeak가 켜져 있을 때만, 카드에 그 줄이 보일 때만 읽는다(js/engine_run.js playNext).
    studyAutoRead: 'word',
    // 🙈 원단어 블라인드: 깜박이에서 원단어·뜻을 그리지도 읽지도 않고, studyAutoRead로 고른 파생어·예문만
    // 보이고 읽는다(word면 둘 다). 그 줄이 없는 카드는 건너뛴다. 공개 방식이 동시 표시일 때만(js/render_stats.js studyBlindKinds).
    studyBlind: false,
    // 🏷️ 카드 뜻 앞에 품사 꼬리표(도장 있는 리스트만, core/js/pos_stamp_common.js label). 헤더 ⋯ 펼침 줄 버튼으로 켠다.
    showPosTag: false,
    // 📝 카드 파생어·예문 줄을 늘 펼쳐 둘지. 꺼져 있으면 「파생어」「예문」 표시만 두고 누를 때 펼치며 읽는다
    // (떠올려 보고 확인하는 용도, js/render_stats.js _setCardExtra). 헤더 ⋯ 펼침 줄 버튼으로 켠다.
    showCardExtra: false,
    // 📘 카드의 단어를 누르면 학습 언어의 네이버 사전을 말풍선으로 띄운다(js/dict_bubble.js). 인터넷이 필요해 기본은 꺼 둔다.
    dictBubble: false,
    // 말풍선에서 사전 위쪽을 가리는 높이(px), 언어별 {en: 120, …}. 없는 언어는 기본값.
    dictBubbleCrop: {},
    // ✍️ 독해모드(eng-kor/kor-eng)·영작 타이핑연습모드(kor-eng-type) 전용 소리 on/off.
    // 깜박이(study) 모드의 autoSpeak와는 별개 설정 — 깜박이에서 자동발음을 꺼도
    // 독해/영작모드 소리에는 영향이 없고, 이 값만 독해/영작모드의 TTS 재생 여부를 결정한다.
    readingAutoSpeak: true,

    // 🔊 TTS 속도/피치(슬라이더 #ttsRate/#ttsPitch와의 동기화는 js/settings_persist.js BOUND_IDS).
    ttsRate: 1,
    ttsPitch: 1,

    // 📍 단어 범위(#startIdx/#endIdx, index.html 기본값과 동일) — js/ui_handlers.js의
    // applyRange()가 이 값을 쓰며, core/js의 srs_common.js 등이 여기서 읽는다.
    startIdx: 1,
    endIdx: 300,

    // 퀴즈 설정
    quizCount: 20,
    quizDelay: 1.0,
    quizHint: true,
    quizShuffle: true,
    quizShowElapsed: true, // 객관식·OX 퀴즈 중 경과 시간을 카드 왼쪽 위에 보일지(끄는 건 화면만, 측정은 계속)
    quizDirection: 'wordToMeaning',
    // 답 방식: 'choice'(4지선다) | 'typing'(직접 입력 주관식, core/js/quiz_judge_common.js가 판정) |
    // 'ox'(짝을 보여주고 맞다/아니다 고르기 — 필터와 무관하게 선택 가능, 오답 칸·퀴즈 기록은 다른 방식과 같고 SRS 판정만 안 거침)
    quizAnswerMode: 'choice',
    // OX 전용: 가짜 짝 비율(%, 10~90), 제한시간(초, 0=끔), 오답 뒤 정답을 보여주는 시간(초)
    oxFakeRatio: 50,
    oxTimeLimit: 0,
    oxWrongSec: 1.2,
    // 객관식·OX 최고 기록 비교 기준의 목표 정답률(%, 10~100). 이 이상 맞힌 판만 최고 기록 후보가 된다.
    quizTargetRate: 90,
    // 분할 라운드 모드(퀴즈 한정): 켜면 리스트별 라운드 크기·진행 위치대로 범위·문제 수가 자동으로 정해진다(core/js/split_round_common.js).
    splitRoundOn: false,
    // 분할 라운드를 맨 뒤 번호부터 거꾸로 진행(리스트마다 거꾸로 위치를 따로 기억)
    splitRoundReverse: false,
    // 깜박이 분할 라운드: 위 퀴즈용과 따로 켜고 위치도 따로 기억한다(App.StudyRounds, 범위 팝업에서 설정).
    studyRoundOn: false,
    studyRoundReverse: false,
    // 주관식에서 뜻이 여러 개일 때: 'first'(첫 뜻만) | 'all'(전부 쓰기)
    quizMultiMeaning: 'first',

    // 필터 설정
    unmem: false,
    star: false,
    safe: false,
    // 🔴 오답(w>0) 단어만 보는 전용 필터. star/safe와 마찬가지로 자기 이름의 기준 하나만 본다.
    wrongOnly: false,
    // ⭐ 깜박이 "외웠음"(m) 표시한 단어만 — 안정권(safe, SRS 판정으로만 생김)과는 별개.
    memOnly: false,
    // ⭐ 외운 단어 빼기 — 다른 필터 결과에서 m인 단어를 뺀다(AND, core/js/srs_common.js getFiltered).
    memExclude: false,
    // 품사별 모아 보기 — 'all' | 'noun' | 'verb' | 'adj' | 'adv'(도장 4묶음, core/js/pos_stamp_common.js). 도장 없는 단어는 빠진다.
    // SRS 모드에는 적용하지 않는다(복습 일정은 품사와 무관하게 밀린 것 전부가 기준).
    posFilter: 'all',
    typingStuck: false, // ✍️ 영작 타이핑 연습 전용 필터 — S키로 표시한 "버벅인 문장"(typingStuckCount)만 보기
    readingStuck: false, // 📖 독해 타이핑 연습 전용 필터 — S키로 표시한 "버벅인 문장"(readingStuckCount)만 보기. typingStuck과는 완전히 별개 필드를 본다.

    // 💬 회화(dialog) 전용 필터 — ★ 표시한 문장만 순서대로 보기(스킵 방식,
    // dialogScript 배열 자체는 안 건드림 — js/dialog_review.js의
    // findDialogIndex/findValidDialogIndex 참고).
    dialogStarOnly: false,

    // 💬 회화 전용 소리 on/off. 깜박이의 autoSpeak, 독해/영작의 readingAutoSpeak와
    // 완전히 별개 — 모드별로 독립 판단한다는 이 프로젝트 원칙을 그대로 따른다.
    // 회화 설정 팝업의 "필터" 그룹("컴퓨터 턴 자동 발음")에서 토글한다.
    dialogAutoSpeak: true,

    // ✍️/📖 타이핑 연습 모드(kor-eng-type)의 방향. 'kor-eng'(해석 보고 영어 타이핑
    // = 영작) 또는 'eng-kor'(영어 보고 해석 타이핑 = 독해).
    // readingMode 자체(eng-kor/kor-eng/kor-eng-type)와는 다른 값이니 혼동 주의 —
    // 이건 오직 kor-eng-type일 때만 참조되는 하위 방향 설정이다.
    typingPracticeDirection: 'kor-eng',

    // 🎛 하위 모드 입력칸 값(키 = index.html 요소 id). 엔진은 화면 대신 여기를 읽고, 화면과의 양방향
    // 동기화는 js/settings_persist.js BOUND_IDS가 맡는다. 형식은 아래 SETTING_NORMALIZERS가 정한다.
    // ⚠️ 기본값은 index.html 기본값과 같아야 한다(저장값이 없는 첫 실행).
    readingMode: 'off',
    thinkTime: 7,
    answerTime: 3,
    thinkTimeCustomInput: null,
    answerTimeCustomInput: null,
    dialogRoleA: 'A',
    dialogRoleB: 'B',
    dialogCompSpeed: 3,
    dialogUserSpeed: 3,
    dialogRevealWait: 1.5,
    dialogViewComp: 'both',
    dialogViewUser: 'both',
    dialogAutoLength: true,
    shadowingMode: false,
    shadowMyTime: 3,
    shadowRate: 1,
    shadowLoop: false,
    shadowLoopCount: 2,
    segAutoAdvance: true,

    // 색상 필터
    colorLearning: false,
    colorWrong: false,
    colorSafe: false,

    // 오답 설정
    wrongRevive: false,
    wrongDays: 7,

    // SRS 설정
    // ⚠️ 이름은 "~Only"지만 동작은 "포함"이다(화면 라벨과 같다). 저장된 설정/백업에 이 키 이름이 들어 있어
    // 바꾸면 기존 사용자 설정이 조용히 초기화되므로 이름은 그대로 두고 뜻만 적는다.
    //  - srsNewOnly: 아직 한 번도 안 본 새 단어(lastSeen 없음)를 SRS 풀에 "포함"할지(라벨 "새 단어 포함").
    //  - srsHardOnly: SRS에서 자주 틀린 단어(srsW>=3)를 복습 시기가 안 됐어도 풀에 "포함"할지(라벨 "자주 틀린 단어는 항상 포함").
    srsNewOnly: true,
    srsHardOnly: false,
    easeMode: 2.5,
    // 틀린 뒤 복귀 비율(설정 화면 "실패 시 감소"): 0 = 처음부터, 0.3, 0.5 — core/js/srs_common.js updateSRS 참고.
    lapseMode: 0.3,
    // 하루에 새로 들일 새 단어 수 상한("오늘 복습 퀴즈"가 복습 단어 다음 남는 자리에 채우는 몫) — core/js/srs_common.js getSRSReviewPool.
    srsNewPerDay: 10,

    // SRS 마스터 스위치 — 켜면 단어 퀴즈의 답이 SRS 판정을 받는다(core/js/srs_common.js 머리말).
    // IndexedDB 저장이라 Storage.ready 전엔 항상 빈 값이며 hydrateFromStorage()가 채운다.
    srsEnabled: false
  });

  // 화면 입력칸(문자열)·옛 저장값(문자열)·코드 어디서 들어와도 같은 형식이 되게 setSetting/updateSettings 입구에서 맞춘다.
  // 숫자칸의 빈칸·잘못된 값은 null로 둔다 — 대체값(0초, 3초, 1.0배 등)은 읽는 쪽마다 달라 거기서 정한다.
  const _num = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (v === null || v === undefined || String(v).trim() === '') return null;
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  };
  const _int = (v) => { const n = _num(v); return n === null ? null : Math.trunc(n); };
  const _numOrCustom = (v) => (v === 'custom' ? 'custom' : _num(v));
  const _bool01 = (v) => (typeof v === 'boolean' ? v : String(v) !== '0');   // <select> '1'/'0'
  const SETTING_NORMALIZERS = {
    thinkTime: _numOrCustom, answerTime: _numOrCustom,
    thinkTimeCustomInput: _num, answerTimeCustomInput: _num,
    dialogCompSpeed: _num, dialogUserSpeed: _num, dialogRevealWait: _num,
    dialogAutoLength: _bool01,
    ttsRate: _num, ttsPitch: _num,
    shadowMyTime: _num, shadowRate: _num, shadowLoopCount: _int
  };
  const _normalize = (key, v) => (SETTING_NORMALIZERS[key] ? SETTING_NORMALIZERS[key](v) : v);

  // ============================================
  // 🎯 State 객체 (Private)
  // ============================================
  let _state = createInitialState();
  let _settings = createInitialSettings();
  // Storage.ready(IndexedDB 최초 로드)가 끝나기 전에는 totalQuizHistory/studyLog를
  // Storage에 쓰지 않는다. _state는 매 부팅 시 빈 값에서 시작하므로, hydrate 전에
  // 쌓인 값은 이번 부팅의 "증분"뿐이다 — 지금 디스크에 쓰면 뒤이어 도는
  // hydrateFromStorage()가 기존 저장 이력과 병합하기 전에, 이 증분만 있는 값이
  // Storage._pendingWrites 재적용 단계에서 기존 전체 이력을 덮어써 지운다.
  let _hydrated = false;
  // hydrate 병합 중 예상 못 한 오류가 난 기록 키 — 이번 실행 동안 저장하지 않는다. 쓰면 옛 기록 전체를
  // 이번 실행분으로 덮어쓰므로, 원본을 그대로 두고 다음 실행에 다시 합치게 한다.
  const _writeBlocked = {};
  const _canWrite = (key) => _hydrated && !_writeBlocked[key];

  // totalQuizHistory = { 'YYYY-MM-DD': { c: 맞은 수, t: 푼 수 } }. 유일한 소비처(js/render_stats.js updateStats)가
  // 최근 30일 정답률만 계산하므로 문제별 기록은 남기지 않는다 — 문제당 저장·집계 비용이 기록량과 무관하다.
  // 30일 창보다 살짝 여유를 둬 37일(≈30일+1주)까지만 보관한다.
  const QUIZ_HISTORY_RETENTION_DAYS = 37;
  const _dayCount = (v) => (typeof v === 'number' && isFinite(v) && v > 0 ? Math.floor(v) : 0);
  // 옛 모양(문제별 배열 [{date, ok}])과 새 모양(날짜별 카운트)을 모두 받아 새 모양으로 합친다.
  // 날짜를 못 읽는 항목은 30일 창에도 안 들므로 버린다. 37일 넘은 날짜도 여기서 정리한다.
  const _toDailyCounts = (...sources) => {
    const T = window.App.Time;
    const today = T.localDateKey();
    const out = {};
    const add = (key, c, t) => {
      if (!key || T.daysBetween(key, today) > QUIZ_HISTORY_RETENTION_DAYS) return;
      const d = out[key] || (out[key] = { c: 0, t: 0 });
      d.c += c; d.t += t;
    };
    sources.forEach((src) => {
      if (Array.isArray(src)) {
        src.forEach((h) => add(T.toDateKey(h && h.date), h && h.ok ? 1 : 0, 1));
      } else if (src && typeof src === 'object') {
        Object.keys(src).forEach((k) => {
          const v = src[k];
          const t = _dayCount(v && v.t);
          add(T.toDateKey(k), Math.min(_dayCount(v && v.c), t), t);
        });
      }
    });
    return out;
  };

// ============================================
// 📖 Public API - State Getters
// get/set은 _state의 모든 필드에 1:1 대칭으로 제공된다. 일부(getAutoTimer/setAutoTimer, resetState,
// resetSettings 등)는 지금 호출처가 없지만 이벤트 시스템(on/off/emit)처럼 API 형태를 유지하는 것이라
// 죽은 코드로 보고 제거하지 않는다.
// ============================================
  App.State = {
    // 전체 상태 접근 (읽기 전용)
    get: () => ({ ..._state }),

    // 개별 속성 접근
    getVocabulary: () => _state.vocabulary,
    getCurrentIndex: () => _state.currentIndex,
    getCurrentPool: () => _state.currentPool,
    getCurrentFileName: () => _state.currentFileName,
    getIsRunning: () => _state.isRunning,
    getAutoTimer: () => _state.autoTimer,
    getCurrentMode: () => _state.currentMode,
    getQuizPool: () => _state.quizPool,
    getQuizHistory: () => _state.quizHistory,
    getTotalQuizHistory: () => _state.totalQuizHistory,
    getStudyLog: () => _state.studyLog,
    getDialogScript: () => _state.dialogScript,
    getDialogFileName: () => _state.dialogFileName,
    getCache: () => _state.cache,
    getCurrentSettingsHash: () => _state.currentSettingsHash,

    // 설정 접근
    getSettings: () => ({ ..._settings }),
    getSetting: (key) => _settings[key],
    // 저장값·화면과 무관한 설정 기본값(index.html 기본값과 같다). 직접입력 칸을 채울 근거가 아직 없을 때 쓴다.
    getSettingDefault: (key) => createInitialSettings()[key],

    // SRS 마스터 스위치
    getSrsEnabled: () => _settings.srsEnabled,
    setSrsEnabled: (v) => {
      _settings.srsEnabled = v;
      App.Storage.set(App.StorageKeys.SRS_ENABLED, v);
      App.State.emit('setting:changed', { key: 'srsEnabled', value: v });
    },

    // ============================================
    // ✏️ State Setters (Controlled Updates)
    // ============================================
    setVocabulary: (value) => {
      _state.vocabulary = value;
      App.State.emit('vocabulary:changed', value);
    },

    setCurrentIndex: (value) => {
      _state.currentIndex = value;
      App.State.emit('index:changed', value);
    },

    setCurrentPool: (value) => {
      _state.currentPool = value;
    },

    setCurrentFileName: (value) => {
      _state.currentFileName = value;
    },

    setIsRunning: (value) => {
      _state.isRunning = value;
      App.State.emit('running:changed', value);
    },

    setAutoTimer: (value) => {
      _state.autoTimer = value;
    },

    setCurrentMode: (value) => {
      const oldMode = _state.currentMode;
      _state.currentMode = value;
      App.State.emit('mode:changed', { old: oldMode, new: value });
    },

    setQuizPool: (value) => {
      _state.quizPool = value;
    },

    setQuizHistory: (value) => {
      _state.quizHistory = value;
    },

    addQuizHistory: (item) => {
      _state.quizHistory.push(item);
    },

    setTotalQuizHistory: (value) => {
      _state.totalQuizHistory = _toDailyCounts(value);
      if (!_canWrite(App.StorageKeys.TOTAL_QUIZ_HISTORY)) return;
      App.Storage.setJSON(App.StorageKeys.TOTAL_QUIZ_HISTORY, _state.totalQuizHistory);
    },

    // item = { ok, date }: 오늘 칸의 푼 수·맞은 수만 올린다.
    addTotalQuizHistory: (item) => {
      const key = window.App.Time.toDateKey(item && item.date) || window.App.Time.localDateKey();
      const d = _state.totalQuizHistory[key] || (_state.totalQuizHistory[key] = { c: 0, t: 0 });
      d.t++;
      if (item && item.ok) d.c++;
      if (!_canWrite(App.StorageKeys.TOTAL_QUIZ_HISTORY)) return;
      App.Storage.setJSON(App.StorageKeys.TOTAL_QUIZ_HISTORY, _state.totalQuizHistory);
    },

    setStudyLog: (value) => {
      _state.studyLog = value;
      if (!_canWrite(App.StorageKeys.STUDY_LOG)) return;
      App.Storage.setJSON(App.StorageKeys.STUDY_LOG, value);
    },

    setDialogScript: (value) => {
      _state.dialogScript = value;
    },

    setDialogFileName: (value) => {
      _state.dialogFileName = value;
    },

    setCache: (value) => {
      _state.cache = value;
    },

    clearCache: () => {
      _state.cache = {};
      _state.currentSettingsHash = '';
    },

    setCurrentSettingsHash: (value) => {
      _state.currentSettingsHash = value;
    },

    // ============================================
    // ⚙️ Settings Setters
    // ============================================
    setSetting: (key, value) => {
      // 등록 안 된 키(오타 등)를 조용히 버리면 흔적이 안 남아 디버깅이 어렵다
      // — 최소한 콘솔에는 남긴다.
      if (key in _settings) {
        value = _normalize(key, value);
        _settings[key] = value;
        App.State.emit('setting:changed', { key, value });
      } else {
        console.warn('[App.State.setSetting] 등록되지 않은 설정 키 무시됨:', key);
      }
    },

    normalizeSetting: _normalize,

    updateSettings: (updates) => {
      if (!updates || typeof updates !== 'object') return;
      Object.keys(updates).forEach(key => {
        if (key in _settings) {
          _settings[key] = _normalize(key, updates[key]);
        } else {
          console.warn('[App.State.updateSettings] 등록되지 않은 설정 키 무시됨:', key);
        }
      });
      App.State.emit('settings:updated', updates);
    },

    // ============================================
    // 🔄 Reset Functions
    // ============================================
    resetState: () => {
      _state = createInitialState();
      App.State.emit('state:reset');
    },

    resetSettings: () => {
      _settings = createInitialSettings();
      App.State.emit('settings:reset');
    },

/**
     * hydrateFromStorage() — Storage.ready(IndexedDB 로드 완료) 이후, 로드 시점엔 빈 캐시라 기본값만 채워졌던
     * totalQuizHistory/studyLog 등을 실제 저장값과 병합한다. js/settings_restore_mobile.js의
     * Storage.ready 콜백에서 한 번만 호출한다.
     *
     * ⚠️ _hydrated 플래그로 이 함수가 끝나기 전까지 addTotalQuizHistory/setTotalQuizHistory/setStudyLog가
     * Storage에 쓰지 못하게 막는다 — 안 막으면 hydrate 전 증분만 있는 빈 값이 기존 전체 이력을 덮어써 지운다.
     * _state의 두 값은 이번 부팅의 hydrate-전 증분만이라 저장값과 안 겹치므로 dedupe 없이 이어붙이거나 더하면 된다.
     */
    hydrateFromStorage: () => {
      const QH = App.StorageKeys.TOTAL_QUIZ_HISTORY, SL = App.StorageKeys.STUDY_LOG;
      // 모양이 틀린 저장값을 "없음"으로 보고 넘어가면 아래 flush가 원본을 흔적 없이 덮는다.
      const badShape = (key, raw) => {
        if (typeof App.Storage.reportBadData === 'function') App.Storage.reportBadData(key, raw, new Error('unexpected shape'));
      };
      const mergeFailed = (key, e) => {
        _writeBlocked[key] = true;
        console.warn('[App.State.hydrateFromStorage] merge failed, not saving this session:', key, e);
        if (typeof App.Storage.warn !== 'function') return;
        const I18N = (App.I18N && App.I18N.pick) ? App.I18N : { pick: (ko) => ko };
        App.Storage.warn('badData', key === QH
          ? I18N.pick('저장된 퀴즈 기록을 합치지 못해 이번 실행의 퀴즈 기록은 저장하지 않습니다(원본은 그대로 둠). 앱을 다시 켜 주세요.',
            'Could not merge the saved quiz history, so quiz history from this run will not be saved (the original is untouched). Please restart the app.')
          : I18N.pick('저장된 학습 기록을 합치지 못해 이번 실행의 학습 기록은 저장하지 않습니다(원본은 그대로 둠). 앱을 다시 켜 주세요.',
            'Could not merge the saved study log, so the study log from this run will not be saved (the original is untouched). Please restart the app.'));
      };

      try {
        const savedTotalQuizHistory = App.Storage?.getJSON
          ? App.Storage.getJSON(QH, null)
          : null;
        if (savedTotalQuizHistory !== null && (typeof savedTotalQuizHistory !== 'object')) badShape(QH, App.Storage.get(App.StorageKeys.TOTAL_QUIZ_HISTORY, null));
        // _state.totalQuizHistory는 이번 부팅에서 hydrate 전에 쌓인 증분뿐이라 저장값과 겹치지 않는다 — 같은 날짜 칸끼리 더한다.
        // 저장값이 옛 배열이면 여기서 날짜별로 세어 새 모양이 되고, 오래된 날짜는 함께 정리된다.
        _state.totalQuizHistory = _toDailyCounts(savedTotalQuizHistory, _state.totalQuizHistory);
      } catch (e) { mergeFailed(QH, e); }

      try {
        const savedStudyLog = App.Storage?.getJSON
          ? App.Storage.getJSON(SL, null)
          : null;
        const isLog = savedStudyLog && typeof savedStudyLog === 'object' && !Array.isArray(savedStudyLog);
        if (savedStudyLog !== null && !isLog) badShape(SL, App.Storage.get(App.StorageKeys.STUDY_LOG, null));
        const merged = isLog ? Object.assign({}, savedStudyLog) : {};
        // studyLog는 날짜별 "증분" 카운트다(js/render_stats.js의 logStudy() 참고 —
        // studyLog[today] = (studyLog[today]||0) + count 형태). _state.studyLog도
        // 위와 같은 이유로 이번 부팅의 hydrate-전 증분만 담고 있으므로, 저장값과는
        // 겹치지 않는 별개의 델타다 — Math.max가 아니라 더해야 한다. (참고: js/render_stats.js의 logStudy()가 App.State.getStudyLog() — 곧 _state.studyLog 객체 자체 — 에
        // 직접 더하므로, 여기서 별도 버퍼 없이 _state.studyLog를 그대로 델타로 쓸 수 있다.)
        Object.keys(_state.studyLog).forEach(day => {
          merged[day] = (merged[day] || 0) + (_state.studyLog[day] || 0);
        });
        _state.studyLog = merged;
      } catch (e) { mergeFailed(SL, e); }

      try {
        const savedSrsEnabled = App.Storage.get(App.StorageKeys.SRS_ENABLED, null);
        if (savedSrsEnabled !== null) {
          _settings.srsEnabled = JSON.parse(savedSrsEnabled);
        }
      } catch (e) { console.warn('[App.State.hydrateFromStorage] srsEnabled 복원 실패:', e); }

      _hydrated = true;

      // 병합 결과를 디스크에 한 번만 기록한다. hydrate 전에 쌓인 증분이 있었다면
      // 여기서 반영되고, 없었다면 기존 저장값을 그대로 다시 쓰는 것뿐이라 무해하다.
      try {
        if (_canWrite(QH)) App.Storage.setJSON(QH, _state.totalQuizHistory);
        if (_canWrite(SL)) App.Storage.setJSON(SL, _state.studyLog);
      } catch (e) { console.warn('[App.State.hydrateFromStorage] flush 실패:', e); }

      App.State.emit('state:hydrated');
    },

    // ============================================
    // 📡 Simple Event System (js/settings_persist.js가 setting:changed/settings:updated를 듣는다)
    // ============================================
    _listeners: {},

    on: (event, callback) => {
      if (!App.State._listeners[event]) {
        App.State._listeners[event] = [];
      }
      App.State._listeners[event].push(callback);
    },

    off: (event, callback) => {
      if (!App.State._listeners[event]) return;
      App.State._listeners[event] = App.State._listeners[event].filter(cb => cb !== callback);
    },

    emit: (event, data) => {
      if (!App.State._listeners[event]) return;
      App.State._listeners[event].forEach(callback => {
        try {
          callback(data);
        } catch (e) {
          console.error(`Error in event listener for ${event}:`, e);
        }
      });
    }
  };

  // 상태는 App.State.getX()/setX()로만 접근한다. 옛 전역 별명(vocabulary, settings, cache 등)을 포함해
  // 새 전역을 만들지 말 것: tools/globals-limit.json이 지킨다.


})();

/* ---- Settings API ----
 * 설정 쓰기의 유일한 공식 경로.
 * settings.x = v 형태의 직접 대입은 App.State가 'setting:changed'를
 * emit하지 않아 js/settings_persist.js의 저장이 걸리지 않는다.
 * 새 코드는 반드시 이 API를 쓸 것. */
(function () {
  'use strict';
  const App = window.App = window.App || {};

  App.Settings = {
    /** 단일 설정 변경 + 저장 이벤트 발생. 설정한 값을 그대로 반환한다. */
    set(key, value) {
      App.State.setSetting(key, value);
      return value;
    },
    /** 불리언 토글 후 새 값 반환 */
    toggle(key) {
      return App.Settings.set(key, !App.State.getSetting(key));
    },
    get(key) { return App.State.getSetting(key); }
  };
})();

/* ---- DOM Cache ----
 * getElementById 결과를 캐시한다(updateDisplay()처럼 카드 전환마다 수십 번 부르는 곳의 비용 절감).
 * ⚠️ innerHTML 재생성으로 노드가 교체되는 영역이 있어(#reportContent, #savedListsContainer, #quizOpt 내부)
 * 캐시된 노드가 문서에서 떨어졌는지(isConnected) 확인해 떨어졌으면 다시 찾는다. 반환 의미는
 * document.getElementById()와 같다(없으면 null). */
(function () {
    'use strict';
    const _c = Object.create(null);

    function $id(id) {
        const cached = _c[id];
        if (cached && cached.isConnected) return cached;
        const el = document.getElementById(id);
        if (el) _c[id] = el;
        else delete _c[id];
        return el;
    }
    /** 캐시 전체 비우기 (디버깅/테스트용) */
    $id.clear = function () { for (const k in _c) delete _c[k]; };

    window.App = window.App || {};
    window.App.UI = window.App.UI || {};
    window.App.UI.$id = $id;
})();
