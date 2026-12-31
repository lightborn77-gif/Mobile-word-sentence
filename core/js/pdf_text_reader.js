/*
 * 역할 구분:
 * - 성격: 범용 PDF 텍스트 읽기 층 (PDF → 줄/칸 구조 → 텍스트)
 * - 주 책임: PDF.js 텍스트 아이템을 좌표로 줄·칸(cell)으로 묶고 읽는 순서를 복원한다.
 *   "무엇을 뽑을지"(단어장/회화/본문)는 여기서 정하지 않는다 — 그건 이 결과를 받는 쪽 몫.
 * - DOM 직접 접근: 없음(순수 함수). PDF.js 객체는 인자로 받는다.
 * - core/js/pdf_loader.js(PDF.js 로드 + 파일 선택 입구)는 텍스트 해석을 안 하므로 이
 *   파일과 역할이 겹치지 않는다. 어떤 PDF든 "글자가 어디에 있는지"를 잃지 않고 읽는 게
 *   이 파일의 목적이다.
 */

(function (root) {
  'use strict';

  // 자간/줄간/칸 간격은 글자 크기(fs) 배수로 잡는다. 고정 px로 잡으면 글자 크기가
  // 다른 PDF마다 표 칸과 단어 사이 공백을 구분하지 못한다.
  const OPT = {
    lineTol: 0.5,       // 같은 줄로 볼 y 차이 (글자 크기 배수)
    cellGapEm: 1.5,     // 이보다 벌어지면 다른 칸 (글자 크기 배수). 단어 사이 공백은 0.25em 안팎이라 안전 마진이 크다
    spaceGapEm: 0.2,    // 이보다 벌어지면 단어 사이 공백 (글자 크기 배수)
    overprintDist: 2,   // 굵게 흉내(겹쳐 찍기)로 볼 x/y 오차 (pt)
    anchorTol: 2,       // 칸 시작 x가 같다고 볼 오차 (pt)
    pageNumMargin: 0.06, // 이 비율의 위/아래 여백에 있는 숫자는 쪽 번호로 본다 (페이지 높이 비율)
    gutterMin: 0.35,    // 2단 조판 중앙 여백 후보 범위 (페이지 폭 비율)
    gutterMax: 0.65,
    gutterEm: 0.8       // 중앙 여백 최소 폭 (글자 크기 배수)
  };

// pdf.js 3.11.174의 cmaps/standard_fonts 자산 경로. 라이브러리 스크립트는 core/js/pdf_loader.js에서 cdnjs로
// 받지만, 이 두 자산은 실제 브라우저에서 cdnjs가 CORS 헤더를 안 줘 fetch가 막힌다 — CORS를 전부 허용하는
// jsDelivr(npm 미러)를 쓴다. cdnjs로 바꾸지 말 것. Node 테스트는 로컬 node_modules를 써서 이 문제를 못 잡는다
// (실제 뷰어 js/pdf_viewer.js에서 한글 자리에 점만 찍히는 걸로 드러난다).
//  - cMapUrl: 문자 코드→유니코드 매핑(없으면 CMap을 쓰는 한글 폰트 PDF에서 텍스트의 한글이 통째로 빠진다).
//  - standardFontDataUrl: PDF에 안 박힌 폰트를 대신 그릴 대체 글꼴(뷰어용, 없으면 점만 찍힌다).
  const CMAP_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/';
  const STANDARD_FONT_DATA_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/standard_fonts/';

  function docOptions(arrayBuffer) {
    // isEvalSupported: false — CVE-2024-4367(악성 PDF의 폰트 처리에서 임의 코드가 실행되는
    // pdf.js 4.2.67 미만 취약점) 완화. pdf_loader.js가 로드하는 3.11.174가 그 버전대다.
    const opts = {
      data: arrayBuffer, isEvalSupported: false,
      cMapUrl: CMAP_URL, cMapPacked: true,
      standardFontDataUrl: STANDARD_FONT_DATA_URL
    };
    // 오프라인 단일 파일의 내장 엔진이면 cmaps/글꼴을 네트워크 대신 내장 데이터에서 읽게 덮어쓴다
    // (core/js/pdf_loader.js의 embeddedDocOptions 참고). 그 밖의 경우는 null이라 위 CDN 옵션 그대로다.
    const emb = root.App?.PDF?.Loader?.embeddedDocOptions?.();
    return emb ? Object.assign(opts, emb) : opts;
  }

  function _fontSize(it) {
    const s = Math.hypot(it.transform[0], it.transform[1]);
    return s > 0 ? s : (it.height > 0 ? it.height : 10);
  }

  // pdf.js textContent.items → { x, y, x2, fs, text, rot } (빈 아이템 제외)
  // 90° 돌아간 글자(세로 글씨)는 "바로 세웠을 때"의 좌표로 옮긴다. 안 옮기면 글자 진행
  // 방향(y)과 폭 계산(x)이 어긋나서 한 페이지 글자가 전부 한 줄로 뭉친다.
  //   rot  90: 글자가 아래→위로 진행. 세우면 x'=y, y'=-x
  //   rot -90: 글자가 위→아래로 진행. 세우면 x'=-y, y'=x
  function _normalizeItems(rawItems) {
    const out = [];
    for (const it of rawItems) {
      if (!it || typeof it.str !== 'string' || !it.str.trim()) continue;
      const fs = _fontSize(it);
      const a = it.transform[0], b = it.transform[1];
      const tx = it.transform[4], ty = it.transform[5];
      const w = it.width || 0;
      let rot = 0, x = tx, y = ty;
      if (Math.abs(b) > Math.abs(a)) {
        rot = b > 0 ? 90 : -90;
        x = rot === 90 ? ty : -ty;
        y = rot === 90 ? -tx : tx;
      }
      out.push({ x, y, x2: x + w, fs, text: it.str, rot });
    }
    return out;
  }

  // 같은 자리에 겹쳐 찍힌 글자를 하나로 줄인다. 일부 PDF는 굵은 글씨를
  // "같은 글자를 1pt씩 밀어 여러 번" 찍어서 흉내 내고, 표제어만 따로 한 번 더 찍기도 한다.
  // → 거의 같은 위치에 있고 다른 쪽 글자가 이쪽 글자로 시작하면 짧은 쪽을 버린다.
  function _dropOverprints(items) {
    const keep = items.map(() => true);
    for (let i = 0; i < items.length; i++) {
      for (let j = 0; j < items.length; j++) {
        if (i === j || !keep[i] || !keep[j]) continue;
        const a = items[i], b = items[j];
        if (Math.abs(a.x - b.x) > OPT.overprintDist || Math.abs(a.y - b.y) > OPT.overprintDist) continue;
        const ta = a.text.trim(), tb = b.text.trim();
        if (ta.length < tb.length && tb.startsWith(ta)) keep[i] = false;
        else if (ta.length === tb.length && ta === tb && j < i) keep[i] = false;
      }
    }
    return items.filter((_, i) => keep[i]);
  }

  function _cleanText(s) {
    return s.replace(/\s+/g, ' ').trim();
  }

  // 한 줄의 아이템 → 칸 목록. 큰 간격은 칸 경계, 작은 간격은 공백/이어붙임.
  // anchors: 페이지 안 여러 줄에서 칸이 시작하는 x 위치들. 유의어가 길어서 다음 칸과의
  // 간격이 좁아진 줄도, 그 x에서 시작하는 글자는 새 칸으로 끊는다.
  function _lineToCells(lineItems, fs, anchors) {
    const sorted = lineItems.slice().sort((a, b) => a.x - b.x);
    const cells = [];
    let cur = null;
    for (const it of sorted) {
      if (cur) {
        const gap = it.x - cur.x2;
        const atAnchor = anchors.some(ax => Math.abs(it.x - ax) <= OPT.anchorTol) &&
                         !anchors.some(ax => Math.abs(cur.x - ax) <= OPT.anchorTol && Math.abs(it.x - ax) <= OPT.anchorTol);
        // 줄 맨 앞 번호("1", "121")는 번호 자릿수에 따라 다음 칸과의 간격이 들쭉날쭉해서
        // (한 자리는 크게 벌어지고 세 자리는 좁아짐) 문서 안에서 어떤 쪽은 칸이 갈리고 어떤
        // 쪽은 붙어버리는 비일관성이 생긴다 — 순수 숫자 뒤에 실제 공백만큼 벌어졌으면
        // 자릿수와 무관하게 항상 칸을 끊어 번호 칸을 문서 전체에서 일정하게 만든다.
        const leadingNumBreak = cells.length === 0 && /^\d+$/.test(cur.text) && gap > OPT.spaceGapEm * fs;
        if (gap > OPT.cellGapEm * fs || (atAnchor && gap > OPT.spaceGapEm * fs) || leadingNumBreak) {
          cells.push(cur);
          cur = null;
        } else {
          cur.text += (gap > OPT.spaceGapEm * fs ? ' ' : '') + it.text;
          cur.x2 = Math.max(cur.x2, it.x2);
          continue;
        }
      }
      cur = { x: it.x, x2: it.x2, text: it.text };
    }
    if (cur) cells.push(cur);
    for (const c of cells) c.text = _cleanText(c.text);
    return cells.filter(c => c.text);
  }

  // 표처럼 여러 줄에서 반복해서 칸이 시작되는 x 위치를 찾는다.
  // 첫 칸이 아닌 칸의 시작점 중, 여러 줄(최소 3줄 + 칸 있는 줄의 20% 이상)에 나오는 것만 쓴다.
  function _findAnchors(groups) {
    const starts = [];
    let multi = 0;
    for (const g of groups) {
      const cells = _lineToCells(g.items, g.fs, []);
      if (cells.length >= 2) multi++;
      for (let i = 1; i < cells.length; i++) starts.push(cells[i].x);
    }
    if (multi < 3) return [];
    starts.sort((a, b) => a - b);
    const anchors = [];
    let i = 0;
    while (i < starts.length) {
      let j = i;
      while (j + 1 < starts.length && starts[j + 1] - starts[i] <= OPT.anchorTol) j++;
      if (j - i + 1 >= Math.max(3, multi * 0.2)) {
        let sum = 0;
        for (let k = i; k <= j; k++) sum += starts[k];
        anchors.push(sum / (j - i + 1));
      }
      i = j + 1;
    }
    return anchors;
  }

  // 같은 방향(rot)의 아이템들 → 줄(위→아래) 목록. 줄 = { y, fs, cells:[{x,x2,text}] }
  function _itemsToLines(items) {
    items = _dropOverprints(items);
    items.sort((a, b) => b.y - a.y || a.x - b.x);

    const groups = [];
    for (const it of items) {
      const g = groups[groups.length - 1];
      if (g && Math.abs(it.y - g.y) <= OPT.lineTol * Math.min(it.fs, g.fs)) {
        g.items.push(it);
        g.fs = Math.max(g.fs, it.fs);
      } else {
        groups.push({ y: it.y, fs: it.fs, items: [it] });
      }
    }
    const anchors = _findAnchors(groups);
    return groups
      .map(g => ({ y: g.y, fs: g.fs, cells: _lineToCells(g.items, g.fs, anchors) }))
      .filter(l => l.cells.length);
  }

  // pdf.js textContent.items → { width, rotation, lines }.
  // 페이지에 글자 방향이 섞여 있으면 가장 많은 방향을 먼저, 나머지는 뒤에 이어 붙인다
  // (방향마다 좌표계가 달라서 한 줄로 섞을 수 없다).
  // viewport: { width, height } (회전 글자 페이지는 세웠을 때의 폭 = height).
  function buildPage(rawItems, viewport) {
    let all = _normalizeItems(rawItems);
    // 쪽 번호(위/아래 여백의 숫자만 있는 글자)는 본문 줄에 붙어 뜻에 섞이므로 뺀다.
    // 회전 글자 페이지는 좌표계가 달라 건드리지 않는다.
    if (viewport && viewport.height > 0) {
      const margin = viewport.height * OPT.pageNumMargin;
      all = all.filter(it => !(it.rot === 0 && /^\d{1,4}$/.test(it.text.trim()) &&
        (it.y < margin || it.y > viewport.height - margin)));
    }
    const byRot = { 0: [], 90: [], '-90': [] };
    for (const it of all) byRot[it.rot].push(it);
    const order = Object.keys(byRot).sort((a, b) => byRot[b].length - byRot[a].length).filter(k => byRot[k].length);
    const lines = [];
    for (const k of order) lines.push(..._itemsToLines(byRot[k]));
    const rotation = order.length ? +order[0] : 0;
    const vw = viewport ? viewport.width : 0, vh = viewport ? viewport.height : 0;
    return { width: rotation === 0 ? vw : vh, rotation, lines };
  }

  function buildLines(rawItems) {
    return buildPage(rawItems, null).lines;
  }

  // 2단 조판의 중앙 여백을 찾는다. 없으면 null.
  // 페이지 폭의 35~65% 안에서 거의 어떤 줄도 지나가지 않는 가장 긴 빈 띠를 쓰고,
  // 양쪽에 글자가 충분히(각 20% 이상) 있어야 한다.
  function detectGutter(lines, width) {
    if (!lines.length || !(width > 0)) return null;
    const n = Math.ceil(width);
    const cover = new Array(n).fill(0);
    for (const l of lines) {
      for (const c of l.cells) {
        const a = Math.max(0, Math.floor(c.x)), b = Math.min(n - 1, Math.ceil(c.x2));
        for (let i = a; i <= b; i++) cover[i]++;
      }
    }
    const tol = Math.max(1, Math.floor(lines.length * 0.1)); // 가로지르는 제목줄 몇 개는 허용
    const lo = Math.floor(width * OPT.gutterMin), hi = Math.ceil(width * OPT.gutterMax);
    let best = null, runStart = -1;
    for (let i = lo; i <= hi + 1; i++) {
      const empty = i <= hi && cover[i] <= tol;
      if (empty && runStart < 0) runStart = i;
      if (!empty && runStart >= 0) {
        if (!best || i - runStart > best.x2 - best.x1) best = { x1: runStart, x2: i };
        runStart = -1;
      }
    }
    if (!best) return null;
    const fs = lines.reduce((m, l) => Math.max(m, l.fs), 0) || 10;
    if (best.x2 - best.x1 < OPT.gutterEm * fs) return null;

    const mid = (best.x1 + best.x2) / 2;
    let left = 0, right = 0;
    for (const l of lines) for (const c of l.cells) ((c.x + c.x2) / 2 < mid ? left++ : right++);
    const total = left + right;
    if (left < total * 0.2 || right < total * 0.2) return null;
    return { x: mid, x1: best.x1, x2: best.x2 };
  }

  // 페이지를 읽는 순서의 줄 목록으로. mode:
  //  'rows'    — 위→아래 줄 그대로(표 형식에 맞음). 칸은 그대로 유지.
  //  'columns' — 2단 조판이면 왼쪽 단을 다 읽은 뒤 오른쪽 단(산문/사전형에 맞음).
  //              제목처럼 양쪽을 가로지르는 줄은 그 줄에서 단 읽기를 끊는다.
  function orderedLines(page, mode) {
    if (mode !== 'columns') return page.lines;
    const g = detectGutter(page.lines, page.width);
    if (!g) return page.lines;

    const out = [];
    let left = [], right = [];
    const flush = () => { out.push(...left, ...right); left = []; right = []; };
    for (const l of page.lines) {
      const crosses = l.cells.some(c => c.x < g.x1 && c.x2 > g.x2);
      if (crosses) {
        flush();
        out.push(l);
        continue;
      }
      const lc = l.cells.filter(c => (c.x + c.x2) / 2 < g.x);
      const rc = l.cells.filter(c => (c.x + c.x2) / 2 >= g.x);
      // side: 표 추출(pdf_table_extract.js)이 단(왼/오른쪽)마다 칸 위치를 따로 잡기 위한 표시
      if (lc.length) left.push({ y: l.y, fs: l.fs, cells: lc, side: 'L' });
      if (rc.length) right.push({ y: l.y, fs: l.fs, cells: rc, side: 'R' });
    }
    flush();
    return out;
  }

// 읽기 모드 자동 판별: 'rows'(표처럼 줄 그대로) vs 'columns'(2단 조판, 왼쪽 단→오른쪽 단).
// 좌표만으로는 "표의 중앙 여백"과 "2단 조판의 단 사이 여백"이 똑같이 생겨서, 여백 양쪽 글자의 "문자 종류"와
// "줄마다 좌우가 짝을 이루는지"로 가른다:
//  - 한쪽은 영문/숫자, 다른 쪽은 한글 위주 → 서로 짝인 칸(번호·단어 | 뜻) = 표 → rows
//  - 양쪽이 비슷하게 섞임 → 각 단이 독립된 내용 = 2단 조판 → columns
//  - "표"로 나와도 거의 모든 줄이 좌우 칸을 같이 갖지 않으면(짝이 안 맞으면) 번역 칸이 없는 순수 영문 2단
//    프로즈/대본(자막형 대본, 영영사전 등 — 한글 비율로는 못 가림)으로 보고 columns로 뒤집는다.
//  - 중앙 여백이 있는 페이지가 절반 미만이거나 글자가 너무 적음 → rows
// 표본은 글자가 있는 페이지 중 최대 sample개(고르게).
// _LATIN은 "한글이 아닌 원문 글자" — 일본어(가나·한자)/중국어(한자)도 세어 일본어|한글, 중국어|한글 표도
// 영어|한글 표와 같은 방식으로 판별되게 한다.
  const _HANGUL = /[가-힣]/g, _LATIN = /[A-Za-z぀-ヿ㐀-䶿一-鿿ｦ-ﾟ]/g;
  function detectMode(pages, sample) {
    sample = sample || 12;
    const withText = pages.filter(p => p.lines.length >= 5);
    if (!withText.length) return { mode: 'rows', reason: 'no-text' };
    const step = Math.max(1, Math.floor(withText.length / sample));
    const picked = withText.filter((_, i) => i % step === 0).slice(0, sample);

    let gutterPages = 0, lh = 0, ll = 0, rh = 0, rl = 0;
    let sidedLines = 0, pairedLines = 0;
    for (const p of picked) {
      const g = detectGutter(p.lines, p.width);
      if (!g) continue;
      gutterPages++;
      for (const l of p.lines) {
        let hasLeft = false, hasRight = false;
        for (const c of l.cells) {
          const isLeft = (c.x + c.x2) / 2 < g.x;
          const h = (c.text.match(_HANGUL) || []).length, a = (c.text.match(_LATIN) || []).length;
          if (isLeft) { lh += h; ll += a; hasLeft = true; } else { rh += h; rl += a; hasRight = true; }
        }
        if (hasLeft || hasRight) { sidedLines++; if (hasLeft && hasRight) pairedLines++; }
      }
    }
    if (gutterPages * 2 < picked.length) return { mode: 'rows', reason: 'no-gutter' };
    const nl = lh + ll, nr = rh + rl;
    if (nl < 20 || nr < 20) return { mode: 'rows', reason: 'too-little-text' };
    const fl = lh / nl, fr = rh / nr; // 각 쪽의 한글 비율
    // 2단 조판이면 "양쪽 모두" 한글이 상당히 섞여 있다(각 단이 영어+한글 내용을 따로 가짐).
    // 한쪽이 영문 위주(예: 넓은 표에서 단어·유의어 열 | 뜻 열)면 표 한가운데 빈 띠를 여백으로
    // 오인한 것 → rows.
    if (fl >= 0.15 && fr >= 0.15) return { mode: 'columns', reason: 'independent-columns' };
    // 진짜 표라면(번호·단어 | 뜻) 줄마다 좌우 칸이 함께 있는 게 보통이다. 좌우가 짝을 이루는
    // 줄이 절반도 안 되면 — 단마다 줄바꿈이 따로 노는 독립된 2단(예: 번역 없는 영문 대본을
    // 지면 절약을 위해 2단으로 짠 경우) — columns로 본다.
    if (sidedLines >= 10 && pairedLines / sidedLines < 0.5) return { mode: 'columns', reason: 'unpaired-sides' };
    return { mode: 'rows', reason: 'complementary-sides' };
  }

  // 줄 → 텍스트. 칸은 탭으로 구분해서 표 구조를 잃지 않는다.
  function pageToText(page, mode) {
    return orderedLines(page, mode).map(l => l.cells.map(c => c.text).join('\t')).join('\n');
  }

  function pagesToText(pages, mode) {
    return pages.map(p => pageToText(p, mode)).join('\n\n');
  }

  // pdf.js 문서 → { numPages, pages:[{ num, width, rotation, lines }] }
  // 모드는 여기서 정하지 않는다(줄/칸까지만 만들어 두고 pageToText 때 고른다) —
  // 미리보기에서 모드를 바꿀 때 PDF를 다시 파싱하지 않기 위해서다.
  async function readDocument(pdfDoc, opts) {
    const onProgress = opts && opts.onProgress;
    const pages = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const built = buildPage(content.items, viewport);
      pages.push({ num: p, width: built.width, rotation: built.rotation, lines: built.lines });
      if (onProgress) onProgress(p, pdfDoc.numPages);
    }
    return { numPages: pdfDoc.numPages, pages };
  }

  root.App = root.App || {};
  root.App.PDF = root.App.PDF || {};
  root.App.PDF.TextReader = {
    docOptions,
    buildPage,
    buildLines,
    detectGutter,
    detectMode,
    orderedLines,
    pageToText,
    pagesToText,
    readDocument
  };

})(typeof window !== 'undefined' ? window : globalThis);
