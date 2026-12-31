/* =========================================================
 * Fullscreen capsule bars — 컨트롤 바(이전·재생·다음·모드·세부 메뉴·접기) + 모드 바(단어·퀴즈·회화·SRS) + 세부 메뉴 바
 * (App.UI.toggleFsControls / App.UI.__setFsActive), 풀스크린 토글(App.UI.toggleStudyFullscreen),
 * 카드 터치 제스처(롱프레스→컨트롤 바 열기·접기, 더블탭→"외웠음" 토글(퀴즈 제외), 스와이프→이전/다음)
 * 바들은 자동으로 사라지지 않는다. 열고 닫는 것은 사용자가 정한다:
 *   카드 길게 누르기·B 키(ui_keyboard.js handleFsBarKey, PC용) = 컨트롤 바 열기/접기, ⌄ = 접기, 모드 아이콘 = 모드 바 열기/닫기,
 *   ⚙ = 지금 모드의 세부 메뉴(범위·속도·음성·크기·필터 …) 바 열기/닫기.
 * 세부 메뉴 아이콘은 새 기능이 아니라 화면 위쪽 칩(control-chip)을 그대로 눌러 주는 것이라, 팝업 동작이 칩과 똑같다.
 * 컨트롤 바를 접으면 모드 바·세부 메뉴 바도 같이 접힌다. 풀스크린을 나가면 셋 다 접어서, 다시 들어올 때 카드만 보인다.
 * 바 요소·제스처 상태는 각 구간만 쓰므로 구간(IIFE) 안에 둔다.
 * ========================================================= */

(function () {
'use strict';

const modeBar = App.UI.$id('fsModeBar');
const ctlBar = App.UI.$id('fsControlBar');
const subBar = App.UI.$id('fsSubBar');
if (!modeBar || !ctlBar || !subBar) return;

// 모드별 세부 메뉴: [칩의 data-bind, 아이콘(24x24 선 아이콘), 한글 이름, 영어 이름]. 칩이 없으면 그 항목은 건너뛴다.
const ICON = {
    range: '<path d="M12 21s-6-5.2-6-10a6 6 0 0 1 12 0c0 4.8-6 10-6 10z"/><circle cx="12" cy="11" r="2"/>',
    speed: '<path d="M13 3L5 13h6l-1 8 8-10h-6z"/>',
    voice: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4"/>',
    size: '<path d="M4 18l5-12 5 12M6 14h6M15 18l3-7 3 7M16 16h4"/>',
    reading: '<path d="M4 5h6a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h6z"/>',
    filter: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
    quiz: '<path d="M4 7l2 2 3-3M12 8h8M4 16l2 2 3-3M12 17h8"/>',
    srs: '<path d="M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5"/>',
    dialog: '<path d="M5 5h14v10H10l-5 4z"/>',
    jump: '<path d="M5 6h14M5 12h14M5 18h8"/>',
    print: '<path d="M7 9V4h10v5M7 17H5v-6h14v6h-2M7 14h10v6H7z"/>'
};
const SUB_MENU = {
    study: [['show-range-popup', 'range', '범위', 'Range'], ['show-speed-popup', 'speed', '속도', 'Speed'], ['show-tts-settings-popup', 'voice', '음성 설정', 'Voice'],
        ['show-size-popup', 'size', '글자 크기', 'Size'], ['show-reading-popup', 'reading', '독해영작', 'Reading'], ['show-filter-popup', 'filter', '필터', 'Filter'], ['show-vocab-search', 'search', '단어검색', 'Word Search']],
    quiz: [['show-range-popup', 'range', '범위', 'Range'], ['show-quiz-settings-popup', 'quiz', '퀴즈설정', 'Quiz Settings'], ['show-vocab-search', 'search', '단어검색', 'Word Search']],
    srs: [['show-range-popup', 'range', '범위', 'Range'], ['show-srs-settings-popup', 'srs', 'SRS 설정', 'SRS Settings'], ['show-filter-popup', 'filter', '필터', 'Filter'], ['show-vocab-search', 'search', '단어검색', 'Word Search']],
    dialog: [['show-dialog-settings-popup', 'dialog', '회화 설정', 'Dialog Settings'], ['show-tts-settings-popup', 'voice', '음성 설정', 'TTS Settings'],
        ['show-dialog-jump-popup', 'jump', '문장 이동', 'Jump to Line'], ['print-dialog-script', 'print', '대본 출력', 'Print Script']]
};

function renderSubBar() {
    subBar.textContent = '';
    (SUB_MENU[currentMode()] || SUB_MENU.study).forEach(([bind, icon, ko, en]) => {
        const chip = document.querySelector('[data-bind="' + bind + '"]');
        if (!chip) return;
        const btn = document.createElement('button');
        btn.className = 'fs-ctl';
        btn.type = 'button';
        const label = App.I18N.pick(ko, en);
        btn.setAttribute('aria-label', label);
        btn.title = label;
        btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICON[icon] + '</svg>';
        // 화면 위쪽 칩을 그대로 눌러 준다(숨겨진 모드의 칩이어도 click()은 동작한다).
        btn.addEventListener('click', () => chip.click());
        subBar.appendChild(btn);
    });
}

function currentMode() {
    return (window.App && App.State && App.State.getCurrentMode && App.State.getCurrentMode()) || 'study';
}

function setOpen(bar, open) {
    bar.classList.toggle('hidden', !open);
    bar.setAttribute('aria-hidden', open ? 'false' : 'true');
}

function __setFsActive(mode){
    modeBar.querySelectorAll('.fs-modebtn').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });
}

function setModeBarOpen(open) {
    setOpen(modeBar, open);
    const toggle = App.UI.$id('fsModeToggle');
    if (toggle) { toggle.classList.toggle('active', open); toggle.setAttribute('aria-expanded', open ? 'true' : 'false'); }
    if (open) __setFsActive(currentMode());
}

function setSubBarOpen(open) {
    if (open) renderSubBar();
    setOpen(subBar, open);
    const toggle = App.UI.$id('fsSettingsBtn');
    if (toggle) { toggle.classList.toggle('active', open); toggle.setAttribute('aria-expanded', open ? 'true' : 'false'); }
}

// force: true=열기, false=접기, 생략=반대로. 풀스크린이 아니면 아무것도 안 한다.
function toggleFsControls(force) {
    if (!document.body.classList.contains('study-fullscreen')) return;
    const open = (typeof force === 'boolean') ? force : ctlBar.classList.contains('hidden');
    setOpen(ctlBar, open);
    if (!open) { setModeBarOpen(false); setSubBarOpen(false); }
}

App.UI.$id('fsMinimizeBtn').addEventListener('click', () => toggleFsControls(false));
App.UI.$id('fsModeToggle').addEventListener('click', () => setModeBarOpen(modeBar.classList.contains('hidden')));
// 모드를 고르면 모드 바는 접는다(고른 모드로 바뀐 화면을 바로 보게). 선택 처리 자체는 ui_bindings.js의 fs-select-mode가 한다.
modeBar.addEventListener('click', (e) => {
    if (!e.target.closest('.fs-modebtn')) return;
    setModeBarOpen(false);
    // 모드가 바뀐 뒤의 세부 메뉴로 다시 그린다(selectMode가 끝난 다음 틱에).
    (App.Timers ? App.Timers.setTimeout : setTimeout)(() => { if (!subBar.classList.contains('hidden')) renderSubBar(); }, 0);
});
// ⚙: 지금 모드의 세부 메뉴 바를 열고 닫는다.
App.UI.$id('fsSettingsBtn').addEventListener('click', () => setSubBarOpen(subBar.classList.contains('hidden')));

// 재생 버튼 글자는 하단 네비의 재생 버튼(playPauseBtn)을 따라간다 — 재생 상태를 두 곳에서 따로 관리하지 않으려고.
const mainPlay = App.UI.$id('playPauseBtn');
const fsPlay = App.UI.$id('fsPlayBtn');
if (mainPlay && fsPlay) {
    const syncPlay = () => { fsPlay.textContent = mainPlay.textContent; };
    syncPlay();
    new MutationObserver(syncPlay).observe(mainPlay, { childList: true, characterData: true, subtree: true });
}

// 풀스크린을 나가면 세 바를 모두 접는다.
new MutationObserver(() => {
    if (!document.body.classList.contains('study-fullscreen')) { setOpen(ctlBar, false); setModeBarOpen(false); setSubBarOpen(false); }
    else applyStackPos();
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });

// ── 캡슐 바 끌어 옮기기 ──────────────────────────────────────
// 바 묶음(#fsStack) 아무 곳이나 누른 채 8px 넘게 움직이면 끌기가 시작되고, 그때는 손을 떼도 버튼이 눌리지 않는다
// (덜 움직이고 떼면 지금처럼 버튼이 눌린다). 놓은 자리는 세로/가로를 따로 기억한다(화면마다 편한 자리가 달라서).
// 자리는 "화면 폭 대비 가운데 x, 화면 높이 대비 아래 여백" 비율로 저장하고, 바닥 기준으로 둔다 — 모드 바·세부 메뉴 바는
// 컨트롤 바 위로 펼쳐지므로 바닥을 고정해야 펼칠 때 컨트롤 바가 제자리에 있다. 화면 밖으로 밀리면 안쪽으로 당긴다.
// ⌄(접기)를 길게 누르면 기본 자리(아래 가운데)로 돌아간다.
const stack = App.UI.$id('fsStack');
const POS_KEY = App.StorageKeys.FS_STACK_POS;
const DRAG_START_PX = 8;
const EDGE = 8;

function _orient() { return window.innerWidth > window.innerHeight ? 'land' : 'port'; }

function _readPos() {
    try { return App.Storage.getJSON(POS_KEY, null) || {}; } catch { return {}; }
}

// 가운데 x(px)와 아래 여백(px)을 화면 안으로 당겨서 적용한다. 바 묶음 높이는 펼친 바 개수에 따라 달라서 매번 잰다.
function _place(cx, bottom) {
    const vw = window.innerWidth, vh = window.innerHeight;
    const w = stack.offsetWidth || 224, h = stack.offsetHeight || 44;
    const x = Math.min(Math.max(cx, w / 2 + EDGE), vw - w / 2 - EDGE);
    const b = Math.min(Math.max(bottom, EDGE), Math.max(EDGE, vh - h - EDGE));
    stack.style.left = x + 'px';
    stack.style.bottom = b + 'px';
    return { x, b };
}

function applyStackPos() {
    if (!stack) return;
    const p = _readPos()[_orient()];
    if (!p) { stack.style.left = ''; stack.style.bottom = ''; return; }   // 기본 자리(CSS: 아래 가운데)
    _place(p.x * window.innerWidth, p.b * window.innerHeight);
}

function _savePos(x, b) {
    const all = _readPos();
    all[_orient()] = { x: x / window.innerWidth, b: b / window.innerHeight };
    App.Storage.setJSON(POS_KEY, all);
}

function resetStackPos() {
    const all = _readPos();
    delete all[_orient()];
    App.Storage.setJSON(POS_KEY, all);
    applyStackPos();
}

if (stack) {
    let start = null;        // { id, x, y, cx, bottom }
    let dragging = false;
    let swallowClick = false;
    let resetTimer = null;

    stack.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        // 새로 누를 때마다 "다음 클릭 버리기"를 푼다 — 초기화로 바가 손가락 밑에서 옮겨 가면 그 클릭이 바 밖에서 끝나
        // 버려지지 못한 채 남아, 다음 정상 탭을 대신 삼키는 일을 막는다.
        swallowClick = false;
        const r = stack.getBoundingClientRect();
        start = { id: e.pointerId, x: e.clientX, y: e.clientY, cx: r.left + r.width / 2, bottom: window.innerHeight - r.bottom };
        dragging = false;
        // ⌄ 길게 누르기 = 자리 초기화(움직이면 취소)
        if (e.target.closest('#fsMinimizeBtn')) {
            resetTimer = setTimeout(() => { resetTimer = null; swallowClick = true; start = null; resetStackPos(); }, 600);
        }
    });
    // 움직임/떼기는 화면 전체에서 받는다 — 손가락(마우스)이 바 밖으로 나가도 끌기가 이어지게.
    // (바에 포인터 캡처를 걸면 손을 뗀 곳이 바로 바뀌어 버튼 클릭이 사라지므로 캡처는 쓰지 않는다.)
    window.addEventListener('pointermove', (e) => {
        if (!start || e.pointerId !== start.id) return;
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (!dragging) {
            if (Math.hypot(dx, dy) < DRAG_START_PX) return;
            dragging = true;
            if (resetTimer) { clearTimeout(resetTimer); resetTimer = null; }
            stack.classList.add('dragging');
        }
        _place(start.cx + dx, start.bottom - dy);
    });
    const end = (e) => {
        if (resetTimer) { clearTimeout(resetTimer); resetTimer = null; }
        if (!start || e.pointerId !== start.id) return;
        if (dragging) {
            const r = stack.getBoundingClientRect();
            _savePos(r.left + r.width / 2, window.innerHeight - r.bottom);
            stack.classList.remove('dragging');
            swallowClick = true;   // 끌다가 뗀 자리의 버튼이 눌리지 않게
        }
        start = null;
        dragging = false;
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    // 끌기/길게 누르기 직후의 클릭 한 번은 버린다(capture라서 버튼 자신의 처리보다 먼저 막힌다).
    stack.addEventListener('click', (e) => {
        if (!swallowClick) return;
        swallowClick = false;
        e.stopPropagation();
        e.preventDefault();
    }, true);

    // 화면 회전·크기 변화: 그 방향의 저장 자리로 옮기고 화면 안으로 당긴다. 바를 펼치고 접어 높이가 바뀔 때도 다시 당긴다.
    window.addEventListener('resize', applyStackPos);
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (stack.style.left) applyStackPos(); }).observe(stack);
    Promise.resolve(App.Storage.ready).then(applyStackPos, () => { /* 저장소 없으면 기본 자리 */ });
}

window.App = window.App || {};
window.App.UI = window.App.UI || {};
window.App.UI.__setFsActive = __setFsActive;
window.App.UI.toggleFsControls = toggleFsControls;
window.App.UI.resetFsStackPos = resetStackPos;
})();

/* ---- 풀스크린 토글 (toggleStudyFullscreen) ---- */
(function () {
'use strict';

// 폰은 CSS 풀스크린만으로는 브라우저 주소창이 남아(특히 가로에서 화면을 많이 먹는다) 브라우저 전체화면도 같이 켠다.
// PC는 창 전체화면까지 바뀌면 의도와 달라 건드리지 않는다. 지원 안 하는 기기(iPhone Safari)는 CSS 풀스크린만 남는다.
let _ownsBrowserFullscreen = false;

function _syncBrowserFullscreen(enter) {
    const root = document.documentElement;
    if (enter) {
        if (!window.matchMedia('(pointer: coarse)').matches || !root.requestFullscreen || document.fullscreenElement) return;
        _ownsBrowserFullscreen = true;
        Promise.resolve(root.requestFullscreen({ navigationUI: 'hide' })).catch((e) => {
            _ownsBrowserFullscreen = false;
            console.warn('[fullscreen_modebar.js]', e);
        });
    } else if (_ownsBrowserFullscreen) {
        _ownsBrowserFullscreen = false;
        if (document.fullscreenElement) Promise.resolve(document.exitFullscreen()).catch((e) => console.warn('[fullscreen_modebar.js]', e));
    }
}

// 뒤로 버튼·아래로 쓸기로 브라우저 전체화면만 풀리면 학습창 풀스크린도 같이 끝낸다. 다른 탭·앱으로 가서
// 풀린 경우(사전 ↗ 등)는 돌아왔을 때 보던 화면이 남게 그대로 둔다.
document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement || !_ownsBrowserFullscreen) return;
    _ownsBrowserFullscreen = false;
    if (document.visibilityState === 'visible' && document.body.classList.contains('study-fullscreen')) toggleStudyFullscreen();
});

function toggleStudyFullscreen() {
            const isFullscreen = document.body.classList.toggle('study-fullscreen');
            _syncBrowserFullscreen(isFullscreen);
            // 지금 화면엔 헤더 버튼(fullscreenBtn)이 없고 플로팅 버튼만 쓴다. 있을 때만 갱신.
            const headerBtn = document.getElementById('fullscreenBtn');
            const floatingBtn = document.getElementById('floatingFullscreenBtn');
            
            if (isFullscreen) {
                // 풀스크린 진입
                if (headerBtn) headerBtn.textContent = '🡼';
                if (floatingBtn) floatingBtn.textContent = '🡼';
                if (headerBtn) headerBtn.title = (App.I18N.t('fullscreenExit', '풀스크린 종료'));
                if (floatingBtn) floatingBtn.title = (App.I18N.t('fullscreenExit', '풀스크린 종료'));
            } else {
                // 풀스크린 종료
                if (headerBtn) headerBtn.textContent = '⛶';
                if (floatingBtn) floatingBtn.textContent = '⛶';
                if (headerBtn) headerBtn.title = (App.I18N.t('fullscreenEnter', '학습창 풀스크린'));
                if (floatingBtn) floatingBtn.title = (App.I18N.t('fullscreenEnter', '학습창 풀스크린'));
            }
        }

window.App = window.App || {};
window.App.UI = window.App.UI || {};
window.App.UI.toggleStudyFullscreen = toggleStudyFullscreen;
})();

/* ---- 카드 터치 제스처 ---- */
(function () {
'use strict';

const card = App.UI.$id('flashCard');
let touchStartX = 0;
let touchStartTime = 0;
let lastTapTime = 0;
let __lpTimer = null;
let __lpTriggered = false;

card.addEventListener('touchstart', (e) => {
            // #typingPracticeArea/#quizOpt는 #flashCard의 자식이라 터치가 버블링되어
            // 올라온다 — 이 위에서는 스와이프/더블탭 제스처를 무시해야 한다(안 그러면
            // 입력창 커서 이동이 스와이프로 오인되거나 더블탭이 암기 표시를 토글한다).
            if (e.target.closest('#typingPracticeArea, #quizOpt')) return;

            touchStartX = e.touches[0].clientX;
            touchStartTime = Date.now();

            __lpTriggered = false;
            App.Timers.clearTimeout(__lpTimer);

            // 롱프레스는 풀스크린에서만 활성
            if (document.body.classList.contains('study-fullscreen')) {
                __lpTimer = App.Timers.setTimeout(() => {
                    __lpTriggered = true;
                    App.UI.toggleFsControls();
                }, 380);
            }
        });

        card.addEventListener('touchend', (e) => {
            // touchstart와 동일한 이유로, 입력창/퀴즈 선택지 위에서 끝난 터치는 무시한다.
            if (e.target.closest('#typingPracticeArea, #quizOpt')) return;

            // 롱프레스가 발생했으면: 기존 더블탭/스와이프 동작을 막고 종료
            if (__lpTimer) {
                App.Timers.clearTimeout(__lpTimer);
                __lpTimer = null;
            }
            if (__lpTriggered) {
                __lpTriggered = false;
                e.preventDefault();
                return;
            }

            const touchEndX = e.changedTouches[0].clientX;
            const touchEndTime = Date.now();
            
            const diffX = touchEndX - touchStartX;
            const diffTime = touchEndTime - touchStartTime;
            
            // 더블탭
            if (Math.abs(diffX) < 10 && diffTime < 300) {
                // 퀴즈 모드는 카드의 빈 여백 더블탭도 toggleMem()을 발동시켜 문제의
                // 암기 표시가 의도치 않게 토글되므로, 이 모드에선 더블탭 제스처를 건너뛴다.
                // 사전 말풍선의 숙어 모드는 단어를 빠르게 이어 누른다.
                // 「파생어」「예문」은 다시 눌러 한 번 더 읽는 자리라 연달아 눌러도 암기 표시를 바꾸지 않는다.
                if (touchEndTime - lastTapTime < 300 && App.State.getCurrentMode() !== 'quiz' && !e.target.closest('#cardExtra [data-extra]')
                    && !(App.DictBubble && App.DictBubble.isPicking())) {
                    App.Engine.toggleMem();
                }
                lastTapTime = touchEndTime;
            }
            
            // 스와이프 — 왼쪽으로 밀면 다음, 오른쪽으로 밀면 이전(모바일 UI 표준,
            // 화면의 ◀ prevWordBtn/▶ nextWordBtn 배치와도 일치).
            if (Math.abs(diffX) > 50 && diffTime < 500) {
                if (diffX < 0) {
                    App.Engine.nextWord();
                } else {
                    App.Engine.prevWord();
                }
            }
        });

})();
