/* =========================================================
 * Engine navigation & small controls — 카드 이동·모드 전환·플래그 토글
 * - 단어 이동(prevWord / nextWord): 상태 접근은 engine_run.js와 동일하게 App.State.getX()/setX().
 *   자동재생 중 수동 넘기기(◀/▶, 스와이프)는 기존 타이머/TTS를 정리하지 않으면 자동재생과
 *   충돌한다(카드 중복 진행, 사라진 단어의 TTS가 뒤늦게 재생) —
 *   restartAutoPlayFromCurrentIndex()가 정리 후 새 위치에서 재생을 다시 건다. 원단어 블라인드 중이면 볼 줄이 없는 카드는 건너뛴다.
 * - 모드 전환(selectMode): 전역이 아니라 App.Engine.selectMode로만 노출. 상태는 App.State로만 다룬다.
 * - 퀴즈 시작(startQuizFromControl): 재생 중이던 것을 정지하고 번호 0부터 퀴즈를 시작한다. startQuiz()는 core/js/quiz_engine_common.js에 있다.
 * - 외웠음/즐겨찾기(toggleMem / toggleStar): 이 함수들은 버튼 클릭 시점에 호출되므로 App.State는 항상 로드돼 있다.
 * - 각 구간은 별도 IIFE라 지역 이름이 서로 겹치지 않는다.
 * ========================================================= */

(function () {
'use strict';

// 재생 루프 재시작 없이 "지금 나오는 소리만" 끊는다.
// 타이핑 연습 모드처럼 자동 타이머가 없는 모드에서 카드를 넘길 때 쓴다.
function cancelCurrentSpeech() {
    try {
        if (window.App && App.TTS && App.TTS.cancel) App.TTS.cancel();
        else speechSynthesis.cancel();
    } catch (e) { console.warn('[engine_nav.js]', e); }
    try { if (App.TTS.segmentPlayer) App.TTS.segmentPlayer.stop(); }
    catch (e) { console.warn('[engine_nav.js]', e); }
}

// 재생 중 수동 넘기기(prevWord/nextWord) 후 호출: stopApp()과 동일하게 타이머와
// TTS를 모두 정리한 다음, 화면 표시/실행 상태(isRunning, playPauseBtn 등)는
// 건드리지 않고 딱 "다음 카드 재생 루프"만 새 currentIndex로 다시 건다.
// stopApp()을 그대로 쓰지 않는 이유: stopApp()은 isRunning을 false로 내리고
// ▶ 아이콘으로 되돌리는 등 "재생 종료" 부수효과가 있어, 재생을 유지한 채
// 넘기기만 하려는 이 상황에는 맞지 않는다.
function restartAutoPlayFromCurrentIndex() {
    App.Timers.clearAll();
    // cancel()보다 먼저 — 끊긴 소리의 끝 콜백이 옛 체인을 이어 가지 못하게(engine_run.js stopApp과 같은 순서).
    if (typeof App.Engine.invalidatePlayChain === 'function') App.Engine.invalidatePlayChain();
    cancelCurrentSpeech();

    const readingMode = App.State.getSetting('readingMode');
    if (App.State.getCurrentMode() === 'study' && readingMode !== 'off' && readingMode !== 'kor-eng-type') {
        // 독해/영작(자동 타이머) 모드: 새 카드부터 문제 표시(step 0)로 다시 시작.
        App.Reading.restart();
    } else if (typeof App.Engine.playNext === 'function') {
        // 깜박이/SRS 자동재생: 새 카드부터 다시 시작.
        App.Engine.playNext();
    }
}

// 퀴즈 판(진행 중·일시정지)에서는 ◀/▶로 번호를 옮기지 않는다 — 진행 중이면 깜박이 재생 루프가 퀴즈 풀 위에서 돌고,
// 일시정지 중이면 resumeQuiz가 "기록 수 > 번호"로 위치를 정해 같은 문제를 다시 낸다. 오답 처리로 넘기면
// 답한 뒤 다음 문제를 기다리던 중에 누른 것도 오답이 되므로, 막고 안내만 한다(조용히 막으면 고장처럼 보인다).
function blockedByQuiz() {
    if (App.State.getCurrentMode() !== 'quiz') return false;
    if (!App.State.getIsRunning() && !App.Quiz.isQuizPaused()) return false;
    if (App.UI.showToast) App.UI.showToast(App.I18N.pick('퀴즈 중에는 보기를 눌러 답해 주세요', 'During a quiz, answer by tapping a choice'), 2000);
    return true;
}

// 🙈 원단어 블라인드 중이면 보여 줄 파생어·예문이 없는 카드를 넘기는 방향으로 건너뛴다(js/render_stats.js findBlindPlayable).
// 그런 카드가 한 장도 없으면 그냥 다음 칸으로 간다 — 자동재생은 playNext가 끝내 준다.
function _blindTarget(p, idx, dir) {
    const t = App.UI.findBlindPlayable(p, idx, dir);
    return t === -1 ? idx : t;
}

function prevWord() {
    const currentMode = App.State.getCurrentMode();
    if (blockedByQuiz()) return;
    // 🗣️ 회화 모드
    if (currentMode === 'dialog') {
        const currentIndex = App.State.getCurrentIndex();
        // dialogStarOnly 필터가 켜져 있으면 ★ 표시한 문장만 대상으로 이전
        // 인덱스를 찾는다(js/dialog_review.js의 findDialogIndex 참고).
        const prevIdx = (typeof App.Engine.findDialogIndex === 'function')
            ? App.Engine.findDialogIndex(currentIndex, -1)
            : (currentIndex > 0 ? currentIndex - 1 : -1);
        if (prevIdx !== -1) {
            App.State.setCurrentIndex(prevIdx);
            if (App.State.getIsRunning()) {
                // 자동재생 중이던 타이머/TTS를 정리해야 원래 위치로 되돌아가지 않는다.
                App.Timers.clearAll();
                try {
                    if (window.App && App.TTS && App.TTS.cancel) App.TTS.cancel();
                    else speechSynthesis.cancel();
                } catch (e) { App.Diag.swallow('engine_nav.prevWord.cancel', e); }
                window.App.Engine.runDialog(); // 새 위치에서 깨끗하게 재시작
            } else {
                App.UI.updateDisplay();
            }
        }
        return;
    }

    // 단어장 계열 모드(깜박이/퀴즈/독해/SRS)
    const isRunning = App.State.getIsRunning();
    const p = App.Pool.getVisiblePool();
    if (p.length === 0) return;
    App.State.setCurrentIndex(_blindTarget(p, (App.State.getCurrentIndex() - 1 + p.length) % p.length, -1));
    // engine_run.js의 playedCount 보정(App.Engine.adjustPlayedCount 선언부 참고) — 자동
    // 재생 중 뒤로 넘기면 그만큼 "덜 지나간" 것이므로 감소시킨다.
    if (isRunning && typeof window.App.Engine.adjustPlayedCount === 'function') window.App.Engine.adjustPlayedCount(-1);
    if (!isRunning) App.Engine.rememberPickedCard(p[App.State.getCurrentIndex()]);
    App.UI.updateDisplay();

    // ⌨️ 타이핑 연습 모드는 자동 타이머가 없으므로(수동 진행 전용) 재시작 불필요.
    const isTypingPractice = App.State.getSetting('readingMode') === 'kor-eng-type';
    // 타이핑 연습 모드는 자동 타이머가 없어 재생 루프 재시작은 불필요하지만,
    // 이전 문장 TTS는 반드시 끊어야 한다(안 그러면 새 카드 위에서 계속 재생됨).
    if (isRunning) {
        if (isTypingPractice) cancelCurrentSpeech();
        else restartAutoPlayFromCurrentIndex();
    }
}

function nextWord() {
    const currentMode = App.State.getCurrentMode();
    if (blockedByQuiz()) return;
    // 🗣️ 회화 모드
    if (currentMode === 'dialog') {
        if (App.State.getIsRunning()) {
            window.App.Engine.nextDialogLine();
        } else {
            const currentIndex = App.State.getCurrentIndex();
            const dialogScript = App.State.getDialogScript();
            const nextIdx = (typeof App.Engine.findDialogIndex === 'function')
                ? App.Engine.findDialogIndex(currentIndex, 1)
                : (currentIndex < dialogScript.length - 1 ? currentIndex + 1 : -1);
            if (nextIdx !== -1) {
                App.State.setCurrentIndex(nextIdx);
                App.UI.updateDisplay();
            }
        }
        return;
    }

    // 단어장 계열 모드(깜박이/퀴즈/독해/SRS)
    const isRunning = App.State.getIsRunning();
    const p = App.Pool.getVisiblePool();
    if (p.length === 0) return;

    const currentIndex = App.State.getCurrentIndex();
    // "다음"은 넘기기만 한다 — SRS 탭에서도 판정하지 않는다. SRS 판정은 스위치를 켠 채 푼 퀴즈 답으로만 한다
    // (core/js/srs_common.js 머리말 참고 — SRS 탭에서 "외웠음"이 켜진 카드를 넘겨도 정답으로 치지 않는다).

    // 독해/영작 재생 중 마지막 문장 다음은 자동·Enter와 같이 끝낸다(번호 0 + 정지). 폰엔 Enter가 없어 ▶로 넘기는데,
    // 여기만 첫 문장으로 돌아가면 폰과 PC가 끝에서 다르게 끝난다.
    const readingMode = App.State.getSetting('readingMode');
    const isReadingAuto = App.State.getCurrentMode() === 'study' && readingMode !== 'off' && readingMode !== 'kor-eng-type';
    // 타이핑 연습은 평소엔 처음으로 돌아가며 계속하지만, 분할 라운드로 잡은 풀이면 마지막 문항 다음에서 라운드를 마친다
    // (안 그러면 끝이 없어 다음 라운드로 넘어갈 때가 없다).
    const isTypingRound = isRunning && readingMode === 'kor-eng-type' && App.Engine.hasStudyRound();
    if (isRunning && (isReadingAuto || isTypingRound) && currentIndex + 1 >= p.length) {
        App.UI.logStudy(1);
        App.State.setCurrentIndex(0);
        App.Engine.stopApp();
        App.Engine.completeStudyRound();
        return;
    }

    App.State.setCurrentIndex(_blindTarget(p, (currentIndex + 1) % p.length, 1));
    // engine_run.js의 playedCount 보정(App.Engine.adjustPlayedCount 선언부
    // 참고) — 수동으로 다음을 눌러도 카드 하나를 지나간 건 자동재생과 같으므로
    // 함께 세어야, 범위를 다 돈 뒤 stopApp() 대신 한 바퀴 더 순환하는 일이 없다.
    if (isRunning && typeof window.App.Engine.adjustPlayedCount === 'function') window.App.Engine.adjustPlayedCount(1);
    if (isRunning) App.UI.logStudy(1);
    else App.Engine.rememberPickedCard(p[App.State.getCurrentIndex()]);
    App.UI.updateDisplay();

    // ⌨️ 타이핑 연습 모드는 자동 타이머가 없으므로(수동 진행 전용) 재시작 불필요.
    const isTypingPractice = App.State.getSetting('readingMode') === 'kor-eng-type';
    // 타이핑 연습 모드는 자동 타이머가 없어 재생 루프 재시작은 불필요하지만,
    // 이전 문장 TTS는 반드시 끊어야 한다(안 그러면 새 카드 위에서 계속 재생됨).
    if (isRunning) {
        if (isTypingPractice) cancelCurrentSpeech();
        else restartAutoPlayFromCurrentIndex();
    }
}

window.App.Engine = window.App.Engine || {};
window.App.Engine.cancelCurrentSpeech = cancelCurrentSpeech;
window.App.Engine.restartAutoPlayFromCurrentIndex = restartAutoPlayFromCurrentIndex;
window.App.Engine.prevWord = prevWord;
window.App.Engine.nextWord = nextWord;
})();

/* ---- 모드 전환 (selectMode) ---- */
(function () {
'use strict';

function selectMode(mode) {
    App.State.setCurrentMode(mode);
    // try를 유지하는 이유: stopApp은 DOM id를 많이 만지는데, 정지가 실패해도 모드 전환은 계속돼야 한다(안 그러면 모드 버튼이 먹통이 된다).
    try { App.Engine.stopApp(); } catch (e) { console.warn('[selectMode] App.Engine.stopApp error ignored:', e); }
    // 🔀 모드가 바뀌면 풀 구성이 완전히 달라지므로, 다음 재생은 "이어서"가 아니라
    // "이 모드에서의 첫 재생"으로 취급한다(engine_run.js studyHasPlayedThisPool 참고).
    if (typeof window.App.Engine.resetStudyShuffleAnchor === 'function') window.App.Engine.resetStudyShuffleAnchor();

    // 모드 버튼 하이라이트 갱신 (이벤트 객체에 의존하지 않고 항상 안전하게 갱신)
    document.querySelectorAll('.mode-btn').forEach(btn => {
        btn.classList.toggle('active', (btn.getAttribute('data-mode') === mode));
    });
    // 풀스크린 퀵 모드바 버튼도 함께 갱신
    document.querySelectorAll('.fs-modebtn').forEach(btn => {
        btn.classList.toggle('active', (btn.getAttribute('data-mode') === mode));
    });

    document.getElementById('studyControls').style.display = 'none';
    document.getElementById('quizControls').style.display = 'none';
    document.getElementById('srsControls').style.display = 'none';
    document.getElementById('dialogControls').style.display = 'none';

    // #stMsg는 "모드와 무관하게 잠깐 안내"하는 한 줄 상태 메시지(index.html 주석 참고)라
    // 모드를 바꾸면 비운다 — 안 비우면 이전 모드에서 뜬 안내(TTS 오류 안내 등)가 다른 모드 화면에 남는다.
    const stMsgEl = document.getElementById('stMsg');
    if (stMsgEl) stMsgEl.textContent = '';

    // readingMode는 study 컨트롤바에서만 끌 수 있다 — study를 벗어날 때 'off'로 되돌려 다른 모드에 남지 않게 한다.
    if (mode !== 'study' && App.State.getSetting('readingMode') !== 'off') {
        try { App.Reading.setReadingMode('off'); } catch (e) { console.warn('[selectMode] setReadingMode error ignored:', e); }
    }

    if (mode === 'study') {
        document.getElementById('studyControls').style.display = 'flex';
        // 깜박이 분할 라운드가 켜져 있으면 칩에 이번 라운드가 보이게 한다(퀴즈 라운드가 범위를 바꿔 놓았을 수 있다).
        App.UI.syncStudyRound();
    } else if (mode === 'quiz') {
        document.getElementById('quizControls').style.display = 'flex';
        // 분할 라운드가 켜져 있으면 칩에 이번 라운드가 보이게 한다(다른 모드에서 범위가 바뀌었을 수 있다).
        App.UI.syncSplitRound();
    } else if (mode === 'srs') {
        document.getElementById('srsControls').style.display = 'flex';
    } else if (mode === 'dialog') {
        document.getElementById('dialogControls').style.display = 'flex';
    }

    App.UI.updateMobileSrsUI();

    // 쉐도잉 반복 플로팅 버튼 상태/표시 업데이트
    try { App.UI.refreshShadowLoopFloatingVisibility(); } catch (e) { App.Diag.swallow('engine_nav.selectMode.refreshShadowLoopFloatingVisibility', e); }
    try { App.UI.syncShadowLoopFloatingBtn(); } catch (e) { App.Diag.swallow('engine_nav.selectMode.syncShadowLoopFloatingBtn', e); }

    try { App.UI.updateDisplay(); } catch (e) { console.warn('[selectMode] App.UI.updateDisplay error ignored:', e); }
}

window.App.Engine = window.App.Engine || {};
window.App.Engine.selectMode = selectMode;
})();

/* ---- 퀴즈 시작 (startQuizFromControl) ---- */
(function () {
'use strict';

function startQuizFromControl() {
    if (App.State.getVocabulary().length === 0) {
        App.UI.notify(App.I18N.bundle().loadFileFirst);
        return;
    }
    App.State.setCurrentIndex(0);
    App.Engine.stopApp();
    App.Quiz.startQuiz();
}

window.App = window.App || {};
window.App.Engine = window.App.Engine || {};
window.App.Engine.startQuizFromControl = startQuizFromControl;
})();

/* ---- 외웠음/즐겨찾기 토글 ---- */
(function () {
'use strict';

function toggleMem() {
    const currentMode = App.State.getCurrentMode();
    const currentIndex = App.State.getCurrentIndex();

    // 회화 모드는 vocabulary/currentPool이 아니라 dialogScript를 직접 다룬다
    // (updateDisplay()의 dialog 분기와 동일) — 아래 getVisiblePool() 경로는 이 모드를 못 본다.
    if (currentMode === 'dialog') {
        const dialogScript = App.State.getDialogScript();
        const it = dialogScript && dialogScript[currentIndex];
        if (!it) return;
        it.m = !it.m;
        App.Data.saveLocalSoon();
        if (typeof App.State.clearCache === 'function') App.State.clearCache();
        App.UI.updateDisplay();
        return;
    }

    const cur = App.Pool.getVisiblePool()[currentIndex];
    if (!cur) return;
    // 풀 항목이 아니라 vocabulary 원본을 갱신해야 저장/필터에 반영된다.
    const vocabulary = App.State.getVocabulary();
    const it = vocabulary.find(v => v.num === cur.num) || cur;

    // "외웠음"(⭐, m)은 깜박이 전용 표시다 — 깜박이든 SRS 탭이든 SRS 판정은 하지 않는다.
    // SRS 판정은 스위치를 켠 채 푼 퀴즈 답으로만 한다(core/js/srs_common.js 머리말 참고).
    // 저장(지연 저장 예약)과 캐시 비우기는 markFlashcardMemorized가 한다 — 캐시를 먼저 비워야 "외웠음만" 필터가
    // 바뀐 표시를 바로 반영하므로 화면 갱신은 그 뒤에 부른다.
    App.SRS.markFlashcardMemorized(it, !it.m);
    App.UI.updateDisplay();
}

function toggleStar() {
    const currentMode = App.State.getCurrentMode();
    const currentIndex = App.State.getCurrentIndex();

    // toggleMem()과 동일하게, 회화 모드는 dialogScript를 직접 다뤄야 한다.
    if (currentMode === 'dialog') {
        const dialogScript = App.State.getDialogScript();
        const it = dialogScript && dialogScript[currentIndex];
        if (!it) return;
        it.star = !it.star;
        App.Data.saveLocalSoon();
        if (typeof App.State.clearCache === 'function') App.State.clearCache();
        App.UI.updateDisplay();
        return;
    }

    const cur = App.Pool.getVisiblePool()[currentIndex];
    if (!cur) return;
    // 풀 항목이 아니라 vocabulary 원본을 갱신해야 저장/필터에 반영된다(toggleMem과 동일).
    const vocabulary = App.State.getVocabulary();
    const it = vocabulary.find(v => v.num === cur.num) || cur;
    it.star = !it.star;
    App.Data.saveLocalSoon();
    if (typeof App.State.clearCache === 'function') App.State.clearCache();
    App.UI.updateDisplay();
}

window.App = window.App || {};
window.App.Engine = window.App.Engine || {};
window.App.Engine.toggleMem = toggleMem;
window.App.Engine.toggleStar = toggleStar;

})();
