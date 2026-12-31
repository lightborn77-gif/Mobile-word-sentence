/* =========================================================
 * Settings Restore (Mobile) — Storage.ready 이후의 설정 복원 순서를 한 곳에서 통제한다.
 * - _reapplySettings(): Storage.ready 이후 다크모드/UI언어/학습언어/학습기록 재적용
 * - toggleMobileSrsMaster/updateMobileSrsUI: 모바일 SRS 설정 팝업 UI 제어(마스터
 *   스위치만 있음. js/app_state.js 참고)
 * index.html에서 Storage/App.State/I18N과 다른 본체 <script src>들보다 뒤(선택 플러그인 앞)에 로드해야 한다.
 * ========================================================= */

'use strict';

        (function () {
            // 저장소는 App.Storage다(core/js/storage_common.js). window.Storage는 브라우저 내장 Storage 생성자라 이름이 같아 혼동하기 쉬우니 쓰지 않는다.
            var Storage = window.App && window.App.Storage;
            function _reapplySettings() {
                try {
                    // 다크모드 재적용
                    var savedDarkMode = Storage && Storage.get(App.StorageKeys.DARK_MODE);
                    // 사용자가 앱 안에서 명시적으로 고른 적이 한 번도 없으면(저장값 자체가
                    // 없음) OS의 다크모드 설정을 한 번만 따른다 — 명시적으로 라이트를
                    // 고른 적 있는 사용자(저장값 'disabled')는 절대 덮어쓰지 않는다.
                    var wantsDark = savedDarkMode === 'enabled' ||
                        (!savedDarkMode && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
                    if (wantsDark) {
                        document.body.classList.add('dark-mode');
                        var btn = document.getElementById('themeBtn');
                        if (btn) btn.textContent = '☀️';
                        // 상태바 색(theme-color)도 같이 맞춘다(js/theme.js 참고) — 여기가
                        // 실제 복원이 반영되는 지점이라 이 파일이 boot 시점 theme.js보다 늦게
                        // 실행돼도 최종적으로는 항상 맞게 남는다.
                        if (window.App.UI && typeof window.App.UI.syncThemeColorMeta === 'function') window.App.UI.syncThemeColorMeta(true);
                    }
                    // UI 테마 재적용(다크모드 적용 뒤에 불러야 상태바 색이 테마×다크로 맞는다)
                    if (window.App.UI && typeof window.App.UI.restoreUITheme === 'function') window.App.UI.restoreUITheme();
                    // UI 언어 재적용
                    if (Storage) {
                        var uiLang = Storage.get(App.StorageKeys.UI_LANG) || (/^ko/i.test(navigator.language || '') ? '' : 'en');
                        // I18N.set(uiLang)을 호출해야 한다 — updateUILanguage()는 이미
                        // 세팅된 currentUILang을 화면에 반영만 할 뿐, 저장값을
                        // currentUILang에 실제로 반영하지는 않는다.
                        if (uiLang && App.I18N && typeof App.I18N.set === 'function') App.I18N.set(uiLang);
                        var studyLang = Storage.get(App.StorageKeys.STUDY_LANG);
                        if (studyLang && App.I18N.STUDY_LANG_CONFIG && App.I18N.STUDY_LANG_CONFIG[studyLang]) {
                            // 학습 언어는 App.I18N.currentStudyLang에 직접 넣어도 되지만, 줄바꿈 속성/음성 목록 등
                            // 부수 효과까지 같이 처리하는 changeStudyLanguage()를 부른다.
                            if (typeof App.I18N.changeStudyLanguage === 'function') {
                                App.I18N.changeStudyLanguage(studyLang);
                            } else {
                                // changeStudyLanguage가 아직 로드되지 않은 극단적 상황을 대비한 fallback
                                App.I18N.currentStudyLang = studyLang;
                                var sel = document.getElementById('studyLangSelect');
                                if (sel) sel.value = studyLang;
                                if (typeof App.TTS.updateVoiceList === 'function') App.TTS.updateVoiceList();
                            }
                        }
                    }
                    // 학습 기록(totalQuizHistory/studyLog) + SRS 설정(srsEnabled 등) 복원.
                    // app_state.js의 초기값들은 IndexedDB 로드가 끝나기 전(Storage.ready
                    // 이전)에 동기 실행되어 항상 빈 값으로 시작하므로, 여기(Storage.ready
                    // 완료 시점)에서 실제 저장값으로 다시 채워야 한다. 이 호출이 없으면
                    // 앱을 켜자마자 학습/퀴즈를 시작했을 때 이전 학습 기록이 빈 값
                    // 위에서부터 저장되어 덮어써 사라질 수 있다.
                    if (window.App && App.State && typeof App.State.hydrateFromStorage === 'function') {
                        App.State.hydrateFromStorage();
                    }
                    // hydrateFromStorage()는 srsEnabled를 내부 상태에만 복원하고 화면은
                    // 안 건드린다 — 이 파일 하단 DOMContentLoaded의 updateMobileSrsUI() 호출은
                    // hydrate보다 먼저 실행돼 항상 기본값 기준으로 그려지므로, hydrate 직후
                    // 다시 호출해 화면(SRS 팝업 체크박스)을 최신 상태로 맞춘다.
                    if (window.App.UI && typeof window.App.UI.updateMobileSrsUI === 'function') {
                        window.App.UI.updateMobileSrsUI();
                    }
                    // 괄호 안 내용 TTS 스킵 여부 복원 (헤더 🔇() 버튼 상태 포함)
                    if (typeof App.Paren.restoreTTSSkipParen === 'function') {
                        App.Paren.restoreTTSSkipParen();
                    }
                    // 괄호 안 내용 화면 표시 숨김 여부 복원 (헤더 🔍()/🚫() 버튼 상태 포함)
                    if (typeof App.Paren.restoreHideParenDisplay === 'function') {
                        App.Paren.restoreHideParenDisplay();
                    }
                    // 방금 복원된 값을 화면에도 반영 (열려 있었다면 통계 팝업 등)
                    if (typeof App.UI.updateStats === 'function') App.UI.updateStats();
                } catch (e) { console.warn('[settings_restore_mobile]', e); }
            }

            if (Storage && Storage.ready && typeof Storage.ready.then === 'function') {
                Storage.ready.then(function () {
                    // 1) 일반 설정(appSettings, js/settings_persist.js) 먼저 복원.
                    //    순서가 중요하다: 아래 _reapplySettings()가 다크모드/언어/학습기록/
                    //    SRS 설정을 그 위에 덮어써야 한다.
                    if (typeof App.Settings.restorePersisted === 'function') {
                        try { App.Settings.restorePersisted(); }
                        catch (e) { console.warn('[settings_restore_mobile] 설정 복원 실패:', e); }
                    }
                    _reapplySettings();
                    if (typeof App.UI.updateDisplay === 'function') App.UI.updateDisplay();
                }).catch(function (e) { console.warn('[settings_restore_mobile]', e); });
            }
        })();
        // --- SRS Settings UI Control Mobile ---
        // IIFE로 가둔다 — 바깥(ui_bindings, 위쪽 복원 IIFE)이 쓰는 둘만 App.UI로 내보낸다.
        (function () {
        function toggleMobileSrsMaster() {
            if (!App || !App.State) return;
            const current = App.State.getSrsEnabled();
            App.State.setSrsEnabled(!current);
            updateMobileSrsUI();
        }

        function updateMobileSrsUI() {
            if (!App || !App.State) return;
            const srsEnabled = App.State.getSrsEnabled();

            // Master toggle
            const mToggle = document.getElementById('mobileSrsToggle');
            if (mToggle) {
                if (srsEnabled) mToggle.classList.add('checked');
                else mToggle.classList.remove('checked');
            }

            // 오늘 복습할 단어 수는 스위치를 켰을 때만 보여준다 — 꺼져 있으면 SRS 판정이 없으니 숫자도 의미가 없다.
            const dash = document.getElementById('mobileSrsStatusDash');
            if (dash) dash.style.display = srsEnabled ? '' : 'none';

            const offNote = document.getElementById('srsOffNote');
            if (offNote) offNote.style.display = (!srsEnabled && App.State.getCurrentMode() === 'srs') ? '' : 'none';

            // Detail Panel Opacity / Pointer Events
            const detailPanel = document.getElementById('mobileSrsDetailPanel');
            if (detailPanel) {
                detailPanel.style.opacity = srsEnabled ? '1' : '0.4';
                detailPanel.style.pointerEvents = srsEnabled ? 'auto' : 'none';
            }
        }

        // Initialize on load
        window.addEventListener('DOMContentLoaded', () => {
            if (App && App.State) {
                // Ensure default values trigger correctly
                updateMobileSrsUI();
            } else {
                // Retry if App.State isn't ready
                setTimeout(updateMobileSrsUI, 500);
            }
        });

        window.App.UI = window.App.UI || {};
        window.App.UI.toggleMobileSrsMaster = toggleMobileSrsMaster;
        window.App.UI.updateMobileSrsUI = updateMobileSrsUI;
        })();
