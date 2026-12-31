/* =========================================================
 * I18N Common Controller
 * - 공유 I18N 객체(UI 언어 상태/전환) + 학습 언어/TTS 헬퍼
 * - 현재 UI 언어/학습 언어 상태와 저장(Storage), apply 함수 호출 연결을 맡는다. 순수 로직 파일은 아니다
 *   (studyLangSelect 동기화 등 DOM 접근이 일부 있다).
 * - 실제 DOM 텍스트 반영은 registerApply()로 주입된 js/mobile_i18n_apply.js의 updateUILanguage가 한다.
 * ========================================================= */

(function() {
    "use strict";

    // 저장소는 App.Storage다(core/js/storage_common.js). window.Storage는 브라우저 내장 Storage 생성자라
    // 이름이 같아 혼동하기 쉬우니 쓰지 않는다.
    function _storage() {
        return window.App && window.App.Storage;
    }

    // UI 언어의 단일 출처는 I18N.current다(App.I18N.currentUILang은 그것을 읽고 쓰는 접근자).
    function syncCurrentUILang(lang) {
        I18N.current = lang;
    }

    function syncCurrentStudyLang(lang) {
        I18N.currentStudyLang = lang;
        // CSS가 학습 언어별로 줄바꿈 규칙을 달리하려고 쓴다(css/03-card.css의
        // [data-study-lang="ja"] 규칙 — 일본어/중국어는 띄어쓰기가 없어 keep-all이면 안 접힌다).
        // core 계층은 DOM에 의존하지 않는 게 원칙이라 문서가 있을 때만 조용히 건너뛴다.
        try {
            if (typeof document !== 'undefined' && document.documentElement) {
                document.documentElement.setAttribute('data-study-lang', String(lang || ''));
            }
        } catch (e) { console.warn('[i18n_common.js]', e); }
    }

    const I18N = {
        current: "ko",
        // 현재 학습 언어(TTS/파서/카드 글꼴이 읽는 값). 바꿀 때는 changeStudyLanguage()를 쓰는 게 원칙.
        currentStudyLang: "en",
        // _applyFn은 index.html에서 App.I18N.registerApply(App.I18N.updateUILanguage)로 주입된다
        // (updateUILanguage는 js/mobile_i18n_apply.js가 App.I18N에 붙인다). update()가 실제
        // DOM 텍스트를 바꾸는 지점은 이 파일이 아니라
        // 그 주입된 함수 쪽이다 — 언어 전환이 상태만 바뀌고 화면에 반영 안 되면 이 주입이
        // 안 됐거나(로드 순서 문제) updateUILanguage() 자체를 봐야 한다.
        _applyFn: null,
        bundle() {
            return window.App.I18N.UI_TEXT?.[this.current] || window.App.I18N.UI_TEXT?.ko || {};
        },
        // 화면 문구 조회의 공용 입구. UI_TEXT에 key가 있으면 그 값을, 없으면 fallback을 돌려주고
        // vars가 있으면 {이름} 자리를 채운다. 파일마다 _t 헬퍼를 따로 두지 말고 이걸 쓴다.
        t(key, fallback, vars) {
            let s = fallback;
            try {
                const v = this.bundle()[key];
                if (v) s = v;
            } catch { /* fallback 그대로 */ }
            if (vars && typeof s === 'string') {
                s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
            }
            return s;
        },
        // 키 없이 그 자리에서 한/영만 고를 때(UI_TEXT에 올릴 만큼 재사용되지 않는 문구용).
        pick(ko, en) {
            return this.current === "en" ? en : ko;
        },
        set(lang) {
            const next = (lang === "en") ? "en" : "ko";
            this.current = next;
            syncCurrentUILang(next);
            try {
                const Storage = _storage();
                if (Storage && typeof Storage.set === "function") {
                    Storage.set(window.App.StorageKeys.UI_LANG, next);
                }
            } catch (e) { console.warn('[i18n_common.js]', e); }
            this.update();
            return next;
        },
        toggle() {
            return this.set(this.current === "ko" ? "en" : "ko");
        },
        init() {
            let saved = null;
            try {
                const Storage = _storage();
                if (Storage && typeof Storage.get === "function") {
                    saved = Storage.get(window.App.StorageKeys.UI_LANG);
                }
            } catch (e) { console.warn('[i18n_common.js]', e); }
            this.current = (saved === "en" || saved === "ko") ? saved : (this.current || "ko");
            syncCurrentUILang(this.current);
            this.update();
            return this.current;
        },
        update() {
            if (typeof this._applyFn === "function") {
                return this._applyFn();
            }
            if (typeof window.App?.I18N?.updateUILanguage === "function" && window.App.I18N.updateUILanguage !== this.update) {
                return window.App.I18N.updateUILanguage();
            }
        },
        registerApply(fn) {
            this._applyFn = (typeof fn === "function") ? fn : null;
        }
    };

    function toggleLanguage() {
        return I18N.toggle();
    }

    function changeStudyLanguage(lang) {
        const select = document.getElementById('studyLangSelect');
        const next = lang || select?.value || window.App.I18N.currentStudyLang || 'en';
        syncCurrentStudyLang(next);
        if (select) select.value = next;
        try {
            const Storage = _storage();
            if (Storage && typeof Storage.set === 'function') {
                Storage.set(window.App.StorageKeys.STUDY_LANG, next);
            }
        } catch (e) { console.warn('[i18n_common.js]', e); }
        try {
            window.App?.TTS?.updateVoiceList?.();
        } catch (e) { console.warn('[i18n_common.js]', e); }
        try {
            window.App?.State?.clearCache?.();
        } catch (e) { console.warn('[i18n_common.js]', e); }
        try {
            window.App?.UI?.updateDisplay?.();
        } catch (e) { console.warn('[i18n_common.js]', e); }
        return next;
    }

    function getTTSLang() {
        return window.App.I18N.STUDY_LANG_CONFIG?.[window.App.I18N.currentStudyLang]?.ttsLang ||
               window.App.I18N.STUDY_LANG_CONFIG?.[window.App.I18N.currentStudyLang]?.code ||
               'en-US';
    }

    function shouldSkipTTS(text) {
        // 학습 언어가 한국어인 경우 이 검사를 적용하지 않는다. 이 함수는
        // "meaning(뜻) 필드가 실수로 word 자리에 잘못 들어온 경우"를 걸러내는데,
        // 그 판별 기준이 "한글이 섞여 있으면 뜻일 것"이라는 가정이다. 학습 언어 자체가 한국어면 원문(word)이 정상적으로 한글이니
        // 이 가정이 성립하지 않고, 오히려 정상 발음을 계속 걸러내 버리는
        // 반대 효과가 난다.
        if (typeof window.App?.I18N?.currentStudyLang !== 'undefined' && window.App.I18N.currentStudyLang === 'ko') {
            return false;
        }
        // 괄호 안 내용(예: "...(폐가 되다)"처럼 원문 뒤에 붙는 한글 소제목)은 이
        // 판별에서 먼저 제거한다 — 안 그러면 본문은 정상 영어인데 괄호 속
        // 한글 소제목 때문에 문장 전체가 "뜻 필드가 잘못 들어온 경우"로
        // 오인되어 통째로 무음 처리된다(cleanTextForTTS의 stripParenthetical가
        // 나중에 괄호를 지워주긴 하지만, 그건 이 판별 *이후*에 실행되므로 너무 늦다).
        const stripped = (typeof window.App?.Text?.stripParenthetical === 'function')
            ? window.App.Text.stripParenthetical(text)
            : String(text || '');
        return /[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(stripped);
    }

    window.App = window.App || {};
    // i18n_data_common.js(먼저 로드)가 App.I18N에 올려 둔 UI_TEXT/STUDY_LANG_CONFIG를 이어받는다.
    window.App.I18N = Object.assign(I18N, window.App.I18N);
    I18N.toggleLanguage = toggleLanguage;
    I18N.changeStudyLanguage = changeStudyLanguage;
    I18N.getTTSLang = getTTSLang;
    I18N.shouldSkipTTS = shouldSkipTTS;

    // App.I18N.currentUILang: 읽으면 현재 UI 언어, 대입하면 'en'/'ko'로 정규화해 I18N.current에 넣는다.
    Object.defineProperty(I18N, 'currentUILang', {
        configurable: true,
        enumerable: true,
        get() { return I18N.current; },
        set(v) { I18N.current = (v === 'en') ? 'en' : 'ko'; }
    });

    try {
        const Storage = _storage();
        const savedStudyLang = (Storage && typeof Storage.get === 'function') ? Storage.get(window.App.StorageKeys.STUDY_LANG) : null;
        if (savedStudyLang && window.App.I18N.STUDY_LANG_CONFIG?.[savedStudyLang]) {
            syncCurrentStudyLang(savedStudyLang);
        } else {
            syncCurrentStudyLang((typeof window.App?.I18N?.currentStudyLang !== 'undefined' && window.App.I18N.currentStudyLang) ? window.App.I18N.currentStudyLang : 'en');
        }
    } catch {
        // 저장소를 못 읽어도(막힌 브라우저 등) 기본 학습 언어로 시작해야 한다
        syncCurrentStudyLang((typeof window.App?.I18N?.currentStudyLang !== 'undefined' && window.App.I18N.currentStudyLang) ? window.App.I18N.currentStudyLang : 'en');
    }

    try {
        const Storage = _storage();
        const savedUILang = (Storage && typeof Storage.get === 'function') ? Storage.get(window.App.StorageKeys.UI_LANG) : null;
        if (savedUILang === 'en' || savedUILang === 'ko') {
            I18N.current = savedUILang;
        }
    } catch (e) { console.warn('[i18n_common.js]', e); }   // 저장소를 못 읽으면 기본 UI 언어(ko)로 시작
    syncCurrentUILang(I18N.current);
})();
