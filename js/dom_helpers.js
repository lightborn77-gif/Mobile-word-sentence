/* =========================================================
 * DOM 만들기 헬퍼 — HTML 문자열 조립 대신 노드를 직접 만든다.
 * - 문자열 자식은 항상 텍스트 노드가 되므로 사용자 글을 escapeHtml로 감쌀 필요가 없다.
 * - replaceChildren이 없으면 textContent=''+append로 대신한다.
 * ========================================================= */
(function () {
'use strict';

function _append(el, child) {
  if (child === null || child === undefined || child === false || child === true) return;
  if (Array.isArray(child)) { child.forEach(function (c) { _append(el, c); }); return; }
  el.appendChild(child && child.nodeType ? child : document.createTextNode(String(child)));
}

// h('button', { class: 'quiz-btn', dataset: { quizIndex: 1 }, onclick: fn }, '글자', childNode)
// props: class/className, style(문자열 또는 객체), dataset(객체), on*(함수 → 리스너), 그 밖에는 속성으로(null·false는 생략).
function h(tag, props) {
  const el = document.createElement(tag);
  if (props) {
    Object.keys(props).forEach(function (k) {
      const v = props[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class' || k === 'className') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.keys(v).forEach(function (d) { el.dataset[d] = v[d]; });
      else if (k.indexOf('on') === 0 && typeof v === 'function') el[k.toLowerCase()] = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
  }
  for (let i = 2; i < arguments.length; i++) _append(el, arguments[i]);
  return el;
}

// setChildren(el, 노드/문자열/배열…): 안의 내용을 통째로 바꾼다(배열은 펼쳐서 넣는다).
function setChildren(el) {
  const frag = document.createDocumentFragment();
  for (let i = 1; i < arguments.length; i++) _append(frag, arguments[i]);
  if (typeof el.replaceChildren === 'function') { el.replaceChildren(frag); return; }
  el.textContent = '';
  el.appendChild(frag);
}

window.App.DOM = { h: h, setChildren: setChildren };
})();
