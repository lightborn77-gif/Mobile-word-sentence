/*
 * 역할 구분:
 * - 성격: 공통 로직(브라우저 스트림 API만 사용 — 저장소/DOM 접근 없음)
 * - 주 책임: "참고자료를 포함한 백업"(형식 v2)을 조각조각 만들고(압축), 조각조각 읽는다
 * - DOM 직접 접근: 없음
 * - 플랫폼 의존: CompressionStream/DecompressionStream/ReadableStream/Blob/Response를 쓴다(없으면 압축 없이 만든다).
 * - 어떤 키/참고자료를 담을지, 복원해서 어디에 쓸지는 js/backup_refs.js가 정한다.
 */

/* ========== 📦 Backup Stream Common (백업 형식 v2) ========== */
/**
 * 형식 v1(기존): JSON 하나 `{app, backupVersion:1, savedAt, data:{키:값}}` — 통째로 읽고 JSON.parse해야 해서
 * 백업이 커지면 복원 때 메모리가 파일 크기의 3~4배까지 오른다. 참고자료(수십만 문장)를 담기엔 맞지 않는다.
 *
 * 형식 v2(참고자료 포함 백업): 한 줄에 JSON 하나씩인 텍스트(NDJSON)를 gzip으로 압축한 파일.
 *   {"t":"h", app, backupVersion:2, savedAt, compressed, indexVersion, excludedRefs, refs:[{name,count,chunkCount,chunkSize,format,savedAt}]}   머리(첫 줄)
 *   {"t":"k", k:"저장소 키", v:"값(문자열)"}                                                                        학습 데이터 키 하나
 *   {"t":"c", r:참고자료 번호, i:조각 번호, items:[압축된 항목...], bloom:{m, b:"base64"}}                          참고자료 조각 하나(+그 조각의 검색 색인)
 *   {"t":"e"}                                                                                                       끝 표시(없으면 잘린 파일)
 * 쓰는 쪽은 한 줄씩 바로 압축 스트림에 흘려보내고 읽는 쪽은 한 줄씩 풀어, 한 번에 한 줄만 메모리에 둔다.
 * gzip 체크섬과 끝 표시 두 겹으로 잘린/깨진 파일을 잡는다. 압축을 못 쓰는 브라우저면 같은 내용을 압축 없이
 * 만든다(첫 줄이 `{"t":"h"`로 시작해서 v1과 구분된다).
 */
(function () {
  "use strict";

  const APP_ID = 'ws_mobile_typing_practice';
  const FORMAT = 2;

  // 색인(Uint8Array) ↔ 글자(base64). 한 번에 너무 많은 인자를 넘기지 않게 8192바이트씩 끊어 변환한다.
  function encodeBits(bits) {
    let s = '';
    for (let i = 0; i < bits.length; i += 8192) s += String.fromCharCode.apply(null, bits.subarray(i, i + 8192));
    return btoa(s);
  }
  function decodeBits(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  // 파일 속 색인 한 개가 모양이 맞는지(m 비트, 바이트 수 = m/8). 틀리면 null.
  function readBloomField(f) {
    if (!f || !(f.m > 0) || typeof f.b !== 'string') return null;
    let bits;
    try { bits = decodeBits(f.b); } catch { return null; }
    return bits.length * 8 === f.m ? { m: f.m, bits } : null;
  }

  function canCompress() {
    return typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
  }

  // ── 쓰기 ──
  // source = {
  //   savedAt, compress(bool),
  //   keys: [저장소 키...], readKey: async (k) => 문자열|null,
  //   refs: [{ meta, readChunk: async (i) => 압축된 항목 배열 }],
  //   onProgress(done, total)  // 줄 단위
  // }
  async function* buildLines(source) {
    const refs = source.refs || [];
    const chunkTotal = refs.reduce((s, r) => s + r.meta.chunkCount, 0);
    const total = source.keys.length + chunkTotal + 2;
    let done = 0;
    const tick = () => { done++; if (source.onProgress) source.onProgress(done, total); };

    yield JSON.stringify({ t: 'h', app: APP_ID, backupVersion: FORMAT, savedAt: source.savedAt, compressed: !!source.compress, indexVersion: source.indexVersion || 0, excludedRefs: source.excludedRefs || [], refs: refs.map((r) => r.meta) });
    tick();
    for (const k of source.keys) {
      const v = await source.readKey(k);
      if (v !== null && v !== undefined) yield JSON.stringify({ t: 'k', k, v });
      tick();
    }
    for (let ri = 0; ri < refs.length; ri++) {
      for (let i = 0; i < refs[ri].meta.chunkCount; i++) {
        const rec = { t: 'c', r: ri, i, items: await refs[ri].readChunk(i) };
        // 색인을 같이 담으면 복원 때 다시 계산하지 않아도 된다(폰에서는 복원 시간의 대부분이 색인 계산이다).
        const bloom = refs[ri].readBloom ? await refs[ri].readBloom(i) : null;
        if (bloom) rec.bloom = { m: bloom.m, b: encodeBits(bloom.bits) };
        yield JSON.stringify(rec);
        tick();
      }
    }
    yield JSON.stringify({ t: 'e' });
    tick();
  }

  // 한 줄씩 만들어 스트림에 흘려 넣고(끌어당기는 방식이라 소비 속도에 맞춰 만든다), 압축해서 Blob 하나로 모은다.
  async function build(source) {
    const gen = buildLines(source);
    const enc = new TextEncoder();
    let stream = new ReadableStream({
      async pull(controller) {
        try {
          const r = await gen.next();
          if (r.done) controller.close(); else controller.enqueue(enc.encode(r.value + '\n'));
        } catch (e) { controller.error(e); }
      },
      cancel() { return gen.return(); }
    });
    if (source.compress && canCompress()) stream = stream.pipeThrough(new CompressionStream('gzip'));
    return new Response(stream).blob();
  }

  // ── 읽기 ──
  // 'v2'(참고자료 포함 형식) | 'v1'(기존 JSON). 앞 몇 바이트만 본다.
  async function sniff(blob) {
    const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    if (head[0] === 0x1f && head[1] === 0x8b) return 'v2';
    return new TextDecoder().decode(head).startsWith('{"t":"h"') ? 'v2' : 'v1';
  }

  async function* readLines(blob) {
    const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    let stream = blob.stream();
    if (head[0] === 0x1f && head[1] === 0x8b) {
      if (!canCompress()) throw new Error('This browser cannot read compressed backups');
      stream = stream.pipeThrough(new DecompressionStream('gzip'));
    }
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    // 한 줄이 수 MB~수십 MB일 수 있다(리스트 본문 하나가 한 줄). 읽은 조각을 계속 이어 붙이면서 그 안에서 줄바꿈을 찾으면
    // 이어 붙인 문자열을 매번 평탄화(복사)하게 되어 줄 길이의 제곱에 비례해 느려진다(실측: 10개 리스트 복원 57초).
    // 그래서 조각은 배열에 모아 두고, 줄바꿈은 "새로 받은 조각 안에서만" 찾고, 줄이 끝날 때 한 번만 합친다(선형 시간).
    let parts = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      let pos = 0, idx;
      while ((idx = value.indexOf('\n', pos)) !== -1) {
        parts.push(value.slice(pos, idx));
        yield parts.length === 1 ? parts[0] : parts.join('');
        parts = [];
        pos = idx + 1;
      }
      if (pos < value.length) parts.push(value.slice(pos));
    }
    if (parts.length) yield parts.join('');
  }

  // 파일을 열어 머리를 읽고 { header, next(), peek() }를 돌려준다. next()는 다음 기록(키/조각)을 주고, 끝 표시를 만나면 null.
  // 끝 표시 없이 끝나면(잘린 파일) 예외를 던진다.
  async function open(blob) {
    const it = readLines(blob);
    const first = await it.next();
    if (first.done) throw new Error('empty backup');
    let header;
    try { header = JSON.parse(first.value); } catch { throw new Error('invalid backup header'); }
    if (!header || header.t !== 'h' || header.app !== APP_ID || header.backupVersion !== FORMAT) throw new Error('unsupported backup app/version');

    let peeked;   // undefined = 아직 안 읽음, null = 끝
    async function pull() {
      const r = await it.next();
      if (r.done) throw new Error('backup truncated (no end marker)');
      let rec;
      try { rec = JSON.parse(r.value); } catch { throw new Error('invalid backup record'); }
      return rec.t === 'e' ? null : rec;
    }
    return {
      header,
      async peek() { if (peeked === undefined) peeked = await pull(); return peeked; },
      async next() { if (peeked !== undefined) { const r = peeked; peeked = undefined; return r; } return pull(); }
    };
  }

  // 복원하기 전에 파일 전체를 한 번 훑어 온전한지 확인한다(아무것도 저장하지 않는다). 잘린 파일이나 개수가 안 맞는 파일을
  // 학습 데이터를 교체한 "뒤에" 알게 되면 반쯤 복원된 상태가 되므로, 적용 전에 거른다. 한 번에 한 줄만 메모리에 둔다.
  async function verify(blob) {
    const rd = await open(blob);
    const refs = rd.header.refs || [];
    const seen = refs.map(() => ({ items: 0, next: 0 }));
    let keys = 0;
    for (let rec = await rd.next(); rec; rec = await rd.next()) {
      if (rec.t === 'k') {
        if (typeof rec.k !== 'string' || typeof rec.v !== 'string') throw new Error('invalid backup value');
        keys++;
      } else if (rec.t === 'c') {
        const s = seen[rec.r];
        if (!s || !Array.isArray(rec.items)) throw new Error('invalid backup chunk');
        if (rec.bloom !== undefined && !readBloomField(rec.bloom)) throw new Error('invalid backup index');
        if (rec.i !== s.next) throw new Error('backup chunk out of order');
        s.next++;
        s.items += rec.items.length;
      } else {
        throw new Error('unknown backup record');
      }
    }
    refs.forEach((m, i) => { if (seen[i].items !== m.count) throw new Error('backup item count mismatch: ' + m.name); });
    return { header: rd.header, keys };
  }

// 학습 데이터 키를 복원한다(open()이 돌려준 reader에서 키 기록을 읽는 만큼).
//  · 작은 키(hot: 설정·목록 인덱스 등)는 파일 앞쪽에 모여 있다 → 한 번에 교체한다(storage.restoreAll — 기존 데이터를 전부 지우고 채움).
//  · 큰 키(cold: 리스트 본문·진행기록)는 하나씩 디스크에 쓰고 다 쓰일 때까지 기다린 뒤 다음 값을 읽는다(storage.setAsync).
//    메모리에는 값 하나 분량만 올라간다 — 모든 키를 한 객체로 모아 넘기면 학습 데이터 크기의 2배까지 오른다(큰 리스트 10개에서 최대 500MB).
// 작은 키가 큰 키 뒤에 나오는 파일도 하나씩 쓰는 쪽으로 처리되어 틀리지 않는다.
// 중간에 실패하면 이미 지운 기존 데이터는 돌아오지 않는다 — 같은 백업 파일로 다시 복원하면 처음부터 채워진다.
// onReplaced(): restoreAll 직후(= 기존 데이터가 지워진 시점)에 한 번 불린다. 호출한 쪽이 "이제 중단되면 반쯤 복원된 상태"임을 알도록.
  async function restoreKeys(rd, storage, onProgress, onReplaced) {
    const hot = {};
    let rec = await rd.peek();
    while (rec && rec.t === 'k' && !storage.isCold(rec.k)) {
      if (typeof rec.v !== 'string') throw new Error('invalid backup value for key: ' + rec.k);
      hot[rec.k] = rec.v;
      await rd.next();
      rec = await rd.peek();
    }
    await storage.restoreAll(hot);
    if (onReplaced) onReplaced();
    const hotCount = Object.keys(hot).length;
    let rest = 0;
    while (rec && rec.t === 'k') {
      if (typeof rec.v !== 'string') throw new Error('invalid backup value for key: ' + rec.k);
      await rd.next();
      await storage.setAsync(rec.k, rec.v);
      rest++;
      if (onProgress) onProgress(hotCount + rest);
      rec = await rd.peek();
    }
    return { hot: hotCount, rest };
  }

  // ── 크기 어림 ──
  // 글 조각을 실제로 gzip해 보고 압축률(압축 후/전)을 돌려준다. 압축을 못 쓰면 1.
  async function gzipRatio(text) {
    if (!canCompress() || !text) return 1;
    const raw = new Blob([text]);
    const out = await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    return Math.min(1, out.size / Math.max(1, raw.size));
  }

  window.App = window.App || {};
  window.App.BackupStream = { APP_ID, FORMAT, canCompress, build, sniff, open, verify, restoreKeys, gzipRatio, encodeBits, decodeBits, readBloomField };
})();
