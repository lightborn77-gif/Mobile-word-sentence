/* =========================================================
 * Render + stats — 카드 화면(updateDisplay)과 통계/학습 기록(updateStats, logStudy, showStatsModal)
 * - 함수/변수는 IIFE 안에 가두고, 바깥으로는 App.UI 아래에만 내보낸다(전역 이름을 늘리지 않는다).
 * - 회화 ★ 필터·"문장 이동" 목록은 js/dialog_review.js, 퀴즈 결과 창은 js/report_modal.js, 통계 창의 탭(요약 외)은 js/stats_pages.js에 있다.
 * ========================================================= */

'use strict';

// 파일 전체를 IIFE 안에 가둔다 — 카드 렌더 헬퍼/공개 타이머/디바운스 상태는 이 파일 안에서만 쓰이므로
// 전역으로 새지 않게 하고, 다른 파일이 실제로 부르는 updateDisplay/updateStats/logStudy/showStatsModal/openCardExtra(ForAutoRead)/studyBlindKinds/findBlindPlayable만
// 파일 끝에서 App.UI로 내보낸다.
(function () {

// ==========================================
// 🃏 깜박이(study) 카드 공개 방식(studyRevealMode) — off가 아니면 단어/뜻 중 한쪽을 먼저 보여주고 재생속도(speed)의
// 절반 뒤에 나머지를 보여준다. mixed는 카드가 바뀔 때마다 둘 중 하나를 무작위로 고른다.
// 카드가 바뀔 때만 새로 계산해야 한다 — updateDisplay()는 설정 변경 등으로도 자주 재호출되어, 매번 계산하면
// 타이머가 계속 리셋되거나 mixed 방향이 다시 뽑힌다. 그래서 "이 카드에서 이미 타이머를 걸었는지"를
// _studyRevealCursor(인덱스+num)로 추적한다.
// ==========================================
let _studyRevealCursor = null;
let _studyRevealTimer = null;
let _studyRevealDirection = null; // 이번 카드에서 실제로 쓸 값: 'wordFirst' | 'meaningFirst'
let _studyRevealRevealed = false; // 늦게 나오는 쪽을 이미 보여줄 시점이 됐는지

// js/engine_run.js의 playNext() 자동재생 TTS가 이 카드의 실제 공개 시점과
// 맞춰 말하려고 쓴다(예: meaningFirst면 단어가 늦게 뜨는데 TTS가 카드 표시와
// 동시에 단어를 읽어버리면 화면보다 소리가 먼저 답을 알려주게 됨). updateDisplay()가
// 항상 먼저 호출되어 이 카드의 상태를 계산해두므로, 그 직후에 호출해야 최신값이다.
App.Engine.getStudyRevealState = function () {
    return {
        mode: (App.State.getCurrentMode() === 'study') ? (App.State.getSetting('studyRevealMode') || 'off') : 'off',
        direction: _studyRevealDirection,
        delayMs: ((App.State.getSetting('speed') || 2.0) * 1000) / 2
    };
};

// updateDisplay()는 아래 헬퍼들로 나뉘어 있다 — 회화 모드(_renderDialogCard),
// 빈 풀 화면(_renderNoWordsCard), 카드 내용 분기(_renderWordCardContent, 타이핑연습/
// 독해영작/일반 상호배타), 공유 꼬리(_applyCardColorAndStatus/_applyCardFontSizes,
// 퀴즈 진행 중에도 항상 실행됨 — 퀴즈 문제 자체는 js/quiz_render.js가 그린다). _setCardExtra는 파생어/예문 줄 전담.
// YouGlish 주소의 언어 이름(학습 언어 코드 → YouGlish 경로). 회화 카드와 단어 카드의 🎬 링크가 같이 쓴다.
const _YG_LANG = {
    'en': 'english', 'es': 'spanish', 'fr': 'french', 'de': 'german',
    'it': 'italian', 'pt': 'portuguese', 'ru': 'russian',
    'zh': 'chinese', 'ja': 'japanese', 'ar': 'arabic', 'hi': 'hindi',
    'ko': 'korean'
};

function _renderDialogCard() {
    // "원문 보기" 칩은 가려진 줄을 그릴 때만 아래에서 다시 켠다(빈 대본·완료 화면에 남지 않게 먼저 끈다).
    const _chipOff = App.UI.$id('dialogRevealChip');
    if (_chipOff) _chipOff.style.display = 'none';
    // 회화 항목엔 derivative/example 필드가 없다. 대본이 비었거나 끝난 화면은 아래 줄 그리기까지 못 가므로 여기서 먼저 지운다(단어장 화면의 예문 줄 잔여 방지).
    _setCardExtra(null);
    if (App.State.getDialogScript().length === 0) {
        App.UI.$id('cardWord').textContent = App.I18N.t('loadDialogFirst', '대화 파일을 로드해 주세요');
        App.UI.$id('cardMeaning').textContent = '';
        App.UI.$id('cardNumber').textContent = '#-';
        App.UI.$id('cardStatus').textContent = '-';
        App.UI.$id('progressFill').style.width = '0%';
        return;
    }

    if (App.State.getCurrentIndex() >= App.State.getDialogScript().length) {
        App.UI.$id('cardWord').textContent = App.I18N.t('dialogComplete', '대화 완료!');
        App.UI.$id('cardMeaning').textContent = '';
        App.UI.$id('cardNumber').textContent = `#${App.State.getDialogScript().length}`;
        App.UI.$id('cardStatus').textContent = '✓';
        App.UI.$id('progressFill').style.width = '100%';
        return;
    }

    const item = App.State.getDialogScript()[App.State.getCurrentIndex()];
    const roleA = App.State.getSetting('dialogRoleA');
    const isCompTurn = item.role === roleA;

    // 역할에 따른 색상 변경
    const color = isCompTurn ?
        getComputedStyle(document.body).getPropertyValue('--color-dialog-a') :
        getComputedStyle(document.body).getPropertyValue('--color-dialog-b');

    const _studyLangEl = App.UI.$id('studyLangSelect');
    const _studyLang = _studyLangEl ? (_studyLangEl.value || 'en') : 'en';
    const _ygLang = _YG_LANG[_studyLang] || 'english';
    const youglishUrl = 'https://youglish.com/pronounce/' + encodeURIComponent(item.text) + '/' + _ygLang;

    // 구간(/)이 2개 이상이면 칩 노드, 아니면 null — 폴백은 평문(문자열 자식은 텍스트 노드라 "a < b"도 안전하다).
    const _segMain = (typeof App.TTS.SegmentCommon !== 'undefined') ? App.TTS.SegmentCommon.renderChips(item.text, 'segMain') : null;
    const _h = App.DOM.h;
    const _roleTag = _h('span', { class: 'card-role-tag' }, '[' + item.role + ']');

    // 🙈 연습 보기 방식(js/dialog_flow.js getDialogShown): 'trans'=해석만, 'hidden'=블라인드(소리만).
    // 원문이 가려진 동안은 정답 힌트가 되는 Youglish 링크도 같이 뺀다. null이면 평소대로 다 보인다.
    const _shown = (typeof App.Engine.getDialogShown === 'function') ? App.Engine.getDialogShown() : null;
    const _revealChip = App.UI.$id('dialogRevealChip');
    if (_revealChip) _revealChip.style.display = _shown ? '' : 'none';

    if (_shown) {
        App.DOM.setChildren(App.UI.$id('cardWord'), _roleTag, ' ', _shown === 'hidden' ? '🎧' : '…');
    } else {
        App.DOM.setChildren(App.UI.$id('cardWord'), _roleTag, ' ', _segMain || item.text, ' ',
            _h('a', { href: youglishUrl, target: '_blank', rel: 'noopener noreferrer', class: 'card-ext-link card-ext-link-yg', title: 'Youglish' }, '🎬'));
    }
    App.UI.$id('cardWord').style.color = color;
    App.UI.$id('cardWord').style.fontSize = App.State.getSetting('fontSize') + 'px';

    // 번역 표시 (블라인드면 해석도 가린다)
    if (item.translation && _shown !== 'hidden') {
        App.UI.$id('cardMeaning').textContent = item.translation;
        App.UI.$id('cardMeaning').style.fontSize = (App.State.getSetting('meaningFontSize') || App.State.getSetting('fontSize') * 0.7) + 'px';
    } else {
        App.UI.$id('cardMeaning').textContent = '';
    }

    App.UI.$id('cardNumber').textContent = `${App.State.getCurrentIndex() + 1}/${App.State.getDialogScript().length}`;
    {
        const _tUI = App.I18N.bundle();
        const _roleText = isCompTurn ? ('💻 ' + (_tUI.compTurn || '컴퓨터')) : ('👤 ' + (_tUI.userTurn || '사용자'));
        // 회화 모드는 ⭐/★ 상태를 확인할 곳이 없어, 역할 텍스트 뒤에 덧붙여 표시한다.
        // ★(U+2605, "Black Star" 기호)는 이모지가 아니라 일반 텍스트 문자라
        // textContent로만 넣으면 테마 글자색(검정 등)을 그대로 따라가 눈에 잘
        // 안 띈다. ⭐(외움, 노란 이모지)와 구분되면서도 잘 보이도록 색을 입힌다.
        App.DOM.setChildren(App.UI.$id('cardStatus'), _roleText, item.m ? ' ⭐' : '',
            item.star ? [' ', App.DOM.h('span', { class: 'card-star-mark' }, '★')] : null);
    }
    App.UI.$id('progressFill').style.width = `${((App.State.getCurrentIndex() + 1) / App.State.getDialogScript().length) * 100}%`;
}

// 처음 화면(파일 선택 안내)의 노드. 복제하지 않고 원본을 들고 있어야 버튼에 걸린 클릭 연결이 살아 있다.
const _firstScreenNodes = Array.from(App.UI.$id('cardWord').childNodes);

// 단어장 계열(깜박이/퀴즈/독해/SRS)에서 보여 줄 단어가 하나도 없을 때의 화면.
function _renderNoWordsCard() {
    if (App.State.getVocabulary().length === 0) {
        // 열린 리스트를 지웠을 때 지운 단어가 카드에 남지 않게 처음 화면으로 되돌린다.
        const cardWord = App.UI.$id('cardWord');
        App.DOM.setChildren(cardWord, _firstScreenNodes);
        cardWord.style.color = '';
        cardWord.style.fontSize = '';
        App.UI.$id('cardMeaning').textContent = '';
        _setCardExtra(null);
        App.UI.$id('cardNumber').textContent = '#-';
        App.UI.$id('cardStatus').textContent = '-';
        App.UI.$id('progressFill').style.width = '0%';
        return;
    }
    // 파일은 있는데 조건에 맞는 단어가 없을 때
    App.UI.$id('cardWord').textContent = App.State.getCurrentMode() === 'srs' ? App.I18N.bundle().noSRSToday : App.I18N.bundle().noWordsMatch;
    App.UI.$id('cardMeaning').textContent = '';
    _setCardExtra(null);
    App.UI.$id('cardNumber').textContent = '#-';
    App.UI.$id('cardStatus').textContent = '-';
    App.UI.$id('progressFill').style.width = '0%';
}

// #cardExtra(파생어/예문) 표시/숨김. it이 없거나 derivative/example이 둘 다
// 없으면 완전히 숨긴다(항상 그 자리를 차지하는 빈 줄이 되지 않도록). 정답
// 힌트가 될 수 있는 화면(암기 공개 대기 중/타이핑연습/독해영작/퀴즈 등)에서는
// 호출부가 아예 null을 넘겨 숨긴다 — 여기서 다시 조건 분기하지 않는다.
// 펼치기 설정(showCardExtra)이 꺼져 있으면 「파생어」「예문」 표시만 두고 누른 줄만 이 카드에서 펼친다.
// updateDisplay()가 설정 변경 등으로 수시로 다시 그려도 눌러 둔 줄이 접히지 않게 카드(인덱스+num) 단위로
// 기억하고, 카드가 바뀌면 비운다.
let _extraItem = null;
let _extraCursor = null;
let _extraOpened = {};
// 원단어 블라인드 중이면 보여 줄 줄 종류(studyBlindKinds). 펼치기(_expandCardExtra)로 다시 그릴 때도 유지해야
// 고르지 않은 줄이 D/E 키로 튀어나오지 않는다.
let _extraOnly = null;

// 🙈 원단어 블라인드가 지금 카드에 적용되면 보여 줄 줄 종류, 아니면 null. 깜박이 단어 카드에서
// 공개 방식이 동시 표시일 때만 — 단어 먼저/뜻 먼저는 파생어·예문 줄을 숨기므로 같이 켜면 아무것도 안 남는다.
function studyBlindKinds() {
    if (!App.State.getSetting('studyBlind')) return null;
    if (App.State.getCurrentMode() !== 'study') return null;
    if ((App.State.getSetting('readingMode') || 'off') !== 'off') return null;
    if ((App.State.getSetting('studyRevealMode') || 'off') !== 'off') return null;
    const r = App.State.getSetting('studyAutoRead');
    return r === 'derivative' ? ['derivative'] : r === 'example' ? ['example'] : ['derivative', 'example'];
}

function blindHasExtra(it, kinds) {
    return !!it && kinds.some(k => String(it[k] || '').trim() !== '');
}

// 블라인드 중 idx부터 dir(+1/-1) 방향으로 보여 줄 줄이 있는 카드 위치. 블라인드가 아니면 idx 그대로, 한 장도 없으면 -1.
function findBlindPlayable(pool, idx, dir) {
    const kinds = studyBlindKinds();
    if (!kinds || !Array.isArray(pool) || pool.length === 0) return idx;
    for (let n = 0; n < pool.length; n++) {
        const i = ((idx + dir * n) % pool.length + pool.length) % pool.length;
        if (blindHasExtra(pool[i], kinds)) return i;
    }
    return -1;
}

function _setCardExtra(it, onlyKinds) {
    const el = App.UI.$id('cardExtra');
    if (!el) return;
    _extraItem = null;
    _extraOnly = onlyKinds || null;
    const _pick = (kind) => !_extraOnly || _extraOnly.includes(kind);
    // displayText()는 "괄호 안 내용 화면 숨김"이 켜져 있을 때만 괄호를 걷어낸다
    // (core/js/text_clean_common.js) — 원본 it.derivative 등은 그대로 두고 화면에
    // 보여줄 때만 가공하므로 검색/저장에는 영향이 없다.
    const derivative = it && it.derivative && _pick('derivative') ? App.Text.displayText(String(it.derivative).trim()) : '';
    const example = it && it.example && _pick('example') ? App.Text.displayText(String(it.example).trim()) : '';
    const exampleTranslation = it && it.exampleTranslation && _pick('example') ? App.Text.displayText(String(it.exampleTranslation).trim()) : '';
    if (!derivative && !example) {
        el.style.display = 'none';
        el.textContent = '';
        return;
    }
    // 글씨 크기는 "뜻 글씨 크기" 설정(meaningFontSize)에 비례시킨다 — 고정 15px이면
    // 뜻을 키워도 파생어(예: 이디엄의 핵심어)만 작게 남아 못 읽는다. 하한 15px.
    const meaningSize = Number(App.State.getSetting('meaningFontSize')) || 34;
    el.style.fontSize = Math.max(15, Math.round(meaningSize * 0.6)) + 'px';

    const cursor = App.State.getCurrentIndex() + '@' + it.num;
    if (_extraCursor !== cursor) { _extraCursor = cursor; _extraOpened = {}; }
    _extraItem = it;
    // 블라인드 중에는 카드에 남는 게 이 줄들뿐이라 접어 두면 볼 게 없다 — 늘 펼친다.
    const showAll = !!App.State.getSetting('showCardExtra') || !!_extraOnly;
    const translationNode = exampleTranslation ? App.DOM.h('div', { class: 'card-extra-example-translation' }, exampleTranslation) : null;
    const rows = [];
    const chips = [];
    // 꼬리표는 따로 둔 span이라 읽기·검색·저장 글자에 섞이지 않는다.
    const add = (kind, text, tagText, after) => {
        if (!text) return;
        const tag = App.DOM.h('span', { class: 'card-extra-tag' }, tagText);
        if (showAll || _extraOpened[kind]) {
            rows.push(App.DOM.h('div', { class: 'card-extra-item card-extra-' + kind, 'data-extra': kind, role: 'button' }, tag, text, after));
        } else {
            chips.push(App.DOM.h('span', { class: 'card-extra-item card-extra-chip', 'data-extra': kind, role: 'button' }, tag));
        }
    };
    // 3줄 파일의 셋째 줄 "(…패턴)"은 파생어가 아니라 설명이다 — 줄 전체가 괄호면 "설명"으로 부른다.
    const isNote = /^[(（][\s\S]*[)）]$/.test(String(it && it.derivative || '').trim());
    add('derivative', derivative, isNote ? App.I18N.pick('설명', 'Note') : App.I18N.pick('파생어', 'Derivative'), null);
    add('example', example, App.I18N.pick('예문', 'Example'), translationNode);
    // 예문 없이 해석만 있는 줄은 읽을 게 없으니 예전처럼 그냥 보인다.
    if (!example && translationNode) rows.push(translationNode);
    App.DOM.setChildren(el, rows, chips.length ? App.DOM.h('div', { class: 'card-extra-chips' }, chips) : null);
    el.style.display = '';
}

// 「파생어」「예문」 탭·클릭·D/E 키 — 펼치면서 바로 읽는다. 단어당 3초 안팎으로 돌릴 때 보기·듣기를 두 번
// 누르게 하면 흐름이 끊긴다. 자동 재생 중이면 Space와 같은 일시정지(stopApp)를 먼저 부른다: 안 멈추면 앱이
// 읽던 소리가 끊기고 읽는 도중 다음 카드로 넘어가 화면·소리가 엉킨다. 처리할 줄이 없으면 false(키를 양보).
function openCardExtra(kind) {
    const raw = _cardExtraRaw(kind);
    if (!raw) return false;
    if (App.State.getIsRunning()) App.Engine.stopApp();
    _expandCardExtra(kind);
    App.TTS.speakLine(raw);
    return true;
}

// 깜박이 자동 읽기(js/engine_run.js playNext)용 — 펼치기만 하고 읽을 원문을 돌려준다(읽기·멈춤은 엔진이 한다).
// 카드에 그 줄이 안 보이면(빈 칸, 공개 방식이 동시 표시가 아님) ''.
function openCardExtraForAutoRead(kind) {
    const raw = _cardExtraRaw(kind);
    if (raw) _expandCardExtra(kind);
    return raw;
}

function _cardExtraRaw(kind) {
    const it = _extraItem;
    const el = App.UI.$id('cardExtra');
    if (_extraOnly && !_extraOnly.includes(kind)) return '';
    const raw = it ? String((kind === 'example' ? it.example : it.derivative) || '').trim() : '';
    return (raw && el && el.style.display !== 'none') ? raw : '';
}

function _expandCardExtra(kind) {
    _extraOpened[kind] = true;
    _setCardExtra(_extraItem, _extraOnly);
}

// cardWord/cardMeaning/quizOpt 내용을 채우는 상호배타적 분기(타이핑연습 /
// 독해·영작 자동재생 / 독해·영작 준비화면 / 퀴즈 일시정지 안내 / 깜박이·SRS 일반표시). 다섯 조건이
// 전부 거짓인 경우(퀴즈 진행 중, currentMode==='quiz' && isRunning)는 동의어·예문 줄만
// 숨긴다 — 퀴즈 문제 자체는 js/quiz_render.js(엔진은 core/js/quiz_engine_common.js)가 그린다.
function _renderWordCardContent(it, readingMode) {
    // ✍️/📖 영작·독해모드 - 타이핑 연습: 방향에 따라 문제란에 해석 또는 영어를
    // 표시한다 (영작=해석, 독해=영어). 입력창/정답보기 버튼은 updateTypingPracticeArea()가
    // 별도로 관리한다 (readingStep과 무관하게 동작).
    if (readingMode === 'kor-eng-type' && App.State.getIsRunning()) {
        const _typingDir = (typeof App.Reading.getTypingPracticeDirection === 'function') ? App.Reading.getTypingPracticeDirection() : 'kor-eng';
        App.UI.$id('cardWord').textContent = App.Text.displayText((_typingDir === 'eng-kor') ? it.word : it.meaning);
        App.UI.$id('cardMeaning').textContent = '';
        _setCardExtra(null); // 타이핑 연습은 문제/정답 대조가 핵심이라 예문이 답을 미리 흘릴 수 있음
        App.UI.$id('quizOpt').style.display = 'none';
        try { App.Reading.updateTypingPracticeArea(it); } catch (e) { App.Diag.swallow('render_stats._renderWordCardContent.updateTypingPracticeArea', e); }
    } else if (readingMode !== 'off' && App.State.getIsRunning() && App.Reading.readingStep !== undefined) {
        // 독해/영작(자동재생) 모드 표시
        try { App.Reading.hideTypingPracticeArea(); } catch (e) { App.Diag.swallow('render_stats._renderWordCardContent.hideTypingPracticeArea', e); }
        if (readingMode === 'eng-kor') {
            // 독해모드: 앞→뒤
            App.UI.$id('cardWord').textContent = App.Text.displayText(App.Reading.readingStep === 0 ? it.word : it.meaning);
        } else if (readingMode === 'kor-eng') {
            // 영작모드: 뒤→앞
            App.UI.$id('cardWord').textContent = App.Text.displayText(App.Reading.readingStep === 0 ? it.meaning : it.word);
        }
        App.UI.$id('cardMeaning').textContent = '';
        _setCardExtra(null); // 독해/영작 자동재생도 문제/답 대조가 핵심이라 동일하게 숨김
        App.UI.$id('quizOpt').style.display = 'none';
    } else if (readingMode !== 'off' && !App.State.getIsRunning()) {
        // 🪧 재생 전 "준비 화면": ▶를 누르기 전에도 선택한 모드가 실제로 어떻게
        // 보일지 미리 보여준다 (재생 중과 동일한 규칙, 다만 항상 "문제" 상태만 고정 표시).
        try { App.Reading.hideTypingPracticeArea(); } catch (e) { App.Diag.swallow('render_stats._renderWordCardContent.hideTypingPracticeArea2', e); }
        if (readingMode === 'eng-kor') {
            App.UI.$id('cardWord').textContent = App.Text.displayText(it.word);
        } else if (readingMode === 'kor-eng-type') {
            // ✍️/📖 타이핑 연습 준비 화면: 방향에 따라 처음 보여줄 문제(영작=해석, 독해=영어)가 다르다.
            const _typingDir = (typeof App.Reading.getTypingPracticeDirection === 'function') ? App.Reading.getTypingPracticeDirection() : 'kor-eng';
            App.UI.$id('cardWord').textContent = App.Text.displayText((_typingDir === 'eng-kor') ? it.word : it.meaning);
        } else {
            // kor-eng는 뒤(해석)에서 시작
            App.UI.$id('cardWord').textContent = App.Text.displayText(it.meaning);
        }
        App.UI.$id('cardMeaning').textContent = '';
        _setCardExtra(null); // 준비 화면도 문제 상태만 고정 표시해야 하므로 동일하게 숨김
        App.UI.$id('quizOpt').style.display = 'none';
    } else if (App.State.getCurrentMode() === 'quiz' && App.Quiz.isQuizPaused()) {
        // 멈춰 둔 퀴즈 판: 카드를 그리면 지금 문제의 정답이 보이므로 이어 풀기 안내만 둔다.
        App.UI.$id('cardWord').textContent = App.I18N.pick('⏸ 퀴즈 일시정지 — ▶를 누르면 이어서 풀어요', '⏸ Quiz paused — press ▶ to continue');
        App.UI.$id('cardMeaning').textContent = '';
        _setCardExtra(null);
        App.UI.$id('quizOpt').style.display = 'none';
    } else if (App.State.getCurrentMode() !== 'quiz' || !App.State.getIsRunning()) {
        try { App.Reading.hideTypingPracticeArea(); } catch (e) { App.Diag.swallow('render_stats._renderWordCardContent.hideTypingPracticeArea3', e); }
        const _dictLangEl = App.UI.$id('studyLangSelect');
        const _dictLang = _dictLangEl ? (_dictLangEl.value || 'en') : 'en';
        const _dictUrlMap = App.DictBubbleCommon.DICT_URLS;
        const _dictBase = _dictUrlMap[_dictLang] || ('https://www.google.com/search?q=' + encodeURIComponent(_dictLang + ' dictionary '));
        const naverUrl = _dictBase + encodeURIComponent(App.Text.dictSearchTerm(it.word));
        const _dictTitle = _dictUrlMap[_dictLang] ? App.I18N.pick('사전', 'Dictionary') : 'Google Dictionary';
        // it.word는 사용자 파일에서 그대로 온 값이라 이스케이프 없이 붙이면
        // "a < b" 같은 줄이 HTML로 해석되어 사라진다. 사전 링크(naverUrl)는 괄호·대체 표기를 걷어 낸 검색어
        // (App.Text.dictSearchTerm)를 쓰고, 화면에 보이는 글자는 displayText()로 가공한다.
        // 노드 배열 — 문자열 자식은 텍스트 노드라 it.word의 "a < b"도 그대로 보인다. 두 번 쓰이므로 필요할 때 만든다.
        const _wordNodes = () => [
            App.Text.displayText(it.word),
            ' ',
            App.DOM.h('a', { href: naverUrl, target: '_blank', rel: 'noopener noreferrer', class: 'card-ext-link card-ext-link-dict', title: _dictTitle }, '📖'),
            _idiomYouglishLink(it.word, _dictLang)
        ];

        // 품사 꼬리표는 뜻 글자와 따로 둔 span이라 뜻 원문·괄호 숨김 규칙과 섞이지 않는다.
        const _meaningNodes = () => {
            const tag = App.State.getSetting('showPosTag') ? App.PosStamp.label(it.meaning, App.I18N.current) : '';
            const text = App.Text.displayText(it.meaning);
            return tag ? [App.DOM.h('span', { class: 'card-pos-tag' }, tag), text] : [text];
        };

        // studyRevealMode는 깜박이(study) 전용이다 — 이 else-if 분기는 SRS 탭의
        // 카드 표시도 같이 타므로, currentMode도 함께 확인해 SRS 화면은 항상
        // 단어/뜻을 동시에 보여주도록 한다.
        const _revealMode = (App.State.getCurrentMode() === 'study') ? (App.State.getSetting('studyRevealMode') || 'off') : 'off';
        const _blindKinds = studyBlindKinds();
        if (_blindKinds) {
            // 🙈 원단어 블라인드: 원단어·뜻 글자를 아예 그리지 않는다 — 덮개로 가리면 글씨를 키울 때 삐져나온다.
            App.DOM.setChildren(App.UI.$id('cardWord'), '🙈');
            App.DOM.setChildren(App.UI.$id('cardMeaning'), null);
            _setCardExtra(it, _blindKinds);
        } else if (_revealMode === 'off') {
            // 기본 동작: 단어/뜻 항상 동시 표시.
            App.DOM.setChildren(App.UI.$id('cardWord'), _wordNodes());
            App.DOM.setChildren(App.UI.$id('cardMeaning'), _meaningNodes());
            _setCardExtra(it); // 단어/뜻이 항상 같이 보이는 상태라 예문/파생어도 바로 보여줌(정답 힌트 걱정 없음)
        } else {
            _setCardExtra(null); // 아래 공개 타이밍 로직과 무관하게 항상 숨김(정답 힌트 방지, 위 주석 참고)
            // 카드가 바뀔 때만 방향을 새로 정하고 지연 타이머를 새로 건다 — updateDisplay()는
            // 설정 변경 등으로도 수시로 재호출되므로, 매번 다시 계산하면 타이머가 계속
            // 리셋되거나(느린 쪽이 영원히 안 나옴) mixed 방향이 렌더할 때마다 바뀌어버린다.
            const _cursor = App.State.getCurrentIndex() + '@' + it.num;
            if (_studyRevealCursor !== _cursor) {
                _studyRevealCursor = _cursor;
                clearTimeout(_studyRevealTimer);
                _studyRevealRevealed = false;
                _studyRevealDirection = (_revealMode === 'mixed')
                    ? (Math.random() < 0.5 ? 'wordFirst' : 'meaningFirst')
                    : _revealMode;
                const _delayMs = ((App.State.getSetting('speed') || 2.0) * 1000) / 2;
                // App.Timers로 걸면 일시정지·수동 넘김의 clearAll에 지워지는데, 같은 카드에선 다시 안 걸려 나머지 쪽이 끝내 안 나온다.
                _studyRevealTimer = setTimeout(() => {
                    if (_studyRevealCursor !== _cursor) return; // 그 사이 카드가 바뀜 — 무시
                    _studyRevealRevealed = true;
                    try { updateDisplay(); } catch (e) { App.Diag.swallow('render_stats._renderWordCardContent.updateDisplay', e); }
                }, _delayMs);
            }

            const _wordFirst = _studyRevealDirection === 'wordFirst';
            App.DOM.setChildren(App.UI.$id('cardWord'), (_wordFirst || _studyRevealRevealed) ? _wordNodes() : null);
            App.DOM.setChildren(App.UI.$id('cardMeaning'), (!_wordFirst || _studyRevealRevealed) ? _meaningNodes() : null);
        }
        App.UI.$id('cardMeaning').style.fontSize = (App.State.getSetting('meaningFontSize') || 34) + 'px';
        App.UI.$id('quizOpt').style.display = 'none';
    } else {
        // 퀴즈 진행 중: 문제는 js/quiz_render.js가 그린다. 동의어·예문 줄은 정답 힌트가 되고, 여기서 안 지우면
        // 퀴즈 전 카드의 내용이 계속 남으므로 숨긴다(quiz_render.js도 문제마다 숨긴다).
        _setCardExtra(null);
    }
}

// 숙어(여러 단어로 된 단어·숙어 항목) 카드에만 붙는 🎬 YouGlish 링크 — 숙어 학습에서 바로 실제 문장 용례로
// 넘어가게 한다. 숙어인지는 통합검색의 단어·숙어/문장 구분과 같은 기준(App.Search.idiomYouglishTerm)으로 판정한다.
function _idiomYouglishLink(word, lang) {
    // 일본어·중국어는 공백 기준 숙어 판정이 맞지 않는다(띄어쓰기가 없음). 문법 형태 같은 맞는 구조에 붙일 때까지 링크를 보류한다.
    if (lang === 'ja' || lang === 'zh') return null;
    const term = (App.Search && typeof App.Search.idiomYouglishTerm === 'function') ? App.Search.idiomYouglishTerm(word) : '';
    if (!term) return null;
    const url = 'https://youglish.com/pronounce/' + encodeURIComponent(term) + '/' + (_YG_LANG[lang] || 'english');
    return [' ', App.DOM.h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: 'card-ext-link card-ext-link-yg', title: 'Youglish' }, '🎬')];
}

// 🎨 컬러 강조 + 상태 텍스트(⭐/✗횟수·날수/★/✅, 타이핑 연습은 버벅임 카운트) + 진행바. _renderWordCardContent()가
// 어느 분기를 거쳤든(퀴즈 진행 중 포함) 항상 실행된다.
function _applyCardColorAndStatus(it, p, readingMode) {
    let displayColor = 'var(--text-primary)';

    // 안정권 = SRS 판정(스위치 켠 퀴즈, 복습일 연속 5번)으로만 생긴다. 깜박이 "외웠음"(⭐ m)은 안정권이 아니다.
    const _itIsSafe = !!it.isSafe;
    if (_itIsSafe && App.State.getSetting('colorSafe')) {
        displayColor = 'var(--color-safe)';
    } else if (it.w > 0 && App.State.getSetting('colorWrong')) {
        displayColor = 'var(--color-wrong)';
    } else if (App.State.getSetting('colorLearning')) {
        displayColor = 'var(--color-learning)';
    }

    App.UI.$id('cardWord').style.color = displayColor;

    // 상태 표시: 타이핑 연습 모드에서는 단어 통계(⭐/❌) 대신 "버벅임" 카운트를 보여준다.
    // 1~4회는 숫자 그대로, 5회 이상은 🔴★로 통일 표시(그래도 내부 카운트는 계속 누적됨).
    // 방향에 따라 typingStuckCount(영작)/readingStuckCount(독해) 중 다른 필드를 본다.
    const _resetBtn = App.UI.$id('typingStuckResetBtn');
    // 진행바만으로는 숫자를 알 수 없으니 "범위 내 현재순번/총개수"를 cardNumber에 함께 표시한다
    // (단어 고유번호 #it.num과는 별개).
    const _rangeCountText = `(${App.State.getCurrentIndex() + 1}/${p.length})`;
    if (readingMode === 'kor-eng-type' && App.State.getIsRunning()) {
        const _typingDirForStuck = (typeof App.Reading.getTypingStuckFieldName === 'function') ? App.Reading.getTypingStuckFieldName() : 'typingStuckCount';
        const _stuck = it[_typingDirForStuck] || 0;
        const stuckText = _stuck === 0 ? '' : (_stuck >= 5 ? '🔴★' : '🟠' + _stuck);
        App.UI.$id('cardNumber').textContent = `#${it.num} ${_rangeCountText}`;
        App.UI.$id('cardStatus').textContent = stuckText;
        // ↺ 버벅임 카운트가 0보다 클 때만 리셋 버튼 노출
        if (_resetBtn) _resetBtn.style.display = _stuck > 0 ? 'inline-block' : 'none';
    } else {
        // 상태 표시: ⭐ = 외웠음(안 외웠으면 생략 — ❌는 ✗ 오답과 헷갈림), ✗횟수·날수 = 누적 오답, ★ = 직접 별표, ✅ = 안정권.
        // 횟수만 보면 하루에 몰아 반복할 때 부풀고, 날 수만 보면 하루에 몰아 공부할 때 줄어서 둘 다 보인다.
        // 틀린 날이 많은 단어를 따로 표시하지 않는다 — 숫자가 이미 보이고 약한 단어 탭도 날 수 순이라 🔴는 정보가 겹쳤다.
        const _parts = [];
        if (it.m) _parts.push('⭐');
        if (it.totalWrong > 0) {
            _parts.push(App.I18N.t('cardWrongStat', '✗{n}·{d}일', { n: it.totalWrong, d: it.wrongDayCount || 0 }));
        }
        if (it.star) _parts.push('★');
        if (_itIsSafe) _parts.push('✅');
        App.UI.$id('cardNumber').textContent = `#${it.num} ${_rangeCountText}`;
        App.UI.$id('cardStatus').textContent = _parts.join(' ');
        if (_resetBtn) _resetBtn.style.display = 'none';
    }
    App.UI.$id('progressFill').style.width = `${((App.State.getCurrentIndex() + 1) / p.length) * 100}%`;
}

// 🔤 글자 크기 최종 적용 — 어느 분기를 거쳤든 항상 최신 설정값으로 통일해서 반영한다.
// cardWord: 타이핑 연습 모드에서는 방향에 따라 표시 내용이 다르므로(영작=해석,
// 독해=영어) 그에 맞는 크기를 쓴다. 그 외 모드는 원문 크기.
// cardMeaning: 항상 해석 전용 크기(meaningFontSize) — 원문 크기의 비율로 계산하지 않는다.
function _applyCardFontSizes(readingMode) {
    const _cardWordEl = App.UI.$id('cardWord');
    const _cardMeaningEl = App.UI.$id('cardMeaning');
    if (_cardWordEl) {
        let _useMeaningSize = false;
        if (readingMode === 'kor-eng-type' && App.State.getIsRunning()) {
            const _typingDirForSize = (typeof App.Reading.getTypingPracticeDirection === 'function') ? App.Reading.getTypingPracticeDirection() : 'kor-eng';
            // 영작 방향(문제=해석)이면 해석 크기, 독해 방향(문제=영어)이면 원문 크기를 쓴다.
            _useMeaningSize = (_typingDirForSize !== 'eng-kor');
        }
        _cardWordEl.style.fontSize = (_useMeaningSize ? (App.State.getSetting('meaningFontSize') || 34) : App.State.getSetting('fontSize')) + 'px';
    }
    if (_cardMeaningEl) {
        _cardMeaningEl.style.fontSize = (App.State.getSetting('meaningFontSize') || 34) + 'px';
    }
    if (App.State.getCurrentMode() === 'quiz' && App.State.getIsRunning()) App.Quiz.View.fitQuestion();
}

function updateDisplay() {

    // 🗣️ 회화 모드
    if (App.State.getCurrentMode() === 'dialog') {
        _renderDialogCard();
        return;
    }

    // 단어장 계열 모드(깜박이/퀴즈/독해/SRS)
    const p = App.Pool.getVisiblePool();

    if (p.length === 0) {
        _renderNoWordsCard();
        return;
    }

    App.State.setCurrentIndex(Math.max(0, Math.min(App.State.getCurrentIndex(), p.length - 1)));
    const it = p[App.State.getCurrentIndex()];

    // 🔍 독해/영작 모드 체크
    const readingMode = App.State.getSetting('readingMode');

    _renderWordCardContent(it, readingMode);
    _applyCardColorAndStatus(it, p, readingMode);
    _applyCardFontSizes(readingMode);
}

// 오늘 복습 현황 — 틀린 단어 / 확인할 단어 / 오늘 들일 새 단어(하루 상한 안)를 따로 보여준다(core/js/srs_common.js getSRSSummary).
// 회독형은 "틀린 단어"만 챙기면 되고(확인할 단어는 회독이 다시 만나며 처리), 누적형은 셋 다 본다.
// 새 단어를 복습 숫자에 섞지 않는다 — 범위 안 새 단어까지 합치면 "오늘 복습할 단어"가 수백 개로 보인다.
function _renderSrsDashboard() {
    if (typeof App.SRS.getSRSSummary !== 'function') return;
    const sum = App.SRS.getSRSSummary();
    const dWrong = App.UI.$id('mobileSrsDashWrongCount');
    const dDue = App.UI.$id('mobileSrsDashWordCount');
    const dNew = App.UI.$id('mobileSrsDashNewCount');
    if (dWrong) dWrong.textContent = sum.wrong;
    if (dDue) dDue.textContent = sum.confirm;
    if (dNew) dNew.textContent = sum.newToday;
}

// ── 통계 / 학습 로그 ──
function updateStats() {
    // SRS 대시보드 갱신 (오늘 복습할 단어 수) — 대시보드 상자 자체는 스위치를 켰을 때만 보인다(settings_restore_mobile.js).
    _renderSrsDashboard();

    if (App.State.getVocabulary().length === 0) return;

    const today = App.Time.localDateKey();
    // 안정권(isSafe)은 SRS 판정으로만 생겨 스위치를 끄면 늘 0%다 — 그땐 직접 찍는 외웠음(m) 비율을 보여준다.
    const srsOn = App.State.getSrsEnabled();
    const doneCount = App.State.getVocabulary().filter(v => (srsOn ? v.isSafe : v.m)).length;
    const memRate = Math.round(doneCount / App.State.getVocabulary().length * 100) || 0;
    App.UI.$id('labelStatSafeRate').style.display = srsOn ? '' : 'none';
    App.UI.$id('labelStatMemorizedRate').style.display = srsOn ? 'none' : '';

    const todayCount = App.State.getStudyLog()[today] || 0;
    let weekCount = 0;
    for (let i = 0; i < 7; i++) {
        weekCount += App.State.getStudyLog()[App.Time.addDays(today, -i)] || 0;
    }

    const quizDays = App.State.getTotalQuizHistory();
    let quizTotal = 0, correct = 0;
    Object.keys(quizDays).forEach(k => {
        if (App.Time.daysBetween(k, today) < 30) { quizTotal += quizDays[k].t; correct += quizDays[k].c; }
    });
    const quizRate = quizTotal > 0 ? Math.round(correct / quizTotal * 100) : 0;

    App.UI.$id('statToday').textContent = todayCount;
    App.UI.$id('statWeek').textContent = weekCount;
    App.UI.$id('statMemRate').textContent = memRate + '%';
    App.UI.$id('statQuizRate').textContent = quizRate + '%';
}

// 카드 1장마다 updateStats()(전체 스캔)+Storage 쓰기를 동기로 하면 카드 전환이
// 끊긴다 — 카운트는 즉시 누적하고, 저장/통계 갱신은 짧게 모아서(디바운스) 처리한다.
let _logStudyFlushTimer = null;

function _flushStudyLog() {
    clearTimeout(_logStudyFlushTimer);
    _logStudyFlushTimer = null;
    // 백업 복원 중(js/backup_restore.js)이면 이 메모리 studyLog는 복원 전 값이라,
    // 방금 복원된 Storage 값을 덮어쓰지 않도록 건너뛴다(복원 직후 reload되므로
    // 여기서 건너뛴 쓰기가 사라져도 문제없다).
    if (App.Backup?.restoreInProgress) return;
    // Storage.setJSON을 직접 부르면 app_state.js의 쓰기 가드(_canWrite)를 우회해,
    // hydrate 전 증분이 디스크의 기존 기록을 덮어쓰고 hydrate 때 다시 더해져
    // 이중 집계된다. setStudyLog()는 그 가드를 거치고, hydrate 시점에
    // 병합 결과가 한 번에 flush되므로 여기서 건너뛴 쓰기는 손실되지 않는다.
    try { App.State.setStudyLog(App.State.getStudyLog()); }
    catch (e) { console.warn('[logStudy] studyLog 저장 실패:', e); }
}

function logStudy(count = 1) {
    const today = App.Time.localDateKey();
    const studyLog = App.State.getStudyLog();
    studyLog[today] = (studyLog[today] || 0) + count;

    clearTimeout(_logStudyFlushTimer);
    _logStudyFlushTimer = setTimeout(() => {
        _flushStudyLog();
        // 통계 모달이 열려 있을 때만 화면을 다시 그린다.
        // (닫혀 있으면 showStatsModal()이 열릴 때 updateStats()를 부르므로 문제없다.)
        const modal = App.UI.$id('statsModal');
        if (modal && modal.classList.contains('show')) { updateStats(); App.StatsPages.refresh(); }
    }, 800);
}

// 앱을 백그라운드로 보내거나 닫을 때 밀린 저장을 확실히 반영한다.
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && _logStudyFlushTimer) _flushStudyLog();
});
window.addEventListener('pagehide', () => { if (_logStudyFlushTimer) _flushStudyLog(); });

function showStatsModal() {
    updateStats();
    App.StatsPages.show(App.StatsPages.current());   // 마지막에 보던 탭(메모리 값)을 다시 그린다
    App.UI.$id('statsModal').classList.add('show');
}


window.App.UI.updateDisplay = updateDisplay;
window.App.UI.updateStats = updateStats;
window.App.UI.logStudy = logStudy;
window.App.UI.showStatsModal = showStatsModal;
window.App.UI.openCardExtra = openCardExtra;
window.App.UI.openCardExtraForAutoRead = openCardExtraForAutoRead;
window.App.UI.studyBlindKinds = studyBlindKinds;
window.App.UI.findBlindPlayable = findBlindPlayable;
})();
