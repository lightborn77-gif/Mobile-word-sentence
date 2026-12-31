/* =========================================================
 * dialog_review.js — 회화(dialog) 모드 보조 로직 두 가지
 * (🔁 버튼으로 문장을 SRS 판정하는 "문장 복습 SRS"는 두지 않는다 — SRS 판정은 스위치를 켠 단어 퀴즈만 한다.
 *  다시 볼 문장은 ★ 표시 + ★ 필터로 돌린다. 저장된 옛 문장 SRS 기록은 지우지 않고 안 쓴다.)
 * 1) ★ 필터: App.Engine.findDialogIndex / findValidDialogIndex (★ 표시한 문장만 건너뛰며 이동)
 * 2) "문장 이동" 팝업 목록: App.UI.renderDialogJumpList / onDialogJumpSearchInput
 * - 둘 다 다른 파일과는 App.Engine/App.UI 공개 이름으로만 만난다.
 * - 이 동작은 tests/smoke-scenarios.js의 "회화 + SRS", "회화 문장 이동" 시나리오가 실제 Chrome에서 확인한다.
 * ========================================================= */
(function () {
'use strict';

// #cardWord는 updateDisplay()가 매번 innerHTML로 새로 그리므로, dialog_jump/
// report 목록과 같은 이유로 컨테이너에 한 번만 위임 리스너를 건다.
// .card-ext-link(Youglish/사전 링크)는 stopPropagation()만 해서 조상인 #flashCard의
// 탭/스와이프 제스처 리스너(js/fullscreen_modebar.js)로 안 튀게 한다(별도 동작 없음) —
// inline onclick을 안 쓰는 이 프로젝트 계약을 지킨다.
(function () {
    const cardWord = App.UI.$id('cardWord');
    if (!cardWord) return;
    cardWord.addEventListener('click', function (e) {
        const extLink = e.target.closest('.card-ext-link');
        if (extLink && cardWord.contains(extLink)) {
            e.stopPropagation();
        }
    });
})();

// ==========================================
// 💬 회화(dialog) ★ 필터 — dialogStarOnly가 켜지면 ★ 표시한 문장만 순서대로 보여준다.
// dialogScript 배열을 걸러내지 않고 "다음/이전 유효 인덱스를 찾아 건너뛰는" 방식을 쓴다 — dialog_controls.js의
// 쉐도잉이 A/B 짝을 dialogScript[i]/[i+1] 인접 인덱스로 계산하므로 배열을 필터링하면 짝맞춤이 깨진다.
// 이 두 함수는 engine_nav.js(prevWord/nextWord), dialog_controls.js(moveDialogLineSilently), engine_run.js(startApp)가 쓴다.
// dialog_flow.js는 일부러 안 쓴다(진행 방향만 보면 되고, 시작 시점 스냅은 startApp이 한다).
// ==========================================

// fromIndex에서 direction(+1/-1) 방향으로 필터 조건(★ 켜짐이면 star:true)을
// 만족하는 다음 인덱스를 찾는다. 없으면 -1.
App.Engine.findDialogIndex = function (fromIndex, direction) {
    const script = App.State.getDialogScript();
    const starOnly = !!App.State.getSetting('dialogStarOnly');
    let i = fromIndex + direction;
    while (i >= 0 && i < script.length) {
        if (!starOnly || script[i].star) return i;
        i += direction;
    }
    return -1;
};

// fromIndex 자체가 필터를 만족하면 그대로, 아니면 이후 → 이전 순으로 가장
// 가까운 유효 인덱스를 찾는다. 필터를 만족하는 문장이 하나도 없으면 -1.
App.Engine.findValidDialogIndex = function (fromIndex) {
    const script = App.State.getDialogScript();
    const starOnly = !!App.State.getSetting('dialogStarOnly');
    if (!starOnly) return (fromIndex >= 0 && fromIndex < script.length) ? fromIndex : -1;
    if (script[fromIndex] && script[fromIndex].star) return fromIndex;
    const forward = App.Engine.findDialogIndex(fromIndex, 1);
    if (forward !== -1) return forward;
    return App.Engine.findDialogIndex(fromIndex, -1);
};

// ==========================================
// 📜 회화 "문장 이동" 팝업 목록 — 전체 대사를 A/B 표시와 함께 보여주고, 탭하면 dialog_controls.js의
// App.Engine.jumpToDialogLine()으로 그 줄로 이동+재생한다. F키 되감기(restartCurrentDialogLine)처럼 자동재생/쉐도잉
// 루프가 돌고 있었다면 수동 조작으로 전환된다(자동진행 중단, 그 줄만 1회 재생).
// query가 있으면 원문/해석에 그 글자가 든 줄만 보여준다. 걸러도 data-index는 항상 script 안의 "원래 절대 위치"를
// 유지해야(필터된 목록의 순번이 아님) jumpToDialogLine()이 정확한 위치로 간다. 검색된 줄만 모아 재생하는 건
// A/B 대화 흐름이 끊겨 만들지 않았다 — "찾아서 그 위치로 이동 후 그 줄만 재생"까지만 지원한다.
// ==========================================
window.App.UI.renderDialogJumpList = function (query) {
    const el = document.getElementById('dialogJumpList');
    if (!el) return;
    const script = App.State.getDialogScript();
    if (!script || script.length === 0) {
        el.innerHTML = '<div class="list-empty-note">' + App.I18N.t('dialogJumpEmpty', '불러온 대화가 없습니다.') + '</div>';
        return;
    }

    const q = String(query || '').trim().toLowerCase();
    const rows = script
        .map((line, i) => ({ line, i }))
        .filter(({ line }) => {
            if (!q) return true;
            return String(line.text || '').toLowerCase().includes(q)
                || String(line.translation || '').toLowerCase().includes(q);
        });

    if (rows.length === 0) {
        el.innerHTML = '<div class="list-empty-note">' + App.I18N.t('dialogJumpNoMatch', '일치하는 문장이 없습니다.') + '</div>';
        return;
    }

    App.DOM.setChildren(el, rows.map(({ line, i }) => {
        const label = line.role;   // 카드와 같은 값(파일 순서도, 컴퓨터가 맡는 역할 설정도 아님)
        const isCurrent = i === App.State.getCurrentIndex();
        return App.DOM.h('button', { type: 'button', class: 'dialog-jump-item' + (isCurrent ? ' current' : ''), 'data-bind': 'jump-dialog-line', dataset: { index: i } },
            App.DOM.h('span', { class: 'dialog-jump-label' }, label),
            App.DOM.h('span', { class: 'dialog-jump-text' }, line.text || '',
                line.translation ? App.DOM.h('div', { class: 'dialog-jump-translation' }, line.translation) : null));
    }));
};

// 검색 입력(index.html data-input="onDialogJumpSearchInput").
window.App.UI.onDialogJumpSearchInput = function (value) {
    window.App.UI.renderDialogJumpList(value);
};

// #dialogJumpList는 renderDialogJumpList()가 팝업을 열 때마다 innerHTML로
// 새로 그리므로, 행마다 리스너를 새로 붙이는 대신 컨테이너 자체에 한 번만
// 위임 리스너를 건다(reportContent의 speaker-btn과 같은 패턴).
(function () {
    const dialogJumpList = document.getElementById('dialogJumpList');
    if (!dialogJumpList) return;
    dialogJumpList.addEventListener('click', function (e) {
        const btn = e.target.closest('[data-bind="jump-dialog-line"]');
        if (!btn || !dialogJumpList.contains(btn)) return;
        App.Engine.jumpToDialogLine(Number(btn.dataset.index));
    });
})();
})();
