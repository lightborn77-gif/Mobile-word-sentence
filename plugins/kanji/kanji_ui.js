/* =========================================================
 * plugins/kanji/kanji_ui.js — 한자 정보 화면(카드 옆 漢 버튼 + 팝업)
 * - 이 파일이 화면 조각을 전부 스스로 만든다: 버튼과 팝업 DOM, CSS, 문구까지. 그래서 index.html/
 *   css/·i18n에는 이 기능 흔적이 없고, plugins/kanji 폴더를 지우면 화면에서도 통째로 빠진다.
 *   본체와 만나는 곳: ① 카드 상태줄(#cardStatus)에 버튼 삽입 ② 카드 글자(#cardWord) 관찰
 *   ③ 검색 팝업 안내(#vocabSearchHint)에 한 줄 덧붙이기 — 셋 다 없으면 조용히 아무것도 안 한다.
 * - 조회는 kanji_core.js(App.Kanji)가 한다. 이 파일은 그 결과를 그리기만 한다.
 * - 버튼은 "지금 카드에 보이는 글자(#cardWord)"에 그 언어 데이터가 있는 한자가 있을 때만,
 *   그리고 학습 언어가 일본어/중국어일 때만 보인다. 카드 글자 변화는 MutationObserver로 따라가서
 *   렌더 코드나 퀴즈/깜박이 엔진은 전혀 건드리지 않는다.
 * - 팝업은 버튼을 누른 순간 카드에 "보이고 있는" 글자만 대상으로 한다. 그래서 뒤→앞 퀴즈처럼 카드에
 *   한국어 뜻이 문제로 나와 있으면 한자가 없어 버튼이 안 뜨고, 정답 단어를 미리 흘리지 않는다.
 * ========================================================= */
(function () {
  'use strict';

  const K = window.App && window.App.Kanji;
  if (!K || typeof K.lookup !== 'function') return; // 조회 모듈이 없으면(파일 일부만 남았을 때) 아무것도 안 함

  // 플러그인 전용 문구(ko/en) — 본체 i18n에 넣지 않는다.
  const LABELS = {
    ko: {
      title: '한자 정보', btnTitle: '한자 정보 (부수·음훈독)', close: '닫기',
      radical: '부수', strokes: '획수', strokeUnit: '획', on: '음독', kun: '훈독', hangul: '한글 음',
      pinyin: '병음', trad: '번체', tradToSimp: '번체 → 간체', variantToSimp: '이체자 → 대표 글자', tradBasis: '획수·부수는 {c} 기준', meaning: '뜻(영어)', meaningKo: '뜻(한국어)', senses: '뜻', sameRadical: '같은 부수 단어 찾기',
      sameRadicalKanji: '같은 부수 한자', wordsWith: '이 한자가 든 단어', scopeHere: '이 리스트', scopeAll: '모든 리스트', noWords: '찾은 단어가 없어요', searching: '찾는 중…', more: '더 보기', fold: '접기', back: '처음 한자로',
      noData: '데이터에 없는 한자라 정보가 없어요',
      searchHint: '일본어·중국어 단어장은 "부수:氵", "부수:삼수변", "부수:85"(중국어는 "부수:讠"도 가능)처럼 쓰면 그 부수의 한자가 든 단어를 모아줍니다.'
    },
    en: {
      title: 'Kanji Info', btnTitle: 'Kanji info (radical, readings)', close: 'Close',
      radical: 'Radical', strokes: 'Strokes', strokeUnit: ' strokes', on: 'On-yomi', kun: 'Kun-yomi',
      hangul: 'Korean reading', pinyin: 'Pinyin', trad: 'Traditional', tradToSimp: 'Traditional → Simplified', variantToSimp: 'Variant → standard', tradBasis: 'strokes and radical are for {c}', meaning: 'Meaning', meaningKo: 'Meaning (Korean)', senses: 'Meaning',
      sameRadical: 'Find words with the same radical', wordsWith: 'Words with this character', scopeHere: 'This list', scopeAll: 'All lists', noWords: 'No words found', searching: 'Searching…', sameRadicalKanji: 'Same-radical characters', more: 'Show more', fold: 'Fold', back: 'Back to the first character', noData: 'no data for this character',
      searchHint: 'For Japanese/Chinese lists, "radical:氵" or "radical:85" gathers words containing a kanji with that radical.'
    }
  };

  function L(key) {
    const lang = (window.App?.I18N?.currentUILang === 'en') ? 'en' : 'ko';
    return LABELS[lang][key];
  }

  const CSS = `
.kanji-info-btn { display: none; margin-left: 10px; min-width: 44px; min-height: 44px; padding: 2px 8px; font-size: 13px; font-weight: 700; color: var(--accent-color);
  background: transparent; border: 1.5px solid var(--accent-color); border-radius: 12px; cursor: pointer; }
.kanji-info-btn:active { transform: scale(0.95); }
.kanji-card { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: flex-start; padding: 12px 0;
  border-bottom: 1px solid var(--border-color-2); }
.kanji-glyph { flex: 0 0 auto; min-width: 64px; font-size: 54px; line-height: 1.1; text-align: center;
  color: var(--text-primary); font-family: 'Noto Sans JP', 'Noto Sans SC', 'Malgun Gothic', sans-serif; }
.kanji-fields { flex: 1 1 200px; display: flex; flex-direction: column; gap: 5px; }
.kanji-row { display: flex; gap: 8px; font-size: 14px; line-height: 1.4; }
.kanji-label { flex: 0 0 80px; color: var(--text-secondary); }
.kanji-value { flex: 1; color: var(--text-primary); word-break: break-word; }
.kanji-sense + .kanji-sense { margin-top: 6px; }
.kanji-sense-pinyin { color: var(--accent-color); }
.kanji-sense-en { font-size: 0.85em; color: var(--text-secondary); }
.kanji-radical-search { flex: 1 1 100%; padding: 9px 12px; font-size: 14px; font-family: inherit;
  color: var(--text-primary); background: var(--bg-secondary); border: 1.5px solid var(--border-color-2);
  border-radius: var(--radius); cursor: pointer; }
.kanji-chips { flex: 1 1 100%; }
.kanji-chips-label { font-size: 12px; color: var(--text-secondary); margin-bottom: 6px; }
.kanji-chip-row { display: flex; flex-wrap: wrap; gap: 6px; }
.kanji-chip { min-width: 48px; min-height: 48px; font-size: 24px; font-family: 'Noto Sans JP', 'Noto Sans SC', 'Malgun Gothic', sans-serif;
  color: var(--text-primary); background: var(--bg-secondary); border: 1.5px solid var(--border-color-2); border-radius: 10px; cursor: pointer; }
.kanji-chip[hidden] { display: none; }
.kanji-chip-trad { font-size: 16px; color: var(--text-secondary); }
.kanji-chip-more, .kanji-back { margin-top: 8px; min-height: 40px; padding: 6px 12px; font-size: 13px; font-family: inherit;
  color: var(--accent-color); background: transparent; border: 1.5px solid var(--accent-color); border-radius: 10px; cursor: pointer; }
.kanji-back { margin: 0 0 4px; }
.kanji-words { flex: 1 1 100%; }
.kanji-scope { display: flex; gap: 6px; margin-bottom: 6px; }
.kanji-scope button { min-height: 36px; padding: 4px 12px; font-size: 13px; font-family: inherit; color: var(--text-secondary);
  background: transparent; border: 1.5px solid var(--border-color-2); border-radius: 10px; cursor: pointer; }
.kanji-scope button.on { color: var(--accent-color); border-color: var(--accent-color); font-weight: 700; }
.kanji-word { display: flex; gap: 8px; padding: 6px 0; font-size: 14px; line-height: 1.4; border-bottom: 1px solid var(--border-color-2); }
.kanji-word[hidden] { display: none; }
.kanji-word-w { flex: 0 0 auto; max-width: 45%; font-weight: 700; color: var(--text-primary); word-break: break-word; }
.kanji-word-m { flex: 1; color: var(--text-secondary); word-break: break-word; }
.kanji-unknown { padding: 10px 0; font-size: 13px; color: var(--text-secondary); }
.kanji-credit { padding-top: 10px; font-size: 11px; color: var(--text-secondary); }
.kanji-credit a { color: inherit; }
`;

  function _studyLang() {
    const el = document.getElementById('studyLangSelect');
    return el ? (el.value || 'en') : 'en';
  }

  // 데이터가 있는 언어: 일본어(dataJa, 상용한자+JLPT 글자)와 중국어(dataZh, 간체 GB2312 1급+추가 글자).
  // 조회는 항상 이 언어를 명시해서 부른다(core의 기본값에 기대지 않는다).
  function _isSupportedLang() { const l = _studyLang(); return l === 'ja' || l === 'zh'; }

  function _cardText() {
    const el = document.getElementById('cardWord');
    return el ? el.textContent : '';
  }

  function _splitKnown(text) {
    const known = [], unknown = [];
    const lang = _studyLang();
    K.extract(text).forEach((ch) => (K.lookup(ch, lang) ? known : unknown).push(ch));
    return { known, unknown };
  }

  let _btn = null;
  let _popup = null;

  function refreshButton() {
    if (!_btn) return;
    const show = _isSupportedLang() && _splitKnown(_cardText()).known.length > 0;
    _btn.style.display = show ? 'inline-block' : 'none';
  }

  function _el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function _row(label, value) {
    const row = _el('div', 'kanji-row');
    row.appendChild(_el('span', 'kanji-label', label));
    row.appendChild(_el('span', 'kanji-value', value));
    return row;
  }

  // 병음별 뜻: 읽기마다 한 줄. 한국어 UI는 한국어 뜻 아래 영어를 작게, 영어 UI는 영어만 보인다.
  function _sensesRow(senses) {
    const row = _el('div', 'kanji-row');
    row.appendChild(_el('span', 'kanji-label', L('senses')));
    const box = _el('div', 'kanji-value');
    const en = window.App?.I18N?.currentUILang === 'en';
    senses.forEach((s) => {
      const line = _el('div', 'kanji-sense');
      line.appendChild(_el('b', 'kanji-sense-pinyin', s.pinyin));
      line.appendChild(document.createTextNode(' ' + (en ? s.en : s.ko)));
      if (!en) line.appendChild(_el('div', 'kanji-sense-en', s.en));
      box.appendChild(line);
    });
    row.appendChild(box);
    return row;
  }

  function _radicalText(r) {
    if (!r) return '-';
    const variants = r.variants.length ? ' (' + r.variants.join('·') + ')' : '';
    return r.char + variants + ' · ' + r.names.join(' / ') + ' · #' + r.num;
  }

  function _closePopup() { if (_popup) _popup.classList.remove('show'); }

  // 같은 부수 단어 찾기: 팝업을 닫고 단어 검색 팝업을 "부수:번호"로 채워 연다.
  function _searchSameRadical(num) {
    _closePopup();
    const ui = (window.App && window.App.UI) || {};
    const open = ui.showVocabSearchPopup || window.showVocabSearchPopup;
    if (typeof open === 'function') open();
    const input = document.getElementById('vocabSearchInput');
    if (input) {
      input.value = '부수:' + num;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  // 같은 부수 한자 칩: 처음 CHIP_FIRST개만 보이고 나머지는 접어 둔다(氵처럼 수백 개인 부수가 팝업을 늘리지 않게).
  // 칩을 누르면 팝업을 닫지 않고 그 한자의 정보로 바뀐다.
  const CHIP_FIRST = 5;
  function _radicalChips(info) {
    const list = K.kanjiByRadical(info.radical.num, info.lang).filter((c) => c !== info.ch);
    if (!list.length) return null;
    const wrap = _el('div', 'kanji-chips');
    wrap.appendChild(_el('div', 'kanji-chips-label', L('sameRadicalKanji') + ' (' + list.length + ')'));
    const row = _el('div', 'kanji-chip-row');
    const extra = [];
    list.forEach((c, i) => {
      const chip = _el('button', 'kanji-chip', c);
      chip.type = 'button';
      // 중국어: 번체가 다르면 괄호로 덧붙인다(여러 개면 첫 번째만 — 칩이 길어지지 않게).
      const trad = info.lang === 'zh' ? Array.from((K.lookup(c, 'zh') || {}).trad || '')[0] : '';
      if (trad && trad !== c) chip.appendChild(_el('span', 'kanji-chip-trad', '(' + trad + ')'));
      chip.addEventListener('click', () => _render([c]));
      if (i >= CHIP_FIRST) { chip.hidden = true; extra.push(chip); }
      row.appendChild(chip);
    });
    wrap.appendChild(row);
    if (extra.length) {
      const more = _el('button', 'kanji-chip-more', L('more') + ' (' + extra.length + ')');
      more.type = 'button';
      more.addEventListener('click', () => {
        const open = extra[0].hidden;
        extra.forEach((c) => { c.hidden = !open; });
        more.textContent = open ? L('fold') : L('more') + ' (' + extra.length + ')';
      });
      wrap.appendChild(more);
    }
    return wrap;
  }

  // 이 한자가 든 단어(읽기 전용). 범위는 한 번 고르면 새로고침 전까지 유지한다(칩으로 옮기거나 팝업을 닫았다 열어도 그대로).
  // 이 리스트는 열린 단어장을 바로 훑고, 모든 리스트는 "한자:글자" 검색(kanji_core)으로 저장 리스트까지 훑는다.
  // 저장 리스트 본문은 메모리에 없어 비동기 검색만 전부 읽는다. 참고자료는 문장 자료라 단어 목록에 넣지 않는다.
  let _wordScope = 'here';
  function _findHere(info) {
    const vocab = (window.App && window.App.Env && window.App.Env.vocabulary()) || [];
    return vocab.filter((it) => K.wordHasKanji(it && it.word, info.ch, info.lang)).map((item) => ({ item, from: '' }));
  }
  async function _findAll(info, isStale) {
    const S = window.App && window.App.Search;
    if (!S || typeof S.searchAllListsAsync !== 'function') return [];
    const results = await S.searchAllListsAsync('한자:' + info.ch, isStale, true);
    return results && results.filter((r) => r.sourceType === 'vocab')
      .map((r) => ({ item: r.item, from: r.isActive ? '' : (r.sourceFileName || '') }));
  }

  function _wordsSection(info) {
    const wrap = _el('div', 'kanji-words');
    const label = _el('div', 'kanji-chips-label');
    const scope = _el('div', 'kanji-scope');
    const list = _el('div');
    wrap.appendChild(label);
    wrap.appendChild(scope);
    wrap.appendChild(list);
    const show = (found) => {
      label.textContent = L('wordsWith') + ' (' + found.length + ')';
      list.textContent = '';
      if (!found.length) { list.appendChild(_el('div', 'kanji-unknown', L('noWords'))); return; }
      const extra = [];
      found.forEach(({ item, from }, i) => {
        const row = _el('div', 'kanji-word');
        row.appendChild(_el('span', 'kanji-word-w', item.word));
        row.appendChild(_el('span', 'kanji-word-m', window.App.Text.stripPosStamp(item.meaning || '') + (from ? ' · ' + from : '')));
        if (i >= CHIP_FIRST) { row.hidden = true; extra.push(row); }
        list.appendChild(row);
      });
      if (extra.length) {
        const more = _el('button', 'kanji-chip-more', L('more') + ' (' + extra.length + ')');
        more.type = 'button';
        more.addEventListener('click', () => {
          const open = extra[0].hidden;
          extra.forEach((r) => { r.hidden = !open; });
          more.textContent = open ? L('fold') : L('more') + ' (' + extra.length + ')';
        });
        list.appendChild(more);
      }
    };
    // 범위 버튼을 연달아 눌러도 마지막으로 고른 범위의 결과만 그린다.
    let seq = 0;
    const draw = () => {
      const mine = ++seq;
      scope.textContent = '';
      [['here', 'scopeHere'], ['all', 'scopeAll']].forEach(([key, text]) => {
        const b = _el('button', key === _wordScope ? 'on' : '', L(text));
        b.type = 'button';
        b.addEventListener('click', () => { _wordScope = key; draw(); });
        scope.appendChild(b);
      });
      if (_wordScope !== 'all') { show(_findHere(info)); return; }
      label.textContent = L('wordsWith');
      list.textContent = '';
      list.appendChild(_el('div', 'kanji-unknown', L('searching')));
      _findAll(info, () => mine !== seq).then((found) => { if (found && mine === seq) show(found); }, (e) => {
        window.App.Diag.swallow('kanji_ui._findAll', e);
        if (mine === seq) show([]);
      });
    };
    draw();
    return wrap;
  }

  function _card(info) {
    const box = _el('div', 'kanji-card');
    box.appendChild(_el('div', 'kanji-glyph', info.ch));
    const fields = _el('div', 'kanji-fields');
    if (info.simp) fields.appendChild(_row(L(info.variant ? 'variantToSimp' : 'tradToSimp'), info.simp + ' (' + L('tradBasis').replace('{c}', info.simp) + ')'));
    fields.appendChild(_row(L('radical'), _radicalText(info.radical)));
    fields.appendChild(_row(L('strokes'), info.strokes + L('strokeUnit')));
    // 일본어는 음독/훈독, 중국어는 병음을 앞에 둔다(중국어 데이터엔 음훈독이 비어 있다).
    if (info.lang === 'zh' && info.pinyin.length) fields.appendChild(_row(L('pinyin'), info.pinyin.join(', ')));
    if (info.on.length) fields.appendChild(_row(L('on'), info.on.join('、')));
    if (info.kun.length) fields.appendChild(_row(L('kun'), info.kun.join('、')));
    if (info.hangul.length) fields.appendChild(_row(L('hangul'), info.hangul.join(', ')));
    if (info.lang !== 'zh' && info.pinyin.length) fields.appendChild(_row(L('pinyin'), info.pinyin.join(', ')));
    if (info.trad) fields.appendChild(_row(L('trad'), Array.from(info.trad).join(', ')));
    if (info.senses && info.senses.length) {
      fields.appendChild(_sensesRow(info.senses));
    } else {
      if (info.meaningKo) fields.appendChild(_row(L('meaningKo'), info.meaningKo));
      if (info.meaning) fields.appendChild(_row(L('meaning'), info.meaning));
    }
    box.appendChild(fields);
    box.appendChild(_wordsSection(info));
    if (info.radical) {
      const chips = _radicalChips(info);
      if (chips) box.appendChild(chips);
      const btn = _el('button', 'kanji-radical-search', '🔎 ' + L('sameRadical'));
      btn.type = 'button';
      btn.addEventListener('click', () => _searchSameRadical(info.radical.num));
      box.appendChild(btn);
    }
    return box;
  }

  // browse: 칩으로 옮겨 온 한자 배열. 없으면 카드의 단어에서 뽑는다.
  function _render(browse) {
    const body = document.getElementById('kanjiInfoBody');
    if (!body) return;
    body.textContent = '';
    const lang = _studyLang();
    const { known, unknown } = browse ? { known: browse, unknown: [] } : _splitKnown(_cardText());
    if (browse) {
      const back = _el('button', 'kanji-back', '← ' + L('back'));
      back.type = 'button';
      back.addEventListener('click', () => _render());
      body.appendChild(back);
    }
    known.forEach((ch) => body.appendChild(_card(K.lookup(ch, lang))));
    if (unknown.length) body.appendChild(_el('div', 'kanji-unknown', unknown.join(' ') + ' — ' + L('noData')));
    const credit = document.getElementById('kanjiInfoCredit');
    if (credit) {
      credit.textContent = '';
      const attr = K.attribution(lang);
      const a = _el('a', null, attr.text);
      a.href = attr.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      credit.appendChild(a);
    }
    const title = document.getElementById('titleKanjiInfo');
    if (title) title.textContent = '漢 ' + L('title');
  }

  function openPopup() {
    if (!_popup || !_splitKnown(_cardText()).known.length) return;
    _render();
    _popup.classList.add('show');
  }

  function _buildPopup() {
    const overlay = _el('div', 'popup-overlay');
    overlay.id = 'kanjiInfoPopup';
    const panel = _el('div', 'popup');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'titleKanjiInfo');
    panel.tabIndex = -1;
    const header = _el('div', 'popup-header');
    const title = _el('div', 'popup-title', '漢 ' + LABELS.ko.title);
    title.id = 'titleKanjiInfo';
    const close = _el('button', 'popup-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', L('close'));
    close.addEventListener('click', _closePopup);
    header.appendChild(title);
    header.appendChild(close);
    const body = _el('div');
    body.id = 'kanjiInfoBody';
    const credit = _el('div', 'kanji-credit');
    credit.id = 'kanjiInfoCredit';
    panel.appendChild(header);
    panel.appendChild(body);
    panel.appendChild(credit);
    overlay.appendChild(panel);
    // 바깥(어두운 배경)을 누르면 닫힘 — 다른 팝업과 같은 동작
    overlay.addEventListener('click', (e) => { if (e.target === overlay) _closePopup(); });
    document.body.appendChild(overlay);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && overlay.classList.contains('show')) _closePopup();
    });
    return overlay;
  }

  function init() {
    const status = document.getElementById('cardStatus');
    const card = document.getElementById('cardWord');
    if (!status || !card || !status.parentNode) return; // 붙일 자리가 없으면 아무것도 안 함

    const style = document.createElement('style');
    style.id = 'kanjiPluginStyle';
    style.textContent = CSS;
    document.head.appendChild(style);

    _btn = _el('button', 'kanji-info-btn', '漢');
    _btn.type = 'button';
    _btn.id = 'kanjiInfoBtn';
    _btn.title = L('btnTitle');
    _btn.setAttribute('aria-label', L('btnTitle'));
    _btn.addEventListener('click', openPopup);
    status.parentNode.insertBefore(_btn, status.nextSibling);

    _popup = _buildPopup();

    // 검색 팝업 안내에 "부수:" 사용법 한 줄(있을 때만)
    const hint = document.getElementById('vocabSearchHint');
    if (hint) {
      // 본체 안내문과 같은 방식(lang-kr/lang-en 두 span을 CSS가 골라 보여줌)으로 두 언어를 다 넣는다.
      const line = _el('div');
      line.style.marginTop = '4px';
      line.appendChild(_el('span', 'lang-kr', LABELS.ko.searchHint));
      line.appendChild(_el('span', 'lang-en', LABELS.en.searchHint));
      hint.appendChild(line);
    }

    if (typeof MutationObserver === 'function') {
      new MutationObserver(refreshButton).observe(card, { childList: true, characterData: true, subtree: true });
    }
    const lang = document.getElementById('studyLangSelect');
    if (lang) lang.addEventListener('change', refreshButton);
    refreshButton();
  }

  K.openInfo = openPopup;
  K.refreshInfoButton = refreshButton;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
