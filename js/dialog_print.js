/* =========================================================
 * 회화(dialog) 대본 종이 출력
 * - App.UI.generateDialogScript() 하나만 외부에 노출.
 * - js/test_print.js와 동일하게 Print-to-PDF 방식(새 창 + window.print())을
 *   그대로 재사용한다. 문제/정답 구분이 필요 없다는 요청이라 문항당
 *   [원문 줄 → 해석 줄]만 순서대로 쭉 나열한다(화자가 A/B로 자연히 번갈아
 *   등장하므로 결과적으로 A원문/A해석/B원문/B해석이 이어지는 모양이 됨).
 * - 데이터 소스: App.State.getDialogScript() (js/app_state.js). 현재 로드된
 *   회화 스크립트 전체를 그대로 출력하며, 단어 테스트지처럼 범위/개수 제한을
 *   두지 않는다(회화 파일 자체가 보통 한 세트 분량이라 자를 이유가 없음).
 * ========================================================= */

(function () {
  'use strict';

  
  const esc = (s) => App.Text.escapeHtml(s);

  const SIZE_PRESET = {
    small:  { orig: '11pt', trans: '10pt', gap: '9mm' },
    medium: { orig: '13pt', trans: '11pt', gap: '11mm' },
    large:  { orig: '15pt', trans: '13pt', gap: '14mm' }
  };

  // js/test_print.js의 _resolveSize와 동일한 방식(그대로 복붙) — fontSize가
  // 숫자(직접입력 pt)면 medium을 그 pt 기준으로 비례 스케일한다.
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

  function _getDialogScript() {
    try {
      const State = window.App && window.App.State;
      if (State && typeof State.getDialogScript === 'function') return State.getDialogScript() || [];
    } catch (e) { console.warn('[dialog_print.js]', e); }
    return [];
  }

  // js/test_print.js의 _PAGINATION_SCRIPT와 동일한 방식(그대로 복붙) — 항목을
  // 쌓다가 페이지 남은 공간을 넘기면 그 항목부터 다음 페이지로 넘겨서, 브라우저
  // 기본 흐름이 페이지 아래쪽을 빈 채로 남기는 것을 막는다. @page 크기/여백은
  // 아래 <style>의 @page 규칙(A4, pageMm)과 반드시 같아야 계산이 맞는다.
  // 여백 옵션('normal'|'narrow') → mm. js/test_print.js의 _pageMm/_printPadMm과 같은 규칙.
  function _pageMm(margin){ return margin === 'narrow' ? 5 : 12; }
  function _printPadMm(margin){ return margin === 'narrow' ? 0 : 5; }

  function _paginationScript(itemSelector, pageMm){
    return `(function(){
      var SAFETY_MM = 4;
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

  function _openDialogPrint(script, fontSize, margin) {
    const w = window.open('', '_blank');
    if (!w) { App.UI.notify(App.I18N.t('popupBlocked', '팝업 차단 해제 후 다시 시도')); return; }

    const size = _resolveSize(fontSize, SIZE_PRESET, 'orig');

    const itemsHtml = script.map(d => `
      <div class="dlg-item">
        <div class="dlg-orig"><span class="dlg-role">${esc(d.role || '')}</span>${esc(d.text || '')}</div>
        <div class="dlg-trans">${esc(d.translation || '')}</div>
      </div>`).join('');

    const html = `
<!doctype html><html><head><meta charset="utf-8"/>
<style>
@page{margin:${_pageMm(margin)}mm; size: A4}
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

.dlg-item{
  margin-bottom:${size.gap};
  page-break-inside: avoid;
}
.dlg-role{
  font-weight:bold;
  margin-right:8px;
  color:#2563eb;
}
.dlg-orig{
  font-size:${size.orig};
  line-height:1.4;
}
.dlg-trans{
  margin-top:3px;
  padding-left:2px;
  font-size:${size.trans};
  line-height:1.4;
  color:#555;
}

@media print{
  body{padding:${_printPadMm(margin)}mm}
}
</style></head><body>

<div class="header">
  <h2>${esc(App.I18N.t('dialogPrintTitle', 'Conversation Script'))}</h2>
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

<div style="width:${210 - 2 * _pageMm(margin) - 2 * _printPadMm(margin)}mm">${itemsHtml}</div>

<script>${_paginationScript('.dlg-item', _pageMm(margin))}</script>
</body></html>`;

    w.document.open(); w.document.write(html); w.document.close();
  }

  window.App.UI.generateDialogScript = async function () {
    const script = _getDialogScript();
    if (!script.length) { App.UI.notify(App.I18N.t('loadDialogFirst', '회화 파일을 먼저 불러주세요')); return; }

    let fontSize = 'medium';
    let margin = 'normal';
    if (typeof App.UI.PrintOptions !== 'undefined' && typeof App.UI.PrintOptions.choose === 'function') {
      const picked = await App.UI.PrintOptions.choose({
        title: App.I18N.t('printDialogOptionsTitle', '대본 출력 옵션'),
        showLayout: false,
        defaultSize: 'medium'
      });
      if (!picked) return; // 취소
      fontSize = picked.fontSize;
      margin = picked.margin;
    }

    _openDialogPrint(script, fontSize, margin);
  };
})();
