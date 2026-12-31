/* =========================================================
 * Mobile UI apply
 *
 * 모바일 DOM 연결: body[data-ui-lang] 속성을 설정하고, CSS(lang-kr/lang-en span)로 처리할 수 없는
 * 동적 생성 텍스트만 갱신한다. 정적 텍스트는 HTML의 span + CSS 토글이 처리하므로 textContent를 덮어쓰지
 * 않는다. ⚠️ body[data-ui-lang]가 그 CSS 토글의 트리거이니 반드시 유지할 것.
 * - updateUILanguage()는 index.html에서 App.I18N.registerApply(App.I18N.updateUILanguage)로 I18N
 *   (core/js/i18n_common.js)에 주입되고, I18N.set()/toggle()/init()이 언어를 바꿀 때마다 불린다
 *   (로드 순서: 이 파일 → registerApply 호출).
 * ========================================================= */

(function () {
'use strict';
function updateUILanguage() {
    // ✅ 핵심: CSS 토글의 트리거 — 반드시 유지
    document.body.setAttribute('data-ui-lang', App.I18N.currentUILang);

    const isKo = App.I18N.currentUILang === 'ko';
    const text = App.I18N.bundle();

    // document.title — span으로 처리 불가, JS 유지
    if (text.title) document.title = text.title;

    // 팝업 타이틀들(titleRange, titleSpeed 등)은 index.html에서
    // 이미 lang-kr/lang-en span 구조로 처리되어 있어 여기서 textContent를
    // 다시 설정할 필요가 없다.

    // ── 아래는 span 구조로 처리할 수 없어 JS로 직접 갱신해야 하는 동적 값들 ──

    // 날짜 버튼 (3/7/14/30일) — 두 언어 span을 모두 채워두고 CSS로 토글하므로
    // isKo 여부와 무관하게 항상 동일한 두 span을 채운다.
    const setLangSpans = (el, kr, en) => App.DOM.setChildren(el,
        App.DOM.h('span', { class: 'lang-kr' }, kr),
        App.DOM.h('span', { class: 'lang-en' }, en));
    [3, 7, 14, 30].forEach(n => {
        const el = document.getElementById('wrongDays' + n + 'Text');
        if (el) {
            setLangSpans(el, n + '일', n + ' days');
        }
    });

    // 깜박이 속도 chip 텍스트 (현재 선택된 속도에 맞게 동적 갱신)
    const speedTextEl = document.getElementById('speedText');
    if (speedTextEl && App.State && App.State.getSetting) {
        const spd = App.State.getSetting('speed');
        if (spd === 1.0) {
            setLangSpans(speedTextEl, '빠름', 'Fast');
        } else if (spd === 3.0) {
            setLangSpans(speedTextEl, '느림', 'Slow');
        } else if (spd === 2.0 || typeof App.UI.speedLabel !== 'function') {
            setLangSpans(speedTextEl, '보통', 'Normal');
        } else {
            speedTextEl.textContent = App.UI.speedLabel(spd);   // 직접입력 값(5초 등)
        }
    }

    // ✍️ 영작모드 - 타이핑 연습: placeholder는 span 토글이 불가능해 JS로 직접 갱신
    // getTypingPracticeDirection()을 참조해 현재 방향(영작/독해)에 맞는 문구를
    // 쓴다 — 방향을 무시하면 UI 언어를 토글할 때마다 항상 영작용 placeholder로 되돌아간다.
    const typingInputEl = document.getElementById('typingPracticeInput');
    if (typingInputEl) {
        // UI 언어 적용은 reading_playback.js(App.Reading 등록)보다 먼저 돌 수 있어 App.Reading 자체가 없을 수 있다.
        const isReadingDir = (App.Reading && typeof App.Reading.getTypingPracticeDirection === 'function')
            ? App.Reading.getTypingPracticeDirection() === 'eng-kor'
            : false;
        typingInputEl.placeholder = isReadingDir
            ? (text.typingPracticePlaceholderReading || (isKo ? '여기에 해석을 입력해보세요' : 'Type the translation here'))
            : (text.typingPracticePlaceholderWriting || (isKo ? '여기에 원문을 입력해보세요' : 'Type the original sentence here'));
    }

    // 속성 문구(aria-label/title/placeholder)는 span 토글이 불가능해, index.html의
    // data-i18n-aria / data-i18n-title / data-i18n-ph 표지에 적힌 UI_TEXT 키로 직접 채운다
    // (키가 번들에 없으면 HTML에 적힌 기본 문구를 그대로 둔다).
    [['data-i18n-aria', 'aria-label'], ['data-i18n-title', 'title'], ['data-i18n-ph', 'placeholder']].forEach(([mark, attr]) => {
        document.querySelectorAll('[' + mark + ']').forEach(el => {
            const v = text[el.getAttribute(mark)];
            if (v) el.setAttribute(attr, v);
        });
    });

    // 🔇() 괄호 안 읽기 토글 버튼: title(툴팁)은 span 토글이 불가능해 JS로 직접 갱신.
    // 아이콘/on 클래스는 js/paren_toggle.js의 updateTTSSkipParenBtn()이 담당하므로
    // 여기서는 title 텍스트만 언어에 맞춰 다시 쓴다.
    const ttsSkipParenBtn = document.getElementById('ttsSkipParenBtn');
    if (ttsSkipParenBtn) {
        const skipOn = ttsSkipParenBtn.classList.contains('on');
        if (isKo) {
            ttsSkipParenBtn.title = skipOn
                ? '괄호 안 내용 읽지 않음 (클릭하면 읽음으로 전환)'
                : '괄호 안 내용도 읽음 (클릭하면 건너뛰기로 전환)';
        } else {
            ttsSkipParenBtn.title = skipOn
                ? 'Skipping text in parentheses (click to read it aloud)'
                : 'Reading text in parentheses too (click to skip it)';
        }
    }

    // 🚫()/🔍() 괄호 화면 표시 숨김 토글 버튼: 위 ttsSkipParenBtn과 같은 이유로
    // title 텍스트만 언어에 맞춰 다시 쓴다(아이콘/on 클래스는 updateHideParenBtn() 담당).
    const hideParenBtn = document.getElementById('hideParenBtn');
    if (hideParenBtn) {
        const hideOn = hideParenBtn.classList.contains('on');
        if (isKo) {
            hideParenBtn.title = hideOn
                ? '괄호 안 내용 화면에서 숨김 (클릭하면 보이게 전환)'
                : '괄호 안 내용도 화면에 보임 (클릭하면 숨기기로 전환)';
        } else {
            hideParenBtn.title = hideOn
                ? 'Hiding text in parentheses on screen (click to show it)'
                : 'Showing text in parentheses too (click to hide it)';
        }
    }
    window.App?.UI?.syncPosTagBtn?.();
    window.App?.UI?.syncCardExtraBtn?.();
    window.App?.UI?.syncDictBubbleBtn?.();

    // <option> 안의 lang-kr/lang-en span은 네이티브 렌더링에서 display:none이
    // 안 먹는다(특히 모바일 OS 피커) — option은 textContent를 언어에 맞춰 직접 갱신한다.
    const OPT_TEXT = {
        readingOff: ['꺼짐', 'Off'],
        readingEngKor: ['독해모드 (앞→뒤)', 'Reading Mode (Front→Back)'],
        readingKorEng: ['영작모드 (뒤→앞)', 'Writing Mode (Back→Front)'],
        readingKorEngType: ['영작모드 - 타이핑 연습', 'Writing Mode - Typing Practice'],
        thinkTimeCustomOption: ['직접입력', 'Custom'],
        answerTimeCustomOption: ['직접입력', 'Custom'],
        // 회화 설정 팝업 "보기 방식(연습)"
        viewCompBoth: ['원문 + 해석', 'Text + translation'],
        viewCompTrans: ['해석만 (원문 가림)', 'Translation only (text hidden)'],
        viewCompBlind: ['블라인드 (소리만)', 'Blind (audio only)'],
        viewUserBoth: ['원문 + 해석', 'Text + translation'],
        viewUserTrans: ['해석만 (원문 가림)', 'Translation only (text hidden)'],
        viewUserBlind: ['블라인드 (소리만)', 'Blind (audio only)'],
        autoLenOn: ['문장이 길면 늘림 (대기 초는 최소값)', 'Longer for long sentences (wait = minimum)'],
        autoLenOff: ['항상 같은 초수', 'Always the same seconds'],
        typingDirKorEng: ['✍️ 영작 (해석 → 영어 타이핑)', '✍️ Writing (Translation → Type English)'],
        typingDirEngKor: ['📖 독해 (영어 → 해석 타이핑)', '📖 Reading (English → Type Translation)']
    };
    Object.keys(OPT_TEXT).forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = isKo ? OPT_TEXT[id][0] : OPT_TEXT[id][1];
    });
    // 3초/5초 등 고정 옵션도 함께
    ['thinkTime', 'answerTime'].forEach(sid => {
        const sel = document.getElementById(sid);
        if (!sel) return;
        Array.prototype.forEach.call(sel.options, o => {
            if (o.value === 'custom') return;
            o.textContent = isKo ? (o.value + '초') : (o.value + 's');
        });
    });

    // 아래 요소들도 모두 lang-kr/lang-en span 구조로 처리되어 있어
    // 이 함수에서 추가로 손댈 것이 없다:
    // - 풀스크린 모드바 버튼 (data-mode 속성으로 동적 처리)
    // - 메뉴/통계 팝업 타이틀
    // - 독해/영작 설명(#readingDescription), shadowFinishBtn 텍스트
    // - 쉐도잉 팁

    // 첫 App.I18N.init()은 index.html에서 engine.js·app_state.js·ui_* 보다 먼저 돈다. 그때는
    // App.UI/App.State가 아직 없어 아래 갱신이 전부 실패한다. 건너뛰어도 되는 이유: 백업 알림·
    // 저장 보호·백업 위치 안내는 각 파일이 로드될 때 직접 그리고(backup_restore.js,
    // backup_target_ui.js), 퀴즈 문제 수 라벨은 settings_persist.js가, 화면은 Storage.ready 뒤
    // settings_restore_mobile.js가 다시 그린다. 이걸 안 막으면 점검 창의 "삼킨 예외"가 늘 5종으로 떠서
    // 진짜 문제를 가린다.
    if (!App.UI || !App.State) return;

    try { if (typeof App.UI.syncBackupRemindSelect === 'function') App.UI.syncBackupRemindSelect(); } catch (e) { App.Diag.swallow('mobile_i18n_apply.updateUILanguage.syncBackupRemindSelect', e); }
    // ⚙ 백업 영역의 덮어쓰기 안내·위치 바꾸기 버튼과 저장 보호 줄은 JS가 그 순간의 언어로
    // textContent를 채우는 방식이라 span 토글로 안 바뀐다 — 언어를 바꿀 때 다시 그린다.
    try { if (typeof App.UI.renderBackupTargetInfo === 'function') App.UI.renderBackupTargetInfo(); } catch (e) { App.Diag.swallow('mobile_i18n_apply.updateUILanguage.renderBackupTargetInfo', e); }
    try { if (typeof App.UI.syncStorageProtectStatus === 'function') App.UI.syncStorageProtectStatus(); } catch (e) { App.Diag.swallow('mobile_i18n_apply.updateUILanguage.syncStorageProtectStatus', e); }

    // 퀴즈 문제 수 라벨("20문제"/"20 problems")은 숫자와 단어를 JS가 이어 붙여 textContent로 쓰는
    // 방식이라 span 토글로 안 바뀐다 — 언어를 바꿀 때 현재 설정값으로 다시 써 준다.
    try {
        const qc = App.State.getSetting && App.State.getSetting('quizCount');
        if (qc !== undefined && typeof App.UI.uiUpdateQuizCountLabel === 'function') App.UI.uiUpdateQuizCountLabel(qc);
    } catch (e) { App.Diag.swallow('mobile_i18n_apply.updateUILanguage.getSetting', e); }

    // 카드 화면(cardWord 등)의 안내 문구("회화 파일을 로드해 주세요" 등)는
    // span 토글이 아니라 updateDisplay()가 그 순간의 UI 언어로 textContent를
    // 직접 채워 넣는 방식이라, 언어를 전환해도 이미 그려진 텍스트는 저절로
    // 안 바뀐다. 재생 중이 아닐 때만 다시 그려서 최신 언어로 갱신한다
    // (재생 중에는 진행 중인 카드 표시를 건드리지 않기 위해 건너뜀).
    if (!(App.State && App.State.getIsRunning && App.State.getIsRunning())) {
        try { if (typeof App.UI.updateDisplay === 'function') App.UI.updateDisplay(); } catch (e) { App.Diag.swallow('mobile_i18n_apply.updateUILanguage.updateDisplay', e); }
    }
}

window.App = window.App || {};
window.App.I18N = window.App.I18N || {};
window.App.I18N.updateUILanguage = updateUILanguage;
})();
