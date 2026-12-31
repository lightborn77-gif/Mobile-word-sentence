/* =========================================================
 * plugins/ipa/ipa_ui.js — 카드 단어 아래 발음기호 줄 + 헤더 ⋯ 줄의 켜기/끄기 버튼
 * - 화면 조각(DOM·CSS·문구)을 이 파일이 다 만든다. 본체와 만나는 곳: ① #cardWord 관찰과 그 뒤에 줄 삽입
 *   ② 헤더 펼침 줄(#headerTray)의 품사 버튼 옆에 버튼 삽입 ③ 메뉴 출처 상자(.credit-box)에 한 줄 — 없으면 조용히 건너뛴다.
 * - 강세 표시는 그 버튼을 길게 누르면(PC는 우클릭) 뜨는 작은 창에서 고른다.
 * - 발음기호는 단어 글자와 다른 요소라 TTS·퀴즈 채점·검색·저장에 섞이지 않는다.
 * - 카드에 "보이는" 글자로만 찾는다. 뒤→앞 퀴즈처럼 카드에 뜻이 문제로 나와 있으면 찾을 단어가 없어 안 뜨고,
 *   정답을 흘리지 않는다(한자 플러그인과 같은 원칙).
 * - 켜기/끄기·강세는 App.Storage의 자기 키(StorageKeys.PLUGIN_IPA_*)에 둔다 — 본체 설정(appSettings)은 등록된 키만 받아서.
 * ========================================================= */
(function () {
  'use strict';

  const P = window.App && window.App.IPA;
  if (!P || typeof P.lookup !== 'function') return;

  const LABELS = {
    ko: { on: '발음기호 보기: 켜짐', off: '발음기호 보기: 꺼짐', hint: ' (길게 누르면 표기 설정)', credit: '발음기호 데이터: ',
      stress: '강세 표시 ˈ' },
    en: { on: 'Pronunciation (IPA): on', off: 'Pronunciation (IPA): off', hint: ' (long-press for options)', credit: 'IPA data: ',
      stress: 'Show stress ˈ' }
  };
  function L(key) {
    const lang = (window.App?.I18N?.currentUILang === 'en') ? 'en' : 'ko';
    return LABELS[lang][key];
  }

  const MAX_PRONS = 2; // 사용자 결정: 품사에 따라 강세가 갈리는 record 같은 단어를 보이되 카드가 길어지지 않게

  // 좁은 폰에선 버튼 하나가 늘어 펼침 줄이 화면 밖으로 8px쯤 넘친다 — 이 플러그인이 있을 때만 줄 간격·버튼을 조금 줄인다.
  const CSS = `
.ipa-line { display: none; margin: -6px 0 6px; line-height: 1.35; text-align: center;
  color: var(--text-secondary); overflow-wrap: anywhere;
  font-family: 'Segoe UI', 'Noto Sans', Roboto, 'Lucida Sans Unicode', 'Arial Unicode MS', sans-serif; }
.ipa-stress { font-size: 1.35em; font-weight: 700; line-height: 0; }
.ipa-stress2 { font-size: 1.2em; }
.header-tray .ipa-toggle-btn { font-size: 13px; letter-spacing: -0.5px; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
.ipa-menu { position: fixed; z-index: 10000; padding: 8px 12px; border-radius: 10px; font-size: 15px;
  background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-color); box-shadow: var(--shadow-md); }
.ipa-menu label { display: flex; align-items: center; gap: 8px; padding: 6px 0; cursor: pointer; white-space: nowrap; }
.ipa-menu hr { border: 0; border-top: 1px solid var(--border-color); margin: 4px 0; }
@media (max-width: 400px) {
  .header-tray { gap: 2px; }
  .header-tray .icon-btn { width: 32px; min-width: 32px; }
}
`;

  const StorageKeys = window.App.StorageKeys;
  const Storage = (StorageKeys && StorageKeys.PLUGIN_IPA_SHOW) ? window.App.Storage : null;
  function _readShow() { return !Storage || Storage.get(StorageKeys.PLUGIN_IPA_SHOW, '1') !== '0'; }
  function _writeShow(on) { if (Storage) Storage.set(StorageKeys.PLUGIN_IPA_SHOW, on ? '1' : '0'); }
  function _readOpts() {
    if (!Storage) return { stress: true };
    return {
      stress: Storage.get(StorageKeys.PLUGIN_IPA_STRESS, '1') !== '0'
    };
  }
  function _writeOpts() {
    if (!Storage) return;
    Storage.set(StorageKeys.PLUGIN_IPA_STRESS, _opts.stress ? '1' : '0');
  }

  let _show = true;
  let _opts = { stress: true };
  let _line = null;
  let _btn = null;
  let _menu = null;

  function _isEnglish() {
    const el = document.getElementById('studyLangSelect');
    return (el ? (el.value || 'en') : 'en') === 'en';
  }

  // 텍스트 노드만 모은다 — 카드 단어 뒤에 붙는 📖·🎬 링크(<a>)는 단어가 아니다.
  function _cardWordText(card) {
    let s = '';
    card.childNodes.forEach((n) => { if (n.nodeType === 3) s += n.nodeValue; });
    return s.trim();
  }

  // 강세 자리가 갈리는 단어(subject)의 발음 순서를 품사로 정하려고 카드의 품사 묶음을 얻는다. 현재 카드가 맞는지 단어로 확인하고, 아니면 없는 것으로 둔다.
  function _cardPos(word) {
    try {
      const S = window.App.State;
      const it = S.getCurrentPool()[S.getCurrentIndex()];
      return (it && P.keyOf(it.word) === P.keyOf(word) && window.App.PosStamp.group(it.meaning)) || null;
    } catch { return null; }
  }

  function refresh() {
    if (!_line) return;
    const card = document.getElementById('cardWord');
    let prons = null;
    if (_show && card && _isEnglish() && card.style.display !== 'none') {
      const word = _cardWordText(card);
      prons = P.lookup(word, Object.assign({ pos: _cardPos(word) }, _opts));
    }
    _line.textContent = '';
    if (prons) {
      P.splitStress('[' + prons.slice(0, MAX_PRONS).join(', ') + ']').forEach((part) => {
        if (part === 'ˈ') _line.appendChild(_el('span', 'ipa-stress', part));
        else if (part === 'ˌ') _line.appendChild(_el('span', 'ipa-stress ipa-stress2', part));
        else _line.appendChild(document.createTextNode(part));
      });
      _line.style.fontSize = _lineSize(card) + 'px';
    }
    _line.style.display = prons ? 'block' : 'none';
  }

  // 카드 단어 글자 크기를 따른다 — 그 크기는 #cardWord의 style에 들어가서, 슬라이더를 움직이면 위 관찰자가 다시 부른다.
  // 0.45배면 처음 값 48px에서 예전 고정값(20px)과 비슷하다.
  function _lineSize(card) {
    const word = parseFloat(card.style.fontSize) || Number(window.App.State?.getSetting?.('fontSize')) || 48;
    return Math.max(14, Math.round(word * 0.45));
  }

  function _syncBtn() {
    if (!_btn) return;
    const t = L(_show ? 'on' : 'off');
    _btn.classList.toggle('on', _show);
    _btn.setAttribute('aria-pressed', _show ? 'true' : 'false');
    _btn.title = t + L('hint');
    _btn.setAttribute('aria-label', t);
  }

  function _closeMenu() {
    if (!_menu) return;
    _menu.remove();
    _menu = null;
    document.removeEventListener('pointerdown', _onOutside, true);
    document.removeEventListener('keydown', _onKey, true);
  }
  function _onOutside(e) { if (_menu && !_menu.contains(e.target) && e.target !== _btn) _closeMenu(); }
  function _onKey(e) { if (e.key === 'Escape') _closeMenu(); }

  function _menuItem(type, checked, text, onChange) {
    const label = _el('label');
    const input = _el('input');
    input.type = type;
    input.name = 'ipaStyle';
    input.checked = checked;
    input.addEventListener('change', onChange);
    label.appendChild(input);
    label.appendChild(_el('span', '', text));
    return label;
  }

  function _openMenu() {
    if (_menu || !_btn) return;
    const apply = () => { _writeOpts(); refresh(); };
    _menu = _el('div', 'ipa-menu');
    _menu.id = 'ipaMenu';
    _menu.setAttribute('role', 'dialog');
    _menu.appendChild(_menuItem('checkbox', _opts.stress, L('stress'), (e) => { _opts.stress = e.target.checked; apply(); }));
    document.body.appendChild(_menu);
    const r = _btn.getBoundingClientRect();
    _menu.style.top = Math.round(r.bottom + 6) + 'px';
    _menu.style.left = Math.round(Math.max(8, Math.min(r.left, window.innerWidth - _menu.offsetWidth - 8))) + 'px';
    document.addEventListener('pointerdown', _onOutside, true);
    document.addEventListener('keydown', _onKey, true);
  }

  // 폰은 터치 유지, PC는 우클릭(contextmenu). 안드로이드는 길게 누르면 contextmenu도 오지만 _openMenu가 한 번만 연다.
  // 손을 뗄 때 오는 click은 켜기/끄기로 먹지 않게 한 번 버린다.
  const LONG_PRESS_MS = 550;
  function _bindButton(btn) {
    let timer = null;
    let swallowClick = false;
    const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      cancel();
      swallowClick = false;   // 길게 누른 뒤 손가락이 버튼 밖에서 떨어져 남은 플래그가 다음 탭을 삼키지 않게
      timer = setTimeout(() => { timer = null; swallowClick = true; _openMenu(); }, LONG_PRESS_MS);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, cancel));
    btn.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); _openMenu(); });
    btn.addEventListener('click', () => {
      if (swallowClick) { swallowClick = false; return; }
      _closeMenu();
      _show = !_show;
      _writeShow(_show);
      _syncBtn();
      refresh();
    });
  }

  function _el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function _addCredit() {
    const box = document.querySelector('.credit-box');
    if (!box) return;
    const attr = P.attribution();
    const line = _el('div');
    [['lang-kr', LABELS.ko.credit], ['lang-en', LABELS.en.credit]].forEach(([cls, label]) => {
      const span = _el('span', cls, label);
      const a = _el('a', 'credit-link', attr.text);
      a.href = attr.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      span.appendChild(a);
      line.appendChild(span);
    });
    box.appendChild(line);
  }

  function init() {
    const card = document.getElementById('cardWord');
    if (!card || !card.parentNode) return;

    const style = document.createElement('style');
    style.id = 'ipaPluginStyle';
    style.textContent = CSS;
    document.head.appendChild(style);

    _line = _el('div', 'ipa-line');
    _line.id = 'ipaLine';
    _line.lang = 'en';
    card.parentNode.insertBefore(_line, card.nextSibling);


    const pos = document.getElementById('posTagBtn');
    if (pos && pos.parentNode) {
      _btn = _el('button', 'icon-btn ipa-toggle-btn', '[ə]');
      _btn.type = 'button';
      _btn.id = 'ipaToggleBtn';
      _bindButton(_btn);
      pos.parentNode.insertBefore(_btn, pos.nextSibling);
      _syncBtn();
    }

    _addCredit();

    if (typeof MutationObserver === 'function') {
      new MutationObserver(refresh).observe(card, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style'] });
      new MutationObserver(_syncBtn).observe(document.body, { attributes: true, attributeFilter: ['data-ui-lang'] });
    }
    const lang = document.getElementById('studyLangSelect');
    if (lang) lang.addEventListener('change', refresh);
    refresh();
    // 저장소는 IndexedDB라 처음 읽기가 비동기다 — 다 읽힌 뒤에 저장값을 반영한다.
    Promise.resolve(Storage && Storage.ready).then(() => { _show = _readShow(); _opts = _readOpts(); _syncBtn(); refresh(); });
  }

  P.refreshLine = refresh;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
