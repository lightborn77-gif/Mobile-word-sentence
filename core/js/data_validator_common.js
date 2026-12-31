/* =========================================================
 * 단어장/회화 데이터 검증·정규화 (App.DataValidator)
 * - 순수 함수다. 입력 배열을 받아 형태를 정리하고
 *   { ok, reason, items }를 돌려줄 뿐, DOM/저장소/전역 상태를 건드리지 않는다.
 * - js/data_unified.js의 Loader가 로드 직전에 호출하고, App.Data.validateVocabulary/validateDialog로도 노출된다.
 * - 테스트: tests/run-data-unified-tests.js(로드 경로 전체)와 tests/run-core-tests.js(단독 규칙).
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};

  const Validator = {
    /**
     * 단어장 데이터 검증
     * @param {Array} items - 검증할 단어 배열
     * @returns {Object} { ok: boolean, reason: string, items: Array }
     */
    validateVocabulary(items) {
      if (!Array.isArray(items)) {
        return { ok: false, reason: 'not_array', items: [] };
      }

      const validItems = [];
      for (const item of items) {
        if (!item) continue;

        const word = (item.word ?? item.eng ?? '').toString().trim();
        const meaning = (item.meaning ?? item.kor ?? item.mean ?? '').toString().trim();

        if (!word) continue;

        validItems.push({
          ...item,
          word,
          meaning,
          m: !!item.m,
          s: !!item.s,
          g: item.g ?? item.group ?? undefined,
          typingStuckCount: Number.isFinite(Number(item.typingStuckCount)) ? Number(item.typingStuckCount) : 0,
          // 📖 독해 타이핑 연습 모드 전용 "버벅임" 카운트 — 영작용 typingStuckCount와
          // 완전히 별개 필드로 관리한다 (구조는 동일, 대상 모드만 다름).
          readingStuckCount: Number.isFinite(Number(item.readingStuckCount)) ? Number(item.readingStuckCount) : 0
        });
      }

      return {
        ok: validItems.length > 0,
        reason: validItems.length > 0 ? '' : 'empty',
        items: validItems
      };
    },

    /**
     * 회화 스크립트 검증
     * @param {Array} items - 검증할 회화 배열
     * @returns {Object} { ok: boolean, reason: string, items: Array }
     */
    validateDialog(items) {
      if (!Array.isArray(items)) {
        return { ok: false, reason: 'not_array', items: [] };
      }

      const validItems = [];
      for (const item of items) {
        if (!item) continue;

        const role = (item.role ?? '').toString().trim().toUpperCase();
        const text = (item.text ?? '').toString().trim();
        const translation = (item.translation ?? item.trans ?? '').toString().trim();

        if (!role || !text) continue;

        // ...item 스프레드를 빼지 말 것 — {role, text, translation}만 새로 만들면
        // Parser.parseDialog()가 붙인 num/m/w/lastSeen/interval/
        // wrongDates/quizCount/correctStreak/totalCorrect/isSafe가 전부 사라져서,
        // num이 항상 undefined가 되어 loadProgress()/saveLocal()의 num 기반 진행상태(★ 등)
        // 저장·복원이 전부 무효화된다.
        validItems.push({ ...item, role, text, translation });
      }

      return {
        ok: validItems.length > 0,
        reason: validItems.length > 0 ? '' : 'empty',
        items: validItems
      };
    }
  };

  window.App.DataValidator = Validator;
})();
