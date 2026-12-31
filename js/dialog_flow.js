/* =========================================================
 * Dialog Flow (run/next)
 * - runDialog()는 "일반 모드 전용" 경로다. 쉐도잉 체크박스가 켜져 있으면 dialog_controls.js의
 *   runShadowing()으로 완전히 넘어가고 runDialog는 다시 호출되지 않는다.
 * - 한 줄의 진행은 core/js/dialog_timing_common.js의 buildPlan()이 만든 "단계 목록"을 여기서 실행한다.
 *   보기 방식(내 차례/컴퓨터 차례 각각: 원문+해석 / 해석만 / 블라인드)에 따라 단계가 1개 또는 2개(가린 채 →
 *   공개)가 되고, 단계마다 화면 상태(_shown)·소리·넘어가는 조건이 다르다.
 * - 기다리는 시간이 0이면 수동 모드: 타이머 없이 Enter(또는 원문 보기 버튼)로 한 단계씩 넘기고, 마지막 단계에서
 *   누르면 다음 줄이다. 자동 모드의 "소리 끝난 뒤 N초"는 speakWordWithCallback()의 끝 콜백으로 재서, 긴 문장도
 *   읽는 도중에 잘리지 않는다.
 * - 줄/단계가 바뀌거나 정지·이동하면 _gen을 올려, 늦게 도착한 소리 끝 콜백·타이머가 엉뚱한 줄을 진행시키지 못하게 한다.
 * ========================================================= */

(function () {
'use strict';

let _gen = 0;       // 진행 세대: 이 값이 달라지면 이전 줄/단계의 콜백은 무시한다
let _plan = null;   // 현재 줄의 단계 계획 (buildPlan 결과)
let _stepIdx = 0;   // 현재 단계 번호
let _shown = null;  // 화면 가림 상태: null=원문+해석 | 'trans'=해석만 | 'hidden'=블라인드

// 화면(render_stats.js _renderDialogCard)이 "지금 원문을 가려야 하나"를 물어보는 창구.
// 재생 중이 아니거나 계획이 없으면 항상 null(전부 보임).
function getDialogShown() { return (App.State.getIsRunning() && _plan) ? _shown : null; }

function _readNum(key) {
    return App.State.getSetting(key) || 0;
}

function _readView(key) {
    return App.DialogTiming.normalizeView(App.State.getSetting(key));
}

function _buildPlanFor(item) {
    const isComp = item.role === App.State.getSetting('dialogRoleA');
    const autoLen = App.State.getSetting('dialogAutoLength');
    const core = App.TTS && App.TTS.Core;
    const userWait = App.DialogTiming.userWaitSec({
        baseSec: _readNum('dialogUserSpeed'),
        auto: autoLen,
        text: item.text,
        rate: core && core.resolveRate ? core.resolveRate(0.9) : 1,
        msPerChar: core && core.msPerChar ? core.msPerChar(120) : 120
    });
    return App.DialogTiming.buildPlan({
        isComp,
        view: _readView(isComp ? 'dialogViewComp' : 'dialogViewUser'),
        autoSpeak: !!App.State.getSetting('dialogAutoSpeak'),
        compWait: _readNum('dialogCompSpeed'),
        userWait,
        revealWait: _readNum('dialogRevealWait')
    });
}

// 다음 줄로: 인덱스 전진(★만 보기면 ★ 아닌 줄은 건너뜀) → 다음 줄 시작.
// 자동 진행의 끝과 nextDialogLine()이 같은 코드를 쓴다.
function _goNextLine() {
    App.State.setCurrentIndex(App.State.getCurrentIndex() + 1);
    // dialogStarOnly가 켜져 있으면 ★ 아닌 줄은 계속 건너뛴다. 끝까지
    // 못 찾으면 currentIndex가 dialogScript.length가 되어, runDialog()의
    // 완료 처리(runDialog() 앞머리 가드 + render_stats.js의 "대화 완료!" 화면)가 필터
    // 없을 때와 동일하게 자연스럽게 걸린다.
    if (App.State.getSetting('dialogStarOnly')) {
        while (App.State.getCurrentIndex() < App.State.getDialogScript().length && !App.State.getDialogScript()[App.State.getCurrentIndex()].star) {
            App.State.setCurrentIndex(App.State.getCurrentIndex() + 1);
        }
    }
    App.UI.logStudy(1);
    runDialog();
}

// 현재 단계를 화면에 그리고 소리/대기를 시작한다. token이 현재 세대와 다르면(그 사이 이동·정지) 아무것도 안 한다.
function _execStep(token) {
    if (token !== _gen || !App.State.getIsRunning() || !_plan) return;
    const step = _plan.steps[_stepIdx];
    const item = App.State.getDialogScript()[App.State.getCurrentIndex()];
    if (!step || !item) return;

    _shown = step.show === 'full' ? null : step.show;
    App.UI.updateDisplay();

    const finish = () => {          // 이 단계의 대기가 자동으로 끝났을 때
        if (token !== _gen || !App.State.getIsRunning()) return;
        if (_stepIdx < _plan.steps.length - 1) {
            _stepIdx++;
            _execStep(token);
        } else {
            _goNextLine();
        }
    };
    const timer = (sec) => App.Timers.setTimeout(finish, Math.max(0, sec) * 1000);
    const hold = step.hold;

    if (step.speak && hold.kind === 'afterSpeech') {
        // 소리가 끝나면 그때부터 sec초. (소리 재생에 실패해도 speakWordWithCallback이 watchdog으로 콜백을 보장한다)
        App.TTS.speakWordWithCallback(item.text, () => {
            if (token !== _gen || !App.State.getIsRunning()) return;
            timer(hold.sec);
        });
        return;
    }
    if (step.speak) App.TTS.speakWord(item.text);   // 수동: 소리만 내고 Enter를 기다린다
    if (hold.kind === 'manual') return;              // Enter / 원문 보기 버튼이 _advanceStep()을 부른다
    timer(hold.sec);
}

function runDialog() {
    // 🎧 쉐도잉 모드가 활성화되어 있으면 쉐도잉 함수 실행
    if (App.State.getSetting('shadowingMode')) {
        window.App.Engine.runShadowing();
        return;
    }

    _gen++;
    _plan = null;
    _shown = null;

    if (!App.State.getIsRunning() || App.State.getCurrentIndex() >= App.State.getDialogScript().length) {
        App.Engine.stopApp();
        return;
    }

// dialogStarOnly 필터 상태에서 다음/이전으로 넘어올 때 이미 유효한 인덱스여야 한다(진입점 js/engine_run.js
// startApp()이 최초 진입/재개 시 findValidDialogIndex()로 스냅한다). 여기서는 그 결과를 믿고 진행한다 — 여기서도
// findValidDialogIndex()(현재→이후→이전 순 검색)를 쓰면 "이후에 ★가 더 없어 끝내야 하는" 상황에서 뒤로 감겨
// 지나간 줄을 다시 재생한다(_goNextLine은 findDialogIndex()가 아니라 "이후" 방향만 본다).
    _plan = _buildPlanFor(App.State.getDialogScript()[App.State.getCurrentIndex()]);
    _stepIdx = 0;
    _execStep(_gen);
}

// 현재 줄에서 한 단계 앞으로(수동 Enter / 자동 중 건너뛰기). 더 갈 단계가 없으면 다음 줄.
function _advanceStep() {
    if (_plan && _stepIdx < _plan.steps.length - 1) {
        _gen++;
        App.Timers.clearAll();
        try { if (App.TTS && App.TTS.cancel) App.TTS.cancel(); else speechSynthesis.cancel(); } catch (e) { App.Diag.swallow('dialog_flow._advanceStep.cancel', e); }
        _stepIdx++;
        _execStep(_gen);
        return;
    }
    nextDialogLine();
}

// "원문 보기" 버튼: 가려진 상태면 원문이 공개되는 단계로 바로 간다(내 차례면 이때 정답 소리가 난다).
function revealDialogOriginal() {
    if (App.State.getCurrentMode() !== 'dialog' || !App.State.getIsRunning() || !_plan || !_shown) return;
    const target = _plan.steps.findIndex((s, i) => i > _stepIdx && s.show === 'full');
    if (target < 0) return;
    _gen++;
    App.Timers.clearAll();
    try { if (App.TTS && App.TTS.cancel) App.TTS.cancel(); else speechSynthesis.cancel(); } catch (e) { App.Diag.swallow('dialog_flow.revealDialogOriginal.cancel', e); }
    _stepIdx = target;
    _execStep(_gen);
}

// Enter 키(js/ui_keyboard.js): 가려진 단계가 남아 있으면 그 단계부터, 아니면 다음 줄로.
function dialogEnter() {
    if (App.State.getCurrentMode() !== 'dialog' || !App.State.getIsRunning()) return;
    _advanceStep();
}

function nextDialogLine() {
    if (App.State.getCurrentMode() !== 'dialog' || !App.State.getIsRunning()) return;

    // 세대를 먼저 올린다 — 아래 cancel()이 소리 끝 콜백을 유발해도 이전 줄의 콜백이 새 진행을 건드리지 못하게.
    _gen++;
    // 자동재생 중이던 타이머/TTS를 먼저 끊어야 한다 — 안 끊으면 이전 타이머가
    // 살아있는 채로 새 타이머가 겹쳐 대사가 두 배 속도로 넘어간다.
    App.Timers.clearAll();
    try {
        if (window.App && App.TTS && App.TTS.cancel) App.TTS.cancel();
        else speechSynthesis.cancel();
    } catch (e) { App.Diag.swallow('dialog_flow.nextDialogLine.cancel', e); }

    _goNextLine();
}

// 수동 조작(dialog_controls.js의 방향키·F·문장 이동)이 이 진행을 끊는다. 타이머만 지우면, 끊긴 소리의 끝 콜백이
// 같은 세대로 남아 옮겨 간 줄에서 대기를 다시 걸고 자동 진행을 이어 간다.
function cancelDialogFlow() { _gen++; }

// dialog_flow.js는 engine_*.js보다 먼저 로드되므로 네임스페이스를 직접 보장한다.
window.App.Engine = window.App.Engine || {};
window.App.Engine.cancelDialogFlow = cancelDialogFlow;
window.App.Engine.runDialog = runDialog;
window.App.Engine.nextDialogLine = nextDialogLine;
window.App.Engine.dialogEnter = dialogEnter;
window.App.Engine.revealDialogOriginal = revealDialogOriginal;
window.App.Engine.getDialogShown = getDialogShown;

})();
