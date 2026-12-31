/* =========================================================
 * Dialog Controls (shadowing)
 * - App.Engine으로만 노출: finishShadowing/speakShadowing/runShadowing/restartCurrentDialogLine/
 *   jumpToDialogLine/moveDialogLineSilently. 나머지는 IIFE 로컬.
 * - App.Shadow.timer/stopFlag/finishFlag/generation은 여기서 읽고 쓰지만 초기화는 engine_run.js에 있다.
 * - ⚠️ speakShadowing()의 watchdog 타이머 + onerror는 tts_playback.js의 구간(/) 순차재생도 재사용한다.
 *   onend만 믿으면 TTS 에러 한 번에 순차재생/반복이 영구히 멈추므로 제거하지 말 것.
 * ========================================================= */

(function () {
'use strict';

function finishShadowing() {
    App.Shadow.finishFlag = true;
    const btn = document.getElementById('shadowFinishBtn');
    if (btn) btn.style.display = 'none';
}

function speakShadowing(text, rateOverride, callback) {
    if (!text) {
        if (callback) callback();
        return;
    }

    // '/' 구간 표시를 자연스러운 쉼으로 이어붙인 뒤(TTSSegmentCommon),
    // speakWord/speakWordWithCallback과 동일하게 학습 언어 기준으로
    // 이모지/괄호 등 부가 기호만 제거한다(TTSCore, 다국어 지원).
    let speechText = (typeof App.TTS.SegmentCommon !== 'undefined') ? App.TTS.SegmentCommon.toSpeechText(text) : text;
    speechText = (typeof App.TTS.Core !== 'undefined') ? App.TTS.Core.cleanText(speechText) : speechText;

    if (!speechText) {
        if (callback) callback();
        return;
    }

    if (typeof App.TTS.Core === 'undefined' || !App.TTS.Core.speak) {
        // TTSCore가 로드되지 않은 극단적 상황(스크립트 순서가 깨진 경우 등) — 재생을
        // 포기하고 콜백만 진행한다. 정상 로드 순서(index.html)에서는 항상 로드돼 있다.
        if (callback) callback();
        return;
    }

// speakWordWithCallback()처럼 onend가 안 불릴 수 있는 상황(speechSynthesis 에러, 일부 모바일 브라우저의 무응답)
// 에서도 콜백이 한 번은 호출되도록 watchdog을 둔다(TTSCore.speak() 내부, App.Timers 기반이라 stopApp()의
// clearAll()로도 취소됨). 없으면 쉐도잉 반복/구간(/) 순차재생(tts_playback.js가 이 함수를 콜백 기반 speak로
// 재사용)이 에러 한 번에 멈춘다. 제거하지 말 것.
// 글자당 시간/상한은 언어별로 다르다(일본어/중국어는 더 김 — TTSCore.msPerChar 참고).
// 느린 속도에서는 읽는 시간이 그만큼 늘어나 상한까지 rate로 나눈다. 빠른 속도는 상한을 줄이지 않는다.
    const slow = Math.max(0.5, Math.min(1, Number(rateOverride || App.TTS.Core.resolveRate(1.0)) || 1));
    const maxMs = Math.min(App.TTS.Core.watchdogCap(12000), Math.max(2000, speechText.length * App.TTS.Core.msPerChar(150))) / slow;

    try {
        // ⚠️ utterance 생성 + watchdog 관리는 TTSCore.speak()가 맡는다(tts_playback.js의
        // speakWord/speakWordWithCallback과 공용 — speechSynthesis를 여기서 직접 다루지 말 것).
        // preCancel:false, speakDelayMs:0 — 이 함수는 cancel()을 먼저 하지 않고
        // 곧바로 speak()한다(speakWord/speakWordWithCallback과의 유일한 차이). 회화
        // A/B 턴이 자연스럽게 이어지는 데 이 방식이 필요할 수 있어(실제로 검증하지는
        // 않음) 동작을 바꾸지 않고 그대로 유지한다 — 통일하지 말 것.
        App.TTS.Core.speak(speechText, {
            // voice 선택: #voiceSelect 값 우선, 없으면 학습 언어 prefix로 폴백
            // (speakWord()와 동일한 로직을 TTSCore.resolveVoice()로 공유한다).
            voice: App.TTS.Core.resolveVoice(),
            // 다국어 지원: voice가 없을 때(폴백)도 브라우저가 올바른 언어로 읽도록
            // lang을 명시한다(speakWord/speakWordWithCallback과 동일).
            lang: App.TTS.Core.resolveLang(),
            // speakWord/speakWordWithCallback과 같은 소스(App.State ttsRate/ttsPitch)를 쓴다.
            rate: rateOverride || App.TTS.Core.resolveRate(1.0),
            pitch: App.TTS.Core.resolvePitch(1.0),
            preCancel: false,
            speakDelayMs: 0,
            watchdogMs: maxMs,
            onEnd: () => { if (callback) callback(); },
            onError: (event) => console.error('[speakShadowing] Speech synthesis error:', event)
        });
    } catch (e) {
        console.error('[speakShadowing] speak() threw:', e);
        if (callback) callback();
    }
}

function runShadowing() {
    if (!App.State.getIsRunning()) return;
    // 한 줄뿐이어도 아래 stepA가 짝 없는 마지막 줄로 읽고 끝낸다.
    if (!App.State.getDialogScript() || App.State.getDialogScript().length === 0) {
        App.Engine.stopApp();
        App.UI.notify(App.I18N.t('loadDialogFirst', '대화 파일을 먼저 로드해 주세요.'));
        return;
    }

    // 재진입(카드 스와이프 등으로 runShadowing()이 다시 호출됨) 시 기존 타이머
    // 체인을 먼저 확실히 끊어야 한다 — 안 끊으면 옛 체인과 새 체인이 겹쳐
    // 카드가 두 배로 빨리 넘어간다.
    App.Shadow.stopFlag = true;
    if (App.Shadow.timer) {
        App.Timers.clearTimeout(App.Shadow.timer);
        App.Shadow.timer = null;
    }

    App.Shadow.stopFlag = false;
    App.Shadow.finishFlag = false;
    // 새 체인 시작 — 이전 체인이 만든 콜백 클로저는 자신이 캡처한 이전 세대 번호와
    // 비교해 스스로를 무력화한다(아래 myGeneration 참고).
    App.Shadow.generation++;
    const myGeneration = App.Shadow.generation;

    // 마무리 버튼 표시
    const btn = document.getElementById('shadowFinishBtn');
    if (btn) btn.style.display = 'block';

    // 음성 큐 정리 (기존 체인 정리 + 재시작 전 정리를 겸함)
    window.speechSynthesis.cancel();
    // '/' 구간 분할 재생기가 재생 중일 수 있다(칩 탭 등) — cancel()만으로는 그
    // 재생기의 stopFlag가 안 켜져 몇백 ms 뒤 다음 구간을 몰래 이어서 재생할 수
    // 있어, 명시적으로 stop()한다(_takeManualShadowControl()과 동일한 이유).
    try { if (App.TTS.segmentPlayer) App.TTS.segmentPlayer.stop(); } catch (e) { console.warn('[dialog_controls.js]', e); }

    const myDelay = (App.State.getSetting('shadowMyTime') || 0) * 1000;
    const rate = App.State.getSetting('shadowRate') || 1.0;
    const rateA = rate;
    const rateB = rate;
    const systemRest = 250; // 시스템 대기 시간

    // 짝수(A)로 스냅하지 않고 항상 지금 currentIndex부터 정확히 시작한다 —
    // 스냅하면 홀수(B) 인덱스에서 재생을 누를 때 엉뚱한 앞줄(A)로 되돌아간다.
    let pairBase = App.State.getCurrentIndex();
    let pairRepeatCount = 0;

    function loopEnabled() {
        return !!App.State.getSetting('shadowLoop');
    }
    function getLoopCount() {
        const v = App.State.getSetting('shadowLoopCount');
        return v === null || v < 0 ? 2 : v;
    }

    function ensurePair() {
        if (pairBase < 0) pairBase = 0;
        if (pairBase >= App.State.getDialogScript().length) return false;
        return !!(App.State.getDialogScript()[pairBase] && App.State.getDialogScript()[pairBase + 1]);
    }

    // dialogScript 총 줄 수가 홀수면 마지막 화자가 짝 없이 끝난다(A만 있고
    // B가 없음) — ensurePair()는 이 경우 항상 false라 이 판별이 따로 필요하다.
    function isLastUnpairedLine() {
        if (pairBase < 0 || pairBase >= App.State.getDialogScript().length) return false;
        return !!App.State.getDialogScript()[pairBase] && !App.State.getDialogScript()[pairBase + 1];
    }

    // stopFlag만으로는 "정지→재시작" 사이 틈에 낀 이전 체인 콜백을 못 거르므로,
    // 이 체인 소속(myGeneration) 여부도 함께 확인한다.
    function isStale() {
        return App.Shadow.stopFlag || App.Shadow.generation !== myGeneration;
    }

// ⏱️ myDelay("내 따라읽기 시간")만큼 기다린 뒤 다음 단계로 진행한다. myDelay===0이면 타이머를 안 걸어 자동으로는
// 절대 진행되지 않는 완전 수동 대기가 된다 — 벗어나려면 방향키(조용히 이동, 자동루프 종료)나 F(지금 줄 다시 듣기,
// 진행 없음)를 쓰거나, 재생 버튼/스페이스바로 쉐도잉을 새로 시작한다(지금 currentIndex부터 — pairBase 주석 참고).
// 스페이스바로 이 대기만 앞당기는 기능은 두지 않는다 — 방향키와 역할이 겹친다(둘 다 "다음으로"). 방향키로 통일.
    function _waitThenAdvance(afterFn) {
        if (myDelay > 0) {
            App.Shadow.timer = App.Timers.setTimeout(afterFn, myDelay);
        }
    }

    function stepA(isRepeat) {
        if (isStale()) return;

        // 짝 없는 마지막 줄은 이 줄만 읽고 반복/다음 세트 없이 자연스럽게 끝낸다.
        if (isLastUnpairedLine()) {
            if (!isRepeat) pairRepeatCount = 0;
            const A = App.State.getDialogScript()[pairBase];
            App.State.setCurrentIndex(pairBase);
            App.UI.updateDisplay();
            speakShadowing(A.text, rateA, () => {
                if (isStale()) return;
                App.Engine.stopApp();
            });
            return;
        }

        if (!ensurePair()) { App.Engine.stopApp(); return; }
        if (!isRepeat) pairRepeatCount = 0;

        const A = App.State.getDialogScript()[pairBase];

        App.State.setCurrentIndex(pairBase);
        App.UI.updateDisplay();

        speakShadowing(A.text, rateA, () => {
            if (isStale()) return;
            App.Shadow.timer = App.Timers.setTimeout(() => {
                if (isStale()) return;
                _waitThenAdvance(() => {
                    if (!isStale()) stepB();
                });
            }, systemRest);
        });
    }

    function stepB() {
        if (isStale()) return;
        if (!ensurePair()) { App.Engine.stopApp(); return; }

        const B = App.State.getDialogScript()[pairBase + 1];

        App.State.setCurrentIndex(pairBase + 1);
        App.UI.updateDisplay();

        speakShadowing(B.text, rateB, () => {
            if (isStale()) return;
            App.Shadow.timer = App.Timers.setTimeout(() => {
                if (isStale()) return;
                _waitThenAdvance(() => {
                    if (isStale()) return;

                    if (App.Shadow.finishFlag) {
                        App.Engine.stopApp();
                        return;
                    }

                    if (loopEnabled()) {
                        const maxCount = getLoopCount();
                        pairRepeatCount++;
                        if (maxCount === 0 || pairRepeatCount < maxCount) {
                            // 무한(0) 또는 횟수 남음 → 현재 세트 반복
                            App.Shadow.timer = App.Timers.setTimeout(() => {
                                if (!isStale()) stepA(true);
                            }, systemRest);
                        } else {
                            // 횟수 완료 → 다음 세트로
                            pairBase += 2;
                            App.Shadow.timer = App.Timers.setTimeout(() => {
                                if (!isStale()) stepA(false);
                            }, systemRest);
                        }
                    } else {
                        // 반복 없음 → 바로 다음 세트
                        pairBase += 2;
                        App.Shadow.timer = App.Timers.setTimeout(() => {
                            if (!isStale()) stepA(false);
                        }, systemRest);
                    }
                });
            }, systemRest);
        });
    }

    stepA(false);
}

// ⏮️ F키(ui_keyboard.js) 전용: 지금 currentIndex가 가리키는 줄(A든 B든)을
// 처음부터 다시 읽는다. 회화 모드 전체(수동 읽기 + 일반 자동재생 + 쉐도잉
// 자동루프)에서 눌러도 동작해야 하므로, 자동으로 돌던 중이었다면 먼저 그 타이머
// 체인을 무력화(runShadowing() 재진입 시와 동일한 패턴)한 뒤 이 줄만 1회 재생한다 —
// 재생이 끝나도 다음 줄로 자동 이어지지 않는다(수동 조작이므로 의도적).
function _takeManualShadowControl() {
    App.Shadow.stopFlag = true;
    if (App.Shadow.timer) {
        App.Timers.clearTimeout(App.Shadow.timer);
        App.Shadow.timer = null;
    }
    App.Shadow.stopFlag = false;
    App.Shadow.generation++; // 진행 중이던 자동루프 콜백들을 전부 구세대로 만들어 무력화
    // 쉐도잉이 꺼진 일반 회화 자동재생(dialog_flow.js runDialog())의 진행 타이머는
    // App.Shadow가 아니라 App.Timers에 직접 걸려 있어 위 정리로는 안 끊긴다 — 안
    // 끊으면 옮겨온 줄에서 예전 줄의 남은 대기시간이 그대로 흘러 그 줄이 충분히
    // 머물기 전에 넘어가고 자동진행이 이어진다.
    // 수동 조작 뒤에는 자동으로 이어지지 않는 게 이 함수의 의도라 전부 끊는다. 아래 cancel()이 부르는
    // 소리 끝 콜백도 막아야 해서 그 진행의 세대도 올린다.
    App.Timers.clearAll();
    if (typeof App.Engine.cancelDialogFlow === 'function') App.Engine.cancelDialogFlow();
    window.speechSynthesis.cancel();
    // '/' 구간 분할 재생기(tts_playback.js)는 App.Shadow를 전혀 모르므로,
    // cancel()만으로는 안 걸러지고 몇백 ms 후 다음 구간을 몰래 이어서 재생할 수
    // 있다 — 명시적으로 stop()해야 한다(stopApp()과 동일한 이유).
    try { if (App.TTS.segmentPlayer) App.TTS.segmentPlayer.stop(); } catch (e) { console.warn('[dialog_controls.js]', e); }
}

function restartCurrentDialogLine() {
    if (App.State.getCurrentMode() !== 'dialog') return;
    if (!App.State.getDialogScript() || !App.State.getDialogScript()[App.State.getCurrentIndex()]) return;

    _takeManualShadowControl();

    const rate = App.State.getSetting('shadowRate') || 1.0;
    App.UI.updateDisplay();
    speakShadowing(App.State.getDialogScript()[App.State.getCurrentIndex()].text, rate, () => {});
}

// 🎯 "문장 이동" 팝업(js/dialog_review.js의 renderDialogJumpList)에서 호출 — 원하는
// 줄로 바로 이동한 뒤 그 줄을 처음부터 재생한다. restartCurrentDialogLine()과
// 동일하게 쉐도잉 자동루프를 먼저 무력화한다.
function jumpToDialogLine(index) {
    if (App.State.getCurrentMode() !== 'dialog') return;
    if (!App.State.getDialogScript() || !App.State.getDialogScript()[index]) return;

    _takeManualShadowControl();
    App.State.setCurrentIndex(index);

    const rate = App.State.getSetting('shadowRate') || 1.0;
    App.UI.updateDisplay();
    App.UI.uiHidePopup('dialogJumpPopup');
    speakShadowing(App.State.getDialogScript()[App.State.getCurrentIndex()].text, rate, () => {});
}

// ◀▶ 방향키(ui_keyboard.js) 전용: 소리 없이 다음/이전 줄로만 이동한다.
// prevWord()/nextWord()(engine_nav.js)는 재생 중(isRunning)이면 nextDialogLine()
// → runDialog()로 이어져서 도착한 줄을 즉시 자동으로 읽어버린다(쉐도잉이
// 켜져 있으면 runShadowing()까지 처음부터 재시작). 방향키는 "위치만 옮기고
// 싶다"는 의도라 그 자동재생을 원치 않는다 — F/문장이동과 동일하게 자동루프를
// 먼저 무력화(_takeManualShadowControl)한 뒤 인덱스만 옮기고 화면만 갱신한다.
function moveDialogLineSilently(direction) {
    if (App.State.getCurrentMode() !== 'dialog') return;
    if (!App.State.getDialogScript() || App.State.getDialogScript().length === 0) return;

    const nextIdx = (typeof App.Engine.findDialogIndex === 'function')
        ? App.Engine.findDialogIndex(App.State.getCurrentIndex(), direction)
        : (App.State.getCurrentIndex() + direction);
    if (nextIdx < 0 || nextIdx >= App.State.getDialogScript().length) return;

    _takeManualShadowControl();
    App.State.setCurrentIndex(nextIdx);
    App.UI.updateDisplay();
}

window.App.Engine = window.App.Engine || {};
window.App.Engine.finishShadowing = finishShadowing;
window.App.Engine.speakShadowing = speakShadowing;
window.App.Engine.runShadowing = runShadowing;
window.App.Engine.restartCurrentDialogLine = restartCurrentDialogLine;
window.App.Engine.jumpToDialogLine = jumpToDialogLine;
window.App.Engine.moveDialogLineSilently = moveDialogLineSilently;
})();
