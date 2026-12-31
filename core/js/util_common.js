/* =========================================================
 * Util Common
 * DOM에 의존하지 않는 작은 공용 함수 모음(날짜 키·날짜 키 계산, HTML 이스케이프).
 * index.html에서 이 파일을 쓰는 파일들보다 먼저 로드해야 한다.
 * ========================================================= */
(function () {
'use strict';

/* "오늘" 날짜 키를 로컬 타임존 기준(YYYY-MM-DD)으로 돌려준다.
 * new Date().toISOString().slice(0,10)은 UTC 기준이라 한국(UTC+9)에서는
 * 00:00~09:00 사이에 하루 전 날짜가 나온다 — SRS 간격, 학습
 * 통계, 오답 날짜 계산에 전부 영향을 주므로 이 헬퍼로 통일한다. */
function localDateKey(d = new Date()) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/* 날짜 키끼리의 계산. new Date("YYYY-MM-DD")는 UTC 자정이라 한국에서는 오전 9시로 읽힌다 —
 * 그걸 지금 시각과 비교하면 같은 날에도 오전 9시 전후로 결과가 갈린다(90일·7일 경계).
 * 그래서 양쪽을 다 Date.UTC 자정으로 만들어 날짜끼리만 뺀다. 키가 아니면 NaN/''. */
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86400000;
function keyToUtc(key) {
    const m = DATE_KEY_RE.exec(String(key));
    if (!m) return NaN;
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    // "2026-13-45"처럼 모양만 키인 값은 Date.UTC가 다음 해로 넘겨 버리므로, 되돌려 봐서 다르면 버린다.
    return new Date(t).toISOString().slice(0, 10) === m[0] ? t : NaN;
}
// keyB - keyA(날수). daysBetween(지난날, 오늘) = 지난 날수.
function daysBetween(keyA, keyB) {
    return Math.round((keyToUtc(keyB) - keyToUtc(keyA)) / DAY_MS);
}
function addDays(key, n) {
    const t = keyToUtc(key);
    if (isNaN(t)) return '';
    const d = new Date(t + Math.round(n) * DAY_MS);
    const p = v => String(v).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}
/* 저장된 날짜 값(날짜 키, ISO 시각, ms)을 로컬 날짜 키로 맞춘다 — 퀴즈 기록·savedAt은 ISO 시각이다.
 * 날짜 키는 다시 파싱하지 않는다(위의 UTC 자정 문제). 못 읽으면 ''. */
function toDateKey(value) {
    if (typeof value === 'string' && DATE_KEY_RE.test(value)) return value;
    if (value == null || value === '') return '';
    const d = new Date(value);
    return isNaN(d.getTime()) ? '' : localDateKey(d);
}

/* 사용자 데이터(단어/문장 등)를 innerHTML에 넣기 전 이스케이프하는 공용 함수.
 * 파일마다 비슷한 함수를 따로 만들지 말고 이것을 쓴다. */
function escapeHtml(text) {
    return String(text == null ? '' : text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/* 삼킨 예외 기록. try/catch로 일부러 넘긴 실패가 조용히 사라지지 않게 "어디서 몇 번 났는지"만 메모리에 남긴다.
 * 저장소(App.Storage, localStorage, IndexedDB)에는 쓰지 않는다 — 전체 백업이 저장소의 모든 키를 담아서
 * 진단용 기록이 백업에 섞이고 학습 데이터와 용량을 다투기 때문이다(앱을 닫으면 기록은 사라진다. 그래서 startedAt을 같이 준다).
 * console.warn/error는 쓰지 않는다 — 스모크 테스트가 warn을 실패로 센다. 스모크 수집용으로 debug 한 줄만 찍는다.
 * 사용자 데이터(단어, 문장)를 담지 않으려고 메시지는 오류 이름+메시지를 80자로 자른 것만 둔다.
 * 이 함수 자체는 절대 던지지 않는다(그래서 안에 try가 없다). */
const DIAG_MAX_TAGS = 50;
const diagStartedAt = new Date().toISOString();
const diagItems = new Map();
function diagSwallow(tag, err) {
    const key = String(tag);
    let item = diagItems.get(key);
    if (!item) {
        if (diagItems.size >= DIAG_MAX_TAGS) {
            item = diagItems.get('(overflow)');
            if (!item) { item = { tag: '(overflow)', count: 0, lastMessage: '', lastAt: '' }; diagItems.set('(overflow)', item); }
        } else {
            item = { tag: key, count: 0, lastMessage: '', lastAt: '' };
            diagItems.set(key, item);
        }
    }
    const name = (err && err.name) || (typeof err === 'string' ? 'Error' : 'unknown');
    const msg = (err && err.message) || (typeof err === 'string' ? err : '');
    item.count++;
    item.lastMessage = (name + ': ' + String(msg)).slice(0, 80);
    item.lastAt = new Date().toISOString();
    console.debug('[swallowed] ' + item.tag + ' ' + item.lastMessage);
}
function diagGetSwallowed() {
    return { since: diagStartedAt, items: Array.from(diagItems.values(), (it) => ({ tag: it.tag, count: it.count, lastMessage: it.lastMessage, lastAt: it.lastAt })) };
}

/* 설정·단어장 조회의 단일 입구. 앱에서는 App.State가 항상 답한다. window.settings / window.vocabulary는
 * 앱에 없는 이름으로, App.State 없이 도는 core 테스트가 값을 넣는 통로다 — 이 우회는 여기에만 둔다.
 * 설정은 어디에도 없으면 undefined(기본값은 호출한 쪽이 정한다). */
function envSetting(key) {
    const State = window.App && window.App.State;
    if (State && State.getSetting) {
        const v = State.getSetting(key);
        if (v !== undefined) return v;
    }
    if (window.settings && Object.prototype.hasOwnProperty.call(window.settings, key)) return window.settings[key];
    return undefined;
}
function envVocabulary() {
    const State = window.App && window.App.State;
    if (State && State.getVocabulary) return State.getVocabulary() || [];
    return window.vocabulary || [];
}

/* 로드된 항목 num의 최솟값~최댓값(범위 칸 기본값용). Math.min(...배열)은 인자 수 상한(크롬 약 13만, 사파리 약 6.5만)을
 * 넘으면 RangeError로 터지므로 반드시 루프로 구한다. num이 숫자가 아닌 항목(회화 sentence_ 해시)은 건너뛴다.
 * 쓸 num이 하나도 없으면 개수 기준으로 { min: 1, max: 개수(최소 1) }. */
function loadedNumRange(items) {
    const list = items || [];
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < list.length; i++) {
        const n = Number(list[i] && list[i].num);
        if (!Number.isFinite(n)) continue;
        if (n < min) min = n;
        if (n > max) max = n;
    }
    if (min === Infinity) return { min: 1, max: Math.max(1, list.length) };
    return { min, max };
}

window.App = window.App || {};
window.App.Env = { setting: envSetting, vocabulary: envVocabulary, loadedNumRange };
window.App.Time = window.App.Time || {};
window.App.Time.localDateKey = localDateKey;
window.App.Time.daysBetween = daysBetween;
window.App.Time.addDays = addDays;
window.App.Time.toDateKey = toDateKey;
window.App.Text = window.App.Text || {};
window.App.Text.escapeHtml = escapeHtml;
window.App.Diag = window.App.Diag || { startedAt: diagStartedAt, swallow: diagSwallow, getSwallowed: diagGetSwallowed };
})();
