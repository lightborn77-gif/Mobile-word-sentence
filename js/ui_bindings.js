/* =========================================================
 * UI Bindings (event wiring)
 * - 모든 버튼/칩은 data-bind 속성으로 이 파일에서 addEventListener로 연결한다(index.html에 inline onclick 없음).
 *   동적으로 그리는 버튼(js/dialog_review.js의 dialog-jump-item, js/report_modal.js의 report-filter-btn·
 *   retryWrongQuizBtn)도 data-bind + 컨테이너 위임이고, speaker-btn은 data-word 속성으로 같은 컨테이너에서 위임한다. 컨테이너는 정적이고 안쪽만 다시 그려지므로
 *   위임 리스너는 이 파일이 아니라 각 렌더 코드와 같은 파일에서 IIFE로 한 번만 건다.
 * - select/input도 onchange·oninput 대신 data-change / data-input(bindDeclarativeInputs)을 쓰고,
 *   값 하나로 표현이 안 되는 restoreInput / ttsRate·ttsPitch는 전용 바인딩(bindRestoreInputChange /
 *   bindTTSSliderValueDisplays)으로 처리한다(속도 직접입력·퀴즈 목표/분할/OX 입력칸은 bindMobileControlChips에서 직접 건다).
 * - 단축키(keydown 라우터와 키별 핸들러)는 js/ui_keyboard.js에 있다.
 * ========================================================= */
(function () {
'use strict';

function initUIBindings() {
  // Keep idempotent.
  const root = document.documentElement;
  if (root.getAttribute('data-ui-bound') === '1') return;
  root.setAttribute('data-ui-bound', '1');

  bindMobileHeaderButtons();
  bindMobileModeTabs();
  bindMobilePopupOpeners();
  bindMobilePopupClosers();
  bindMobileControlChips();
  bindSavedListsUI();
  App.UI.bindKeyRoutes();   // 단축키 — js/ui_keyboard.js
  bindDeclarativeInputs();
  bindRestoreInputChange();
  bindTTSSliderValueDisplays();
  bindCheckboxAccessibility();
  bindChipAccessibility();

  // 범위 입력칸에서 Enter = 적용(applyRange). 버튼과 같이 runAction을 거쳐 실패하면 알린다.
  const start = document.getElementById('startIdx');
  const end = document.getElementById('endIdx');
  const onKey = (e) => {
    if (e.key === 'Enter') runAction('enter:apply-range', () => App.UI.applyRange());
  };
  if (start) start.addEventListener('keydown', onKey);
  if (end) end.addEventListener('keydown', onKey);
}

document.addEventListener('DOMContentLoaded', () => {
  try { initUIBindings(); } catch (e) { console.warn('[ui_bindings.js]', e); }

  // 헤더 🔇() 버튼 초기 상태 동기화 (Storage.ready 이전 조기 표시 —
  // 실제 저장값 복원은 js/settings_restore_mobile.js의 _reapplySettings()에서 다시 이뤄짐)
  try {
    if (typeof App.Paren.updateTTSSkipParenBtn === 'function') App.Paren.updateTTSSkipParenBtn();
  } catch (e) { console.warn('[ui_bindings.js]', e); }
});

// 사용자 동작의 실패를 콘솔에만 남기면 "눌렀는데 아무 일도 없다"로만 보여 실패인 줄 모른다(백업 실패가 그렇게 묻혔다).
// 연달아 실패해도 토스트가 쌓이지 않게 몇 초에 한 번만 띄운다.
const ACTION_TOAST_GAP_MS = 3000;
let _lastActionToastAt = 0;
function reportActionError(tag, err) {
  console.warn('[ui_bindings.js] ' + tag, err);
  const now = Date.now();
  if (now - _lastActionToastAt < ACTION_TOAST_GAP_MS) return;
  _lastActionToastAt = now;
  if (App.UI.showToast) App.UI.showToast(App.I18N.pick('문제가 생겨 이 동작을 마치지 못했어요.', 'Something went wrong, so this action did not finish.'), 4000);
}

// 핸들러가 Promise를 돌려주면 그 거부도 같은 길로 보낸다.
function runAction(tag, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') r.then(null, (err) => reportActionError(tag, err));
  } catch (err) { reportActionError(tag, err); }
}

// 핸들러가 Promise를 돌려주지 않는 async 호출(예: `() => { App.UI.backupAllData(); }`)의 실패는 여기서만 잡힌다.
// AbortError는 재생 중단·창 닫기처럼 사용자가 그만둔 것이라 알리지 않는다.
window.addEventListener('unhandledrejection', (e) => {
  if (e.reason && e.reason.name === 'AbortError') return;
  reportActionError('unhandledrejection', e.reason);
});

// runAction을 안 거치고 직접 단 리스너(PDF·병음·한자 화면, 설정 입력칸 등)의 동기 예외도 무반응으로 묻히지 않게 같은 길로 알린다.
// 다른 출처 스크립트(CDN·확장 프로그램)의 오류는 내용 없이(e.error 없음) 와서 앱 일인지 알 수 없으니 알리지 않는다.
window.addEventListener('error', (e) => {
  if (!e.error) return;
  reportActionError('uncaught', e.error);
});

// select/input의 change/input 이벤트를 선언적으로 연결한다(inline onchange/oninput 대신).
// data-change="fnName" / data-input="fnName" 속성을 붙이고, 인자가 필요하면
// data-arg="값"을 추가로 붙인다(data-arg가 없으면 el.value를 넘긴다 — 이 두 형태면 충분하다).
function bindDeclarativeInputs() {
  const wire = (attr, evt, flag) => {
    document.querySelectorAll('[' + attr + ']').forEach((el) => {
      if (el.dataset[flag] === '1') return;
      el.dataset[flag] = '1';
      const fnName = el.getAttribute(attr);
      el.addEventListener(evt, () => {
        // 독해/영작 설정 핸들러(updateReadingMode 등)는 App.Reading에, 언어 전환(changeStudyLanguage)은 App.I18N에 있다.
        const fn = window.App.UI[fnName] || window.App.Reading[fnName] || window.App.I18N[fnName];
        if (typeof fn !== 'function') return;
        runAction(fnName, () => (el.hasAttribute('data-arg') ? fn(el.getAttribute('data-arg')) : fn(el.value)));
      });
    });
  };
  wire('data-change', 'change', 'boundChange');
  wire('data-input', 'input', 'boundInput');
}

// restoreInput은 restoreAllData(엘리먼트)처럼 인자가 엘리먼트 자체라
// bindDeclarativeInputs()의 "값 하나 전달" 패턴으로 못 다룬다. 전용 바인딩.
function bindRestoreInputChange() {
  const restoreInput = document.getElementById('restoreInput');
  if (restoreInput && restoreInput.dataset.boundChange !== '1') {
    restoreInput.dataset.boundChange = '1';
    restoreInput.addEventListener('change', (e) => {
      runAction('restoreAllData', () => App.UI.restoreAllData(e.currentTarget));
    });
  }
}

// ttsRate / ttsPitch 슬라이더 값을 옆 숫자 표시(ttsRateValue / ttsPitchValue)에 보여준다.
// data-input 패턴(전역 함수 호출)으로 표현할 수 없어 전용 바인딩을 둔다.
function bindTTSSliderValueDisplays() {
  [['ttsRate', 'ttsRateValue'], ['ttsPitch', 'ttsPitchValue']].forEach(([src, dst]) => {
    const el = document.getElementById(src), out = document.getElementById(dst);
    if (!el || !out || el.dataset.boundInput === '1') return;
    el.dataset.boundInput = '1';
    el.addEventListener('input', () => { out.textContent = el.value; });
  });
}

// 핸들러가 던져도 다른 버튼에 영향이 없도록 여기서 한 번만 감싼다(핸들러마다 try/catch를 따로 두지 않는다).
// 실패는 reportActionError가 토스트로 알린다.
function bindClick(selector, handler) {
  document.querySelectorAll(selector).forEach((el) => {
    if (el.dataset.boundClick === '1') return;
    el.dataset.boundClick = '1';
    el.addEventListener('click', (e) => {
      runAction(selector, () => handler(e));
    });
  });
}

// 커스텀 체크박스(.checkbox-item div + 내부 .checkbox 아이콘)는 실제 <input type="checkbox">가 아니라 기본적으로
// 포커스도 안 되고 스크린리더에도 체크박스로 안 읽힌다. role/tabindex/aria-checked를 부여한다.
// 상태 변경은 ui_handlers.js/settings_persist.js/settings_restore_mobile.js/reading_playback.js 여러 곳에서 내부
// .checkbox에 classList.toggle('checked', …)로 직접 이뤄지므로, 호출부를 다 고치는 대신 MutationObserver로 그 class
// 변화를 감시해 aria-checked를 맞춘다.
function bindCheckboxAccessibility() {
  document.querySelectorAll('.checkbox-item').forEach((item) => {
    if (item.dataset.a11yBound === '1') return;
    item.dataset.a11yBound = '1';
    item.setAttribute('role', 'checkbox');
    if (!item.hasAttribute('tabindex')) item.setAttribute('tabindex', '0');

    const inner = item.querySelector('.checkbox');
    const syncChecked = () => {
      item.setAttribute('aria-checked', (inner && inner.classList.contains('checked')) ? 'true' : 'false');
    };
    syncChecked();
    if (inner) {
      new MutationObserver(syncChecked).observe(inner, { attributes: true, attributeFilter: ['class'] });
    }

    item.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Spacebar' || e.key === 'Enter') {
        e.preventDefault();
        item.click();
      }
    });
  });
}

// 컨트롤 바 칩(.control-chip div)을 키보드·스크린리더에서도 버튼으로 쓰게 한다.
function bindChipAccessibility() {
  document.querySelectorAll('.control-chip[data-bind]').forEach((chip) => {
    if (chip.dataset.a11yBound === '1') return;
    chip.dataset.a11yBound = '1';
    chip.setAttribute('role', 'button');
    chip.setAttribute('tabindex', '0');
    if (chip.id === 'studyShuffleChip') chip.setAttribute('aria-pressed', chip.classList.contains('primary') ? 'true' : 'false');

    // 마우스·터치로 누른 칩에 포커스가 남으면 다음 Space가 재생/일시정지 대신 칩을 다시 누른다.
    // 그래서 칩은 키보드로 이동해야만 포커스를 갖는다. :focus-visible로 가리지 않는 이유: 팝업을 닫으며
    // 포커스를 되돌리거나 키를 누르면 마우스로 누른 칩도 :focus-visible이 될 수 있다.
    chip.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    });

    chip.addEventListener('keydown', (e) => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();   // 단축키 라우터(js/ui_keyboard.js)까지 가면 한 번 눌러 두 동작이 난다
      if (e.repeat) return;
      chip.click();
      // 시작 칩은 누른 뒤에도 화면에 남는다. 포커스까지 남으면 다음 Enter(회화 다음 줄)·Space(일시정지)가 처음부터 다시 시작한다.
      if (/^start-/.test(chip.dataset.bind) && document.activeElement === chip) chip.blur();
    });
  });
}

// 헤더의 ⋯(더보기) 버튼으로 빠른 설정(#headerTray)을 같은 줄에서 펼치고 접는다. 펼쳐진 동안은 제목 자리를
// 쓰고(.header.tray-open), 그중 하나를 누르면 그 기능이 실행되면서 다시 접힌다. ⋯ 재클릭, 줄 밖 탭, Esc로도 접힌다.
function bindHeaderTray() {
  const more = document.getElementById('headerMoreBtn');
  const tray = document.getElementById('headerTray');
  const header = more && more.closest('.header');
  if (!more || !tray || !header || more.dataset.trayBound === '1') return;
  more.dataset.trayBound = '1';

  const setOpen = (open) => {
    tray.hidden = !open;
    header.classList.toggle('tray-open', open);
    more.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  more.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(tray.hidden);
  });
  // 줄 안 버튼은 자기 click 핸들러(토글/언어/통계 등)가 먼저 실행된 뒤(이 리스너는 그 위 document에서 받는다)
  // 접는다. 줄 밖(⋯ 제외)을 눌러도 접는다.
  document.addEventListener('click', (e) => {
    if (tray.hidden) return;
    if (more.contains(e.target)) return;
    setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !tray.hidden) { setOpen(false); more.focus(); }
  });
}

// 헤더 제목을 누르면 한 줄 메시지 입력창이 열린다. 저장된 메시지(core/js/header_message_common.js)를 "제목 대신
// 보이기"로 켜 두면 제목 자리에 그 메시지가 나온다. 새 메시지를 저장하면 이전 것은 지워지고, 비워서 저장하면 삭제된다.
function bindHeaderMessage() {
  const HM = window.App && window.App.HeaderMessage;
  const title = document.getElementById('headerTitle');
  const msgEl = title && title.querySelector('.ht-msg');
  const input = document.getElementById('headerMessageInput');
  const showChk = document.getElementById('headerMessageShow');
  const saveBtn = document.getElementById('headerMessageSave');
  if (!HM || !title || !msgEl || !input || !showChk || !saveBtn || title.dataset.msgBound === '1') return;
  title.dataset.msgBound = '1';

  const apply = () => {
    const m = HM.get();
    const on = !!(m.text && m.show);
    msgEl.textContent = on ? ' ' + m.text : '';
    title.classList.toggle('has-msg', on);
    title.title = m.text;   // 긴 메시지는 PC에서 마우스를 올리면 전체가 보인다
  };
  const open = () => {
    const m = HM.get();
    input.value = m.text;
    showChk.checked = m.text ? m.show : true;   // 처음 쓰는 메시지는 바로 보이게 켜 둔다
    App.UI.uiShowPopup('headerMessagePopup');
    setTimeout(() => { try { input.focus(); input.select(); } catch { /* 포커스 실패는 무시 */ } }, 50);
  };
  const save = () => {
    const saved = HM.save(input.value, showChk.checked);
    apply();
    App.UI.closePopup('headerMessagePopup');
    if (App.UI.showToast) App.UI.showToast(saved.text ? App.I18N.pick('📝 메시지를 저장했어요', '📝 Message saved') : App.I18N.pick('📝 메시지를 지웠어요', '📝 Message cleared'));
  };

  title.addEventListener('click', open);
  title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  });
  saveBtn.addEventListener('click', save);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
  });
  apply();
  // 저장소(IndexedDB)는 비동기로 채워지므로 준비된 뒤 저장된 메시지를 다시 반영한다.
  Promise.resolve(App.Storage && App.Storage.ready).then(apply, apply);
}

function bindMobileHeaderButtons() {
  bindHeaderTray();
  bindHeaderMessage();
  bindClick('[data-bind="toggle-study-fullscreen"]', () => { App.UI.toggleStudyFullscreen(); });
  bindClick('[data-bind="toggle-language"]', () => { App.I18N.toggleLanguage(); });
  bindClick('[data-bind="toggle-dark-mode"]', () => { App.UI.toggleDarkMode(); });
  bindClick('[data-bind="show-stats-modal"]', () => { App.UI.showStatsModal(); });
  bindClick('[data-bind="show-menu"]', () => { App.UI.showMenu(); });
  bindClick('[data-bind="toggle-tts-skip-paren"]', () => { App.Paren.toggleTTSSkipParen(); });
  bindClick('[data-bind="toggle-hide-paren"]', () => { App.Paren.toggleHideParenDisplay(); });
  bindPosTagToggle();
  bindCardExtraToggle();
  bindDictBubbleToggle();
}

// 📘 사전 말풍선 켜기/끄기 — 품사 🏷️와 같은 이유로 버튼 표시는 상태 이벤트에 붙인다.
function bindDictBubbleToggle() {
  const btn = document.getElementById('dictBubbleBtn');
  if (!btn) return;
  const sync = () => {
    const on = !!App.State.getSetting('dictBubble');
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    const t = on ? App.I18N.pick('사전 말풍선: 켜짐', 'Dictionary bubble: on') : App.I18N.pick('사전 말풍선: 꺼짐', 'Dictionary bubble: off');
    btn.title = t;
    btn.setAttribute('aria-label', t);
  };
  bindClick('[data-bind="toggle-dict-bubble"]', () => {
    App.State.setSetting('dictBubble', !App.State.getSetting('dictBubble'));
  });
  App.State.on('setting:changed', (d) => { if (d && d.key === 'dictBubble') sync(); });
  App.State.on('settings:updated', sync);
  App.UI.syncDictBubbleBtn = sync; // 언어 전환 뒤 툴팁(js/mobile_i18n_apply.js)
  sync();
}

// 🏷️ 품사 꼬리표 켜기/끄기. 값은 appSettings(showPosTag)에 저장되고, 저장값 복원·백업 복원도
// settings:updated로 오므로 버튼 표시는 상태 이벤트에 붙인다(클릭 쪽에서 직접 맞추면 복원 때 어긋난다).
function bindPosTagToggle() {
  const btn = document.getElementById('posTagBtn');
  if (!btn) return;
  const sync = () => {
    const on = !!App.State.getSetting('showPosTag');
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    const t = on ? App.I18N.pick('품사 보기: 켜짐', 'Part of speech: on') : App.I18N.pick('품사 보기: 꺼짐', 'Part of speech: off');
    btn.title = t;
    btn.setAttribute('aria-label', t);
  };
  bindClick('[data-bind="toggle-pos-tag"]', () => {
    App.State.setSetting('showPosTag', !App.State.getSetting('showPosTag'));
  });
  App.State.on('setting:changed', (d) => {
    if (d && d.key === 'showPosTag') { sync(); App.UI.updateDisplay(); }
  });
  App.State.on('settings:updated', sync);
  App.UI.syncPosTagBtn = sync; // 언어 전환 뒤 툴팁(js/mobile_i18n_apply.js)
  sync();
}

// 📝 파생어·예문 펼치기 켜기/끄기 — 품사 🏷️와 같은 이유로 버튼 표시는 상태 이벤트에 붙인다.
// 카드의 「파생어」「예문」은 updateDisplay()가 매번 새로 그리므로 #cardExtra에 위임 리스너를 한 번만 건다.
function bindCardExtraToggle() {
  const btn = document.getElementById('cardExtraBtn');
  if (btn) {
    const sync = () => {
      const on = !!App.State.getSetting('showCardExtra');
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      const t = on ? App.I18N.pick('파생어·예문 펼치기: 켜짐', 'Derivatives & examples: shown') : App.I18N.pick('파생어·예문 펼치기: 꺼짐(누르면 펼치며 읽기)', 'Derivatives & examples: folded (tap to open and read)');
      btn.title = t;
      btn.setAttribute('aria-label', t);
    };
    bindClick('[data-bind="toggle-card-extra"]', () => {
      App.State.setSetting('showCardExtra', !App.State.getSetting('showCardExtra'));
    });
    App.State.on('setting:changed', (d) => {
      if (d && d.key === 'showCardExtra') { sync(); App.UI.updateDisplay(); }
    });
    App.State.on('settings:updated', sync);
    App.UI.syncCardExtraBtn = sync;
    sync();
  }
  const extra = document.getElementById('cardExtra');
  if (extra) {
    extra.addEventListener('click', (e) => {
      const item = e.target.closest('[data-extra]');
      if (item && extra.contains(item)) runAction('card-extra', () => App.UI.openCardExtra(item.getAttribute('data-extra')));
    });
  }
}

function bindMobileControlChips() {
  bindClick('[data-bind="adjust-quiz-count-minus"]', () => { App.UI.adjustQuizCount(-5); });
  bindClick('[data-bind="adjust-quiz-count-plus"]', () => { App.UI.adjustQuizCount(5); });
  bindClick('[data-bind="start-quiz"]', () => { App.Engine.startQuizFromControl(); });
  bindClick('[data-bind="start-app"]', () => { App.Engine.startApp(); });

  // 플레이어 네비게이션
  bindClick('[data-bind="prev-word"]', () => { App.Engine.prevWord(); });
  bindClick('[data-bind="next-word"]', () => { App.Engine.nextWord(); });
  bindClick('[data-bind="toggle-mem"]', () => { App.Engine.toggleMem(); });
  bindClick('[data-bind="toggle-star"]', () => { App.Engine.toggleStar(); });
  bindClick('[data-bind="toggle-play-pause"]', () => { App.Reading.togglePlayPause(); });
  bindClick('[data-bind="show-manual-answer"]', () => { App.Reading.reveal(); });
  bindClick('[data-bind="reveal-typing-original"]', () => { App.Reading.revealTypingOriginal(); });
  bindClick('[data-bind="replay-typing-original"]', () => { App.Reading.replayTypingOriginal(); });
  bindClick('[data-bind="reset-typing-stuck"]', () => { App.Reading.typingPracticeResetStuck(); });
  bindClick('[data-bind="reset-all-typing-stuck"]', () => { App.Reading.resetAllTypingStuckCounts(); });
  bindClick('[data-bind="toggle-shadow-loop"]', () => { App.UI.toggleShadowLoopFloating(); });
  bindClick('[data-bind="finish-shadowing"]', () => { App.Engine.finishShadowing(); });

  // 범위 설정
  bindClick('[data-bind="set-range"]', (e) => {
    const btn = e.currentTarget;
    App.UI.setRange(parseInt(btn.dataset.start), parseInt(btn.dataset.end), btn);
  });
  bindClick('[data-bind="set-range-all"]', (e) => { App.UI.setRangeAll(e.currentTarget); });
  bindClick('[data-bind="apply-range"]', () => { App.UI.applyRange(); });
  bindClick('[data-bind="toggle-study-round"]', (e) => { App.UI.toggleStudyRound(e.currentTarget.dataset.setting); });

  // 원문 글자 굵기
  bindClick('[data-bind="set-word-font-weight"]', (e) => { App.UI.setWordFontWeight(e.currentTarget.dataset.weight); });

  // 속도 설정
  bindClick('[data-bind="set-speed"]', (e) => { App.UI.setSpeed(parseFloat(e.currentTarget.dataset.speed)); });

  // 속도 직접입력 적용 (버튼 클릭 + 입력창 Enter 둘 다 지원)
  bindClick('[data-bind="set-speed-custom"]', () => { App.UI.setSpeedCustom(); });
  const speedCustomInput = document.getElementById('speedCustomInput');
  if (speedCustomInput && speedCustomInput.dataset.boundKeydown !== '1') {
    speedCustomInput.dataset.boundKeydown = '1';
    speedCustomInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runAction('enter:set-speed-custom', () => App.UI.setSpeedCustom());
    });
  }

  // 퀴즈 방향
  bindClick('[data-bind="set-quiz-direction"]', (e) => { App.UI.setQuizDirection(e.currentTarget.dataset.dir); });

  // 퀴즈 답 방식(객관식/주관식) / 주관식에서 뜻이 여러 개일 때 기준
  bindClick('[data-bind="set-quiz-answer-mode"]', (e) => { App.UI.setQuizAnswerMode(e.currentTarget.dataset.mode); });
  bindClick('[data-bind="set-quiz-multi-meaning"]', (e) => { App.UI.setQuizMultiMeaning(e.currentTarget.dataset.multi); });

  // OX 퀴즈: 가짜 짝 비율 프리셋/직접 입력, 제한시간·오답 표시 시간 −/+
  bindClick('[data-bind="set-ox-fake"]', (e) => { App.UI.setOxFakeRatio(e.currentTarget.dataset.ratio); });
  bindClick('[data-bind="adjust-ox"]', (e) => { App.UI.adjustOx(e.currentTarget.dataset.key, parseFloat(e.currentTarget.dataset.delta)); });
  bindClick('[data-bind="adjust-quiz-target"]', (e) => { App.UI.adjustQuizTarget(parseFloat(e.currentTarget.dataset.delta)); });
  const quizTargetRate = document.getElementById('quizTargetRate');
  if (quizTargetRate && quizTargetRate.dataset.boundChange !== '1') {
    quizTargetRate.dataset.boundChange = '1';
    quizTargetRate.addEventListener('change', () => { App.UI.setQuizTargetRate(quizTargetRate.value); });
  }
  [['splitRoundSize', 'setSplitRoundSize'], ['splitRoundPos', 'setSplitRoundPos'], ['studyRoundSize', 'setStudyRoundSize'], ['studyRoundPos', 'setStudyRoundPos']].forEach(([id, fn]) => {
    const el = document.getElementById(id);
    if (el && el.dataset.boundChange !== '1') {
      el.dataset.boundChange = '1';
      el.addEventListener('change', () => { App.UI[fn](el.value); });
    }
  });
  const oxFakeCustom = document.getElementById('oxFakeCustom');
  if (oxFakeCustom && oxFakeCustom.dataset.boundChange !== '1') {
    oxFakeCustom.dataset.boundChange = '1';
    oxFakeCustom.addEventListener('change', () => { App.UI.setOxFakeRatio(oxFakeCustom.value); });
  }

  // 퀴즈 딜레이
  bindClick('[data-bind="set-quiz-delay"]', (e) => { App.UI.setQuizDelay(parseFloat(e.currentTarget.dataset.delay)); });

  // 퀴즈 체크박스 토글
  bindClick('[data-bind="toggle-quiz-setting"]', (e) => { App.UI.toggleQuizSetting(e.currentTarget.dataset.setting); });

  // 오답 기준일
  bindClick('[data-bind="set-wrong-days"]', (e) => { App.UI.setWrongDays(parseInt(e.currentTarget.dataset.days)); });

  // 테스트지 출력
  bindClick('[data-bind="generate-test-pdf"]', (e) => { App.UI.generateTestPDF(e.currentTarget.dataset.type); });

  // 회화 "원문 보기" 칩: 가려진 줄의 원문을 바로 공개한다(내 차례면 정답 소리도 난다)
  bindClick('[data-bind="dialog-reveal"]', () => { App.Engine.revealDialogOriginal(); });

  // 회화 대본 출력
  bindClick('[data-bind="print-dialog-script"]', () => {
    if (typeof App.UI.generateDialogScript === 'function') App.UI.generateDialogScript();
  });

  // 장문 지문 출력
  bindClick('[data-bind="generate-passage-pdf"]', (e) => {
    if (typeof App.UI.generatePassagePDF === 'function') App.UI.generatePassagePDF(e.currentTarget.dataset.type);
  });

  // 🔎 단어 검색/표식 결과로 깜박이/퀴즈 시작
  bindClick('[data-bind="start-vocab-study"]', () => {
    if (typeof window.App.UI.startVocabStudyWithResults === 'function') window.App.UI.startVocabStudyWithResults();
  });
  bindClick('[data-bind="start-vocab-quiz"]', () => {
    if (typeof window.App.UI.startVocabQuizWithResults === 'function') window.App.UI.startVocabQuizWithResults();
  });

  // 필터
  bindClick('[data-bind="toggle-filter"]', (e) => { App.UI.toggleFilter(e.currentTarget.dataset.filter); });
  bindClick('[data-bind="pos-filter"]', (e) => { App.UI.togglePosFilter(e.currentTarget.dataset.pos); });

  // 🃏 깜박이 카드 공개 방식
  bindClick('[data-bind="set-study-reveal-mode"]', (e) => { App.UI.setStudyRevealMode(e.currentTarget.dataset.mode); });
  bindClick('[data-bind="set-study-auto-read"]', (e) => { App.UI.setStudyAutoRead(e.currentTarget.dataset.mode); });

  // 🔀 깜박이 랜덤재생 토글 (js/engine_run.js → App.Engine.toggleStudyShuffle)
  bindClick('[data-bind="toggle-study-shuffle"]', () => { App.Engine.toggleStudyShuffle(); });
  // 독해/영작 모드 전용 소리 on/off (깜박이의 "자동 발음"과는 별개 설정)
  bindClick('[data-bind="toggle-reading-auto-speak"]', () => { App.Reading.toggleReadingAutoSpeak(); });

  // SRS 설정 (마스터 스위치 / 필터 체크박스)
  bindClick('[data-bind="toggle-srs-master"]', () => { App.UI.toggleMobileSrsMaster(); });
  bindClick('[data-bind="toggle-srs-filter"]', (e) => { App.UI.toggleSRSFilter(e.currentTarget.dataset.filter); });

  // SRS ease/lapse
  bindClick('[data-bind="set-ease-mode"]', (e) => { App.UI.setEaseMode(parseFloat(e.currentTarget.dataset.ease)); });
  bindClick('[data-bind="set-lapse-mode"]', (e) => { App.UI.setLapseMode(parseFloat(e.currentTarget.dataset.lapse)); });
  bindClick('[data-bind="set-srs-new-per-day"]', (e) => { App.UI.setSrsNewPerDay(parseInt(e.currentTarget.dataset.n, 10)); });
  bindClick('[data-bind="start-srs-review-quiz"]', () => { App.UI.startSrsReviewQuiz(); });

  // 메뉴 버튼
  bindClick('[data-bind="backup-all-data"]', () => { App.UI.backupAllData(); });
  bindClick('[data-bind="show-report-modal"]', () => { App.UI.showReportModal(); });
  bindClick('[data-bind="trigger-file-input"]', () => { document.getElementById('fileInput').click(); });
  bindClick('[data-bind="trigger-file-input-stop"]', (e) => { e.stopPropagation(); document.getElementById('fileInput').click(); });
  bindClick('[data-bind="trigger-pdf-input"]', () => { if (window.App.PDF && window.App.PDF.Loader) window.App.PDF.Loader.triggerPdfInput(); });
  bindClick('[data-bind="trigger-restore-input"]', () => { document.getElementById('restoreInput').click(); });

  // 모달 닫기
  bindClick('[data-bind="close-modal"]', (e) => { App.UI.closeModal(e.currentTarget.dataset.modal); });

  // 풀스크린 모드버튼 (fs-modebtn)
  bindClick('[data-bind="fs-select-mode"]', (e) => {
    App.Engine.selectMode(e.currentTarget.dataset.mode);
  });
}

function bindMobileModeTabs() {
  bindClick('.mode-btn[data-mode]', (e) => {
    const btn = e.currentTarget;
    const mode = btn.getAttribute('data-mode');
    if (!mode) return;
    App.Engine.selectMode(mode, e, btn);
  });
}

function bindMobilePopupOpeners() {
  const openers = {
    'show-range-popup': 'showRangePopup',
    'show-speed-popup': 'showSpeedPopup',
    'show-size-popup': 'showSizePopup',
    'show-reading-popup': 'showReadingPopup',
    'show-filter-popup': 'showFilterPopup',
    'show-quiz-settings-popup': 'showQuizSettingsPopup',
    'show-srs-settings-popup': 'showSRSSettingsPopup',
    'show-dialog-settings-popup': 'showDialogSettingsPopup',
    'show-tts-settings-popup': 'showTTSSettingsPopup',
    'show-dialog-jump-popup': 'showDialogJumpPopup',
    'show-vocab-search': 'showVocabSearchPopup'
  };

  Object.keys(openers).forEach((key) => {
    bindClick(`[data-bind="${key}"]`, () => {
      const fn = window.App.UI[openers[key]];
      if (typeof fn === 'function') fn();
    });
  });
}

function bindMobilePopupClosers() {
  bindClick('[data-close-popup]', (e) => {
    const id = e.currentTarget.getAttribute('data-close-popup');
    if (!id) return;
    App.UI.closePopup(id);
  });

  bindClick('[data-close-modal]', (e) => {
    const id = e.currentTarget.getAttribute('data-close-modal');
    if (!id) return;
    App.UI.closeModal(id);
  });

  bindClick('[data-overlay-close]', (e) => {
    const overlay = e.currentTarget;
    const id = overlay.getAttribute('data-overlay-close');
    if (!id || e.target !== overlay) return;
    App.UI.closePopup(id);
  });

  bindClick('[data-overlay-close-modal]', (e) => {
    const overlay = e.currentTarget;
    const id = overlay.getAttribute('data-overlay-close-modal');
    if (!id || e.target !== overlay) return;
    App.UI.closeModal(id);
  });
}

/**
 * bindSavedListsUI()
 * "현재 리스트 저장" 버튼은 정적 요소라 bindClick으로 충분하지만, 저장된 리스트 목록(savedListsContainer 내부)은
 * renderSavedListsUI()가 매번 innerHTML로 새로 그리는 동적 요소라 bindClick(querySelectorAll 1회성)으로 못 잡는다.
 * 그래서 컨테이너에 이벤트 위임으로 리스너를 한 번만 걸고, 클릭된 요소의 data-bind를 그때그때 확인한다.
 */
function bindSavedListsUI() {
  bindClick('[data-bind="save-current-list"]', () => { App.UI.saveCurrentListUI(); });

  const container = document.getElementById('savedListsContainer');
  if (container && container.dataset.boundClick !== '1') {
    container.dataset.boundClick = '1';
    container.addEventListener('click', (e) => {
      const loadEl = e.target.closest('[data-bind="load-saved-list"]');
      if (loadEl) {
        runAction('loadSavedListUI', () => App.UI.loadSavedListUI(loadEl.dataset.filename));
        return;
      }
      const expEl = e.target.closest('[data-bind="export-saved-list"]');
      if (expEl) {
        runAction('exportSavedListUI', () => App.UI.exportSavedListUI(expEl.dataset.filename));
        return;
      }
      const langChip = e.target.closest('[data-bind="saved-list-lang"]');
      if (langChip) {
        runAction('setSavedListLang', () => App.UI.setSavedListLang(langChip.dataset.lang));
        return;
      }
      const pickToggle = e.target.closest('[data-bind="toggle-lang-picker"]');
      if (pickToggle) {
        runAction('toggleSavedListLangPicker', () => App.UI.toggleSavedListLangPicker());
        return;
      }
      const assign = e.target.closest('[data-bind="assign-saved-list-lang"]');
      if (assign) {
        runAction('assignSavedListLang', () => App.UI.assignSavedListLang(assign.dataset.lang));
        return;
      }
      const selAll = e.target.closest('[data-bind="select-all-saved-lists"]');
      if (selAll) {
        runAction('setAllSavedListSelection', () => App.UI.setAllSavedListSelection(true));
        return;
      }
      const clearSel = e.target.closest('[data-bind="clear-saved-list-selection"]');
      if (clearSel) {
        runAction('setAllSavedListSelection', () => App.UI.setAllSavedListSelection(false));
        return;
      }
      const exportSel = e.target.closest('[data-bind="export-selected-saved-lists"]');
      if (exportSel) {
        runAction('exportSelectedSavedListsUI', () => App.UI.exportSelectedSavedListsUI());
        return;
      }
      const delSel = e.target.closest('[data-bind="delete-selected-saved-lists"]');
      if (delSel) {
        runAction('deleteSelectedSavedListsUI', () => App.UI.deleteSelectedSavedListsUI());
        return;
      }
      const delEl = e.target.closest('[data-bind="delete-saved-list"]');
      if (delEl) {
        runAction('deleteSavedListUI', () => App.UI.deleteSavedListUI(delEl.dataset.filename));
      }
    });
    // 체크박스를 켜고 끌 때마다 "선택 내보내기 (N)"·"선택 삭제 (N)" 같은 버튼의 개수/활성 상태를 맞춘다.
    container.addEventListener('change', (e) => {
      if (!e.target.closest('[data-bind="select-saved-list"]')) return;
      runAction('updateSavedListSelectionUI', () => App.UI.updateSavedListSelectionUI());
    });
  }
}

window.App = window.App || {};
window.App.UI = window.App.UI || {};
Object.assign(window.App.UI, {
  initUIBindings,
  bindClick,
  reportActionError,
  bindMobileHeaderButtons,
  bindMobileControlChips,
  bindMobileModeTabs,
  bindMobilePopupOpeners,
  bindMobilePopupClosers,
  bindSavedListsUI,
  bindDeclarativeInputs,
  bindRestoreInputChange,
  bindTTSSliderValueDisplays,
});
})();
