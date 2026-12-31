/* =========================================================
 * Theme (UI 테마 + dark mode) + 앱 최초 로드시 언어 상태 복원
 *
 * 파일명은 theme지만 다크모드 토글 외에 UI/학습 언어를 저장소에서 복원하는 코드도 있다.
 * toggleDarkMode / syncThemeColorMeta / UI 테마(UI_THEMES·getUITheme·setUITheme·restoreUITheme)를 App.UI로 노출한다.
 *
 * UI 테마는 <html data-ui-theme="id">와 기존 body.dark-mode의 조합이다(색은 CSS가 덮어쓴다).
 * 새 테마 추가 = UI_THEMES에 한 줄 + css/11-themes-*.css에 블록 하나 + 이름 i18n.
 *
 * ⚠️ 이 파일이 로드될 때는 Storage.ready(IndexedDB 최초 로드) 전이라 캐시가 비어 있어, 아래
 * _bootStorage.get 복원은 대개 실패하고 기본값이 남는다. 진짜 복원은 js/settings_restore_mobile.js의
 * Storage.ready.then(_reapplySettings)이고, 그 전까지 다크모드 사용자는 잠깐 라이트로 보일 수
 * 있다(최종 상태는 정확). 이 블록은 캐시가 이미 찬 드문 타이밍을 위한 동기 폴백이라 남겨 둔다.
 *
 * 복원 로직이 세 곳에 나뉘어 있으니 고칠 때는 모두 확인한다:
 *   1) core/js/i18n_common.js I18N.init() — 이 파일보다 먼저, UI 언어만 시도
 *   2) 이 파일 — 다크모드 + UI/학습 언어 시도
 *   3) js/settings_restore_mobile.js _reapplySettings() — 실제로 화면에 반영되는 곳
 * ========================================================= */

(function () {
'use strict';

        // 저장소는 App.Storage다(core/js/storage_common.js). window.Storage는 브라우저 내장 Storage 생성자라 이름이 같아 혼동하기 쉬우니 쓰지 않는다.
        function _storage() {
            return window.App && window.App.Storage;
        }

        // 테마 목록(정의는 여기 한 곳). id는 저장값이자 data-ui-theme 값이라 바꾸면 저장된 선택을 못 읽는다.
        // bar = 상태바(theme-color) 색 [라이트, 다크] — 그 테마 헤더 배경(--ui-header-bg 또는 --bg-secondary)과
        // 같은 값으로 손으로 맞춘다(CSS를 바꾸면 여기도 같이). 미완성 테마는 클래식 값을 그대로 둔다.
        // swatch = 메뉴 선택 버튼의 색 미리보기 칩, nameKey = UI_TEXT의 이름 키(ko·en 둘 다 있어야 한다).
        const UI_THEMES = Object.freeze([
            { id: 'classic',      nameKey: 'uiThemeClassic',      swatch: '#4f46e5', bar: ['#ffffff', '#13152b'] },
            { id: 'minimal',      nameKey: 'uiThemeMinimal',      swatch: '#126dd4', bar: ['#ffffff', '#0e1116'] },
            { id: 'soft-study',   nameKey: 'uiThemeSoftStudy',    swatch: '#748e50', bar: ['#faf9f0', '#181b14'] },
            { id: 'professional', nameKey: 'uiThemeProfessional', swatch: '#0863f7', bar: ['#0b1e38', '#050b16'] },
            { id: 'modern-card',  nameKey: 'uiThemeModernCard',   swatch: '#7541db', bar: ['#f5f0ff', '#14101f'] }
        ]);
        const DEFAULT_UI_THEME = 'classic';
        let _uiThemeId = DEFAULT_UI_THEME;

        function _findUITheme(id) {
            return UI_THEMES.find(function (t) { return t.id === id; });
        }

        // 저장값이 깨졌거나 없는 테마면 클래식. 오래된 저장소·손으로 고친 백업이 앱을 빈 화면으로 만들지 않게 한다.
        function _normalizeUITheme(id) {
            return _findUITheme(id) ? id : DEFAULT_UI_THEME;
        }

        // 상태바(theme-color)를 헤더 배경과 맞춘다 — 다크모드·테마 전환 시 갱신을 안 하면
        // 상태바만 이전 색으로 남아 어긋나 보인다. 클래식 값은 css/01-base.css의
        // :root/--bg-secondary(라이트)·body.dark-mode(다크)와 같다.
        function _syncThemeColorMeta(isDark) {
            const meta = document.getElementById('themeColorMeta');
            if (meta) meta.setAttribute('content', _findUITheme(_uiThemeId).bar[isDark ? 1 : 0]);
        }

        function _isDarkNow() {
            return document.body.classList.contains('dark-mode');
        }

        // 메뉴의 테마 버튼 줄. 이름은 두 언어 span을 다 넣어 두고 CSS가 고르므로(lang-kr/lang-en)
        // 언어를 바꿔도 다시 그릴 필요가 없다. 메뉴가 없는 화면(테스트)에서는 아무것도 안 한다.
        function _renderUIThemePicker() {
            const box = document.getElementById('uiThemeChoices');
            if (!box || !window.App.DOM) return;
            const text = window.App.I18N.UI_TEXT;
            const h = window.App.DOM.h;
            window.App.DOM.setChildren(box, UI_THEMES.map(function (t) {
                return h('button', {
                        type: 'button', class: 'option-btn ui-theme-btn', 'aria-pressed': 'false',
                        dataset: { uiTheme: t.id },
                        onclick: function () { setUITheme(t.id); }
                    },
                    h('span', { class: 'ui-theme-swatch', style: { background: t.swatch }, 'aria-hidden': 'true' }),
                    h('span', { class: 'lang-kr' }, text.ko[t.nameKey]),
                    h('span', { class: 'lang-en' }, text.en[t.nameKey]),
                    // 선택 표시를 색만으로 하지 않으려고 체크 글자를 같이 둔다
                    h('span', { class: 'ui-theme-check', 'aria-hidden': 'true' }, '✓'));
            }));
        }

        function _syncUIThemePicker() {
            document.querySelectorAll('#uiThemeChoices [data-ui-theme]').forEach(function (btn) {
                const on = btn.dataset.uiTheme === _uiThemeId;
                btn.classList.toggle('active', on);
                btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
        }

        // 화면에만 반영한다(저장 안 함). 학습 상태·DOM은 건드리지 않는다 — 속성 하나만 바뀐다.
        function _applyUITheme(id) {
            _uiThemeId = _normalizeUITheme(id);
            document.documentElement.setAttribute('data-ui-theme', _uiThemeId);
            _syncThemeColorMeta(_isDarkNow());
            _syncUIThemePicker();
        }

        function setUITheme(id) {
            _applyUITheme(id);
            const Storage = _storage();
            if (Storage) Storage.set(App.StorageKeys.UI_THEME, _uiThemeId);
            return _uiThemeId;
        }

        function getUITheme() {
            return _uiThemeId;
        }

        // 저장값을 읽어 적용한다. 저장값이 없으면 지금 값을 그대로 둔다(첫 실행 = 클래식).
        function restoreUITheme() {
            const Storage = _storage();
            const saved = Storage && Storage.get(App.StorageKeys.UI_THEME);
            _applyUITheme(saved || _uiThemeId);
        }

        function toggleDarkMode() {
            document.body.classList.toggle('dark-mode');
            const isDark = document.body.classList.contains('dark-mode');
            const Storage = _storage();
            if (Storage) Storage.set(App.StorageKeys.DARK_MODE, isDark ? 'enabled' : 'disabled');
            document.getElementById('themeBtn').textContent = isDark ? '☀️' : '🌙';
            _syncThemeColorMeta(isDark);
        }

        const _bootStorage = _storage();
        _renderUIThemePicker();
        // 다크모드와 같은 한계: 이 시점엔 저장소 캐시가 비어 대개 못 읽는다(진짜 복원은 settings_restore_mobile.js)
        restoreUITheme();

        if (_bootStorage && _bootStorage.get(App.StorageKeys.DARK_MODE) === 'enabled') {
            document.body.classList.add('dark-mode');
            document.getElementById('themeBtn').textContent = '☀️';
            _syncThemeColorMeta(true);
        }

        window.App.UI = window.App.UI || {};
        window.App.UI.syncThemeColorMeta = _syncThemeColorMeta;
        window.App.UI.UI_THEMES = UI_THEMES;
        window.App.UI.getUITheme = getUITheme;
        window.App.UI.setUITheme = setUITheme;
        window.App.UI.restoreUITheme = restoreUITheme;

        // ── 언어 설정 복원 ──
        // UI 언어 복원
        const savedUILang = _bootStorage && _bootStorage.get(App.StorageKeys.UI_LANG);
        if (savedUILang) {
            App.I18N.currentUILang = savedUILang;
        }

        // 학습 언어 복원
        const savedStudyLang = _bootStorage && _bootStorage.get(App.StorageKeys.STUDY_LANG);
        if (savedStudyLang && App.I18N.STUDY_LANG_CONFIG[savedStudyLang]) {
            App.I18N.currentStudyLang = savedStudyLang;
            const studyLangSelect = document.getElementById('studyLangSelect');
            if (studyLangSelect) {
                studyLangSelect.value = savedStudyLang;
            }
        }
        // 모드 선택 함수(App.Engine.selectMode)는 이 파일이 아니라 engine_nav.js에 있다.

window.App.UI.toggleDarkMode = toggleDarkMode;
})();