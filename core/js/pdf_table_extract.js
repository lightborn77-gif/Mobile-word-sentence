/*
 * 역할 구분:
 * - 성격: PDF 텍스트 읽기 결과(pdf_text_reader.js) → 단어/뜻 항목 추출 + 앱 txt 형식 변환
 * - 주 책임: 칸(열) 위치 잡기, 열 역할 추정, 4가지 해석 방식(표 / 영어줄-한글줄 교대형 /
 *   한 줄형 / 원문만 — 원문만은 자동 추천 대상이 아니고 사용자가 직접 고른다), 방식 자동
 *   추천, txt("번호. 단어" / "번호. 뜻" / "번호. 파생어") 변환
 * - DOM 직접 접근: 없음(순수 함수). App.PDF.TextReader가 먼저 로드되어 있어야 한다.
 * - 뽑은 항목은 App.Data.loadVocabulary()(js/data_unified.js의 Loader)에 "txt와 같은 문자열"로 넘겨
 *   기존 경로를 그대로 탄다(검색/파생어/진행 기록 저장이 txt 로드와 동일하게 동작).
 */

(function (root) {
  'use strict';

  const R = () => root.App.PDF.TextReader;

  const HANGUL = /[가-힣]/;
  // SRC = "원문 글자": 영문 + 일본어(가나·한자) + 중국어(한자). 뜻(한글) 쪽과 구분하는 데 쓴다.
  // 일본어|한글, 중국어|한글 구조도 영어|한글과 같은 틀로 뽑기 위해 영문에 한정하지 않는다.
  const SRC = /[A-Za-z぀-ヿ㐀-䶿一-鿿ｦ-ﾟ]/;
  const CJK = /[぀-ヿ㐀-䶿一-鿿ｦ-ﾟ]/;
  // 일본어/중국어 원문 줄 앞의 "☆키워드 ○ " 장식 — 일본어 문법 총정리류 PDF의 항목 머리.
  const CJK_ENTRY_HEAD = /^[☆★]\s*(?:\S+\s*[○◯]\s*)?/;
  const CIRCLED = '①-⑳'; // ① ~ ⑳

  const SLOT_TOL = 10;      // 칸 시작 x가 슬롯 x와 이 안이면 그 슬롯의 글자로 본다 (pt)
  const CLUSTER_GAP = 4;    // 이 안에서 이어진 x는 같은 슬롯으로 묶는다 (pt)

  // ── 줄 준비 ───────────────────────────────────────────────
  // pages(App.PDF.TextReader.readDocument 결과) → rows. 읽기 모드에 따라 순서/단(side)이 정해진다.
  function buildRows(pages, mode) {
    const rows = [];
    for (const p of pages) {
      for (const l of R().orderedLines(p, mode)) {
        rows.push({ page: p.num, side: l.side || '', fs: l.fs, cells: l.cells });
      }
    }
    return rows;
  }

  function rowText(row) {
    return row.cells.map(c => c.text).join(' ');
  }

  // ── 슬롯(열) 위치 ─────────────────────────────────────────
  // 단(side)마다 칸 시작 x를 모아 여러 줄에서 반복되는 위치만 열로 삼는다.
  // 반환: { '': [x…], L: [x…], R: [x…] } (오름차순)
  function detectSlots(rows) {
    const bySide = {};
    for (const r of rows) (bySide[r.side] = bySide[r.side] || []).push(r);
    const out = {};
    for (const side of Object.keys(bySide)) {
      const sideRows = bySide[side];
      const xs = [];
      for (const r of sideRows) for (const c of r.cells) xs.push(c.x);
      xs.sort((a, b) => a - b);
      const need = Math.max(3, Math.floor(sideRows.length * 0.12));
      const slots = [];
      let i = 0;
      while (i < xs.length) {
        let j = i;
        while (j + 1 < xs.length && xs[j + 1] - xs[j] <= CLUSTER_GAP) j++;
        if (j - i + 1 >= need) slots.push(xs[Math.floor((i + j) / 2)]);
        i = j + 1;
      }
      out[side] = slots;
    }
    return out;
  }

  // 각 줄의 칸을 슬롯에 배정 → row.cols[슬롯번호] = 글자(여러 칸이면 공백으로 이음).
  // 어느 슬롯과도 SLOT_TOL 넘게 떨어진 칸은 버린다(쪽 머리글, 장 제목 같은 잡음).
  function assignCols(rows, slotsBySide) {
    let maxSlots = 0;
    for (const s of Object.keys(slotsBySide)) maxSlots = Math.max(maxSlots, slotsBySide[s].length);
    for (const r of rows) {
      const slots = slotsBySide[r.side] || [];
      const cols = new Array(slots.length).fill('');
      for (const c of r.cells) {
        let best = -1, bd = SLOT_TOL + 1;
        slots.forEach((sx, i) => { const d = Math.abs(c.x - sx); if (d < bd) { bd = d; best = i; } });
        if (best >= 0 && bd <= SLOT_TOL) cols[best] = cols[best] ? cols[best] + ' ' + c.text : c.text;
      }
      r.cols = cols;
    }
    return maxSlots;
  }

// ── 열 역할 추정 ──────────────────────────────────────────
// roles[i]: 'num' | 'word' | 'syn' | 'meaning' | 'skip'  (i = 슬롯 번호, 단마다 같은 번호 = 같은 역할)
// 숫자만 → num / 한글 위주 → 첫째는 meaning, 나머지 skip / 영문 위주 → 가장 왼쪽 word, 나머지 syn.
// 표가 좌우로 반복되는 페이지(단어/유의어/뜻 × 2)는 열 문자 종류의 반복 주기를 찾아 한 블록의 역할을
// 그대로 반복한다(extractTable이 블록별로 읽는다).
  function guessRoles(rows, slotCount) {
    const stat = [];
    for (let i = 0; i < slotCount; i++) stat.push({ n: 0, han: 0, num: 0, hanChars: 0 });
    for (const r of rows) {
      r.cols.forEach((t, i) => {
        if (!t) return;
        const s = stat[i];
        s.n++;
        if (/^\d+[.)]?$/.test(t)) s.num++;
        else if (HANGUL.test(t)) { s.han++; s.hanChars += (t.match(/[가-힣]/g) || []).length; }
      });
    }
    // 한글이 셀당 평균 1.5글자 미만인 열("1강", "2강" 같은 강/과 표시)은 뜻이 아니라 표시(tag)로 본다.
    const types = stat.map(s => s.n === 0 ? 'empty'
      : s.num / s.n >= 0.5 ? 'num'   // 과반 — 머리말/안내문 줄이 섞여도 번호 열로 본다
      : s.han / s.n >= 0.5 ? (s.hanChars / s.han >= 1.5 ? 'han' : 'tag') : 'lat');

    let period = slotCount;
    for (let p = 2; p < slotCount; p++) {
      if (slotCount % p === 0 && types.every((t, i) => t === types[i % p])) { period = p; break; }
    }
    const base = [];
    let hasWord = false, hasMeaning = false;
    for (let i = 0; i < period; i++) {
      const t = types[i];
      if (t === 'empty' || t === 'tag') base.push('skip');
      else if (t === 'num') base.push('num');
      else if (t === 'han') { base.push(hasMeaning ? 'skip' : 'meaning'); hasMeaning = true; }
      else { base.push(hasWord ? 'syn' : 'word'); hasWord = true; }
    }
    const roles = [];
    for (let i = 0; i < slotCount; i++) roles.push(base[i % period]);
    return roles;
  }

  // roles가 앞 p개의 반복이면 그 p(=한 블록의 열 수), 아니면 roles.length
  function _blockSize(roles) {
    for (let p = 2; p < roles.length; p++) {
      if (roles.length % p === 0 && roles.every((r, i) => r === roles[i % p])) return p;
    }
    return roles.length;
  }

  // ── 공통 정리 ─────────────────────────────────────────────
  function cleanWord(w) {
    return w.replace(/\s*\*+\s*$/, '').replace(/\s+/g, ' ').trim();
  }
  // 단어 칸 앞에 붙은 번호("121 I paid for it.", "12. apple")를 분리한다. 번호 열이 따로 없는
  // 표에서 번호와 단어가 같은 칸으로 읽힌 경우다. 뒤에 글자가 이어질 때만 번호로 본다.
  function splitLeadingNum(w) {
    const m = w.match(/^(\d{1,5})[.)]?\s+(\S[\s\S]*)$/);
    return m ? { num: parseInt(m[1], 10), word: m[2] } : { num: null, word: w };
  }
  function joinText(a, b) {
    return a ? a + ' ' + b : b;
  }
  function cleanSyn(s) {
    return s.replace(/[\s,;/]+$/, '').replace(/\s+/g, ' ').trim();
  }

// ── 방식 1: 표 (칸 = 열) ──────────────────────────────────
// 단어 칸에 영문이 있는 줄 = 새 항목. 단어 칸이 빈 줄은 위 항목의 줄바꿈 이어짐으로 보고 뜻/유의어 칸
// 글자만 그 항목 뒤에 붙인다. 뜻(한글)이 없는 항목은 unmatched로 따로 모으고, 유의어도 뜻도 없는 것(제목, 머리글 등)만 버린다.
// 표가 좌우로 반복되면(_blockSize) 페이지마다 블록 1을 다 읽은 뒤 블록 2를 읽는다.
//
// [넣지 말 것] "직전 항목이 단어·유의어·뜻 다 채워졌으면 그다음 빈칸 줄은 이어짐이 아니라 단어만 유실된
// 채로 시작하는 일이 많아 구조로는 구별이 안 되고, 구별하려면 의미 판단(AI 영역)이 필요하다.
// 한쪽을 고치면 더 흔한 다른 쪽이 깨지므로 daub 사례는 안 고친다.
//
// 관례처럼 조용히 버리지 않고 원문 그대로 반환한다. 유의어도 뜻도 없는 건(머리글 등 잡음) skipped로 버린다.
// daub/region처럼 항목 수 자체가 애매한 경우는 이미 다른 항목에 이어붙은 채 완성돼 여기 안 걸린다.
  function extractTable(rows, roles) {
    const size = _blockSize(roles);
    const blockRoles = roles.slice(0, size);
    const wi = blockRoles.indexOf('word'), si = blockRoles.indexOf('syn'),
      mi = blockRoles.indexOf('meaning'), ni = blockRoles.indexOf('num');
    const entries = [], unmatched = [];
    let skipped = 0, cur = null, curPage = null;
    const flush = () => {
      if (!cur) return;
      if (cur.meaning && HANGUL.test(cur.meaning)) {
        cur.syn = cleanSyn(cur.syn);
        entries.push(cur);
      } else if (cur.syn || cur.meaning) {
        unmatched.push({ word: cur.word, syn: cleanSyn(cur.syn), num: cur.num, page: curPage });
      } else {
        skipped++;
      }
      cur = null;
    };
    if (wi < 0 || mi < 0) return { entries, skipped, unmatched };

    const byPage = [];
    for (const r of rows) {
      const last = byPage[byPage.length - 1];
      if (last && last.page === r.page) last.rows.push(r);
      else byPage.push({ page: r.page, rows: [r] });
    }
    for (const pg of byPage) {
      for (let b = 0; b < roles.length / size; b++) {
        flush();
        for (const r of pg.rows) {
          const get = (i) => (i >= 0 && b * size + i < r.cols.length ? r.cols[b * size + i] : '');
          let w = get(wi);
          // PDF 안에서 드물게 한 줄이 "번호+단어"를 애초에 한 조각(item)으로 통째로 내보내면
          // (예: 나머지 999줄은 번호와 문장이 따로인데 이 줄만 "1000 I'll be right back."이
          // 하나로 되어 있는 경우), 단어 칸이 비고 번호 칸에 전부 몰린다 — 번호 칸에 라틴
          // 글자가 섞여 있으면 그걸 단어로 대신 쓴다.
          let numRaw = get(ni);
          if (!w && ni >= 0 && numRaw && SRC.test(numRaw) && !HANGUL.test(numRaw)) {
            w = numRaw; numRaw = '';
          }
          if (w && SRC.test(w) && !HANGUL.test(w)) {
            flush();
            const sp = splitLeadingNum(w);
            cur = {
              word: cleanWord(sp.word),
              syn: get(si),
              meaning: get(mi),
              num: /^\d+/.test(numRaw) ? parseInt(numRaw, 10) : sp.num
            };
            curPage = r.page;
          } else if (cur && !w) {
            const s = get(si), m = get(mi);
            if (s) cur.syn = joinText(cur.syn, s);
            if (m) cur.meaning = joinText(cur.meaning, m);
          }
        }
      }
    }
    flush();
    return { entries, skipped, unmatched };
  }

  // ── 방식 2: 영어 줄 다음 한글 줄 (사전형) ──────────────────
  // "constituent [발음]" 줄 다음에 "구성 요소" 줄이 오는 형식. 한글로 시작하지 않는 나머지 줄은
  // 무시하되, "= 유의어" 줄은 유의어로 받는다.
  const HEAD_BAD_START = new RegExp('^[\\[=({<\\u201C"\'\\u2192\\-\\d' + CIRCLED + ']');
  const MEANING_START = new RegExp('^(?:[' + CIRCLED + ']\\s*|\\(\\s*)?[\\uAC00-\\uD7A3~]');

  // 표제어로 볼 수 있는 모양: 영문자/공백/하이픈/아포스트로피/마침표/슬래시만 (뒤에 (adj.) 같은 품사
  // 표기와 [발음]은 허용). 괄호·등호·콜론이 섞인 어원 풀이 줄이 표제어로 오인되는 것을 막는다.
  const WORD_SHAPE = /^[A-Za-z][A-Za-z'’./ -]*(?:\s*\([a-z]{1,4}\.?\))?$/;

  function _headWord(line) {
    // 일본어/중국어 줄: 영문용 모양 검사(WORD_SHAPE)·단어 수 제한은 안 맞는다(띄어쓰기가 없고
    // 가나/한자/전각 기호가 섞임). 한글 없이 원문 글자만 있는 짧은 줄이면 표제어로 본다.
    if (CJK.test(line)) {
      const c = line.replace(CJK_ENTRY_HEAD, '').replace(/\s+/g, ' ').trim();
      if (!c || c.length > 80 || HANGUL.test(c) || /^[\d[=({<]/.test(c)) return null;
      return c;
    }
    const t = line.replace(/\s*\[[^\]]*\]\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 60 || HANGUL.test(t) || !SRC.test(t) || HEAD_BAD_START.test(t)) return null;
    if (t.split(' ').length > 5 || !WORD_SHAPE.test(cleanWord(t))) return null;
    return cleanWord(t);
  }

  // 줄 맨 앞 "번호. "/"번호) " 뒤 나머지 글. 없으면 null.
  const LEADING_NUM = /^(\d{1,5})[.)]\s*(\S[\s\S]*)$/;

  // "A : ..."/"B : ..." 예문 줄 — 사전형 표제어 사이에 예문 대화가 끼워진 파일(예: english
  // expression dictionary.pdf)에서 실제로 나온다. 문장부호(콜론)가 있어 표제어 모양 검사
  // (WORD_SHAPE)를 못 넘기지만, 이 라벨은 오검출 위험이 낮은 뚜렷한 신호라 번호 붙은 문장과
  // 같은 방식으로 모양 검사 없이 새 항목을 시작한다.
  const DIALOGUE_LABEL = /^[AB]\s*:\s*(\S[\s\S]*)$/;

  function extractAlternating(rows) {
    const entries = [], unmatched = [];
    let cur = null, last = '', expectWord = false, curPage = null;
    // word/meaning 둘 다 있어야 온전한 항목. word는 찾았는데 meaning(뜻)을 못 찾은 건
    // extractTable과 같은 이유로 조용히 버리지 않고 unmatched로 살린다("해석이 없습니다"
    // 표시로 js/pdf_import.js가 불러온다) — meaning만 있고 word가 끝내 안 온 경우(드묾)는
    // 대응할 원문 자체가 없어 버린다.
    const flush = () => {
      if (!cur) { return; }
      if (cur.word && cur.meaning) entries.push(cur);
      else if (cur.word) unmatched.push({ word: cur.word, syn: cleanSyn(cur.syn), num: cur.num, page: curPage });
      cur = null; expectWord = false;
    };
    for (const r of rows) {
      const line = rowText(r).trim();
      if (!line) continue;

      // "번호. 문장" 줄 — 사전형(표제어 먼저)과 반대로 뜻(한글 문장)이 번호와 함께 먼저 나오고
      // 다음 줄에 번호 없는 단어(영어 문장)가 오는 파일(예: "1. 여기가 어디입니까?" 다음 줄
      // "Where am I?")도 있다. 번호 뒤가 한글이면 그 경우로 보고 다음 줄을 기다린다.
      // 문장이라 표제어 모양 검사(WORD_SHAPE)를 안 거친다 — 문장부호가 있으면 어차피 다 걸린다.
      const numMatch = line.match(LEADING_NUM);
      if (numMatch) {
        const rest = numMatch[2];
        if (HANGUL.test(rest)) {
          flush();
          cur = { word: '', syn: '', meaning: rest, num: parseInt(numMatch[1], 10) };
          curPage = r.page;
          expectWord = true;
          continue;
        }
        const head = _headWord(rest);
        if (head) { flush(); cur = { word: head, syn: '', meaning: '', num: parseInt(numMatch[1], 10) }; curPage = r.page; last = 'head'; continue; }
      }
      // 번호+한글 뒤 표제어(영작연습_1000문장.pdf 패턴)로 받되, "A :"/"B :" 예문 줄은 제외한다
      // — 어떤 항목은 표제어 문장 없이 곧장 예문으로 들어가는 파일도 있어서(english expression
      // dictionary.pdf), 그런 예문을 표제어로 잘못 삼키면 관계없는 항목의 뜻이 엉뚱한 예문에
      // 붙는다. 이 경우 번호+한글 쪽은 단어를 못 찾은 채로 조용히 버려진다(추측해서 잘못
      // 붙이는 것보다 안전).
      if (expectWord && cur && !cur.word) {
        if (SRC.test(line) && !HANGUL.test(line) && !DIALOGUE_LABEL.test(line)) {
          cur.word = cleanWord(line); expectWord = false; continue;
        }
      }

      const dlg = line.match(DIALOGUE_LABEL);
      if (dlg && SRC.test(dlg[1]) && !HANGUL.test(dlg[1])) {
        flush();
        cur = { word: cleanWord(dlg[1]), syn: '', meaning: '', num: null };
        curPage = r.page;
        last = 'head';
        continue;
      }

      const head = _headWord(line);
      if (head) { flush(); cur = { word: head, syn: '', meaning: '', num: null }; curPage = r.page; last = 'head'; continue; }
      if (!cur) continue;
      if (MEANING_START.test(line)) {
        if (!cur.meaning) { cur.meaning = line; last = 'meaning'; }
        else if (last === 'meaning') cur.meaning = joinText(cur.meaning, line);
        continue;
      }
      if (line[0] === '=' && cur.meaning && !cur.syn) {
        cur.syn = cleanSyn(line.replace(/^=\s*/, '').replace(new RegExp('[' + CIRCLED + ']\\s*', 'g'), ''));
      }
      last = 'other';
    }
    flush();
    return { entries, skipped: 0, unmatched };
  }

// ── 방식: 원문만(번역 무시, 해석 없음으로 통일) ──────────────
// 사전 표제어와 예문이 뒤섞이고 번역이 일부만 있는 파일(예: english expression dictionary.pdf)에서
// 어느 줄이 진짜 번역인지 구조로 못 가릴 때 쓴다. 있던 번역도 버리고 영어 원문만 뽑아 "해석이 없습니다"로
// 통일한다. suggestMethod 대상이 아니라 사용자가 직접 고른다.
//
// 줄 처리 규칙(english expression dictionary.pdf 133쪽으로 검증):
//  - 콜론(:)이 있으면 "단어/숙어 : 뜻[, 단어2 : 뜻2]" 목록 줄 — 쉼표로 쪼개 각 조각의 콜론 앞(영어일 때만)을
//    살린다("ponytail : 말총머리, bob : 단발머리" → "ponytail", "bob").
//  - 콜론이 없으면 문장 한 줄 — 한글만 든 괄호("(초면인 것 같은데요.)")만 떼고 영어는 그대로 둔다(콤마가
//    있어도 안 쪼갬).
//  - 괄호가 줄 안에서 안 닫히고 끝까지 한글이면(PDF 줄바꿈이 한글 설명 괄호 중간에서 난 경우, 같은 파일
//    21쪽) 열린 괄호부터 줄 끝까지 같이 뗀다. 안 그러면 멀쩡한 영어 문장이 한글이 남았다고 통째로 버려진다.
//  - 그러고도 한글이 남으면(반복 꼬리말, 중첩 괄호 등) 그 줄/조각을 버린다 — 애매하면 억지로 살리지 않는다.
  const HANGUL_ONLY_PAREN = /\(([^()]*)\)/g;
  const TRAILING_UNCLOSED_PAREN = /\([^()]*$/;
  // "A :"/"B :" 앞머리만 뗀다 — extractAlternating의 DIALOGUE_LABEL은 "줄 전체가 라벨+문장
  // 모양인지" 검사용이라 끝($)까지 통째로 매칭돼서, 그걸로 replace(...,'')하면 줄 전체가
  // 지워진다(라벨 뒤 문장까지 캡처된 부분도 "매치"에 포함되므로). 앞머리 제거 전용으로 따로 둔다.
  const DIALOGUE_LABEL_PREFIX = /^[AB]\s*:\s*/;

  function _stripHangulOnlyParens(line) {
    line = line.replace(HANGUL_ONLY_PAREN, (m, inner) => (HANGUL.test(inner) && !SRC.test(inner)) ? '' : m);
    return line.replace(TRAILING_UNCLOSED_PAREN, (m) => {
      const inner = m.slice(1);
      return (HANGUL.test(inner) && !SRC.test(inner)) ? '' : m;
    });
  }

  function extractPlainEnglish(rows, opts) {
    const placeholder = (opts && opts.placeholderText) || '해석이 없습니다';
    const entries = [];
    let n = 0;
    for (const r of rows) {
      let line = rowText(r).trim();
      if (!line) continue;
      line = line.replace(LEADING_NUM, '').replace(DIALOGUE_LABEL_PREFIX, '').replace(/^\*\s*/, '').trim();
      if (!line) continue;

      if (line.includes(':')) {
        for (let piece of line.split(',')) {
          piece = piece.trim();
          const idx = piece.indexOf(':');
          if (idx === -1) continue; // 콜론 없는 조각은 정보가 반쪽이라 버린다
          const before = cleanWord(piece.slice(0, idx));
          if (before && SRC.test(before) && !HANGUL.test(before)) {
            n++;
            entries.push({ word: before, syn: '', meaning: placeholder, num: n });
          }
        }
        continue;
      }

      const cleaned = _stripHangulOnlyParens(line).replace(/\s+/g, ' ').trim();
      if (!cleaned || HANGUL.test(cleaned)) continue;
      n++;
      entries.push({ word: cleaned, syn: '', meaning: placeholder, num: n });
    }
    return { entries, skipped: 0, unmatched: [] };
  }

  // ── 방식 3: 한 줄 ("word 뜻") ─────────────────────────────
  // 줄 안에서 처음 나오는 한글부터가 뜻, 그 앞이 단어.
  //
  // 일본어/중국어 원문 줄은 별도 경로(_extractCjkLines)를 탄다 — 아래 영문 규칙(모양 검사·단어 수
  // 제한)이 안 맞고, 한 줄에 "원문 뜻 원문 뜻"이 늘어서 있어 쪼개야 하기 때문이다.
  function extractSingleLine(rows, opts) {
    const texts = rows.map(r => rowText(r).trim()).filter(Boolean);
    const cjkRows = texts.filter(t => CJK.test(t)).length;
    if (texts.length && cjkRows * 2 >= texts.length) return { entries: _extractCjkLines(texts, opts), skipped: 0, cjk: true };
    const entries = [];
    for (const line of texts) {
      const m = line.match(HANGUL);
      if (!m || m.index === 0) continue;
      const word = line.slice(0, m.index).replace(/[\s:=\-–—*]+$/, '').replace(/\s*\[[^\]]*\]\s*/g, ' ').trim();
      if (!word || !WORD_SHAPE.test(cleanWord(word)) || word.length > 50 || word.split(' ').length > 5) continue;
      entries.push({ word: cleanWord(word), syn: '', meaning: line.slice(m.index).trim(), num: null });
    }
    return { entries, skipped: 0 };
  }

  // ── 일본어/중국어 한 줄형 ───────────────────────────────────
  // 1) 물리 줄 → 논리 줄: 파일에 ☆/★ 머리 표시가 있으면 그 표시로만 새 항목을 시작하고, 없으면
  //    한글(또는 ＊)로 시작하는 줄을 앞 줄의 이어짐으로 본다(PDF 줄바꿈으로 항목이 꺾인 경우).
  // 2) 논리 줄 하나 안에 "원문 뜻 원문 뜻"이 늘어서 있으면 쌍마다 항목 하나로 쪼갠다.
  //    번호·기호(☆ ○ 1. 불릿 등)는 버린다. 결과는 원문/뜻(/예문·참고 = syn) 구조만 남는다.
  const SRC_START = /[A-Za-z\uFF21-\uFF3A\uFF41-\uFF5A\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uFF66-\uFF9F～〜{｛「]/;
  const LEAD_JUNK = /^[\s\d\uFF10-\uFF19.)．、・•●◆■□▶▷◇→※]+/;
  const OPEN_P = '(（〔[「『{｛', CLOSE_P = ')）〕]」』}｝';

  function _cjkLogicalLines(texts) {
    const starred = texts.some(t => /^[☆★]/.test(t));
    const out = [];
    for (const t of texts) {
      if (/^\d{1,4}$/.test(t)) continue; // 쪽번호
      const cont = starred ? !/^[☆★]/.test(t) : (HANGUL.test(t) && /^[^\u3040-\u30FF\u3400-\u9FFFA-Za-z]*[가-힣]/.test(t) && !CJK.test(t.slice(0, t.search(HANGUL)))) || /^[＊*]/.test(t);
      if (cont && out.length) out[out.length - 1] = joinText(out[out.length - 1], t);
      else if (!cont || !out.length) out.push(t);
    }
    return out;
  }

  // 한글이 처음 나오는 자리에서 앞으로 "(" "-" 같은 뜻의 머리 기호만큼 물러난 위치
  function _meaningCut(text, from) {
    const m = text.slice(from).match(HANGUL);
    if (!m) return -1;
    let cut = from + m.index;
    while (cut > from && /[\s(（\-–—~]/.test(text[cut - 1])) cut--;
    return cut;
  }

  // opts.ignoreSymbols(기본 켬): 줄 앞의 번호·기호(☆ ○ 1. 불릿)를 버린다.
  // opts.splitPairs(기본 켬): 한 줄에 늘어선 "원문 뜻 원문 뜻"을 쌍마다 항목으로 쪼갠다.
  function _cjkSplitLine(text, opts) {
    const ignoreSymbols = !opts || opts.ignoreSymbols !== false;
    const splitPairs = !opts || opts.splitPairs !== false;
    if (ignoreSymbols) text = text.replace(CJK_ENTRY_HEAD, '').replace(LEAD_JUNK, '').trim();
    const pairs = [];
    let start = 0;
    while (start < text.length) {
      const cut = _meaningCut(text, start);
      if (cut < 0) break;
      const word = text.slice(start, cut).replace(/[\s:=\-–—*／/]+$/, '').trim();
      // 뜻의 끝 = 다음 "원문 뜻" 쌍이 시작되는 자리(괄호 밖, 앞이 한글/문장 끝, 뒤에 한글이 이어짐)
      let end = text.length, depth = 0;
      for (let k = cut; k < text.length; k++) {
        const ch = text[k];
        if (OPEN_P.includes(ch)) depth++;
        else if (CLOSE_P.includes(ch)) depth = Math.max(0, depth - 1);
        else if (splitPairs && depth === 0 && k > cut && SRC_START.test(ch) && /[\s／]/.test(text[k - 1])) {
          const before = text.slice(0, k).replace(/[\s／/]+$/, '');
          if (!/[가-힣)）.。…!?]$/.test(before)) continue;
          const rest = text.slice(k), h = rest.search(HANGUL);
          if (h > 0 && h <= 80 && CJK.test(rest.slice(0, h))) { end = k; break; }
        }
      }
      let meaning = text.slice(cut, end).replace(/[\s／/]+$/, '').trim();
      let syn = '';
      // "예;"/"＊" 참고 덩어리는 괄호 밖에서만 떼어 3번째 줄(syn)로 보낸다(괄호가 쪼개지지 않게).
      let note = -1, d2 = 0;
      for (let q = 0; q < meaning.length && note < 0; q++) {
        const c = meaning[q];
        if (OPEN_P.includes(c)) d2++;
        else if (CLOSE_P.includes(c)) d2 = Math.max(0, d2 - 1);
        else if (d2 === 0 && q > 0 && /\s/.test(meaning[q - 1]) && /^(?:예;|＊|\*)/.test(meaning.slice(q))) note = q - 1;
      }
      if (note > 0) { syn = meaning.slice(note).trim(); meaning = meaning.slice(0, note).trim(); }
      if (word && CJK.test(word) && word.length <= 80 && meaning) pairs.push({ word: cleanWord(word), syn, meaning, num: null });
      start = end;
    }
    return pairs;
  }

  function _extractCjkLines(texts, opts) {
    const out = [];
    for (const line of _cjkLogicalLines(texts)) for (const e of _cjkSplitLine(line, opts)) out.push(e);
    return out;
  }

  // ── 방식 추천 ─────────────────────────────────────────────
  // 여러 칸으로 나뉜 줄이 40% 이상이고 단어/뜻 열이 잡히면 표, 아니면 교대형과 한 줄형 중
  // 더 많이 뽑히는 쪽. 아무것도 안 뽑히면 표.
  function suggestMethod(rows, roles) {
    const multi = rows.filter(r => r.cells.length >= 2).length;
    const tableOk = roles.includes('word') && roles.includes('meaning');
    if (rows.length && multi / rows.length >= 0.4 && tableOk) return 'table';
    const alt = extractAlternating(rows).entries.length;
    const single = extractSingleLine(rows).entries.length;
    if (!alt && !single) return 'table';
    // 교대형(영어 줄 → 한글 줄)은 구조 조건이 더 까다로워서 절반 이상만 잡혀도 그쪽이 더 믿을 만하다.
    // 한 줄형은 "영문 앞 + 한글 뒤"인 줄이면 뭐든 잡혀서 산문 설명 줄까지 섞이기 쉽다.
    return alt >= single * 0.5 ? 'alternate' : 'single';
  }

  // ── 전체 분석 ─────────────────────────────────────────────
  // overrides: { mode, method, roles }로 자동 판단을 덮어쓴다(미리보기 팝업에서 사용자가 바꿈).
  // overrides.splitPairs / overrides.ignoreSymbols: 일본어·중국어 한 줄형 옵션(기본 둘 다 켬).
  // 반환: { mode, modeReason, method, slotCount, roles, entries, skipped, unmatched, rows, cjkSingle, isSentence }
  function analyze(pages, overrides) {
    overrides = overrides || {};
    const detected = R().detectMode(pages);
    const mode = overrides.mode || detected.mode;
    const rows = buildRows(pages, mode);
    const slots = detectSlots(rows);
    const slotCount = assignCols(rows, slots);
    const roles = overrides.roles || guessRoles(rows, slotCount);
    const method = overrides.method || suggestMethod(rows, roles);
    const ex = method === 'table' ? extractTable(rows, roles)
      : method === 'alternate' ? extractAlternating(rows)
      : method === 'plain' ? extractPlainEnglish(rows, overrides)
      : extractSingleLine(rows, overrides);
    return {
      mode, modeReason: overrides.mode ? 'user' : detected.reason,
      method, slotCount, roles,
      entries: ex.entries, skipped: ex.skipped, unmatched: ex.unmatched || [], rows, cjkSingle: !!ex.cjk,
      isSentence: looksLikeSentences(ex.entries)
    };
  }

  // ── 단어 vs 문장 판단 ─────────────────────────────────────
  // word가 문장부호로 끝나거나 4단어 이상이면 문장으로 본다. 60% 이상이면 "문장 파일"(일부 문장이 섞인 단어장을 문장 파일로 오인하지 않게 높게 잡는다).
  // 독해/영작 모드(js/pdf_import.js가 App.Reading.setReadingMode로 적용)를 권할 근거로 쓴다.
  const SENTENCE_END = /[.!?。！？][)"'”’」』]*$/;
  function looksLikeSentences(entries) {
    if (!entries.length) return false;
    let hits = 0;
    for (const e of entries) {
      const w = (e.word || '').trim();
      if (SENTENCE_END.test(w) || w.split(/\s+/).length >= 4) hits++;
    }
    return hits / entries.length >= 0.6;
  }

// ── txt 변환 ──────────────────────────────────────────────
// opts.synTo: 'derivative'(③번째 줄, 기본) | 'word' | 'meaning' | 'drop'
// opts.keepNum: true면 PDF의 번호 열을 쓴다(겹치거나 비면 순번으로 대체).
// opts.unmatched/includeUnmatched/unmatchedText: 번역을 못 찾은 항목(analyze()의 unmatched)을 뒤에 이어붙인다
// ("해석이 없습니다" 관례). 번호는 entries의 마지막 번호 뒤로 이어서 매기고(원래 num은 번호 체계가 겹칠 수 있다) 뜻 자리에
// unmatchedText를 채워, AI가 그 표시만 보고 채울 수 있는 모양으로 만든다.
  function toTxt(entries, opts) {
    opts = opts || {};
    const synTo = opts.synTo || 'derivative';
    const useNum = opts.keepNum && entries.every(e => e.num) &&
      new Set(entries.map(e => e.num)).size === entries.length;
    const out = [];
    entries.forEach((e, i) => {
      const n = useNum ? e.num : i + 1;
      let word = e.word, meaning = e.meaning;
      if (e.syn && synTo === 'word') word += ' (' + e.syn + ')';
      if (e.syn && synTo === 'meaning') meaning += ' (' + e.syn + ')';
      out.push(n + '. ' + word, n + '. ' + meaning);
      if (e.syn && synTo === 'derivative') out.push(n + '. ' + e.syn);
    });
    if (opts.includeUnmatched && opts.unmatched && opts.unmatched.length) {
      const placeholder = opts.unmatchedText || '해석이 없습니다';
      // PDF 번호를 쓸 땐 개수가 아니라 가장 큰 번호 뒤로 — 안 그러면 중간 번호가 비었을 때 앞 항목과 번호가 겹쳐 합쳐진다
      const base = useNum ? Math.max(...entries.map(e => Number(e.num) || 0)) : entries.length;
      opts.unmatched.forEach((e, i) => {
        const n = base + i + 1;
        let word = e.word;
        if (e.syn && synTo === 'word') word += ' (' + e.syn + ')';
        out.push(n + '. ' + word, n + '. ' + placeholder);
        if (e.syn && synTo === 'derivative') out.push(n + '. ' + e.syn);
      });
    }
    return out.join('\n');
  }

// ── 문장 vs 회화(대화) 판단 ────────────────────────────────
// 일반 경로(표·교대형·한 줄·원문만)로 뽑은 PDF라도 줄들이 실제론 "A: …"/"B: …" 대화일 수 있다(대본 서식
// 감지기가 못 잡는 평범한 회화 지문 등). data_parser_common.js의 parseDialog()가 읽는 형식(대소문자 무관
// "A:"/"B:" 시작)을 rows에서 직접 찾는다. 대사 사이에 해석 줄이 섞여 전체의 절반에 못 미치므로
// looksLikeSentences(0.6)보다 낮은 기준(0.3)을 쓴다.
  const DIALOGUE_ROW = /^[AB]\s*:\s*\S/i;
  function looksLikeDialogue(rows) {
    if (!rows.length) return false;
    let hits = 0;
    for (const r of rows) { if (DIALOGUE_ROW.test(rowText(r).trim())) hits++; }
    return hits / rows.length >= 0.3;
  }

  // rows를 앱의 회화 파일 형식으로 그대로 이어 붙인다("A: …"/"B: …" 줄 + 그다음 해석
  // 줄). Parser.parseDialog()가 이 형식을 직접 읽으므로 따로 가공하지 않고 원문 그대로
  // 준다 — 라벨이 없는 줄(제목 등)은 parseDialog가 알아서 건너뛴다.
  function toDialogText(rows) {
    return rows.map(r => rowText(r).trim()).filter(Boolean).join('\n');
  }

  root.App = root.App || {};
  root.App.PDF = root.App.PDF || {};
  root.App.PDF.TableExtract = {
    buildRows, detectSlots, assignCols, guessRoles,
    extractTable, extractAlternating, extractSingleLine, extractPlainEnglish,
    blockSize: _blockSize,
    suggestMethod, looksLikeSentences, looksLikeDialogue, toDialogText, analyze, toTxt
  };

})(typeof window !== 'undefined' ? window : globalThis);
