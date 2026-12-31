/* =========================================================
 * quiz_distractors_common.js — 4지선다 오답(보기) 고르기
 * - core/js/quiz_engine_common.js의 _buildOptions()가 부르는 순수 계산이다(DOM·App.State를 모른다).
 *   후보 목록을 만드는 일(범위·정답과 같은 것 빼기)과 보기 섞기는 _buildOptions에 남고,
 *   여기는 "후보 중 무엇을 오답으로 쓸지"만 정한다.
 * - 밖으로는 App.QuizDistractors.*로만 노출한다:
 *     infoOf(item)          항목의 비교용 값(정규화한 단어/뜻, 글자 배열, 표식) — 캐시됨
 *     pickDistractors(...)  오답 count개 고르기(비슷한 것 우선, 없으면 무작위와 같음)
 *     editDistanceWithin / formDistance  테스트용
 * - 되돌리기(완전 무작위로): _buildOptions의 pickDistractors 호출 한 곳만 바꾸면 된다.
 * ========================================================= */

(function () {
  'use strict';

  window.App = window.App || {};

/*
   * _inferPos(meaning) — 뜻의 한국어 어미로 품사('verb' | 'adj' | 'adv' | 'noun')를 추정한다.
   * - 첫 번째 뜻만 본다: 뜻 줄 전체의 끝을 보면 "불안한, 열망하는"·"오염시키다, 더럽히다"가 명사가 된다
   * - 짧은 끝 글자는 명사와 겹쳐 길이로 거른다: "-운"은 불운, "-의"는 합의/회의, "-주의"는 민주주의, "-게"는 게(동물).
   *   "-로/-이"는 통로/달팽이와 겹쳐 어미로는 부사로 보지 않고, 자주 나오는 부사만 낱말 목록(ADV_WORDS)으로 잡는다.
   * - 어미 규칙에 걸리는 흔한 명사(바다·기한·무게…)는 NOUN_WORDS로 먼저 뺀다.
   * ⚠️ 한국어 어미 전용이다. 첫 뜻에 한글이 없으면(뜻이 영어/일본어인 언어쌍) 'noun'이라 같은 품사 우선이
   *   무작위와 같아진다 — 에러 없는 의도된 폴백이다. 그런 리스트는 품사 도장(_posOf)으로 품사를 준다.
   */
  const NOUN_WORDS = /^(바다|기한|원한|권한|제한|시한|무한|한|은|수은|무게|가게|지게|게)$/;
  const ADV_WORDS = /^(주로|서로|새로|홀로|따로|별로|날로|절로|뒤로|고의로|함부로|스스로|억지로|저절로|실제로|정말로|대체로|임의로)$/;
  const ADV_WORDS2 = /^(겨우|단지|즉|오직|거의|매우|아주|너무|항상|이미|아직|다시|자주|가끔|결코|특히|사실상|멍하니|대략)$/;
  const ADV_WORDS3 = /^(게다가|더욱이|또한|역시|아마|곧|이제|늘|함께|같이|모두|전혀|오히려|도리어)$|(므로|가지로|후에|따라|때문에)$/;
  function _inferPos(meaning) {
    const m = String(meaning || '').replace(/\([^)]*\)|\[[^\]]*\]/g, '')
      .split(/[,;/·]/).map(s => s.trim()).filter(Boolean)[0] || '';
    if (!/[가-힣]/.test(m)) return 'noun';
    if (NOUN_WORDS.test(m)) return 'noun';
    if (ADV_WORDS.test(m) || ADV_WORDS2.test(m) || ADV_WORDS3.test(m)) return 'adv';
    if (/다$/.test(m)) return 'verb';
    if (/(적인|스러운|로운|는|던|은|한)$/.test(m) || (/운$/.test(m) && m.length >= 3)
      || (/의$/.test(m) && m.length >= 3 && !/주의$/.test(m))) return 'adj';
    if (/(히|으로|없이)$/.test(m) || (/게$/.test(m) && m.length >= 2)) return 'adv';
    return 'noun';
  }

  // 같은 품사 오답의 최소 개수 — 같은 품사가 하나뿐이면 품사만 보고 둘 중 하나로 좁혀 찍을 수 있다.
  const MIN_SAME_POS = 2;

  // 퀴즈 풀을 품사로 거른 중이면(설정 posFilter) 보기도 전부 같은 품사로 맞춘다. 설정은 다른 core와 같은 Env 경로로 읽는다.
  function _posFilterValue() {
    const v = window.App.Env && window.App.Env.setting ? window.App.Env.setting('posFilter') : undefined;
    return (v && v !== 'all') ? v : '';
  }

  // 품사가 여럿인 도장(〔n·v〕)은 풀 필터와 같은 기준으로 하나라도 맞으면 그 품사로 본다. 도장이 없으면 대표 품사(_posOf).
  function _hasPos(info, pos) {
    const PS = window.App.PosStamp;
    const p = PS && PS.parse(info.srcM);
    return p ? p.pos.some(x => PS.CODES[x.code] === pos) : _posOf(info) === pos;
  }

  // 항목의 품사: 뜻 줄의 품사 도장(core/js/pos_stamp_common.js)이 있으면 도장, 없으면 뜻으로 추정.
  // 도장은 뜻이 한국어가 아닌 리스트에서도 통한다. 단어 고르기 보기(영어 단어)도 그 단어의 뜻으로 품사를 정한다.
  // info에 붙여 두는 건 후보마다 정규식을 매번 돌리지 않으려는 것 — 뜻이 바뀌면 info가 새로 만들어진다.
  function _posOf(info) {
    if (info.pos === undefined) {
      const PS = window.App.PosStamp;
      info.pos = (PS && PS.group(info.srcM)) || _inferPos(_stripStamp(info.srcM));
    }
    return info.pos;
  }

  // 도장은 데이터용 표시라 "같은 뜻"·같은 표식·품사 추정에서 떼고 본다(도장 없는 리스트와 판정이 같게).
  function _stripStamp(meaning) {
    const PS = window.App.PosStamp;
    return PS ? PS.strip(meaning) : meaning;
  }

/* ── 비슷한 오답 (형태 / 표식) ───────────────────────────────────────────
   * 오답은 "정답과 헷갈릴 만한" 것 우선: 같은 품사 최소 2개(MIN_SAME_POS)에 형태 유사 1개를 더한다(두 방향 모두 —
   * 뜻 고르기는 철자 비슷한 단어의 뜻을 보기로 낸다).
   * 후보가 없으면 그 자리는 무작위로 넘어가므로 최악에도 완전 무작위 보기와 같다 — 보기 개수는 항상
   * min(3, 후보 수)이고 이 로직이 후보를 늘리거나 줄이지 않는다(정답과 "같은 것"을 빼는 것만 예외).
   *  · 형태 유사: 철자/글자가 정답과 거의 같은 단어(affect↔effect, 같은 한자를 공유하는
   *    일본어·중국어 단어 등). 편집 거리라서 언어와 무관하고 외부 데이터가 필요 없다.
   *  · 같은 표식: 뜻 줄의 괄호 표식 "(N3)", "(동)"이 정답과 같은 항목. 데이터에 적힌 값이라 추측이 아니고,
   *    표식이 없는 목록에서는 저절로 건너뛴다.
   *  · 정답과 같다고 볼 항목은 오답에서 뺀다: 뜻이 같거나(표식/괄호를 뗀 뒤: "(N3) 사랑" = "(N2) 사랑")
   *    단어 본문이 같은(괄호 속 읽는 법을 뗀 뒤: "愛 (あい)" = "愛") 항목. 안 그러면 표기만 다른 같은 단어가
   *    가장 먼저 뽑혀 정답이 둘이 된다. 이 때문에 후보가 모자라면 보기가 4개 미만일 수 있는데, 애매한 보기를
   *    억지로 채우는 것보다 낫다. */
  function _norm(s) {
    const str = String(s == null ? '' : s);
    // 빠른 길: 영문/숫자/공백뿐이고 괄호가 없으면 정규화·괄호 제거가 필요 없다(대부분의 영어 단어).
    if (/^[\x20-\x27\x2a-\x5a\x5c\x5e-\x7e]*$/.test(str)) return str.replace(/\s+/g, ' ').trim().toLowerCase();
    return str.normalize('NFKC')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  // 항목마다 비교용 값(정규화한 단어/뜻, 글자 배열, 표식)을 한 번만 계산해 둔다. 문제마다 모든 후보를 다시
  // 정규화하면 7,500개 목록에서 문제당 200ms가 넘게 걸린다(폰에선 몇 배). 단어/뜻이 바뀌면 다시 계산한다.
  const _infoCache = new WeakMap();
  function _infoOf(v) {
    let info = _infoCache.get(v);
    if (!info || info.srcW !== v.word || info.srcM !== v.meaning) {
      const wordNorm = _norm(v.word);
      const wordChars = Array.from(wordNorm);
      let sig = 0;   // 어떤 글자들이 들어 있는지 32비트로 접어 둔 값(편집 거리 사전 검사용 — _formDistanceOf 참고)
      for (const ch of wordChars) sig |= 1 << (ch.codePointAt(0) % 31);
      info = {
        srcW: v.word, srcM: v.meaning,
        wordNorm, wordChars, sig,
        meaningNorm: _norm(_stripStamp(v.meaning)), tags: _tagsOf(_stripStamp(v.meaning))
      };
      _infoCache.set(v, info);
    }
    return info;
  }

  // 뜻 줄의 괄호 표식(짧은 것만 — "(예: …)" 같은 긴 설명은 표식이 아니다).
  function _tagsOf(meaning) {
    const tags = new Set();
    const s = String(meaning == null ? '' : meaning).normalize('NFKC');
    const re = /\(([^)]*)\)/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      const t = m[1].trim().toLowerCase();
      if (t && t.length <= 10) tags.add(t);
    }
    return tags;
  }

  function _sharesTag(a, b) {
    for (const t of a) if (b.has(t)) return true;
    return false;
  }

  // 편집 거리(글자 추가/삭제/바꿈 횟수)를 k까지만 구한다 — k를 넘으면 k+1. 대각선 띠(|i-j| ≤ k)의 칸만
  // 계산하고, 행 배열은 미리 할당해 재사용한다: 7,500개 후보를 문제마다 훑어도 배열을 수만 개 만들지 않는다
  // (후보/행마다 새 배열을 만들면 문제당 180ms가 걸린다). 글자 수는 호출부(_formDistance)가 27자 이하로 보장한다.
  const _rowA = new Int16Array(64);
  const _rowB = new Int16Array(64);
  function _editDistanceWithin(a, b, k) {
    const n = a.length, m = b.length, INF = k + 1;
    if (Math.abs(n - m) > k) return INF;
    let prev = _rowA, cur = _rowB;
    for (let j = 0; j <= m; j++) prev[j] = j <= k ? j : INF;
    for (let i = 1; i <= n; i++) {
      const lo = i - k > 1 ? i - k : 1;
      const hi = i + k < m ? i + k : m;
      cur[lo - 1] = (lo === 1 && i <= k) ? i : INF;
      let rowMin = cur[lo - 1];
      for (let j = lo; j <= hi; j++) {
        let v = prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
        const up = (j <= i - 1 + k) ? prev[j] + 1 : INF;
        const left = cur[j - 1] + 1;
        if (up < v) v = up;
        if (left < v) v = left;
        if (v > INF) v = INF;
        cur[j] = v;
        if (v < rowMin) rowMin = v;
      }
      if (hi < m) cur[hi + 1] = INF;
      if (rowMin >= INF) return INF;
      const t = prev; prev = cur; cur = t;
    }
    return prev[m] < INF ? prev[m] : INF;
  }

  // 32비트에서 켜진 비트 수.
  function _popcount(n) {
    n = n - ((n >> 1) & 0x55555555);
    n = (n & 0x33333333) + ((n >> 2) & 0x33333333);
    return ((n + (n >> 4) & 0xF0F0F0F) * 0x1010101) >> 24;
  }

  // 정답과 후보의 형태 거리(_infoOf 값 두 개). 비슷하지 않으면 Infinity.
  function _formDistanceOf(ia, ib) {
    const A = ia.wordChars;
    const maxDist = A.length <= 3 ? 1 : (A.length <= 6 ? 2 : 3);
    // 사전 검사: 정답에 있고 후보에 없는 "글자 종류" 수는 편집 횟수보다 클 수 없다(글자 종류 하나를 없애려면
    // 편집이 최소 한 번 필요). 접은 값(sig)은 서로 다른 글자가 같은 비트로 겹칠 수 있어 이 수를 줄이기만 하므로
    // 멀쩡한 후보를 잘못 탈락시키지 않는다. 대부분의 후보가 여기서 값싸게 걸러진다.
    const skipEditDistance = _popcount(ia.sig & ~ib.sig) > maxDist;
    return _formDistance(A, ib.wordChars, skipEditDistance);
  }

  // A, B는 코드포인트 단위 글자 배열(_infoOf가 미리 만들어 둔 것 — 한자/이모지 등 2칸 글자 대응).
  // 비슷하지 않으면 Infinity. 정답이 24자를 넘으면(문장) 비교하지 않는다.
  function _formDistance(A, B, skipEditDistance) {
    if (A.length === 0 || B.length === 0 || A.length > 24) return Infinity;
    const maxDist = A.length <= 3 ? 1 : (A.length <= 6 ? 2 : 3);
    // 길이가 크게 다르면 편집 거리를 계산할 필요 없이 (앞/뒤 일치 검사 대상도 아니므로) 바로 탈락.
    if (Math.abs(A.length - B.length) > maxDist) return Infinity;
    if (!skipEditDistance) {
      const d = _editDistanceWithin(A, B, maxDist);
      // 겹치는 글자가 하나도 없으면 비슷한 게 아니다 — 한 글자 단어(鍵↔額, 男↔年)는 늘 거리 1이라 아무 단어나 함정이 된다.
      if (d <= maxDist && d < Math.max(A.length, B.length)) return d;
    }
    // 앞이나 뒤 3글자 이상이 같고 길이 차이가 작으면 덜 비슷한 후보로 인정한다.
    if (A.length >= 4 && B.length >= 4 && Math.abs(A.length - B.length) <= 2) {
      let p = 0; while (p < A.length && p < B.length && A[p] === B[p]) p++;
      let s = 0; while (s < A.length && s < B.length && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
      if (p >= 3 || s >= 3) return maxDist + 1;
    }
    return Infinity;
  }

  // 뜻 조각(괄호·도장 뗀 뒤 , ; / · 로 나눔, 한글은 공백 무시). 조각 하나라도 정답과 같으면 보기에 정답이 둘이 된다 —
  // economic/economical처럼 철자 함정으로 뽑히는 파생어에서 특히 흔하다.
  function _piecesOf(info) {
    if (!info.pieces) {
      info.pieces = new Set(_norm(_stripStamp(info.srcM)).split(/[,;/·、，；]/)
        .map(p => (/[가-힣]/.test(p) ? p.replace(/\s+/g, '') : p.trim())).filter(Boolean));
    }
    return info.pieces;
  }
  function _sharesPiece(a, b) {
    const pb = _piecesOf(b);
    for (const p of _piecesOf(a)) if (pb.has(p)) return true;
    return false;
  }

  // 보이는 뜻의 글자 수(도장 뺌). 정답만 유독 길거나 짧으면 그것만 보고 찍을 수 있어 뜻 고르기 보기의 길이를 맞춘다.
  function _meaningLen(info) {
    if (info.mlen === undefined) info.mlen = Array.from(String(_stripStamp(info.srcM) || '').trim()).length;
    return info.mlen;
  }

  // 배열에서 서로 다른 k개를 무작위로 뽑는다(부분 Fisher-Yates — 전체를 정렬/섞지 않아 큰 목록에서도 싸다).
  function _sample(arr, k) {
    const a = arr.slice();
    const n = Math.min(k, a.length);
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(Math.random() * (a.length - i));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a.slice(0, n);
  }

  // 오답 후보(candidates: [{ text, info }] — 이미 정답과 같은 것은 뺀 상태)에서 count개를 고른다.
  //  · 단어 고르기(meaningToWord): 형태 유사 1 → 같은 품사 2 → 나머지 무작위
  //  · 뜻 고르기(wordToMeaning):   철자 함정 1 → 같은 표식 1 → 같은 품사가 모두 2개가 되게 → 나머지 무작위
  //  같은 품사를 채울 땐 같은 표식인 것을 먼저 쓴다. 뜻 고르기는 표식·품사·무작위 자리를 뜻 길이가 비슷한 것부터 채운다.
  //  후보가 모자라면 그 자리는 무작위로 넘어간다.
  function _pickDistractors(item, correctInfo, allCandidates, direction, count) {
    // 뜻 조각이 하나라도 정답과 같은 항목은 어느 자리에도 안 쓴다 — "경제의" 문제에 "경제의, 절약하는"이 나오면 정답이 둘이다.
    // 그래서 보기가 4개 미만이 될 수 있지만 애매한 보기를 채우는 것보다 낫다(위 "비슷한 오답" 설명과 같은 원칙).
    const candidates = allCandidates.filter(c => !_sharesPiece(correctInfo, c.info));
    const picked = [];
    const used = new Set();
    const take = (c) => { picked.push(c.text); used.add(c.text); };
    const rest = () => candidates.filter(c => !used.has(c.text));
    const correctTags = correctInfo.tags;
    const correctPos = _posOf(correctInfo);
    const filterPos = _posFilterValue();
    const posOnly = !!filterPos;
    const isSame = posOnly ? (info) => _hasPos(info, filterPos) : (info) => _posOf(info) === correctPos;
    const randomOf = (list) => list[Math.floor(Math.random() * list.length)];
    const hasTag = (c) => correctTags.size > 0 && _sharesTag(correctTags, c.info.tags);

    // 뜻 고르기: 길이가 비슷한(±40%, 최소 ±2자) 것부터 n개, 모자라면 나머지에서. 단어 고르기는 그냥 무작위.
    let sampleOf = _sample;
    if (direction !== 'meaningToWord') {
      const L = _meaningLen(correctInfo);
      const tol = Math.max(2, Math.round(L * 0.4));
      const near = (c) => Math.abs(_meaningLen(c.info) - L) <= tol;
      sampleOf = (list, n) => {
        const a = _sample(list.filter(near), n);
        return a.length >= n ? a : a.concat(_sample(list.filter(c => !near(c)), n - a.length));
      };
    }

    // 같은 품사가 need개가 되도록 채운다(sameSoFar = 이미 고른 것 중 같은 품사 수).
    const fillSamePos = (need, sameSoFar) => {
      const n = Math.min(need - sameSoFar, count - picked.length);
      if (n <= 0) return;
      const samePos = rest().filter(c => isSame(c.info));
      const tagged = sampleOf(samePos.filter(hasTag), n);
      tagged.forEach(take);
      sampleOf(samePos.filter(c => !used.has(c.text)), n - tagged.length).forEach(take);
    };

    // 품사별 퀴즈(posFilter 켬)는 보기를 전부 같은 품사로 맞춘다 — 일부가 다른 품사면 그것부터 소거돼 품사별로 푸는 뜻이 없다.
    // 같은 품사 후보가 모자라면 아래 무작위 단계가 나머지를 채운다.
    const pool = (posOnly && direction === 'meaningToWord') ? candidates.filter(c => isSame(c.info)) : candidates;

    if (direction === 'meaningToWord') {
      // 1) 형태 유사: 가장 가까운 단계(같은 거리 또는 한 단계 위)에서 무작위로 하나.
      const scored = [];
      (pool.length ? pool : candidates).forEach(c => {
        const d = _formDistanceOf(correctInfo, c.info);
        if (d !== Infinity) scored.push({ c, d });
      });
      let formSame = 0;
      if (scored.length > 0) {
        const minD = Math.min.apply(null, scored.map(x => x.d));
        const c = randomOf(scored.filter(x => x.d <= minD + 1)).c;
        take(c);
        if (posOnly && isSame(c.info)) formSame = 1;
      }
      // 2) 같은 품사 2개 — 형태 유사로 고른 것은 세지 않는다. 그걸 세면 남은 자리가 다른 품사로 채워질 수 있어
      //    "철자로도 품사로도 못 좁히는" 보기가 안 된다. (품사별 퀴즈는 전부 같은 품사가 목표라 센다.)
      fillSamePos(posOnly ? count : MIN_SAME_POS, formSame);
    } else {
      let sameSoFar = 0;
      // 1) 철자 함정: 철자가 정답 단어와 비슷한 단어의 뜻(internal 문제에 eternal의 "영원한"). 뜻이 겹치는 파생어는
      //    맨 위에서 이미 빠졌다. 가장 가까운 단계 안에서 같은 품사를 먼저 — 어미로 바로 지워지지 않게.
      const scored = [];
      (posOnly ? candidates.filter(c => isSame(c.info)) : candidates).forEach(c => {
        const d = _formDistanceOf(correctInfo, c.info);
        if (d !== Infinity) scored.push({ c, d });
      });
      if (scored.length > 0) {
        const minD = Math.min.apply(null, scored.map(x => x.d));
        const closest = scored.filter(x => x.d <= minD + 1);
        const samePosClosest = closest.filter(x => isSame(x.c.info));
        const c = randomOf(samePosClosest.length ? samePosClosest : closest).c;
        take(c);
        if (isSame(c.info)) sameSoFar = 1;
      }
      // 2) 같은 표식 — 고른 것이 같은 품사면 아래 2개에 센다.
      if (correctTags.size > 0 && picked.length < count) {
        const sameTag = sampleOf(rest().filter(hasTag), 1);
        if (sameTag.length > 0) {
          take(sameTag[0]);
          if (isSame(sameTag[0].info)) sameSoFar++;
        }
      }
      // 3) 같은 품사가 모두 2개가 되게
      fillSamePos(posOnly ? count : MIN_SAME_POS, sameSoFar);
    }
    // 4) 나머지는 무작위(뜻 고르기는 길이 비슷한 것부터)
    sampleOf(rest(), count - picked.length).forEach(take);
    return picked;
  }

  window.App.QuizDistractors = {
    infoOf: _infoOf,
    pickDistractors: _pickDistractors,
    editDistanceWithin: _editDistanceWithin,
    formDistance: (a, b) => _formDistanceOf(_infoOf({ word: a, meaning: '' }), _infoOf({ word: b, meaning: '' })),
  };
})();
