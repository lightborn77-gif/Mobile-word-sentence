/* =========================================================
 * PDF 불러오기 (미리보기 팝업 + 앱 반영)
 * - App.PDF.Import.open(file)과 openFromPages(file, pages)만 노출한다. open은 "파일 불러오기"(.txt/.pdf)와
 *   "PDF 로드" 버튼이 공통으로 쓰고, openFromPages는 js/pdf_box_select.js가 박스로 고른 결과를 넘길 때 쓴다.
 * - 흐름: PDF.js로 텍스트 읽기(core/js/pdf_text_reader.js) → 자동 판별 + 추출(core/js/pdf_table_extract.js)
 *   → 미리보기 팝업에서 읽기 모드/해석 방식/열 역할/유의어 처리를 고치며 확인 → "불러오기"는 뽑은 항목을 txt와
 *   같은 문자열로 바꿔 App.Data.loadVocabulary()에 넘긴다(txt 로드와 같은 경로라 검색/파생어/진행 기록 저장이
 *   그대로 동작). "txt로 저장"은 같은 문자열을 내려받는다.
 * - 표준 시나리오 서식(core/js/pdf_script_extract.js가 isScript로 판정)이면 _showScriptPreview로 보낸다. 회화 모드가 A/B 2인
 *   구조라 기본은 등장인물 중 2명을 골라 App.Data.loadDialog()로 넘기고, 인물 전원을 A/B 번갈아 불러오거나(loadFull)
 *   원문 순서 그대로 저장(saveFull)하는 지름길도 둔다.
 * - 팝업은 print_options.js처럼 기존 .popup-overlay/.popup/.option-btn 클래스를 재사용한다.
 * ========================================================= */

(function () {
  'use strict';

  
  const MODES = [['rows', 'pdfModeRows', '표 (줄 그대로)'], ['columns', 'pdfModeColumns', '2단 조판 (왼쪽 단 → 오른쪽 단)']];
  const METHODS = [['table', 'pdfMethodTable', '표 (칸 = 열)'], ['alternate', 'pdfMethodAlternate', '영어 줄 다음 한글 줄'], ['single', 'pdfMethodSingle', '한 줄 (단어 뜻)'], ['plain', 'pdfMethodPlain', '원문만 (번역 무시, 해석 없음으로 통일)']];
  const SYNS = [['derivative', 'pdfSynDerivative', '파생어 줄로 저장'], ['word', 'pdfSynWord', '단어 뒤 괄호'], ['meaning', 'pdfSynMeaning', '뜻 뒤 괄호'], ['drop', 'pdfSynDrop', '버리기']];
  const ROLES = [['word', 'pdfRoleWord', '단어'], ['meaning', 'pdfRoleMeaning', '뜻'], ['syn', 'pdfRoleSyn', '유의어'], ['num', 'pdfRoleNum', '번호'], ['skip', 'pdfRoleSkip', '무시']];

  const esc = (s) => App.Text.escapeHtml(s);
  const h = App.DOM.h;
  const label = (opts, value) => { const o = opts.find(x => x[0] === value); return o ? App.I18N.t(o[1], o[2]) : value; };

  function _readFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('read failed'));
      reader.readAsArrayBuffer(file);
    });
  }

  // 읽는 동안 보여줄 작은 안내 팝업
  function _showBusy() {
    const overlay = document.createElement('div');
    overlay.className = 'popup-overlay show';
    overlay.innerHTML = `<div class="popup" role="dialog" aria-modal="true" aria-live="polite" tabindex="-1">
      <div class="popup-title">${esc(App.I18N.t('pdfImportReading', 'PDF 읽는 중…'))}</div>
      <div data-role="progress" class="pdf-progress"></div>
    </div>`;
    document.body.appendChild(overlay);
    const prog = overlay.querySelector('[data-role="progress"]');
    return {
      progress: (p, n) => { prog.textContent = p + ' / ' + n; },
      close: () => overlay.remove()
    };
  }

  async function open(file) {
    if (!file) return;
    const busy = _showBusy();
    let doc, pdf;
    try {
      const [buf] = await Promise.all([_readFile(file), window.App.PDF.Loader.ensurePdfJs()]);
      pdf = await window.pdfjsLib.getDocument(window.App.PDF.TextReader.docOptions(buf)).promise;
      doc = await window.App.PDF.TextReader.readDocument(pdf, { onProgress: busy.progress });
    } catch (err) {
      busy.close();
      console.error('PDF 읽기 오류:', err);
      if (!(err && err.message === 'pdfjs load failed')) App.UI.notify(App.I18N.t('pdfParseError', 'PDF 파싱 오류') + ': ' + (err && err.message));
      return;
    } finally {
      // doc은 추출된 글자만 담으므로 읽기가 끝나면(실패해도) 문서를 바로 해제한다.
      if (pdf) pdf.destroy();
    }
    busy.close();
    // 표준 시나리오 서식(지문/대사/인물명 들여쓰기)으로 보이면 대본 전용 팝업으로 보낸다.
    const script = (window.App.PDF.ScriptExtract && window.App.PDF.ScriptExtract.extract(doc.pages)) || { isScript: false };
    if (script.isScript) _showScriptPreview(file, doc, script);
    else _showPreview(file, doc);
  }

  // js/pdf_box_select.js가 박스로 골라낸 가상의 쪽들(core/js/pdf_box_select_common.js의
  // buildVirtualPages 결과)을 이 파일의 일반 미리보기 팝업(_showPreview)에 그대로 태운다 —
  // "쪽 전체"가 아니라 "사람이 고른 영역들"이 쪽처럼 들어올 뿐, 그 안의 표/교대형/한줄형
  // 자동판별은 완전히 똑같이 동작한다. 대본 서식 감지(_showScriptPreview 분기)는 박스로
  // 손수 고른 내용에는 의미가 없어 여기서는 하지 않는다.
  function openFromPages(file, pages) {
    if (!file || !pages) return;
    // fromBoxSelect: _showPreview가 이 표시를 보고 "박스로 다시 고르기" 버튼을 숨긴다 —
    // 이미 박스로 골라낸 결과라 그 안에서 또 박스를 고르는 건 의미가 없다(가상의 쪽
    // 번호가 실제 PDF 쪽 번호와 안 맞아 뷰어가 엉뚱한 쪽을 보여주게 된다).
    _showPreview(file, { numPages: pages.length, pages, fromBoxSelect: true });
  }

  // 일반 미리보기 팝업의 뼈대 HTML. 선택지·미리보기 줄·칸 표시 여부는 _showPreview의 render()가 채운다.
  function _previewHtml(file, doc) {
    return `
      <div class="popup" role="dialog" aria-modal="true" aria-labelledby="pdfImpTitle" tabindex="-1">
        <div class="popup-header">
          <div class="popup-title" id="pdfImpTitle">${esc(App.I18N.t('pdfImportTitle', '📄 PDF 불러오기'))}</div>
          <button type="button" class="popup-close" data-role="close" aria-label="${esc(App.I18N.t('close', '닫기'))}">×</button>
        </div>
        <div class="pdf-file-row">
          <div class="pdf-file-name">${esc(file.name)}</div>
          <div class="pdf-file-btns">
            <button type="button" class="option-btn pdf-small-btn" data-role="view-original">🔍 ${esc(App.I18N.t('pdfViewOriginal', '원본 보기'))}</button>
            <button type="button" class="option-btn pdf-small-btn" data-role="box-select" title="${esc(App.I18N.t('pdfBoxSelectFromPreviewTitle', '자동 추출이 지저분하면, 페이지를 보면서 원하는 부분만 직접 박스로 골라 다시 뽑을 수 있습니다'))}">✂️ ${esc(App.I18N.t('pdfBoxSelectFromPreview', '박스로 다시 고르기'))}</button>
          </div>
        </div>
        <div data-role="summary" class="pdf-summary"></div>

        <div class="setting-group">
          <label class="setting-label" for="pdfImpFrom">${esc(App.I18N.t('pdfLabelRange', '쪽 범위'))}</label>
          <div class="range-input">
            <input type="number" id="pdfImpFrom" data-role="from" min="1" max="${doc.numPages}" value="1" step="1">
            <span>~</span>
            <input type="number" id="pdfImpTo" data-role="to" min="1" max="${doc.numPages}" value="${doc.numPages}" step="1" aria-label="${esc(App.I18N.t('pdfLabelRange', '쪽 범위'))}">
            <span>/ ${doc.numPages}</span>
          </div>
        </div>
        <div class="setting-group">
          <label class="setting-label" for="pdfImpMode">${esc(App.I18N.t('pdfLabelMode', '읽기 모드'))}</label>
          <select id="pdfImpMode" class="vocab-search-input" data-role="mode"></select>
        </div>
        <div class="setting-group">
          <label class="setting-label" for="pdfImpMethod">${esc(App.I18N.t('pdfLabelMethod', '해석 방식'))}</label>
          <select id="pdfImpMethod" class="vocab-search-input" data-role="method"></select>
        </div>
        <div class="setting-group" data-role="roles-wrap">
          <label class="setting-label">${esc(App.I18N.t('pdfLabelRoles', '열 역할'))}</label>
          <div data-role="roles" class="pdf-roles"></div>
        </div>
        <div class="setting-group">
          <label class="setting-label" for="pdfImpSyn">${esc(App.I18N.t('pdfLabelSyn', '유의어 처리'))}</label>
          <select id="pdfImpSyn" class="vocab-search-input" data-role="syn"></select>
        </div>
        <div class="setting-group pdf-subbox" data-role="cjk-wrap" style="display:none;">
          <label class="pdf-chk-label pdf-mb6">
            <input type="checkbox" data-role="splitPairs" checked class="pdf-chk18">
            <span>${esc(App.I18N.t('pdfSplitPairs', '한 줄에 늘어선 "원문 뜻 원문 뜻"을 쌍마다 나누기'))}</span>
          </label>
          <label class="pdf-chk-label">
            <input type="checkbox" data-role="ignoreSymbols" checked class="pdf-chk18">
            <span>${esc(App.I18N.t('pdfIgnoreSymbols', '줄 앞의 번호·기호(☆ ○ 1. 등) 무시'))}</span>
          </label>
        </div>
        <label data-role="keepnum-wrap" class="pdf-chk-label pdf-mb8" style="display:none;">
          <input type="checkbox" data-role="keepnum" checked class="pdf-chk18">
          <span>${esc(App.I18N.t('pdfKeepNum', 'PDF의 번호를 그대로 사용'))}</span>
        </label>

        <div class="setting-group pdf-subbox" data-role="sentence-wrap" style="display:none;">
          <div class="pdf-note13">${esc(App.I18N.t('pdfSentenceDetected', '📖 문장으로 보입니다 (단어장 대신 독해/영작 모드 추천)'))}</div>
          <select data-role="readingModeSelect" class="vocab-search-input pdf-mb8">
            <option value="eng-kor">${esc(App.I18N.t('pdfReadingModeEngKor', '독해모드 (영어 → 해석)'))}</option>
            <option value="kor-eng">${esc(App.I18N.t('pdfReadingModeKorEng', '영작모드 (해석 → 영어)'))}</option>
            <option value="kor-eng-type">${esc(App.I18N.t('pdfReadingModeTyping', '타이핑 연습'))}</option>
          </select>
          <label class="pdf-chk-label">
            <input type="checkbox" data-role="applyReading" checked class="pdf-chk18">
            <span>${esc(App.I18N.t('pdfApplyReadingMode', '이 모드로 불러오기 설정'))}</span>
          </label>
        </div>

        <div class="setting-group pdf-subbox" data-role="dialogue-wrap" style="display:none;">
          <div class="pdf-note13">${esc(App.I18N.t('pdfDialogueDetected', '🗣️ "A:"/"B:" 형식의 대화로도 보입니다'))}</div>
          <button type="button" class="option-btn pdf-full-btn" data-role="loadAsDialogue">${esc(App.I18N.t('pdfLoadAsDialogue', '🗣️ 회화 모드로 불러오기'))}</button>
        </div>

        <div class="setting-group pdf-subbox" data-role="unmatched-wrap" style="display:none;">
          <div data-role="unmatched-note" class="pdf-note13"></div>
          <label class="pdf-chk-label">
            <input type="checkbox" data-role="includeUnmatched" checked class="pdf-chk18">
            <span>${esc(App.I18N.t('pdfIncludeUnmatched', '텍스트에 포함 ("해석이 없습니다"로 표시)'))}</span>
          </label>
          <div data-role="unmatched-list" class="pdf-unmatched-list"></div>
        </div>

        <div class="setting-group">
          <label class="setting-label">${esc(App.I18N.t('pdfPreviewLabel', '미리보기'))}</label>
          <div data-role="preview" class="pdf-preview-box"></div>
          <div data-role="note" class="pdf-note"></div>
        </div>

        <div class="btn-grid pdf-btn-grid2">
          <button type="button" class="option-btn" data-role="save">${esc(App.I18N.t('pdfSaveTxt', '💾 txt로 저장'))}</button>
          <button type="button" class="option-btn active pdf-blue-btn" data-role="load">${esc(App.I18N.t('pdfLoadEntries', '📥 불러오기'))}</button>
        </div>
      </div>`;
  }

  function _showPreview(file, doc) {
    const X = window.App.PDF.TableExtract;
    // 사용자가 바꾼 값. 'auto'/null이면 자동 판단을 따른다.
    const st = { mode: 'auto', method: 'auto', rolesOverride: null, synTo: 'derivative', keepNum: true, splitPairs: true, ignoreSymbols: true, a: null };
    st.from = 1; st.to = doc.numPages;
    // 머리말/목차가 앞에 붙은 PDF는 열 위치·역할 통계가 흐려지므로 쪽 범위를 좁힐 수 있게 한다.
    const pagesInRange = () => doc.pages.filter(p => p.num >= st.from && p.num <= st.to);
    // 자동 판단 결과(선택지에 "자동 (표)"처럼 보여줄 이름). 쪽 범위가 바뀔 때만 다시 구한다.
    let auto = X.analyze(pagesInRange(), {});

    const overlay = document.createElement('div');
    overlay.className = 'popup-overlay show';
    overlay.innerHTML = _previewHtml(file, doc);
    document.body.appendChild(overlay);
    const $ = (role) => overlay.querySelector('[data-role="' + role + '"]');
    function fillSelect(sel, opts, value, autoName) {
      sel.textContent = '';
      if (autoName !== undefined) {
        const o = document.createElement('option');
        o.value = 'auto';
        o.textContent = App.I18N.t('pdfModeAuto', '자동') + ' (' + autoName + ')';
        sel.appendChild(o);
      }
      for (const [v, key, fb] of opts) {
        const o = document.createElement('option');
        o.value = v; o.textContent = App.I18N.t(key, fb);
        sel.appendChild(o);
      }
      sel.value = value;
    }

    function currentEntries() {
      return st.a.entries;
    }
    function currentText() {
      const um = st.a.unmatched || [];
      return X.toTxt(currentEntries(), {
        synTo: st.synTo,
        keepNum: st.keepNum && $('keepnum-wrap').style.display !== 'none',
        unmatched: um,
        includeUnmatched: um.length > 0 && $('includeUnmatched').checked,
        unmatchedText: App.I18N.t('pdfUnmatchedPlaceholder', '해석이 없습니다')
      });
    }

    // render()는 st.a(마지막 analyze 결과)를 화면에 옮기기만 한다 — 아래 render* 조각들은
    // 각자 맡은 칸만 다시 그리고 상태(st)는 건드리지 않는다.
    function render() {
      const a = st.a;
      fillSelect($('mode'), MODES, st.mode === 'auto' ? 'auto' : st.mode, label(MODES, auto.mode));
      fillSelect($('method'), METHODS, st.method === 'auto' ? 'auto' : st.method, label(METHODS, auto.method));
      fillSelect($('syn'), SYNS, st.synTo);

      $('summary').textContent = App.I18N.t('pdfImportSummary', '{pages}쪽 · 뽑힌 항목 {count}개', { pages: doc.numPages, count: a.entries.length });

      renderRoles(a);
      renderDetectHints(a);
      const includeCount = renderUnmatched(a);
      renderPreviewRows(a);

      $('note').textContent = a.skipped ? App.I18N.t('pdfSkippedNote', '뜻이 없어 건너뛴 항목 {n}개', { n: a.skipped }) : '';
      const total = a.entries.length + includeCount;
      $('load').disabled = !total;
      $('save').disabled = !total;
      $('load').textContent = App.I18N.t('pdfLoadEntries', '📥 불러오기') + ' (' + total + ')';
    }

    // 열 역할: 표 방식이고 열이 2개 이상일 때만
    function renderRoles(a) {
      const showRoles = a.method === 'table' && a.slotCount >= 2;
      $('roles-wrap').style.display = showRoles ? '' : 'none';
      const rolesBox = $('roles');
      rolesBox.textContent = '';
      if (!showRoles) return;
      a.roles.forEach((role, i) => {
        const sel = document.createElement('select');
        sel.className = 'vocab-search-input';
        sel.style.width = 'auto';
        sel.setAttribute('aria-label', (i + 1) + ' ' + App.I18N.t('pdfLabelRoles', '열 역할'));
        for (const [v, key, fb] of ROLES) {
          const o = document.createElement('option');
          o.value = v; o.textContent = (i + 1) + '. ' + App.I18N.t(key, fb);
          sel.appendChild(o);
        }
        sel.value = role;
        sel.addEventListener('change', () => {
          // 표가 좌우로 반복된 페이지는 한 블록의 열을 바꾸면 같은 자리의 다른 블록 열도
          // 함께 바꾼다(안 그러면 블록 반복이 깨져 한쪽 블록만 읽힌다).
          const next = st.a.roles.slice();
          const size = X.blockSize(next);
          for (let j = i % size; j < next.length; j += size) next[j] = sel.value;
          st.rolesOverride = next;
          recompute();
        });
        rolesBox.appendChild(sel);
      });
    }

    // 추출 결과 모양에 따라 켜고 끄는 안내/옵션 칸들(한중일 한 줄형, 번호, 문장, 회화).
    function renderDetectHints(a) {
      $('cjk-wrap').style.display = a.cjkSingle ? 'block' : 'none';
      const hasNum = a.entries.some(e => e.num);
      $('keepnum-wrap').style.display = hasNum ? 'flex' : 'none';
      // 단어(짧은 표제어)가 아니라 문장으로 보이면 독해/영작 모드 적용 칸을 보여준다
      // (core/js/pdf_table_extract.js의 looksLikeSentences 기준).
      $('sentence-wrap').style.display = a.isSentence ? 'block' : 'none';
      // rows가 "A:"/"B:" 형식(대본 서식 감지기는 못 잡는 평범한 회화 지문)이면 회화
      // 모드로 바로 불러가는 지름길을 같이 보여준다. isSentence(=entries 기준)에 기대지
      // 않는다 — 대화 지문은 표/교대형 추출이 항목을 하나도 못 뽑아 entries가 비어
      // isSentence가 false로 나오는 경우가 흔한데(추출 방식이 대화용이 아니므로), 그럴
      // 때일수록 이 지름길이 유일한 활로가 된다.
      const looksDialogue = !!(X.looksLikeDialogue && X.looksLikeDialogue(a.rows));
      $('dialogue-wrap').style.display = looksDialogue ? 'block' : 'none';
    }

    // 관례와 같다. 조용히 사라지지 않았다는 걸 보여주고, 쪽 번호를 같이 줘서 원본과 대조할 수
    // 있게 한다. 텍스트에 포함시키면(기본 켬) AI가 그 표시만 보고 채워 넣을 수 있는 모양이 된다.
    // 반환값: 불러오기 개수에 더해질 항목 수(체크가 꺼져 있으면 0).
    function renderUnmatched(a) {
      const um = a.unmatched || [];
      $('unmatched-wrap').style.display = um.length ? 'block' : 'none';
      if (!um.length) return 0;
      $('unmatched-note').textContent = App.I18N.t('pdfUnmatchedNote', '번역을 못 찾은 항목 {n}개(원문은 있음)', { n: um.length });
      const lines = [];
      um.slice(0, 30).forEach((e, i) => {
        if (i) lines.push(h('br'));
        lines.push(e.word + (e.page ? ' (p.' + e.page + ')' : ''));
      });
      App.DOM.setChildren($('unmatched-list'), lines);
      return $('includeUnmatched').checked ? um.length : 0;
    }

    function renderPreviewRows(a) {
      const preview = $('preview');
      preview.textContent = '';
      // 스캔본(이미지 PDF)은 글자 정보가 없어 추출이 조용히 비어 나온다 — 쪽당 글자가 거의
      // 없으면 원인을 알려 준다(OCR은 하지 않는다: 원본 보기로 눈으로 확인하는 쪽이 범위).
      // 줄(line)은 { y, fs, cells:[{x,x2,text}] } 모양이라 글자는 칸(cells)에 있다(core/js/pdf_text_reader.js).
      const textChars = doc.pages.reduce((s, p) => s + (p.lines || []).reduce((n, l) =>
        n + (l.cells || []).reduce((m, c) => m + String(c.text || '').trim().length, 0), 0), 0);
      const looksScanned = !doc.fromBoxSelect && doc.numPages > 0 && textChars < 20 * doc.numPages;
      if (!a.entries.length && looksScanned) {
        preview.textContent = App.I18N.t('pdfLooksScanned', '이 PDF는 글자 정보가 없는 스캔본(이미지)으로 보입니다. 글자를 뽑을 수 없으니 "원본 보기"로 눈으로 확인해 주세요.');
      } else if (!a.entries.length) {
        preview.textContent = App.I18N.t('pdfNoEntries', '뽑힌 항목이 없습니다. 이 PDF에 뜻(한글)이 없거나, 읽기 모드/해석 방식을 바꿔야 할 수 있습니다.');
      } else {
        for (const e of a.entries.slice(0, 12)) {
          preview.appendChild(h('div', { class: 'pdf-preview-row' },
            h('b', null, e.word), ' — ' + (e.meaning || ''),
            e.syn ? h('div', { class: 'pdf-syn' }, e.syn) : null));
        }
      }
    }

    function recompute() {
      const ov = {};
      if (st.mode !== 'auto') ov.mode = st.mode;
      if (st.method !== 'auto') ov.method = st.method;
      if (st.rolesOverride) ov.roles = st.rolesOverride;
      ov.splitPairs = st.splitPairs; ov.ignoreSymbols = st.ignoreSymbols;
      st.a = X.analyze(pagesInRange(), ov);
      render();
    }

    function onRangeChange() {
      const n = doc.numPages;
      let from = parseInt($('from').value, 10), to = parseInt($('to').value, 10);
      if (!Number.isFinite(from)) from = 1;
      if (!Number.isFinite(to)) to = n;
      from = Math.min(n, Math.max(1, from)); to = Math.min(n, Math.max(1, to));
      if (from > to) { const t = from; from = to; to = t; }
      st.from = from; st.to = to;
      $('from').value = from; $('to').value = to;
      st.rolesOverride = null;               // 쪽이 바뀌면 열 구조가 달라질 수 있어 자동 추정부터 다시
      auto = X.analyze(pagesInRange(), {});
      recompute();
    }

    function close() { overlay.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }

    async function loadEntries() {
      const um = st.a.unmatched || [];
      const includeCount = (um.length && $('includeUnmatched').checked) ? um.length : 0;
      const count = st.a.entries.length + includeCount;
      if (!count) return;
      const text = currentText();
      const applyReading = st.a.isSentence && $('applyReading').checked;
      const readingMode = $('readingModeSelect').value;
      close();
      try {
        await window.App.Data.prefetchProgress(file.name);   // 같은 이름의 진행기록(cold 저장소)을 먼저 읽어 둔다
        window.App.Data.loadVocabulary(text, file.name);
        if (applyReading) App.Reading.setReadingMode(readingMode);
        const stMsg = document.getElementById('stMsg');
        if (stMsg) stMsg.innerText = '✅ ' + App.I18N.t('pdfLoadDone', 'PDF에서 {n}개 항목을 불러왔습니다.', { n: count });
      } catch (err) {
        console.error('PDF 반영 오류:', err);
        App.UI.notify(App.I18N.t('fileProcessError', '파일 처리 중 오류') + ': ' + err.message);
      }
    }

    // "회화 모드로 불러오기" — 단어장 팝업의 일반 추출 결과(word/meaning)가 아니라
    // rows를 있는 그대로 "A: …"/"B: …" 텍스트로 이어붙여 App.Data.loadDialog()에
    // 곧장 넘긴다(core/js/data_parser_common.js의 parseDialog()가 읽는 형식과 동일).
    // 실패해도(예: 라벨이 예상보다 적어 유효한 줄이 하나도 안 나옴) loadDialog가 자체
    // 경고를 띄우고 아무것도 반영하지 않으니 이 팝업은 그냥 닫기만 하면 된다.
    async function loadAsDialogue() {
      const text = X.toDialogText(st.a.rows);
      close();
      try {
        await window.App.Data.prefetchProgress(file.name);   // 같은 이름의 진행기록(cold 저장소)을 먼저 읽어 둔다
        window.App.Data.loadDialog(text, file.name);
      } catch (err) {
        console.error('PDF 회화 반영 오류:', err);
        App.UI.notify(App.I18N.t('fileProcessError', '파일 처리 중 오류') + ': ' + err.message);
      }
    }

    // 설정 칸들: 바뀌면 다시 뽑거나(recompute) 화면만 다시 그린다(render). 유의어/번호는
    // 저장할 텍스트에만 영향이 있어 상태만 바꾼다.
    function bindSettings() {
      $('includeUnmatched').addEventListener('change', render);
      $('from').addEventListener('change', onRangeChange);
      $('to').addEventListener('change', onRangeChange);
      $('mode').addEventListener('change', (e) => { st.mode = e.target.value; st.rolesOverride = null; recompute(); });
      $('method').addEventListener('change', (e) => { st.method = e.target.value; recompute(); });
      $('syn').addEventListener('change', (e) => { st.synTo = e.target.value; });
      $('keepnum').addEventListener('change', (e) => { st.keepNum = e.target.checked; });
      $('splitPairs').addEventListener('change', (e) => { st.splitPairs = e.target.checked; recompute(); });
      $('ignoreSymbols').addEventListener('change', (e) => { st.ignoreSymbols = e.target.checked; recompute(); });
    }

    function bindButtons() {
      document.addEventListener('keydown', onKey);
      $('close').addEventListener('click', close);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
      $('view-original').addEventListener('click', () => window.App.PDF.Viewer.open(file, { startPage: st.from }));
      // 이미 박스로 골라낸 결과를 보는 중이면(fromBoxSelect) 그 안에서 또 박스를 고르는 게
      // 의미가 없으므로(가상의 쪽 번호가 실제 PDF 쪽과 안 맞음) 버튼 자체를 숨긴다.
      if (doc.fromBoxSelect || !window.App.PDF.BoxSelect) {
        $('box-select').style.display = 'none';
      } else {
        $('box-select').addEventListener('click', () => { close(); window.App.PDF.BoxSelect.open(file, doc); });
      }
      $('save').addEventListener('click', () => {
        App.UI.downloadFile(file.name.replace(/\.pdf$/i, '') + '.txt', currentText());
      });
      $('load').addEventListener('click', loadEntries);
      $('loadAsDialogue').addEventListener('click', loadAsDialogue);
    }

    bindSettings();
    bindButtons();
    recompute();
  }

  // 대본(시나리오 서식) 전용 팝업: 등장인물 중 2명을 골라 그 둘 사이 대사만 앱의 회화(A/B) 형식으로.
  function _showScriptPreview(file, doc, initialScript) {
    const SC = window.App.PDF.ScriptExtract;
    // 인물명/대사 들여쓰기 위치(levels)는 문서 전체로 한 번만 잡고, 쪽 범위를 좁혀도 다시 찾지
    // 않는다 — 좁은 범위만 보면 통계(대문자 비율 등)가 흔들려 오판할 수 있다.
    const levels = initialScript.levels;
    const st = { from: 1, to: doc.numPages, roleA: null, roleB: null, a: initialScript };
    const pagesInRange = () => doc.pages.filter(p => p.num >= st.from && p.num <= st.to);

    const overlay = document.createElement('div');
    overlay.className = 'popup-overlay show';
    overlay.innerHTML = `
      <div class="popup" role="dialog" aria-modal="true" aria-labelledby="pdfScrTitle" tabindex="-1">
        <div class="popup-header">
          <div class="popup-title" id="pdfScrTitle">${esc(App.I18N.t('pdfImportTitle', '📄 PDF 불러오기'))}</div>
          <button type="button" class="popup-close" data-role="close" aria-label="${esc(App.I18N.t('close', '닫기'))}">×</button>
        </div>
        <div class="pdf-file-row">
          <div class="pdf-file-name">${esc(file.name)}</div>
          <div class="pdf-file-btns">
            <button type="button" class="option-btn pdf-small-btn" data-role="view-original">🔍 ${esc(App.I18N.t('pdfViewOriginal', '원본 보기'))}</button>
            <button type="button" class="option-btn pdf-small-btn" data-role="box-select" title="${esc(App.I18N.t('pdfBoxSelectFromPreviewTitle', '자동 추출이 지저분하면, 페이지를 보면서 원하는 부분만 직접 박스로 골라 다시 뽑을 수 있습니다'))}">✂️ ${esc(App.I18N.t('pdfBoxSelectFromPreview', '박스로 다시 고르기'))}</button>
          </div>
        </div>
        <div data-role="summary" class="pdf-summary"></div>

        <div class="setting-group">
          <label class="setting-label" for="pdfScrFrom">${esc(App.I18N.t('pdfLabelRange', '쪽 범위'))}</label>
          <div class="range-input">
            <input type="number" id="pdfScrFrom" data-role="from" min="1" max="${doc.numPages}" value="1" step="1">
            <span>~</span>
            <input type="number" id="pdfScrTo" data-role="to" min="1" max="${doc.numPages}" value="${doc.numPages}" step="1" aria-label="${esc(App.I18N.t('pdfLabelRange', '쪽 범위'))}">
            <span>/ ${doc.numPages}</span>
          </div>
        </div>
        <div class="setting-group">
          <label class="setting-label" for="pdfScrRoleA">${esc(App.I18N.t('pdfLabelRoleA', '역할 A'))}</label>
          <select id="pdfScrRoleA" class="vocab-search-input" data-role="roleA"></select>
        </div>
        <div class="setting-group">
          <label class="setting-label" for="pdfScrRoleB">${esc(App.I18N.t('pdfLabelRoleB', '역할 B'))}</label>
          <select id="pdfScrRoleB" class="vocab-search-input" data-role="roleB"></select>
        </div>

        <div class="setting-group">
          <label class="setting-label">${esc(App.I18N.t('pdfPreviewLabel', '미리보기'))}</label>
          <div data-role="preview" class="pdf-preview-box"></div>
          <div data-role="note" class="pdf-note"></div>
        </div>

        <div class="setting-group">
          <button type="button" class="option-btn pdf-full-btn pdf-mb6" data-role="saveFull" title="${esc(App.I18N.t('pdfSaveFullScriptTitle', '앱은 인물 2명(A/B)만 회화로 불러올 수 있지만, 이 버튼은 그 제한과 무관하게 등장인물 전부를 원문 순서 그대로 "인물명: 대사" 텍스트로 저장합니다'))}">${esc(App.I18N.t('pdfSaveFullScript', '💾 전체 대본 저장 (등장인물 전부)'))}</button>
          <button type="button" class="option-btn pdf-full-btn" data-role="loadFull" title="${esc(App.I18N.t('pdfLoadFullScriptTitle', '인물이 몇 명이든 아무도 빼지 않고 회화로 불러옵니다. 실제로는 A/B 2가지 목소리만 있어 턴마다 그냥 번갈아 배정되고, 누가 한 말인지는 대사 앞 [인물명]으로 남습니다'))}">${esc(App.I18N.t('pdfLoadFullScript', '💬 전체 회화로 불러오기 (인물 전원, A/B 번갈아)'))}</button>
        </div>

        <div class="btn-grid pdf-btn-grid2">
          <button type="button" class="option-btn" data-role="save">${esc(App.I18N.t('pdfSaveTxt', '💾 txt로 저장'))}</button>
          <button type="button" class="option-btn active pdf-blue-btn" data-role="load">${esc(App.I18N.t('pdfLoadEntries', '📥 불러오기'))}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const $ = (role) => overlay.querySelector('[data-role="' + role + '"]');

    function fillRoleSelect(sel, value) {
      sel.textContent = '';
      for (const s of st.a.speakers) {
        const o = document.createElement('option');
        o.value = s.name; o.textContent = s.name + ' (' + s.count + ')';
        sel.appendChild(o);
      }
      sel.value = value;
    }

    function currentTwo() {
      return SC.pickTwoRoles(st.a.turns, st.roleA, st.roleB);
    }
    function currentText() {
      return SC.toDialogTxt(currentTwo());
    }

    function render() {
      const a = st.a;
      $('summary').textContent = App.I18N.t('pdfScriptDetected', '🎬 대본으로 인식됨 (등장인물 {n}명)', { n: a.speakers.length });
      fillRoleSelect($('roleA'), st.roleA);
      fillRoleSelect($('roleB'), st.roleB);

      const preview = $('preview');
      preview.textContent = '';
      let note;
      if (a.speakers.length < 2) {
        note = App.I18N.t('pdfScriptNotEnoughSpeakers', '인물이 2명 미만이라 회화로 만들 수 없습니다.');
      } else if (st.roleA === st.roleB) {
        note = App.I18N.t('pdfScriptSameSpeaker', '역할 A와 B는 다른 인물이어야 합니다.');
      } else {
        const two = currentTwo();
        for (const row of two.slice(0, 12)) {
          preview.appendChild(h('div', { class: 'pdf-preview-row' }, h('b', null, row.role), ' — ' + (row.text || '')));
        }
        if (!two.length) note = App.I18N.t('pdfNoEntries', '뽑힌 항목이 없습니다. 이 PDF에 뜻(한글)이 없거나, 읽기 모드/해석 방식을 바꿔야 할 수 있습니다.');
        else note = App.I18N.t('pdfScriptTurnCount', '두 인물의 대사 {n}줄', { n: two.length });
      }
      $('note').textContent = note;

      const ok = a.speakers.length >= 2 && st.roleA !== st.roleB && currentTwo().length > 0;
      $('load').disabled = !ok;
      $('save').disabled = !ok;
      $('load').textContent = App.I18N.t('pdfLoadEntries', '📥 불러오기') + (ok ? ' (' + currentTwo().length + ')' : '');

      // A/B 2인으로 좁히기 전, 원문에 나온 인물명 그대로 전체 대사를 순서대로 저장하는
      // 지름길 — 앱에는 2인만 불러올 수 있어도, 원문 전체는 그대로 보존해 두고 싶을 때 쓴다.
      $('saveFull').disabled = !a.turns.length;
      $('saveFull').textContent = App.I18N.t('pdfSaveFullScript', '💾 전체 대본 저장 (등장인물 전부)') + (a.turns.length ? ' (' + a.turns.length + ')' : '');
      $('loadFull').disabled = !a.turns.length;
      $('loadFull').textContent = App.I18N.t('pdfLoadFullScript', '💬 전체 회화로 불러오기 (인물 전원, A/B 번갈아)') + (a.turns.length ? ' (' + a.turns.length + ')' : '');
    }

    function recompute() {
      st.a = SC.extract(pagesInRange(), levels);
      // 화자 목록이 바뀌었으면(쪽 범위를 좁혀 등장인물이 줄어든 경우 등) 선택을 다시 맞춘다.
      if (!st.a.speakers.some(s => s.name === st.roleA)) st.roleA = null;
      if (!st.a.speakers.some(s => s.name === st.roleB)) st.roleB = null;
      if (!st.roleA && st.a.speakers[0]) st.roleA = st.a.speakers[0].name;
      if (!st.roleB) { const alt = st.a.speakers.find(s => s.name !== st.roleA); if (alt) st.roleB = alt.name; }
      render();
    }

    function onRangeChange() {
      const n = doc.numPages;
      let from = parseInt($('from').value, 10), to = parseInt($('to').value, 10);
      if (!Number.isFinite(from)) from = 1;
      if (!Number.isFinite(to)) to = n;
      from = Math.min(n, Math.max(1, from)); to = Math.min(n, Math.max(1, to));
      if (from > to) { const t = from; from = to; to = t; }
      st.from = from; st.to = to;
      $('from').value = from; $('to').value = to;
      recompute();
    }
    $('from').addEventListener('change', onRangeChange);
    $('to').addEventListener('change', onRangeChange);
    $('roleA').addEventListener('change', (e) => { st.roleA = e.target.value; render(); });
    $('roleB').addEventListener('change', (e) => { st.roleB = e.target.value; render(); });

    function close() { overlay.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    $('close').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    $('view-original').addEventListener('click', () => window.App.PDF.Viewer.open(file, { startPage: st.from }));
    if (window.App.PDF.BoxSelect) {
      $('box-select').addEventListener('click', () => { close(); window.App.PDF.BoxSelect.open(file, doc); });
    } else {
      $('box-select').style.display = 'none';
    }

    $('save').addEventListener('click', () => {
      App.UI.downloadFile(file.name.replace(/\.pdf$/i, '') + '.txt', currentText());
    });

    // 앱의 A/B 제한과 무관하게, 원문에 나온 인물명 그대로 전체 대사를 등장 순서 그대로
    // "인물명: 대사" 줄로 저장한다(SC.toScriptTxt) — 인물별로 몰아서 묶지 않고 원문 흐름
    // 그대로라서, 나중에 AI에게 넘기거나 사람이 읽기에 자연스럽다.
    $('saveFull').addEventListener('click', () => {
      App.UI.downloadFile(file.name.replace(/\.pdf$/i, '') + App.I18N.pick('_전체대본.txt', '_full_script.txt'), SC.toScriptTxt(st.a.turns));
    });

    $('load').addEventListener('click', async () => {
      const two = currentTwo();
      if (!two.length) return;
      const text = currentText();
      const count = two.length;
      close();
      try {
        await window.App.Data.prefetchProgress(file.name);   // 같은 이름의 진행기록(cold 저장소)을 먼저 읽어 둔다
        window.App.Data.loadDialog(text, file.name);
        const stMsg = document.getElementById('stMsg');
        if (stMsg) stMsg.innerText = '✅ ' + App.I18N.t('pdfLoadDialogDone', 'PDF에서 대사 {n}줄을 회화로 불러왔습니다.', { n: count });
      } catch (err) {
        console.error('PDF 반영 오류:', err);
        App.UI.notify(App.I18N.t('fileProcessError', '파일 처리 중 오류') + ': ' + err.message);
      }
    });

    // 인물을 2명으로 줄이지 않고 전원을 회화로 불러온다(SC.toAllDialogTxt) — 앱의 회화
    // 파서는 "A:"/"B:" 줄이 번갈아 있기만 하면 실제 인물이 몇 명이든 상관없이 돌아가므로,
    // 턴마다 A/B를 그냥 번갈아 배정하고 실제 화자는 대사 앞 [인물명]으로 남긴다.
    $('loadFull').addEventListener('click', async () => {
      const turns = st.a.turns;
      if (!turns.length) return;
      const text = SC.toAllDialogTxt(turns);
      const count = turns.length;
      close();
      try {
        await window.App.Data.prefetchProgress(file.name);   // 같은 이름의 진행기록(cold 저장소)을 먼저 읽어 둔다
        window.App.Data.loadDialog(text, file.name);
        const stMsg = document.getElementById('stMsg');
        if (stMsg) stMsg.innerText = '✅ ' + App.I18N.t('pdfLoadDialogDone', 'PDF에서 대사 {n}줄을 회화로 불러왔습니다.', { n: count });
      } catch (err) {
        console.error('PDF 반영 오류:', err);
        App.UI.notify(App.I18N.t('fileProcessError', '파일 처리 중 오류') + ': ' + err.message);
      }
    });

    st.roleA = st.a.speakers[0] && st.a.speakers[0].name;
    st.roleB = st.a.speakers[1] && st.a.speakers[1].name;
    render();
  }

  window.App = window.App || {};
  window.App.PDF = window.App.PDF || {};
  window.App.PDF.Import = { open: open, openFromPages: openFromPages };
})();
