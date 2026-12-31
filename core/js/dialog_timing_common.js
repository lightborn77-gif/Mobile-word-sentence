/* =========================================================
 * dialog_timing_common.js — 회화 한 줄의 "보여주기/읽기/기다리기" 단계 계획 (App.DialogTiming)
 * - DOM/전역 상태에 의존하지 않는 순수 함수만 둔다(core 레이어 규칙). 실제 소리 재생·타이머·화면 갱신은
 *   js/dialog_flow.js가 이 계획을 받아 실행한다.
 *
 * 줄 하나를 "단계(step)"의 목록으로 나타낸다. 단계 = { show, speak, hold }
 *   show : 'full'(원문+해석) | 'trans'(해석만, 원문 가림) | 'hidden'(블라인드: 둘 다 가림, 소리만)
 *   speak: 이 단계가 시작될 때 영어 소리를 낼지
 *   hold : 이 단계에서 다음으로 넘어가는 조건
 *          {kind:'manual'}                       Enter(또는 원문 보기 버튼)를 누를 때까지
 *          {kind:'seconds', sec}                 단계 시작부터 sec초
 *          {kind:'afterSpeech', sec}             소리가 "끝난 뒤" sec초 (소리가 길어도 안 잘린다)
 *
 * 보기 방식(view): 'both'(원문+해석) | 'transOnly'(해석만) | 'blind'(블라인드)
 *   - both  : 한 단계. 컴퓨터 차례는 (자동발음이면) 읽어 주고, 내 차례는 소리 없이 기다린다.
 *   - 그 밖 : 두 단계. 1단계는 원문을 가린 채(컴퓨터 차례는 소리를 들려주고, 내 차례는 말하는 시간),
 *             2단계에서 원문+해석을 공개한다(내 차례는 이때 정답 소리가 난다).
 * 대기 0초 = 그 차례는 수동: 모든 단계가 manual이라 Enter로 한 단계씩 넘긴다.
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};

  const VIEWS = ['both', 'transOnly', 'blind'];
  const MAX_AUTO_SEC = 30;      // 길이 비례로 늘어나도 이 이상은 기다리지 않는다
  const SPEECH_FACTOR = 0.55;   // TTSCore.msPerChar는 watchdog용 넉넉한 값 — 실제 낭독 시간은 대략 그 절반 남짓
  const USER_SPEAK_MULT = 1.4;  // 학습자가 따라 말하는 데는 듣는 시간보다 더 걸린다
  const USER_SPEAK_PAD = 1;     // 시작·호흡 여유(초)

  function normalizeView(v) { return VIEWS.indexOf(v) >= 0 ? v : 'both'; }

  function _num(v, fallback) {
    const n = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  }

  // 문장을 소리 내어 읽는 데 걸릴 대략의 시간(초). rate는 TTS 속도(0.5~2), msPerChar는 글자당 ms 기준값.
  function estimateSpeechSec(text, rate, msPerChar) {
    const chars = String(text == null ? '' : text).trim().length;
    if (!chars) return 0;
    const r = Math.max(0.5, Math.min(2, _num(rate, 1)));
    const per = Math.max(20, _num(msPerChar, 120));
    return (chars * per * SPEECH_FACTOR) / r / 1000;
  }

  // 내 차례에 기다려 줄 시간(초). baseSec이 0 이하면 수동(0). auto면 문장이 길수록 baseSec보다 늘려 준다
  // (baseSec은 "최소값"이 된다) — 짧은 문장에 고정 3초는 길고 긴 문장에는 모자란 문제를 줄인다.
  function userWaitSec(opts) {
    const base = _num(opts && opts.baseSec, 0);
    if (base <= 0) return 0;
    if (!(opts && opts.auto)) return base;
    const est = estimateSpeechSec(opts.text, opts.rate, opts.msPerChar);
    const wanted = est * USER_SPEAK_MULT + USER_SPEAK_PAD;
    return Math.min(MAX_AUTO_SEC, Math.max(base, wanted));
  }

  function _hold(manual, kind, sec) {
    return manual ? { kind: 'manual', sec: 0 } : { kind, sec };
  }

  /**
   * @param {{isComp:boolean, view:string, autoSpeak:boolean, compWait:number, userWait:number, revealWait:number}} o
   *   compWait  컴퓨터 차례 기다림(초, 소리가 끝난 뒤부터). 0=수동
   *   userWait  내 차례 기다림(초, 이미 userWaitSec()로 계산된 값). 0=수동
   *   revealWait 원문을 공개한 뒤(소리가 있으면 그 소리가 끝난 뒤) 기다리는 시간(초)
   * @returns {{manual:boolean, view:string, steps:Array}}
   */
  function buildPlan(o) {
    const view = normalizeView(o && o.view);
    const isComp = !!(o && o.isComp);
    const autoSpeak = !!(o && o.autoSpeak);
    const wait = Math.max(0, _num(isComp ? o.compWait : o.userWait, 0));
    const reveal = Math.max(0, _num(o && o.revealWait, 0));
    const manual = wait <= 0;

    if (view === 'both') {
      if (isComp) {
        const speak = autoSpeak;
        return { manual, view, steps: [{ show: 'full', speak, hold: _hold(manual, speak ? 'afterSpeech' : 'seconds', wait) }] };
      }
      return { manual, view, steps: [{ show: 'full', speak: false, hold: _hold(manual, 'seconds', wait) }] };
    }

    const first = view === 'transOnly' ? 'trans' : 'hidden';
    if (isComp) {
      const speak = autoSpeak;
      return {
        manual, view,
        steps: [
          { show: first, speak, hold: _hold(manual, speak ? 'afterSpeech' : 'seconds', wait) },
          { show: 'full', speak: false, hold: _hold(manual, 'seconds', reveal) }
        ]
      };
    }
    return {
      manual, view,
      steps: [
        { show: first, speak: false, hold: _hold(manual, 'seconds', wait) },
        { show: 'full', speak: true, hold: _hold(manual, 'afterSpeech', reveal) }
      ]
    };
  }

  window.App.DialogTiming = { VIEWS, normalizeView, estimateSpeechSec, userWaitSec, buildPlan };
})();
