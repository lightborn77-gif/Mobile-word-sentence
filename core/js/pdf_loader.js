/*
 * 역할 구분:
 * - 성격: PDF.js 로드 + PDF 파일 선택 입구
 * - 주 책임: PDF.js 지연 로드(기본 CDN, 오프라인 전용 단일 파일이면 내장 데이터 — 아래 "내장 PDF 자료" 참고),
 *   "PDF 로드" 버튼의 파일 선택 → App.PDF.Import로 넘김
 * - 텍스트 읽기(줄/칸/읽는 순서)는 core/js/pdf_text_reader.js, 단어·뜻 추출은
 *   core/js/pdf_table_extract.js, 미리보기 팝업과 앱 반영은 js/pdf_import.js 책임이다.
 * - DOM 직접 접근: 파일 input 생성/클릭, script 태그 삽입, 내장 자료(#wsPdfPack) 읽기, 로드 실패 alert.
 */

(function () {
  'use strict';

  // core는 App.I18N 없이도 돌아야 하므로(테스트 등), 없으면 폴백 문구를 그대로 쓴다.
  function _t(key, fallback) {
    return window.App?.I18N?.t ? window.App.I18N.t(key, fallback) : fallback;
  }

  // ── 내장 PDF 자료(오프라인 단일 파일 전용) ────────────────────────
  // tools/build-single-file.js --offline 이 만든 ws_mobile_single_offline.html에만
  // <script type="application/json" id="wsPdfPack">이 들어 있다: PDF.js 본체·워커와 한중일 PDF를 읽는
  // 글자 지도(cmaps)·대체 글꼴(standard_fonts)을 base64로 담은 "실행되지 않는 데이터 덩어리"다.
  // 일반 index.html / ws_mobile_single.html(온라인 전용)에는 없으므로 hasEmbedded()가 false →
  // 온라인(CDN)으로만 동작한다. 설정으로 고르는 게 아니라 "파일 종류"로 갈린다:
  // 오프라인 전용 파일은 항상 내장 자료를, 온라인 전용 파일은 항상 CDN을 쓴다.
  let _pack;            // undefined=아직 안 읽음, null=없음, 객체=파싱 결과
  const _decoded = {};  // 'lib'/'worker'/'cmap:이름'/'font:파일' → Uint8Array 캐시

  function _readPack() {
    if (_pack !== undefined) return _pack;
    _pack = null;
    try {
      const el = document.getElementById('wsPdfPack');
      if (el && el.textContent) _pack = JSON.parse(el.textContent);
    } catch (e) { console.warn('wsPdfPack 읽기 실패', e); }
    return _pack;
  }

  function hasEmbedded() { return !!_readPack(); }

  function getEngine() { return hasEmbedded() ? 'embedded' : 'online'; }

  function _bytes(cacheKey, b64) {
    if (_decoded[cacheKey]) return _decoded[cacheKey];
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    _decoded[cacheKey] = out;
    return out;
  }

  function _blobUrl(bytes) {
    return URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
  }

  // 내장 PDF.js 본체를 blob 주소의 <script>로 실행하고, 워커도 blob 주소로 연결한다.
  function _loadEmbedded(resolve, reject) {
    const pack = _readPack();
    const s = document.createElement('script');
    s.src = _blobUrl(_bytes('lib', pack.lib));
    s.onload = function () {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = _blobUrl(_bytes('worker', pack.worker));
      resolve(window.pdfjsLib);
    };
    s.onerror = function () { reject(new Error('embedded pdfjs load failed')); };
    document.head.appendChild(s);
  }

  // docOptions()에 합쳐 넣는 "자산을 네트워크 대신 내장 데이터에서 읽는" 옵션. 내장 엔진이 아니면 null.
  // cMapPacked:true라 이름만 오면(.bcmap 확장자는 baseUrl 쪽에서 붙이던 것) 이름으로 바로 찾는다.
  function embeddedDocOptions() {
    if (getEngine() !== 'embedded') return null;
    const pack = _readPack();
    class EmbeddedCMapReaderFactory {
      async fetch({ name }) {
        const b64 = pack.cmaps && pack.cmaps[name];
        if (!b64) throw new Error('embedded CMap missing: ' + name);
        return { cMapData: _bytes('cmap:' + name, b64), compressionType: 1 /* BINARY */ };
      }
    }
    class EmbeddedStandardFontDataFactory {
      async fetch({ filename }) {
        const b64 = pack.fonts && pack.fonts[filename];
        if (!b64) throw new Error('embedded font missing: ' + filename);
        return _bytes('font:' + filename, b64);
      }
    }
    return {
      CMapReaderFactory: EmbeddedCMapReaderFactory,
      StandardFontDataFactory: EmbeddedStandardFontDataFactory,
      useWorkerFetch: false
    };
  }

  // ── PDF.js 로드 ───────────────────────────────────────────────
  // 이미 로드돼 있으면 바로 resolve. 실패하면 알림을 띄우고 reject한다.
  // 오프라인 전용 파일이면 내장 데이터로 로드하고, 그게 실패하면 온라인 로드로 넘어간다(안전망).
  function ensurePdfJs() {
    return new Promise((resolve, reject) => {
      if (window.pdfjsLib) { resolve(window.pdfjsLib); return; }
      if (getEngine() === 'embedded') {
        _loadEmbedded(resolve, function (err) {
          console.warn('내장 PDF.js 실패 → 온라인으로 시도', err);
          _loadOnline(resolve, reject);
        });
        return;
      }
      _loadOnline(resolve, reject);
    });
  }

  function _loadOnline(resolve, reject) {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    // 스크립트 태그에는 SRI를 걸어 CDN이 변조되어도 해시가 안 맞으면 실행을
    // 막는다(cdnjs 공식 sri 값). worker는 <script> 태그가 아니라
    // GlobalWorkerOptions.workerSrc로 pdf.js 내부가 알아서 fetch/실행하는
    // 방식이라 여기서 integrity를 걸 수 없다 — 버전 고정(3.11.174 동일)으로 대신한다.
    s.integrity = 'sha512-q+4liFwdPC/bNdhUpZx6aXDx/h77yEQtn4I1slHydcbZK34nLaR3cAeYSJshoxIOq3mjEf7xJE8YWIUHMn+oCQ==';
    s.crossOrigin = 'anonymous';
    s.onload = function () {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      resolve(window.pdfjsLib);
    };
    s.onerror = function () {
      alert(_t('pdfJsLoadFailed', 'PDF.js 로드 실패. 인터넷 연결 확인.'));
      reject(new Error('pdfjs load failed'));
    };
    document.head.appendChild(s);
  }

  // ── 외부 인터페이스 ──────────────────────────────────────────
  window.App = window.App || {};
  window.App.PDF = window.App.PDF || {};
  window.App.PDF.Loader = {
    ensurePdfJs: ensurePdfJs,
    hasEmbedded: hasEmbedded,
    getEngine: getEngine,
    embeddedDocOptions: embeddedDocOptions,

    // "PDF 로드" 버튼: 파일을 고르면 미리보기 팝업(App.PDF.Import)으로 넘긴다.
    triggerPdfInput: function () {
      let inp = document.getElementById('pdfFileInput');
      if (!inp) {
        inp = document.createElement('input');
        inp.type    = 'file';
        inp.id      = 'pdfFileInput';
        inp.accept  = '.pdf';
        inp.style.display = 'none';
        inp.onchange = function (e) {
          const file = e.target.files[0];
          inp.value = '';
          if (file && window.App.PDF.Import) window.App.PDF.Import.open(file);
        };
        document.body.appendChild(inp);
      }
      inp.click();
    }
  };

})();
