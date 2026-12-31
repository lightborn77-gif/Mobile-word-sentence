/* =========================================================
 * 통계 창 탭 구조 (App.StatsPages) + "퀴즈 기록"·"약한 단어"·"습관"·"진도·예보" 탭
 * - 탭 하나 = { id, labelKey, labelDefault, render(container) }. register로 등록하면 탭 줄에 붙고, 탭이 보일 때마다
 *   render가 불린다(숨은 탭은 계산하지 않는다). 요약 탭은 index.html의 정적 카드를 그대로 쓰는 특별 탭이다.
 * - 마지막으로 본 탭과 필터 선택은 메모리에만 둔다(저장 키를 만들지 않으려고).
 * - 표 집계는 core의 QuizRecords.summarize가 하고, 여기서는 그리기만 한다.
 * ========================================================= */
(function () {
'use strict';

const _pages = [];
let _current = 'summary';
let _statsPeriod = '30';      // '7' | '30' | 'all'
let _statsListMode = 'current'; // 'current' | 'all'
let _runsShown = 5;           // 최근 판 목록은 5개씩 — 20개가 한꺼번에 나오면 어지럽다
let _statsSrc = 'normal';     // 'normal' | 'all' — 약한 단어·일회용 풀 판이 일반 판 표를 끌어내리지 않게 기본은 일반 판만

function _dyn() { return App.UI.$id('statsDynamicPage'); }

function _renderTabs() {
    const bar = App.UI.$id('statsTabs');
    if (!bar) return;
    App.DOM.setChildren(bar, _pages.map(function (pg) {
        return App.DOM.h('button', {
            type: 'button', role: 'tab', class: 'stats-tab',
            'aria-selected': pg.id === _current ? 'true' : 'false',
            onclick: function () { show(pg.id); }
        }, App.I18N.t(pg.labelKey, pg.labelDefault || pg.id));
    }));
    // 탭이 늘어 폰에서 넘칠 때 고른 탭이 가려지지 않게 가운데로 민다. 창이 아직 안 보이는 때(폭 0)는 다음 프레임에 한 번 더.
    const centre = function () {
        const sel = bar.querySelector('[aria-selected="true"]');
        if (sel && bar.clientWidth) bar.scrollLeft = Math.max(0, sel.offsetLeft - (bar.clientWidth - sel.offsetWidth) / 2);
    };
    centre();
    if (window.requestAnimationFrame) window.requestAnimationFrame(centre);
}

function register(page) {
    _pages.push(page);
    _renderTabs();
}

function show(id) {
    const pg = _pages.filter(function (p) { return p.id === id; })[0] || _pages[0];
    if (!pg) return;
    _current = pg.id;
    _renderTabs();
    const summary = document.querySelector('#statsModal .stats-page[data-page="summary"]');
    const dyn = _dyn();
    if (!summary || !dyn) return;
    const isSummary = typeof pg.render !== 'function';
    summary.hidden = !isSummary;
    dyn.hidden = isSummary;
    if (!isSummary) { App.DOM.setChildren(dyn); pg.render(dyn); }
}

function refresh() {
    if (_current !== 'summary') show(_current);
}

function current() { return _current; }

// ── 퀴즈 기록 탭 ───────────────────────────────────────────
function _chip(label, on, onclick) {
    return App.DOM.h('button', { type: 'button', class: 'stats-chip', 'aria-pressed': on ? 'true' : 'false', onclick: onclick }, label);
}

// 필터는 칩 여러 줄 대신 한 줄 선택 상자로 — 폰에서 표가 아래로 밀리지 않게.
function _select(options, value, onchange) {
    return App.DOM.h('select', { class: 'stats-select', onchange: function (e) { onchange(e.target.value); } },
        options.map(function (o) { return App.DOM.h('option', { value: o[0], selected: o[0] === value }, o[1]); }));
}

function _pct(v) { return Math.round(v * 100) + '%'; }

function _cellNode(mode, cell) {
    if (!cell || cell.t === 0) return App.DOM.h('td', null, '–');
    // 기록이 적은 칸은 흐리게 하고 추천 판정에서도 빠진다(QuizRecords.recommend).
    // 한 줄에 다 넣으면 폰 폭에서 빽빽해 보조 숫자를 줄마다 나눈다.
    const sub = [App.I18N.t('statsCellAdj', '보정 {adj}%', { adj: Math.round(cell.adj * 100) }),
        App.I18N.t('statsCellCount', '문제 {t} · 판 {r}', { t: cell.t, r: cell.runs })];
    if (cell.secPerQ !== null) sub.push(App.I18N.t('statsCellSec', '문제당 {s}초', { s: (Math.round(cell.secPerQ * 10) / 10) }));
    return App.DOM.h('td', { class: cell.enough ? '' : 'stats-thin' },
        App.DOM.h('div', { class: 'stats-cell-main' }, _pct(cell.rate)),
        sub.map(function (line) { return App.DOM.h('div', { class: 'stats-cell-sub' }, line); }),
        cell.enough ? null : App.DOM.h('div', { class: 'stats-cell-sub' }, App.I18N.t('statsThin', '기록 부족')));
}

function _durationText(sec) {
    const s = Math.round(sec);
    return s >= 60
        ? App.I18N.t('timeMinSec', '{m}분 {s}초', { m: Math.floor(s / 60), s: s % 60 })
        : App.I18N.t('timeSec', '{s}초', { s: s });
}

const SMALL_RUN = 10;   // 이보다 문제가 적은 판은 목록에서 "문제 적음"으로 알린다(표 집계에는 그대로 들어간다)

function _runLine(e, modeName, dirName) {
    const byDir = e.byDir && Object.keys(e.byDir).length;
    const dir = byDir ? (Object.keys(e.byDir).length > 1 ? dirName.mixed : dirName[Object.keys(e.byDir)[0]])
        : (dirName[e.direction] || dirName.mixed);
    const src = e.src === 'weak' ? '⚡ ' : (e.src === 'forced' ? '📌 ' : '');
    // 방금 푼 판을 찾기 쉽게 시각까지 붙인다(같은 날 여러 판이 같은 줄처럼 보이던 것).
    const dt = new Date(e.date); // date-lint: 시각(시:분) 표시용
    const hhmm = isNaN(dt.getTime()) ? '' : ' ' + String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
    // 한 줄에 다 넣으면 빽빽해 윗줄(언제·무엇을·점수)과 아랫줄(문제 수·시간·범위·꼬리표)로 나눈다.
    const main = [src + App.Time.toDateKey(e.date).slice(5) + hhmm, modeName[e.mode] || modeName.choice, dir, Math.round(e.rate) + '%'];
    const sub = [App.I18N.t('statsRunQs', '{n}문제', { n: e.total })];
    if (typeof e.sec === 'number' && Number.isFinite(e.sec)) sub.push(_durationText(e.sec));
    if (e.range) sub.push(App.I18N.t('statsRunRange', '{a}~{b}번', { a: e.range.start, b: e.range.end }));
    // 중단한 판은 표에서 빠지고, 문제 적은 판은 표에 들어가도 믿기 어렵다 — 목록에서 그 사정이 보이게 한다.
    if (e.partial) sub.push(App.I18N.t('statsRunPartial', '중단'));
    else if (e.total < SMALL_RUN) sub.push(App.I18N.t('statsRunSmall', '문제 적음'));
    return App.DOM.h('div', { class: 'stats-run' },
        App.DOM.h('div', null, main.join(' · ')),
        App.DOM.h('div', { class: 'stats-run-sub' }, sub.join(' · ')));
}

// 추천 버튼: 이번 한 판만 그 답 방식·방향으로 일반 퀴즈를 시작한다(저장된 설정은 그대로, 기록은 일반 판으로 남는다).
function _startRecommended(rec) {
    App.Quiz.markNextRunConditions({ mode: rec.mode, direction: rec.weakDir });
    App.UI.closePopup('statsModal');
    App.Engine.selectMode('quiz');
    App.Quiz.startQuiz();
}

function _renderQuizPage(box) {
    const QR = App.QuizRecords;
    const logs = QR.getLogs();
    if (!logs.length) {
        App.DOM.setChildren(box, App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsQuizEmpty', '아직 끝까지 푼 퀴즈 기록이 없어요.')));
        return;
    }
    const rerender = function () { _renderQuizPage(box); };
    const today = App.Time.localDateKey();
    const cond = {};
    if (_statsPeriod !== 'all') cond.sinceKey = App.Time.addDays(today, -(Number(_statsPeriod) - 1));
    if (_statsListMode === 'current') cond.list = App.State.getCurrentFileName() || '';
    if (_statsSrc === 'normal') cond.src = 'normal';
    const sum = QR.summarize(logs, cond);

    const filters = App.DOM.h('div', { class: 'stats-filters' },
        _select([['7', App.I18N.t('statsPeriod7', '최근 7일')], ['30', App.I18N.t('statsPeriod30', '30일')], ['all', App.I18N.t('statsPeriodAll', '전체 기간')]],
            _statsPeriod, function (v) { _statsPeriod = v; _runsShown = 5; rerender(); }),
        _select([['current', App.I18N.t('statsListCurrent', '지금 리스트')], ['all', App.I18N.t('statsListAll', '전체 리스트')]],
            _statsListMode, function (v) { _statsListMode = v; _runsShown = 5; rerender(); }),
        _select([['normal', App.I18N.t('statsSrcNormal', '일반 판만')], ['all', App.I18N.t('statsSrcAll', '전부 포함')]],
            _statsSrc, function (v) { _statsSrc = v; _runsShown = 5; rerender(); }));

    const modeName = { choice: App.I18N.t('statsModeChoice', '객관식'), ox: App.I18N.t('statsModeOx', 'OX'), typing: App.I18N.t('statsModeTyping', '주관식') };
    const dirName = { wordToMeaning: App.I18N.t('statsDirW2M', '단어→뜻'), meaningToWord: App.I18N.t('statsDirM2W', '뜻→단어'), mixed: App.I18N.t('statsDirMixed', '섞기') };
    const modes = ['choice', 'ox', 'typing'];
    const head = App.DOM.h('tr', null, App.DOM.h('th', null), App.DOM.h('th', null, dirName.wordToMeaning),
        App.DOM.h('th', null, dirName.meaningToWord), App.DOM.h('th', null, App.I18N.t('statsColTotal', '합계')));
    const rows = modes.map(function (m) {
        return App.DOM.h('tr', null, App.DOM.h('th', null, modeName[m]),
            _cellNode(m, sum.cells[m].wordToMeaning), _cellNode(m, sum.cells[m].meaningToWord), _cellNode(m, sum.rows[m]));
    });
    if (sum.mixed) {
        rows.push(App.DOM.h('tr', null, App.DOM.h('th', null, App.I18N.t('statsMixedRow', '섞기(나눔 불가)')),
            App.DOM.h('td', null, '–'), App.DOM.h('td', null, '–'), _cellNode('choice', sum.mixed)));
    }
    const nodes = [filters];
    // 표에 집계된 판이 없어도(중단한 판만 있는 경우 등) 최근 판 목록은 보여 준다 — 표는 완주한 판만 세기 때문.
    const recent = QR.filterLogs(logs, { list: cond.list, src: cond.src }).filter(function (e) {
        return !cond.sinceKey || App.Time.toDateKey(e.date) >= cond.sinceKey;
    }).slice(-20).reverse();
    if (sum.runs === 0) {
        nodes.push(App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsQuizNone', '이 조건에 맞는 기록이 없어요.')));
    } else {
        const rec = QR.recommend(sum);
        if (rec) {
            nodes.push(App.DOM.h('div', { class: 'stats-rec' },
                App.DOM.h('div', null, App.I18N.t('statsRecLine', '{mode}에서 {dir} 방향이 {gap}%p 낮아요 (각 {n}판 이상)',
                    { mode: modeName[rec.mode], dir: dirName[rec.weakDir], gap: rec.gapPts, n: rec.runs })),
                App.DOM.h('button', { type: 'button', class: 'stats-weak-go', onclick: function () { _startRecommended(rec); } },
                    App.I18N.t('statsRecGo', '{dir} 방향으로 풀기', { dir: dirName[rec.weakDir] }))));
        }
        nodes.push(App.DOM.h('table', { class: 'stats-table' }, App.DOM.h('thead', null, head), App.DOM.h('tbody', null, rows)));
    }
    if (recent.length) {
        // 방금 푼 판이 기록됐는지 한눈에 보이도록 기본으로 펼쳐 둔다(맨 위 줄이 가장 최근 판).
        nodes.push(App.DOM.h('details', { class: 'stats-runs', open: true },
            App.DOM.h('summary', null, App.I18N.t('statsRunsTitle', '최근 판 {n}개', { n: recent.length })),
            recent.slice(0, _runsShown).map(function (e) { return _runLine(e, modeName, dirName); }),
            recent.length > _runsShown
                ? App.DOM.h('button', { type: 'button', class: 'stats-more', onclick: function () { _runsShown += 5; rerender(); } },
                    App.I18N.t('statsRunsMore', '더 보기 ({n}개 남음)', { n: recent.length - _runsShown }))
                : null));
    }
    nodes.push(App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsQuizNote', '보정은 찍어서 맞힌 몫을 뺀 보조 숫자예요. 방식끼리는 합치지 않아요.')));
    App.DOM.setChildren(box, nodes);
}

// ── 약한 단어 탭 ───────────────────────────────────────────
let _weakDays = 2;     // 틀린 날 수 기준
let _weakLimit = 20;   // 0 = 전부

function _startWeakQuiz(pool) {
    // 강제 풀은 getQuizPool이 섞지 않으므로 여기서 섞는다 — 순위 1번이 늘 첫 문제가 되지 않게.
    App.Pool.forcedQuizPool = App.Pool.shuffle(pool);
    App.Quiz.markNextRunSource('weak');
    App.UI.closePopup('statsModal');
    App.Engine.selectMode('quiz');
    App.Quiz.startQuiz();
}

function _renderWeakPage(box) {
    const rerender = function () { _renderWeakPage(box); };
    const vocab = App.State.getVocabulary() || [];
    const chips = App.DOM.h('div', { class: 'stats-chips' },
        [2, 3, 5].map(function (d) {
            return _chip(App.I18N.t('statsWeakDays', '틀린 날 {d}일+', { d: d }), _weakDays === d, function () { _weakDays = d; rerender(); });
        }));
    const chips2 = App.DOM.h('div', { class: 'stats-chips' },
        [20, 50, 0].map(function (n) {
            return _chip(n ? String(n) : App.I18N.t('statsWeakAll', '전부'), _weakLimit === n, function () { _weakLimit = n; rerender(); });
        }));
    const nodes = [chips, chips2];
    const words = vocab.length ? App.Pool.getWeakWords(vocab, { minDays: _weakDays, limit: _weakLimit }) : [];
    if (!vocab.length) {
        nodes.push(App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsWeakNoList', '열려 있는 리스트가 없어요.')));
    } else if (!words.length) {
        nodes.push(App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsWeakNone', '이 기준으로 약한 단어가 없어요.')));
    } else {
        nodes.push(App.DOM.h('button', { type: 'button', class: 'stats-weak-go', onclick: function () { _startWeakQuiz(words); } },
            App.I18N.t('statsWeakQuiz', '이 단어들로 퀴즈 ({n}개)', { n: words.length })));
        nodes.push(App.DOM.h('div', { class: 'stats-weak-list' }, words.map(function (v, i) {
            return App.DOM.h('div', { class: 'stats-weak-row' },
                App.DOM.h('span', { class: 'stats-weak-rank' }, String(i + 1)),
                App.DOM.h('span', { class: 'stats-weak-word' }, v.word),
                App.DOM.h('span', { class: 'stats-weak-mean' }, App.Text.stripPosStamp(v.meaning || '')),
                App.DOM.h('span', { class: 'stats-weak-stat' },
                    App.I18N.t('cardWrongStat', '✗{n}·{d}일', { n: v.totalWrong || 0, d: v.wrongDayCount || 0 })));
        })));
    }
    App.DOM.setChildren(box, nodes);
}

// ── 습관 탭 ───────────────────────────────────────────────
const _MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function _dateText(key) {
    const p = key.split('-');
    // mon: 영어 UI는 달 이름, 한국어 UI는 숫자(문구가 "{mon}월"로 받는다).
    const mon = App.I18N.current === 'en' ? _MONTHS_EN[Number(p[1]) - 1] : Number(p[1]);
    return App.I18N.t('statsDateMD', '{mon}월 {d}일', { mon: mon, d: Number(p[2]) });
}

// 달력 칸 색 단계(0=없음, 1~3). 기준은 공부한 날들의 중앙값 — 고정 숫자를 쓰면 하루 100개 하는 사람과 10개 하는 사람이 같은 색이 된다.
function _levelOf(count, median) {
    if (count <= 0) return 0;
    if (count < median * 0.5) return 1;
    return count <= median * 1.5 ? 2 : 3;
}

function _median(nums) {
    if (!nums.length) return 0;
    const a = nums.slice().sort(function (x, y) { return x - y; });
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function _renderHabitPage(box) {
    const today = App.Time.localDateKey();
    const h = App.QuizRecords.habit(App.State.getStudyLog(), App.QuizRecords.getLogs(), today);
    const streakText = App.I18N.t('statsStreak', '🔥 연속 {n}일', { n: h.streak }) +
        (h.todayDone ? '' : ' (' + App.I18N.t('statsStreakToday', '오늘 하면 {n}일', { n: h.streak + 1 }) + ')');
    const nums = App.DOM.h('div', { class: 'stats-habit-nums' },
        App.DOM.h('div', { class: 'stats-habit-main' }, streakText),
        App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsBest', '최장 {n}일', { n: h.bestStreak }) + ' · ' +
            App.I18N.t('statsAvg7', '최근 7일 하루 평균 {n}', { n: Math.round(h.avg7) })));

    // 월요일 시작 격자: 35일의 첫 날이 무슨 요일이든 앞을 빈 칸으로 채워 요일 줄을 맞춘다.
    const first = h.days[0].key.split('-');
    const lead = (new Date(Number(first[0]), Number(first[1]) - 1, Number(first[2])).getDay() + 6) % 7;
    const median = _median(h.days.filter(function (d) { return d.count > 0; }).map(function (d) { return d.count; }));
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(App.DOM.h('div', { class: 'stats-cal-cell stats-cal-pad' }));
    h.days.forEach(function (d) {
        const label = App.I18N.t('statsDayTitle', '{date} · 카드·문제 {n} · 퀴즈 {r}판', { date: _dateText(d.key), n: d.count, r: d.runs });
        cells.push(App.DOM.h('div', {
            class: 'stats-cal-cell stats-lv' + _levelOf(d.count, median) + (d.key === today ? ' stats-cal-today' : ''),
            title: label, 'aria-label': label
        }, String(Number(d.key.slice(8)))));
    });
    const heads = App.I18N.t('statsWeekdays', '월,화,수,목,금,토,일').split(',').map(function (w) {
        return App.DOM.h('div', { class: 'stats-cal-head' }, w);
    });
    App.DOM.setChildren(box, [nums, App.DOM.h('div', { class: 'stats-cal' }, heads, cells),
        App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsHabitNote', ''))]);
}

// ── 진도·예보 탭 ───────────────────────────────────────────
function _segBar(parts) {
    return App.DOM.h('div', { class: 'stats-prog-bar' }, parts.map(function (p) {
        return App.DOM.h('div', { class: 'stats-prog-seg ' + p.cls, style: 'width:' + p.pct + '%' });
    }));
}

function _renderProgressBlock(vocab) {
    const total = vocab.length;
    const srsOn = !!App.State.getSrsEnabled();
    const count = function (fn) { return vocab.filter(fn).length; };
    const quizzed = count(function (v) { return (v.quizCount || 0) > 0; });
    const mem = count(function (v) { return !!v.m; });
    const safe = srsOn ? count(function (v) { return !!v.isSafe; }) : 0;
    const wrong = count(function (v) { return (v.w || 0) > 0; });
    const pct = function (n) { return total ? Math.min(100, n / total * 100) : 0; };
    const lines = [App.I18N.t('statsProgTotal', '전체 {n}', { n: total }), App.I18N.t('statsProgQuizzed', '퀴즈 푼 단어 {n}', { n: quizzed }),
        App.I18N.t('statsProgMem', '외웠음 {n}', { n: mem })];
    if (srsOn) lines.push(App.I18N.t('statsProgSafe', '안정권 {n}', { n: safe }));
    lines.push(App.I18N.t('statsProgWrong', '지금 오답 중 {n}', { n: wrong }));
    // 막대는 겹치는 집합(퀴즈 푼·외웠음·안정권)을 "가장 진한 쪽 우선"으로 겹치지 않게 쪼갠 근사다 — 정확한 교집합은 계산하지 않는다.
    const nodes = [App.DOM.h('div', { class: 'stats-sub-title' }, App.I18N.t('statsProgTitle', '지금 리스트 진도')),
        _segBar([{ cls: 'seg-safe', pct: pct(safe) }, { cls: 'seg-mem', pct: pct(Math.max(0, mem - safe)) },
            { cls: 'seg-quiz', pct: pct(Math.max(0, quizzed - Math.max(mem, safe))) }]),
        App.DOM.h('div', { class: 'stats-note' }, lines.join(' · '))];
    if (App.State.getSetting('splitRoundOn')) {
        const st = App.SplitRounds.getState(App.State.getCurrentFileName());
        const nums = App.SplitRounds.numsOf(vocab);
        if (nums.length && App.SplitRounds.isReverse()) {
            nodes.push(App.DOM.h('div', { class: 'stats-note' },
                App.I18N.t('statsProgRoundRev', '라운드 진행(거꾸로) {pos} → 처음 {end} · {laps}바퀴', { pos: st.rpos || nums[nums.length - 1], end: nums[0], laps: st.laps })));
        } else if (nums.length) {
            nodes.push(App.DOM.h('div', { class: 'stats-note' },
                App.I18N.t('statsProgRound', '라운드 진행 {pos} / 끝 {end} · {laps}바퀴', { pos: st.pos, end: nums[nums.length - 1], laps: st.laps })));
        }
    }
    return nodes;
}

function _renderForecastBlock() {
    const nodes = [App.DOM.h('div', { class: 'stats-sub-title' }, App.I18N.t('statsFcTitle', '복습 예보 (앞으로 14일)'))];
    if (!App.State.getSrsEnabled()) {
        nodes.push(App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsFcOff', 'SRS를 켜면 복습 예보가 나와요.')));
        return nodes;
    }
    const fc = App.SRS.getForecast(14);
    const max = Math.max(1, Math.max.apply(null, fc.byDay.map(function (d) { return d.review; })));
    const cols = fc.byDay.map(function (d, i) {
        const day = Number(d.key.slice(8));
        // 월이 바뀌는 칸만 월/일로 적어 숫자 14개가 한 줄에 들어가게 한다.
        const label = (i > 0 && day === 1) ? Number(d.key.slice(5, 7)) + '/1' : String(day);
        const lapsedPct = d.review ? d.lapsed / d.review * 100 : 0;
        const fill = lapsedPct
            ? ';background:linear-gradient(to top,var(--danger-color) ' + lapsedPct + '%,var(--accent-color) ' + lapsedPct + '%)'
            : '';
        return App.DOM.h('div', { class: 'stats-fc-col' + (i === 0 ? ' stats-fc-today' : '') },
            App.DOM.h('div', { class: 'stats-fc-num' }, String(d.review)),
            App.DOM.h('div', { class: 'stats-fc-barwrap' },
                App.DOM.h('div', { class: 'stats-fc-bar', style: 'height:' + (d.review / max * 100) + '%' + fill })),
            App.DOM.h('div', { class: 'stats-fc-day' }, label));
    });
    nodes.push(App.DOM.h('div', { class: 'stats-fc' }, cols));
    if (fc.overdue) nodes.push(App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsFcOverdue', '오늘 칸에는 밀린 {n}개가 들어 있어요.', { n: fc.overdue })));
    nodes.push(App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsFcNew', '새 단어 {f}개 남음 · 하루 {d}개씩', { f: fc.fresh, d: fc.newPerDay })));
    nodes.push(App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsFcNote', '')));
    return nodes;
}

function _renderForecastPage(box) {
    const vocab = App.State.getVocabulary() || [];
    if (!vocab.length) {
        App.DOM.setChildren(box, App.DOM.h('div', { class: 'stats-note' }, App.I18N.t('statsWeakNoList', '열려 있는 리스트가 없어요.')));
        return;
    }
    App.DOM.setChildren(box, _renderProgressBlock(vocab).concat(_renderForecastBlock()));
}

window.App.StatsPages = { register: register, show: show, refresh: refresh, current: current };

register({ id: 'summary', labelKey: 'statsTabSummary' });
register({ id: 'quiz', labelKey: 'statsTabQuiz', render: _renderQuizPage });
register({ id: 'weak', labelKey: 'statsTabWeak', render: _renderWeakPage });
register({ id: 'habit', labelKey: 'statsTabHabit', render: _renderHabitPage });
register({ id: 'forecast', labelKey: 'statsTabForecast', render: _renderForecastPage });

// 요약 카드의 퀴즈 정답률은 문제별 기록(최근 30일·모든 리스트·모든 판)이라 퀴즈 기록 탭과 숫자가 다를 수 있다 —
// 카드를 누르면 그 탭으로 데려가 차이를 직접 보게 한다.
(function () {
    const card = document.getElementById('statQuizCard');
    if (!card) return;
    card.addEventListener('click', function () { show('quiz'); });
    card.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show('quiz'); }
    });
})();
})();
