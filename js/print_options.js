/* =========================================================
 * 인쇄 직전 즉석 옵션 선택 (레이아웃 + 글씨 크기)
 * - App.UI.PrintOptions.choose(opts) 하나만 노출. Promise를 반환하며
 *   사용자가 "출력"을 누르면 {layout, fontSize, margin, perPage, balance, stretch, fold}, 취소/바깥클릭/닫기면 null.
 * - 기존 팝업(index.html의 rangePopup 등)과 동일한 .popup-overlay/.popup/
 *   .option-btn 클래스를 그대로 재사용해 앱 전체 톤을 유지한다. 별도 CSS
 *   파일을 추가하지 않고 css/ 폴더에 이미 정의된 클래스에 얹혀간다.
 * - test_print.js(단어/문장 테스트지)와 dialog_print.js(회화 대본)가
 *   공통으로 사용한다.
 * ========================================================= */

(function () {
  'use strict';

  
  window.App = window.App || {};
  window.App.UI = window.App.UI || {};
  window.App.UI.PrintOptions = {
    /**
     * @param {Object} opts
     * @param {string} [opts.title]
     * @param {boolean} [opts.showLayout=true] - 레이아웃(표/세로형) 선택 노출 여부
     * @param {'table'|'stacked'} [opts.defaultLayout='table']
     * @param {'small'|'medium'|'large'} [opts.defaultSize='medium']
     * @returns {Promise<{layout:string, fontSize:(string|number), margin:('normal'|'narrow'), perPage:number, balance:boolean, stretch:boolean, fold:(false|'once'|'twice')}|null>} fold는 뜻을 가리며 볼 수 있는 접기용 배치:
     *   'once'=영어|영어|뜻|뜻(반으로 한 번 접기), 'twice'=뜻|영어|영어|뜻(양쪽 바깥 뜻을 뒤로 두 번 접기),
     *   false=기본(접기 없음). balance는 쪽마다 개수를 균등하게 나눌지,
     *   stretch는 줄 높이를 늘려 쪽을 채울지(둘 다 표 형식 2단에서만 의미 있음). perPage는 표 형식에서 한 쪽에 담을
     *   최대 개수(0이면 자동으로 쪽을 가득 채움 — opts.showPerPage일 때만 입력칸이 뜬다). margin은
     *   'normal'(기본 여백) 또는 'narrow'(5mm — 한 장에 더 담고 싶을 때). fontSize는
     *   보통 'small'|'medium'|'large'지만, "직접입력"을 고르면 사용자가 입력한
     *   pt 숫자(number)로 온다 — 각 인쇄 파일의 _resolveSize()가 숫자면 medium
     *   프리셋을 그 값 기준으로 비례 스케일해서 쓴다.
     */
    choose(opts) {
      opts = opts || {};
      const showLayout = opts.showLayout !== false;
      let layout = opts.defaultLayout || 'table';
      let sizeChoice = opts.defaultSize || 'medium'; // 'small'|'medium'|'large'|'custom'
      const CUSTOM_MIN = 5, CUSTOM_MAX = 24, CUSTOM_DEFAULT = 12;
      let margin = 'normal';
      const showPerPage = opts.showPerPage === true;
      let balance = false, stretch = false, fold = false; // fold: false|'once'|'twice'

      return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'popup-overlay show';

        const layoutSection = showLayout ? `
          <div class="setting-group">
            <label class="setting-label">${App.I18N.t('printLayoutLabel', '레이아웃')}</label>
            <div class="btn-grid" data-role="layout-group" style="grid-template-columns: repeat(2, 1fr);">
              <button type="button" class="option-btn${layout === 'table' ? ' active' : ''}" data-value="table">${App.I18N.t('printLayoutTable', '표 형식')}</button>
              <button type="button" class="option-btn${layout === 'stacked' ? ' active' : ''}" data-value="stacked">${App.I18N.t('printLayoutStacked', '세로형(빈칸/정답)')}</button>
            </div>
          </div>` : '';

        const perPageSection = showPerPage ? `
          <div class="setting-group">
            <label class="setting-label">${App.I18N.t('printFoldLabel', '뜻 배치')}</label>
            <div class="btn-grid" data-role="fold-group" style="grid-template-columns: repeat(3, 1fr);">
              <button type="button" class="option-btn active" data-value="normal">${App.I18N.t('printFoldNormal', '기본')}</button>
              <button type="button" class="option-btn" data-value="once">${App.I18N.t('printFoldOnce', '한 번 접기')}</button>
              <button type="button" class="option-btn" data-value="twice">${App.I18N.t('printFoldTwice', '두 번 접기')}</button>
            </div>
          </div>
          <div class="setting-group">
            <label class="setting-label">${App.I18N.t('printBalanceLabel', '쪽 나누기')}</label>
            <div class="btn-grid" data-role="balance-group" style="grid-template-columns: repeat(2, 1fr);">
              <button type="button" class="option-btn active" data-value="fill">${App.I18N.t('printBalanceFill', '앞면부터 가득')}</button>
              <button type="button" class="option-btn" data-value="even">${App.I18N.t('printBalanceEven', '쪽마다 균등하게')}</button>
            </div>
          </div>
          <div class="setting-group">
            <label class="setting-label">${App.I18N.t('printStretchLabel', '줄 높이')}</label>
            <div class="btn-grid" data-role="stretch-group" style="grid-template-columns: repeat(2, 1fr);">
              <button type="button" class="option-btn active" data-value="normal">${App.I18N.t('printStretchNormal', '기본')}</button>
              <button type="button" class="option-btn" data-value="fill">${App.I18N.t('printStretchFill', '늘려서 쪽 채우기')}</button>
            </div>
          </div>
          <div class="setting-group">
            <label class="setting-label">${App.I18N.t('printPerPageLabel', '한 쪽에 담을 개수')}</label>
            <div class="range-input">
              <input type="number" data-role="per-page" min="10" max="200" step="1" placeholder="${App.Text.escapeHtml(App.I18N.t('printPerPageAuto', '자동(가득 채움)'))}">
              <span>${App.I18N.t('printPerPageUnit', '개 (표 형식, 비우면 자동) — 예: 150개를 75+75로')}</span>
            </div>
          </div>` : '';

        overlay.innerHTML = `
          <div class="popup" role="dialog" aria-modal="true" tabindex="-1">
            <div class="popup-header">
              <div class="popup-title">${opts.title || App.I18N.t('printOptionsTitle', '인쇄 옵션')}</div>
              <button type="button" class="popup-close" data-role="close" aria-label="${App.Text.escapeHtml(App.I18N.t('close', '닫기'))}">×</button>
            </div>
            ${layoutSection}
            <div class="setting-group">
              <label class="setting-label">${App.I18N.t('printFontSizeLabel', '글씨 크기')}</label>
              <div class="btn-grid" data-role="size-group" style="grid-template-columns: repeat(4, 1fr);">
                <button type="button" class="option-btn${sizeChoice === 'small' ? ' active' : ''}" data-value="small">${App.I18N.t('printSizeSmall', '작게')}</button>
                <button type="button" class="option-btn${sizeChoice === 'medium' ? ' active' : ''}" data-value="medium">${App.I18N.t('printSizeMedium', '보통')}</button>
                <button type="button" class="option-btn${sizeChoice === 'large' ? ' active' : ''}" data-value="large">${App.I18N.t('printSizeLarge', '크게')}</button>
                <button type="button" class="option-btn${sizeChoice === 'custom' ? ' active' : ''}" data-value="custom">${App.I18N.t('printSizeCustom', '직접입력')}</button>
              </div>
              <div class="range-input" data-role="custom-pt-wrap" style="margin-top:8px; ${sizeChoice === 'custom' ? '' : 'display:none;'}">
                <input type="number" data-role="custom-pt" value="${CUSTOM_DEFAULT}" min="${CUSTOM_MIN}" max="${CUSTOM_MAX}" step="0.5">
                <span>pt (${CUSTOM_MIN}~${CUSTOM_MAX})</span>
              </div>
            </div>
            <div class="setting-group">
              <label class="setting-label">${App.I18N.t('printMarginLabel', '여백')}</label>
              <div class="btn-grid" data-role="margin-group" style="grid-template-columns: repeat(2, 1fr);">
                <button type="button" class="option-btn active" data-value="normal">${App.I18N.t('printMarginNormal', '보통')}</button>
                <button type="button" class="option-btn" data-value="narrow">${App.I18N.t('printMarginNarrow', '좁게(한 장에 더 많이)')}</button>
              </div>
            </div>
            ${perPageSection}
            <div style="font-size:12px; opacity:.7; margin:4px 0 8px;">${App.I18N.t('printDuplexHint', '💡 양면 인쇄는 출력 후 나오는 인쇄창에서 "양면"을 선택하세요.')}</div>
            <div class="btn-grid" style="grid-template-columns: repeat(2, 1fr); margin-top: 4px;">
              <button type="button" class="option-btn" data-role="cancel">${App.I18N.t('cancel', '취소')}</button>
              <button type="button" class="option-btn active print-confirm-btn" data-role="confirm">${App.I18N.t('printConfirm', '🖨️ 출력')}</button>
            </div>
          </div>`;

        document.body.appendChild(overlay);

        function selectIn(groupSelector, onPick) {
          const group = overlay.querySelector(groupSelector);
          if (!group) return;
          group.querySelectorAll('.option-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
              group.querySelectorAll('.option-btn').forEach((b) => b.classList.remove('active'));
              btn.classList.add('active');
              onPick(btn.dataset.value);
            });
          });
        }
        if (showLayout) selectIn('[data-role="layout-group"]', (v) => { layout = v; });
        selectIn('[data-role="margin-group"]', (v) => { margin = v; });
        selectIn('[data-role="fold-group"]', (v) => { fold = (v === 'normal') ? false : v; });
        selectIn('[data-role="balance-group"]', (v) => { balance = (v === 'even'); });
        selectIn('[data-role="stretch-group"]', (v) => { stretch = (v === 'fill'); });
        const customWrap = overlay.querySelector('[data-role="custom-pt-wrap"]');
        selectIn('[data-role="size-group"]', (v) => {
          sizeChoice = v;
          customWrap.style.display = (v === 'custom') ? '' : 'none';
        });

        function finish(result) {
          overlay.remove();
          resolve(result);
        }
        overlay.querySelector('[data-role="close"]').addEventListener('click', () => finish(null));
        overlay.querySelector('[data-role="cancel"]').addEventListener('click', () => finish(null));
        overlay.querySelector('[data-role="confirm"]').addEventListener('click', () => {
          let fontSize = sizeChoice;
          if (sizeChoice === 'custom') {
            let pt = parseFloat(overlay.querySelector('[data-role="custom-pt"]').value);
            if (!Number.isFinite(pt)) pt = CUSTOM_DEFAULT;
            fontSize = Math.min(CUSTOM_MAX, Math.max(CUSTOM_MIN, pt));
          }
          let perPage = 0;
          if (showPerPage) {
            const v = parseInt(overlay.querySelector('[data-role="per-page"]').value, 10);
            if (Number.isFinite(v) && v > 0) perPage = Math.min(200, Math.max(10, v));
          }
          finish({ layout, fontSize, margin, perPage, balance, stretch, fold });
        });
        overlay.addEventListener('click', (e) => { if (e.target === overlay) finish(null); });
      });
    }
  };
})();
