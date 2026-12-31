/*
 * IndexedDB 기반 key-value 저장소 API + 브라우저 저장 보호(persist) 요청. DOM 접근은 없고, DB명·prefix·
 * 접두어 없는 키 옵션만 플랫폼에서 주입한다. UI 표시/알림은 이 파일이 아닌 플랫폼 파일 몫이다.
 *
 * ⚠️ getRaw/setRaw/keys/clear는 안 쓰는 API처럼 보여도 js/backup_restore.js·data_storage.js·backup_refs.js·
 * data_manage_ui.js가 백업/복원과 저장된 리스트 조회·데이터 관리에 쓰는 핵심이다 — 지우지 말 것.
 */

/* ========== 💾 Storage Common (IndexedDB key-value 모듈) ========== */
/**
 * - DB명 / prefix / 접두어 없는 옛 키 모드 여부를 initStorage() 주입 방식으로 통합
 * - App.Storage로 노출(window.Storage는 브라우저 내장 그대로 둔다)
 * - getRaw / setRaw는 백업/복원 전용(raw 문자열 그대로 오가야 함)
 * - 접두어 없는 옛 키 모드(unprefixedKeys)는 옵션으로만 활성화
 */

(function() {
  "use strict";

  // 옛 localStorage에서 IndexedDB로 옮길(=옮긴 뒤 원본을 지울) 키를 가리는 판정.
  // filter = { keys: ['정확히 이 이름', ...], prefixes: ['이 접두어로 시작', ...] }
  function matchesLegacyKey(filter, key) {
    if (!filter) return false;
    const k = String(key);
    return (filter.keys || []).includes(k) || (filter.prefixes || []).some((p) => k.startsWith(p));
  }

  // unprefixedKeys: 키를 접두어 없이 저장하고, 옛 localStorage에서는 legacyKeyFilter에 든 키만 옮긴다(이 앱은 계속 true).
  // 끄면 이전 판정이 "접두어로 시작"으로 바뀌어 접두어가 빈 채로는 같은 출처의 남의 앱 키까지 옮기고 지운다.
  function initStorage({ dbName, prefix, unprefixedKeys = false, legacyKeyFilter, coldPrefixes = [] } = {}) {
    const W = window;
    const App = W.App = W.App || {};

    const DB_NAME = dbName || 'appDB';
    const DB_VERSION = 1;
    const STORE_NAME = 'kv';
    const PREFIX = prefix || '';

    let _db = null;
    // 열려 있던 연결을 잃었는가(iOS 사파리는 백그라운드에 다녀온 뒤 IndexedDB 연결을 끊는 일이 있다). 처음부터 못 연
    // 경우(메모리 폴백)와 가른다 — 잃은 연결은 다시 열고, 그동안 디스크에 있는 값을 "없다"고 답하면 안 된다.
    let _lost = false;
    let _reconnecting = null;
    const RECONNECT_DELAYS_MS = [0, 300, 1000];
    const REOPEN_TIMEOUT_MS = 5000;
    // Object.create(null): 일반 {}는 Object.prototype을 물려받아 _cache['toString'] 같은 키 조회가 undefined 대신
    // 내장 함수를 반환할 수 있다(js/app_state.js의 DOM 캐시도 같은 방식).
    let _cache = Object.create(null); // shortKey/rawKey -> string/null
    // _db가 없는 동안(시작 전, 재연결 중)의 쓰기/삭제는 큐에 쌓아두고 연결을 얻은 뒤 순서대로 재적용한다. 곧장
    // 버리면 _cache만 갱신된 채 디스크에 안 남고, 시작 때는 뒤이은 _loadAll()이 그 키를 DB의 옛 값으로 덮어써
    // 초기 부팅 수십 ms 내의 쓰기가 메모리/디스크 양쪽에서 유실된다.
    let _pendingWrites = new Map(); // rawKey -> { op: 'put', value, retry } | { op: 'delete', retry }

    // 읽기 전용(다른 탭이 쓰기 권한을 가진 탭): 메모리 갱신은 그대로 두되 디스크에는 아무것도 쓰지 않는다.
    // 오래된 메모리를 가진 두 번째 탭이 첫 탭의 기록을 덮어쓰는 걸 막기 위한 것이다(core/js/tab_guard_common.js).
    let _readOnly = false;

    // ── hot/cold 분리 ──
    // hot(설정·기록 등 작은 키)은 시작 시 전부 _cache에 올려 get/set이 계속 동기다.
    // cold(coldPrefixes로 시작하는 키 — 리스트 본문/진행기록처럼 커질 수 있는 것)는 값을 메모리에 상주시키지
    // 않는다: 키 이름만 _coldKeys에 두고, 값은 getAsync/getJSONAsync가 IndexedDB에서 그때 읽는다.
    // 메모리·시작 시간이 "저장 총량"이 아니라 "지금 연 리스트 크기"에 비례하게 하려는 것이다.
    // coldPrefixes가 비어 있으면 모든 키가 hot이라 전부 메모리에 올린다.
    const COLD_PREFIXES = (coldPrefixes || []).map(String);
    const COLD_LRU_MAX = 3;
    const _coldKeys = new Set();        // cold 키 이름(shortKey)
    const _coldLru = new Map();         // shortKey -> string, 최근 읽은/쓴 값(삽입 순서 = 오래된 순서)
    const _coldPending = new Map();     // shortKey -> string, 아직 디스크 기록이 끝나지 않은 값(끝나면 지움)
    let _coldGen = 0;                   // cold 쓰기/삭제마다 +1 — 비동기 읽기 도중 값이 바뀌었는지 감지
    let _coldWarned = false;
    function _isCold(shortKey) {
      const k = String(shortKey);
      return COLD_PREFIXES.some((p) => k.startsWith(p));
    }
    let _coldPinned = new Set();        // 가장 최근 prefetch()가 요청한 키 — LRU에서 밀려나지 않는다
    function _coldLruSet(shortKey, s) {
      _coldLru.delete(shortKey);
      _coldLru.set(shortKey, s);
      if (_coldLru.size <= COLD_LRU_MAX) return;
      for (const k of Array.from(_coldLru.keys())) {
        if (_coldLru.size <= COLD_LRU_MAX) break;
        if (!_coldPinned.has(k)) _coldLru.delete(k);
      }
    }
    // 키 하나의 "메모리상 최신 값"을 한 곳에서 다룬다. cold는 값을 들고 있지 않고(LRU/pending만) 이름만 기록한다.
    function _localSet(shortKey, s) {
      if (_isCold(shortKey)) {
        _coldGen++;
        _coldKeys.add(shortKey);
        _coldLruSet(shortKey, s);
        _coldPending.set(shortKey, s);
      } else {
        _cache[shortKey] = s;
      }
    }
    function _localDel(shortKey) {
      if (_isCold(shortKey)) {
        _coldGen++;
        _coldKeys.delete(shortKey);
        _coldLru.delete(shortKey);
        _coldPending.delete(shortKey);
      } else {
        delete _cache[shortKey];
      }
    }
    function _localClear() {
      Object.keys(_cache).forEach((k) => delete _cache[k]);
      _coldGen++;
      _coldKeys.clear(); _coldLru.clear(); _coldPending.clear();
    }
    function _localPeek(shortKey) {     // 동기로 알 수 있는 값(없으면 undefined)
      if (_isCold(shortKey)) {
        if (_coldPending.has(shortKey)) return _coldPending.get(shortKey);
        return _coldLru.get(shortKey);
      }
      return _cache[shortKey];
    }
    function _localHas(shortKey) {
      return _isCold(shortKey) ? _coldKeys.has(shortKey) : _cache[shortKey] !== undefined;
    }
    function _allKeys() {
      return Object.keys(_cache).concat(Array.from(_coldKeys));
    }

    function _openDB() {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = (e) => reject(e.target.error);
      });
    }

    function _shortKeyOf(rawKey) {
      const s = String(rawKey);
      return s.startsWith(PREFIX) ? s.slice(PREFIX.length) : s;
    }

    // 연결이 끊겨서 난 오류인가. 닫힌 연결의 transaction()은 InvalidStateError, WebKit은 "Connection to Indexed
    // Database server lost"(UnknownError)로 알리기도 한다.
    function _isConnLost(err) {
      return !!err && (err.name === 'InvalidStateError' || /connection to .*lost/i.test(String(err.message || '')));
    }

    function _useDb(db) {
      db.onclose = () => _dropDb(db);
      // 다른 곳에서 DB를 지우거나 버전을 올리려는 중: 이쪽이 붙잡고 있으면 그 작업이 영영 막힌다.
      db.onversionchange = () => _dropDb(db);
      _db = db;
      const pending = _pendingWrites;
      _pendingWrites = new Map();
      pending.forEach((entry, rawKey) => {
        const shortKey = _shortKeyOf(rawKey);
        // 시작 때는 _loadAll이 ready 이전 쓰기를 DB의 예전 값으로 덮어썼을 수 있어 메모리부터 최신 값으로 되돌린다.
        if (entry.op === 'delete') {
          _localDel(shortKey);
          _idbDelete(rawKey, entry.retry);
        } else {
          _localSet(shortKey, entry.value);
          _idbPut(rawKey, entry.value, entry.retry);
        }
      });
    }

    // failedDb가 지금 연결이 아니면 아무것도 안 한다 — 늦게 온 옛 연결의 오류가 새 연결까지 버리지 않게.
    function _dropDb(failedDb) {
      if (!_db || failedDb !== _db) return;
      _db = null;
      _lost = true;
      failedDb.close();
      _reconnect();
    }

    // iOS 사파리는 open()이 성공도 실패도 알리지 않고 멈추는 일이 있어, 기다림에 한도를 둔다.
    function _openDBWithTimeout() {
      return new Promise((resolve, reject) => {
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; reject(new Error('storage reopen timed out')); }, REOPEN_TIMEOUT_MS);
        _openDB().then(
          (db) => { clearTimeout(timer); if (timedOut) db.close(); else resolve(db); },
          (e) => { clearTimeout(timer); reject(e); }
        );
      });
    }

    // 한 번에 하나만 돈다. 시도를 다 쓰면 멈추고, 다음 읽기/쓰기가 있을 때 다시 시작한다(타이머로 무한히 돌지 않는다).
    // _loadAll은 다시 돌리지 않는다 — 끊긴 동안의 변경까지 담은 메모리가 최신이다.
    function _reconnect() {
      if (_reconnecting) return _reconnecting;
      _reconnecting = (async () => {
        let lastErr = null;
        for (const delay of RECONNECT_DELAYS_MS) {
          await new Promise((r) => setTimeout(r, delay));
          const db = await _openDBWithTimeout().catch((e) => { lastErr = e; return null; });
          if (db) {
            _reconnecting = null;   // _useDb가 밀린 쓰기를 적용하다 또 끊기면 새 재연결이 시작돼야 한다
            _useDb(db);
            return;
          }
        }
        _reconnecting = null;
        console.warn('[Storage] IndexedDB 재연결 실패', lastErr);
        _recordWriteError('(reconnect)', lastErr);
        if (_pendingWrites.size) _notifyWriteFailure(lastErr);
      })();
      return _reconnecting;
    }

    // 지금 연결(없으면 다시 연 연결). 처음부터 IndexedDB를 못 쓰는 폴백이면 null, 다시 열지 못하면 reject.
    async function _ensureDb() {
      if (_db || !_lost) return _db;
      await _reconnect();
      if (!_db) throw new Error('storage reconnect failed');
      return _db;
    }

    // 끝을 기다리는 디스크 작업 하나. 연결이 끊겨 실패하면 다시 열고 한 번만 더 한다(fn은 두 번 해도 결과가 같아야 한다).
    // 연결이 살아 있으면 fn을 그 자리에서 부른다 — 한 틱 미루면 뒤에 온 set의 트랜잭션이 clear/restore보다 먼저 만들어진다.
    function _onDisk(fn) {
      let used = null;
      const attempt = (db) => { used = db; return new Promise((resolve, reject) => fn(db, resolve, reject)); };
      const first = _db ? attempt(_db) : _ensureDb().then(attempt);
      return first.catch((e) => {
        if (!_isConnLost(e)) throw e;
        _dropDb(used);
        return _ensureDb().then(attempt);
      });
    }

    function _loadAll(db) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        if (COLD_PREFIXES.length === 0) {
          const req = store.getAll();
          const kreq = store.getAllKeys();
          let vals = null;
          let keys = null;

          req.onsuccess = (e) => { vals = e.target.result; if (keys) done(); };
          kreq.onsuccess = (e) => { keys = e.target.result; if (vals) done(); };
          req.onerror = kreq.onerror = (e) => reject(e.target.error);

          function done() {
            keys.forEach((k, i) => {
              const rawKey = String(k);
              const shortKey = rawKey.startsWith(PREFIX) ? rawKey.slice(PREFIX.length) : rawKey;
              _cache[shortKey] = vals[i];
            });
            resolve();
          }
          return;
        }
        // hot/cold 모드: 키 이름만 먼저 전부 가져와(값은 안 읽는다) cold는 이름만 기록하고, hot만 get으로 읽는다.
        const kreq = store.getAllKeys();
        kreq.onerror = (e) => reject(e.target.error);
        kreq.onsuccess = (e) => {
          const hotKeys = [];
          e.target.result.forEach((k) => {
            const rawKey = String(k);
            const shortKey = _shortKeyOf(rawKey);
            if (_isCold(shortKey)) _coldKeys.add(shortKey); else hotKeys.push({ rawKey, shortKey, k });
          });
          if (hotKeys.length === 0) { resolve(); return; }
          let left = hotKeys.length;
          hotKeys.forEach(({ shortKey, k }) => {
            const r = store.get(k);
            r.onerror = (ev) => reject(ev.target.error);
            r.onsuccess = (ev) => {
              _cache[shortKey] = ev.target.result;
              if (--left === 0) resolve();
            };
          });
        };
      });
    }

    function _migrate(db) {
      try {
        const sourceLS = W.localStorage;
        if (!sourceLS) return;

// ⚠️ 이 이전(migration)은 옮긴 뒤 원본 localStorage 키를 "지운다". 같은 출처(origin)를 다른 앱과 나눠 쓰는 곳
// (폰에서 file://·content://로 연 단일 파일 빌드, localhost 개발 서버, GitHub Pages 등)에서 이 앱 것이 아닌 키까지
// 옮기고 지우면 그 앱의 데이터가 사라진다. 그래서 어떤 모드든 "이 앱이 쓰던 키"만 대상으로 한다:
//  · 접두어 없는 모드(unprefixedKeys, 이 앱): 예전에 localStorage.setItem('srsEnabled', ...)처럼 접두어 없는 키로
//    직접 썼으므로 PREFIX로는 못 가른다 → legacyKeyFilter(정확한 키 이름/접두어 목록, index.html에서 넘김)에 든
//    키만 옮긴다. 목록이 없으면 아무것도 옮기지 않는다(모르는 키는 건드리지 않는 쪽이 안전).
//  · 그 외 모드: PREFIX로 시작하는 키만(PREFIX가 없으면 전부).
        const isMine = (lk) => unprefixedKeys
          ? matchesLegacyKey(legacyKeyFilter, lk)
          : (!PREFIX || String(lk).startsWith(PREFIX));
        const lsKeys = Object.keys(sourceLS).filter(isMine);
        if (lsKeys.length === 0) return;

        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);

        lsKeys.forEach((lk) => {
          const shortKey = String(lk).startsWith(PREFIX) ? String(lk).slice(PREFIX.length) : String(lk);
          const rawKey = unprefixedKeys ? shortKey : PREFIX + shortKey;
          const val = sourceLS.getItem(lk);
          const known = _isCold(shortKey) ? _coldKeys.has(shortKey) : _cache[shortKey] !== undefined;
          if (val !== null && !known) {
            store.put(val, rawKey);
            // cold 키는 값을 메모리에 올리지 않고 이름만 기록한다(디스크엔 위 put으로 이미 들어간다).
            if (_isCold(shortKey)) _coldKeys.add(shortKey); else _cache[shortKey] = val;
          }
        });

// 트랜잭션 커밋이 확정된 뒤에만 원본 localStorage 키를 지운다(실패하면 다음 실행에서 재시도됨).
// restoreAll()의 store.clear()는 IndexedDB만 지우고 원본 localStorage는 안 건드리므로, 여기서 안 지우면 백업 복원
// 후 새로고침할 때마다 이 마이그레이션이 다시 돌아 옛 값이 방금 복원한 데이터를 덮어쓴다. "한 번만 실행" 플래그를
// IndexedDB에 두는 방식은 그 플래그도 store.clear()에 지워져 근본 해결이 안 된다 — 원본을 지우는 것만 안전하다.
        tx.oncomplete = () => {
          lsKeys.forEach((lk) => { try { sourceLS.removeItem(lk); } catch (e) { App.Diag.swallow('storage_common.oncomplete.removeItem', e); } });
        };
      } catch (_) {
        // 이전(옛 localStorage 읽기·삭제) 실패가 저장소 시작을 막으면 안 된다 — 원본이 남으니 다음 실행에서 다시 시도한다.
        console.warn('[storage_common.js]', _);
      }
    }

    // 저장 실패 시 사용자에게 반복 알림이 뜨는 것을 막기 위한 세션 내 1회성 플래그.
    let _writeFailureNotified = false;
    // 최근 저장 실패 기록(최대 10개) — 저장소 점검 화면과 진단 정보가 읽는다(js/storage_health_ui.js). 폰에서 원인을 알아내는 단서다.
    const _writeErrors = [];
    function _recordWriteError(rawKey, err) {
      _writeErrors.push({ at: new Date().toISOString(), key: String(rawKey).slice(0, 40), name: (err && err.name) || 'unknown', message: String((err && err.message) || '').slice(0, 120) });
      if (_writeErrors.length > 10) _writeErrors.shift();
    }
    // 용량 초과인가: 브라우저마다 이름이 다르다(Safari/Chrome QuotaExceededError, 옛 Firefox NS_ERROR_DOM_QUOTA_REACHED, 옛 코드 22).
    function _isQuotaError(err) {
      return !!err && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22);
    }

    // 트랜잭션 완료/실패를 실제로 감지해, 실패 시 최대 2회 재시도하고 그래도
    // 실패하면 콘솔 경고 + 세션당 1회 알림한다(디스크 저장 실패를 그냥 무시하면
    // _cache만 갱신된 채 "저장 성공"처럼 보임).
    function _idbPut(rawKey, value, _retryCount) {
      if (_readOnly) return;
      const retryCount = _retryCount || 0;
      const db = _db;
      if (!db) {
        _pendingWrites.set(rawKey, { op: 'put', value, retry: retryCount });
        if (_lost) _reconnect();
        return;
      }
      const onFail = (err) => {
        _recordWriteError(rawKey, err);
        if (_isConnLost(err)) _dropDb(db);
        if (retryCount < 2) {
          setTimeout(() => {
            // 재시도 대기(300ms) 중에 같은 키로 더 새 값이 저장됐으면(그 새
            // 쓰기가 자기 트랜잭션으로 이미 처리 중이거나 끝났으므로) 이
            // 오래된 값으로 덮어쓰지 않는다.
            if (_localPeek(_shortKeyOf(rawKey)) !== value) return;
            _idbPut(rawKey, value, retryCount + 1);
          }, 300);
        } else {
          console.warn('[Storage] 저장 실패(재시도 초과):', rawKey, err);
          _notifyWriteFailure(err);
        }
      };
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(value, rawKey);
        // 자동 커밋은 put이 끝난 뒤에야 일어나서, 새로고침 직전(pagehide)에 쓴 값은 그 전에 페이지가 사라져 통째로 취소된다.
        if (tx.commit) tx.commit();

        tx.oncomplete = () => {
          // 저장 성공. 실패 알림 플래그는 되돌리지 않는다(같은 세션에서 재알림 방지).
          // cold 값은 디스크에 들어갔으니 "기록 대기" 표시만 푼다(더 새 값이 이미 있으면 그건 그대로 둔다).
          const sk = _shortKeyOf(rawKey);
          if (_coldPending.get(sk) === value) _coldPending.delete(sk);
        };
        // 요청 오류는 error(트랜잭션으로 올라옴) 뒤에 abort가 한 번 더 온다 — 두 번 처리하면 재시도가 1→2→4로 불어난다.
        let failed = false;
        tx.onerror = tx.onabort = (ev) => {
          if (failed) return;
          failed = true;
          onFail(tx.error || (ev && ev.target && ev.target.error) || null);
        };
      } catch (e) {
        onFail(e);
      }
    }

    // 현재 사용량("사용 N MB / 한도 M MB")을 0.5초 안에 알 수 있으면 문구로, 아니면 빈 문자열. 알림이 이 조회 때문에 막히면 안 된다.
    async function _usageText() {
      try {
        const sm = W.navigator && W.navigator.storage;
        if (!sm || typeof sm.estimate !== 'function') return '';
        const est = await Promise.race([sm.estimate(), new Promise((r) => setTimeout(() => r(null), 500))]);
        if (!est || !est.quota || !(W.App && W.App.I18N && W.App.I18N.pick)) return '';
        const used = Math.round(est.usage / 1048576), quota = Math.round(est.quota / 1048576);
        return W.App.I18N.pick(`사용 ${used}MB / 한도 ${quota}MB`, `Used ${used} MB / limit ${quota} MB`);
      } catch { return ''; }   // 사용량은 덤이다: estimate가 없거나 던지면 줄만 뺀다
    }

    // 경고 신호. core는 화면을 그리지 않으므로 { kind, message }만 내보내고, 그리는 쪽(js/storage_health_ui.js)이 onWarning으로 구독한다.
    // 저장소 초기화 실패는 화면 코드가 로드되기 전에도 생길 수 있어서, 구독자가 없을 때 온 경고는 큐에 쌓아 두었다가 구독하는 순간 넘긴다.
    // 페이지 load 뒤에도 구독자가 끝내 없으면 예전처럼 alert로 대신한다(기록 유실을 사용자가 모른 채 지나가면 안 되므로 안전망).
    const _warnSubs = [];
    let _warnQueue = [];
    let _warnFallbackArmed = false;
    function _flushWarningsToAlert() {
      _warnFallbackArmed = false;
      if (_warnSubs.length || !_warnQueue.length) return;
      const q = _warnQueue;
      _warnQueue = [];
      q.forEach((w) => { try { alert(w.message); } catch (e) { console.warn('[storage_common.js]', e); } });
    }
    function _armWarnFallback() {
      if (_warnFallbackArmed) return;
      _warnFallbackArmed = true;
      const doc = W.document;
      // 화면 스크립트는 load 전에 다 실행되니, load 뒤 한 틱까지 기다리면 구독이 먼저 들어온다.
      if (doc && doc.readyState !== 'complete' && typeof W.addEventListener === 'function') {
        W.addEventListener('load', () => setTimeout(_flushWarningsToAlert, 0));
      } else {
        setTimeout(_flushWarningsToAlert, 0);
      }
    }
    function _emitWarning(kind, message) {
      const w = { kind, message };
      if (_warnSubs.length) {
        _warnSubs.slice().forEach((fn) => { try { fn(w); } catch (e) { console.warn('[storage_common.js]', e); } });
        return;
      }
      _warnQueue.push(w);
      _armWarnFallback();
    }

    // 학습 기록이 조용히 유실될 수 있어 경고 신호로 알린다. 세션당 1회만(_writeFailureNotified).
    // 용량 부족인지 아닌지에 따라 할 일이 다르므로 원인을 구분해 알리고, 알 수 있으면 사용량과 오류 이름도 붙인다.
    async function _notifyWriteFailure(err, initFailed) {
      if (_writeFailureNotified) return;
      _writeFailureNotified = true;
      try {
        const quota = _isQuotaError(err);
        const fallbackMsg = quota
          ? '저장 공간이 부족해서 학습 기록이 저장되지 않았을 수 있어요. 안 쓰는 리스트를 지우거나 먼저 백업해 두세요.'
          : '저장 중 문제가 발생했습니다. 학습 기록이 저장되지 않았을 수 있으니, 브라우저 저장 공간을 확인해주세요.';
        let msg = window.App?.I18N?.t ? window.App.I18N.t(quota ? 'storageQuotaFailed' : 'storageWriteFailed', fallbackMsg) : fallbackMsg;
        const usage = await _usageText();
        if (usage) msg += '\n' + usage;
        if (!quota && err && err.name) msg += '\n(' + err.name + ')';
        console.warn('[Storage] ' + msg);
        _emitWarning(initFailed ? 'initFailed' : (quota ? 'quota' : 'writeFailed'), msg);
      } catch (_) {
        // 문구를 만들다 실패해도 호출한 쪽(저장 재시도 끝, 시작 실패)은 계속 가야 한다. 이 경우 화면 알림은 못 나가고 콘솔에만 남는다.
        console.warn('[storage_common.js]', _);
      }
    }

    // getJSON 해석 실패: 기본값을 돌려주면 부른 쪽이 다음 저장 때 그 기본값으로 덮어써 원래 값이 조용히 사라진다.
    // 키마다 한 번 경고를 남기고, 사용자가 쌓은 기록(학습일지·퀴즈 이력·북마크)이면 원본을 broken_ 키로 남겨 두고 알린다.
    // (진행기록 mem_ 은 getJSON을 안 거친다 — js/data_storage.js의 loadProgress가 같은 일을 따로 한다.)
    const _BAD_JSON_KEEP_KEYS = ['studyLog', 'totalQuizHistory', 'searchBookmarks', 'quizRunLog', 'quizBest', 'splitRounds', 'studySplitRounds'];
    const _badJSONWarned = new Set();
    function _onBadJSON(key, raw, err) {
      if (_badJSONWarned.has(key)) return;
      _badJSONWarned.add(key);
      console.warn('[Storage] 저장된 값을 해석하지 못해 기본값을 씀:', key, err && err.message);
      if (!_BAD_JSON_KEEP_KEYS.includes(key) || _readOnly) return;
      try {
        const keep = 'broken_' + key;
        if (_localPeek(keep) === undefined) StorageModule.set(keep, raw);
        const I18N = (W.App && W.App.I18N && W.App.I18N.pick) ? W.App.I18N : { pick: (ko) => ko };
        _emitWarning('badData', I18N.pick('저장된 "' + key + '" 기록을 읽지 못해 빈 기록으로 시작합니다. 원본은 "' + keep + '"로 따로 보관했어요(데이터 관리 > 기타). 백업이 있다면 복원해 주세요.',
          'Could not read the saved "' + key + '" data, so it starts empty. The original was kept as "' + keep + '" (Data management > Other). Restore a backup if you have one.'));
      } catch (e) {
        // 원본 보관·알림이 실패해도 getJSON은 기본값을 돌려줘야 한다(부른 쪽은 이미 기본값 경로로 가는 중이다).
        console.warn('[storage_common.js]', e);
      }
    }

    function _idbDelete(rawKey, _retryCount) {
      if (_readOnly) return;
      const retryCount = _retryCount || 0;
      const db = _db;
      if (!db) {
        _pendingWrites.set(rawKey, { op: 'delete', retry: retryCount });
        if (_lost) _reconnect();
        return;
      }
      // 삭제가 디스크에 안 닿으면 다음 실행 때 지운 키가 되살아나므로 쓰기 실패와 같은 알림을 쓴다.
      // 다시 해 보는 건 연결이 끊긴 경우뿐이다.
      const onFail = (err) => {
        _recordWriteError(rawKey, err);
        if (_isConnLost(err)) {
          _dropDb(db);
          if (retryCount < 2) {
            setTimeout(() => {
              if (!_localHas(_shortKeyOf(rawKey))) _idbDelete(rawKey, retryCount + 1);
            }, 300);
            return;
          }
        }
        console.warn('[Storage] 삭제 실패:', rawKey, err);
        _notifyWriteFailure(err);
      };
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.delete(rawKey);
        let failed = false;
        tx.onerror = tx.onabort = (ev) => {
          if (failed) return;
          failed = true;
          onFail(tx.error || (ev && ev.target && ev.target.error) || null);
        };
      } catch (e) {
        onFail(e);
      }
    }

    const ready = (async () => {
      try {
        const db = await _openDB();
        await _loadAll(db);
        _migrate(db);
        _useDb(db);
      } catch (e) {
        // _db가 계속 null로 남아 이후 모든 쓰기가 _pendingWrites에만 쌓이고
        // 디스크에는 영영 반영되지 않는다(처음부터 못 연 것은 다시 열지 않는다) — 쓰기 실패와 동일하게
        // 알림을 띄워야 사용자가 "학습 기록이 저장 안 되고 있다"는 걸 안다.
        console.warn('[Storage] IndexedDB 초기화 실패, 메모리 폴백 사용', e);
        _notifyWriteFailure(null, true);
      }
    })();

    // 브라우저는 저장 공간이 모자라면(iOS Safari는 오래 안 쓴 사이트도) "보호 요청을 안 한" 사이트의
    // IndexedDB를 통째로 지울 수 있다. 학습기록이 사라질 수 있는 유일한 외부 요인이라 시작 시 한 번
    // 보호(persist)를 요청한다. 허락 여부는 브라우저가 정한다(Chrome은 조용히 판단, Firefox는 팝업을 띄움).
    // 데이터 읽기/쓰기와는 무관하다 — 거절돼도 저장은 그대로 되고, 백업이 최종 안전망이다.
    let _persistState = 'unknown'; // 'granted' | 'denied' | 'unsupported' | 'unknown'
    async function _requestPersistence() {
      try {
        const sm = W.navigator && W.navigator.storage;
        if (!sm || typeof sm.persist !== 'function') { _persistState = 'unsupported'; return; }
        if (typeof sm.persisted === 'function' && await sm.persisted()) { _persistState = 'granted'; return; }
        _persistState = (await sm.persist()) ? 'granted' : 'denied';
      } catch (e) {
        console.warn('[Storage] 저장 보호 요청 실패', e);
        _persistState = 'unknown';
      }
    }
    const persistReady = ready.then(_requestPersistence);

    // cold 값 하나를 읽는다. 메모리(기록 대기/LRU)에 있으면 그것, 없으면 IndexedDB에서 읽어 LRU에 올린다.
    // 읽는 동안 같은 키가 쓰이거나 지워졌으면(_coldGen이 바뀜) 옛 값을 돌려주지 않고 처음부터 다시 본다.
    async function _readCold(shortKey) {
      await ready;
      for (let attempt = 0; attempt < 5; attempt++) {
        const peek = _localPeek(shortKey);
        if (peek !== undefined) return peek;
        if (!_coldKeys.has(shortKey) || (!_db && !_lost)) return null;
        const gen = _coldGen;
        const rawKey = unprefixedKeys ? shortKey : PREFIX + shortKey;
        const val = await _onDisk((db, resolve, reject) => {
          const r = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(rawKey);
          r.onsuccess = (e) => resolve(e.target.result);
          r.onerror = (e) => reject(e.target.error);
        });
        if (gen !== _coldGen) continue;
        if (val === undefined || val === null) return null;
        _coldLruSet(shortKey, val);
        return val;
      }
      return null;
    }

    function _shortOf(key) {
      return String(key).startsWith(PREFIX) ? String(key).slice(PREFIX.length) : String(key);
    }

    const StorageModule = {
      ready,
      persistReady,                          // 보호 요청이 끝나면 resolve (실패해도 reject 안 함)
      getPersistState() { return _persistState; },
      _prefix: PREFIX,
      _key(name) { return this._prefix + name; },

      // 읽기 전용 전환(다른 탭이 저장 권한을 가진 동안). 켜면 이후의 쓰기/삭제/복원은 디스크에 닿지 않는다.
      setReadOnly(flag) { _readOnly = !!flag; },
      isReadOnly() { return _readOnly; },

      // 사용자가 알아야 할 저장소 경고({ kind: 'writeFailed'|'quota'|'initFailed'|'badData', message })를 구독한다.
      // 구독 전에 쌓인 경고는 지금 한꺼번에 넘긴다. 돌려주는 함수를 부르면 구독이 풀린다.
      onWarning(fn) {
        if (typeof fn !== 'function') return () => {};
        _warnSubs.push(fn);
        const pending = _warnQueue;
        _warnQueue = [];
        pending.forEach((w) => { try { fn(w); } catch (e) { console.warn('[storage_common.js]', e); } });
        return () => { const i = _warnSubs.indexOf(fn); if (i >= 0) _warnSubs.splice(i, 1); };
      },

      // 화면 쪽 코드(예: 진행기록 읽기 실패 안내)가 같은 경고줄로 알리고 싶을 때 쓰는 입구. 구독자·큐·안전망 규칙은 core 경고와 같다.
      warn(kind, message) { _emitWarning(kind, message); },

      // 해석은 됐지만 모양이 틀린 기록(js/app_state.js hydrate)도 깨진 JSON과 똑같이 원본 보관 + 경고로 처리한다.
      reportBadData(key, raw, reason) { _onBadJSON(key, raw, reason); },

      // 이 키가 cold(값을 메모리에 상주시키지 않는 키)인가.
      isCold(key) { return _isCold(key); },

      // 최근 저장 실패 기록(최대 10개, 오래된 것부터). 저장소 점검/진단 정보용.
      getWriteErrors() { return _writeErrors.slice(); },

      // cold 키를 동기 get/getJSON/getRaw로 읽으면 "메모리에 마침 남아 있는 값"만 나온다(없으면 fallback).
      // 값이 필요하면 getAsync/getJSONAsync/getRawAsync를 써야 한다(hot 키에도 똑같이 쓸 수 있다).
      _warnColdSync(key) {
        if (_coldWarned) return;
        _coldWarned = true;
        console.warn('[Storage] cold 키를 동기로 읽었다 — getAsync/getJSONAsync를 써야 한다:', key);
      },

      // "지금 메모리에 있으면 그 값, 없으면 undefined" — 일부러 메모리만 들여다볼 때 쓴다(디스크는 읽지 않고, 경고도 안 낸다).
      // 값이 꼭 필요한 곳은 get이 아니라 getAsync/prefetch를 써야 하고, 그걸 어겼을 때만 get이 경고한다.
      peek(key) {
        const v = _localPeek(key);
        return (v === undefined || v === null) ? undefined : v;
      },

      get(key, fallback = null) {
        if (_isCold(key)) {
          const pv = _localPeek(key);
          if (pv === undefined) { if (_coldKeys.has(key)) this._warnColdSync(key); return fallback; }
          return pv === null ? fallback : pv;
        }
        const v = _cache[key];
        return (v === undefined || v === null) ? fallback : v;
      },

      // 동기 코드가 곧 cold 값을 get/getJSON으로 읽을 거라면, 그 직전에 이걸 await한다.
      // 요청한 키들을 메모리에 올리고, 다음 prefetch()가 오기 전까지 밀려나지 않게 고정한다
      // (그래서 안쪽 로직은 동기 그대로 둬도 된다). hot 키/없는 키는 무시한다.
      async prefetch(keys) {
        const list = (Array.isArray(keys) ? keys : [keys]).map(String).filter((k) => _isCold(k));
        _coldPinned = new Set(list);
        await Promise.all(list.map((k) => _readCold(k)));
      },

      async getAsync(key, fallback = null) {
        if (!_isCold(key)) { await ready; return this.get(key, fallback); }
        const v = await _readCold(key);
        return (v === undefined || v === null) ? fallback : v;
      },

      set(key, value) {
        const s = String(value);
        _localSet(key, s);
        const rawKey = unprefixedKeys ? key : PREFIX + key;
        _idbPut(rawKey, s);
      },

      // set과 같지만 디스크에 다 쓰일 때까지 기다린다(실패하면 reject). 백업 복원처럼 큰 값을 하나씩 순서대로 쓰면서
      // "이전 값이 디스크로 넘어간 뒤에 다음 값을 읽는다"로 메모리를 값 하나 분량으로 묶어 두려고 쓴다.
      // 일반 set은 쓰기를 예약만 하고 돌아와서, 값을 연달아 넘기면 대기 중인 값이 메모리에 쌓인다.
      async setAsync(key, value) {
        if (_readOnly) throw new Error('storage is read-only (another tab owns it)');
        await ready;
        const s = String(value);
        _localSet(key, s);
        if (!_db && !_lost) return;   // IndexedDB를 못 쓰는 폴백: 메모리에만 있다(ready 단계에서 이미 경고했다)
        const rawKey = unprefixedKeys ? key : PREFIX + key;
        _pendingWrites.delete(rawKey);
        await _onDisk((db, resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(s, rawKey);
          tx.oncomplete = () => {
            if (_coldPending.get(key) === s) _coldPending.delete(key);
            resolve();
          };
          tx.onerror = tx.onabort = (e) => reject((e.target && e.target.error) || new Error('setAsync transaction failed'));
        });
      },

      // 여러 키를 한 트랜잭션으로 지우고 디스크에 반영될 때까지 기다린다(데이터 관리의 "선택 삭제/전체 삭제").
      // 키마다 del을 부르면 쓰기 예약만 하고 돌아와서, 곧바로 새로고침하면 일부만 지워진 채 끊길 수 있다.
      async deleteMany(keys) {
        if (_readOnly) throw new Error('storage is read-only (another tab owns it)');
        await ready;
        const list = Array.from(new Set((keys || []).map(String)));
        list.forEach((k) => _localDel(k));
        if ((!_db && !_lost) || list.length === 0) return list.length;
        const rawKeys = list.map((k) => (unprefixedKeys ? k : PREFIX + k));
        rawKeys.forEach((k) => _pendingWrites.delete(k));
        await _onDisk((db, resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const st = tx.objectStore(STORE_NAME);
          rawKeys.forEach((k) => st.delete(k));
          tx.oncomplete = () => resolve();
          tx.onerror = tx.onabort = (e) => reject((e.target && e.target.error) || new Error('deleteMany transaction failed'));
        });
        return list.length;
      },

      del(key) {
        _localDel(key);
        const rawKey = unprefixedKeys ? key : PREFIX + key;
        _idbDelete(rawKey);
      },

      getJSON(key, fallback) {
        const raw = this.get(key, null);
        if (raw === null || raw === '') return fallback;
        try { return JSON.parse(raw); } catch (e) { _onBadJSON(key, raw, e); return fallback; }
      },

      async getJSONAsync(key, fallback) {
        const raw = await this.getAsync(key, null);
        if (raw === null || raw === '') return fallback;
        try { return JSON.parse(raw); } catch (e) { _onBadJSON(key, raw, e); return fallback; }
      },

      setJSON(key, obj) {
        this.set(key, JSON.stringify(obj));
      },

      getNumber(key, fallback = 0) {
        const v = this.get(key);
        const n = (v === null) ? NaN : Number(v);
        return Number.isFinite(n) ? n : fallback;
      },

      // _cache 키만 지우면 캐시에 없고 IndexedDB에만 남은 키(다른 탭이 쓴
      // 직후 등)가 살아남으므로, store.clear() 트랜잭션으로 스토어 자체를 비운다.
      clear() {
        _localClear();
        if (_readOnly || (!_db && !_lost)) return Promise.resolve();
        _pendingWrites.clear();
        return _onDisk((db, resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = tx.onabort = (e) => reject((e.target && e.target.error) || new Error('clear transaction failed'));
        });
      },

      keys() {
        return _allKeys();
      },

      getRaw(key, fallback = null) {
        return this.get(_shortOf(key), fallback);
      },

      getRawAsync(key, fallback = null) {
        return this.getAsync(_shortOf(key), fallback);
      },

      setRaw(key, value) {
        this.set(_shortOf(key), value);
      },

      // 백업 복원 전용: 기존 데이터를 전부 지우고 dataObj(shortKey -> rawString)로
      // 교체하는 clear+put을 트랜잭션 하나로 묶어 실행하고, tx.oncomplete까지
      // 기다린 뒤에야 resolve한다. clear()+setRaw() 여러 번 호출은 키마다 별도
      // 트랜잭션이라 완료를 기다리지 않고 곧장 location.reload()하면(복원 UI 흐름)
      // 페이지 언로드 시 대기 중인 트랜잭션이 중단되어 반쯤만 복원될 수 있다.
      restoreAll(dataObj) {
        if (_readOnly) return Promise.reject(new Error('storage is read-only (another tab owns it)'));
        // 메모리 상태를 dataObj로 통째로 바꾼다(cold는 이름만 — 값은 디스크에서 읽는다).
        const adopt = () => {
          _localClear();
          Object.keys(dataObj).forEach((k) => {
            if (_isCold(k)) _coldKeys.add(k); else _cache[k] = String(dataObj[k]);
          });
        };
        if (!_db && !_lost) {
          // IndexedDB가 없는 폴백: 디스크가 없으니 cold 값도 메모리(LRU 한도 밖)에 둘 수 없다 → 전부 메모리에 보관.
          _localClear();
          Object.keys(dataObj).forEach((k) => { _localSet(k, String(dataObj[k])); });
          return Promise.resolve();
        }
        return _onDisk((db, resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.clear();
          Object.keys(dataObj).forEach((shortKey) => {
            const rawKey = unprefixedKeys ? shortKey : PREFIX + shortKey;
            store.put(String(dataObj[shortKey]), rawKey);
          });
          tx.oncomplete = () => { _pendingWrites.clear(); adopt(); resolve(); };
          tx.onerror = tx.onabort = (e) => reject((e.target && e.target.error) || new Error('restoreAll transaction failed'));
        });
      }
    };

    App.Storage = StorageModule;

    return StorageModule;
  }

  initStorage.matchesLegacyKey = matchesLegacyKey;   // 테스트용(새 전역 이름을 늘리지 않으려고 함수에 붙임)
  window.App = window.App || {};
  window.App.initStorage = initStorage;
})();
