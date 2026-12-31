/* =========================================================
 * TTS Segment Common
 * '/' 로 끊어진 문장을 구간별로 나눠 클릭 재생/반복 듣기/
 * 순차 재생(자동진행 또는 구간마다 정지)을 지원하는 공통 모듈.
 *
 * 의존성 없음 (순수 함수 + 플레이어 팩토리).
 * 실제 TTS 호출(speechSynthesis)은 호출부의 콜백 기반 speak 함수를
 * 주입받아 사용한다 (이 프로젝트에서는 speakShadowing).
 * ========================================================= */

'use strict';

window.App = window.App || {};
window.App.TTS = window.App.TTS || {};
window.App.TTS.SegmentCommon = window.App.TTS.SegmentCommon || (function () {

    // "A part / B part / C part" -> ["A part", "B part", "C part"]
    function splitSegments(text) {
        if (!text) return [];
        return String(text)
            .split('/')
            .map(function (s) { return s.trim(); })
            .filter(function (s) { return s.length > 0; });
    }

    // 전체 문장을 한 번에 읽을 때(쉐도잉/자동발음 등) '/' 문자가 "슬래시"로 그대로
    // 낭독되지 않도록 구간을 자연스러운 쉼으로 이어붙인 텍스트를 만든다.
    // (화면 표시/구간별 재생에는 영향 없음 - 별도 용도)
    function toSpeechText(text) {
        const segs = splitSegments(text);
        if (segs.length <= 1) return text;
        return segs.join(', ');
    }

    // core는 App.I18N 없이도 돌아야 하므로(테스트 등), 없으면 폴백 문구를 그대로 쓴다.
    function _t(key, fallback) {
        return window.App?.I18N?.t ? window.App.I18N.t(key, fallback) : fallback;
    }

    // wrapId 별로 고유한 구간 그룹 노드를 만든다.
    // 구간이 2개 미만('/' 없음)이면 null 반환 (호출부에서 평문을 쓰도록).
    // core는 DOM 없이도 로드되므로 h(만드는 함수)를 인자로 받고, 없으면 App.DOM.h를 쓴다. 둘 다 없으면 null.
    function renderChips(text, wrapId, h) {
        const segs = splitSegments(text);
        if (segs.length <= 1) return null;
        h = h || (window.App && window.App.DOM && window.App.DOM.h);
        if (!h) return null;

        const children = [h('span', {
            class: 'tts-seg-playall', title: _t('ttsPlayAllTitle', '구간 전체 재생/이어듣기'),
            dataset: { segWrap: wrapId }
        }, '🔊')];
        segs.forEach(function (seg, i) {
            if (i > 0) children.push(h('span', { class: 'tts-seg-sep' }, '/'));
            children.push(h('span', {
                class: 'tts-seg-chip', title: _t('ttsChipTitle', '클릭하면 이 구간만 다시 듣기'),
                dataset: { segWrap: wrapId, segIdx: i }
            }, seg));
        });
        return h('span', { class: 'tts-seg-group', id: wrapId, dataset: { segCount: segs.length } }, children);
    }

    // 플레이어 인스턴스 생성.
    // opts.speak(text, rateOverride, callback) : 콜백 기반 TTS 호출 함수 (필수)
    // opts.getRate() : 재생 속도 반환 함수
    // opts.getAutoAdvance() : 자동진행 여부(boolean) 반환 함수
    // opts.gapMs : 구간 사이 대기시간(ms), 기본 350
    // opts.onStateChange(state, wrapId, idx) : 'idle' | 'sequence' | 'paused' | 'single'
    function createPlayer(opts) {
        opts = opts || {};
        const speakFn = opts.speak;
        const getRate = opts.getRate || function () { return 1.0; };
        const getAutoAdvance = opts.getAutoAdvance || function () { return true; };
        const gapMs = (typeof opts.gapMs === 'number') ? opts.gapMs : 350;
        const onStateChange = opts.onStateChange || function () {};

        let segments = [];
        let wrapId = null;
        let curIdx = -1;
        let state = 'idle';
        let stopFlag = false;
        // 재생을 시작·정지할 때마다 올린다. 취소된 발화의 끝 콜백은 나중에 도착하는데 그때 새 재생이 stopFlag를
        // 이미 내려 둔 뒤라 stopFlag만으로는 못 거른다 — 이전 순차 재생이 되살아나 이어 읽는다.
        let gen = 0;
        let timer = null;

        function clearTimer() {
            if (timer) { clearTimeout(timer); timer = null; }
        }

        function notify() { onStateChange(state, wrapId, curIdx); }

        function stop() {
            stopFlag = true;
            gen++;
            clearTimer();
            try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { console.warn('[tts_segment_common.js]', e); }
            state = 'idle';
            curIdx = -1;
            notify();
        }

        function playIndex(idx, isSequence) {
            if (!segments[idx]) {
                state = 'idle';
                curIdx = -1;
                notify();
                return;
            }
            stopFlag = false;
            const myGen = ++gen;
            curIdx = idx;
            state = isSequence ? 'sequence' : 'single';
            notify();

            speakFn(segments[idx], getRate(), function () {
                if (stopFlag || myGen !== gen) return;

                if (!isSequence) {
                    state = 'idle';
                    notify();
                    return;
                }

                const isLast = idx >= segments.length - 1;
                if (isLast) {
                    state = 'idle';
                    curIdx = -1;
                    notify();
                    return;
                }

                if (getAutoAdvance()) {
                    timer = setTimeout(function () {
                        if (stopFlag || myGen !== gen) return;
                        playIndex(idx + 1, true);
                    }, gapMs);
                } else {
                    // 구간마다 정지: 사용자가 다시 누르면 다음 구간으로
                    state = 'paused';
                    notify();
                }
            });
        }

        // 처음부터 전체 순차 재생
        function playSequence(segs, id) {
            stop();
            segments = segs;
            wrapId = id;
            playIndex(0, true);
        }

        // 정지(paused) 상태에서 다음 구간 이어 재생
        function resumeSequence() {
            if (state !== 'paused') return;
            playIndex(curIdx + 1, true);
        }

        // 특정 구간 하나만 재생 (반복 듣기)
        function playSingle(segs, id, idx) {
            stop();
            segments = segs;
            wrapId = id;
            playIndex(idx, false);
        }

        // 같은 wrapId의 🔊 아이콘을 다시 눌렀을 때의 동작 분기
        // (idle -> 처음부터 재생 / sequence,single 재생중 -> 정지 / paused -> 다음 구간)
        function toggleFromIcon(segs, id) {
            if (wrapId === id) {
                if (state === 'paused') { resumeSequence(); return; }
                if (state === 'sequence' || state === 'single') { stop(); return; }
            }
            playSequence(segs, id);
        }

        function getState() { return { state: state, wrapId: wrapId, curIdx: curIdx }; }

        return {
            playSequence: playSequence,
            resumeSequence: resumeSequence,
            playSingle: playSingle,
            toggleFromIcon: toggleFromIcon,
            stop: stop,
            getState: getState
        };
    }

    return {
        splitSegments: splitSegments,
        toSpeechText: toSpeechText,
        renderChips: renderChips,
        createPlayer: createPlayer
    };
})();
