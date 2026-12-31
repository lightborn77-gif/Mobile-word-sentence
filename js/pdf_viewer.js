/* =========================================================
 * PDF 원본 보기 (내용 추출과 무관한 순수 뷰어)
 * - App.PDF.Viewer.open(file, opts)만 노출한다(opts.startPage: 처음 쪽 번호, 기본 1). js/pdf_import.js 미리보기
 *   팝업의 "🔍 원본 보기" 버튼이 부른다 — 추출 결과가 이상할 때 원본을 눈으로 대조하는 용도(unmatched 항목의 쪽 번호와 짝).
 * - core/js/pdf_loader.js가 로드해 둔 pdfjsLib의 render를 그대로 써서 새 파싱 로직은 없다.
 * - ⚠️ 보기 전용이다(의도된 범위): 글자 레이어 없이 캔버스에 그리므로 텍스트 선택/복사가 안 되고 주석/편집도 없다.
 *   선택/편집이 필요한 기능은 js/pdf_box_select.js에 따로 둔다.
 * - 인쇄는 래스터 캔버스 대신 원본 PDF 바이트를 새 탭에 열어 브라우저 내장 뷰어(벡터, 다중 페이지 인쇄)에 맡긴다.
 * ========================================================= */

(function () {
  'use strict';

  
  const esc = (s) => App.Text.escapeHtml(s);

  const ZOOM_MIN = 0.5, ZOOM_MAX = 3, ZOOM_STEP = 0.25;
  const SWIPE_MIN_PX = 40; // 이보다 짧게 움직이면 스와이프가 아니라 그냥 탭/스크롤로 본다

  async function open(file, opts) {
    opts = opts || {};
    if (!file) return;

    const overlay = document.createElement('div');
    overlay.className = 'popup-overlay show';
    overlay.innerHTML = `
      <div class="popup pdf-pop" role="dialog" aria-modal="true" aria-labelledby="pdfViewTitle" tabindex="-1">
        <div class="popup-header">
          <div class="popup-title pdf-pop-title" id="pdfViewTitle">📄 ${esc(file.name)}</div>
          <button type="button" class="popup-close" data-role="close" aria-label="${esc(App.I18N.t('close', '닫기'))}">×</button>
        </div>
        <div data-role="status" class="pdf-status">${esc(App.I18N.t('pdfViewerLoading', 'PDF 불러오는 중…'))}</div>
        <div data-role="canvas-wrap" class="pdf-canvas-wrap" style="display:none;">
          <canvas data-role="canvas" class="pdf-canvas"></canvas>
          <div data-role="rendering" class="pdf-rendering" style="display:none;">⏳</div>
        </div>
        <div data-role="nav" class="pdf-nav" style="display:none;">
          <div class="pdf-nav-row">
            <button type="button" class="option-btn pdf-nav-btn" data-role="prev">‹</button>
            <span class="pdf-page-label">
              <input type="number" data-role="pageInput" min="1" class="pdf-page-input">
              / <span data-role="pageTotal"></span>
            </span>
            <button type="button" class="option-btn pdf-nav-btn" data-role="next">›</button>
          </div>
          <div class="pdf-nav-row">
            <button type="button" class="option-btn pdf-zoom-btn" data-role="zoomOut">－</button>
            <span data-role="zoomLabel" class="pdf-zoom-label">100%</span>
            <button type="button" class="option-btn pdf-zoom-btn" data-role="zoomIn">＋</button>
            <button type="button" class="option-btn pdf-zoom-btn" data-role="print">🖨️ ${esc(App.I18N.t('pdfViewerPrint', '인쇄'))}</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const $ = (role) => overlay.querySelector('[data-role="' + role + '"]');

    let closed = false;
    function close() {
      closed = true;
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      // 닫은 뒤에도 문서가 메모리에 남지 않게 해제; pdf를 비워 그리던 중이던 goTo의 재그리기도 막는다.
      const doc = pdf;
      pdf = null;
      if (doc) doc.destroy();
    }
    function onKey(e) {
      if (document.querySelector('[data-ask-dialog]')) return;   // 확인창이 떠 있으면 Esc는 그 창 몫
      // 불러오기 미리보기 위에 떠 있으므로 캡처로 먼저 받아 Esc가 아래 창까지 닫지 않게 막는다
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      else if (e.key === 'ArrowLeft') goTo(pageNum - 1);
      else if (e.key === 'ArrowRight') goTo(pageNum + 1);
    }
    document.addEventListener('keydown', onKey, true);
    $('close').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    // 인쇄: 우리 캔버스가 아니라 원본 PDF 바이트를 그대로 새 탭에 열어 브라우저 내장
    // 뷰어(다중 페이지, 원본 화질)에 인쇄를 맡긴다. file은 이미 Blob이라 재파싱 없이 바로 된다.
    $('print').addEventListener('click', () => {
      const url = URL.createObjectURL(file);
      const win = window.open(url, '_blank');
      if (!win) {
        // 팝업 차단(브라우저 설정/확장 등)이면 window.open이 null을 돌려준다 — 조용히
        // 실패하는 대신 이유를 알려준다(다른 팝업들과 같은 안내 문구 재사용).
        URL.revokeObjectURL(url);
        App.UI.notify(App.I18N.t('popupBlocked', '팝업이 차단되었습니다. 팝업 차단을 해제한 뒤 다시 시도해 주세요.'));
        return;
      }
      // 새 탭이 다 불러올 시간을 준 뒤 해제한다(너무 빨리 지우면 새 탭 로드가 끊길 수 있음).
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    });

    let pdf = null, pageNum = Math.max(1, opts.startPage || 1), rendering = false, again = false;
    let userZoom = 1; // 화면 폭 맞춤(fit-width) 위에 곱해지는 사용자 배율

    function updateZoomLabel() {
      $('zoomLabel').textContent = Math.round(userZoom * 100) + '%';
      $('zoomOut').disabled = userZoom <= ZOOM_MIN;
      $('zoomIn').disabled = userZoom >= ZOOM_MAX;
    }

    async function goTo(n) {
      if (!pdf) return;
      pageNum = Math.min(pdf.numPages, Math.max(1, n));
      // 그리는 중 들어온 입력(연타)은 버리면 표시와 화면이 어긋나므로, 마지막 상태로 끝난 뒤 한 번 더 그린다.
      if (rendering) { again = true; return; }
      rendering = true;
      $('rendering').style.display = 'flex';
      try {
        const page = await pdf.getPage(pageNum);
        const naturalViewport = page.getViewport({ scale: 1 });
        // 화면 폭에 맞추는 기본 배율 위에 사용자 확대/축소(userZoom)를 곱한다.
        const wrap = $('canvas-wrap');
        const targetWidth = Math.max(240, wrap.clientWidth - 16);
        const fitScale = targetWidth / naturalViewport.width;
        const cssScale = fitScale * userZoom;
        // 고해상도(레티나) 화면에서 흐릿하게 안 보이게, 캔버스의 실제 픽셀(width/height)은
        // devicePixelRatio만큼 더 키워서 그리고, 화면에 차지하는 크기(style.width/height)만
        // cssScale 기준으로 맞춘다 — 화질과 화면 크기를 분리해서 다룬다.
        const dpr = window.devicePixelRatio || 1;
        const cssViewport = page.getViewport({ scale: cssScale });
        const renderViewport = page.getViewport({ scale: cssScale * dpr });

        const canvas = $('canvas');
        const ctx = canvas.getContext('2d');
        canvas.width = renderViewport.width;
        canvas.height = renderViewport.height;
        canvas.style.width = cssViewport.width + 'px';
        canvas.style.height = cssViewport.height + 'px';
        await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;

        $('pageInput').value = pageNum;
        $('prev').disabled = pageNum <= 1;
        $('next').disabled = pageNum >= pdf.numPages;
        updateZoomLabel();
      } catch (err) {
        console.error('PDF 페이지 렌더 오류:', err);
        $('status').style.display = 'block';
        $('status').textContent = App.I18N.t('pdfViewerRenderError', '페이지를 그리지 못했습니다') + ': ' + err.message;
      } finally {
        rendering = false;
        $('rendering').style.display = 'none';
      }
      if (again) { again = false; await goTo(pageNum); }
    }

    $('prev').addEventListener('click', () => goTo(pageNum - 1));
    $('next').addEventListener('click', () => goTo(pageNum + 1));
    $('pageInput').addEventListener('change', (e) => goTo(parseInt(e.target.value, 10) || 1));
    $('zoomIn').addEventListener('click', () => { userZoom = Math.min(ZOOM_MAX, userZoom + ZOOM_STEP); goTo(pageNum); });
    $('zoomOut').addEventListener('click', () => { userZoom = Math.max(ZOOM_MIN, userZoom - ZOOM_STEP); goTo(pageNum); });

    // 스와이프로 페이지 넘기기(폰에서 버튼 없이 편하게). 확대해서 페이지가 화면보다 넓어지면
    // 손가락으로 옆을 봐야 하니, touch-action을 막지 않고 브라우저 기본 팬(가로+세로 스크롤)을
    // 그대로 둔다 — 대신 "이미 그쪽 가장자리까지 다 스크롤된 상태에서 더 밀 때"만 페이지를
    // 넘긴다(갤러리 앱들의 흔한 관례). 그래야 옆으로 볼 내용이 있을 땐 자유롭게 스크롤되고,
    // 다 봤을 때만 스와이프가 다음/이전 페이지로 이어진다.
    const EDGE_TOL = 4; // 스크롤 가장자리 판정 오차(px)
    let touchStartX = null, touchStartY = null, atLeftEdge = true, atRightEdge = true;
    const wrapEl = $('canvas-wrap');
    wrapEl.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      atLeftEdge = wrapEl.scrollLeft <= EDGE_TOL;
      atRightEdge = wrapEl.scrollLeft + wrapEl.clientWidth >= wrapEl.scrollWidth - EDGE_TOL;
    }, { passive: true });
    wrapEl.addEventListener('touchend', (e) => {
      if (touchStartX === null) return;
      const dx = (e.changedTouches[0].clientX - touchStartX);
      const dy = (e.changedTouches[0].clientY - touchStartY);
      touchStartX = null; touchStartY = null;
      if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      // 왼쪽으로 밀 때(다음 페이지)는 오른쪽 끝까지 스크롤돼 있어야, 오른쪽으로 밀 때(이전
      // 페이지)는 왼쪽 끝까지 스크롤돼 있어야 넘긴다 — 그 전엔 그냥 스크롤로 처리된다.
      if (dx < 0 && !atRightEdge) return;
      if (dx > 0 && !atLeftEdge) return;
      goTo(dx < 0 ? pageNum + 1 : pageNum - 1);
    }, { passive: true });

    try {
      const [buf] = await Promise.all([file.arrayBuffer(), window.App.PDF.Loader.ensurePdfJs()]);
      const loaded = await window.pdfjsLib.getDocument(window.App.PDF.TextReader.docOptions(buf)).promise;
      // 읽는 중에 닫았으면 close()가 해제할 문서가 아직 없었으니 여기서 해제한다.
      if (closed) { loaded.destroy(); return; }
      pdf = loaded;

      $('status').style.display = 'none';
      $('canvas-wrap').style.display = 'block';
      $('nav').style.display = 'flex';
      $('pageInput').max = pdf.numPages;
      $('pageTotal').textContent = pdf.numPages;
      updateZoomLabel();

      await goTo(pageNum);
    } catch (err) {
      console.error('PDF 뷰어 로드 오류:', err);
      if (!(err && err.message === 'pdfjs load failed')) {
        $('status').textContent = App.I18N.t('pdfParseError', 'PDF 파싱 오류') + ': ' + (err && err.message);
      }
    }
  }

  window.App = window.App || {};
  window.App.PDF = window.App.PDF || {};
  window.App.PDF.Viewer = { open: open };
})();
