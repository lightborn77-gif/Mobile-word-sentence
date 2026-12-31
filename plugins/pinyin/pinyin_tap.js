/* pinyin_tap.js — 중국어 단어 탭(사전 말풍선)용 단어 나누기.
 * 병음 띄어쓰기(wordCut)로 끊은 뒤, 병음은 띄우지만 사전에서는 한 단어인 말(打电话·什么时候)을 pinyin_tapwords_zh.js로 다시 붙인다.
 * 읽기·병음 표시에는 관여하지 않는다. 이 파일이나 목록이 없으면 본체가 브라우저의 단어 분할을 쓴다. */
(function () {
  'use strict';
  const App = window.App = window.App || {};
  const P = App.Pinyin = App.Pinyin || {};
  const MAX = 7;
  // 两 / 个 / 人의 个人은 "개인"이 아니다
  const COUNT_RE = /[一二两兩三四五六七八九十百千万萬亿億几幾多少这這那哪每半数數\d０-９]$/;
  let _words = null;
  let _t2s = null;

  function _load() {
    if (_words) return true;
    if (typeof P.wordCut !== 'function' || !P.dataZh || !P.wordsZh || !P.tapWordsZh) return false;
    _t2s = new Map();
    const a = Array.from(P.dataZh.t2s);
    for (let i = 0; i < a.length; i += 2) _t2s.set(a[i], a[i + 1]);
    _words = new Set(P.tapWordsZh.split('|'));
    return true;
  }

  // 맞닿은 조각들을 이을 때 길이 제곱의 합이 가장 큰 쪽을 고른다 — 打 / 电话 / 号码는 打电话 / 号码가 아니라 打 / 电话号码.
  function _join(s, run) {
    const best = new Array(run.length + 1);
    best[run.length] = { v: 0 };
    for (let i = run.length - 1; i >= 0; i--) {
      for (let j = i; j < run.length; j++) {
        const len = run[j].end - run[i].start;
        if (j > i) {
          if (len > MAX) break;
          const w = Array.from(s.slice(run[i].start, run[j].end), (c) => _t2s.get(c) || c).join('');
          if (!_words.has(w) || (w === '个人' && COUNT_RE.test(s.slice(0, run[i].start)))) continue;
        }
        const v = len * len + best[j + 1].v;
        if (!best[i] || v > best[i].v) best[i] = { v, next: j + 1 };
      }
    }
    const out = [];
    for (let i = 0; i < run.length; i = best[i].next) out.push({ start: run[i].start, end: run[best[i].next - 1].end });
    return out;
  }

  // 한자 단어의 [{start, end}]. 목록이 없으면 null(본체가 자기 방식으로 나눈다). 영문·숫자는 담지 않는다.
  P.tapRanges = function (text) {
    if (!_load()) return null;
    const s = String(text || '');
    const out = [];
    let run = [];
    let pos = 0;
    P.wordCut(s).forEach((w) => {
      const start = s.indexOf(w, pos);
      if (start < 0) return;
      if (run.length && start !== pos) { out.push(..._join(s, run)); run = []; }
      pos = start + w.length;
      run.push({ start, end: pos });
    });
    return run.length ? out.concat(_join(s, run)) : out;
  };
})();
