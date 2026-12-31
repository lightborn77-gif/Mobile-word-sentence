/*
 * 역할 구분:
 * - 성격: 공통 로직(순수 함수)
 * - 주 책임: 텍스트 파일 여러 개를 zip 하나로 묶기(내 리스트의 "선택 내보내기"용)
 * - DOM 직접 접근: 없음
 */

/* ========== 🗜️ Zip Common (압축 없이 묶기만 하는 zip) ========== */
(function () {
  "use strict";

  // 압축하지 않고 담기만 한다(store) — 브라우저 하한(Safari 15.4)에 압축 API가 없고, 리스트 txt는 작아서 라이브러리를 들일 만큼 득이 없다.
  const FLAG_UTF8 = 0x0800;   // 이 표시가 없으면 압축 푸는 앱이 한글·한자·가나 파일 이름을 깨뜨린다
  const VERSION = 20;

  let _crcTable = null;
  function crc32(bytes) {
    if (!_crcTable) {
      _crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        _crcTable[n] = c >>> 0;
      }
    }
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = _crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  // 대소문자만 다른 이름도 겹친 것으로 본다 — 윈도우·안드로이드 저장소에서는 풀 때 서로 덮어쓴다.
  function uniqueName(name, used) {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let out = name;
    for (let n = 2; used.has(out.normalize('NFC').toLowerCase()); n++) out = `${base} (${n})${ext}`;
    used.add(out.normalize('NFC').toLowerCase());
    return out;
  }

  // [size, value] 목록을 리틀 엔디언 바이트로 만든다(zip 머리말은 전부 2·4바이트 정수다).
  function _header(fields) {
    const view = new DataView(new ArrayBuffer(fields.reduce((sum, f) => sum + f[0], 0)));
    let pos = 0;
    for (const [size, value] of fields) {
      if (size === 2) view.setUint16(pos, value, true); else view.setUint32(pos, value, true);
      pos += size;
    }
    return new Uint8Array(view.buffer);
  }

  // files: [{ fileName, text }] → zip 내용 조각 배열(Blob 생성자·App.UI.downloadFile에 그대로 넘긴다).
  function build(files, now) {
    const d = now || new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const enc = new TextEncoder();
    const used = new Set();
    const body = [], central = [];
    let offset = 0, centralSize = 0;
    for (const f of files) {
      const name = enc.encode(uniqueName(f.fileName, used));
      const data = enc.encode(f.text);
      // 파일 앞 머리말과 끝쪽 목록이 똑같이 갖는 부분
      const common = [[2, VERSION], [2, FLAG_UTF8], [2, 0], [2, time], [2, date], [4, crc32(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
      const local = _header([[4, 0x04034B50]].concat(common));
      const entry = _header([[4, 0x02014B50], [2, VERSION]].concat(common, [[2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]));
      body.push(local, name, data);
      central.push(entry, name);
      offset += local.length + name.length + data.length;
      centralSize += entry.length + name.length;
    }
    const end = _header([[4, 0x06054B50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, centralSize], [4, offset], [2, 0]]);
    return body.concat(central, [end]);
  }

  window.App = window.App || {};
  window.App.Zip = { build };
})();
