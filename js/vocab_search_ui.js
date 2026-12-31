/* =========================================================
 * 🔎 단어 검색 팝업 UI
 * - core/js/vocab_search_common.js의 searchVocabulary() 하나가 철자검색과 표식검색을 겸한다
 *   ("(N3)"를 그대로 입력해도 word/meaning에 포함돼 매치). 표식을 미리 스캔해 칩으로 까는 UI는 일부러
 *   없다 — 표식이 아닌 괄호 텍스트(일본어 읽기 "(あそぶ)" 등)까지 칩이 돼 목록이 지저분해진다.
 * - 결과 한 줄을 탭하면 그 단어만으로 깜박이를 즉시 시작하고, 하단 두 버튼은 보이는 결과 전체로 깜박이/퀴즈를
 *   시작한다. 둘 다 App.Pool.forcedStudyPool / forcedQuizPool 일회성 트리거를 쓴다(js/report_modal.js의
 *   retryWrongQuiz()와 같은 패턴).
 * - "저장된 리스트 전체에서 찾기"(#vocabSearchAllLists)를 켜면 전체 리스트 검색(searchAllListsAsync)으로 전환된다. 결과가 서로 다른
 *   리스트(단어장/회화)에서 섞여 동작이 갈리는 이유는 _activateAllListsResult() 주석 참고.
 * ========================================================= */
(function () {
'use strict';

// 단일 리스트(기본) 모드 — 원본 아이템 배열을 그대로 들고 있는다.
let _vocabSearchResults = [];
// 전체 리스트 모드 — core/js/vocab_search_common.js의 searchAllLists()가 주는
// {sourceFileName, sourceType:'vocab'|'dialog', isActive, item} 래퍼 배열.
let _allListsResults = [];
// 전체 리스트 모드의 필터: 'all'(전체) | 'word'(단어·숙어) | 'sentence'(문장).
// _allListsFull은 필터 적용 전 전체 결과, _allListsResults는 지금 화면에 보이는(필터 적용된) 배열이다.
// 클릭/북마크 핸들러는 data-all-index로 _allListsResults를 읽으므로, 필터가 걸려 있어도
// 화면의 몇 번째 행인지와 배열 인덱스가 항상 일치한다.
let _allListsFull = [];
let _resultFilter = 'all';
// 전체 리스트 모드의 언어 필터: 'all' | 'en' | 'zh' | 'ja' | 'other'. 종류 필터와 같이 걸린다(둘 다 만족하는 것만 보임).
let _langFilter = 'all';
// 📋 북마크 보기 중인지. 켜져 있으면 결과 칸에 검색 결과 대신 담아 둔 북마크 목록을 그린다(검색어를 다시 치면 꺼진다).
let _bookmarkView = false;

// 검색어가 헐거우면 결과가 수백~수천 개일 수 있다. 전부 행(button)으로 그리면 훑어볼 수 없고 팝업도 버벅이며,
// "너무 많음" 요약만 주면 일괄 시작 버튼이 없는 전체 리스트 모드에서는 결과를 볼 방법이 없다. 그래서 처음엔
// 조금만 보여주고 "더 보기"를 누를 때마다 채운다. MAX_TOTAL_SHOW는 DOM이 무한정 커지지 않게 하는 안전판이다
// (시작 버튼의 개수 표시와 실제 동작은 렌더링 상한과 무관하게 전체 결과 배열을 쓴다 — 배열 자체는 안 잘림).
const INITIAL_SHOW = 10;
const SHOW_MORE_STEP = 20;
const MAX_TOTAL_SHOW = 200;

// 지금까지 화면에 그린 개수. 새로 검색하거나(onVocabSearchInput) 팝업을 다시
// 열 때 INITIAL_SHOW로 리셋되고, "더 보기" 버튼을 누를 때마다 늘어난다.
let _renderedCount = INITIAL_SHOW;
// "더 보기"는 재검색 없이 이미 계산된 결과 배열을 다시 그리기만 하면 되므로,
// 마지막 검색어/모드를 기억해뒀다가 그대로 재사용한다.
let _lastQuery = '';

function _isAllListsMode() {
    const el = document.getElementById('vocabSearchAllLists');
    return !!(el && el.checked);
}

function showVocabSearchPopup() {
    // 팝업을 닫았다 다시 열 때 기다리던 옛 검색이 뒤늦게 실행돼 새로 비운 화면을 덮지 않게 한다.
    clearTimeout(_searchTimer);
    _searchTimer = null;
    const input = document.getElementById('vocabSearchInput');
    if (input) input.value = '';
    const limitInput = document.getElementById('vocabSearchLimitCount');
    if (limitInput) limitInput.value = '';
    const allListsEl = document.getElementById('vocabSearchAllLists');
    if (allListsEl) allListsEl.checked = false;
    _sessionCursor = 0;
    _renderedCount = INITIAL_SHOW;
    _resultFilter = 'all';
    _langFilter = 'all';
    _bookmarkView = false;
    _renderVocabSearchResults([]);
    if (typeof window.App.UI.uiShowPopup === 'function') window.App.UI.uiShowPopup('vocabSearchPopup');
}

const h = App.DOM.h;
const setChildren = App.DOM.setChildren;

function _emptyResultsNode(query) {
    const q = String(query || '').trim();
    if (q.length >= 1) {
        return h('div', { class: 'list-empty-note' }, App.I18N.pick('일치하는 단어가 없습니다.', 'No matching words.'));
    }
    return h('div', { class: 'list-empty-note' },
        h('span', { class: 'lang-kr' }, '철자를 입력해보세요. 한 글자만 입력하면 그 글자로 시작하는 단어를 찾습니다.'),
        h('span', { class: 'lang-en' }, 'Type a spelling. A single letter finds words starting with it.'));
}

// 지금까지 그린 개수(_renderedCount)를 넘는 나머지가 있으면 "더 보기" 버튼을,
// MAX_TOTAL_SHOW에 도달했는데도 남아있으면 "더 좁혀서 검색"을 권하는 안내를
// 붙인다. 둘 다 아니면(전부 다 그렸으면) null.
function _showMoreNode(totalCount) {
    const remaining = totalCount - Math.min(_renderedCount, totalCount);
    if (remaining <= 0) return null;
    if (_renderedCount >= MAX_TOTAL_SHOW) {
        return h('div', { class: 'list-empty-note is-small' },
            h('span', { class: 'lang-kr' }, `${remaining}개가 더 있습니다. 검색어를 좀 더 구체적으로 입력해보세요.`),
            h('span', { class: 'lang-en' }, `${remaining} more results. Try a more specific search.`));
    }
    const nextBatch = Math.min(SHOW_MORE_STEP, remaining, MAX_TOTAL_SHOW - _renderedCount);
    return h('button', { type: 'button', class: 'vocab-search-showmore', dataset: { showMore: '1' } },
        h('span', { class: 'lang-kr' }, `더 보기 (${nextBatch}개씩, 총 ${remaining}개 더 있음)`),
        h('span', { class: 'lang-en' }, `Show more (${nextBatch} at a time, ${remaining} more total)`));
}

function _shuffle(arr) {
    const copy = Array.isArray(arr) ? arr.slice() : [];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function _getSetting(key, defaultValue) {
    const State = window.App && window.App.State;
    return (State && typeof State.getSetting === 'function') ? State.getSetting(key, defaultValue) : defaultValue;
}

// "사용할 개수" 입력값을 읽는다. 비어있거나 1 미만/숫자가 아니면 제한 없음(null).
function _getLimitCount() {
    const el = document.getElementById('vocabSearchLimitCount');
    if (!el || el.value === '') return null;
    const n = parseInt(el.value, 10);
    return (Number.isFinite(n) && n >= 1) ? n : null;
}

// 검색 결과 전체를 그대로 세션에 넘기면 결과가 많을 때 퀴즈의 "문제 수"/"섞기" 설정이 무시된다
// (getQuizPool()의 forced-pool 분기가 "틀린 것만 재도전"처럼 배열을 그대로 쓰려고 quizCount/quizShuffle을
// 일부러 건너뛰기 때문 — 그 분기는 안 건드리고 검색 쪽에서 넘기기 전에 미리 자른다). "사용할 개수"를 입력하면
// 그 값, 비우면 깜박이는 전체(범위 재생과 같은 감각), 퀴즈는 퀴즈 설정의 quizCount를 따른다.
function _computeCount(mode) {
    const base = _vocabSearchResults;
    if (base.length === 0) return 0;
    const limit = _getLimitCount();
    const isQuiz = mode === 'quiz';
    return limit != null
        ? Math.min(limit, base.length)
        : (isQuiz ? Math.min(parseInt(_getSetting('quizCount', 20), 10) || 20, base.length) : base.length);
}

// 검색 결과가 "사용할 개수"보다 많을 때 "이 결과로 시작"을 다시 누르면 같은 앞부분 대신 다음 구간이 나오게
// 하는 커서. 예: 300개에 100개씩이면 1~100, 101~200, 201~300, 4회차부터 다시 1~100(소진되면 처음부터 채움).
// 깜박이/퀴즈가 같은 커서를 공유한다. 새로 검색하거나 팝업을 다시 열면 0으로 리셋된다(새로고침하면 변수째 사라짐).
let _sessionCursor = 0;

function _buildSessionPool(mode) {
    const base = _vocabSearchResults;
    if (base.length === 0) return [];

    const count = _computeCount(mode);
    const isQuiz = mode === 'quiz';
    const shuffleOn = _getSetting(isQuiz ? 'quizShuffle' : 'studyShuffle', isQuiz);

    let batch;
    if (count >= base.length) {
        // 검색 결과 전체를 쓰는 경우(제한 없음) — 소진/커서 개념이 의미 없다.
        batch = base.slice();
        _sessionCursor = 0;
    } else {
        const start = _sessionCursor % base.length;
        const end = start + count;
        batch = end <= base.length
            ? base.slice(start, end)
            : base.slice(start).concat(base.slice(0, end - base.length));
        _sessionCursor = end % base.length;
    }
    return shuffleOn ? _shuffle(batch) : batch;
}

// 표시용 개수 미리보기 — _buildSessionPool()과 달리 커서를 건드리지 않는다.
// (팝업을 열거나 "사용할 개수"를 타이핑하는 것만으로 실제 시작 없이 커서가
// 진행돼버리면 안 되므로 개수 계산만 따로 둔다.)
function _updateActionCounts() {
    const studyCountEl = document.getElementById('vocabResultCountStudy');
    const quizCountEl = document.getElementById('vocabResultCountQuiz');
    if (studyCountEl) studyCountEl.textContent = String(_computeCount('study'));
    if (quizCountEl) quizCountEl.textContent = String(_computeCount('quiz'));
}

// ── 북마크(검색 결과에서 골라 담아 두었다가 새 리스트로 만들기) ──
// 보관/중복/저장 로직은 core/js/search_bookmark_common.js(App.SearchBookmarks)에 있고, 여기는
// 화면(☆ 버튼, 북마크 바)만 맡는다. 카드의 ★와는 별개이며 어떤 리스트의 학습 기록도 건드리지 않는다.
function _bm() { return window.App && window.App.SearchBookmarks; }

// 단일 리스트 모드의 항목은 지금 활성인 단어장에서 온 것이다.
function _entryFromSingle(item) {
    const State = window.App && window.App.State;
    const source = (State && State.getCurrentFileName) ? State.getCurrentFileName() : '';
    return _bm().fromVocabItem(item, source);
}

function _entryFromAll(result) {
    return result.sourceType === 'dialog'
        ? _bm().fromDialogItem(result.item, result.sourceFileName)
        : _bm().fromVocabItem(result.item, result.sourceFileName);
}

function _bmButtonNode(entry, dataset) {
    if (!_bm()) return null;
    const on = _bm().has(entry);
    return h('button', {
        type: 'button', class: 'vocab-bm-btn' + (on ? ' on' : ''), dataset: dataset,
        'aria-pressed': String(on), 'aria-label': App.I18N.pick('북마크', 'Bookmark')
    }, on ? '★' : '☆');
}

function _setBmButtonState(btn, on) {
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.textContent = on ? '★' : '☆';
}

// 북마크 개수 표시 + 버튼 활성/비활성. 화면에 그려진 ☆도 현재 보관 상태에 맞춘다.
function _syncBookmarkUi() {
    const B = _bm();
    if (!B) return;
    const n = B.count();
    const countEl = document.getElementById('vocabBmCount');
    if (countEl) countEl.textContent = String(n);
    ['btnVocabBmCreate', 'btnVocabBmClear', 'btnVocabBmAppend'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.disabled = n === 0;
    });
    if (n === 0) _closeAppendPicker();   // 북마크가 비면 열려 있던 리스트 고르기 창도 닫는다
    _syncBulkButtons();
    document.querySelectorAll('#vocabSearchResults .vocab-bm-btn').forEach((btn) => {
        const entry = btn.dataset.bmAll !== undefined
            ? (_allListsResults[Number(btn.dataset.bmAll)] && _entryFromAll(_allListsResults[Number(btn.dataset.bmAll)]))
            : (_vocabSearchResults[Number(btn.dataset.bmIndex)] && _entryFromSingle(_vocabSearchResults[Number(btn.dataset.bmIndex)]));
        if (entry) _setBmButtonState(btn, B.has(entry));
    });
}

// "결과 전체 담기"의 대상 = 지금 검색 결과 전체(필터 적용, "더 보기"로 아직 안 그린 것 포함).
// 북마크 보기 중에는 대상이 없다.
function _currentResultEntries() {
    if (_bookmarkView || !_bm()) return [];
    return _isAllListsMode()
        ? _allListsResults.map(_entryFromAll)
        : _vocabSearchResults.map(_entryFromSingle);
}

function _setButtonLabel(btn, kr, en) {
    const krEl = btn.querySelector('.lang-kr');
    const enEl = btn.querySelector('.lang-en');
    if (krEl) krEl.textContent = kr;
    if (enEl) enEl.textContent = en;
}

// 결과가 전부 이미 담겨 있으면 같은 버튼이 "결과 전체 빼기"가 된다(☆ 하나를 다시 누르면 빠지는 것과 같은 감각).
function _syncBulkButtons() {
    const B = _bm();
    const allBtn = document.getElementById('btnVocabBmAll');
    if (B && allBtn) {
        const entries = _currentResultEntries().filter((e) => String(e.word).trim());
        const have = new Set(B.list().map(B.keyOf));
        const allIn = entries.length > 0 && entries.every((e) => have.has(B.keyOf(e)));
        const n = entries.length;
        allBtn.disabled = n === 0;
        allBtn.dataset.mode = allIn ? 'remove' : 'add';
        if (allIn) _setButtonLabel(allBtn, '★ 결과 전체 빼기 (' + n + ')', '★ Remove all results (' + n + ')');
        else _setButtonLabel(allBtn, '☆ 결과 전체 담기' + (n ? ' (' + n + ')' : ''), '☆ Bookmark all results' + (n ? ' (' + n + ')' : ''));
    }
    const viewBtn = document.getElementById('btnVocabBmView');
    if (viewBtn) {
        viewBtn.setAttribute('aria-pressed', String(_bookmarkView));
        if (_bookmarkView) _setButtonLabel(viewBtn, '↩ 검색 결과로', '↩ Back to results');
        else _setButtonLabel(viewBtn, '📋 북마크 보기', '📋 View bookmarks');
    }
}

function _bulkBookmark() {
    const B = _bm();
    const btn = document.getElementById('btnVocabBmAll');
    const entries = _currentResultEntries();
    if (!B || !btn || entries.length === 0) return;
    const removing = btn.dataset.mode === 'remove';
    const n = removing ? B.removeMany(entries) : B.addMany(entries);
    _syncBookmarkUi();
    if (window.App.UI && window.App.UI.showToast) {
        window.App.UI.showToast(removing
            ? App.I18N.pick('북마크에서 ' + n + '개를 뺐어요', 'Removed ' + n + ' bookmarks')
            : App.I18N.pick('북마크에 ' + n + '개를 담았어요 (이미 있던 것은 건너뜀)', 'Bookmarked ' + n + ' (already bookmarked ones skipped)'), 2500);
    }
}

// 📋 북마크 보기 — 담아 둔 북마크를 결과 칸에 보여 주고, ★를 누르면 하나씩 뺀다.
// 행은 눌러도 학습을 시작하지 않는다: 북마크는 어느 리스트에도 속하지 않은 사본이라 학습 기록이 남을 곳이 없다.
let _bookmarkViewList = [];
function _renderBookmarkView() {
    const B = _bm();
    _bookmarkViewList = B ? B.list() : [];
    const listEl = document.getElementById('vocabSearchResults');
    if (listEl) {
        if (_bookmarkViewList.length === 0) {
            setChildren(listEl, h('div', { class: 'list-empty-note' }, App.I18N.pick('담아 둔 북마크가 없어요.', 'No bookmarks yet.')));
        } else {
            setChildren(listEl, _bookmarkViewList.map((e, i) => (
                h('div', { class: 'vocab-search-item' },
                    h('div', { class: 'vocab-search-row is-static' },
                        h('div', { class: 'vocab-search-word' }, e.word || ''),
                        h('div', { class: 'vocab-search-meaning' }, App.Text.stripPosStamp(e.meaning)),
                        e.source ? h('div', { class: 'vocab-search-source' }, '📁 ' + e.source) : null),
                    h('button', {
                        type: 'button', class: 'vocab-bm-btn on', dataset: { bmView: i },
                        'aria-pressed': 'true', 'aria-label': App.I18N.pick('북마크에서 빼기', 'Remove bookmark')
                    }, '★'))
            )));
        }
    }
    const actionsEl = document.getElementById('vocabSearchActions');
    if (actionsEl) actionsEl.hidden = true;
    _syncBookmarkUi();
}

// 북마크가 바뀐 뒤 화면 갱신 — 북마크 보기 중이면 목록을 다시 그리고, 아니면 개수/버튼만 맞춘다.
function _refreshBookmarks() {
    if (_bookmarkView) _renderBookmarkView();
    else _syncBookmarkUi();
}

function _toggleBookmarkView() {
    _bookmarkView = !_bookmarkView;
    _closeAppendPicker();
    if (_bookmarkView) { _renderBookmarkView(); return; }
    if (_isAllListsMode()) _renderAllListsResults(_allListsFull, _lastQuery);
    else _renderVocabSearchResults(_vocabSearchResults, _lastQuery);
}

async function _createListFromBookmarks() {
    const B = _bm();
    const Data = window.App && window.App.Data;
    if (!B || !Data || typeof Data.saveListFromItems !== 'function' || B.count() === 0) return;

    const stamp = (typeof App.Time.localDateKey === 'function') ? App.Time.localDateKey() : '';
    const input = await App.UI.askText({
        title: App.I18N.pick('북마크로 리스트 만들기', 'Create list from bookmarks'),
        message: App.I18N.pick('새 리스트 이름을 입력하세요 (북마크 ' + B.count() + '개)', 'Name for the new list (' + B.count() + ' bookmarks)'),
        defaultValue: App.I18N.pick('북마크', 'Bookmarks') + (stamp ? '_' + stamp : '')
    });
    if (input === null) return;
    const name = input.trim();
    if (!name) {
        App.UI.notify(App.I18N.pick('이름을 입력해야 저장할 수 있어요.', 'Please enter a name.'));
        return;
    }

    // 지금 열려 있는 리스트와 같은 이름으로 덮어쓰면, 메모리에 있는 옛 리스트가 나중에 같은
    // 이름의 학습 기록을 다시 써서 새 문장에 옛 기록이 붙는다 — 아예 막는다.
    const State = window.App.State;
    const activeNames = [State && State.getCurrentFileName && State.getCurrentFileName(),
        State && State.getDialogFileName && State.getDialogFileName()].filter(Boolean);
    if (activeNames.includes(name)) {
        App.UI.notify(App.I18N.pick('지금 열려 있는 리스트와 같은 이름은 쓸 수 없어요. 다른 이름을 입력해 주세요.',
            'That name is the currently open list. Please choose another name.'));
        return;
    }

    if (Data.getSavedLists().some((l) => l.fileName === name)) {
        if (!(await App.UI.confirmAction(App.I18N.pick('"' + name + '" 이름으로 이미 저장된 리스트가 있어요. 덮어쓸까요?',
            '"' + name + '" already exists. Overwrite?'), { okLabel: App.I18N.pick('덮어쓰기', 'Overwrite') }))) return;
    }

    const count = B.count();
    if (!Data.saveListFromItems(name, B.toListItems())) {
        App.UI.notify(App.I18N.pick('저장할 문장이 없어 리스트를 만들지 못했습니다.', 'No sentences to save.'));
        return;
    }
    B.clear();
    const renderSaved = window.App.UI && window.App.UI.renderSavedListsUI;
    if (typeof renderSaved === 'function') renderSaved();
    _refreshBookmarks();
    if (window.App.UI && window.App.UI.showToast) {
        window.App.UI.showToast(App.I18N.pick('📌 "' + name + '" 리스트를 만들었어요 (' + count + '문장). 메뉴에서 열 수 있어요.',
            '📌 Created "' + name + '" (' + count + ' sentences). Open it from the menu.'), 3500);
    }
}

// ── 기존 리스트에 추가: 저장된 "단어장" 리스트 중 하나를 골라 그 뒤에 이어 붙인다 ──
// (회화 리스트는 A/B 대화 형식이라 대상이 아니다 — Data.appendToList()도 거부한다.)
function _closeAppendPicker() {
    const picker = document.getElementById('vocabBmPicker');
    if (picker) { picker.hidden = true; picker.textContent = ''; }
}

function _toggleAppendPicker() {
    const picker = document.getElementById('vocabBmPicker');
    const Data = window.App && window.App.Data;
    const B = _bm();
    if (!picker || !Data || !B || B.count() === 0) return;
    if (!picker.hidden) { _closeAppendPicker(); return; }

    const State = window.App.State;
    const active = State && State.getCurrentFileName && State.getCurrentFileName();
    const lists = Data.getSavedLists().filter((l) => l.type === 'vocab');
    if (lists.length === 0) {
        setChildren(picker, h('div', { class: 'vocab-bm-picker-empty' },
            App.I18N.pick('이어 붙일 수 있는 저장된 단어장 리스트가 없어요. 먼저 "새 리스트 만들기"를 써 주세요.',
                'No saved word lists to add to. Use "Make a list" first.')));
    } else {
        setChildren(picker, lists.map((l, i) => (
            h('button', { type: 'button', class: 'vocab-bm-picker-item', dataset: { listIndex: i } },
                h('span', null, l.fileName + (l.fileName === active ? ' ' + App.I18N.pick('(열려 있음)', '(open)') : '')),
                h('small', null, (Number(l.count) || 0) + App.I18N.pick('개', '')))
        )));
        picker._lists = lists.map((l) => l.fileName);
    }
    picker.hidden = false;
}

async function _appendBookmarksToList(name) {
    const B = _bm();
    const Data = window.App && window.App.Data;
    if (!B || !Data || typeof Data.appendToListAsync !== 'function' || B.count() === 0) return;

    const count = B.count();
    const result = await Data.appendToListAsync(name, B.toListItems());
    if (!result) {
        App.UI.notify(App.I18N.pick('이 리스트에는 추가할 수 없어요(회화 리스트이거나 없는 리스트).', 'Cannot add to this list (dialog list or missing).'));
        return;
    }
    _closeAppendPicker();
    if (result.added === 0) {
        App.UI.notify(App.I18N.pick('북마크 ' + count + '개가 모두 이미 그 리스트에 있어서 추가된 문장이 없어요.',
            'All ' + count + ' bookmarks are already in that list; nothing was added.'));
        return;   // 북마크는 그대로 둔다(다른 리스트에 추가하거나 다시 시도할 수 있게)
    }
    B.clear();
    const renderSaved = window.App.UI && window.App.UI.renderSavedListsUI;
    if (typeof renderSaved === 'function') renderSaved();
    _refreshBookmarks();
    if (window.App.UI && window.App.UI.showToast) {
        const dup = result.skipped > 0 ? App.I18N.pick(' (이미 있는 ' + result.skipped + '개는 건너뜀)', ' (' + result.skipped + ' duplicates skipped)') : '';
        window.App.UI.showToast(App.I18N.pick('➕ "' + name + '"에 ' + result.added + '문장 추가 → 총 ' + result.total + '문장' + dup,
            '➕ Added ' + result.added + ' to "' + name + '" → ' + result.total + ' total' + dup), 3500);
    }
}

async function _clearBookmarks() {
    const B = _bm();
    if (!B || B.count() === 0) return;
    if (!(await App.UI.confirmAction(App.I18N.pick('북마크 ' + B.count() + '개를 모두 비울까요?', 'Clear all ' + B.count() + ' bookmarks?'), { okLabel: App.I18N.pick('비우기', 'Clear') }))) return;
    B.clear();
    _refreshBookmarks();
}

function _sourceBadgeNode(result) {
    if (result.isActive) return null;
    const label = result.sourceFileName || App.I18N.pick('(이름 없음)', '(unnamed)');
    // 참고자료(검색·예문 보기 전용)는 📚로 구분한다 — 탭해도 그 리스트로 이동하지 않는다(아래 _activateAllListsResult).
    return h('div', { class: 'vocab-search-source' }, (result.isReference ? '📚' : '📁') + ' ' + label);
}

// 전체 리스트 모드 결과 렌더링. 단어(vocab)/회화(dialog)가 섞여 나오므로 항목별로 다르게 그린다.
// 일괄 깜박이/퀴즈 시작 버튼은 없다(이유는 _activateAllListsResult() 주석 — 비활성 리스트 항목은 정답 기록이
// 저장될 곳이 없다).
// 필터 두 줄: ① 전체 / 단어·숙어 / 문장 ② 전체 언어 / 영어 / 중국어 / 일본어 / 기타. 눌린 필터는 강조한다.
// 결과 언어(r.lang)는 core/js/vocab_search_common.js가 붙인다(한자만 있는 일본어 단어 처리 포함).
// 각 줄의 개수는 "다른 줄의 필터를 적용한 상태"로 센다 — 일본어를 고르면 ①의 개수가 일본어 기준이 된다.
const _LANG_KEYS = ['en', 'zh', 'ja', 'other'];
function _filterBarNodes(full) {
    const byLang = full.filter((r) => _langFilter === 'all' || r.lang === _langFilter);
    const byKind = full.filter((r) => _resultFilter === 'all' || r.kind === _resultFilter);
    const nWord = byLang.filter((r) => r.kind === 'word').length;
    const nSent = byLang.length - nWord;
    const btn = (dsKey, key, current, label, n) => {
        const on = current === key;
        const ds = {};
        ds[dsKey] = key;
        return h('button', {
            type: 'button', class: 'vocab-search-filter' + (on ? ' active' : ''), dataset: ds,
            'aria-pressed': String(on)
        }, label + ' ' + n);
    };
    const langLabel = {
        en: App.I18N.pick('영어', 'English'), zh: App.I18N.pick('중국어', 'Chinese'),
        ja: App.I18N.pick('일본어', 'Japanese'), other: App.I18N.pick('기타', 'Other')
    };
    // 결과에 있는 언어만 버튼으로 보인다(지금 고른 언어는 0개여도 남겨 둬야 다시 풀 수 있다).
    const langs = _LANG_KEYS.filter((k) => k === _langFilter || full.some((r) => r.lang === k));
    return [
        h('div', { class: 'vocab-search-filterbar' },
            btn('vsFilter', 'all', _resultFilter, App.I18N.pick('전체', 'All'), byLang.length),
            btn('vsFilter', 'word', _resultFilter, App.I18N.pick('단어·숙어', 'Words'), nWord),
            btn('vsFilter', 'sentence', _resultFilter, App.I18N.pick('문장', 'Sentences'), nSent)),
        h('div', { class: 'vocab-search-filterbar vocab-search-langbar' },
            btn('vsLang', 'all', _langFilter, App.I18N.pick('전체 언어', 'All languages'), byKind.length),
            langs.map((k) => btn('vsLang', k, _langFilter, langLabel[k], byKind.filter((r) => r.lang === k).length)))
    ];
}

function _applyResultFilter(full) {
    return full.filter((r) => (_resultFilter === 'all' || r.kind === _resultFilter) &&
        (_langFilter === 'all' || r.lang === _langFilter));
}

function _renderAllListsResults(results, query) {
    _allListsFull = Array.isArray(results) ? results : [];
    _allListsResults = _applyResultFilter(_allListsFull);
    const listEl = document.getElementById('vocabSearchResults');
    if (listEl) {
        if (_allListsFull.length === 0) {
            setChildren(listEl, _emptyResultsNode(query));
        } else if (_allListsResults.length === 0) {
            setChildren(listEl, _filterBarNodes(_allListsFull),
                h('div', { class: 'list-empty-note' }, App.I18N.pick('이 조건의 결과가 없습니다.', 'No results for these filters.')));
        } else {
            const shown = _allListsResults.slice(0, _renderedCount);
            setChildren(listEl, _filterBarNodes(_allListsFull), shown.map((r, i) => {
                const isDialog = r.sourceType === 'dialog';
                const main = isDialog ? (r.item.text || '') : (r.item.word || '');
                const sub = isDialog ? (r.item.translation || '') : App.Text.stripPosStamp(r.item.meaning);
                return h('div', { class: 'vocab-search-item' },
                    h('button', { type: 'button', class: 'vocab-search-row', dataset: { allIndex: i } },
                        h('div', { class: 'vocab-search-word' }, (isDialog ? '💬 ' : '') + main),
                        h('div', { class: 'vocab-search-meaning' }, sub),
                        _sourceBadgeNode(r)),
                    _bmButtonNode(_entryFromAll(r), { bmAll: i }));
            }), _showMoreNode(_allListsResults.length));
        }
    }
    _syncBookmarkUi();
    // 전체 리스트 모드는 일괄 시작 버튼 자체를 숨긴다(위 함수 설명 참고).
    const actionsEl = document.getElementById('vocabSearchActions');
    if (actionsEl) actionsEl.hidden = true;
}

function _renderVocabSearchResults(items, query) {
    _vocabSearchResults = Array.isArray(items) ? items : [];

    const listEl = document.getElementById('vocabSearchResults');
    if (listEl) {
        if (_vocabSearchResults.length === 0) {
            setChildren(listEl, _emptyResultsNode(query));
        } else {
            const shown = _vocabSearchResults.slice(0, _renderedCount);
            setChildren(listEl, shown.map((item, i) => (
                h('div', { class: 'vocab-search-item' },
                    h('button', { type: 'button', class: 'vocab-search-row', dataset: { index: i } },
                        h('div', { class: 'vocab-search-word' }, item.word || ''),
                        h('div', { class: 'vocab-search-meaning' }, App.Text.stripPosStamp(item.meaning))),
                    _bmButtonNode(_entryFromSingle(item), { bmIndex: i }))
            )), _showMoreNode(_vocabSearchResults.length));
        }
    }

    // "이 결과로 깜박이/퀴즈 시작" 버튼과 개수는 화면에 몇 개가 그려졌는지와
    // 무관하게 항상 검색 결과 전체(_vocabSearchResults)를 기준으로 동작한다 —
    // _buildSessionPool()가 이 배열을 그대로 읽으므로 렌더링 상한(_renderedCount)의
    // 영향을 받지 않는다.
    const actionsEl = document.getElementById('vocabSearchActions');
    if (actionsEl) actionsEl.hidden = _vocabSearchResults.length === 0;
    _updateActionCounts();
    _syncBookmarkUi();
}

// 검색 입력(index.html data-input="onVocabSearchInput") — 체크박스 상태에 따라
// 단일 리스트(searchVocabulary)/전체 리스트(searchAllLists) 검색으로 갈린다.
// 검색어가 바뀌면 결과 집합 자체가 달라지므로 소진 커서(_sessionCursor)도
// 같이 리셋한다(전체 리스트 모드는 그 커서를 안 쓰지만 리셋해서 나쁠 거 없다).
let _searchSeq = 0;
function _runVocabSearch(value) {
    _sessionCursor = 0;
    _renderedCount = INITIAL_SHOW;
    _lastQuery = value;
    _bookmarkView = false;   // 검색어를 새로 치면 북마크 보기를 끝내고 검색 결과로 돌아간다
    const seq = ++_searchSeq;   // 비동기 전체 검색 도중 검색어가 바뀌거나 모드가 바뀌면 이 번호가 낡아 결과를 버린다
    if (_isAllListsMode()) {
        const isStale = () => seq !== _searchSeq;
        const search = App.Search.searchAllListsAsync
            ? App.Search.searchAllListsAsync(value, isStale)
            : Promise.resolve(typeof App.Search.searchAllLists === 'function' ? App.Search.searchAllLists(value) : []);
        search.then((results) => {
            if (results === null || isStale()) return;
            _renderAllListsResults(results, value);
        }).catch((err) => console.warn('[vocab_search_ui.js]', err));
        return;
    }
    const results = (typeof App.Search.searchVocabulary === 'function') ? App.Search.searchVocabulary(value) : [];
    _renderVocabSearchResults(results, value);
}

// 글자를 칠 때마다 검색하면 큰 목록(저장 리스트가 여럿이면 통째로 다시 해석한다)에서 타자 속도를 못 따라가
// 입력이 끊긴다. 입력이 잠깐(SEARCH_DEBOUNCE_MS) 멈춘 뒤 한 번만 검색한다. 입력창을 비울 때와 programmatic
// 호출(immediate=true, 예: 체크박스 전환)은 기다리지 않고 바로 실행한다.
const SEARCH_DEBOUNCE_MS = 200;
let _searchTimer = null;

window.App.UI.onVocabSearchInput = function (value, immediate) {
    clearTimeout(_searchTimer);
    _searchTimer = null;
    if (immediate || !String(value == null ? '' : value).trim()) {
        _runVocabSearch(value);
        return;
    }
    _searchTimer = setTimeout(() => { _searchTimer = null; _runVocabSearch(value); }, SEARCH_DEBOUNCE_MS);
};

// "더 보기" 버튼 — 재검색 없이 이미 계산된 결과 배열(_vocabSearchResults 또는
// _allListsResults, 지금 모드에 맞는 쪽)을 그대로 다시 그리기만 한다.
function _showMoreResults() {
    _renderedCount = Math.min(_renderedCount + SHOW_MORE_STEP, MAX_TOTAL_SHOW);
    if (_isAllListsMode()) {
        _renderAllListsResults(_allListsFull, _lastQuery);
    } else {
        _renderVocabSearchResults(_vocabSearchResults, _lastQuery);
    }
}

// "저장된 리스트 전체에서 찾기" 체크박스가 바뀌면 지금 입력된 검색어로 다시
// 검색한다 — 글자를 안 바꿔도 모드 전환 즉시 결과가 갱신되어야 하므로.
window.App.UI.onVocabSearchAllListsToggle = function () {
    const input = document.getElementById('vocabSearchInput');
    window.App.UI.onVocabSearchInput(input ? input.value : '', true);
};

// 깜박이는 ▶와 같은 입구(App.Reading.startPlayback)로 시작해야 독해 모드면 독해 흐름으로 돈다.
// 퀴즈는 멈춰 둔 판을 이어 풀면 안 되므로 새 판(startQuiz)으로 시작한다.
function _startVocabPool(pool, forcedKey, mode, startFn) {
    if (!Array.isArray(pool) || pool.length === 0) return;
    window.App.Pool[forcedKey] = pool.slice();
    if (typeof window.App.Engine.selectMode === 'function') window.App.Engine.selectMode(mode);
    if (typeof window.App.UI.closePopup === 'function') window.App.UI.closePopup('vocabSearchPopup');
    const start = startFn === 'startPlayback' ? window.App.Reading.startPlayback : window.App.Quiz.startQuiz;
    if (typeof start === 'function') start();
}

function startVocabStudyWithResults() {
    _startVocabPool(_buildSessionPool('study'), 'forcedStudyPool', 'study', 'startPlayback');
}

function startVocabQuizWithResults() {
    _startVocabPool(_buildSessionPool('quiz'), 'forcedQuizPool', 'quiz', 'startQuiz');
}

// 참고자료 결과 한 줄의 상세(파생어·예문·예문 해석)를 그 줄 밑에 펼치고 접는다. 딸린 내용이 없으면 안내만 띄운다.
function _toggleReferenceDetail(result, rowEl) {
    const host = rowEl && rowEl.closest ? rowEl.closest('.vocab-search-item') : null;
    if (!host) return;
    const old = host.querySelector('.vocab-search-detail');
    if (old) { old.remove(); return; }
    const it = result.item || {};
    const lines = [it.derivative, it.example, it.exampleTranslation].filter(Boolean);
    const box = document.createElement('div');
    box.className = 'vocab-search-detail';
    box.textContent = lines.length ? lines.join('\n') : App.I18N.pick('참고자료 항목이에요. ☆를 눌러 담으면 학습 리스트로 만들 수 있어요.', 'Reference item. Tap ☆ to collect it into a study list.');
    host.appendChild(box);
}

// 전체 리스트 모드에서 결과 한 줄을 탭했을 때의 이동/시작 로직.
//
// ⚠️ 여러 결과를 묶어 깜박이/퀴즈로 "일괄 시작"하지 않는 이유: 비활성 저장 리스트의 항목은 mem_ 진행기록이
// 안 합쳐진 스냅샷이라, 퀴즈 풀에 넣어 정답/오답을 기록해도 saveLocal()이 "지금 활성인 vocabulary/dialogScript"
// 배열만 저장하므로 기록이 조용히 사라진다. 그래서 "그 리스트를 활성으로 전환 → 안에서 실제 항목을 다시 찾아
// 이동"까지만 한다 — 전환 후엔 진짜 활성 항목이라 이후 학습 기록이 정상 저장된다.
async function _activateAllListsResult(result, rowEl) {
    if (!result) return;
    // 참고자료 항목은 열 리스트가 없다 → 탭하면 딸린 설명(파생어/예문)을 펼치고 접는다. 학습 리스트로 담는 건 오른쪽 ☆.
    if (result.isReference) { _toggleReferenceDetail(result, rowEl); return; }
    const Data = window.App && window.App.Data;
    const State = window.App && window.App.State;

    if (result.sourceType === 'dialog') {
        const activate = () => {
            const script = (State && State.getDialogScript) ? (State.getDialogScript() || []) : [];
            const idx = script.findIndex((d) => d.num === result.item.num);
            if (idx === -1) return;
            if (typeof window.App.Engine.selectMode === 'function') window.App.Engine.selectMode('dialog');
            if (typeof window.App.UI.closePopup === 'function') window.App.UI.closePopup('vocabSearchPopup');
            if (typeof window.App.Engine.jumpToDialogLine === 'function') window.App.Engine.jumpToDialogLine(idx);
        };
        if (result.isActive) {
            activate();
        } else if (Data && typeof Data.loadSavedListAsync === 'function') {
            await Data.loadSavedListAsync(result.sourceFileName);
            activate();
        }
        return;
    }

    // vocab
    if (result.isActive) {
        _startVocabPool([result.item], 'forcedStudyPool', 'study', 'startPlayback');
        return;
    }
    if (Data && typeof Data.loadSavedListAsync === 'function') {
        await Data.loadSavedListAsync(result.sourceFileName);
        // 방금 로드된 실제 활성 vocabulary에서 같은 num의 "진짜" 항목을 다시
        // 찾는다 — result.item은 mem_ 진행기록이 안 합쳐진 원본 스냅샷이라,
        // 그대로 쓰면 이 세션의 학습 기록이 실제 항목에 안 붙는다.
        const vocab = (State && State.getVocabulary) ? (State.getVocabulary() || []) : [];
        const real = vocab.find((v) => v.num === result.item.num) || result.item;
        _startVocabPool([real], 'forcedStudyPool', 'study', 'startPlayback');
    }
}

window.App.UI.showVocabSearchPopup = showVocabSearchPopup;
window.App.UI.startVocabStudyWithResults = startVocabStudyWithResults;
window.App.UI.startVocabQuizWithResults = startVocabQuizWithResults;

// #vocabSearchResults는 매번 새로 그려지므로(위 _renderVocabSearchResults/
// _renderAllListsResults), 행마다 리스너를 새로 붙이는 대신 컨테이너 자체에 한 번만
// 위임 리스너를 건다(js/dialog_review.js의 #dialogJumpList와 같은 패턴).
(function () {
    const resultsEl = document.getElementById('vocabSearchResults');
    if (resultsEl) {
        resultsEl.addEventListener('click', (e) => {
            // 북마크 ☆/★ 토글 — 행 전체 탭(그 한 문장으로 학습 시작)과 겹치지 않게 먼저 처리하고 끝낸다.
            const bmBtn = e.target.closest('.vocab-bm-btn');
            if (bmBtn && resultsEl.contains(bmBtn)) {
                const B = _bm();
                if (!B) return;
                if (bmBtn.dataset.bmView !== undefined) {   // 북마크 보기의 ★ = 그 북마크 빼기
                    const entry = _bookmarkViewList[Number(bmBtn.dataset.bmView)];
                    if (entry) B.removeMany([entry]);
                    _renderBookmarkView();
                    return;
                }
                const entry = bmBtn.dataset.bmAll !== undefined
                    ? _entryFromAll(_allListsResults[Number(bmBtn.dataset.bmAll)])
                    : _entryFromSingle(_vocabSearchResults[Number(bmBtn.dataset.bmIndex)]);
                _setBmButtonState(bmBtn, B.toggle(entry));
                _syncBookmarkUi();
                return;
            }
            const filterBtn = e.target.closest('[data-vs-filter]');
            if (filterBtn && resultsEl.contains(filterBtn)) {
                _resultFilter = filterBtn.dataset.vsFilter;
                _renderedCount = INITIAL_SHOW;
                _renderAllListsResults(_allListsFull, _lastQuery);
                return;
            }
            const langBtn = e.target.closest('[data-vs-lang]');
            if (langBtn && resultsEl.contains(langBtn)) {
                _langFilter = langBtn.dataset.vsLang;
                _renderedCount = INITIAL_SHOW;
                _renderAllListsResults(_allListsFull, _lastQuery);
                return;
            }
            const moreBtn = e.target.closest('[data-show-more]');
            if (moreBtn && resultsEl.contains(moreBtn)) {
                _showMoreResults();
                return;
            }
            const btn = e.target.closest('.vocab-search-row');
            if (!btn || !resultsEl.contains(btn)) return;
            if (btn.dataset.allIndex !== undefined) {
                _activateAllListsResult(_allListsResults[Number(btn.dataset.allIndex)], btn).catch((err) => console.warn('[vocab_search_ui.js]', err));
                return;
            }
            const item = _vocabSearchResults[Number(btn.dataset.index)];
            if (item) _startVocabPool([item], 'forcedStudyPool', 'study', 'startPlayback');
        });
    }

    // 북마크 바 버튼(새 리스트 만들기 / 비우기). 직접 리스너를 거는 이유: 이 화면 전용이라 index.html의
    // data-bind 이름 체계(전역 디스패치 테스트 대상)에 올릴 필요가 없다.
    const bmCreateEl = document.getElementById('btnVocabBmCreate');
    if (bmCreateEl) bmCreateEl.addEventListener('click', _createListFromBookmarks);
    const bmClearEl = document.getElementById('btnVocabBmClear');
    if (bmClearEl) bmClearEl.addEventListener('click', _clearBookmarks);
    const bmAllEl = document.getElementById('btnVocabBmAll');
    if (bmAllEl) bmAllEl.addEventListener('click', _bulkBookmark);
    const bmViewEl = document.getElementById('btnVocabBmView');
    if (bmViewEl) bmViewEl.addEventListener('click', _toggleBookmarkView);
    const bmAppendEl = document.getElementById('btnVocabBmAppend');
    if (bmAppendEl) bmAppendEl.addEventListener('click', _toggleAppendPicker);
    // 리스트 고르기 창은 열 때마다 다시 그려지므로 컨테이너에 위임 리스너를 한 번만 건다.
    const bmPickerEl = document.getElementById('vocabBmPicker');
    if (bmPickerEl) {
        bmPickerEl.addEventListener('click', (e) => {
            const btn = e.target.closest('.vocab-bm-picker-item');
            if (!btn || !bmPickerEl.contains(btn)) return;
            const name = (bmPickerEl._lists || [])[Number(btn.dataset.listIndex)];
            if (name) _appendBookmarksToList(name).catch((err) => console.warn('[vocab_search_ui.js]', err));
        });
    }
    _syncBookmarkUi();

    // "사용할 개수" 입력이 바뀔 때마다 두 버튼의 개수 표시를 다시 계산한다
    // (실제 시작 시점의 _buildSessionPool() 결과와 항상 일치시키기 위함).
    const limitInputEl = document.getElementById('vocabSearchLimitCount');
    if (limitInputEl) {
        limitInputEl.addEventListener('input', _updateActionCounts);
    }
})();

})();
