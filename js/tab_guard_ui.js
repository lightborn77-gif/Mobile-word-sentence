/*
 * 역할 구분:
 * - 성격: 플랫폼(UI) 연결 — 탭 보호(core/js/tab_guard_common.js)의 상태를 저장소와 화면에 반영한다
 * - 주 책임: 두 번째 탭이면 저장소를 읽기 전용으로 바꾸고 배너("이 탭에서 사용")를 보여준다
 * - DOM 직접 접근: 있음(배너 한 개를 만든다)
 */

(function () {
  "use strict";

  const App = window.App;
  if (!App || !App.TabGuard || !App.Storage) return;

  const guard = App.TabGuard.create({
    locks: window.navigator && window.navigator.locks,
    createChannel: (name) => new window.BroadcastChannel(name),
    reload: () => window.location.reload(),
    // 다른 탭이 저장 권한을 가져가기 직전: 밀린 저장(지연 저장·학습 로그·설정)을 모두 반영한다.
    // 세 곳이 이미 pagehide에서 같은 일을 하므로 그 이벤트를 그대로 흉내 낸다(실제 페이지 이동은 없다).
    onBeforeRelease: () => { window.dispatchEvent(new Event('pagehide')); }
  });
  App.TabGuard.instance = guard;

  let banner = null;

  function ensureBanner() {
    if (banner) return banner;
    banner = document.createElement('div');
    banner.id = 'tabGuardBanner';
    banner.className = 'tab-guard-banner';
    banner.setAttribute('role', 'alert');
    const msg = document.createElement('span');
    msg.className = 'tab-guard-msg';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tab-guard-btn';
    btn.addEventListener('click', () => {
      btn.disabled = true;
      guard.takeover().catch((err) => { console.warn('[tab_guard_ui.js]', err); btn.disabled = false; });
    });
    banner.appendChild(msg);
    banner.appendChild(btn);
    document.body.appendChild(banner);
    return banner;
  }

  function render(state) {
    const passive = state === 'passive';
    // 읽기 전용: 메모리는 그대로 쓰되 디스크에는 안 쓴다 → 오래된 이 탭이 다른 탭의 기록을 덮어쓰지 못한다.
    App.Storage.setReadOnly(passive);
    if (!passive) { if (banner) banner.hidden = true; return; }
    const el = ensureBanner();
    el.hidden = false;
    el.querySelector('.tab-guard-msg').textContent = App.I18N.t('tabGuardPassive', '이 앱이 다른 탭에서 열려 있어요. 이 탭의 학습 기록은 저장되지 않습니다.');
    const btn = el.querySelector('.tab-guard-btn');
    btn.textContent = App.I18N.t('tabGuardTakeover', '이 탭에서 사용');
    btn.disabled = false;
  }

  // body가 만들어진 뒤에 배너를 붙인다(스크립트가 <head>가 아니라 본문 끝에서 로드되므로 보통은 이미 있다).
  const start = () => { guard.onChange(render); guard.start(); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
