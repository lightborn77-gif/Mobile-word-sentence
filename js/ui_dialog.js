/* =========================================================
 * ui_dialog.js — 버튼을 고르는 앱 안의 확인 창 (App.UI.ask)
 * - 브라우저 confirm()은 [확인][취소] 두 개뿐이라 3지선다를 못 묻고, 글자도 앱 언어와 따로 논다.
 *   그래서 고른 버튼의 id를 돌려주는 Promise 창을 직접 그린다. 예/아니오만 묻는 자리는 confirmAction이 대신한다.
 * - 뒤로 가기·Esc·바깥 누르기는 모두 cancelId(취소)로 닫는다. 뒤로 버튼(back_guard.js)은 열린 .popup-overlay를
 *   바깥 터치처럼 닫으므로 이 창도 따로 연결하지 않아도 같은 길로 닫힌다.
 * - 이미 열려 있을 때 또 부르면 겹쳐 열지 않고 앞 창이 닫힌 뒤 차례로 연다(각 호출은 자기 창의 답만 받는다).
 * - 테스트가 답을 대신 줄 수 있도록 부르는 쪽은 항상 App.UI.ask(...)로 부른다(미리 꺼내 두지 않는다).
 * - 글자를 받는 askText는 같은 창에 입력칸 하나를 얹은 것이다. 브라우저 prompt()와 같은 약속(취소면 null)으로 돌려줘서
 *   부르는 쪽을 거의 그대로 둘 수 있고, validate가 오류 문구를 주면 창을 닫지 않고 그 자리에서 보여 준다.
 * ========================================================= */
(function () {
  'use strict';

  const App = window.App = window.App || {};
  App.UI = App.UI || {};

  let _tail = Promise.resolve();   // 앞선 호출이 끝나야 다음 창을 연다
  let _seq = 0;

  function _show(opts) {
    return new Promise((resolve) => {
      const buttons = Array.isArray(opts.buttons) ? opts.buttons : [];
      const cancelId = opts.cancelId === undefined ? null : opts.cancelId;
      const textOpts = opts.text || null;   // askText가 넘기는 입력칸 설정
      if (buttons.length === 0) { resolve(cancelId); return; }

      const n = ++_seq;
      const prevFocus = document.activeElement;
      const overlay = document.createElement('div');
      overlay.className = 'popup-overlay show';
      overlay.dataset.askDialog = '1';
      const panel = document.createElement('div');
      panel.className = 'popup';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');

      if (opts.title) {
        const title = document.createElement('div');
        title.className = 'popup-title';
        title.id = 'askDialogTitle' + n;
        title.textContent = opts.title;
        panel.setAttribute('aria-labelledby', title.id);
        panel.appendChild(title);
      }
      if (opts.message) {
        const msg = document.createElement('div');
        msg.className = 'setting-hint ask-dialog-message';
        msg.textContent = opts.message;
        panel.appendChild(msg);
      }

      let inputEl = null, errEl = null;
      if (textOpts) {
        inputEl = document.createElement('input');
        inputEl.type = 'text';
        inputEl.className = 'ask-dialog-input';
        inputEl.value = textOpts.defaultValue == null ? '' : String(textOpts.defaultValue);
        inputEl.setAttribute('autocomplete', 'off');
        inputEl.setAttribute('autocapitalize', 'off');
        inputEl.setAttribute('spellcheck', 'false');
        if (opts.title) inputEl.setAttribute('aria-labelledby', 'askDialogTitle' + n);
        else if (opts.message) inputEl.setAttribute('aria-label', String(opts.message).slice(0, 80));
        panel.appendChild(inputEl);
        errEl = document.createElement('div');
        errEl.className = 'ask-dialog-error';
        errEl.setAttribute('role', 'alert');
        errEl.hidden = true;
        panel.appendChild(errEl);
      }

      const col = document.createElement('div');
      col.className = 'ask-dialog-buttons';
      const btnEls = buttons.map((b) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'option-btn' + (b.primary ? ' active' : '');
        el.dataset.askId = String(b.id);
        el.textContent = b.label;
        col.appendChild(el);
        return el;
      });
      panel.appendChild(col);
      overlay.appendChild(panel);

      let done = false;
      // 입력 창의 [확인]: validate가 오류 문구를 주면 닫지 않고 보여 준다. 통과하면 입력한 글자를 그대로 돌려준다.
      function submitText() {
        const v = inputEl.value;
        const err = typeof textOpts.validate === 'function' ? textOpts.validate(v) : '';
        if (err) {
          errEl.textContent = String(err);
          errEl.hidden = false;
          inputEl.focus();
          return;
        }
        finish(v);
      }
      function finish(id) {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        overlay.remove();
        try { if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true }); } catch { /* 포커스 복원 실패는 무시 */ }
        resolve(id);
      }

      // 열려 있는 동안 키는 이 창만 받는다(뒤의 학습 단축키가 반응하면 안 된다). Enter/Space는 버튼의 기본 동작이 처리한다.
      function onKey(e) {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); finish(cancelId); return; }
        if (inputEl && e.key === 'Enter' && document.activeElement === inputEl && !e.isComposing) { e.preventDefault(); submitText(); return; }
        if (e.key === 'Tab') {
          e.preventDefault();
          const order = inputEl ? [inputEl, ...btnEls] : btnEls;
          const i = order.indexOf(document.activeElement);
          const next = e.shiftKey ? (i <= 0 ? order.length - 1 : i - 1) : (i + 1) % order.length;
          order[next].focus();
        }
      }

      btnEls.forEach((el, i) => el.addEventListener('click', () => {
        if (textOpts && buttons[i].id === 'ok') submitText(); else finish(buttons[i].id);
      }));
      if (inputEl) inputEl.addEventListener('input', () => { errEl.hidden = true; });
      overlay.addEventListener('click', (e) => { if (e.target === overlay) finish(cancelId); });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(overlay);
      const first = inputEl || btnEls[0];
      try { first.focus({ preventScroll: true }); } catch { first.focus(); }
      if (inputEl) { try { inputEl.select(); } catch { /* 선택 실패는 무시 */ } }
    });
  }

  function _enqueue(opts) {
    const p = _tail.then(() => _show(opts));
    _tail = p.then(() => {}, () => {});
    return p;
  }

  /**
   * App.UI.ask({ title, message, buttons: [{ id, label, primary? }], cancelId }) → Promise<고른 버튼의 id>
   * 뒤로 가기·Esc·바깥 누르기는 cancelId(없으면 null)를 돌려준다.
   */
  App.UI.ask = function ask(opts) {
    return _enqueue(opts || {});
  };

  /**
   * App.UI.notify(message) → Promise<void>. 알림창(alert) 자리에 쓰는 [확인] 하나짜리 앱 창.
   * 브라우저 alert는 머리글("이 페이지의 내용")과 [확인] 글자를 브라우저 언어로 그려서 영어 UI에서도 한글이 섞인다.
   */
  App.UI.notify = function notify(message) {
    return _enqueue({
      message: String(message == null ? '' : message),
      buttons: [{ id: 'ok', label: App.I18N.pick('확인', 'OK'), primary: true }],
      cancelId: 'ok'
    }).then(() => {});
  };

  /**
   * App.UI.confirmAction(message, { title, okLabel, cancelLabel }) → Promise<boolean>
   * 브라우저 confirm() 자리. 확인 버튼에 동작 이름("삭제", "덮어쓰기")을 달아 무엇을 누르는지 버튼만 봐도 알게 한다.
   * 취소·뒤로 가기·Esc·바깥 누르기는 false — confirm()의 취소와 같은 약속이라 부르는 쪽 if문 모양을 그대로 둘 수 있다.
   */
  App.UI.confirmAction = function confirmAction(message, opts) {
    const o = opts || {};
    return _enqueue({
      title: o.title,
      message: String(message == null ? '' : message),
      buttons: [
        { id: 'ok', label: o.okLabel || App.I18N.pick('확인', 'OK'), primary: true },
        { id: 'cancel', label: o.cancelLabel || App.I18N.pick('취소', 'Cancel') }
      ],
      cancelId: 'cancel'
    }).then((r) => r === 'ok');
  };

  /**
   * App.UI.askText({ title, message, defaultValue, validate? }) → Promise<입력한 글자 | null>
   * 취소(버튼·뒤로 가기·Esc·바깥 누르기)는 null — 브라우저 prompt()와 같은 약속이다.
   * validate(글자)가 비어 있지 않은 문구를 돌려주면 창 안에 그 문구를 보이고 닫지 않는다.
   */
  App.UI.askText = function askText(opts) {
    const o = opts || {};
    const CANCELED = {};   // 사용자가 입력한 글자와 절대 겹치지 않는 취소 표지(글자 'cancel'을 쳐도 취소로 오해하지 않게)
    return _enqueue({
      title: o.title,
      message: o.message,
      text: { defaultValue: o.defaultValue, validate: o.validate },
      buttons: [
        { id: 'ok', label: App.I18N.pick('확인', 'OK'), primary: true },
        { id: CANCELED, label: App.I18N.pick('취소', 'Cancel') }
      ],
      cancelId: CANCELED
    }).then((r) => (r === CANCELED ? null : r));
  };
})();
