/*
 * PDF 박스 선택의 순수 로직 —
 *   (1) 대충 그린 박스를 근처 테두리 선에 맞춰 보정(스냅)
 *   (2) 클릭 한 번으로 사방 테두리를 찾아 박스 만들기
 *   (3) 박스 안 글자(pdf_text_reader.js가 읽어 둔 줄/칸)만 추려 새 "쪽"으로 만들어
 *       core/js/pdf_table_extract.js의 자동판별에 넣을 수 있게 하기
 * - DOM 접근 없음. 화소를 읽는 함수도 ctx(getImageData만 씀)를 인자로 받아 가짜 ctx로 테스트한다.
 *   ⚠️ 모서리 확인은 일부러 하지 않는다 — 실제 인쇄본에서 오히려 인식률이 떨어진다.
 * - js/pdf_box_select.js(화면·이벤트·박스 목록 UI)가 이 파일을 부르고, 이 파일은 그쪽을 모른다(단방향).
 */

(function (root) {
  'use strict';

/* ── 테두리 자동 맞춤(스냅) ──────────────────────────────────────
   * 대충 그린 사각형의 네 변을 각각 그 변 근처(SNAP_TOL px 이내)의 진하고 긴 가로/세로 선에 붙인다.
   * "선이 있냐"는 비율이 아니라 끊기지 않는 연속 길이로 판정하고, 훑는 범위도 드래그한 폭/높이보다 넓게 잡아
   * 드래그가 테두리보다 넓거나 좁아도 진짜 선을 찾는다. 근처에 그럴듯한 선이 없으면 드래그한 그대로 돌려준다
   * (억지로 큰 박스를 만들지 않음 — 실패해도 손해 없음).
   */
  const SNAP_TOL = 14;          // 드래그한 변 기준 이 안쪽(css px)에서만 그 변의 자리를 찾는다
  const SNAP_BAND_MARGIN = 30;  // 선 길이를 잴 때 드래그한 폭/높이보다 양옆으로 이만큼 더 넓게 훑는다
  const SNAP_DARK = 150;        // 밝기(0=검정~255=흰색)가 이보다 어두우면 "선"의 일부로 본다
  const SNAP_MIN_RUN_PX = 30;   // 이 길이(css px) 이상 끊기지 않고 이어져야 "선"으로 인정한다

  // 테두리 클릭 인식(드래그 없이 한 번 찍기) 전용 상수 — 빈 곳을 짧게 클릭했을 때 그
  // 지점에서 상/하/좌/우로 훑어 사방 테두리를 한 번에 찾는다.
  const DETECT_MAX_PX = 500;    // 클릭 지점에서 이 거리(css px)까지만 테두리를 찾아본다
  const DETECT_MIN_RUN_PX = 30; // 후보 선 자리에서 이 길이(css px) 이상 이어져야 "선"으로 인정한다

  function pixelLuma(data, i) {
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }

  // ctx에서 (x,y)부터 폭 w·높이 h(디바이스 px) 구간을 읽어, 각 가로줄(row)에서 가장 긴
  // 연속 어두운 구간의 길이(px)를 위→아래 순서로 돌려준다(가로선 찾기용). colMaxRun은 세로 버전.
  function rowMaxRun(ctx, x, y, w, h) {
    const w0 = Math.max(1, Math.round(w)), h0 = Math.max(1, Math.round(h));
    const data = ctx.getImageData(Math.round(x), Math.round(y), w0, h0).data;
    const out = [];
    for (let row = 0; row < h0; row++) {
      let best = 0, cur = 0;
      for (let col = 0; col < w0; col++) {
        if (pixelLuma(data, (row * w0 + col) * 4) < SNAP_DARK) { cur++; if (cur > best) best = cur; }
        else cur = 0;
      }
      out.push(best);
    }
    return out;
  }
  function colMaxRun(ctx, x, y, w, h) {
    const w0 = Math.max(1, Math.round(w)), h0 = Math.max(1, Math.round(h));
    const data = ctx.getImageData(Math.round(x), Math.round(y), w0, h0).data;
    const out = [];
    for (let col = 0; col < w0; col++) {
      let best = 0, cur = 0;
      for (let row = 0; row < h0; row++) {
        if (pixelLuma(data, (row * w0 + col) * 4) < SNAP_DARK) { cur++; if (cur > best) best = cur; }
        else cur = 0;
      }
      out.push(best);
    }
    return out;
  }

  // lens(각 행/열의 최대 연속 어두움 길이 목록)에서 minPx 이상인 자리 중 target(원래
  // 드래그 위치, 이 배열 안 상대좌표)에 가장 가까운 자리를 고른다. 없으면 null.
  function bestSnapIndex(lens, target, minPx) {
    let best = null, bestDist = Infinity;
    lens.forEach((v, i) => {
      if (v < minPx) return;
      const d = Math.abs(i - target);
      if (d < bestDist) { bestDist = d; best = i; }
    });
    return best;
  }

  // 화면(overlay) 좌표 사각형 r={x0,y0,x1,y1}(css px)의 네 변을 각각 독립적으로
  // 스냅해 본다. ctx는 렌더링된 페이지 캔버스의 2D 컨텍스트, cw/ch는 그 캔버스의
  // 실제 픽셀 크기(디바이스 px), dpr은 그 캔버스가 css px 대비 몇 배로 그려졌는지.
  function snapRectToBorders(r, ctx, cw, ch, dpr) {
    if (!ctx) return r;
    dpr = dpr || 1;
    const out = { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 };
    const minRunPx = SNAP_MIN_RUN_PX * dpr;
    try {
      const bandX0 = Math.max(0, Math.round((Math.min(r.x0, r.x1) - SNAP_BAND_MARGIN) * dpr));
      const bandX1 = Math.min(cw, Math.round((Math.max(r.x0, r.x1) + SNAP_BAND_MARGIN) * dpr));
      const bw = bandX1 - bandX0;
      if (bw > 0) {
        const topY = Math.max(0, Math.round(r.y0 * dpr) - Math.round(SNAP_TOL * dpr));
        const topH = Math.min(ch - topY, Math.round(SNAP_TOL * 2 * dpr));
        if (topH > 0) {
          const bi = bestSnapIndex(rowMaxRun(ctx, bandX0, topY, bw, topH), Math.round(r.y0 * dpr) - topY, minRunPx);
          if (bi !== null) out.y0 = (topY + bi) / dpr;
        }
        const botY = Math.max(0, Math.round(r.y1 * dpr) - Math.round(SNAP_TOL * dpr));
        const botH = Math.min(ch - botY, Math.round(SNAP_TOL * 2 * dpr));
        if (botH > 0) {
          const bi = bestSnapIndex(rowMaxRun(ctx, bandX0, botY, bw, botH), Math.round(r.y1 * dpr) - botY, minRunPx);
          if (bi !== null) out.y1 = (botY + bi) / dpr;
        }
      }
      const bandY0 = Math.max(0, Math.round((Math.min(r.y0, r.y1) - SNAP_BAND_MARGIN) * dpr));
      const bandY1 = Math.min(ch, Math.round((Math.max(r.y0, r.y1) + SNAP_BAND_MARGIN) * dpr));
      const bh = bandY1 - bandY0;
      if (bh > 0) {
        const leftX = Math.max(0, Math.round(r.x0 * dpr) - Math.round(SNAP_TOL * dpr));
        const leftW = Math.min(cw - leftX, Math.round(SNAP_TOL * 2 * dpr));
        if (leftW > 0) {
          const bi = bestSnapIndex(colMaxRun(ctx, leftX, bandY0, leftW, bh), Math.round(r.x0 * dpr) - leftX, minRunPx);
          if (bi !== null) out.x0 = (leftX + bi) / dpr;
        }
        const rightX = Math.max(0, Math.round(r.x1 * dpr) - Math.round(SNAP_TOL * dpr));
        const rightW = Math.min(cw - rightX, Math.round(SNAP_TOL * 2 * dpr));
        if (rightW > 0) {
          const bi = bestSnapIndex(colMaxRun(ctx, rightX, bandY0, rightW, bh), Math.round(r.x1 * dpr) - rightX, minRunPx);
          if (bi !== null) out.x1 = (rightX + bi) / dpr;
        }
      }
    } catch {
      return r; // getImageData 실패 — 원래 드래그한 사각형 그대로 쓴다
    }
    if (!(out.x1 - out.x0 >= 4 && out.y1 - out.y0 >= 4)) return r; // 스냅으로 변끼리 뒤집히면 무시
    return out;
  }

  // (gx,gy)에서 dx/dy 방향으로 몇 픽셀이나 끊기지 않고 어두운지(최대 maxPx까지) 잰다.
  function runReach(dark, gx, gy, dx, dy, maxPx) {
    let n = 0;
    for (let i = 0; i < maxPx; i++) { if (dark(gx + dx * i, gy + dy * i)) n++; else break; }
    return n;
  }
  // (gx,gy)가 세로선/가로선 위(끝점 포함)인지: 위쪽 또는 아래쪽(가로선이면 왼쪽 또는
  // 오른쪽) 한쪽 방향으로만 minPx 이상 끊기지 않고 이어지면 인정한다(대칭으로 양쪽 다
  function isOnVLine(dark, gx, gy, minPx) {
    return Math.max(runReach(dark, gx, gy, 0, -1, minPx), runReach(dark, gx, gy, 0, 1, minPx)) >= minPx;
  }
  function isOnHLine(dark, gx, gy, minPx) {
    return Math.max(runReach(dark, gx, gy, -1, 0, minPx), runReach(dark, gx, gy, 1, 0, minPx)) >= minPx;
  }

  // 클릭 지점(overlay 화면 css px)을 중심으로 네 방향 테두리를 찾는다. 네 방향을 모두
  // 찾으면 화면 좌표 사각형을, 하나라도 못 찾으면 null을 돌려준다.
  function detectBoxAt(px, py, ctx, cw, ch, dpr) {
    if (!ctx) return null;
    dpr = dpr || 1;
    const cx = Math.round(px * dpr), cy = Math.round(py * dpr);
    if (cx < 0 || cy < 0 || cx >= cw || cy >= ch) return null;
    const maxPx = Math.round(DETECT_MAX_PX * dpr);
    const minRunPx = Math.round(DETECT_MIN_RUN_PX * dpr);
    const x0 = Math.max(0, cx - maxPx), y0 = Math.max(0, cy - maxPx);
    const x1 = Math.min(cw, cx + maxPx), y1 = Math.min(ch, cy + maxPx);
    let img;
    try { img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0); } catch { return null; }
    const W = x1 - x0, H = y1 - y0;
    const dark = (gx, gy) => {
      const lx = gx - x0, ly = gy - y0;
      if (lx < 0 || ly < 0 || lx >= W || ly >= H) return false;
      return pixelLuma(img.data, (ly * W + lx) * 4) < SNAP_DARK;
    };
    let left = null, right = null, top = null, bottom = null;
    for (let gx = cx; gx >= cx - maxPx; gx--) { if (dark(gx, cy) && isOnVLine(dark, gx, cy, minRunPx)) { left = gx; break; } }
    for (let gx = cx; gx <= cx + maxPx; gx++) { if (dark(gx, cy) && isOnVLine(dark, gx, cy, minRunPx)) { right = gx; break; } }
    for (let gy = cy; gy >= cy - maxPx; gy--) { if (dark(cx, gy) && isOnHLine(dark, cx, gy, minRunPx)) { top = gy; break; } }
    for (let gy = cy; gy <= cy + maxPx; gy++) { if (dark(cx, gy) && isOnHLine(dark, cx, gy, minRunPx)) { bottom = gy; break; } }
    if (left === null || right === null || top === null || bottom === null) return null;
    if (right - left < 4 || bottom - top < 4) return null;
    return { x0: left / dpr, y0: top / dpr, x1: right / dpr, y1: bottom / dpr };
  }

/* ── 박스 안 글자 추려내기(PDF 좌표계) ──────────────────────────────
   * pdf_text_reader.js가 만든 page({num,width,rotation,lines:[{y,fs,cells:[{x,x2,text}]}]}) 하나와
   * box(PDF pt 좌표, {x0,y0,x1,y1})를 받아 box 안에 든 줄/칸만 남긴 새 page를 만든다.
   * 줄은 "기준선 y가 box 세로 범위 안"이면 포함한다(사람이 그린 박스라 표 추출의 절반-겹침 같은 정밀한 기준이
   * 필요 없다). 칸은 가로로 절반 이상 걸쳐야 포함해 박스 경계에 살짝 걸친 옆 칸 글자가 안 섞이게 한다.
   */
  function _lineWithinBoxY(line, box) {
    return line.y >= box.y0 && line.y <= box.y1;
  }
  function _cellOverlapsBoxX(cell, box) {
    const w = cell.x2 - cell.x;
    if (w <= 0) return cell.x >= box.x0 && cell.x <= box.x1;
    const ov = Math.max(0, Math.min(cell.x2, box.x1) - Math.max(cell.x, box.x0));
    return ov / w >= 0.5;
  }
  function cropPageToBox(page, box) {
    const lines = [];
    for (const l of page.lines) {
      if (!_lineWithinBoxY(l, box)) continue;
      const cells = l.cells.filter((c) => _cellOverlapsBoxX(c, box));
      if (cells.length) lines.push({ y: l.y, fs: l.fs, cells });
    }
    return { width: page.width, rotation: page.rotation, lines };
  }

  // boxes(호출 쪽이 원하는 순서로 이미 정렬해 둔 [{page,x0,y0,x1,y1}, ...])를 실제
  // pages(pdf_text_reader.js의 readDocument 결과 pages 배열)에서 잘라내, 박스 하나 =
  // 가상의 쪽 하나로 이어붙인다. 결과는 core/js/pdf_table_extract.js의 analyze()에
  // 그대로 넣을 수 있는 pages 배열이다 — 박스 선택도 기존 자동판별(표/교대형/한줄형/
  // 원문만)을 그대로 타므로, 페이지에서 원하는 부분만 손으로 골라낸 뒤에도 그 안의
  // 구조는 자동으로 잡힌다.
  function buildVirtualPages(pages, boxes) {
    const byNum = {};
    for (const p of pages) byNum[p.num] = p;
    return boxes.map((b, i) => {
      const src = byNum[b.page];
      const cropped = src ? cropPageToBox(src, b) : { width: 0, rotation: 0, lines: [] };
      return { num: i + 1, width: cropped.width, rotation: cropped.rotation, lines: cropped.lines };
    });
  }

  // ── 지문(패러그래프) 그대로 저장 ────────────────────────────────
  // 독해집처럼 박스 하나가 "단어/문장 한 줄"이 아니라 문단 하나를 통째로 담는 경우,
  // pdf_table_extract.js의 자동판별(표/교대형/한줄형/원문만)에 태우면 PDF 줄바꿈 위치에서
  // 문장이 잘리거나 이상하게 이어붙는다(줄 = 항목 하나로 보는 방식이라서). 그래서 박스 하나 = 번호 하나로만 매기고, 그 안의 모든 줄을 공백으로 이어
  // 붙여 문단 하나로 돌려준다("해석 없음" 표시조차 안 붙인다 — 이 출력은 앱에 바로 불러오는
  // 게 아니라 AI에게 넘겨 문장 분리+번역을 맡기는 별도 파이프라인의 입력이 목적이라서다).
  function toPassageTxt(pages) {
    return pages.map((p, i) => {
      const text = p.lines.map((l) => l.cells.map((c) => c.text).join(' ')).join(' ').replace(/\s+/g, ' ').trim();
      return (i + 1) + '. ' + text;
    }).join('\n\n'); // 지문끼리 빈 줄로 떼어 놓아야 번호별 구분이 한눈에 들어온다(붙어 있으면 안 읽힘)
  }

  root.App = root.App || {};
  root.App.PDF = root.App.PDF || {};
  root.App.PDF.BoxSelectCommon = {
    SNAP_TOL, SNAP_BAND_MARGIN, SNAP_DARK, SNAP_MIN_RUN_PX, DETECT_MAX_PX, DETECT_MIN_RUN_PX,
    pixelLuma, rowMaxRun, colMaxRun, bestSnapIndex, snapRectToBorders,
    runReach, isOnVLine, isOnHLine, detectBoxAt,
    cropPageToBox, buildVirtualPages, toPassageTxt,
  };

})(typeof window !== 'undefined' ? window : globalThis);
