/* =========================================================
 * PDF 박스로 가져오기 (페이지를 보면서 원하는 영역만 손으로 골라 추출)
 * - App.PDF.BoxSelect.open(file, doc)만 노출. js/pdf_import.js 미리보기 팝업의
 *   "✂️ 박스로 다시 고르기" 버튼이 부른다.
 * - 왜: 지문·문제·보기가 뒤섞인 페이지는 자동 추출(표/교대형/한줄형)의 판별이 흔들린다.
 *   박스로 지저분한 부분을 걸러 내고, 박스 안 글자는 core/js/pdf_table_extract.js의
 *   자동판별에 다시 태워 단어/문장 구조를 잡는다.
 * - 스냅/클릭 인식은 순수 로직이라 core/js/pdf_box_select_common.js에 있다. 이 파일은 화면
 *   (캔버스·확대축소·스와이프)과 박스 목록 UI만 맡는다.
 * - 렌더링이 js/pdf_viewer.js와 거의 같아도 합치지 않은 이유: 뷰어는 "보기 전용, 선택/편집
 *   없음"이 계약이고, 이 기능의 문법 오류 하나가 뷰어 전체를 멈추게 하면 안 된다.
 * - 박스 목록은 팝업이 열려 있는 동안만 유지한다("박스 그리고 바로 가져오기"가 주 흐름).
 * ========================================================= */

(function () {
  'use strict';

    const esc = (s) => App.Text.escapeHtml(s);

  const ZOOM_MIN = 0.5, ZOOM_MAX = 3, ZOOM_STEP = 0.25;
  const SWIPE_MIN_PX = 40;

  async function open(file, doc) {
    if (!file || !doc) return;
    const B = window.App.PDF.BoxSelectCommon;

    // 상태 — 박스 목록은 팝업 수명 동안만 산다. fitPage는 문서 내용이 아니라 보기 취향이라
    // App.Storage에 남겨 다음에 열 때도 기억한다(autoDetect는 저장하지 않고 항상 켠 채 시작).
    const S = {
      pdf: null, pageNum: 1, userZoom: 1, rendering: false, again: false, viewport: null,
      autoDetect: true,
      // 한 쪽 전체 보기: 폭뿐 아니라 높이에도 맞춰, 스크롤 없이 페이지 전체를 보며 박스를 그린다.
      // 세로로 긴 페이지를 폰에서 계속 스크롤하는 불편을 없앤다.
      fitPage: false,
      picks: {},          // { 쪽번호: [ {x0,y0,x1,y1}, ... ] } — PDF 좌표계
      undo: [],            // { type:'add'|'remove'|'clear', page, box|boxes, index? }
      pending: null,        // 드래그 중인 사각형(overlay 화면 css px) {ax,ay,bx,by}
      dragging: false,
      selBox: null,
    };
    try { S.fitPage = App.Storage.get(App.StorageKeys.PDF_BOX_FITPAGE, null) === '1'; } catch { /* 기본값 유지 */ }

    const overlay = document.createElement('div');
    overlay.className = 'popup-overlay show';
    overlay.innerHTML = `
      <div class="popup pdf-pop" role="dialog" aria-modal="true" aria-labelledby="pdfBoxTitle" tabindex="-1">
        <div class="popup-header">
          <div class="popup-title pdf-pop-title" id="pdfBoxTitle">✂️ ${esc(file.name)}</div>
          <button type="button" class="popup-close" data-role="close" aria-label="${esc(App.I18N.t('close', '닫기'))}">×</button>
        </div>
        <div data-role="status" class="pdf-status">${esc(App.I18N.t('pdfViewerLoading', 'PDF 불러오는 중…'))}</div>
        <div data-role="toolbar" class="pdf-box-toolbar" style="display:none;">
          <label class="pdf-box-toggle" title="${esc(App.I18N.t('pdfBoxAutoTitle', '켜면(자동) 드래그·클릭으로 테두리 있는 지문을 빠르게 잡아 줍니다. 2단으로 나뉜 것처럼 테두리가 아닌 긴 선에 잘못 붙는 문서라면 꺼서(수동) 드래그한 그대로만 쓰세요'))}">
            <input type="checkbox" data-role="autoChk" checked class="pdf-chk16"> 🧭 ${esc(App.I18N.t('pdfBoxAuto', '테두리 자동 인식'))}
          </label>
          <label class="pdf-box-toggle" title="${esc(App.I18N.t('pdfBoxFitPageTitle', '켜면 한 쪽 전체가 화면에 다 들어와 스크롤 없이 보면서 박스를 그릴 수 있습니다. 끄면 화면 폭에만 맞춥니다(세로는 스크롤)'))}">
            <input type="checkbox" data-role="fitChk" class="pdf-chk16"> 🖼️ ${esc(App.I18N.t('pdfBoxFitPage', '한 쪽 전체 보기'))}
          </label>
          <button type="button" class="option-btn pdf-tool-btn" data-role="undo">↩ ${esc(App.I18N.t('pdfBoxUndo', '되돌리기'))}</button>
          <button type="button" class="option-btn pdf-tool-btn" data-role="del">🗑 ${esc(App.I18N.t('pdfBoxDelSelected', '선택 박스 삭제'))}</button>
          <button type="button" class="option-btn pdf-tool-btn" data-role="clearPage">🧹 ${esc(App.I18N.t('pdfBoxClearPage', '이 쪽 초기화'))}</button>
          <button type="button" class="option-btn pdf-tool-btn" data-role="clearAll">🧹 ${esc(App.I18N.t('pdfBoxClearAll', '전체 초기화'))}</button>
        </div>
        <div data-role="canvas-wrap" class="pdf-canvas-wrap" style="display:none;">
          <div data-role="stage" class="pdf-box-stage">
            <canvas data-role="canvas" class="pdf-canvas pdf-box-canvas"></canvas>
            <div data-role="overlay" class="pdf-box-overlay"></div>
          </div>
          <div data-role="rendering" class="pdf-rendering" style="display:none;">⏳</div>
        </div>
        <div data-role="statusline" class="pdf-box-statusline" style="display:none;"></div>
        <div data-role="nav" class="pdf-nav pdf-box-nav" style="display:none;">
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
          </div>
          <button type="button" class="option-btn active pdf-blue-btn pdf-big-btn" data-role="apply" disabled>${esc(App.I18N.t('pdfBoxApply', '✅ 이 박스들로 가져오기'))}</button>
          <button type="button" class="option-btn pdf-big-btn" data-role="savePassage" disabled title="${esc(App.I18N.t('pdfBoxSavePassageTitle', '박스 하나 = 번호 하나로, 안의 모든 줄을 문단 하나로 이어붙여 저장합니다. 단어/문장 단위로 안 쪼개고 해석도 안 붙이는, AI에게 문장분리+번역을 맡기기 위한 원문 그대로용 저장입니다'))}">${esc(App.I18N.t('pdfBoxSavePassage', '📄 지문 그대로 저장 (박스=번호, AI용)'))}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const $ = (role) => overlay.querySelector('[data-role="' + role + '"]');

    let closed = false;
    function close() {
      closed = true;
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      // 닫은 뒤에도 문서가 메모리에 남지 않게 해제; S.pdf를 비워 그리던 중이던 goTo의 재그리기도 막는다.
      const doc = S.pdf;
      S.pdf = null;
      if (doc) doc.destroy();
    }
    function onKey(e) {
      if (document.querySelector('[data-ask-dialog]')) return;   // 확인창이 떠 있으면 Esc는 그 창 몫
      if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT') return;
      if (e.key === 'Delete' || e.key === 'Backspace') { removeSelected(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undo(); return; }
      if (e.key === 'ArrowLeft') goTo(S.pageNum - 1);
      else if (e.key === 'ArrowRight') goTo(S.pageNum + 1);
    }
    document.addEventListener('keydown', onKey, true);
    $('close').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

    /* ── 박스 목록 도우미 ───────────────────────────────────────── */
    function listFor(pn, create) {
      if (create && !S.picks[pn]) S.picks[pn] = [];
      return S.picks[pn] || [];
    }
    function countBoxes() {
      return Object.keys(S.picks).reduce((n, k) => n + S.picks[k].length, 0);
    }
    // 박스 순서: 쪽 번호 오름차순, 같은 쪽 안에서는 만든 순서 — buildVirtualPages에 넘기는
    // 순서가 곧 최종 "1번, 2번…" 번호가 된다.
    function pickOrder() {
      const out = [];
      Object.keys(S.picks).map((k) => parseInt(k, 10)).sort((a, b) => a - b).forEach((pn) => {
        S.picks[pn].forEach((box) => out.push({ page: pn, box }));
      });
      return out;
    }
    function numberOf(box) {
      return pickOrder().findIndex((o) => o.box === box) + 1;
    }
    function setStatus(msg) {
      const el = $('statusline');
      el.style.display = msg ? 'block' : 'none';
      el.textContent = msg || '';
    }
    function updateApplyButton() {
      const n = countBoxes();
      $('apply').disabled = !n;
      $('apply').textContent = App.I18N.t('pdfBoxApply', '✅ 이 박스들로 가져오기') + (n ? ' (' + n + ')' : '');
      $('savePassage').disabled = !n;
      $('savePassage').textContent = App.I18N.t('pdfBoxSavePassage', '📄 지문 그대로 저장 (박스=번호, AI용)') + (n ? ' (' + n + ')' : '');
    }

    /* ── 렌더링(js/pdf_viewer.js와 같은 레티나 캔버스 방식) ─────────── */
    function updateZoomLabel() {
      $('zoomLabel').textContent = Math.round(S.userZoom * 100) + '%';
      $('zoomOut').disabled = S.userZoom <= ZOOM_MIN;
      $('zoomIn').disabled = S.userZoom >= ZOOM_MAX;
    }

    async function goTo(n) {
      if (!S.pdf) return;
      S.pageNum = Math.min(S.pdf.numPages, Math.max(1, n));
      // 그리는 중 들어온 입력(연타)은 버리면 표시와 화면이 어긋나므로, 마지막 상태로 끝난 뒤 한 번 더 그린다.
      if (S.rendering) { S.again = true; return; }
      S.selBox = null;
      S.pending = null;
      S.rendering = true;
      $('rendering').style.display = 'flex';
      try {
        const page = await S.pdf.getPage(S.pageNum);
        const naturalViewport = page.getViewport({ scale: 1 });
        const wrap = $('canvas-wrap');
        const targetWidth = Math.max(240, wrap.clientWidth - 16);
        let fitScale = targetWidth / naturalViewport.width;
        if (S.fitPage) {
          // 폭뿐 아니라 높이도 화면 안에 들어오도록 더 작은 쪽에 맞춘다(스크롤 없이 한 쪽 전체 보기)
          const availH = Math.max(240, wrap.clientHeight - 16);
          fitScale = Math.min(fitScale, availH / naturalViewport.height);
        }
        const cssScale = fitScale * S.userZoom;
        const dpr = window.devicePixelRatio || 1;
        const cssViewport = page.getViewport({ scale: cssScale });
        const renderViewport = page.getViewport({ scale: cssScale * dpr });

        const canvas = $('canvas');
        const ctx = canvas.getContext('2d');
        canvas.width = renderViewport.width;
        canvas.height = renderViewport.height;
        canvas.style.width = cssViewport.width + 'px';
        canvas.style.height = cssViewport.height + 'px';
        $('stage').style.width = cssViewport.width + 'px';
        $('stage').style.height = cssViewport.height + 'px';
        $('overlay').style.width = cssViewport.width + 'px';
        $('overlay').style.height = cssViewport.height + 'px';
        await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;
        S.viewport = cssViewport; // 화면(css px) ↔ PDF 좌표 변환은 항상 이 뷰포트를 쓴다

        $('pageInput').value = S.pageNum;
        $('prev').disabled = S.pageNum <= 1;
        $('next').disabled = S.pageNum >= S.pdf.numPages;
        updateZoomLabel();
        drawBoxes();
        setStatus(App.I18N.t('pdfBoxPageStatus', '쪽 {n} · 이 쪽 박스 {here}개 · 전체 {total}개', {
          n: S.pageNum, here: listFor(S.pageNum).length, total: countBoxes(),
        }));
      } catch (err) {
        console.error('PDF 페이지 렌더 오류:', err);
        $('status').style.display = 'block';
        $('status').textContent = App.I18N.t('pdfViewerRenderError', '페이지를 그리지 못했습니다') + ': ' + err.message;
      } finally {
        S.rendering = false;
        $('rendering').style.display = 'none';
      }
      if (S.again) { S.again = false; await goTo(S.pageNum); }
    }

    $('prev').addEventListener('click', () => goTo(S.pageNum - 1));
    $('next').addEventListener('click', () => goTo(S.pageNum + 1));
    $('pageInput').addEventListener('change', (e) => goTo(parseInt(e.target.value, 10) || 1));
    $('zoomIn').addEventListener('click', () => { S.userZoom = Math.min(ZOOM_MAX, S.userZoom + ZOOM_STEP); goTo(S.pageNum); });
    $('zoomOut').addEventListener('click', () => { S.userZoom = Math.max(ZOOM_MIN, S.userZoom - ZOOM_STEP); goTo(S.pageNum); });

    /* ── 박스 그리기(화면) ──────────────────────────────────────── */
    function drawBoxes() {
      const ov = $('overlay');
      ov.textContent = '';
      if (!S.viewport) return;
      if (S.selBox && listFor(S.pageNum).indexOf(S.selBox) < 0) S.selBox = null;
      listFor(S.pageNum).forEach((b) => {
        const v = S.viewport.convertToViewportRectangle([b.x0, b.y0, b.x1, b.y1]);
        const d = document.createElement('div');
        const sel = b === S.selBox;
        d.className = 'pdf-box-rect' + (sel ? ' is-sel' : '');
        d.style.cssText = 'left:' + Math.min(v[0], v[2]) + 'px; top:' + Math.min(v[1], v[3]) + 'px;' +
          'width:' + Math.abs(v[2] - v[0]) + 'px; height:' + Math.abs(v[3] - v[1]) + 'px;';
        const badge = document.createElement('span');
        badge.textContent = numberOf(b) + '번' + (sel ? ' · ' + App.I18N.t('pdfBoxSelectedHint', '한 번 더 클릭하면 삭제') : '');
        badge.className = 'pdf-box-badge' + (sel ? ' is-sel' : '');
        d.appendChild(badge);
        ov.appendChild(d);
      });
      if (S.pending) {
        const r = normRect(S.pending);
        const d = document.createElement('div');
        d.className = 'pdf-box-rect is-pending';
        d.style.cssText = 'left:' + r.x0 + 'px; top:' + r.y0 + 'px; width:' + (r.x1 - r.x0) + 'px; height:' + (r.y1 - r.y0) + 'px;';
        ov.appendChild(d);
      }
    }
    function normRect(p) {
      return { x0: Math.min(p.ax, p.bx), y0: Math.min(p.ay, p.by), x1: Math.max(p.ax, p.bx), y1: Math.max(p.ay, p.by) };
    }

    function hitBox(x, y) {
      if (!S.viewport) return null;
      const tol = 3;
      let best = null, bestArea = Infinity;
      listFor(S.pageNum).forEach((b) => {
        const v = S.viewport.convertToViewportRectangle([b.x0, b.y0, b.x1, b.y1]);
        const l = Math.min(v[0], v[2]), r = Math.max(v[0], v[2]);
        const t = Math.min(v[1], v[3]), bt = Math.max(v[1], v[3]);
        if (x < l - tol || x > r + tol || y < t - tol || y > bt + tol) return;
        const area = (r - l) * (bt - t);
        if (area < bestArea) { best = b; bestArea = area; }
      });
      return best;
    }

    function pushBox(screenRect) {
      if (!S.viewport) return null;
      const p1 = S.viewport.convertToPdfPoint(screenRect.x0, screenRect.y0);
      const p2 = S.viewport.convertToPdfPoint(screenRect.x1, screenRect.y1);
      const box = {
        x0: Math.min(p1[0], p2[0]), x1: Math.max(p1[0], p2[0]),
        y0: Math.min(p1[1], p2[1]), y1: Math.max(p1[1], p2[1]),
      };
      listFor(S.pageNum, true).push(box);
      S.undo.push({ type: 'add', page: S.pageNum, box });
      return box;
    }

    function afterBoxChange(msg) {
      drawBoxes();
      updateApplyButton();
      setStatus(msg || App.I18N.t('pdfBoxPageStatus', '쪽 {n} · 이 쪽 박스 {here}개 · 전체 {total}개', {
        n: S.pageNum, here: listFor(S.pageNum).length, total: countBoxes(),
      }));
    }

    function clickAt(x, y) {
      const hit = hitBox(x, y);
      if (!hit) {
        S.selBox = null;
        const rect = S.autoDetect && B ? B.detectBoxAt(x, y, $('canvas').getContext('2d'), $('canvas').width, $('canvas').height, window.devicePixelRatio || 1) : null;
        if (rect) {
          const box = pushBox(rect);
          if (box) { afterBoxChange(App.I18N.t('pdfBoxMadeByClick', '{n}번 박스를 테두리 인식으로 만들었습니다', { n: numberOf(box) })); return; }
        }
        afterBoxChange('');
        return;
      }
      if (S.selBox === hit) { removeSelected(); return; }
      S.selBox = hit;
      afterBoxChange(App.I18N.t('pdfBoxSelected', '{n}번 박스를 골랐습니다 — 한 번 더 클릭하거나 Delete로 삭제 (Ctrl+Z 복구)', { n: numberOf(hit) }));
    }

    function removeSelected() {
      const b = S.selBox;
      if (!b) return;
      const arr = listFor(S.pageNum);
      const i = arr.indexOf(b);
      S.selBox = null;
      if (i < 0) { afterBoxChange(''); return; }
      arr.splice(i, 1);
      S.undo.push({ type: 'remove', page: S.pageNum, box: b, index: i });
      afterBoxChange(App.I18N.t('pdfBoxRemoved', '박스를 지웠습니다 (Ctrl+Z로 복구)'));
    }
    $('del').addEventListener('click', removeSelected);

    function undo() {
      const u = S.undo.pop();
      if (!u) { setStatus(App.I18N.t('pdfBoxNothingToUndo', '되돌릴 작업이 없습니다.')); return; }
      if (u.type === 'add') {
        const arr = listFor(u.page);
        const i = arr.indexOf(u.box);
        if (i >= 0) arr.splice(i, 1);
      } else if (u.type === 'remove') {
        const arr = listFor(u.page, true);
        arr.splice(Math.min(u.index, arr.length), 0, u.box);
      } else if (u.type === 'clear') {
        S.picks[u.page] = listFor(u.page).concat(u.boxes);
      }
      S.selBox = null;
      if (u.page !== S.pageNum) goTo(u.page); else afterBoxChange(App.I18N.t('pdfBoxUndone', '되돌렸습니다.'));
    }
    $('undo').addEventListener('click', undo);

    $('clearPage').addEventListener('click', () => {
      const arr = listFor(S.pageNum);
      if (!arr.length) { setStatus(App.I18N.t('pdfBoxPageEmpty', '이 쪽엔 박스가 없습니다.')); return; }
      S.undo.push({ type: 'clear', page: S.pageNum, boxes: arr.slice() });
      S.picks[S.pageNum] = [];
      S.selBox = null;
      afterBoxChange(App.I18N.t('pdfBoxPageCleared', '이 쪽의 박스를 모두 지웠습니다 (Ctrl+Z로 복구 가능).'));
    });
    $('clearAll').addEventListener('click', async () => {
      const n = countBoxes();
      if (!n) return;
      if (!(await App.UI.confirmAction(App.I18N.t('pdfBoxClearAllConfirm', '모든 쪽의 박스 {n}개를 지울까요? (되돌릴 수 없습니다)', { n }), { okLabel: App.I18N.pick('지우기', 'Clear') }))) return;
      S.picks = {}; S.undo = []; S.selBox = null; S.pending = null;
      afterBoxChange(App.I18N.t('pdfBoxAllCleared', '모든 박스를 지웠습니다.'));
    });

    $('autoChk').addEventListener('change', () => { S.autoDetect = $('autoChk').checked; });
    $('fitChk').checked = S.fitPage;
    $('fitChk').addEventListener('change', () => {
      S.fitPage = $('fitChk').checked;
      try { App.Storage.set(App.StorageKeys.PDF_BOX_FITPAGE, S.fitPage ? '1' : '0'); } catch (e) { App.Diag.swallow('pdf_box_select.changeHandler.setItem', e); }
      S.userZoom = 1;
      goTo(S.pageNum);
    });

    /* ── 드래그(포인터 이벤트) ──────────────────────────────────── */
    const ovEl = $('overlay');
    const localPoint = (e) => {
      const r = ovEl.getBoundingClientRect();
      return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), y: Math.max(0, Math.min(r.height, e.clientY - r.top)) };
    };
    ovEl.addEventListener('pointerdown', (e) => {
      if (S.rendering) return; // goTo가 쪽 번호를 먼저 바꿔서, 그리는 중 박스를 그으면 옛 화면의 박스가 새 쪽에 저장된다
      if (e.button !== undefined && e.button !== 0) return;
      try { ovEl.setPointerCapture(e.pointerId); } catch (e) { App.Diag.swallow('pdf_box_select.pointerdownHandler.setPointerCapture', e); }
      const p = localPoint(e);
      S.dragging = true;
      S.pending = { ax: p.x, ay: p.y, bx: p.x, by: p.y };
      drawBoxes();
      e.preventDefault();
    });
    ovEl.addEventListener('pointermove', (e) => {
      if (!S.dragging || !S.pending) return;
      const p = localPoint(e);
      S.pending.bx = p.x; S.pending.by = p.y;
      drawBoxes();
    });
    function endDrag(e) {
      if (!S.dragging) return;
      S.dragging = false;
      const r = S.pending && normRect(S.pending);
      if (!r || (r.x1 - r.x0 < 6 && r.y1 - r.y0 < 6)) {
        const p = S.pending;
        S.pending = null;
        if (p && e && e.type === 'pointerup') clickAt(p.ax, p.ay); else drawBoxes();
        return;
      }
      S.pending = null;
      let box = r;
      if (S.autoDetect && B) {
        const snapped = B.snapRectToBorders(r, $('canvas').getContext('2d'), $('canvas').width, $('canvas').height, window.devicePixelRatio || 1);
        box = snapped;
      }
      S.selBox = null;
      const created = pushBox(box);
      if (created) afterBoxChange(App.I18N.t('pdfBoxMade', '{n}번 박스를 만들었습니다', { n: numberOf(created) }));
    }
    ovEl.addEventListener('pointerup', endDrag);
    ovEl.addEventListener('pointercancel', endDrag);

    // 스와이프로 페이지 넘기기(js/pdf_viewer.js와 같은 가장자리 기준 방식). 박스 그리기는
    // pointerdown/move/up이 처리하므로 여기 손대지 않고, 스크롤이 이미 끝까지 갔을 때만
    // 다음/이전 쪽으로 넘긴다.
    const EDGE_TOL = 4;
    let touchStartX = null, touchStartY = null, atLeftEdge = true, atRightEdge = true;
    const wrapEl = $('canvas-wrap');
    wrapEl.addEventListener('touchstart', (e) => {
      // 박스 위에서 시작한 터치는 그리기다 — pointerup이 touchend보다 먼저 와서 S.dragging만으로는 못 거른다.
      if (e.touches.length !== 1 || ovEl.contains(e.target)) { touchStartX = null; return; }
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      atLeftEdge = wrapEl.scrollLeft <= EDGE_TOL;
      atRightEdge = wrapEl.scrollLeft + wrapEl.clientWidth >= wrapEl.scrollWidth - EDGE_TOL;
    }, { passive: true });
    wrapEl.addEventListener('touchend', (e) => {
      if (touchStartX === null || S.dragging) { touchStartX = null; return; }
      const dx = (e.changedTouches[0].clientX - touchStartX);
      const dy = (e.changedTouches[0].clientY - touchStartY);
      touchStartX = null; touchStartY = null;
      if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      if (dx < 0 && !atRightEdge) return;
      if (dx > 0 && !atLeftEdge) return;
      goTo(dx < 0 ? S.pageNum + 1 : S.pageNum - 1);
    }, { passive: true });

    /* ── 적용: 박스 안 글자를 잘라 기존 자동판별 팝업으로 넘긴다 ─────── */
    $('apply').addEventListener('click', () => {
      const order = pickOrder();
      if (!order.length) return;
      const boxes = order.map((o) => ({ page: o.page, x0: o.box.x0, y0: o.box.y0, x1: o.box.x1, y1: o.box.y1 }));
      const pages = B.buildVirtualPages(doc.pages, boxes);
      close();
      if (window.App.PDF.Import && typeof window.App.PDF.Import.openFromPages === 'function') {
        window.App.PDF.Import.openFromPages(file, pages);
      }
    });

    // 독해집 지문처럼 박스 하나가 문단 하나인 경우, 단어/문장으로 쪼개는 자동판별을 안 거치고
    // 박스=번호 하나로만 매겨 원문 그대로 저장한다(앱에 안 불러옴 — AI에게 넘겨 문장분리+번역을
    // 맡기는 용도, js/pdf_import.js의 saveFull과 같은 Blob 다운로드 방식).
    $('savePassage').addEventListener('click', () => {
      const order = pickOrder();
      if (!order.length) return;
      const boxes = order.map((o) => ({ page: o.page, x0: o.box.x0, y0: o.box.y0, x1: o.box.x1, y1: o.box.y1 }));
      const pages = B.buildVirtualPages(doc.pages, boxes);
      App.UI.downloadFile(file.name.replace(/\.pdf$/i, '') + App.I18N.pick('_지문.txt', '_passages.txt'), B.toPassageTxt(pages));
    });

    /* ── 로드 ───────────────────────────────────────────────── */
    try {
      const [buf] = await Promise.all([file.arrayBuffer(), window.App.PDF.Loader.ensurePdfJs()]);
      const loaded = await window.pdfjsLib.getDocument(window.App.PDF.TextReader.docOptions(buf)).promise;
      // 읽는 중에 닫았으면 close()가 해제할 문서가 아직 없었으니 여기서 해제한다.
      if (closed) { loaded.destroy(); return; }
      S.pdf = loaded;

      $('status').style.display = 'none';
      $('toolbar').style.display = 'flex';
      $('canvas-wrap').style.display = 'block';
      $('nav').style.display = 'flex';
      $('pageInput').max = S.pdf.numPages;
      $('pageTotal').textContent = S.pdf.numPages;
      updateZoomLabel();
      updateApplyButton();

      await goTo(1);
    } catch (err) {
      console.error('PDF 박스 선택 로드 오류:', err);
      if (!(err && err.message === 'pdfjs load failed')) {
        $('status').textContent = App.I18N.t('pdfParseError', 'PDF 파싱 오류') + ': ' + (err && err.message);
      }
    }
  }

  window.App = window.App || {};
  window.App.PDF = window.App.PDF || {};
  window.App.PDF.BoxSelect = { open: open };
})();
