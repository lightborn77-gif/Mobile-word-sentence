/*
 * 역할 구분:
 * - 성격: PDF 텍스트 읽기 결과(pdf_text_reader.js) → 시나리오/대본(인물명 + 대사) 추출
 * - 주 책임: 표준 시나리오 서식(지문/대사/인물명/괄호지시문이 각각 다른 들여쓰기로
 *   고정된 서식 — Final Draft 등 대부분의 대본 도구가 이 관례를 따름)에서 들여쓰기
 *   위치를 문서별로 자동 탐지하고, 인물별 대사를 순서대로 뽑는다.
 * - DOM 직접 접근: 없음(순수 함수).
 * - 앱의 회화(A/B 2인) 모드는 인물이 정확히 2명일 때만 바로 얹을 수 있다 — 등장인물이
 *   여럿인 대본(영화 각본 등)은 js/pdf_import.js가 그중 2명을 사용자가 고르게 한다.
 *   (core/js/pdf_table_extract.js의 단어장 추출과는 완전히 다른 문서 구조라 별도 파일로 둔다.)
 */

(function (root) {
  'use strict';

  const MIN_LEVEL_COUNT = 10; // 이보다 적게 등장하는 들여쓰기는(표지 등 잡음) 레벨로 안 본다
  const LEVEL_TOL = 6;        // 같은 들여쓰기로 볼 x 오차 (pt)
  const ASSIGN_TOL = 10;      // 줄을 레벨에 배정할 때 허용 오차 (pt)
  const CUE_CAPS_MIN = 0.75;  // 이 비율 이상 대문자형이면 "인물명" 레벨로 본다
  const PAREN_MIN = 0.7;      // 이 비율 이상 괄호형이면 "괄호지시문" 레벨로 본다
  const MIN_TURNS = 5;        // 대사 턴이 이보다 적으면 대본으로 안 본다

  // 인물명 줄 모양: 대문자/숫자/아포스트로피/마침표/하이픈/앰퍼샌드/공백 + 끝에 "(CONT'D)" 같은
  // 괄호 하나(선택). 소문자가 섞이면 인물명이 아니다(지문 문장과 구분하는 핵심 조건).
  const CUE_SHAPE = /^[A-Z0-9][A-Z0-9'’.\-&\s]*(\([^)]*\))?$/;
  const PAREN_SHAPE = /^\([^)]*\)$/;

  function isCueShape(t) { return t.length > 0 && t.length <= 45 && CUE_SHAPE.test(t); }
  function isParenShape(t) { return PAREN_SHAPE.test(t); }

  function clusterX(xs) {
    xs = xs.slice().sort((a, b) => a - b);
    const out = [];
    let i = 0;
    while (i < xs.length) {
      let j = i;
      while (j + 1 < xs.length && xs[j + 1] - xs[i] <= LEVEL_TOL) j++;
      let sum = 0; for (let k = i; k <= j; k++) sum += xs[k];
      out.push({ x: sum / (j - i + 1), count: j - i + 1 });
      i = j + 1;
    }
    return out;
  }

  function allLines(pages) {
    const lines = [];
    for (const p of pages) for (const l of p.lines) lines.push({ page: p.num, text: l.cells.map(c => c.text).join(' ').trim(), x: l.cells[0].x });
    return lines.filter(l => l.text);
  }

  // 문서의 들여쓰기 위치를 찾아 action/dialogue/paren/cue 역할을 맡긴다. 실패하면 null.
  function detectLevels(pages) {
    const lines = allLines(pages);
    if (lines.length < MIN_TURNS * 3) return null;

    const clusters = clusterX(lines.map(l => l.x)).filter(c => c.count >= MIN_LEVEL_COUNT);
    if (clusters.length < 3) return null;
    clusters.sort((a, b) => a.x - b.x);

    const stat = clusters.map(c => ({ x: c.x, count: 0, caps: 0, paren: 0 }));
    for (const l of lines) {
      let best = -1, bd = Infinity;
      stat.forEach((s, i) => { const d = Math.abs(l.x - s.x); if (d < bd) { bd = d; best = i; } });
      if (best < 0 || bd > ASSIGN_TOL) continue;
      stat[best].count++;
      if (isCueShape(l.text)) stat[best].caps++;
      if (isParenShape(l.text)) stat[best].paren++;
    }

    // 지문(action) = 가장 왼쪽(들여쓰기가 가장 얕은) 레벨 — 시나리오 서식의 보편적 관례.
    const action = stat[0];
    const rest = stat.slice(1);

    // 인물명(cue) = 나머지 중 대문자형 비율이 가장 높은 레벨(그 비율이 기준 이상일 때만).
    let cue = null;
    for (const s of rest) if (s.count > 0 && s.caps / s.count >= CUE_CAPS_MIN && (!cue || s.caps / s.count > cue.caps / cue.count)) cue = s;
    if (!cue) return null;

    // 괄호지시문(paren) = cue를 뺀 나머지 중 괄호형 비율이 기준 이상인 레벨(있을 때만, 여럿이면 가장 오른쪽).
    let paren = null;
    for (const s of rest) if (s !== cue && s.count > 0 && s.paren / s.count >= PAREN_MIN) paren = s;

    // 대사(dialogue) = 남은 레벨 중 줄 수가 가장 많은 것.
    let dialogue = null;
    for (const s of rest) if (s !== cue && s !== paren && (!dialogue || s.count > dialogue.count)) dialogue = s;
    if (!dialogue || dialogue.count < MIN_LEVEL_COUNT) return null;

    return { action: action.x, dialogue: dialogue.x, paren: paren ? paren.x : null, cue: cue.x };
  }

  function classify(x, levels) {
    const cands = [['action', levels.action], ['dialogue', levels.dialogue], ['cue', levels.cue]];
    if (levels.paren !== null) cands.push(['paren', levels.paren]);
    let best = null, bd = Infinity;
    for (const [name, lx] of cands) { const d = Math.abs(x - lx); if (d < bd) { bd = d; best = name; } }
    return bd <= ASSIGN_TOL ? best : 'other';
  }

  // 인물명 줄의 "(CONT'D)"/"(O.S.)" 같은 꼬리 괄호를 떼어 본명만 남긴다.
  function cleanSpeaker(t) {
    return t.replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim();
  }

  // pages(App.PDF.TextReader.readDocument 결과) → { isScript, turns:[{speaker,text}], speakers:[{name,count}] }
  // levels가 주어지면 다시 탐지하지 않고 그대로 쓴다(쪽 범위를 바꿔가며 미리보기를 다시 만들 때
  // 앞서 문서 전체로 잡은 들여쓰기를 유지하기 위함 — 좁은 범위만 보면 통계가 흔들릴 수 있다).
  function extract(pages, levels) {
    levels = levels || detectLevels(pages);
    if (!levels) return { isScript: false, turns: [], speakers: [], levels: null };

    const turns = [];
    let cur = null;
    const flush = () => {
      if (cur && cur.text) turns.push(cur);
      cur = null;
    };
    for (const p of pages) {
      for (const l of p.lines) {
        const text = l.cells.map(c => c.text).join(' ').trim();
        if (!text) continue;
        const role = classify(l.cells[0].x, levels);
        if (role === 'cue') {
          flush();
          cur = { speaker: cleanSpeaker(text), text: '' };
        } else if (role === 'dialogue' && cur) {
          cur.text = cur.text ? cur.text + ' ' + text : text;
        } else if (role === 'action') {
          flush();
        }
        // 'paren'과 'other'는 무시(턴을 끊지도, 대사에 넣지도 않는다).
      }
    }
    flush();

    const counts = {};
    for (const t of turns) counts[t.speaker] = (counts[t.speaker] || 0) + 1;
    const speakers = Object.keys(counts)
      .map(name => ({ name, count: counts[name] }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    return { isScript: turns.length >= MIN_TURNS, turns, speakers, levels };
  }

  // 인물 전체 대사를 "인물명: 대사" 줄로. 저장/미리보기용 — 앱에 바로 실리는 형식은 아니다.
  function toScriptTxt(turns) {
    return turns.map(t => t.speaker + ': ' + t.text).join('\n');
  }

  // 두 인물만 골라 그 둘 사이 대사만, 등장 순서대로 남긴다(그 사이 다른 인물의 대사는 버려진다 —
  // 앱의 회화 모드가 2인 A/B 구조라 여러 인물이 있는 대본은 이렇게 2명으로 좁혀야 얹을 수 있다).
  function pickTwoRoles(turns, speakerA, speakerB) {
    return turns
      .filter(t => t.speaker === speakerA || t.speaker === speakerB)
      .map(t => ({ role: t.speaker === speakerA ? 'A' : 'B', text: t.text }));
  }

  // 앱의 회화 파일 형식("A: …" / "B: …" 줄, core/js/data_parser_common.js의 parseDialog()가 읽는 모양)으로.
  function toDialogTxt(rows) {
    return rows.map(r => r.role + ': ' + r.text).join('\n');
  }

  // 인물이 몇 명이든 아무도 빼지 않고 전부 회화로 불러올 수 있게, 턴마다 A/B를 그냥 번갈아
  // 붙인다 — 앱의 회화 파서(Parser.parseDialog)는 "A:"/"B:" 줄이 번갈아 있기만 하면 실제로
  // 누가 A인지는 안 따지므로, 실제 인물과 A/B가 고정으로 안 묶여도 구조상 문제없이 돌아간다.
  // 다만 그러면 "누가 한 말인지"가 사라지므로, 대사 앞에 [인물명]을 남겨 잃지 않게 한다.
  function toAllDialogTxt(turns) {
    return turns.map((t, i) => (i % 2 === 0 ? 'A' : 'B') + ': [' + t.speaker + '] ' + t.text).join('\n');
  }

  root.App = root.App || {};
  root.App.PDF = root.App.PDF || {};
  root.App.PDF.ScriptExtract = {
    detectLevels, extract, toScriptTxt, pickTwoRoles, toDialogTxt, toAllDialogTxt
  };

})(typeof window !== 'undefined' ? window : globalThis);
