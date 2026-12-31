/* =========================================================
 * Engine Core - 타이머, TTS, 디스패처 관리
 * App.State와 통합되어 있으며, 상태 접근은 App.State.* API를 통해 이루어진다.
 * ========================================================= */

(() => {
  'use strict';
  
  const W = window;
  const App = W.App = W.App || {};

  // ============================================
  // ⏱️ Timer Manager (Tracked Timeouts)
  // ============================================
  App.Timers = (() => {
    const timeouts = new Set();
    const intervals = new Set();

    return {
      /**
       * 추적 가능한 setTimeout
       * @param {Function} fn - 실행할 함수
       * @param {number} ms - 지연 시간 (밀리초)
       * @param {...any} args - 함수에 전달할 인자
       * @returns {number} timeout ID
       */
      setTimeout(fn, ms, ...args) {
        const id = W.setTimeout(() => {
          try {
            fn(...args);
          } catch (e) {
            console.error('Timer callback error:', e);
          } finally {
            timeouts.delete(id);
          }
        }, ms);
        timeouts.add(id);
        return id;
      },

      /**
       * 추적 가능한 setInterval
       * @param {Function} fn - 실행할 함수
       * @param {number} ms - 반복 간격 (밀리초)
       * @param {...any} args - 함수에 전달할 인자
       * @returns {number} interval ID
       */
      setInterval(fn, ms, ...args) {
        const id = W.setInterval(() => {
          try {
            fn(...args);
          } catch (e) {
            console.error('Interval callback error:', e);
          }
        }, ms);
        intervals.add(id);
        return id;
      },

      /**
       * 특정 timeout 제거
       */
      clearTimeout(id) {
        try {
          W.clearTimeout(id);
        } catch (e) {
          console.error('clearTimeout error:', e);
        }
        timeouts.delete(id);
      },

      /**
       * 특정 interval 제거
       */
      clearInterval(id) {
        try {
          W.clearInterval(id);
        } catch (e) {
          console.error('clearInterval error:', e);
        }
        intervals.delete(id);
      },

      /**
       * 모든 타이머 제거
       */
      clearAll() {
        // Clear all timeouts
        for (const id of Array.from(timeouts)) {
          this.clearTimeout(id);
        }
        // Clear all intervals
        for (const id of Array.from(intervals)) {
          this.clearInterval(id);
        }
      },

      /**
       * 현재 활성 타이머 수
       */
      getActiveCount() {
        return {
          timeouts: timeouts.size,
          intervals: intervals.size,
          total: timeouts.size + intervals.size
        };
      }
    };
  })();

// ============================================
// 🎤 TTS Manager — 전체 정지(cancel)만 담당
// ============================================
// ⚠️ 실제 재생 로직은 js/tts_playback.js의 TTSCore.speak()에 있다(speakWord/speakWordWithCallback/
// speakShadowing이 그 위의 얇은 래퍼). App.TTS는 engine_run.js의 stopApp() 등 "전체 정지"가 필요한 곳에서
// cancel()만 쓴다. 새 재생 로직은 TTSCore.speak()와 세 래퍼 쪽을 볼 것.
// ============================================
// core/js/tts_segment_common.js가 먼저 App.TTS.SegmentCommon을 만들어 두므로 덮어쓰지 않고 합친다.
  App.TTS = Object.assign(App.TTS || {}, {
    /**
     * TTS 재생 중단
     */
    cancel() {
      try {
        if (W.speechSynthesis) {
          W.speechSynthesis.cancel();
        }
      } catch (e) {
        console.error('TTS cancel error:', e);
      }
    }
  });

  // ============================================
  // 📡 Action Dispatcher (Event Bus)
  // ============================================
  App.Dispatch = (() => {
    const actionHandlers = new Map();

    return {
      /**
       * 액션 핸들러 등록
       * @param {string} action - 액션 이름
       * @param {Function} handler - 핸들러 함수
       */
      register(action, handler) {
        if (!actionHandlers.has(action)) {
          actionHandlers.set(action, []);
        }
        actionHandlers.get(action).push(handler);
      },

      /**
       * 액션 핸들러 제거
       * @param {string} action - 액션 이름
       * @param {Function} handler - 제거할 핸들러
       */
      unregister(action, handler) {
        if (!actionHandlers.has(action)) return;
        const handlers = actionHandlers.get(action);
        const index = handlers.indexOf(handler);
        if (index > -1) {
          handlers.splice(index, 1);
        }
      },

      /**
       * 액션 실행
       * @param {string} action - 액션 이름
       * @param {any} payload - 전달할 데이터
       * @returns {Array} 각 핸들러의 반환값 배열
       */
      execute(action, payload) {
        // Built-in system actions
        if (action === 'STOP_ALL') {
          App.Timers.clearAll();
          App.TTS.cancel();
          if (App.State) {
            App.State.setIsRunning(false);
          }
          return [true];
        }

        // Custom action handlers
        const handlers = actionHandlers.get(action);
        if (!handlers || handlers.length === 0) {
          return [];
        }

        return handlers.map(handler => {
          try {
            return handler(payload);
          } catch (e) {
            console.error(`Error in action handler for "${action}":`, e);
            return null;
          }
        });
      }
    };
  })();

  // ============================================
  // 🚀 Engine 초기화
  // ============================================
  App.Engine = {
    /**
     * 엔진 시작
     */
    start() {
      if (App.State) {
        App.State.setIsRunning(true);
      }
    },

    /**
     * 엔진 정지
     */
    stop() {
      App.Timers.clearAll();
      App.TTS.cancel();
      if (App.State) {
        App.State.setIsRunning(false);
      }
    },

    /**
     * 엔진 상태 확인
     */
    getStatus() {
      // App.TTS는 재생 여부를 추적하지 않으므로(위 App.TTS 정의부 참고),
      // window.speechSynthesis.speaking을 직접 읽는다.
      return {
        running: App.State ? App.State.getIsRunning() : false,
        timers: App.Timers.getActiveCount(),
        tts: (typeof window.speechSynthesis !== 'undefined') ? window.speechSynthesis.speaking : false
      };
    }
  };

})();
