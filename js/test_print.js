/* =========================================================
 * Test/Answer PDF 생성 (Print-to-PDF 방식, 완전 오프라인)
 * - App.UI.generateTestPDF(mode) 하나만 외부에 노출('test' | 'answer')
 * - HTML/CSS로 인쇄용 문서를 만들어 새 창에 띄우고 window.print() 호출
 *   (별도 PDF 라이브러리 없이 브라우저 인쇄 기능에 위임)
 * - 데이터 소스: _pickPool()이 App.SRS.getFiltered()(현재 범위/필터가 적용된 목록)를 쓴다.
 * - ui_bindings.js의 [data-bind="generate-test-pdf"] 클릭 바인딩이
 *   이 함수를 호출하는 진입점이다.
 * ========================================================= */

(function(){
  'use strict';

  
  function _shuffle(arr){
    for(let i=arr.length-1;i>0;i--){
      const j = Math.floor(Math.random()*(i+1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  function _pickPool(){
    // 모바일 버전의 데이터 구조 사용
    const App = window.App || {};

    if (typeof App.SRS.getFiltered === 'function') {
      try { return App.SRS.getFiltered() || []; } catch (e) { console.warn('[test_print.js]', e); }
    }
    
    return [];
  }
  function _getDirection(){
    // quizDirection은 App.State의 개별 게터가 없고 getSetting('quizDirection')으로만 읽는다(js/app_state.js). 값이 없으면 단어→뜻.
    const State = window.App?.State || null;
    let quizDir;
    if (State && typeof State.getSetting === 'function') {
      quizDir = State.getSetting('quizDirection');
    }
    quizDir = quizDir || 'wordToMeaning';

    if (quizDir === 'mixed') return 'mixed';
    if (quizDir === 'meaningToWord') return 'meaningToWord';
    return 'wordToMeaning';
  }

  function _normalizeItem(it){
    const word = it.word || it.eng || it.en || it.front || it[0] || '';
    const mean = App.Text.stripPosStamp(it.meaning) || it.kor || it.mean || it.ko || it.back || it[1] || '';
    const num  = it.num || it.n || it.id || '';
    return { num, word, mean };
  }

  function _build(pool, count, direction, shuffle){
    const items = pool.map(_normalizeItem).filter(x => x.word && x.mean);
    if(items.length === 0) return {q:[], a:[]};

    let picked = items.slice();
    picked.sort((a,b)=>{
      const an = parseInt(a.num,10), bn=parseInt(b.num,10);
      if(Number.isFinite(an) && Number.isFinite(bn)) return an-bn;
      return (''+a.num).localeCompare(''+b.num);
    });

    if(shuffle) _shuffle(picked);
    picked = picked.slice(0, Math.min(count, picked.length));

    const q=[], a=[];
    for(let i=0;i<picked.length;i++){
      const it = picked[i];
      let dir = direction;
      if(direction === 'mixed') dir = (Math.random()<0.5)?'wordToMeaning':'meaningToWord';

      const prompt = (dir==='meaningToWord')?it.mean:it.word;
      const ans    = (dir==='meaningToWord')?it.word:it.mean;

      q.push({i:i+1, p:prompt});
      a.push({i:i+1, p:prompt, a:ans});
    }
    return {q,a};
  }

  // 글씨 크기 즉석 선택(PrintOptions) 값 → 실제 pt/mm 매핑.
  // 표 형식과 세로형이 서로 다른 요소(td vs 빈칸 박스 높이)를 스케일하므로 프리셋을 분리해 둔다.
  const TABLE_SIZE_PRESET = {
    small:  { body: '8pt',  td: '7.5pt', h2: '14pt' },
    medium: { body: '9pt',  td: '8.5pt', h2: '16pt' },
    large:  { body: '11pt', td: '10.5pt', h2: '18pt' }
  };
  // blank는 문제지의 손글씨 칸 높이다 — 정답지 밑줄(.stk-ans)과 같은 방식의 밑줄 한 줄이라
  // "손글씨 한 줄 쓸 만큼"만 잡는다(표형태보단 넉넉하되 테두리 박스보단 훨씬 적게).
  const STACKED_SIZE_PRESET = {
    small:  { q: '10pt', ans: '10pt', blank: '8mm',  gap: '9mm' },
    medium: { q: '12pt', ans: '12pt', blank: '10mm', gap: '11mm' },
    large:  { q: '14pt', ans: '14pt', blank: '12mm', gap: '14mm' }
  };

  // fontSize가 'small'|'medium'|'large'면 프리셋을 그대로, 숫자(직접입력 pt)면
  // medium 프리셋을 그 pt값 기준으로 비례 스케일해서 만들어 반환한다.
  // baseKey는 프리셋 안에서 "직접 입력한 pt가 곧 이 값"으로 취급할 필드 이름
  // (표=body, 세로형=q) — 나머지 필드(td/h2, ans/blank/gap)는 같은 배율로 따라감.
  function _resolveSize(fontSize, preset, baseKey) {
    if (preset[fontSize]) return preset[fontSize];
    const customPt = parseFloat(fontSize);
    if (!Number.isFinite(customPt) || customPt <= 0) return preset.medium;
    const mediumBase = parseFloat(preset.medium[baseKey]);
    const scale = customPt / mediumBase;
    const out = {};
    for (const k in preset.medium) {
      const m = String(preset.medium[k]).match(/^([\d.]+)(\D+)$/);
      out[k] = m ? (Math.round(parseFloat(m[1]) * scale * 100) / 100) + m[2] : preset.medium[k];
    }
    return out;
  }

  // 여백 옵션('normal'|'narrow', PrintOptions가 넘겨줌) → @page 여백/인쇄 시 body 안쪽 여백(mm).
  // 'narrow'는 프린터가 물리적으로 못 찍는 가장자리(보통 3~5mm)를 피해 5mm로 잡는다 —
  // 0mm로 두면 가장자리 글자가 잘릴 수 있다.
  function _pageMm(margin, normalMm){ return margin === 'narrow' ? 5 : normalMm; }
  function _printPadMm(margin){ return margin === 'narrow' ? 0 : 5; }

  // 1단 표가 한 장에 들어가는 최대 줄 수(측정값: 보통 여백 약 38줄, 좁은 여백 약 42줄).
  // 이보다 많으면 2단으로 나눈다. 글씨를 크게 키우면 실제 한도는 조금 줄 수 있다.
  function _singleColumnMax(margin){ return margin === 'narrow' ? 42 : 38; }

  // 항목을 하나씩 쌓다가 남은 페이지 공간을 넘기면 그 항목부터 다음 페이지로
  // 넘기는 방식으로 page-break-before를 직접 계산해 넣는다. 이렇게 안 하면
  // 브라우저 기본 인쇄 흐름 + page-break-inside:avoid 조합에서, 페이지에 다 못
  // 들어가는 항목이 통째로 다음 페이지로 밀리면서 앞 페이지 아래쪽이 빈 채로
  // 남는다(정확히 "한 장당 최대 몇 개"를 세기 어려워지는 원인). pageMm은 인쇄 창
  // <style>의 @page 여백과 반드시 같은 값(A4, _pageMm)을 넘겨야 계산이 맞는다.
  function _PAGINATION_SCRIPT(itemSelector, pageMm){
    return `(function(){
      var SAFETY_MM = 4; // 화면 측정과 실제 인쇄 렌더링 간 오차 대비 여유분
      var PAGE_H_PX = (297 - ${pageMm}*2 - SAFETY_MM) * 96/25.4;
      var header = document.querySelector('.header');
      var headerPx = header ? header.getBoundingClientRect().height : 0;
      var items = document.querySelectorAll('${itemSelector}');
      var budget = PAGE_H_PX - headerPx;
      var used = 0;
      items.forEach(function(el, idx){
        var cs = getComputedStyle(el);
        var h = el.getBoundingClientRect().height + parseFloat(cs.marginBottom || 0);
        if (idx > 0 && used + h > budget) {
          el.style.pageBreakBefore = 'always';
          used = h;
          budget = PAGE_H_PX;
        } else {
          used += h;
        }
      });
      setTimeout(function(){ window.print(); }, 100);
    })();`;
  }

  // 문제지/정답지는 서로 다른 클릭으로 뽑는다 — 정답지를 뽑을 때 다시 섞으면 번호별 내용이 어긋난다.
  // "같은 필터 결과 배열인가"로 같은 판인지 보면 퀴즈 한 문제·외웠음·날짜 변경·앱 재시작마다 배열이 새로 만들어져
  // 어긋나므로, 문제지를 뽑을 때 문항 배치({id, q, a})를 저장소에 남기고 정답지는 그걸 그대로 쓴다.
  // id(#A7K3)는 양쪽 제목에 찍어 어긋났을 때 눈으로도 알아보게 한다.
  const SHEET_ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 0/O, 1/I 혼동 글자 제외
  function _newSheetId(){
    let s = '';
    for(let i=0;i<4;i++) s += SHEET_ID_CHARS[Math.floor(Math.random()*SHEET_ID_CHARS.length)];
    return s;
  }
  // getJSON/setJSON이 읽기·쓰기 실패를 알아서 다룬다(깨진 값은 기본값 null).
  function _loadSheet(){
    const v = App.Storage.getJSON(App.StorageKeys.PRINT_SHEET, null);
    return (v && v.id && Array.isArray(v.q) && Array.isArray(v.a) && v.q.length) ? v : null;
  }
  function _saveSheet(sheet){ App.Storage.setJSON(App.StorageKeys.PRINT_SHEET, sheet); }
  // 문제지는 항상 새로 섞어 새 배치를 남기고, 정답지는 남은 배치를 쓴다(없을 때만 새로 만든다).
  function _getSheet(isAnswer, pool, count, dir, shuffle){
    if(isAnswer){
      const saved = _loadSheet();
      if(saved) return saved;
    }
    const built = _build(pool, count, dir, shuffle);
    if(!built.q.length) return null;
    const sheet = { id: _newSheetId(), q: built.q, a: built.a };
    _saveSheet(sheet);
    return sheet;
  }

  // 2단 표의 쪽 나누기: 줄을 왼쪽 열 → 오른쪽 열 → 다음 쪽 순으로, 실제 줄 높이를 재서
  // 쪽 높이가 허용하는 만큼만 채운다. 각 쪽은 좌/우 반반으로 맞춰 한쪽만 길어지지 않게
  // 한다(반반이 높이에 안 맞으면 채운 그대로 둠). 쪽마다 page-break-before를 줘서 양면이면
  // 앞면→뒷면으로 이어진다.
  // opts.perPage>0: 한 쪽에 그 개수까지만. opts.balance: 쪽 수는 그대로 두고 쪽마다 개수를
  // 균등하게(가득 채웠을 때의 쪽 수 기준). opts.stretch: 줄 높이를 늘려 쪽을 채움(최대 2배).
  function _TWO_COL_SCRIPT(pageMm, padMm, opts){
    opts = opts || {};
    return `<script>(function(){
      var SAFETY_MM = 4;
      var PAGE_H = (297 - ${pageMm}*2 - ${padMm}*2 - SAFETY_MM) * 96/25.4;
      var COLS_TOP = 10, TABLE_BORDER = 2, MAX_STRETCH = 2;
      var src = document.getElementById('src');
      var trs = [].slice.call(src.querySelectorAll('tr'));
      var hs = trs.map(function(tr){ return tr.getBoundingClientRect().height; });
      var header = document.querySelector('.header');
      var headerPx = header ? header.getBoundingClientRect().height + 15 : 0;
      var n = trs.length;
      function plan(limit){
        var pages = [], i = 0;
        while (i < n) {
          var budget = PAGE_H - COLS_TOP - TABLE_BORDER - (pages.length === 0 ? headerPx : 0);
          var cols = [[], []];
          var taken = 0;
          for (var c = 0; c < 2 && i < n; c++) {
            var used = 0;
            while (i < n && (!limit || taken < limit) && (cols[c].length === 0 || used + hs[i] <= budget)) { used += hs[i]; cols[c].push(i); i++; taken++; }
          }
          pages.push({ cols: cols, budget: budget });
        }
        return pages;
      }
      var PER_PAGE = ${opts.perPage || 0};
      if (!PER_PAGE && ${opts.balance ? 'true' : 'false'}) {
        // 균등 개수가 머리글 있는 첫 쪽 한도보다 크면 남는 몇 개가 새 쪽을 만들므로,
        // 쪽 수가 가득 채웠을 때와 같아질 때까지 개수를 조금씩 올린다.
        var fullPages = plan(0).length;
        PER_PAGE = Math.ceil(n / fullPages);
        while (PER_PAGE < n && plan(PER_PAGE).length > fullPages) PER_PAGE++;
      }
      var pages = plan(PER_PAGE);
      function colH(idxs){ var s = 0; idxs.forEach(function(k){ s += hs[k]; }); return s; }
      pages = pages.map(function(p){
        var all = p.cols[0].concat(p.cols[1]);
        var half = Math.ceil(all.length / 2);
        var bal = [all.slice(0, half), all.slice(half)];
        if (colH(bal[0]) <= p.budget && colH(bal[1]) <= p.budget) p.cols = bal;
        return p;
      });
      if (${opts.stretch ? 'true' : 'false'}) {
        var f = MAX_STRETCH;
        pages.forEach(function(p){
          var h = Math.max(colH(p.cols[0]), colH(p.cols[1]));
          if (h > 0) f = Math.min(f, p.budget / h);
        });
        if (f > 1.02) trs.forEach(function(tr, k){ tr.style.height = (hs[k] * f) + 'px'; });
      }
      var out = document.getElementById('pages');
      pages.forEach(function(p, pi){
        var pg = document.createElement('div');
        if (pi > 0) pg.style.pageBreakBefore = 'always';
        var wrap = document.createElement('div');
        wrap.className = 'columns';
        p.cols.forEach(function(idxs){
          var col = document.createElement('div'); col.className = 'column';
          var t = document.createElement('table'), tb = document.createElement('tbody');
          idxs.forEach(function(k){ tb.appendChild(trs[k]); });
          t.appendChild(tb); col.appendChild(t); wrap.appendChild(col);
        });
        pg.appendChild(wrap); out.appendChild(pg);
      });
      src.remove();
      setTimeout(function(){ window.print(); }, 200);
    })();</script>`;
  }

// "접어서 보기": 한 줄에 항목 두 개를 놓는다.
//  - 'once':  [영어|영어|뜻|뜻] — 종이를 세로 가운데로 접으면 영어만 보이고 뜻은 뒤로 접힌다.
//  - 'twice': [뜻|영어|영어|뜻] — 양쪽 바깥 뜻 칸을 각각 뒤로 접는다(접는 선 25%, 75%).
//    [영어|뜻|영어|뜻]은 가운데 뜻 칸이 접는 선 사이에 끼어 어떻게 접어도 다 못 가려서 안 쓴다.
// 한 줄의 네 칸이 같은 행 높이를 공유해 줄바꿈이 나도 영어와 뜻이 같은 줄에 맞춰진다(줄 높이 = 두 항목 중 큰 쪽).
// 항목은 (0,1),(2,3)… 순서로 짝지어 가로로 읽힌다. 쪽 나누기 옵션(perPage/balance/stretch)은 _TWO_COL_SCRIPT와
// 같은 규칙이되 단위가 "항목 한 줄(=두 항목)"이다.
  function _FOLD_SCRIPT(pageMm, padMm, opts){
    opts = opts || {};
    return `<script>(function(){
      var SAFETY_MM = 4;
      var PAGE_H = (297 - ${pageMm}*2 - ${padMm}*2 - SAFETY_MM) * 96/25.4;
      var COLS_TOP = 10, TABLE_BORDER = 2, MAX_STRETCH = 2;
      var src = document.getElementById('src');
      var trs = [].slice.call(src.querySelectorAll('tr'));
      var hs = trs.map(function(tr){ return tr.getBoundingClientRect().height; });
      var header = document.querySelector('.header');
      var headerPx = header ? header.getBoundingClientRect().height + 15 : 0;
      var nU = Math.ceil(trs.length / 2);
      var uh = [];
      for (var k = 0; k < nU; k++) uh.push(Math.max(hs[2*k], hs[2*k+1] || 0));
      function plan(limit){
        var pages = [], i = 0;
        while (i < nU) {
          var budget = PAGE_H - COLS_TOP - TABLE_BORDER - (pages.length === 0 ? headerPx : 0);
          var units = [], used = 0;
          while (i < nU && (!limit || units.length < limit) && (units.length === 0 || used + uh[i] <= budget)) { used += uh[i]; units.push(i); i++; }
          pages.push({ units: units, budget: budget, h: used });
        }
        return pages;
      }
      var limit = Math.ceil((${opts.perPage || 0}) / 2);
      if (!limit && ${opts.balance ? 'true' : 'false'}) {
        var fullPages = plan(0).length;
        limit = Math.ceil(nU / fullPages);
        while (limit < nU && plan(limit).length > fullPages) limit++;
      }
      var pages = plan(limit);
      var f = 1;
      if (${opts.stretch ? 'true' : 'false'}) {
        f = MAX_STRETCH;
        pages.forEach(function(p){ if (p.h > 0) f = Math.min(f, p.budget / p.h); });
        if (f < 1.02) f = 1;
      }
      function cell(tr, idx, cls){
        var td = document.createElement('td');
        var s = tr && tr.children[idx];
        td.className = s ? s.className : 'question2';
        if (s) td.innerHTML = s.innerHTML;
        if (cls) td.className += ' ' + cls;
        return td;
      }
      var out = document.getElementById('pages');
      pages.forEach(function(p, pi){
        var pg = document.createElement('div');
        if (pi > 0) pg.style.pageBreakBefore = 'always';
        var wrap = document.createElement('div'); wrap.className = 'columns';
        var col = document.createElement('div'); col.className = 'column';
        var t = document.createElement('table'); t.className = 'fold';
        var tb = document.createElement('tbody');
        p.units.forEach(function(u){
          var a = trs[2*u], b = trs[2*u+1];
          var tr = document.createElement('tr');
          if (${opts.fold === 'twice' ? 'true' : 'false'}) {
            tr.appendChild(cell(a, 1)); tr.appendChild(cell(a, 0, 'cut'));
            tr.appendChild(cell(b, 0)); tr.appendChild(cell(b, 1, 'cut'));
          } else {
            tr.appendChild(cell(a, 0)); tr.appendChild(cell(b, 0));
            tr.appendChild(cell(a, 1, 'cut')); tr.appendChild(cell(b, 1));
          }
          if (f > 1) tr.style.height = (uh[u] * f) + 'px';
          tb.appendChild(tr);
        });
        t.appendChild(tb); col.appendChild(t); wrap.appendChild(col); pg.appendChild(wrap); out.appendChild(pg);
      });
      src.remove();
      setTimeout(function(){ window.print(); }, 200);
    })();</script>`;
  }

  // 1단이 한 장에 들어가는 줄 수를 넘으면 2단(_singleColumnMax 참고).
  // 2단은 몇 쪽이 되든 상관없다 — 쪽 나누기는 _TWO_COL_SCRIPT가 실제 줄 높이를
  // 재서 맡는다(앞면이 차면 나머지가 다음 쪽=양면이면 뒷면으로 이어짐).
  // perPage(쪽당 개수 직접 지정)보다 많으면 1단으로 한 쪽에 안 담기므로 2단으로 보낸다.
  // "접어서 보기"(fold)는 고르면 항상 2단 경로를 탄다(기본은 꺼짐).
  function _isTwoColumnTable(rows, margin, layoutOpts){
    const perPage = layoutOpts.perPage;
    return !!layoutOpts.fold || rows.length > _singleColumnMax(margin) || (perPage > 0 && rows.length > perPage);
  }

  // 2단 구조: 번호 없이 영어|뜻 구조
  // 여기서는 좌/우로 나누지 않고 모든 줄을 #src 표 하나에 넣어 두기만 한다.
  // 실제 쪽/열 배치는 인쇄 창에서 _TWO_COL_SCRIPT(접기면 _FOLD_SCRIPT)가 줄 높이를 재서 정한다
  // (긴 영어 표현이 줄바꿈돼 높이가 달라져도 넘치지 않도록).
  function _twoColTableHtml(rows, isAnswer, isFold, pageMm, padMm, esc){
    const rowsHtml = rows.map(r=>{
      if(isAnswer){
        return `
              <tr>
                <td class="question2">${esc(r.p)}</td>
                <td class="answer2">${esc(r.a)}</td>
              </tr>`;
      }else{
        return `
              <tr>
                <td class="question2">${esc(r.p)}</td>
                <td class="blank2"></td>
              </tr>`;
      }
    }).join('');

    // sheet 폭은 인쇄 시 실제 본문 폭(용지 210mm - 여백 - 안쪽여백)과 같게 고정한다.
    // 화면(새 창) 크기와 무관하게 인쇄 폭 기준으로 줄바꿈 높이를 재기 위해서다.
    return `
        <div class="sheet" style="width:${210 - 2 * pageMm - 2 * padMm}mm">
          <div id="pages"></div>
          <div id="src" class="columns${isFold ? ' foldsrc' : ''}">
            <div class="column">
              <table>
                <tbody>
                  ${rowsHtml}
                </tbody>
              </table>
            </div>
            <div class="column"></div>
          </div>
        </div>
      `;
  }

  // 1단 구조: 원 안의 번호 + 영어|뜻 구조
  function _oneColTableHtml(rows, isAnswer, esc){
    const rowsHtml = rows.map(r=>{
      const circledNum = `<span class="circled-num">${r.i}</span>`;
      if(isAnswer){
        return `
              <tr>
                <td class="num1">${circledNum}</td>
                <td class="question1">${esc(r.p)}</td>
                <td class="answer1">${esc(r.a)}</td>
              </tr>`;
      }else{
        return `
              <tr>
                <td class="num1">${circledNum}</td>
                <td class="question1">${esc(r.p)}</td>
                <td class="blank1"></td>
              </tr>`;
      }
    }).join('');

    return `
        <div class="single-column">
          <table>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      `;
  }

  // 인쇄창 쪽 나누기/인쇄 호출 스크립트: 1단은 바로 인쇄, 2단/접기는 줄 높이를 재서 배치한 뒤 인쇄.
  function _tableLayoutScript(is2Column, isFold, pageMm, padMm, layoutOpts){
    if(!is2Column) return '<script>setTimeout(()=>window.print(),200)</script>';
    return isFold ? _FOLD_SCRIPT(pageMm, padMm, layoutOpts) : _TWO_COL_SCRIPT(pageMm, padMm, layoutOpts);
  }

  // 표 형식 인쇄창의 <style> 내용. size는 _resolveSize(…, TABLE_SIZE_PRESET, 'body') 결과.
  function _tableCss(size, margin){
    return `
@page{margin:${_pageMm(margin, 10)}mm; size: A4}
*{margin:0; padding:0; box-sizing:border-box}
body{font-family:Arial, sans-serif; font-size:${size.body}; padding:10px}

.header{
  text-align:center;
  margin-bottom:15px;
  padding-bottom:10px;
  border-bottom:2px solid #333;
}
.header h2{
  font-size:${size.h2};
  margin-bottom:8px;
}
.info-fields{
  display:flex;
  justify-content:center;
  gap:40px;
  margin-top:8px;
}
.info-field{
  display:flex;
  align-items:center;
  gap:8px;
}
.info-field label{
  font-weight:bold;
  font-size:10pt;
}
.info-field .input-line{
  border-bottom:1px solid #000;
  min-width:150px;
  height:20px;
}

/* 1단 구조 스타일 */
.single-column{
  margin-top:10px;
}
.circled-num{
  display:inline-block;
  width:18px;
  height:18px;
  line-height:18px;
  text-align:center;
  border:1px solid #333;
  border-radius:50%;
  font-size:7pt;
}
.num1{
  width:24px;
  text-align:center;
  padding:2px 2px;
}
.question1{
  width:50%;
}
.answer1, .blank1{
  width:calc(50% - 24px);
}
.blank1{
  min-height:16px;
}

/* 2단 구조 스타일 */
.columns{
  display:flex;
  gap:10px;
  margin-top:10px;
}
.column{
  flex:1;
}
.question2{
  width:55%;
}
.answer2, .blank2{
  width:45%;
}
.blank2{
  min-height:20px;
}

/* 접어서 보기: 측정용 원본 표는 항목 하나가 최종 표의 (영어 1/4 + 뜻 1/4)와 같은 폭이
   되도록 영어/뜻을 50:50으로, 열 사이 간격 없이 둔다. 최종 표는 4칸이 25%씩이고
   세 번째 칸(뜻 시작)에 접는 선(점선)을 긋는다. */
.foldsrc{ gap:0 }
.foldsrc td{ width:50% }
table.fold{ table-layout:fixed }
table.fold td{ width:25% }
table.fold td.cut{ border-left:2px dashed #333 }

/* 공통 테이블 스타일 */
table{
  width:100%;
  border-collapse:collapse;
  border:1px solid #333;
}
td{
  border:1px solid #333;
  padding:2px 4px;
  font-size:${size.td};
  vertical-align:middle;
  line-height:1.3;
}

@media print{
  body{padding:${_printPadMm(margin)}mm}
}
`;
  }

  // 문제지/정답지 맨 위 제목 + Name/Date 칸.
  function _printHeaderHtml(title, esc){
    return `<div class="header">
  <h2>${esc(title)}</h2>
  <div class="info-fields">
    <div class="info-field">
      <label>Name:</label>
      <div class="input-line"></div>
    </div>
    <div class="info-field">
      <label>Date:</label>
      <div class="input-line"></div>
    </div>
  </div>
</div>`;
  }

  // 표 형식 인쇄(문제지/정답지). 줄 수·옵션에 따라 1단 / 2단 / 접어서 보기 중 하나로 그린다.
  function _openPrint(title, rows, isAnswer, fontSize, margin, layoutOpts){
    layoutOpts = layoutOpts || {};
    const w = window.open('', '_blank');
    if(!w){ App.UI.notify(App.I18N.t('popupBlocked', '팝업 차단 해제 후 다시 시도')); return; }

    const size = _resolveSize(fontSize, TABLE_SIZE_PRESET, 'body');
    const esc = App.Text.escapeHtml;
    const isFold = !!layoutOpts.fold;
    const is2Column = _isTwoColumnTable(rows, margin, layoutOpts);
    const pageMm = _pageMm(margin, 10), padMm = _printPadMm(margin);
    const contentHtml = is2Column
      ? _twoColTableHtml(rows, isAnswer, isFold, pageMm, padMm, esc)
      : _oneColTableHtml(rows, isAnswer, esc);

    const html=`
<!doctype html><html><head><meta charset="utf-8"/>
<style>${_tableCss(size, margin)}</style></head><body>

${_printHeaderHtml(title, esc)}

${contentHtml}

${_tableLayoutScript(is2Column, isFold, pageMm, padMm, layoutOpts)}
</body></html>`;

    w.document.open(); w.document.write(html); w.document.close();
  }

  // 세로형 레이아웃: 문장처럼 긴 항목용. 쪽 나누기를 새 창 폭이 아니라 인쇄 본문 폭(mm)에서
  // 재도록 항목을 고정 폭 상자에 담는다(2단 표와 같은 이유). 문제지는 원문 다음 줄에 밑줄 친
  // 빈 칸(손글씨용), 정답지는 원문 다음 줄에 정답이 바로 나오는 2줄 구조.
  function _openPrintStacked(title, rows, isAnswer, fontSize, margin){
    const w = window.open('', '_blank');
    if(!w){ App.UI.notify(App.I18N.t('popupBlocked', '팝업 차단 해제 후 다시 시도')); return; }

    const size = _resolveSize(fontSize, STACKED_SIZE_PRESET, 'q');
    const esc = App.Text.escapeHtml;

    const itemsHtml = rows.map(r => `
      <div class="stk-item">
        <div class="stk-q"><span class="stk-num">${r.i}.</span>${esc(r.p)}</div>
        ${isAnswer
          ? `<div class="stk-ans">${esc(r.a)}</div>`
          : `<div class="stk-blank"></div>`}
      </div>`).join('');

    const html=`
<!doctype html><html><head><meta charset="utf-8"/>
<style>
@page{margin:${_pageMm(margin, 12)}mm; size: A4}
*{margin:0; padding:0; box-sizing:border-box}
body{font-family:Arial, sans-serif; padding:10px}

.header{
  text-align:center;
  margin-bottom:15px;
  padding-bottom:10px;
  border-bottom:2px solid #333;
}
.header h2{
  font-size:16pt;
  margin-bottom:8px;
}
.info-fields{
  display:flex;
  justify-content:center;
  gap:40px;
  margin-top:8px;
}
.info-field{
  display:flex;
  align-items:center;
  gap:8px;
}
.info-field label{
  font-weight:bold;
  font-size:10pt;
}
.info-field .input-line{
  border-bottom:1px solid #000;
  min-width:150px;
  height:20px;
}

.stk-item{
  margin-bottom:${size.gap};
  page-break-inside: avoid;
}
.stk-num{
  font-weight:bold;
  margin-right:6px;
}
.stk-q{
  font-size:${size.q};
  line-height:1.4;
}
.stk-blank{
  margin-top:5px;
  min-height:${size.blank};
  border-bottom:1px solid #333;
}
.stk-ans{
  margin-top:4px;
  padding:3px 6px;
  font-size:${size.ans};
  line-height:1.4;
  border-bottom:1px solid #999;
  color:#1a6b3c;
}

@media print{
  body{padding:${_printPadMm(margin)}mm}
}
</style></head><body>

<div class="header">
  <h2>${esc(title)}</h2>
  <div class="info-fields">
    <div class="info-field">
      <label>Name:</label>
      <div class="input-line"></div>
    </div>
    <div class="info-field">
      <label>Date:</label>
      <div class="input-line"></div>
    </div>
  </div>
</div>

<div style="width:${210 - 2 * _pageMm(margin, 12) - 2 * _printPadMm(margin)}mm">${itemsHtml}</div>

<script>${_PAGINATION_SCRIPT('.stk-item', _pageMm(margin, 12))}</script>
</body></html>`;

    w.document.open(); w.document.write(html); w.document.close();
  }

  window.App.UI.generateTestPDF=async function(mode){
    const pool=_pickPool();
    if(!pool.length){App.UI.notify(App.I18N.t('loadWordsFirst', '단어 로드 필요'));return;}

    const isAnswer = mode === 'answer';
    let opts = {layout:'table', fontSize:'medium'};
    if(typeof App.UI.PrintOptions !== 'undefined' && typeof App.UI.PrintOptions.choose === 'function'){
      const picked = await App.UI.PrintOptions.choose({
        title: isAnswer ? App.I18N.t('printAnswerSheetTitle', '정답지 출력 옵션') : App.I18N.t('printQuestionSheetTitle', '문제지 출력 옵션'),
        showLayout: true,
        showPerPage: true,
        defaultLayout: 'table',
        defaultSize: 'medium'
      });
      if(!picked) return; // 취소
      opts = picked;
    }

    // 퀴즈 설정의 문제 수(quizCount) (최대 200개 — 2단 표는 앞면 100 + 뒷면 100 정도까지 쪽 나눔)
    const count = Math.min((window.App?.State?.getSetting?.('quizCount') ?? 50), 200);
    // 퀴즈 설정 팝업의 "섞기" 체크박스(quizShuffle, 기본 true)를 그대로 따른다 —
    // 시험지 용도로 쓸 땐 순서를 고정하고 싶을 수 있어서다.
    const State = window.App?.State;
    const shuffle = !!(State && typeof State.getSetting === 'function' ? State.getSetting('quizShuffle', true) : true);
    const dir=_getDirection();

    const sheet=_getSheet(isAnswer,pool,count,dir,shuffle);
    if(!sheet){App.UI.notify(App.I18N.t('noQuestions', '문항 없음'));return;}

    const title = (isAnswer ? 'Answer Sheet' : 'Word Test') + ' #' + sheet.id;
    const rows = isAnswer ? sheet.a : sheet.q;

    if(opts.layout === 'stacked') _openPrintStacked(title, rows, isAnswer, opts.fontSize, opts.margin);
    else _openPrint(title, rows, isAnswer, opts.fontSize, opts.margin, opts);
  };
})();
