/*
 * 역할 구분:
 * - 성격: 공통 스토리지 어댑터
 * - 주 책임: 참고자료를 별도 IndexedDB(vocabRefDB)에 조각으로 쓰고 읽는다(가져오기/삭제/목록/조각 읽기/고아 정리)
 * - DOM 직접 접근: 없음
 * - 플랫폼 의존: 낮음. indexedDB를 주입받는다(테스트는 가짜 IDB). 조각 나누기·색인은 core/js/ref_store_common.js.
 * - 화면 표시(진행률, 확인창)는 이 파일이 아닌 UI 파일이 담당한다.
 */

/* ========== 📚 Ref Store DB (참고자료 저장) ========== */
/**
 * 저장 구조 — 학습 데이터가 든 vocabDB(kv)와는 DB 자체가 달라서, 이 쪽에서 무슨 일이 생겨도 학습 기록·내 리스트는 영향이 없다.
 *   meta   : 이름 → { name, gen, count, chunkCount, chunkSize, format, savedAt }   "이 자료가 완성돼 있다"는 유일한 표시
 *   index  : 이름 → { gen, blooms: [{m, bits}, ...] }                              조각별 검색 색인(조각 순서대로)
 *   chunks : `${이름}\u0001${gen}\u0001${조각번호}` → 압축된 항목 배열(packItem 형식)
 *   imports: 이름 → { gen, chunkCount }                                              가져오기 "진행 중" 표시(끝나면 지운다)
 *
 * 가져오기가 도중에 끊겨도(탭 종료, 용량 초과) 반쪽 자료가 보이지 않는 이유: 새 자료는 항상 "새 세대(gen)" 키로
 * 조각을 다 쓴 뒤, 마지막에 meta를 새 gen으로 바꾸는 한 번의 트랜잭션으로 공개한다. meta가 바뀌기 전에는 목록에도
 * 검색에도 안 나오고, 같은 이름을 다시 가져오는 중이어도 옛 자료는 그대로 쓸 수 있다. 끊긴 흔적(imports 기록 +
 * 조각)은 다음 실행 때 cleanupOrphans()가 치운다.
 */
(function () {
  "use strict";

  const DB_NAME = window.App.StorageKeys.VOCAB_REF_DB;
  const DB_VERSION = 1;
  const BATCH = 10;              // 한 번의 트랜잭션에 쓰는 조각 수(너무 크면 메모리, 너무 작으면 느림)
  const SEP = '\u0001';

  function chunkKey(name, gen, n) { return name + SEP + gen + SEP + n; }
  function newGen() { return Date.now().toString(36) + Math.floor(Math.random() * 1679616).toString(36); }

  function create(env) {
    const idb = (env && env.indexedDB) || (typeof window !== 'undefined' ? window.indexedDB : null);
    const R = (env && env.RefStore) || window.App.RefStore;
    let _dbPromise = null;
    let _indexCache = null;      // { name, gen, blooms } — 가장 최근에 읽은 색인 하나(검색 때마다 수 MB를 다시 읽지 않게)

    function open() {
      if (_dbPromise) return _dbPromise;
      const opened = new Promise((resolve, reject) => {
        if (!idb) { reject(new Error('IndexedDB unavailable')); return; }
        const req = idb.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          ['meta', 'index', 'chunks', 'imports'].forEach((s) => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); });
        };
        req.onsuccess = (e) => {
          const db = e.target.result;
          db.onclose = () => forget(db, opened);
          db.onversionchange = () => forget(db, opened);
          resolve(db);
        };
        req.onerror = (e) => reject(e.target.error);
      });
      _dbPromise = opened;
      opened.catch(() => { _dbPromise = null; });   // 실패하면 다음 호출에서 다시 시도
      return opened;
    }

    // 끊긴 연결을 캐시에 남기면 새로고침할 때까지 모든 호출이 실패한다. 그새 새로 연 연결은 건드리지 않는다.
    function forget(db, opened) {
      if (_dbPromise === opened) _dbPromise = null;
      db.close();
    }

    // 트랜잭션 하나를 실행하고, 커밋(oncomplete)이 확정된 뒤에야 resolve한다. fn(tx)이 돌려준 값이 결과다.
    async function run(stores, mode, fn, retried) {
      const opened = open();
      const db = await opened;
      return new Promise((resolve, reject) => {
        let result;
        let tx;
        try { tx = db.transaction(stores, mode); } catch (e) {
          // 닫힌 연결(close 알림 없이 끊기는 경우가 있다): 다시 열고 한 번만 더 한다. 아직 아무것도 실행하지 않았다.
          if (retried || e.name !== 'InvalidStateError') { reject(e); return; }
          forget(db, opened);
          resolve(run(stores, mode, fn, true));
          return;
        }
        tx.oncomplete = () => resolve(result);
        tx.onerror = tx.onabort = (e) => reject((e && e.target && e.target.error) || new Error('ref store transaction failed'));
        try { result = fn(tx); } catch (e) { try { tx.abort(); } catch { /* 이미 끝남 */ } reject(e); }
      });
    }

    function getOne(store, key) {
      return run(store, 'readonly', (tx) => {
        const box = {};
        const r = tx.objectStore(store).get(key);
        r.onsuccess = (e) => { box.v = e.target.result; };
        return box;
      }).then((box) => box.v);
    }

    // ── 목록 ──
    async function listRefs() {
      const box = await run('meta', 'readonly', (tx) => {
        const out = {};
        const r = tx.objectStore('meta').getAll();
        r.onsuccess = (e) => { out.v = e.target.result; };
        return out;
      });
      return (box.v || []).slice().sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
    }

    function getMeta(name) { return getOne('meta', name); }

    // ── 가져오기 ──
    // items: [{num, word, meaning, derivative, example, exampleTranslation}]. onProgress(done, total)는 조각 단위.
    // 같은 이름이 이미 있으면 새 자료를 다 쓴 뒤 한 번에 바꿔치기한다(옛 자료는 그때까지 그대로).
    function importRef({ name, items, onProgress, isCancelled }) {
      if (!name || !Array.isArray(items) || items.length === 0) return Promise.reject(new Error('nothing to import'));
      const chunks = R.splitIntoChunks(items, R.CHUNK_SIZE);
      return importRefChunks({ name, count: items.length, chunkCount: chunks.length, nextChunk: async (i) => chunks[i], onProgress, isCancelled });
    }

    // 조각 공급 함수로 가져온다: nextChunk(i)가 i번째 조각의 항목 배열(R.CHUNK_SIZE개, 마지막만 적게)을 돌려준다. i는 0부터 순서대로만 불린다.
    // 이미 만들어 둔 색인이 있으면(백업에서 복원) 배열 대신 { items, bloom }을 돌려주면 색인을 다시 계산하지 않고 그대로 쓴다.
    // 그 색인이 이 코드의 규칙(INDEX_VERSION)으로 만든 것인지는 부르는 쪽이 책임진다.
    // 백업 복원처럼 자료가 스트림으로 들어올 때 전체를 메모리에 모으지 않고 조각 하나씩 받아 쓰려고 따로 둔다.
    // 다 쓴 뒤 실제 문장 수가 count와 다르면(파일이 잘렸거나 손상) 공개하지 않고 실패시킨다.
    async function importRefChunks({ name, count, chunkCount, nextChunk, onProgress, isCancelled }) {
      if (!name || !(count > 0) || !(chunkCount > 0)) throw new Error('nothing to import');
      const gen = newGen();
      const total = chunkCount;
      let written = 0;
      const blooms = [];
      const old = await getMeta(name);

      // 1) 진행 중 표시 — 끊기면 다음 실행에서 이 기록을 보고 조각을 치운다.
      await run('imports', 'readwrite', (tx) => { tx.objectStore('imports').put({ gen, chunkCount: total }, name); });

      try {
        // 2) 조각 쓰기(+색인 계산). 배치마다 한 트랜잭션, 배치 사이에 화면이 숨 쉴 틈을 준다.
        for (let start = 0; start < total; start += BATCH) {
          if (isCancelled && isCancelled()) throw Object.assign(new Error('cancelled'), { cancelled: true });
          const end = Math.min(start + BATCH, total);
          const batch = [];
          for (let i = start; i < end; i++) {
            const got = await nextChunk(i);
            const chunkItems = Array.isArray(got) ? got : (got && got.items);
            if (!Array.isArray(chunkItems) || chunkItems.length === 0) throw new Error('import source ended early at chunk ' + i);
            written += chunkItems.length;
            batch.push({ key: chunkKey(name, gen, i), value: chunkItems.map(R.packItem) });
            blooms[i] = (!Array.isArray(got) && got.bloom) ? got.bloom : R.buildBloom(chunkItems);
          }
          await run('chunks', 'readwrite', (tx) => {
            const st = tx.objectStore('chunks');
            batch.forEach((b) => st.put(b.value, b.key));
          });
          if (onProgress) onProgress(end, total);
          await new Promise((r) => setTimeout(r, 0));
        }

        // 3) 색인 → 4) 공개(meta 교체 + 진행 중 표시 삭제)를 한 트랜잭션으로.
        if (written !== count) throw new Error('import count mismatch: expected ' + count + ', got ' + written);
        const meta = { name, gen, count, chunkCount: total, chunkSize: R.CHUNK_SIZE, format: R.FORMAT_VERSION, savedAt: new Date().toISOString() };
        await run(['index', 'meta', 'imports'], 'readwrite', (tx) => {
          tx.objectStore('index').put({ gen, blooms }, name);
          tx.objectStore('meta').put(meta, name);
          tx.objectStore('imports').delete(name);
        });
        _indexCache = null;

        // 5) 같은 이름의 옛 자료 정리(실패해도 새 자료는 이미 공개됐고, 남은 조각은 다음 정리 때 치워진다).
        if (old && old.gen !== gen) await deleteChunks(name, old.gen, old.chunkCount).catch((e) => console.warn('[ref_store_db_common.js]', e));
        return meta;
      } catch (err) {
        // 실패/취소: 쓴 조각을 치우고 진행 중 표시를 지운다(치우지 못해도 다음 실행의 cleanupOrphans가 한다).
        await deleteChunks(name, gen, total).catch(() => { /* 다음 정리 때 */ });
        await run('imports', 'readwrite', (tx) => { tx.objectStore('imports').delete(name); }).catch(() => { /* 다음 정리 때 */ });
        throw err;
      }
    }

    function deleteChunks(name, gen, chunkCount) {
      const BATCH_DEL = 200;
      let p = Promise.resolve();
      for (let s = 0; s < chunkCount; s += BATCH_DEL) {
        const end = Math.min(s + BATCH_DEL, chunkCount);
        p = p.then(() => run('chunks', 'readwrite', (tx) => {
          const st = tx.objectStore('chunks');
          for (let i = s; i < end; i++) st.delete(chunkKey(name, gen, i));
        }));
      }
      return p;
    }

    // ── 삭제 ── meta를 먼저 지워 목록/검색에서 바로 사라지게 하고, 조각은 뒤이어 지운다.
    async function deleteRef(name) {
      const meta = await getMeta(name);
      if (!meta) return false;
      await run(['meta', 'index'], 'readwrite', (tx) => { tx.objectStore('meta').delete(name); tx.objectStore('index').delete(name); });
      _indexCache = null;
      await deleteChunks(name, meta.gen, meta.chunkCount);
      return true;
    }

    // ── 읽기 ──
    // 조각별 색인 목록. 가장 최근 것 하나는 메모리에 둔다.
    async function readIndex(meta) {
      if (_indexCache && _indexCache.name === meta.name && _indexCache.gen === meta.gen) return _indexCache.blooms;
      const rec = await getOne('index', meta.name);
      if (!rec || rec.gen !== meta.gen) throw new Error('reference index missing: ' + meta.name);
      _indexCache = { name: meta.name, gen: meta.gen, blooms: rec.blooms };
      return rec.blooms;
    }

    // 조각 하나의 항목(압축 배열 그대로). 화면에 쓸 때 R.unpackItem으로 푼다.
    async function readChunk(meta, n) {
      const v = await getOne('chunks', chunkKey(meta.name, meta.gen, n));
      if (!v) throw new Error('reference chunk missing: ' + meta.name + '#' + n);
      return v;
    }

    // 순번(1부터, 저장된 순서) from~to 사이 항목을 풀어서 돌려준다. 해당 조각만 읽는다(범위 복사용).
    async function readRange(meta, from, to) {
      const size = meta.chunkSize;
      const a = Math.max(1, Math.floor(from)), b = Math.min(meta.count, Math.floor(to));
      if (!(a <= b)) return [];
      const out = [];
      for (let c = Math.floor((a - 1) / size); c <= Math.floor((b - 1) / size); c++) {
        const chunk = await readChunk(meta, c);
        for (let i = 0; i < chunk.length; i++) {
          const pos = c * size + i + 1;
          if (pos >= a && pos <= b) out.push(R.unpackItem(chunk[i]));
        }
      }
      return out;
    }

    // ── 무결성 점검 ── 저장소 점검 화면(js/storage_health_ui.js)이 부른다. 참고자료마다 확인한다:
    //  · 검색 색인 기록이 있고 조각 수와 같은가  · 모든 조각이 있는가  · 마지막 조각을 뺀 조각의 크기가 맞는가  · 항목 수 합이 선언과 같은가
    // 하나라도 어긋나면 그 참고자료는 검색 결과가 빠지거나 읽기 오류가 날 수 있으니 원본 파일에서 다시 가져오라고 안내한다.
    // 반환: [{ name, count, ok, problems: ['index-missing' | 'index-count' | 'chunk-missing:3' | 'chunk-size:2' | 'count:실제/선언', ...] }]
    async function verifyAll(onProgress) {
      const metas = await listRefs();
      const results = [];
      for (let mi = 0; mi < metas.length; mi++) {
        const meta = metas[mi];
        const problems = [];
        let idx = null;
        try { idx = await getOne('index', meta.name); } catch (e) { console.warn('[ref_store_db_common.js]', e); }
        if (!idx || idx.gen !== meta.gen) problems.push('index-missing');
        else if (!Array.isArray(idx.blooms) || idx.blooms.length !== meta.chunkCount) problems.push('index-count');
        let total = 0;
        for (let i = 0; i < meta.chunkCount && problems.length < 10; i++) {
          let v = null;
          try { v = await getOne('chunks', chunkKey(meta.name, meta.gen, i)); } catch (e) { console.warn('[ref_store_db_common.js]', e); }
          if (!v) { problems.push('chunk-missing:' + i); continue; }
          total += v.length;
          if (i < meta.chunkCount - 1 && v.length !== meta.chunkSize) problems.push('chunk-size:' + i);
        }
        if (problems.length === 0 && total !== meta.count) problems.push('count:' + total + '/' + meta.count);
        results.push({ name: meta.name, count: meta.count, ok: problems.length === 0, problems });
        if (onProgress) onProgress(mi + 1, metas.length);
      }
      return results;
    }

    // ── 고아 정리 ── 앱을 켤 때 한 번. 끊긴 가져오기의 조각과 imports 기록을 치운다.
    // 이미 공개된(meta가 같은 gen인) 가져오기라면 기록만 지운다.
    async function cleanupOrphans() {
      const box = await run('imports', 'readonly', (tx) => {
        const out = {};
        const k = tx.objectStore('imports').getAllKeys();
        const v = tx.objectStore('imports').getAll();
        k.onsuccess = (e) => { out.keys = e.target.result; };
        v.onsuccess = (e) => { out.vals = e.target.result; };
        return out;
      });
      let cleaned = 0;
      for (let i = 0; i < (box.keys || []).length; i++) {
        const name = box.keys[i], rec = box.vals[i];
        const meta = await getMeta(name);
        if (!meta || meta.gen !== rec.gen) { await deleteChunks(name, rec.gen, rec.chunkCount); cleaned++; }
        await run('imports', 'readwrite', (tx) => { tx.objectStore('imports').delete(name); });
      }
      return cleaned;
    }

    return { open, listRefs, getMeta, importRef, importRefChunks, deleteRef, readIndex, readChunk, readRange, verifyAll, cleanupOrphans, chunkKey };
  }

  window.App = window.App || {};
  window.App.RefStore = Object.assign(window.App.RefStore || {}, { createDb: create });
})();
