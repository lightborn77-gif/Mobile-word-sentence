/*
 * 역할 구분:
 * - 성격: 공통 로직(순수에 가까운 상태 기계 — 브라우저 API는 주입받는다)
 * - 주 책임: 같은 앱을 탭/창 여러 개로 열었을 때 "저장 권한은 한 탭만" 갖게 한다
 * - DOM 직접 접근: 없음
 * - 플랫폼 의존: Web Locks(navigator.locks) + BroadcastChannel을 init()에 주입. 없으면 아무것도 막지 않는다.
 * - 배너/버튼 같은 화면 표시는 js/tab_guard_ui.js가 담당한다.
 */

/* ========== 🔒 Tab Guard (탭 하나만 저장 권한) ========== */
/**
 * 왜 필요한가: 각 탭은 시작할 때 읽은 저장소 내용을 자기 메모리(_cache, App.State)에 따로 들고 있고,
 * 저장은 "그 메모리 전체"를 디스크에 쓴다. 탭이 둘이면 나중에 저장한 탭이 상대 탭의 학습 기록·설정을
 * 아무 경고 없이 덮어쓴다. 값을 서로 실시간으로 맞추는 것(동기화)은 메모리에 올라온 단어장·진행 상태까지
 * 맞춰야 해서 훨씬 크고 위험하다. 대신 "저장은 한 탭만" 규칙으로 덮어쓰기 자체를 막는다.
 *
 * 규칙:
 *  - 탭이 시작되면 Web Lock('ws_mobile_main')을 잡으려 한다. 잡으면 'active'(저장 가능), 이미 다른 탭이
 *    잡고 있으면 'passive'(저장 안 함 — 배너로 알리고 "이 탭에서 사용"을 제공).
 *  - passive 탭이 "이 탭에서 사용"을 누르면: active 탭에 알려 밀린 저장을 끝내게 한 뒤(takeover→released)
 *    락을 빼앗고(steal) 새로고침한다(오래된 메모리를 버리고 디스크의 최신 내용으로 다시 시작해야 하므로).
 *  - 락을 빼앗긴 옛 active 탭은 passive가 된다.
 *  - active 탭이 닫히거나 죽으면 락이 풀리고, 기다리던 passive 탭은 새로고침해서 active가 된다.
 *  - Web Locks를 못 쓰는 환경이면 'unsupported'로 두고 아무 제한 없이 동작한다.
 */
(function () {
  "use strict";

  const LOCK_NAME = 'ws_mobile_main';
  const CHANNEL_NAME = 'ws_mobile_tab_guard';
  const RELEASE_WAIT_MS = 1000;   // active 탭이 "밀린 저장 끝냈다"고 답하길 기다리는 최대 시간

  function create(env) {
    const locks = env && env.locks;
    const state = { value: 'checking' };   // 'checking' | 'active' | 'passive' | 'unsupported'
    const listeners = [];
    let channel = null;
    let waiterAbort = null;
    let started = false;

    function setState(v) {
      if (state.value === v) return;
      state.value = v;
      listeners.slice().forEach((fn) => { try { fn(v); } catch (e) { console.warn('[tab_guard_common.js]', e); } });
    }

    function hold() { return new Promise(() => { /* 탭이 닫히거나 락을 빼앗길 때까지 쥐고 있는다 */ }); }

    // passive 탭: 락이 풀리면(active 탭이 닫힘) 새로고침해서 active로 시작한다.
    function waitForLock() {
      if (!locks || waiterAbort) return;
      waiterAbort = new AbortController();
      locks.request(LOCK_NAME, { signal: waiterAbort.signal }, () => {
        env.reload();
        return hold();
      }).catch(() => { /* 우리가 취소했거나(빼앗기 직전) 락 API 오류 — 무시 */ });
    }

    function becomePassive() {
      setState('passive');
      waitForLock();
    }

    function acquire() {
      locks.request(LOCK_NAME, { ifAvailable: true }, (lock) => {
        if (!lock) { becomePassive(); return undefined; }
        setState('active');
        return hold();
      }).catch((err) => {
        // 락을 빼앗기면 hold() 중이던 이 요청이 AbortError로 끝난다 → passive로 내려간다.
        if (state.value === 'active') becomePassive();
        else if (err && err.name !== 'AbortError') { console.warn('[tab_guard_common.js]', err); setState('unsupported'); }
      });
    }

    function onMessage(msg) {
      if (!msg || !channel) return;
      // 다른 탭이 이 탭의 저장 권한을 가져가려 한다 → 밀린 저장을 먼저 끝내고 알려 준다.
      if (msg.type === 'takeover' && state.value === 'active') {
        try { if (env.onBeforeRelease) env.onBeforeRelease(); } catch (e) { console.warn('[tab_guard_common.js]', e); }
        channel.postMessage({ type: 'released' });
      }
    }

    return {
      get state() { return state.value; },
      onChange(fn) { listeners.push(fn); fn(state.value); },

      start() {
        if (started) return;
        started = true;
        if (!locks || typeof locks.request !== 'function') { setState('unsupported'); return; }
        try {
          if (env.createChannel) {
            channel = env.createChannel(CHANNEL_NAME);
            channel.onmessage = (e) => onMessage(e && e.data);
          }
        } catch { channel = null; }
        acquire();
      },

      // passive 탭에서 "이 탭에서 사용". 끝나면 새로고침되므로 반환값은 의미가 없다.
      async takeover() {
        if (state.value !== 'passive' || !locks) return false;
        // active 탭이 밀린 저장을 끝낼 시간을 준다(답이 없으면 — 죽은 탭 등 — 시간이 지나면 그냥 진행).
        if (channel) {
          await new Promise((resolve) => {
            const timer = setTimeout(resolve, RELEASE_WAIT_MS);
            const prev = channel.onmessage;
            channel.onmessage = (e) => {
              if (e && e.data && e.data.type === 'released') { clearTimeout(timer); channel.onmessage = prev; resolve(); }
              else if (prev) prev(e);
            };
            channel.postMessage({ type: 'takeover' });
          });
        }
        if (waiterAbort) { waiterAbort.abort(); waiterAbort = null; }   // 우리 자신의 대기 요청은 취소
        // 이 요청은 우리가 락을 쥐고 있는 동안 끝나지 않으므로 기다리지 않는다(락을 얻으면 콜백이 새로고침한다).
        locks.request(LOCK_NAME, { steal: true }, () => {
          env.reload();
          return hold();
        }).catch(() => { /* 새로고침 중 */ });
        return true;
      }
    };
  }

  window.App = window.App || {};
  window.App.TabGuard = { create, LOCK_NAME };
})();
