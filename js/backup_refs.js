/*
 * 역할 구분:
 * - 성격: 플랫폼(UI) 연결 — 참고자료를 포함한 백업/복원
 * - 주 책임: "참고자료 포함" 체크박스와 크기 안내, 포함 백업 만들기(압축·조각 조립), 포함 백업 복원, 복원 전 안내 문구
 * - DOM 직접 접근: 있음(체크박스 줄)
 * - 파일 형식은 core/js/backup_stream_common.js, 참고자료 저장은 core/js/ref_store_db_common.js.
 * - 평소 백업(참고자료 제외)도 이 파일의 v2 형식으로 만든다. v1(압축 없는 JSON 하나)은 js/backup_restore.js의
 *   예비 경로와 옛 v1 파일 복원용이다.
 */

(function () {
  "use strict";

  const App = window.App;
  if (!App || !App.BackupStream || !App.RefStore || !App.RefStore.db) return;

  const BS = App.BackupStream;
  const R = App.RefStore;
  const db = R.db;

  const SAMPLE_CHUNKS = 12;  // 크기를 어림하려고 참고자료마다 읽어 보는 조각 수

  function mbText(bytes) {
    const mb = bytes / 1048576;
    return (mb < 10 ? mb.toFixed(1) : String(Math.round(mb))) + ' MB';
  }

  // ── 크기 어림 ──
  // 참고자료: 조각 몇 개를 실제로 읽어 문장당 크기와 gzip 압축률을 잰 뒤 전체로 늘린다.
  // 학습 데이터: 저장된 값의 크기를 더한다. 그 합에 같은 압축률을 곱해 "백업 약 X MB"로 안내한다(어림이라 "약").
  async function estimate() {
    const metas = await db.listRefs();
    let refsRaw = 0;
    let indexBytes = 0;
    let sampleText = '';
    for (const meta of metas) {
      const step = Math.max(1, Math.floor(meta.chunkCount / SAMPLE_CHUNKS));
      let bytes = 0, items = 0;
      for (let i = 0; i < meta.chunkCount && items < SAMPLE_CHUNKS * meta.chunkSize; i += step) {
        const chunk = await db.readChunk(meta, i);
        const text = JSON.stringify(chunk);
        bytes += new Blob([text]).size;   // 글자 수가 아니라 실제 바이트(일본어·한글은 3바이트라 글자 수로 세면 크게 모자란다)
        items += chunk.length;
        if (sampleText.length < 1500000) sampleText += text;
      }
      refsRaw += items > 0 ? (bytes / items) * meta.count : 0;
      // 검색 색인도 백업에 담긴다(복원이 빨라지는 대신 파일이 커진다). 색인은 무작위에 가까운 비트라 압축이 거의 안 되므로
      // 압축률을 곱하지 않고 크기 그대로 더한다(base64로 늘었다가 gzip이 되돌리므로 원래 바이트 수와 비슷하다).
      for (const bloom of await db.readIndex(meta)) indexBytes += bloom.bits.length;
    }
    let kvRaw = 0;
    let kvSample = '';
    for (const k of App.Storage.keys()) {
      const v = await App.Storage.getRawAsync(k, null);
      if (v === null) continue;
      kvRaw += new Blob([v]).size;
      if (kvSample.length < 1500000) kvSample += v.slice(0, 200000);
    }
    const ratio = await BS.gzipRatio(sampleText);
    const kvRatio = await BS.gzipRatio(kvSample);   // 학습 데이터(리스트 JSON)는 참고자료와 압축률이 달라서 따로 잰다
    // 색인은 실측으로 원래 바이트 수의 약 1.15배가 된다(base64 + JSON 줄 + gzip이 다 못 되돌리는 몫).
    indexBytes *= 1.15;
    return { refsBytes: refsRaw * ratio + indexBytes, totalBytes: refsRaw * ratio + kvRaw * kvRatio + indexBytes, refCount: metas.length, compressed: BS.canCompress() };
  }

  // ── 체크박스 줄 ──
  const rowEl = document.getElementById('backupIncludeRefsRow');
  const checkEl = document.getElementById('backupIncludeRefs');
  const infoEl = document.getElementById('backupIncludeRefsInfo');
  const labelEl = document.getElementById('backupIncludeRefsLabel');
  // 크기 안내 문장이 나오면("참고자료 약 N MB 포함, 백업 약 X MB") 그 문장이 라벨을 대신한다 — 두 문구가 겹쳐 보이지 않게.
  function setInfo(text, replacesLabel) {
    infoEl.textContent = text;
    if (labelEl) labelEl.style.display = replacesLabel ? 'none' : '';
  }
  let _refreshSeq = 0;

  function includeChecked() { return !!(checkEl && checkEl.checked && rowEl && rowEl.style.display !== 'none'); }

  // 참고자료가 하나라도 있을 때만 줄을 보인다. 체크돼 있으면 크기 안내를 다시 계산한다.
  async function refresh() {
    if (!rowEl || !checkEl || !infoEl) return;
    const seq = ++_refreshSeq;
    let count = 0;
    try { count = (await db.listRefs()).length; } catch (e) { console.warn('[backup_refs.js]', e); }
    if (seq !== _refreshSeq) return;
    rowEl.style.display = count > 0 ? 'flex' : 'none';
    if (count === 0) { checkEl.checked = false; setInfo('', false); return; }
    if (!checkEl.checked) { setInfo('', false); return; }
    setInfo(' · ' + App.I18N.pick('크기 계산 중…', 'Calculating size…'), false);
    try {
      const e = await estimate();
      if (seq !== _refreshSeq) return;
      setInfo(App.I18N.pick(`참고자료 약 ${mbText(e.refsBytes)} 포함, 백업 약 ${mbText(e.totalBytes)}`, `Reference data ≈ ${mbText(e.refsBytes)} included, backup ≈ ${mbText(e.totalBytes)}`) +
        (e.compressed ? '' : App.I18N.pick(' (이 브라우저는 압축을 못 해서 더 커요)', ' (this browser cannot compress, so it is larger)')), true);
    } catch (err) {
      console.warn('[backup_refs.js]', err);
      setInfo('', false);
    }
  }
  if (checkEl) checkEl.addEventListener('change', () => { refresh(); });

  // ── 백업 만들기(형식 v2: 압축 + 한 줄씩) ──
  // 평소 백업(includeRefs=false)도 이 형식이다: 학습 데이터가 크면 파일이 수십 배 줄고(실측 75MB → 4MB), 복원 때 리스트를
  // 하나씩 읽어 쓸 수 있어 폰 메모리 부담이 없다. includeRefs=true면 참고자료(조각 + 검색 색인)도 함께 담는다.
  async function backup(target, includeRefs) {
    const allMetas = await db.listRefs();
    const metas = includeRefs ? allMetas : [];
    // 참고자료를 뺀 백업엔 "어떤 참고자료가 있었는지"만 적어 둔다 — 복원 때 "다시 불러와야 한다"고 정확히 안내하려고.
    const excludedRefs = includeRefs ? [] : allMetas.map((m) => ({ name: m.name, count: m.count }));
    const compress = BS.canCompress();
    const ui = App.RefImport && App.RefImport.progress ? App.RefImport.progress(() => { /* 취소 없음 */ }, App.I18N.pick('백업 만드는 중', 'Creating backup'), false) : null;
    try {
      const savedAt = new Date().toISOString();
      // 검색 색인도 같이 담는다: 복원 때 색인을 다시 계산하지 않아도 돼서, 폰에서 복원 시간의 대부분이 사라진다.
      const refs = [];
      for (const meta of metas) {
        const blooms = await db.readIndex(meta);
        refs.push({ meta, readChunk: (i) => db.readChunk(meta, i), readBloom: async (i) => blooms[i] });
      }
      const blob = await BS.build({
        savedAt, compress, indexVersion: R.INDEX_VERSION, excludedRefs,
        keys: App.Storage.keys(),
        readKey: (k) => App.Storage.getRawAsync(k, null),
        refs,
        onProgress: (done, total) => { if (ui) ui.set(App.I18N.pick(`백업 만드는 중 ${Math.round(done / total * 100)}%`, `Creating backup ${Math.round(done / total * 100)}%`), (done / total) * 100); }
      });
      const name = `backup_${App.Time.localDateKey()}` +(includeRefs ? '_refs' : '') + '.ndjson' + (compress ? '.gz' : '');
      const mime = compress ? 'application/gzip' : 'application/x-ndjson';
      if (App.BackupTarget && App.BackupTarget.deliver) return await App.BackupTarget.deliver({ handle: target, kind: includeRefs ? 'refs' : 'full', parts: blob, name, mime });
      App.UI.downloadFile(name, [blob], mime);
      return 'download';
    } finally {
      if (ui) ui.close();
    }
  }

  // ── 복원 ──
  async function sniff(file) { return BS.sniff(file); }

  function refsNoticeText(metas) {
    if (metas.length === 0) {
      return App.I18N.pick('이 백업에는 참고자료가 들어 있지 않아요. 참고자료는 원본 파일에서 다시 불러와야 합니다.', 'This backup does not include reference data. Import it again from the original files.');
    }
    const names = metas.map((m) => `${m.name} (${Number(m.count).toLocaleString()})`).join(', ');
    return App.I18N.pick(`참고자료 ${metas.length}개가 들어 있어요: ${names}\n같은 이름의 참고자료는 백업 내용으로 바뀌고, 이 기기의 다른 참고자료는 그대로 둡니다.`, `Includes ${metas.length} reference set(s): ${names}\nSets with the same name are replaced; other sets on this device are kept.`);
  }

  function sameBytes(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  // 복원 확인창에 붙일 참고자료 안내. 참고자료가 들어 있으면 그 목록, 없으면(참고자료를 뺀 백업) "다시 불러와야 한다"는 안내 —
  // 단 백업할 때 참고자료가 있었거나(excludedRefs) 이 기기에 지금 참고자료가 있을 때만(안 쓰는 사람에겐 군더더기라서). 아니면 빈 문자열.
  async function noticeFor(header) {
    const metas = header.refs || [];
    if (metas.length > 0) return refsNoticeText(metas);
    const excluded = header.excludedRefs || [];
    let deviceHasRefs;
    try { deviceHasRefs = (await db.listRefs()).length > 0; } catch (e) {
      deviceHasRefs = true;   // 못 읽은 것을 "없음"으로 치면 참고자료가 있는 기기에서 안내가 빠진다 — 있을 수 있다고 보고 안내한다
      console.warn('[backup_refs.js]', e);
    }
    if (excluded.length === 0 && !deviceHasRefs) return '';
    return refsNoticeText([]) + (excluded.length > 0 ? '\n(' + excluded.map((m) => m.name).join(', ') + ')' : '');
  }

  // 참고자료 포함 백업(v2) 복원. 파일은 한 줄씩 읽어 한 번에 한 줄만 메모리에 둔다.
  async function restore(file, input) {
    const _t = App.I18N.bundle();
    const Storage = App.Storage;
    // 적용 전에 파일 전체가 온전한지 먼저 확인한다(잘린 파일을 학습 데이터 교체 "뒤에" 알면 반쯤 복원된 상태가 된다).
    const checking = App.RefImport && App.RefImport.progress ? App.RefImport.progress(() => { /* 취소 없음 */ }, App.I18N.pick('백업 파일 확인 중', 'Checking backup file'), false) : null;
    let rd;
    try {
      await BS.verify(file);
      rd = await BS.open(file);
    } catch (err) {
      console.warn('[backup_refs.js]', err);
      if (checking) checking.close();
      App.UI.notify(_t.restoreFailed || App.I18N.pick('잘못된 백업 파일입니다.', 'Invalid backup file.'));
      input.value = '';
      return;
    }
    if (checking) checking.close();
    const metas = rd.header.refs || [];
    // 덮어쓰기 확인 전에 "이 파일에 참고자료가 있는지"를 먼저 알린다.
    const notice = await noticeFor(rd.header);
    const confirmMsg = (_t.restoreConfirm || App.I18N.pick('백업 파일로 복원하면 현재 기기의 모든 데이터(단어장, 학습기록, 설정 등)가 백업 시점 내용으로 완전히 교체됩니다. 계속할까요?', 'Restoring replaces all data on this device with the backup. Continue?')) + (notice ? '\n\n' + notice : '');
    if (!(await App.UI.confirmAction(confirmMsg, { okLabel: App.I18N.pick('복원', 'Restore') })) || !(await App.Backup.confirmAfterAutoBackup())) { input.value = ''; return; }

    window.App.Backup = window.App.Backup || {};
    window.App.Backup.restoreInProgress = true;   // 복원 중에는 지연 저장이 복원 결과를 덮어쓰지 않게(js/backup_restore.js와 같은 이유)
    const ui = App.RefImport && App.RefImport.progress ? App.RefImport.progress(() => { /* 취소 없음 */ }, App.I18N.pick('백업 복원 중', 'Restoring backup'), false) : null;
    let keysRestored = false;
    let replaced = false;   // 기존 데이터가 이미 지워졌는가(그 뒤에 멈추면 반쯤 복원된 상태)
    // 복원이 몇십 초 걸릴 수 있어서 화면이 꺼지지 않게 한다(폰에서 꺼지면 복원이 중간에 멈춘다). 끝나면 새로고침되므로 따로 풀지 않는다.
    try { if (App.Engine && App.Engine.WakeLock) App.Engine.WakeLock.acquire(); } catch (e) { console.warn('[backup_refs.js]', e); }
    try {
      // 1) 학습 데이터(키) — 작은 키는 한 번에 교체하고, 큰 키(리스트 본문·진행기록)는 하나씩 쓴다(메모리를 값 하나 분량으로).
      if (ui) ui.set(App.I18N.pick('학습 데이터 복원 중…', 'Restoring study data…'), 0);
      await BS.restoreKeys(rd, Storage, (n) => { if (ui) ui.set(App.I18N.pick(`학습 데이터 복원 중… (${n}개)`, `Restoring study data… (${n})`), 0); }, () => { replaced = true; });
      keysRestored = true;

      // 2) 참고자료 — 하나씩, 조각을 받는 대로 써 내려간다(이름이 같으면 db가 한 번에 바꿔치기).
      for (let r = 0; r < metas.length; r++) {
        const meta = metas[r];
        let buffer = [];
        let expect = 0;
        const chunkTotal = Math.ceil(meta.count / R.CHUNK_SIZE);
        // 파일에 담긴 색인을 그대로 쓸 수 있는 조건: 압축 파일(gzip 체크섬으로 손상이 걸러진다), 같은 색인 규칙 버전,
        // 같은 조각 크기. 하나라도 다르면 색인을 다시 만든다. 쓰는 경우에도 첫 조각은 새로 계산해 파일의 값과
        // 바이트 단위로 비교한다 — 규칙이 몰래 바뀌었는데 버전을 안 올린 경우를 잡아낸다(틀린 색인은 검색 결과를 조용히 빠뜨린다).
        let trust = !!rd.header.compressed && rd.header.indexVersion === R.INDEX_VERSION && meta.chunkSize === R.CHUNK_SIZE;
        let firstChecked = false;
        const nextChunk = async () => {
          if (trust) {
            const rec = await rd.peek();
            const lastChunk = rec && rec.i === chunkTotal - 1;
            const bloom = rec && rec.t === 'c' && rec.r === r && rec.bloom ? BS.readBloomField(rec.bloom) : null;
            if (!rec || !bloom || rec.i !== expect || (!lastChunk && rec.items.length !== R.CHUNK_SIZE) || buffer.length > 0) {
              trust = false;   // 색인이 없거나 모양이 다르면 아래 일반 경로(다시 만들기)로 넘어간다 — 이 기록은 아직 안 읽었다
            } else {
              expect++;
              await rd.next();
              const items = rec.items.map(R.unpackItem);
              if (!firstChecked) {
                firstChecked = true;
                const fresh = R.buildBloom(items);
                if (fresh.m !== bloom.m || !sameBytes(fresh.bits, bloom.bits)) { trust = false; return { items, bloom: fresh }; }
              }
              return { items, bloom };
            }
          }
          while (buffer.length < R.CHUNK_SIZE) {
            const rec = await rd.peek();
            if (!rec || rec.t !== 'c' || rec.r !== r) break;
            if (rec.i !== expect) throw new Error('backup chunk out of order');
            expect++;
            await rd.next();
            for (const p of rec.items) buffer.push(R.unpackItem(p));
          }
          return buffer.splice(0, R.CHUNK_SIZE);
        };
        const total = Math.ceil(meta.count / R.CHUNK_SIZE);
        await db.importRefChunks({
          name: meta.name, count: meta.count, chunkCount: total, nextChunk,
          onProgress: (done, tot) => { if (ui) ui.set(App.I18N.pick(`참고자료 "${meta.name}" 복원 중 (${r + 1}/${metas.length}) ${Math.round(done / tot * 100)}%`, `Restoring "${meta.name}" (${r + 1}/${metas.length}) ${Math.round(done / tot * 100)}%`), ((r + done / tot) / metas.length) * 100); }
        });
        if (buffer.length > 0) throw new Error('backup has more items than declared: ' + meta.name);
      }
      if (await rd.next() !== null) throw new Error('unexpected extra records');
      if (ui) ui.close();
      await App.UI.notify(_t.restoreDone || App.I18N.pick('복원이 완료되었습니다. 앱을 새로고침합니다.', 'Restore complete. Reloading the app.'));
      location.reload();
    } catch (err) {
      console.warn('[backup_refs.js]', err);
      if (ui) ui.close();
      if (keysRestored || replaced) {
        // 기존 데이터는 이미 지워졌다(되돌릴 수 없다) → 사실대로 알리고, 같은 백업 파일로 다시 복원하면 처음부터 채워진다고 안내한다.
        await App.UI.notify(App.I18N.pick('복원이 중간에 멈췄어요. 같은 백업 파일로 다시 복원해 주세요(파일은 그대로 있어요).', 'The restore stopped partway. Please restore again with the same backup file (the file is unchanged).'));
        location.reload();
      } else {
        App.UI.notify(_t.restoreFailed || App.I18N.pick('잘못된 백업 파일입니다.', 'Invalid backup file.'));
        window.App.Backup.restoreInProgress = false;
      }
    } finally {
      input.value = '';
    }
  }

  App.BackupRefs = { includeChecked, refresh, backup, sniff, restore, estimate, refsNoticeText };
  Promise.resolve(App.Storage && App.Storage.ready).then(refresh).catch(() => { /* 줄은 숨겨 둔다 */ });
})();
