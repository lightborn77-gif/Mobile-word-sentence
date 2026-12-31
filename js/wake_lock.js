/* =========================================================
 * Wake Lock Manager
 * TTS/자동재생 중 화면 꺼짐 방지
 * 재생 중 여부는 App.State.getIsRunning()으로 읽는다(app_state.js보다 뒤에 로드되므로 바로 쓴다).
 *
 * ⚠️ visibilitychange 핸들러는 WakeLock 재획득과 별개로 speechSynthesis.cancel()도 부른다. iOS Safari 등은
 * 화면이 잠겼다 돌아오면 "speaking: true인데 실제로는 재생되지 않는" 좀비 상태가 되어 이후 speak()가
 * 통째로 무시된다("화면 껐다 켜니 음성이 안 나온다"). isRunning이면 재생 로직(playNext/runShadowing 등)이
 * 다음 턴에 다시 speak를 부르므로 cancel()만으로 복구된다.
 * ========================================================= */

'use strict';

window.App = window.App || {};
window.App.Engine = window.App.Engine || {};
window.App.Engine.WakeLock = (() => {
    let _sentinel = null;
    let _acquired = false;
    // sentinel의 'release' 이벤트는 어느 sentinel이 해제됐는지 알려주지 않는다
    // — 빠른 연타로 release()가 진행 중일 때 새 acquire()가 들어오면, 옛 sentinel의
    // release 이벤트가 뒤늦게 도착해 또 acquire()를 유발할 수 있다. 세대(generation)
    // 값으로 자신이 여전히 현재 sentinel인지 확인해, 교체된 옛 sentinel의 release는 무시한다.
    let _generation = 0;

    async function acquire() {
        // 이미 보유 중이면 중복 요청 안 함
        if (_acquired && _sentinel) return;

        if (!('wakeLock' in navigator)) {
            console.info('[WakeLock] Wake Lock API 미지원 브라우저');
            return;
        }

        const myGeneration = ++_generation;

        try {
            const sentinel = await navigator.wakeLock.request('screen');

            // 이 요청이 진행되는 동안 다른 acquire()/release()가 먼저 끝나
            // 세대가 이미 앞서갔다면(= 내가 더 이상 "최신" 요청이 아니라면),
            // 이 sentinel은 그냥 놓아주고 상태를 건드리지 않는다.
            if (myGeneration !== _generation) {
                try { await sentinel.release(); } catch (e) { App.Diag.swallow('wake_lock.acquire.release', e); }
                return;
            }

            _sentinel = sentinel;
            _acquired = true;
            console.info('[WakeLock] 화면 잠금 획득 - 재생 중 화면 꺼짐 방지');

            // 화면이 숨겨졌다가 다시 보이면(예: 다른 앱 갔다 복귀) 자동 재획득
            _sentinel.addEventListener('release', () => {
                // 이 리스너가 달려있던 sentinel이 이미 옛날 것(다음 acquire()로
                // 교체됨)이면 아무 것도 하지 않는다 — 그 사이 이미 새 sentinel이
                // 있거나, 다음 acquire()가 알아서 처리한다.
                if (myGeneration !== _generation) return;

                _acquired = false;
                _sentinel = null;
                console.info('[WakeLock] 잠금 해제됨');
                if (App.State.getIsRunning() && document.visibilityState === 'visible') {
                    acquire();
                }
            });
        } catch (err) {
            console.warn('[WakeLock] 획득 실패:', err.message);
        }
    }

    async function release() {
        // 이 release가 어떤 acquire()보다 먼저 시작됐더라도, 세대를 앞당겨서
        // 그 acquire()의 응답이 늦게 도착했을 때 "나(release)보다 오래된 요청"으로
        // 식별되어 스스로 정리하고 물러나게 만든다.
        _generation++;
        const sentinel = _sentinel;
        _sentinel = null;
        _acquired = false;
        if (sentinel) {
            try {
                await sentinel.release();
            } catch (err) {
                console.warn('[WakeLock] 해제 실패:', err.message);
            }
        }
        console.info('[WakeLock] 화면 잠금 해제 - 정상 절전 복귀');
    }

    // 페이지가 다시 visible 상태가 되면 재획득 (화면 잠금 후 복귀 시)
    document.addEventListener('visibilitychange', async () => {
        if (document.visibilityState === 'visible') {
            // 화면 꺼짐/백그라운드 복귀 시 speechSynthesis가 좀비 상태로
            // 남아있을 수 있어(위 파일 상단 설명 참고) 재생 중이었다면
            // 한 번 정리한다. 재생 로직이 다음 턴에서 알아서 다시 speak를
            // 호출하므로 여기서 재생을 다시 시작시킬 필요는 없다.
            if (App.State.getIsRunning()) {
                try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) { App.Diag.swallow('wake_lock.visibilitychangeHandler.cancel', e); }
            }

            if (App.State.getIsRunning() && !_acquired) {
                await acquire();
            }
        }
    });

    return { acquire, release };
})();
