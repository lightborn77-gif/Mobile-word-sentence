/* =========================================================
 * App start/continue/playback loop (startApp / continueApp / playNext / stopApp)
 * - 재생 상태/헬퍼는 IIFE 안에 가두고, playNext/startApp/continueApp/stopApp과
 *   랜덤재생·풀 앵커 헬퍼(resetStudyShuffleAnchor/hasPlayedThisPool 등)는 App.Engine.*로
 *   노출된다(각 선언부 참고). window로 내보내는 건 없다.
 * - 이 파일의 상태 접근(isRunning, currentPool, currentIndex, currentMode,
 *   vocabulary, dialogScript, settings.* 등)은 전부 App.State.getX()/setX() API를
 *   통해서만 이루어진다 (bare 전역변수 직접 참조 없음). engine_nav.js의 모든 구간
 *   (prevWord/nextWord·selectMode·toggleMem 등)도 같은 방식이다.
 * ========================================================= */
// 쉐도잉 관련 상태. dialog_controls.js도 App.Shadow.*를
// 함께 읽고 쓴다 — 이 파일에서 초기화되지만 소비처는 그쪽이 대부분이다.
window.App.Shadow = window.App.Shadow || {
    timer: null,
    stopFlag: false,
    finishFlag: false,
    // 재진입마다 증가하는 세대 번호. stopFlag만으로는 "정지→재시작" 사이에 낀
    // 구세대 speakShadowing() 콜백을 못 걸러내므로, 세대 비교로 무력화한다.
    generation: 0
};

// 여기부터 파일 끝까지 IIFE — 재생 상태(playbackFinished/playedCount/playGeneration 등)와
// 랜덤재생 헬퍼는 이 파일 안에서만 쓰이므로 가두고, 다른 파일이 부르는
// playNext/startApp/continueApp/stopApp만 파일 끝에서 App.Engine으로 내보낸다.
(function () {

// 깜박이(study)/SRS 재생이 풀 전체를 다 돌아서 "자동으로" 끝났는지 추적한다.
// true면 continueApp()이 이어서가 아니라 currentIndex를 0으로 되돌려 처음부터
// 다시 시작한다(사용자가 직접 일시정지한 경우는 켜지지 않아 이어서 재생됨).
let playbackFinished = false;

// 깜박이 분할 라운드(App.StudyRounds)로 잡은 지금 풀의 라운드. 풀을 끝까지 돌아 저절로 끝날 때만 위치를 넘긴다 —
// 중간에 범위·필터·파일을 바꾸면(resetStudyShuffleAnchor) 버려서 다 안 본 라운드가 넘어가지 않게 한다.
let studyRound = null;

// 이 풀에서 재생을 시작한 적이 있는지 추적한다. 있으면 continueApp()·독해(startReading)가
// currentPool/currentIndex를 안 건드리고 그대로 이어가고(스페이스바 연타로 진행 위치가
// 안 바뀌게), 일시정지 중 화면도 currentPool을 가리킨다(App.Pool.getVisiblePool).
// 풀이 통째로 바뀌는 지점(resetStudyShuffleAnchor)에서만 false로 리셋된다.
let studyHasPlayedThisPool = false;

// 실제로 표시한 카드 수. currentIndex(진행상태바 위치)만으로 종료를 판정하면
// 연타 시 오판할 수 있어, pool.length 도달 여부를 이 값으로 별도 확인한다.
let playedCount = 0;

// 정지 중 ◀/▶로 고른 카드. 새로 시작할 때도 화면에 이 카드가 그대로면 1번이 아니라 여기부터 재생한다.
let pickedCard = null;

// playNext() 재생 체인의 세대 번호. speakWordWithCallback의 콜백은 setTimeout이
// 아니라 TTS onend/onerror 이벤트로 실행되어 App.Timers.clearAll()로 취소되지
// 않으므로, 일시정지 후 뒤늦게 도착한 콜백이 다음 카드 전환과 겹칠 수 있다 —
// stopApp()과 invalidatePlayChain()(재생 중 ◀/▶)이 세대를 증가시켜 구세대 콜백을 걸러낸다.
let playGeneration = 0;

// ============================================
// 🔀 깜박이(study) 랜덤재생
// ============================================
// 풀이 바뀌는 시점(랜덤재생을 켜는 순간, 파일/필터/범위 변경)에만 currentPool을 한 번 물리적으로 섞어둔다.
// 일시정지→재개마다 다시 섞으면 진행상태바가 튀고, 배열 자체를 섞어두면 currentIndex/진행상태바/다음 카드
// 계산을 그대로 재사용할 수 있다.

// arr을 복사해 Fisher-Yates로 섞되 keepIndex 위치는 그대로 둔다(화면이 안 튀게). -1이면 전부 섞는다.
function _shuffleArrayExceptIndex(arr, keepIndex) {
    const result = arr.slice();
    const slots = result.map((_, i) => i).filter(i => i !== keepIndex);
    for (let i = slots.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const a = slots[i], b = slots[j];
        [result[a], result[b]] = [result[b], result[a]];
    }
    return result;
}

// 섞기 전 순서. 랜덤재생을 끌 때 이걸로 되돌린다 — 필터 목록(getFiltered)을 다시 부르면 검색 결과로 돌던
// 풀이 리스트 전체로 바뀐다. 풀이 통째로 바뀌면(resetStudyShuffleAnchor) 버린다.
let _unshuffledPool = null;

// 지금의 currentPool을 즉시 랜덤 순서로 바꾼다(지금 카드는 그 자리 유지).
function _shuffleCurrentStudyPool() {
    const pool = App.State.getCurrentPool();
    if (!Array.isArray(pool) || pool.length < 2) return;
    const idx = App.State.getCurrentIndex();
    const anchorIdx = (idx >= 0 && idx < pool.length) ? idx : 0;
    if (!_unshuffledPool) _unshuffledPool = pool;
    App.State.setCurrentPool(_shuffleArrayExceptIndex(pool, anchorIdx));
}

// 아래 IIFE는 bare 전역을 만들지 않고 App.Engine.*로만 노출한다 — playedCount/studyHasPlayedThisPool은
// 위 top-level let을 클로저로 읽고 쓴다(playNext()/continueApp()과 같은 변수).
(function () {
'use strict';

// 풀이 통째로 바뀌는 지점(selectMode·범위/필터·파일 로드·독해 모드 변경)에서 부른다.
// 다음 재생은 새 풀로 처음부터 시작하고, 정지 중 화면도 원래 순서 목록으로 돌아간다. 멈춰 둔 퀴즈 판도 버린다.
function resetStudyShuffleAnchor() {
    studyHasPlayedThisPool = false;
    studyRound = null;
    _unshuffledPool = null;
    pickedCard = null;
    // playedCount도 함께 리셋해야 한다 — 안 그러면 새 풀이 이전보다 짧을 때
    // 시작하자마자 곧바로 끝난 것으로 오판한다.
    playedCount = 0;
    if (window.App.Quiz && typeof window.App.Quiz.abandonQuiz === 'function') window.App.Quiz.abandonQuiz();
}

// 독해(js/reading_playback.js startReading)는 continueApp을 거치지 않으므로 풀을 잡았을 때 직접 알린다.
function markPoolStarted() {
    studyHasPlayedThisPool = true;
    playbackFinished = false;
}

// engine_nav.js의 nextWord()/prevWord()로 자동재생 중(isRunning) 수동으로 카드를 넘기면 playedCount와 무관하게
// currentIndex만 바뀐다 — 그러면 playedCount가 실제로 지나간 카드 수보다 적게 세어져, 범위를 다 돈 뒤에도
// pool.length에 못 미쳐 stopApp() 대신 한 바퀴 더 순환한다(수동 넘기기를 한 번이라도 하면 범위 재생이 끝나도
// 또 반복됨). 수동 넘기기도 "카드 하나를 지나갔다"는 점은 같으므로 engine_nav.js가
// App.Engine.adjustPlayedCount로 playedCount를 함께 보정한다.
function adjustPlayedCount(delta) {
    playedCount = Math.max(0, playedCount + delta);
}

// 랜덤재생 토글. App.Engine.toggleStudyShuffle로 노출(ui_bindings.js가 클릭
// 시점에 참조 — 그때는 이 파일이 이미 로드되어 있어 문제없다).
function toggleStudyShuffle() {
    const next = App.Settings.toggle('studyShuffle');
    try {
        if (typeof window.App.UI.uiUpdateStudyShuffleChip === 'function') window.App.UI.uiUpdateStudyShuffleChip(next);
    } catch (e) { console.warn('[engine_run.js]', e); }

    if (App.State.getCurrentMode() !== 'study') return next;

    const pool = App.State.getCurrentPool();
    if (!Array.isArray(pool) || pool.length === 0) return next;

    if (next) {
        _shuffleCurrentStudyPool();
    } else {
        // 섞기 전 순서로 되돌리고, 지금 보던 단어의 원래 위치로 currentIndex를
        // 다시 맞춘다(화면이 안 바뀌게).
        const cur = pool[App.State.getCurrentIndex()];
        const original = _unshuffledPool || ((typeof App.SRS.getFiltered === 'function') ? App.SRS.getFiltered() : pool);
        _unshuffledPool = null;
        App.State.setCurrentPool(original);
        if (cur) {
            const restoredIdx = original.findIndex(v => v && v.num === cur.num);
            if (restoredIdx >= 0) App.State.setCurrentIndex(restoredIdx);
        }
    }
    return next;
}

window.App = window.App || {};
window.App.Engine = window.App.Engine || {};
window.App.Engine.resetStudyShuffleAnchor = resetStudyShuffleAnchor;
window.App.Engine.hasPlayedThisPool = () => studyHasPlayedThisPool;
window.App.Engine.markPoolStarted = markPoolStarted;
window.App.Engine.takeStudyPool = takeStudyPool;
window.App.Engine.completeStudyRound = completeStudyRound;
window.App.Engine.hasStudyRound = () => !!studyRound;
window.App.Engine.adjustPlayedCount = adjustPlayedCount;
window.App.Engine.rememberPickedCard = (card) => { pickedCard = card || null; };
window.App.Engine.toggleStudyShuffle = toggleStudyShuffle;
})();

// 깜박이 탭(깜박이·독해·영작)에서 새 풀을 잡을 때 부른다. 분할 라운드가 켜져 있으면 이번 라운드로 범위를 맞추고
// (빈 라운드는 건너뜀) 그 라운드를 기억한다. 검색 결과 강제 풀은 라운드가 아니다.
function takeStudyPool() {
    if (App.State.getCurrentMode() !== 'study' || Array.isArray(App.Pool.forcedStudyPool)) {
        studyRound = null;
        return App.Pool.getStudyPool();
    }
    const prepared = App.StudyRounds.prepareRoundWithPool(() => App.Pool.getStudyPool());
    studyRound = prepared.pool.length ? prepared.round : null;
    return prepared.pool;
}

// 라운드를 끝까지 봤을 때(깜박이 자연 종료·독해 마지막 문장·타이핑 연습 마지막 문항 다음) 정지한 뒤 부른다.
// 위치를 넘기고 끝난 라운드·다음 라운드를 알린다. 라운드로 잡은 풀이 아니면 아무것도 안 한다.
function completeStudyRound() {
    const run = studyRound;
    studyRound = null;
    const done = run ? App.StudyRounds.complete(run) : null;
    if (!done) return;
    // 독해·영작은 끝난 뒤 ▶를 이어서 재생(같은 풀)으로 받으므로, 다음 라운드 풀을 새로 잡게 표시를 지운다.
    studyHasPlayedThisPool = false;
    const nx = done.next || { start: '', end: '' };
    const vars = { start: done.start, end: done.end, nstart: nx.start, nend: nx.end, lap: done.laps + 1, laps: done.laps };
    const msg = done.wrapped
        ? App.I18N.t('reportSplitWrapped', '🎉 한 바퀴 완주! (라운드 {start}-{end}) · {laps}바퀴 마침', vars)
        : App.I18N.t('reportSplitDone', '📚 라운드 {start}-{end} 완료 · {lap}바퀴째 · 다음 {nstart}-{nend}', vars);
    if (App.UI.showToast) App.UI.showToast(msg, 5000); else App.UI.notify(msg);
}

// 풀을 다 돌아 저절로 끝났을 때.
function finishPlayback() {
    playbackFinished = true;
    stopApp();
    completeStudyRound();
}

function playNext() {
    if (!App.State.getIsRunning()) return;

    // 🙈 원단어 블라인드: 보여 줄 파생어·예문이 없는 카드는 건너뛴다. 건너뛴 카드도 playedCount에 세야
    // 한 바퀴를 다 돌았을 때 멈춘다(그런 카드만 남았으면 바로 끝난다).
    const _blind = App.UI.studyBlindKinds();
    if (_blind) {
        const pool = App.State.getCurrentPool();
        const target = App.UI.findBlindPlayable(pool, App.State.getCurrentIndex(), 1);
        if (target === -1) {
            finishPlayback();
            return;
        }
        let skipped = (target - App.State.getCurrentIndex() + pool.length) % pool.length;
        while (skipped-- > 0) {
            playedCount++;
            if (playedCount >= pool.length) {
                finishPlayback();
                return;
            }
        }
        App.State.setCurrentIndex(target);
    }

    App.UI.updateDisplay();

    const speed = App.State.getSetting('speed') * 1000;

    // 이 호출이 속한 재생 체인의 세대를 기억해둔다 — 뒤늦게 실행되는 콜백이
    // 구세대인지 비교하기 위함(위 playGeneration 선언부 참고).
    const myPlayGen = playGeneration;

    if (App.State.getSetting('autoSpeak')) {
        const pool = App.State.getCurrentPool();
        const idx = App.State.getCurrentIndex();
        const word = pool[idx].word;

        // 🃏 studyRevealMode가 이 카드에서 단어를 늦게 보여주는 중이면(meaningFirst
        // 방향 — render_stats.js의 updateDisplay()가 바로 위에서 이미 결정해뒀다),
        // TTS도 그 시점까지 늦춰서 화면보다 소리가 먼저 답을 말해버리는 걸 막는다.
        const _reveal = (typeof App.Engine.getStudyRevealState === 'function') ? App.Engine.getStudyRevealState() : null;
        const _speakDelay = (_reveal && _reveal.mode !== 'off' && _reveal.direction === 'meaningFirst') ? _reveal.delayMs : 0;

        // 카드가 뜬 시각 기준으로 최소 speed(ms)는 보장하고, TTS가 더 오래
        // 걸리면 TTS 종료 뒤 500ms 여유를 두고 넘어간다(둘 중 늦은 쪽 기준).
        const cardShownAt = Date.now();

        // 🃏 깜박이 자동 읽기(studyAutoRead): 단어 뒤에 파생어·예문 줄을 펼치며 차례로 읽고, 다 읽은 뒤에
        // 아래 "늦은 쪽" 규칙으로 넘어간다. 카드에 안 보이는 줄(빈 칸, 공개 방식이 동시 표시가 아님)은 건너뛴다.
        const _autoRead = App.State.getSetting('studyAutoRead');
        const _extraKinds = _blind || { derivative: ['derivative'], example: ['example'], both: ['derivative', 'example'] }[_autoRead] || [];
        const _readExtras = (i, done) => {
            // 콜백은 TTS 이벤트로도 오므로 줄마다 세대·재생 여부를 다시 본다(중간에 멈추면 남은 줄을 안 읽음).
            if (!App.State.getIsRunning() || myPlayGen !== playGeneration) return;
            if (i >= _extraKinds.length) { done(); return; }
            const raw = App.UI.openCardExtraForAutoRead(_extraKinds[i]);
            if (!raw) { _readExtras(i + 1, done); return; }
            // 줄 사이를 조금 띄운다 — 붙여 읽으면 단어와 파생어가 한 덩어리로 들린다.
            App.Timers.setTimeout(() => {
                if (!App.State.getIsRunning() || myPlayGen !== playGeneration) return;
                App.TTS.speakLineWithCallback(raw, () => _readExtras(i + 1, done));
            }, 300);
        };

        const _doSpeak = () => {
            if (!App.State.getIsRunning() || myPlayGen !== playGeneration) return;
            const _afterWord = () => _readExtras(0, () => {
            // 이 콜백은 TTS 이벤트(onend/onerror)로 실행되어 App.Timers.clearAll()로
            // 취소되지 않으므로, 세대가 바뀌었으면(그 사이 stopApp 호출됨) 무시한다.
            if (myPlayGen !== playGeneration) return;

            const elapsed = Date.now() - cardShownAt;
            const remaining = Math.max(speed - elapsed, 500);
            App.Timers.setTimeout(() => {
                if (!App.State.getIsRunning() || myPlayGen !== playGeneration) return;

                const pool = App.State.getCurrentPool();
                const nextIndex = App.State.getCurrentIndex() + 1;
                playedCount++;
                // 전체를 한 바퀴 다 돌면(마지막 카드까지 다 보여줬으면) 자동으로
                // 멈춘다. 인덱스만으로 끝을 판정하면 연타로 인한 겹친 재진입 시
                // 오판할 수 있어, 실제로 표시한 카드 수(playedCount)가 pool.length에
                // 도달했을 때만 종료하고 그 전엔 순환시켜 계속 진행한다.
                if (nextIndex >= pool.length) {
                    if (playedCount >= pool.length) {
                        finishPlayback();
                        return;
                    }
                    App.State.setCurrentIndex(0);
                } else {
                    App.State.setCurrentIndex(nextIndex);
                }
                App.UI.logStudy(1);
                playNext();
            }, remaining);
            });
            // 블라인드면 원단어는 읽지 않고 파생어·예문부터.
            if (_blind) _afterWord();
            else App.TTS.speakWordWithCallback(word, _afterWord);
        };

        if (_speakDelay > 0) {
            App.Timers.setTimeout(_doSpeak, _speakDelay);
        } else {
            _doSpeak();
        }
    } else {
        App.Timers.setTimeout(() => {
            // App.Timers.clearAll()이 stopApp()에서 이 타이머 자체를 지우므로
            // 보통은 여기까지 도달하지 않지만, 위 autoSpeak 분기와 동일한
            // 세대 체크를 일관되게 걸어 방어를 이중화한다.
            if (!App.State.getIsRunning() || myPlayGen !== playGeneration) return;

            // 여기선 SRS 판정(updateSRS)을 하지 않는다 — SRS 판정은 스위치를 켠 퀴즈 답으로만 한다
            // (engine_nav.js의 nextWord()도 같다 — core/js/srs_common.js 머리말 참고).

            const pool = App.State.getCurrentPool();
            const nextIndex = App.State.getCurrentIndex() + 1;
            playedCount++;
            // 위 autoSpeak 분기와 동일하게, 실제로 본 카드 수(playedCount)가
            // pool.length에 도달했을 때만 종료한다.
            if (nextIndex >= pool.length) {
                if (playedCount >= pool.length) {
                    finishPlayback();
                    return;
                }
                App.State.setCurrentIndex(0);
            } else {
                App.State.setCurrentIndex(nextIndex);
            }
            App.UI.logStudy(1);
            playNext();
        }, speed);
    }
}

// 재생이 시작/재개될 때 공통으로 하는 화면 정리: 재생 버튼 아이콘,
// 🔁 쉐도잉 반복 플로팅 버튼 표시/상태, 🔆 화면 꺼짐 방지.
function _onPlaybackStarted() {
    const pp = document.getElementById('playPauseBtn');
    if (pp) pp.textContent = '⏸';

    try { App.UI.refreshShadowLoopFloatingVisibility(); } catch (e) { App.Diag.swallow('engine_run._onPlaybackStarted.refreshShadowLoopFloatingVisibility', e); }
    try { App.UI.syncShadowLoopFloatingBtn(); } catch (e) { App.Diag.swallow('engine_run._onPlaybackStarted.syncShadowLoopFloatingBtn', e); }
    try { App.Engine.WakeLock.acquire(); } catch (e) { App.Diag.swallow('engine_run._onPlaybackStarted.acquire', e); }
}

function continueApp() {
    // 이미 재생 중이면(스페이스바 연타 등) 무시한다. 이 함수는 동기라 호출끼리
    // 겹칠 수 없고, setIsRunning(true)가 아래에서 바로 실행되므로 이 검사로 충분하다.
    if (App.State.getIsRunning()) return;

    const currentMode = App.State.getCurrentMode();

    // 이미 이 풀에서 재생을 시작한 적 있으면(일시정지 → 재개일 뿐이면) 풀을
    // 다시 조회하지 않고 currentPool/currentIndex를 그대로 유지한 채 이어간다
    // — 연타해도 진행 위치/순서가 안 바뀐다는 원칙.
    const _needsPoolRebuild = !studyHasPlayedThisPool || playbackFinished;

    if (!_needsPoolRebuild) {
        pickedCard = null;
        App.State.setIsRunning(true);
        _onPlaybackStarted();
        playNext();
        return;
    }

    // 풀을 새로 잡기 전에 읽는다 — takeStudyPool 뒤에는 화면 목록이 달라질 수 있다. 고른 뒤 다른 경로로
    // 위치가 바뀌었으면 화면 카드와 어긋나므로 버린다.
    const picked = pickedCard && App.Pool.getVisiblePool()[App.State.getCurrentIndex()];
    const startCard = picked && picked.num === pickedCard.num ? picked : null;

    // 검색결과 강제 풀(forcedStudyPool)도 여기서 소비된다(core/js/study_pool_common.js).
    const p = takeStudyPool();

    if (p.length === 0) {
        App.UI.notify(currentMode === 'srs' ? App.I18N.bundle().noSRSToday : App.I18N.bundle().noWordsMatch);
        return;
    }

    // 여기 도달했다는 건 풀 구성이 달라졌거나(범위/필터/파일 변경으로 resetStudyShuffleAnchor 호출) 풀을 다 돌고
// 자동 정지된 뒤 다시 시작한다는 뜻이다. 어느 쪽이든 이전 풀의 위치(currentIndex)는 새 풀에서 의미가 없으므로
// (범위를 벗어났을 수도 있다) 고른 카드가 없으면 0번부터 다시 시작한다.
// ⚠️ 자연 종료(playbackFinished)일 때만 0으로 리셋하면 안 된다 — "일시정지 → 범위 재지정(예: 100개)
// → 재생"에서 currentIndex가 옛 풀의 위치(예: 47번)에 남아 47번부터 끝까지 간 뒤 0번으로 되감아 마저 돈다.
// 사용자에게는 "100개를 다 재생했는데 처음부터 다시 재생되는" 버그로 보인다.
    const startIdx = startCard ? p.findIndex(v => v.num === startCard.num) : -1;
    pickedCard = null;
    // 중간에서 시작하면 그 앞은 본 것으로 쳐서 마지막 카드에서 멈춘다.
    playedCount = Math.max(startIdx, 0);
    App.State.setCurrentIndex(Math.max(startIdx, 0));
    playbackFinished = false;

    App.State.setIsRunning(true);
    App.State.setCurrentPool(p);
    // 랜덤재생이 켜져 있으면 새 풀을 여기서 한 번만 섞는다(위 섹션 참고). 고른 카드가 없으면 첫 카드까지 섞고,
    // 있으면 맨 앞에 두고 나머지를 섞어 전부 한 번씩 돈다.
    _unshuffledPool = null;
    if (currentMode === 'study' && App.State.getSetting('studyShuffle')) {
        _unshuffledPool = p;
        const ordered = startIdx < 0 ? p : [p[startIdx], ...p.slice(0, startIdx), ...p.slice(startIdx + 1)];
        App.State.setCurrentPool(_shuffleArrayExceptIndex(ordered, startIdx < 0 ? -1 : 0));
        App.State.setCurrentIndex(0);
        playedCount = 0;
    }
    // 이 풀에서 재생이 실제로 시작되었음을 기록 — 다음번 continueApp() 호출부터는
    // (풀을 다 돌기 전까지는) 순수 토글로만 동작한다(위 _needsPoolRebuild 참고).
    studyHasPlayedThisPool = true;

    _onPlaybackStarted();
    playNext();
}

function startApp() {
    const currentMode = App.State.getCurrentMode();

    // 🗣️ 회화 모드 - 최우선 체크
    if (currentMode === 'dialog') {
        const dialogScript = App.State.getDialogScript();
        if (dialogScript.length === 0) {
            App.UI.notify(App.I18N.t('loadDialogFirst', '대화 파일을 먼저 로드해 주세요'));
            return;
        }
        App.State.setIsRunning(true);
        if (App.State.getCurrentIndex() >= dialogScript.length) {
            App.State.setCurrentIndex(0);
        }

        // dialogStarOnly(★만 보기) 필터가 켜져 있으면 시작/재개 인덱스를 가장
        // 가까운 ★ 문장으로 맞춘다. 단, 쉐도잉은 dialogScript[i]/[i+1]을 A/B
        // 인접 쌍으로 직접 계산하므로(dialog_controls.js), 임의의 ★ 인덱스로
        // 스냅하면 짝이 어긋난다 — 쉐도잉 중엔 이 필터를 적용하지 않는다.
        const shadowingOn = !!App.State.getSetting('shadowingMode');
        if (!shadowingOn && App.State.getSetting('dialogStarOnly') && typeof App.Engine.findValidDialogIndex === 'function') {
            const validIdx = App.Engine.findValidDialogIndex(App.State.getCurrentIndex());
            if (validIdx === -1) {
                App.State.setIsRunning(false);
                const _t = App.I18N.bundle();
                App.UI.notify(_t.noStarredDialog || '별표 표시한 문장이 없습니다');
                return;
            }
            App.State.setCurrentIndex(validIdx);
        }

        _onPlaybackStarted();
        window.App.Engine.runDialog();
        return;
    }

    // 회화 외 모드의 ▶·Space·검색결과 재생은 js/reading_playback.js startPlayback이 모드별로 나눈다.
    if (currentMode === 'quiz') {
        App.Quiz.startQuiz();
        return;
    }
    continueApp();
}

// ---------------------------------------------------------
// stopApp
// (App.Engine.stopApp으로 내보내진다. engine.js의 App.Engine.stop()은 별개의 단순 정지.)
// ---------------------------------------------------------

function stopApp() {
    App.State.setIsRunning(false);

    // ⚠️ cancel() 호출보다 세대를 먼저 증가시켜야 한다 — cancel()이 동기적으로
    // onend/onerror 콜백을 유발할 수 있는데, 그때 세대가 아직 안 바뀌어 있으면
    // 콜백이 자신을 최신 체인으로 착각해 새 setTimeout을 예약해버린다.
    playGeneration++;

    // App.Dispatch는 함수가 아니라 {register, unregister, execute} 객체다 —
    // execute()를 거쳐야 STOP_ALL 핸들러(clearAll/TTS.cancel/setIsRunning)가 실제로 실행된다.
    try { if (window.App && App.Dispatch && App.Dispatch.execute) App.Dispatch.execute('STOP_ALL'); } catch (e) { console.warn('[engine_run.js]', e); }
    try { if (window.App && App.TTS && App.TTS.cancel) App.TTS.cancel(); else speechSynthesis.cancel(); } catch (e) { console.warn('[engine_run.js]', e); } // 음성 중지
    try { if (App.TTS.segmentPlayer) App.TTS.segmentPlayer.stop(); } catch (e) { console.warn('[engine_run.js]', e); }
    App.Reading.reset(); // 🔍 독해모드 상태 초기화
    // 퀴즈는 정지해도 판이 남아 이어 풀 수 있으니(App.Quiz.resumeQuiz) 멈춰 있는 시간은 시계에서 뺀다.
    if (App.Quiz && App.Quiz.setClockPaused) App.Quiz.setClockPaused(true);
    if (App.Quiz && App.Quiz.View && App.Quiz.View.detachOx) App.Quiz.View.detachOx();

    // 🔆 화면 꺼짐 방지 해제 (재생 중단)
    try { App.Engine.WakeLock.release(); } catch (e) { App.Diag.swallow('engine_run.stopApp.release', e); }

    // 수동 답보기 버튼 숨기기
    const manualBtn = document.getElementById('manualAnswerBtn');
    if (manualBtn) manualBtn.style.display = 'none';

    // 🎧 쉐도잉 정리
    App.Shadow.stopFlag = true;
    App.Shadow.generation++; // 정지 시점의 체인을 확실히 구세대로 만들어, 잔여 콜백을 무력화한다.
    if (App.Shadow.timer) {
        App.Timers.clearTimeout(App.Shadow.timer);
        App.Shadow.timer = null;
    }
    const btn = document.getElementById('shadowFinishBtn');
    if (btn) btn.style.display = 'none';

    const pp = document.getElementById('playPauseBtn');
    if (pp) pp.textContent = '▶';

    // 🔁 쉐도잉 반복 플로팅 버튼 숨김
    try { App.UI.refreshShadowLoopFloatingVisibility(); } catch (e) { App.Diag.swallow('engine_run.stopApp.refreshShadowLoopFloatingVisibility', e); }
    const qopt = document.getElementById('quizOpt');
    if (qopt) qopt.style.display = 'none';
    try { App.UI.updateDisplay(); } catch (e) { console.warn('[stopApp] updateDisplay error ignored:', e); }
}

// 재생을 멈추지 않고 체인만 갈아 끼울 때(engine_nav.js의 재생 중 ◀/▶) 옛 체인을 무력화한다. 소리를 끊으면 그 끝 콜백이
// 같은 세대로 남아 다음 카드 예약을 하나 더 걸어, 새 체인과 겹쳐 카드가 두 배로 빨리 넘어간다.
function invalidatePlayChain() { playGeneration++; }

window.App.Engine.invalidatePlayChain = invalidatePlayChain;
window.App.Engine.playNext = playNext;
window.App.Engine.continueApp = continueApp;
window.App.Engine.startApp = startApp;
window.App.Engine.stopApp = stopApp;
})();
