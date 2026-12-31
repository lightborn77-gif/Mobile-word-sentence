/* =========================================================
 * srs_common.js — SRS 모듈
 * - updateSRS / getSRSItems / getFiltered 공통화
 * - 설정값은 App.State → window.settings 순으로 조회한다(이 파일은 DOM 요소를 읽지 않는다).
 *   window.settings는 앱에 없는 이름으로, App.State 없이 도는 core 테스트가 설정을 넣는 통로다.
 * - SRS 판정 입구는 하나뿐이다: SRS 마스터 스위치를 켠 채 푼 단어 퀴즈의 답(core/js/quiz_engine_common.js → updateSRS).
 *   깜박이·SRS 탭의 "외웠음"/"다음", 회화 문장은 판정하지 않는다.
 * - SRS는 자기 칸만 읽고 쓴다: interval / easeFactor / lastSeen / correctStreak / totalCorrect / isSafe / srsW / srsPrevInterval.
 *   퀴즈 기록 칸(quizCount, w, wrongDates, totalWrong, wrongDayCount)과 깜박이 "외웠음"(m)은 SRS 판정에 쓰지 않는다 — 스위치를 끈 퀴즈 기록이 SRS에 새지 않게.
 * - 오답 칸의 역할(서로 대신 쓰지 않는다):
 *   totalWrong = 틀린 횟수, wrongDayCount = 틀린 날 수(하루 한 번) — 둘 다 누적·줄지 않음, 카드 표시용.
 *     하나만 보면 몰아 반복할 때 횟수가 부풀고 몰아 공부할 때 날 수가 줄어서 짝으로 둔다.
 *   w = 퀴즈 기록의 현재 약점(오답 +1/정답 −1) — 오답 색·오답 필터.  srsW = SRS 전용 가중치(±1).
 *   wrongDates = 최근 90일 틀린 날짜 — 오답 부활(wrongRevive) 전용.
 *   (quizCount 칸 = 푼 횟수. 같은 이름의 설정 quizCount(문제 수)와 다르다.)
 * - 안정권(isSafe) = 복습일에 연속 5번 정답(누적 기준 없음). 복습일 전에 맞힌 정답은 간격·연속 수를 늘리지 않는다(updateSRS 참고).
 * - 범위(startIdx/endIdx)는 새 단어에만 건다. 복습할 단어는 리스트 전체 — 분할 라운드가 범위를 라운드마다 덮어써서, 걸면 지난 라운드 단어가 가려져 0으로 보인다.
 * - 복습 순서·새 단어 몫: 복습 목록은 틀린 단어(실패 직후 — srsPrevInterval 있음)가 맨 앞, 그다음 확인할 단어를
 *   "밀린 비율"(지난 날수 ÷ 간격)이 큰 순, 새 단어는 그 뒤. 하루 수백 개씩 회독해도 틀린 단어가 확인 복습 더미에 묻히지 않게.
 *   "오늘 복습 퀴즈"(getSRSReviewPool)는 복습일이 된 단어로 먼저 채우고 남은 자리만 새 단어로 채운다 — 새 단어는 하루 상한
 *   (srsNewPerDay, 기본 10)까지. 오늘 들어온 새 단어 수는 저장 키 srsNewToday({date, count}) 하나로 센다(새 단어가 실제로
 *   SRS 판정을 받을 때 +1 — 묶음에 들어갔다 안 푼 단어는 안 센다).
 * - 간격 계산: 틀리면 내일 다시(간격 1일) + 그 전 간격을 srsPrevInterval에 기억 → 내일 맞히면 기억한 간격 × 복귀 비율
 *   (lapseMode, 기본 30%, 최소 2일)로 돌아간다. 평소 정답은 (간격 + 늦어진 날수의 절반) × ease, ease는 정답 +0.05 / 오답 −0.2
 *   (1.3~3.0). 처음 시작하는 단어(ease 2.5)는 대략 3 → 8 → 21 → 57 → 157일로 늘고 최대 180일.
 * - _getCacheBag/_saveCacheBag: app_state.js의 getCache()는 인자 없이 객체 하나를
 *   통째로 반환한다(키별로 나눠 부르지 않는다).
 * ========================================================= */

(function () {
  'use strict';

  window.App = window.App || {};
  window.App.SRS = window.App.SRS || {};

  function _getState() {
    return window.App && window.App.State ? window.App.State : null;
  }

  // 저장소는 App.Storage다(core/js/storage_common.js). window.Storage는 브라우저 내장 Storage 생성자라
  // 이름이 같아 혼동하기 쉬우니 쓰지 않는다.
  function _getStorage() {
    return window.App && window.App.Storage ? window.App.Storage : null;
  }

  function _getVocabulary() {
    return window.App.Env.vocabulary();
  }

  function _getRange() {
    // 범위도 다른 설정과 같은 _getSetting() 경로로 읽는다(js/app_state.js에 기본값이 있어 앱에서는 항상 값이 온다).
    // #startIdx/#endIdx 입력칸은 읽지 않는다 — 이 파일은 DOM을 모른다.
    const start = parseInt(_getSetting('startIdx', 1), 10) || 1;
    const end = parseInt(_getSetting('endIdx', 9999), 10) || 9999;
    return { start, end };
  }

  function _inRange(item, index, start, end) {
    const num = Number.isFinite(Number(item?.num)) ? Number(item.num) : (index + 1);
    return num >= start && num <= end;
  }

  function _getSetting(key, defaultValue) {
    const v = window.App.Env.setting(key);
    return v !== undefined ? v : defaultValue;
  }

  function _getEaseFactor() {
    const v = parseFloat(_getSetting('easeMode', 2.5));
    return Number.isFinite(v) ? v : 2.5;
  }

  // 틀린 뒤 복귀 비율("실패 시 감소" 설정): 0 = 처음부터(2일), 0.3(기본), 0.5. 연달아 틀릴 때 기억한 간격을 줄이는 비율로도 쓴다.
  function _getLapseRate() {
    const v = parseFloat(_getSetting('lapseMode', 0.3));
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.3;
  }

  function _getSettingsHashValue() {
    try {
      if (typeof window.App?.Settings?.getSettingsHash === 'function') return window.App.Settings.getSettingsHash();
    } catch (e) { console.warn('[srs_common.js]', e); }
    const { start, end } = _getRange();
    const mode = _getState()?.getCurrentMode ? _getState().getCurrentMode() : window.currentMode || 'study';
    return JSON.stringify({
      today: window.App.Time.localDateKey(),
      start,
      end,
      mode,
      unmem: _getSetting('unmem', false),
      star: _getSetting('star', false),
      safe: _getSetting('safe', false),
      memOnly: _getSetting('memOnly', false),
      memExclude: _getSetting('memExclude', false),
      posFilter: _getSetting('posFilter', 'all'),
      wrongOnly: _getSetting('wrongOnly', false),
      typingStuck: _getSetting('typingStuck', false),
      readingStuck: _getSetting('readingStuck', false),
      srsNew: _getSetting('srsNewOnly', true),
      srsHard: _getSetting('srsHardOnly', false),
      ease: _getEaseFactor(),
      lapse: _getLapseRate(),
      vocabLen: _getVocabulary().length
    });
  }

  // App.State가 없는 환경(core 테스트 샌드박스)에서만 쓰는 폴백 캐시. window.X에 두지 않는다 — window 대입은
  // 전역 이름으로 집계된다.
  // 테스트는 케이스마다 core 파일을 새로 로드하므로 이 변수도 케이스마다 새로 시작한다.
  let _fallbackCacheBag = null;

  // app_state.js의 getCache()는 항상 인자 없이 호출돼 _state.cache 객체 하나를
  // 통째로 반환한다(절대 throw도 undefined도 안 됨).
  function _getCacheBag() {
    const State = _getState();
    if (State?.getCache) {
      try {
        const cache = State.getCache();
        if (cache && typeof cache === 'object') return cache;
      } catch (e) { console.warn('[srs_common.js]', e); }
    }
    if (!_fallbackCacheBag) _fallbackCacheBag = {};
    return _fallbackCacheBag;
  }

  function _saveCacheBag(cache) {
    const State = _getState();
    if (State?.setCache) {
      try {
        State.setCache(cache);
        if (typeof State.setCurrentSettingsHash === 'function') {
          State.setCurrentSettingsHash(cache.settingsHash || '');
        }
        return;
      } catch (e) { console.warn('[srs_common.js]', e); }
    }

    // App.State가 없는 환경(core 테스트 샌드박스)의 폴백 — 위 지역 변수에 둔다.
    _fallbackCacheBag = cache;
  }

  // 정답/오답 판정 직후 진행 기록 저장. 판정마다 단어장 전체를 저장하면 비용이 크므로 지연 저장(App.Data.saveLocalSoon,
  // js/data_unified.js)을 우선 쓰고, 없는 환경에서만 즉시 저장(App.Data.saveLocal)으로 대체한다.
  function _persistProgress() {
    const D = window.App && window.App.Data;
    if (D && typeof D.saveLocalSoon === 'function') D.saveLocalSoon();
    else if (typeof window.App?.Data?.saveLocal === 'function') window.App.Data.saveLocal();
  }

  function _clearCacheSafely() {
    const State = _getState();
    if (State?.clearCache) {
      State.clearCache();
      return;
    }
    const cache = _getCacheBag();
    cache.filtered = null;
    cache.srsItems = null;
    cache.settingsHash = '';
    _saveCacheBag(cache);
  }

  function getFiltered() {
    const hash = _getSettingsHashValue();
    const cache = _getCacheBag();

    // getFiltered()/getSRSItems()가 cache.settingsHash 하나를 공유하면, 한쪽이
    // 재계산한 hash를 다른 쪽이 "아직 유효함"으로 착각해 stale 결과를 돌려줄
    // 수 있다 — 전용 필드(filteredHash)로 이 함수만의 유효성을 따로 추적한다.
    if (cache.filtered && cache.filteredHash === hash
        && cache._filteredVocabLen === _getVocabulary().length) {
      return cache.filtered;
    }

    const vocabulary = _getVocabulary();
    const { start, end } = _getRange();

    let pool = vocabulary.filter(function (item, index) {
      return _inRange(item, index, start, end);
    });

    const unmem = !!_getSetting('unmem', false);
    const star = !!_getSetting('star', false);
    const safe = !!_getSetting('safe', false);
    // 🔴 오답(w>0) 단어만 — star 필터에 오답을 섞지 않는다("별표만" 라벨과 어긋나서 별표를 하나도
    // 안 찍어도 결과가 나온다). unmem/safe와 동일하게 각 필터는 자기 이름의 기준 하나만 본다.
    const wrong = !!_getSetting('wrongOnly', false);
    // ⭐ 깜박이 "외웠음"(m)만 — 안정권과는 별개다. 안정권은 SRS 판정으로만 생긴다(isSafe).
    const mem = !!_getSetting('memOnly', false);

    if (unmem || star || safe || wrong || mem) {
      pool = pool.filter(function (v) {
        return (unmem && (v.quizCount || 0) === 0)
          || (star && !!v.star)
          || (safe && !!v.isSafe)
          || (wrong && (v.w || 0) > 0)
          || (mem && !!v.m);
      });
    }

// ✍️/📖 영작·독해(타이핑 연습) 전용 필터 — 위 단어 필터(unmem/star/safe/wrongOnly/memOnly)와 판정 기준이 다른
// 별개 데이터(typingStuckCount / readingStuckCount)라 OR로 섞지 않고 별도 AND 단계로 거른다. 단어 필터가 같이
// 켜져 있으면 "버벅인 문장들 중" 단어 필터 조건까지 만족하는 것만 남는다.
// typingStuck(영작)과 readingStuck(독해)끼리는 "어느 쪽이든 버벅였으면" 보고 싶다는 요구에 따라 OR로 묶는다
// (단어 필터끼리 OR로 묶는 것과 같은 방식).
    const typingStuck = !!_getSetting('typingStuck', false);
    const readingStuck = !!_getSetting('readingStuck', false);
    if (typingStuck || readingStuck) {
      pool = pool.filter(function (v) {
        return (typingStuck && (v.typingStuckCount || 0) > 0)
          || (readingStuck && (v.readingStuckCount || 0) > 0);
      });
    }

    // ⭐ 외운 단어 빼기 — 깜박이에서 "외웠음"을 눌러 가며 남은 분량을 줄여 가는 용도. "~만" 필터(OR)와 달리 마지막에
    // 따로 거른다(AND): 다른 필터를 같이 켜도 "그 결과 중 아직 안 외운 것"이 된다. 외웠음만(memOnly)과 같이 켜면 결과는 비게 된다.
    if (_getSetting('memExclude', false)) {
      pool = pool.filter(function (v) { return !v.m; });
    }

    // 품사별 모아 보기 — 마지막 AND 단계. 품사가 여럿(〔n·v〕)이면 하나라도 맞으면 넣는다. getSRSItems에는 일부러 안 넣는다.
    const posFilter = _getSetting('posFilter', 'all');
    const PS = window.App && window.App.PosStamp;
    if (posFilter && posFilter !== 'all' && PS) {
      pool = pool.filter(function (v) {
        const p = PS.parse(v.meaning);
        return !!p && p.pos.some(function (x) { return PS.CODES[x.code] === posFilter; });
      });
    }

    cache.filtered = pool;
    cache.filteredHash = hash;
    cache._filteredVocabLen = vocabulary.length;
    // settingsHash는 _saveCacheBag()이 State.setCurrentSettingsHash()로 동기화하는
    // 값이라 계속 갱신해둔다 — 위 filteredHash와는 별개 용도(캐시별 hash를 따로
    // 추적하는 이유는 위 filteredHash 주석 참고).
    cache.settingsHash = hash;
    cache._vocabLen = vocabulary.length;
    _saveCacheBag(cache);
    return pool;
  }

  function getSRSItems() {
    const hash = _getSettingsHashValue();
    const cache = _getCacheBag();

    // getFiltered() 쪽 주석 참고 — 이 함수도 전용 필드(srsItemsHash)로
    // 유효성을 따로 추적한다.
    if (cache.srsItems && cache.srsItemsHash === hash
        && cache._srsItemsVocabLen === _getVocabulary().length) {
      return cache.srsItems;
    }

    const today = window.App.Time.localDateKey();
    const vocabulary = _getVocabulary();
    const { start, end } = _getRange();
    // 키 이름은 "~Only"지만 의미는 "포함"이다(js/app_state.js 설정 정의 주석 참고): srsNewOnly=새 단어도 풀에 넣기,
    // srsHardOnly=SRS에서 자주 틀린 단어(srsW>=3)는 복습 시기 전이어도 풀에 넣기.
    // "새 단어" = SRS 판정을 한 번도 안 받은 단어(lastSeen 없음). 깜박이 "외웠음"(m)은 보지 않는다.
    const srsNewOnly = !!_getSetting('srsNewOnly', true);
    const srsHardOnly = !!_getSetting('srsHardOnly', false);

    // 범위는 새 단어에만 건다. 라운드 퀴즈가 라운드마다 범위를 덮어써서, 복습 단어까지 범위로 거르면 지난 라운드에서 판정받은 단어가 가려진다.
    const result = vocabulary.filter(function (v, index) {
      if (!v.lastSeen) return srsNewOnly && _inRange(v, index, start, end);

      if (srsHardOnly && _srsW(v) >= 3) return true;

      return _isDue(v, today);
    });

    // 복습할 단어(본 적 있음)는 밀린 비율이 큰 것부터 — 마지막으로 본 날이 오래됐다고 더 급한 게 아니다(간격 60일 단어를 61일 전에
    // 본 것보다 간격 1일 단어를 5일 전에 본 쪽이 더 밀렸고, 대개 막 틀린 약한 단어다). 새 단어(lastSeen 없음)는 그 뒤에 원래 순서대로.
    // lastSeen 오름차순으로 정렬하지 않는다 — lastSeen 없는 새 단어가 0으로 쳐져 맨 앞에 와서 복습 단어를 덮는다.
    // 틀린 단어(실패 직후)는 확인할 단어보다 항상 앞 — 둘의 밀린 비율이 같을 수 있어서(어제 틀린 1일 간격 = 3일 전 맞힌 3일 간격) 따로 앞세운다.
    const _ratio = function (v) { return _overdueRatio(v, today); };
    const _rank = function (v) { return !v.lastSeen ? 2 : (_isLapsed(v) ? 0 : 1); };
    result.sort(function (a, b) {
      const ra = _rank(a), rb = _rank(b);
      if (ra !== rb) return ra - rb;
      if (ra === 2) return 0;
      return _ratio(b) - _ratio(a);
    });

    cache.srsItems = result;
    cache.srsItemsHash = hash;
    cache._srsItemsVocabLen = vocabulary.length;
    cache.settingsHash = hash;
    cache._vocabLen = vocabulary.length;
    _saveCacheBag(cache);
    return result;
  }

  // 틀린 단어 = 실패 직후 상태(틀리기 전 간격을 기억해 두고 다시 맞히길 기다리는 중). 맞히면 기억이 지워져 확인할 단어로 돌아간다.
  function _isLapsed(item) {
    return item.srsPrevInterval !== undefined;
  }

  // 밀린 비율 = 마지막으로 본 뒤 지난 날수 ÷ 간격. 1이면 딱 복습일, 클수록 많이 밀림.
  function _overdueRatio(item, today) {
    if (!item.lastSeen) return 0;
    const daysSince = Math.max(0, window.App.Time.daysBetween(item.lastSeen, today));
    return daysSince / (item.interval || 1);
  }

  // ── 오늘 들어온 새 단어 수({date, count} 하나) ──
  const NEW_TODAY_KEY = window.App.StorageKeys.SRS_NEW_TODAY;
  function _newTodayCount() {
    const Storage = _getStorage();
    if (!Storage || typeof Storage.getJSON !== 'function') return 0;
    const rec = Storage.getJSON(NEW_TODAY_KEY, null);
    return (rec && rec.date === window.App.Time.localDateKey()) ? (Number(rec.count) || 0) : 0;
  }
  function _bumpNewToday() {
    const Storage = _getStorage();
    if (!Storage || typeof Storage.setJSON !== 'function') return;
    Storage.setJSON(NEW_TODAY_KEY, { date: window.App.Time.localDateKey(), count: _newTodayCount() + 1 });
  }
  function _newPerDay() {
    const n = parseInt(_getSetting('srsNewPerDay', 10), 10);
    return Number.isFinite(n) && n >= 0 ? n : 10;
  }

  // 오늘 복습 현황 — 복습할 단어 수(그중 틀린 단어 / 확인할 단어), 범위 안 새 단어 수, 오늘 더 들일 수 있는 새 단어 수.
  function getSRSSummary() {
    const items = getSRSItems();
    const dueItems = items.filter(function (v) { return !!v.lastSeen; });
    const wrong = dueItems.filter(_isLapsed).length;
    const due = dueItems.length;
    const fresh = items.length - due;
    const newLeft = Math.max(0, _newPerDay() - _newTodayCount());
    return { due, wrong, confirm: due - wrong, fresh, newLeft, newToday: Math.min(fresh, newLeft) };
  }

  // "오늘 복습 퀴즈" 한 판의 문제 묶음: 복습할 단어(밀린 비율 순)로 먼저 채우고, 남은 자리만 오늘 몫의 새 단어로 채운다.
  // limit = 한 판 문제 수(퀴즈 설정 quizCount). 복습이 limit보다 많이 밀렸으면 그 판엔 새 단어가 안 들어간다(밀린 복습 먼저).
  function getSRSReviewPool(limit) {
    const n = Math.max(1, parseInt(limit, 10) || 20);
    const items = getSRSItems();
    const pool = items.filter(function (v) { return !!v.lastSeen; }).slice(0, n);
    if (pool.length < n) {
      const room = Math.min(n - pool.length, Math.max(0, _newPerDay() - _newTodayCount()));
      items.filter(function (v) { return !v.lastSeen; }).slice(0, room).forEach(function (v) { pool.push(v); });
    }
    return pool;
  }

  // SRS 전용 오답 가중치. 퀴즈 기록용 w(오답만 필터)와 나눈 칸이라 스위치를 끈 퀴즈 오답이 복습일에 끼어들지 않는다.
  // 없으면 0 — srsW가 없던 옛 기록(그땐 w를 SRS도 같이 썼다)은 불러올 때 한 번 w 값을 옮겨 둔다(js/data_storage.js loadProgress).
  // 여기서 w로 대신 읽으면 SRS 판정을 아직 안 받은 단어가 스위치 끈 퀴즈 오답을 계속 따라가게 되므로 그러지 않는다.
  function _srsW(item) {
    return item.srsW || 0;
  }

  // 다음 복습일(날짜 키). 복습일 규칙이 이 한 곳에 있어 _isDue(오늘 복습 목록)와 getForecast(예보)가 어긋나지 않는다.
  // 간격(interval)일이 지나면 복습일. SRS에서 틀린 적 있는 단어(srsW>=1)는 간격의 절반만 지나도 복습일로 본다.
  // 한 번도 안 본 단어(lastSeen 없음)는 날짜가 없으니 null — 언제 풀어도 "제때"로 치는 건 호출하는 쪽이 정한다.
  // 날짜 키가 깨졌으면 ''(복습일이 안 온 것으로 취급). 올림(ceil)은 소수 간격이 "지난 날수 >= 간격" 비교와 같게 하려는 것.
  function _dueKey(item) {
    if (!item.lastSeen) return null;
    const interval = item.interval || 1;
    const wait = _srsW(item) >= 1 ? Math.min(interval, Math.max(1, Math.floor(interval / 2))) : interval;
    return window.App.Time.addDays(item.lastSeen, Math.ceil(wait));
  }

  // 복습일이 됐는지 — getSRSItems(복습 목록)와 updateSRS(일찍 맞힌 것 판별)가 같은 기준을 쓴다.
  // 한 번도 안 본 단어(lastSeen 없음)는 언제 풀어도 "제때" 푼 것으로 친다.
  function _isDue(item, today) {
    if (!item.lastSeen) return true;
    const key = _dueKey(item);
    return key !== '' && key <= today;
  }

  // 복습 예보 — 지금 리스트의 SRS 단어가 앞으로 며칠에 복습일이 오는지(오늘부터 days일). 대상 고르기는 getSRSItems와 같은 기준
  // (범위 안, srsHardOnly면 srsW>=3은 바로 오늘)에서 "복습일이 왔는가"만 뺀 것이다. 새 단어는 날짜 칸에 넣지 않고 fresh로 센다.
  // 오늘 칸에는 이미 밀린 단어(overdue)도 들어간다. 오늘 복습을 다 한다는 가정 없이 지금 기록만으로 센 단순 예보라,
  // 오늘 푼 결과로 간격이 바뀌는 것은 반영하지 못한다.
  function getForecast(days) {
    const n = Math.max(1, parseInt(days, 10) || 14);
    const T = window.App.Time;
    const today = T.localDateKey();
    const { start, end } = _getRange();
    const srsNewOnly = !!_getSetting('srsNewOnly', true);
    const srsHardOnly = !!_getSetting('srsHardOnly', false);
    const byDay = [];
    for (let i = 0; i < n; i++) byDay.push({ key: T.addDays(today, i), review: 0, lapsed: 0 });
    let overdue = 0;
    let fresh = 0;
    _getVocabulary().forEach(function (v, index) {
      if (!v.lastSeen) { if (srsNewOnly && _inRange(v, index, start, end)) fresh++; return; }
      let key = _dueKey(v);
      if (key === '') return;
      if (srsHardOnly && _srsW(v) >= 3 && key > today) key = today;
      if (key < today) { overdue++; key = today; }
      const i = T.daysBetween(today, key);
      if (i >= n) return;
      byDay[i].review++;
      if (_isLapsed(v)) byDay[i].lapsed++;
    });
    return { overdue, byDay, fresh, newPerDay: _newPerDay() };
  }

  // SRS 판정. 부르는 곳은 퀴즈 답 처리 한 곳뿐이다(quiz_engine_common.js의 _updateItemProgress, 스위치 켰을 때만).
  // 퀴즈 기록(quizCount, w, wrongDates)은 그쪽이 스위치와 무관하게 따로 남기므로 여기선 SRS 칸만 다룬다.
  const EASE_MIN = 1.3;
  // 옛 기록에는 ease가 4.0까지 부푼 단어가 있다(상한 4.0·정답마다 +0.1이던 때). 읽을 때마다 3.0으로 눌러서
  // 옛 기록도 따로 처리 표시 없이 저절로 새 범위에 들어오게 한다(틀릴 때도 마찬가지 — 4.0−0.2=3.8로 남지 않게).
  const EASE_MAX = 3.0;
  const MAX_INTERVAL = 180;

  function updateSRS(item, correct) {
    if (!item || typeof item !== 'object') return item;

    const today = window.App.Time.localDateKey();
    const easeMode = _getEaseFactor();
    const lapseRate = _getLapseRate();

    let ef = Math.min(EASE_MAX, Math.max(EASE_MIN, item.easeFactor !== undefined ? item.easeFactor : easeMode));

    // 복습일 전에 맞힌 정답(같은 날 퀴즈를 여러 번 푼 경우 등): 간격·복습일(lastSeen)·쉬움 정도·연속 정답 수·
    // 오답 가중치·안정권을 전부 그대로 둔다 — 안 그러면 하루 벼락치기로 간격이 1→3→8→21일로 불어나 한참 복습에 안 나오고,
    // 같은 날 5번 맞혀 안정권이 돼 버린다. 누적 정답 수만 남긴다. 틀린 건 언제든 아래에서 그대로 반영한다.
    if (correct && !_isDue(item, today)) {
      item.totalCorrect = (item.totalCorrect || 0) + 1;
      _persistProgress();
      _clearCacheSafely();
      return item;
    }

    // 같은 날 이미 틀린 단어를 또 틀림(하루에 여러 번 회독하는 경우): 오늘 실패는 이미 반영했으니 아무것도 안 바꾼다.
    // 안 그러면 "연달아 틀림"으로 쳐서 기억한 간격이 한 번 더 줄고 srsW도 또 올라, 하루 만에 60일 → 18 → 5로 깎인다.
    // (srsPrevInterval이 있다 = 틀린 뒤 아직 못 맞힘, lastSeen이 오늘 = 그 실패가 오늘. 다음 날 확인에서 또 틀리면 그때는 줄인다.)
    if (!correct && item.lastSeen === today && _isLapsed(item)) {
      return item;
    }

    // 마지막으로 본 뒤 지난 날수(새 단어는 0) — lastSeen을 오늘로 바꾸기 전에 잰다.
    const daysSince = item.lastSeen ? Math.max(0, window.App.Time.daysBetween(item.lastSeen, today)) : 0;
    const prevInterval = item.interval || 1;
    // 새 단어가 처음 판정을 받는 순간 복습 일정에 들어온다 — 맞든 틀리든 오늘 새 단어 몫을 하나 쓴다.
    if (!item.lastSeen) _bumpNewToday();
    item.lastSeen = today;

    if (correct) {
      ef = Math.min(EASE_MAX, ef + 0.05);
      item.easeFactor = ef;
      if (item.srsPrevInterval !== undefined) {
        // 틀린 뒤 다시 맞힘: 처음부터 다시 쌓지 않고, 틀리기 전 간격의 일부로 돌아간다(최소 2일 — 다음 날 확인과 겹치지 않게).
        item.interval = Math.max(2, Math.round(item.srsPrevInterval * lapseRate));
        delete item.srsPrevInterval;
      } else {
        // 평소 정답: 늦게 복습했으면 늦어진 날수의 절반만 더 인정한다(객관식은 찍어서 맞을 수도 있어 전부는 인정하지 않음).
        // SRS에서 틀린 적 있는 단어(srsW>=1)는 간격의 절반만 지나도 복습 대상이라 늦어진 날수가 음수일 수 있다 → 0으로 막는다.
        const late = Math.max(0, daysSince - prevInterval);
        item.interval = Math.round((prevInterval + late / 2) * ef);
      }
      item.interval = Math.min(MAX_INTERVAL, Math.max(1, item.interval));
      item.correctStreak = (item.correctStreak || 0) + 1;
      item.totalCorrect = (item.totalCorrect || 0) + 1;

      // 안정권 = 제때(복습일에) 연속 safeStreak번(기본 5) 맞힘. "누적 N번" 기준은 두지 않는다 — 누적 수는 틀려도 안 줄어서
      // 한 번 넘긴 단어는 틀린 직후 한 번만 맞혀도 다시 안정권이 된다(절반쯤 헷갈리는 단어도 안정권).
      // safeTotalThreshold 저장 키는 옛 백업 호환으로 목록에만 남아 있고 더는 읽지 않는다.
      let safeStreak = 5;
      const Storage = _getStorage();
      if (Storage && typeof Storage.getNumber === 'function') {
        safeStreak = Storage.getNumber(window.App.StorageKeys.SAFE_STREAK_THRESHOLD, 5);
      }

      if ((item.correctStreak || 0) >= safeStreak) {
        item.isSafe = true;
        item.srsW = 0;
      } else {
        item.srsW = Math.max(0, _srsW(item) - 1);
      }
    } else {
      if (item.srsPrevInterval === undefined) {
        // 첫 실패: 지금 간격을 기억해 두고 ease를 깎는다.
        item.srsPrevInterval = prevInterval;
        ef = Math.max(EASE_MIN, ef - 0.2);
      } else {
        // 다음 날 확인에서 또 틀림(같은 실패 묶음): 기억한 간격만 같은 비율로 한 번 더 줄인다(최저 1일).
        // ease는 묶음의 첫 실패에서만 깎는다 — 연달아 틀릴 때마다 깎으면 벌이 두 번 겹친다.
        item.srsPrevInterval = Math.max(1, Math.round(item.srsPrevInterval * lapseRate));
      }
      item.easeFactor = ef;
      item.interval = 1; // 내일 다시
      item.srsW = _srsW(item) + 1;
      item.correctStreak = 0;
      item.isSafe = false;
    }

    _persistProgress();
    _clearCacheSafely();
    return item;
  }

  /**
   * markFlashcardMemorized(item, memorized) — 깜박이 "외웠음"(⭐, m) 표시.
   *
   * SRS 판정과 무관한 깜박이 전용 표시다(깜박이·SRS 탭 어디서 눌러도 같음). SRS 칸(interval/easeFactor/
   * correctStreak/isSafe 등)은 건드리지 않고 m 하나만 바꾼다. 필터의 "외웠음만"이 이 값을 본다.
   * 안정권(isSafe)과는 별개다 — 저장 데이터에 남은 옛 isSafeManual은 읽지 않는다. 퀴즈 정답은 m을 켜지 않는다.
   *
   * @param {object} item - vocabulary 항목
   * @param {boolean} memorized - true면 외웠음, false면 해제
   */
  function markFlashcardMemorized(item, memorized) {
    if (!item || typeof item !== 'object') return item;
    item.m = !!memorized;
    _persistProgress();
    _clearCacheSafely();
    return item;
  }


  window.App.SRS.getFiltered = getFiltered;
  window.App.SRS.getSRSItems = getSRSItems;
  window.App.SRS.updateSRS = updateSRS;
  window.App.SRS.isDue = _isDue;
  window.App.SRS.getSRSSummary = getSRSSummary;
  window.App.SRS.getSRSReviewPool = getSRSReviewPool;
  window.App.SRS.getForecast = getForecast;
  window.App.SRS.markFlashcardMemorized = markFlashcardMemorized;
})();
