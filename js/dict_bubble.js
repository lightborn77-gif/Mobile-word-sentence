/* =========================================================
 * dict_bubble.js — 카드의 단어·숙어를 누르면 학습 언어의 네이버 사전을 말풍선으로 띄운다 (App.DictBubble)
 * - 켜기/끄기: 헤더 ⋯ 펼침 줄 📘 (설정 dictBubble).
 * - 마우스: 올리면 잠시 뒤 뜨고 벗어나면 닫힘, 클릭·드래그로도 열림. 폰: 탭, 바깥 탭·✕·뒤로로 닫힘.
 * - ◀▶: 앞·뒤 단어 하나로 옮겨 검색한다.
 * - 숙어 모드: 켜고 카드의 단어를 하나씩 누르면 담긴다(떨어진 단어도 됨, 다시 누르면 빠짐). 폰에서 길게 눌러
 *   고르기는 브라우저 메뉴·카드 길게 누르기와 겹쳐서 쓰지 않는다. 담긴 단어는 카드 위에 색을 덧그린다.
 * - ▲▼: 사전 위쪽을 가리는 높이를 언어별로 맞춰 저장한다(설정 dictBubbleCrop).
 * - #cardWord를 span으로 감싸지 않고 누른 좌표에서 글자를 찾는다: 카드 DOM은 TTS 칩·병음·발음 플러그인이 함께 읽는다.
 *   병음 루비가 켜지면 글자가 <ruby>로 조각나므로 .pinyin-rubied 하나를 이어 읽고 rt(병음)는 뺀다.
 * - 퀴즈와 영작·독해 타이핑 연습 중에는 열지 않는다(정답이 보인다).
 * ========================================================= */
(function () {
  'use strict';

  const App = window.App = window.App || {};
  const C = App.DictBubbleCommon;
  const card = document.getElementById('cardWord');
  if (!C || !card) return;

  const HOVER_MS = 350;
  const LEAVE_MS = 300;
  const DOUBLE_TAP_MS = 300;

  let box = null;       // 떠 있는 말풍선
  let pick = null;      // { words, lemmas, picked, text, anchor } — 카드 단어 목록(lemmas는 일본어 사전형, 없으면 '')과 그중 고른 번호. 끌어 고른 글자는 text(picked는 빔)
  let picking = false;  // 숙어 모드
  let marks = [];       // 고른 단어에 덧그린 색 칸
  let byHover = false;  // 마우스로 연 것만 벗어날 때 닫는다
  let openTimer = null;
  let closeTimer = null;
  let hoverKey = '';

  const isTouch = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

  const _lang = () => App.I18N.currentStudyLang || 'en';

  function usable() {
    if (!App.State.getSetting('dictBubble')) return false;
    if (!C.DICT_URLS[_lang()]) return false;
    if (App.State.getCurrentMode() === 'quiz') return false;
    return !(App.State.getSetting('readingMode') === 'kor-eng-type' && App.State.getIsRunning());
  }

  function _skip(node) {
    const el = node && node.parentElement;
    return !el || !card.contains(el) || !!el.closest('a, button, rt, .card-role-tag');
  }

  // 카드 글자 덩어리 { text, parts }. 루비를 씌우면 원래 텍스트 노드 하나가 여러 노드가 되는데, 이어 붙여야 단어가 잡힌다.
  function _runs() {
    const runs = [];
    const byBox = new Map();
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (_skip(node)) continue;
      const box = node.parentElement.closest('.pinyin-rubied');
      let run = byBox.get(box);
      if (!run) {
        run = { text: '', parts: [] };
        runs.push(run);
        if (box) byBox.set(box, run);
      }
      run.parts.push({ node, at: run.text.length });
      run.text += node.data;
    }
    return runs;
  }

  // 카드에 보이는 단어를 문장 순서대로. 구간(/) 칩처럼 글자 조각이 나뉘어 있어도 한 목록이 된다.
  function _cardWords(runs = _runs()) {
    const out = [];
    for (const run of runs) {
      for (const r of C.words(run.text, _lang())) out.push({ word: run.text.slice(r.start, r.end), lemma: r.lemma || '', run, range: r });
    }
    return out;
  }

  // 화면 좌표에 있는 단어. 글자 위치 API는 여백을 눌러도 가장 가까운 글자를 돌려주므로 단어 사각형 안인지 다시 본다.
  function _wordFromPoint(x, y) {
    let node = null, offset = 0;
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      if (r) { node = r.startContainer; offset = r.startOffset; }
    } else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) { node = p.offsetNode; offset = p.offset; }
    }
    if (!node || node.nodeType !== 3 || _skip(node)) return null;
    const runs = _runs();
    const run = runs.find((u) => u.parts.some((p) => p.node === node));
    if (!run) return null;
    offset += run.parts.find((p) => p.node === node).at;
    // 글자 오른쪽 절반을 누르면 offset이 다음 칸이라 한 칸 앞도 본다.
    for (const at of [offset, offset - 1]) {
      const range = C.wordAt(run.text, at, _lang());
      if (!range) continue;
      const rect = _rectOf(run, range);
      if (x < rect.left - 2 || x > rect.right + 2 || y < rect.top - 2 || y > rect.bottom + 2) continue;
      const list = _cardWords(runs);
      const index = list.findIndex((w) => w.run === run && w.range.start === range.start);
      return { words: list.map((w) => w.word), lemmas: list.map((w) => w.lemma), picked: [index], text: '', anchor: rect };
    }
    return null;
  }

  // 노드마다 재어 합친다 — 여러 <ruby>에 걸친 Range 하나로 재면 위의 병음까지 사각형에 들어간다.
  function _rectOf(run, range) {
    const rects = [];
    for (const p of run.parts) {
      const start = Math.max(0, range.start - p.at);
      const end = Math.min(p.node.length, range.end - p.at);
      if (start >= end) continue;
      const r = document.createRange();
      r.setStart(p.node, start);
      r.setEnd(p.node, end);
      rects.push(r.getBoundingClientRect());
    }
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.right));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  function _selected() {
    const sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !card.contains(sel.anchorNode) || !card.contains(sel.focusNode)) return null;
    const range = sel.getRangeAt(0);
    const copy = range.cloneContents();
    const readings = copy.querySelectorAll('rt');
    readings.forEach((rt) => rt.remove());
    const text = (readings.length ? copy.textContent : sel.toString()).replace(/\s+/g, ' ').trim();
    if (!/\p{L}/u.test(text)) return null;
    return { words: [], picked: [], text, anchor: range.getBoundingClientRect() };
  }

  const _query = (p) => (p.picked.length ? C.query(p.words, p.lemmas, p.picked, _lang()) : p.text);
  const _surface = (p) => (p.picked.length === 1 ? p.words[p.picked[0]] : '');
  const _sameCard = (a, b) => a.words.join('\n') === b.words.join('\n');

  function _unmark() {
    marks.forEach((m) => m.remove());
    marks = [];
  }

  // 색은 카드 DOM을 건드리지 않고 위에 덧그린다. 카드가 다시 그려져 그 자리의 단어가 달라졌으면 칠하지 않는다.
  function _mark() {
    _unmark();
    if (!box || !pick.picked.length) return;
    const list = _cardWords();
    pick.picked.forEach((i) => {
      if (!list[i] || list[i].word !== pick.words[i]) return;
      const r = _rectOf(list[i].run, list[i].range);
      const m = App.DOM.h('div', { class: 'dict-bubble-mark', 'aria-hidden': 'true' });
      m.style.left = r.left + 'px';
      m.style.top = r.top + 'px';
      m.style.width = r.width + 'px';
      m.style.height = r.height + 'px';
      document.body.appendChild(m);
      marks.push(m);
    });
  }

  function _cancelTimers() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    openTimer = closeTimer = null;
  }

  function close() {
    _cancelTimers();
    hoverKey = '';
    if (!box) return false;
    box.remove();
    box = null;
    pick = null;
    picking = false;
    _unmark();
    document.body.classList.remove('dict-side-open', 'dict-bottom-open');
    return true;
  }

  function _closeSoon() {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    hoverKey = '';
    if (box && byHover) closeTimer = setTimeout(close, LEAVE_MS);
  }

  function _button(label, name, onClick) {
    return App.DOM.h('button', { type: 'button', class: 'dict-bubble-btn', 'aria-label': name, title: name, onclick: onClick }, label);
  }

  // 고른 단어에서 앞·뒤 단어 하나로 옮긴다. 창 위치는 그대로라 같은 버튼을 이어서 누를 수 있다.
  function _move(dir) {
    if (!pick.picked.length) return;
    const next = (dir < 0 ? Math.min(...pick.picked) : Math.max(...pick.picked)) + dir;
    if (next < 0 || next >= pick.words.length) return;
    picking = false;
    byHover = false;   // 다시 그리는 동안 마우스가 벗어난 것처럼 보여도 닫히지 않게
    _render({ ...pick, picked: [next] });
  }

  function _togglePicking() {
    picking = !picking;
    byHover = false;
    _render(pick);
  }

  // 가리는 높이만 바꾼다 — 사전을 다시 불러오지 않는다.
  function _shift(delta) {
    const saved = App.State.getSetting('dictBubbleCrop');
    const lang = _lang();
    App.State.setSetting('dictBubbleCrop', { ...saved, [lang]: C.cropFor(saved, lang, delta) });
    byHover = false;
    _place();
  }

  function _render(next) {
    pick = next;
    const query = _query(pick);
    const url = C.DICT_URLS[_lang()] + encodeURIComponent(query);
    if (!box) {
      box = App.DOM.h('div', { class: 'dict-bubble', role: 'dialog', 'aria-label': App.I18N.pick('사전', 'Dictionary') });
      box.addEventListener('pointerenter', () => clearTimeout(closeTimer));
      box.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') _closeSoon(); });
      document.body.appendChild(box);
    }
    const idiom = _button(App.I18N.pick('숙어', 'Idiom'), App.I18N.pick('숙어 모드: 단어를 눌러 담기', 'Idiom mode: tap words to combine'), _togglePicking);
    idiom.setAttribute('aria-pressed', picking ? 'true' : 'false');
    // iframe은 src를 바꾸지 않고 새로 만든다 — src 교체는 방문 기록에 쌓여 뒤로 버튼을 먹는다.
    App.DOM.setChildren(box,
      App.DOM.h('div', { class: 'dict-bubble-head' },
        App.DOM.h('span', { class: 'dict-bubble-query' }, _surface(pick) && _surface(pick) !== query ? _surface(pick) + ' → ' + query : query),
        _button('◀', App.I18N.pick('앞 단어', 'Previous word'), () => _move(-1)),
        _button('▶', App.I18N.pick('뒤 단어', 'Next word'), () => _move(1)),
        idiom,
        _button('▲', App.I18N.pick('사전 화면 올리기', 'Scroll dictionary up'), () => _shift(C.CROP_STEP)),
        _button('▼', App.I18N.pick('사전 화면 내리기', 'Scroll dictionary down'), () => _shift(-C.CROP_STEP)),
        App.DOM.h('a', { class: 'dict-bubble-btn', href: url, target: '_blank', rel: 'noopener noreferrer', title: App.I18N.pick('새 창에서 보기', 'Open in new tab') }, '↗'),
        _button('✕', App.I18N.pick('닫기', 'Close'), close)),
      App.DOM.h('div', { class: 'dict-bubble-view' },
        App.DOM.h('iframe', { src: url, title: App.I18N.pick('사전', 'Dictionary') })));
    _place();
  }

  function _place() {
    if (!box) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const L = C.layout(vw, vh, isTouch());
    box.className = 'dict-bubble dict-bubble-' + L.kind;
    box.style.width = L.width + 'px';
    box.style.height = L.height + 'px';
    box.querySelector('.dict-bubble-head').style.height = L.head + 'px';
    const frame = box.querySelector('iframe');
    const crop = C.cropFor(App.State.getSetting('dictBubbleCrop'), _lang(), 0);
    frame.style.height = 'calc(100% + ' + crop + 'px)';
    frame.style.marginTop = -crop + 'px';
    document.body.classList.toggle('dict-side-open', L.kind === 'side');
    document.body.style.setProperty('--dict-side-w', L.width + 'px');
    const wasBottom = document.body.classList.contains('dict-bottom-open');
    document.body.classList.toggle('dict-bottom-open', L.kind === 'bottom');
    document.body.style.setProperty('--dict-bottom-h', L.height + 'px');
    // 아래쪽 창이 문장을 덮지 않게 카드 글자를 위로 올리고 카드를 화면 위로 끌어온다.
    if (L.kind === 'bottom' && !wasBottom) {
        const header = document.querySelector('.header');   // 붙어 있는 헤더가 첫 줄을 가리지 않게 그 아래에 맞춘다(풀스크린에선 0)
        window.scrollBy(0, card.getBoundingClientRect().top - (header ? header.getBoundingClientRect().height : 0) - 8);
    }
    if (L.kind === 'float') {
      const keep = picking ? card.getBoundingClientRect() : pick.anchor;   // 숙어 모드는 다음에 누를 단어를 안 가리게 문장 밖에 둔다
      const below = keep.bottom + 8;
      const top = below + L.height <= vh ? below : Math.max(6, keep.top - L.height - 8);
      box.style.top = top + 'px';
      box.style.left = Math.max(6, Math.min(pick.anchor.left - 20, vw - L.width - 6)) + 'px';
    } else {
      box.style.top = (vh - L.height) + 'px';
      box.style.left = (vw - L.width) + 'px';
    }
    _mark();
  }

  function _open(p, hover) {
    _cancelTimers();
    byHover = hover;
    if (box && _query(pick) === _query(p) && _sameCard(pick, p)) return;
    _render(p);
  }

  card.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons || picking || !usable()) return;
    const p = _wordFromPoint(e.clientX, e.clientY);
    if (!p) { if (hoverKey) _closeSoon(); return; }
    const key = p.picked[0] + ':' + _query(p);
    clearTimeout(closeTimer);
    if (key === hoverKey) return;
    hoverKey = key;
    clearTimeout(openTimer);
    openTimer = setTimeout(() => _open(p, true), HOVER_MS);
  });
  card.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') _closeSoon(); });

  let lastClick = { at: 0, query: '' };
  let down = null;
  card.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
  card.addEventListener('click', (e) => {
    if (!usable() || e.target.closest('a, button')) return;
    // 끌었을 때만 고른 글자를 쓴다 — 앞서 남은 선택이 새로 누른 단어를 가로채지 않게.
    const dragged = !!down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8;
    const p = (dragged && _selected()) || _wordFromPoint(e.clientX, e.clientY);
    if (!p) return;
    if (picking && p.picked.length) {
      // 숙어 모드는 단어를 빠르게 이어 누르므로 기다리지 않는다. 다른 카드로 넘어갔으면 새로 담기 시작한다.
      const picked = _sameCard(pick, p) ? C.togglePick(pick.picked, p.picked[0]) : p.picked;
      _cancelTimers();
      _render({ ...p, picked });
      return;
    }
    const now = Date.now();
    const query = _query(p);
    const double = now - lastClick.at < DOUBLE_TAP_MS && query === lastClick.query;
    lastClick = { at: now, query };
    _cancelTimers();
    if (double) return;   // 더블탭은 "외웠음" 표시(js/fullscreen_modebar.js) — 말풍선을 열지 않는다.
    const hover = !isTouch();
    openTimer = setTimeout(() => {
      // 자동 재생 중에 읽으려고 눌렀으면 카드가 넘어가지 않게 멈춘다.
      if (App.State.getIsRunning()) App.Engine.stopApp();
      _open(p, hover);
    }, DOUBLE_TAP_MS);
  });

  document.addEventListener('pointerdown', (e) => {
    // 숙어 모드에서 단어 옆 카드 여백을 빗맞혀도 담은 것이 날아가지 않게 카드 전체는 안쪽으로 본다.
    const inside = picking ? card.closest('.flash-card') : card;
    if (box && !box.contains(e.target) && !inside.contains(e.target)) close();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && close()) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  window.addEventListener('resize', _place);
  window.addEventListener('scroll', _mark, { capture: true, passive: true });
  new MutationObserver(() => { if (box) _mark(); }).observe(card, { childList: true, subtree: true });
  App.State.on('setting:changed', (d) => { if (d && d.key === 'dictBubble' && !App.State.getSetting('dictBubble')) close(); });

  App.DictBubble = { close, isPicking: () => picking };
})();
