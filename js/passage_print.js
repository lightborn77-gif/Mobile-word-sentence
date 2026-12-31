/* =========================================================
 * 장문독해 지문 종이 출력 (여러 문장을 이어붙인 하나의 단락)
 * - App.UI.generatePassagePDF(mode)만 노출('test' | 'answer')
 * - js/test_print.js(문장별 세로형)와 달리, 번호 범위의 문장을 번호 없이 하나의 지문으로 이어붙인다. 지문은
 *   한 단락이라 섞거나 번호를 매기는 게 의미 없어서, 셔플 옵션 없이 항상 num 오름차순이다.
 * - 문제지는 지문 아래 여백을 해석 쓰는 빈 칸으로, 정답지는 같은 자리에 해석 전문을 넣는다.
 * - ⚠️ 데이터는 getFiltered()가 아니라 App.State.getVocabulary() 원본 전체를 쓴다. 별표/오답/버벅임 필터로
 *   중간 문장이 빠지면 지문이 깨진다.
 * ========================================================= */

(function () {
  'use strict';

  
  const esc = (s) => App.Text.escapeHtml(s);

  function _getVocabulary() {
    try {
      const State = window.App && window.App.State;
      if (State && typeof State.getVocabulary === 'function') return State.getVocabulary() || [];
    } catch (e) { console.warn('[passage_print.js]', e); }
    return [];
  }

  function _normalizeItem(it) {
    const word = it.word || it.eng || it.en || it.front || it[0] || '';
    const mean = App.Text.stripPosStamp(it.meaning) || it.kor || it.mean || it.ko || it.back || it[1] || '';
    const num = it.num || it.n || it.id || '';
    return { num, word, mean };
  }

  function _pickRange(vocabulary, start, end) {
    const items = vocabulary.map(_normalizeItem).filter(x => x.word);   // 뜻이 없는 문장도 넣어야 지문이 이어진다
    const inRange = items.filter(it => {
      const n = parseInt(it.num, 10);
      return Number.isFinite(n) && n >= start && n <= end;
    });
    inRange.sort((a, b) => parseInt(a.num, 10) - parseInt(b.num, 10));
    return inRange;
  }

  function _getDefaultRange() {
    const State = window.App && window.App.State;
    let start = 1, end = 20;
    if (State && typeof State.getSetting === 'function') {
      start = State.getSetting('startIdx', 1);
      end = State.getSetting('endIdx', 20);
    }
    return { start, end };
  }

  // print_options.js의 PrintOptions.choose()와 별개인 이유: 이 모드는 레이아웃
  // 선택이 없는 대신 번호 범위(시작~끝) 입력이 필요해서 전용 오버레이를 둔다.
  // 마크업/클래스는 기존 팝업들과 동일한 .popup-overlay/.popup/.range-input/
  // .option-btn을 재사용(새 CSS 없음).
  function _askPassageOptions() {
    const { start: defStart, end: defEnd } = _getDefaultRange();
    const CUSTOM_MIN = 6, CUSTOM_MAX = 24, CUSTOM_DEFAULT = 13;
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'popup-overlay show';
      overlay.innerHTML = `
        <div class="popup" role="dialog" aria-modal="true" tabindex="-1">
          <div class="popup-header">
            <div class="popup-title">${App.I18N.t('passageRangeTitle', '📖 장문 지문 범위')}</div>
            <button type="button" class="popup-close" data-role="close" aria-label="${esc(App.I18N.t('close', '닫기'))}">×</button>
          </div>
          <div class="setting-group">
            <label class="setting-label">${App.I18N.t('passageRangeLabel', '문장 번호 범위')}</label>
            <div class="range-input">
              <input type="number" data-role="start" value="${esc(defStart)}" placeholder="${esc(App.I18N.t('phStart', '시작'))}">
              <span>~</span>
              <input type="number" data-role="end" value="${esc(defEnd)}" placeholder="${esc(App.I18N.t('phEnd', '끝'))}">
            </div>
          </div>
          <div class="setting-group">
            <label class="setting-label">${App.I18N.t('printFontSizeLabel', '글씨 크기')}</label>
            <div class="btn-grid" data-role="size-group" style="grid-template-columns: repeat(4, 1fr);">
              <button type="button" class="option-btn" data-value="small">${App.I18N.t('printSizeSmall', '작게')}</button>
              <button type="button" class="option-btn active" data-value="medium">${App.I18N.t('printSizeMedium', '보통')}</button>
              <button type="button" class="option-btn" data-value="large">${App.I18N.t('printSizeLarge', '크게')}</button>
              <button type="button" class="option-btn" data-value="custom">${App.I18N.t('printSizeCustom', '직접입력')}</button>
            </div>
            <div class="range-input" data-role="custom-pt-wrap" style="margin-top:8px; display:none;">
              <input type="number" data-role="custom-pt" value="${CUSTOM_DEFAULT}" min="${CUSTOM_MIN}" max="${CUSTOM_MAX}" step="0.5">
              <span>pt (${CUSTOM_MIN}~${CUSTOM_MAX})</span>
            </div>
          </div>
          <div style="font-size:12px; opacity:.7; margin:4px 0 8px;">${App.I18N.t('printDuplexHint', '💡 양면 인쇄는 출력 후 나오는 인쇄창에서 "양면"을 선택하세요.')}</div>
          <div class="btn-grid" style="grid-template-columns: repeat(2, 1fr); margin-top: 4px;">
            <button type="button" class="option-btn" data-role="cancel">${App.I18N.t('cancel', '취소')}</button>
            <button type="button" class="option-btn active print-confirm-btn" data-role="confirm">${App.I18N.t('printConfirm', '🖨️ 출력')}</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);

      let sizeChoice = 'medium';
      const customWrap = overlay.querySelector('[data-role="custom-pt-wrap"]');
      overlay.querySelectorAll('[data-role="size-group"] .option-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          overlay.querySelectorAll('[data-role="size-group"] .option-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          sizeChoice = btn.dataset.value;
          customWrap.style.display = (sizeChoice === 'custom') ? '' : 'none';
        });
      });

      function finish(result) { overlay.remove(); resolve(result); }
      overlay.querySelector('[data-role="close"]').addEventListener('click', () => finish(null));
      overlay.querySelector('[data-role="cancel"]').addEventListener('click', () => finish(null));
      overlay.querySelector('[data-role="confirm"]').addEventListener('click', () => {
        const start = parseInt(overlay.querySelector('[data-role="start"]').value, 10);
        const end = parseInt(overlay.querySelector('[data-role="end"]').value, 10);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) {
          App.UI.notify(App.I18N.t('passageRangeInvalid', '시작~끝 번호를 올바르게 입력해주세요'));
          return;
        }
        let fontSize = sizeChoice;
        if (sizeChoice === 'custom') {
          let pt = parseFloat(overlay.querySelector('[data-role="custom-pt"]').value);
          if (!Number.isFinite(pt)) pt = CUSTOM_DEFAULT;
          fontSize = Math.min(CUSTOM_MAX, Math.max(CUSTOM_MIN, pt));
        }
        finish({ start, end, fontSize });
      });
      overlay.addEventListener('click', (e) => { if (e.target === overlay) finish(null); });
    });
  }

  const SIZE_PRESET = {
    small:  { text: '11pt', trans: '11pt' },
    medium: { text: '13pt', trans: '12pt' },
    large:  { text: '15pt', trans: '14pt' }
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

  // html,body{height:100%} + flex column은 크로미움 인쇄 렌더링에서 "한 페이지
  // 높이"를 기준으로 퍼센트가 풀리는 걸 이용한 트릭이다 — 지문이 한 페이지 안에
  // 들어가는 일반적인 장문 분량이면 해석란(.psg-blank/.psg-trans)이 flex:1로
  // 남는 여백을 정확히 채운다. 지문이 유난히 길어 한 페이지를 넘기면 flex 박스가
  // 자연스럽게 다음 페이지로 넘어갈 뿐이라 크게 어긋나진 않는다.
  function _openPassagePrint(title, passageText, translationText, isAnswer, fontSize) {
    const w = window.open('', '_blank');
    if (!w) { App.UI.notify(App.I18N.t('popupBlocked', '팝업 차단 해제 후 다시 시도')); return; }

    const size = _resolveSize(fontSize, SIZE_PRESET, 'text');

    const html = `
<!doctype html><html><head><meta charset="utf-8"/>
<style>
@page{margin:15mm; size: A4}
*{margin:0; padding:0; box-sizing:border-box}
html, body{height:100%}
body{font-family:Arial, sans-serif; padding:10px; display:flex; flex-direction:column;}

.header{
  flex:0 0 auto;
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

.psg-page{
  flex:1 1 auto;
  display:flex;
  flex-direction:column;
  min-height:0;
}
.psg-text{
  flex:0 0 auto;
  font-size:${size.text};
  line-height:1.8;
  text-align:justify;
}
.psg-answer-label{
  flex:0 0 auto;
  margin-top:14px;
  padding-top:10px;
  border-top:1px dashed #999;
  font-weight:bold;
  font-size:10pt;
  color:#555;
}
.psg-blank{
  flex:1 1 auto;
  margin-top:8px;
  min-height:40mm;
  border:1px solid #333;
  border-radius:4px;
}
.psg-trans{
  flex:1 1 auto;
  margin-top:8px;
  font-size:${size.trans};
  line-height:1.8;
  color:#1a6b3c;
}

@media print{
  body{padding:5mm}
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

<div class="psg-page">
  <div class="psg-text">${esc(passageText)}</div>
  <div class="psg-answer-label">${isAnswer ? esc(App.I18N.t('passageAnswerLabel', '해석')) : esc(App.I18N.t('passageBlankLabel', '해석을 써 보세요'))}</div>
  ${isAnswer
    ? `<div class="psg-trans">${esc(translationText)}</div>`
    : `<div class="psg-blank"></div>`}
</div>

<script>setTimeout(()=>window.print(),200)</script>
</body></html>`;

    w.document.open(); w.document.write(html); w.document.close();
  }

  window.App.UI.generatePassagePDF = async function (mode) {
    const vocabulary = _getVocabulary();
    if (!vocabulary.length) { App.UI.notify(App.I18N.t('loadWordsFirst', '단어 로드 필요')); return; }

    const opts = await _askPassageOptions();
    if (!opts) return; // 취소

    const items = _pickRange(vocabulary, opts.start, opts.end);
    if (!items.length) { App.UI.notify(App.I18N.t('noQuestions', '해당 범위에 문장이 없어요')); return; }

    const passageText = items.map(it => it.word).join(' ');
    const translationText = items.map(it => it.mean).filter(Boolean).join(' ');
    const isAnswer = mode === 'answer';
    const title = isAnswer ? 'Reading Passage - Answer' : 'Reading Passage';

    _openPassagePrint(title, passageText, translationText, isAnswer, opts.fontSize);
  };
})();
