/* =========================================================
 * TTS voice list / load voices
 * - 노출: updateVoiceList / refreshVoiceListIfEmpty만 파일 끝에서 App.TTS로. 나머지는 IIFE 로컬.
 * - 음성 목록 외의 초기화(회화 역할 select 스왑 리스너, updateStats/updateUILanguage 최초 호출)도 있다.
 *   옮기면 로드 순서(index.html)를 다시 확인할 것.
 * - updateVoiceList()는 voiceschanged에 연결돼 있다. 이벤트가 안 오는 모바일 브라우저를 위해 목록이 빌 때
 *   재시도 타이머, 설정 팝업을 열 때 재조회(refreshVoiceListIfEmpty), 첫 발화 뒤 재조회도 한다(VOICE_RETRY_* 참고).
 * - 'selectedVoice_' + currentStudyLang 키는 이 파일의 #voiceSelect change 리스너(bindVoiceSelectPersist)가 저장하고
 *   복원이 읽는 짝이다(키 규칙을 바꾸려면 같이 고칠 것). 음성 선택은 단어장/회화 로드와 무관한 독립 설정이라
 *   saveLocal(js/data_storage.js)에 끼우지 않고 자기 이벤트로 저장한다.
 * - js/settings_restore_mobile.js의 _reapplySettings()가 학습 언어를 복원한 직후에도 호출된다
 *   (언어가 바뀌었는데 목록이 이전 언어로 남는 것을 막기 위해).
 * ========================================================= */

(function () {
'use strict';
        // 저장소는 App.Storage다(core/js/storage_common.js). window.Storage는 브라우저 내장 Storage
        // 생성자라 이름이 같아 혼동하기 쉬우니 쓰지 않는다.
        function _storage() {
            return window.App && window.App.Storage;
        }

        // 모바일(특히 안드로이드 Edge/Chrome)은 페이지 로드 직후 getVoices()가 빈 배열이고,
        // voiceschanged 이벤트가 아예 안 오거나 한참 뒤에 오는 경우가 있다 — PC 브라우저는
        // 로드 시점에 이미 목록이 차 있어서 이벤트 한 번으로 충분하지만, 모바일에선 그것만
        // 기다리면 음성 목록이 영영 비어 있을 수 있다. 그래서 목록이 빌 때는 (1) "기본 음성"
        // 자리표시 옵션을 넣고 (2) 잠시 간격을 두고 다시 조회하며 (3) 설정 팝업을 열 때도
        // 다시 조회한다(refreshVoiceListIfEmpty). 목록이 채워지면 재시도는 멈춘다.
        const VOICE_RETRY_MS = 500;
        const VOICE_RETRY_MAX = 30; // 500ms × 30 = 약 15초
        let _voiceRetryTimer = null;
        let _voiceRetryCount = 0;

        function scheduleVoiceRetry() {
            if (_voiceRetryTimer || _voiceRetryCount >= VOICE_RETRY_MAX) return;
            _voiceRetryTimer = setTimeout(() => {
                _voiceRetryTimer = null;
                _voiceRetryCount++;
                updateVoiceList();
            }, VOICE_RETRY_MS);
        }

        // "목록에 {lang} 음성 없음" 자리표시 문구. UI_TEXT가 없는 환경에서는 영어 폴백.
        function _noLangVoiceText(langLabel) {
            return App.I18N.t('ttsNoLangVoiceOption', '(No {lang} voice in the list — using default)', { lang: langLabel });
        }

        function updateVoiceList() {
            const voiceSelect = document.getElementById('voiceSelect');
            if (!voiceSelect) return;
            if (!('speechSynthesis' in window)) return;

            const voices = window.speechSynthesis.getVoices() || [];
            const targetLang = App.I18N.getTTSLang().split('-')[0].toLowerCase(); // 'en-US' -> 'en'

            voiceSelect.textContent = '';

            if (voices.length === 0) {
                // 아직 브라우저가 음성 목록을 안 줬다. value를 ''로 두면
                // TTSCore.resolveVoice()가 "선택된 이름 없음"으로 보고 학습 언어
                // prefix 폴백/브라우저 기본 음성으로 넘어가므로 재생에는 지장이 없다.
                const option = document.createElement('option');
                option.value = '';
                // 재시도를 다 쓰고도 비어 있으면 "불러오는 중"이 영원히 떠 있어 오해를 부른다(안드로이드 엣지처럼 목록을
                // 아예 주지 않는 브라우저) — 그때는 사실대로 알린다. 재생은 그래도 기본 음성으로 시도된다.
                option.textContent = (_voiceRetryCount >= VOICE_RETRY_MAX)
                    ? App.I18N.pick('기본 음성 (이 브라우저는 음성 목록을 제공하지 않음)', 'Default voice (this browser provides no voice list)')
                    : App.I18N.pick('기본 음성 (목록 불러오는 중…)', 'Default voice (loading list…)');
                voiceSelect.appendChild(option);
                voiceSelect.dataset.noVoices = '1';
                scheduleVoiceRetry();
                return;
            }
            delete voiceSelect.dataset.noVoices;
            voiceSelect.dataset.voiceCount = String(voices.length);   // refreshVoiceListIfEmpty가 "목록이 낡았는지" 볼 기준
            _voiceRetryCount = 0;

            // 현재 학습 언어에 맞는 음성 필터링. 안드로이드는 lang을 'en_US'처럼
            // 밑줄로, 어떤 엔진은 대소문자를 섞어 줄 수 있어 앞부분만 소문자로 비교한다.
            const langVoices = voices.filter(voice => String(voice.lang || '').toLowerCase().startsWith(targetLang));
            const wantLang = App.I18N.getTTSLang().toLowerCase();
            const isExact = v => String(v.lang || '').replace('_', '-').toLowerCase() === wantLang;
            langVoices.sort((a, b) => isExact(b) - isExact(a));
            
            if (langVoices.length === 0) {
                // 해당 언어 음성이 기기에 없다. 모든 음성을 그냥 늘어놓으면 select의 첫 번째 음성
                // (대개 영어)이 자동 선택되어 TTSCore.resolveVoice()가 그 음성으로 일본어·스페인어 등을 읽으려
                // 한다 — 소리가 이상하거나 안 난다. 그래서 "기본 음성" 자리표시를 맨 앞에 두어 그게 선택되게 한다
                // (value ''는 resolveVoice()가 '선택 없음'으로 보고 학습 언어 폴백/브라우저 기본으로 넘어간다).
                // 다른 음성은 아래에 그대로 두어 직접 골라 볼 수 있다(다국어 음성 등).
                const langLabel = (App.I18N.STUDY_LANG_CONFIG && App.I18N.STUDY_LANG_CONFIG[App.I18N.currentStudyLang] && App.I18N.STUDY_LANG_CONFIG[App.I18N.currentStudyLang].name) || targetLang;
                const ph = document.createElement('option');
                ph.value = '';
                ph.textContent = _noLangVoiceText(langLabel);
                voiceSelect.appendChild(ph);
                voices.forEach(voice => {
                    const option = document.createElement('option');
                    option.value = voice.name;
                    option.textContent = `${voice.name} (${voice.lang})`;
                    voiceSelect.appendChild(option);
                });
            } else {
                // 해당 언어 음성만 표시
                langVoices.forEach(voice => {
                    const option = document.createElement('option');
                    option.value = voice.name;
                    option.textContent = `${voice.name} (${voice.lang})`;
                    voiceSelect.appendChild(option);
                });
            }
            
            // 저장된 음성 복원 — querySelector에 값을 그대로 넣으면 음성 이름에
            // " 가 들어갈 때 SyntaxError로 복원이 통째로 실패하므로 문자열 비교로 찾는다.
            const Storage = _storage();
            const savedVoice = Storage && Storage.get(App.StorageKeys.selectedVoice(App.I18N.currentStudyLang));
            if (savedVoice && Array.prototype.some.call(voiceSelect.options, o => o.value === savedVoice)) {
                voiceSelect.value = savedVoice;
            }
        }

        // 음성 선택은 단어장/회화 로드 여부와 무관한 독립 설정이므로, select 자신의
        // change 이벤트로 직접 저장한다(위 파일 상단 설명 참고).
        (function bindVoiceSelectPersist() {
            const sel = document.getElementById('voiceSelect');
            if (!sel || sel.dataset.boundChange === '1') return;
            sel.dataset.boundChange = '1';
            sel.addEventListener('change', () => {
                if (!sel.value || !App.I18N.currentStudyLang) return;
                try {
                    const Storage = _storage();
                    if (Storage) Storage.set(App.StorageKeys.selectedVoice(App.I18N.currentStudyLang), sel.value);
                }
                catch (e) { console.warn('[tts_voices.js] 음성 저장 실패:', e); }
            });
        })();

        // "음성 진단" 버튼 — 학습 언어의 짧은 문장을 실제로 읽혀 보고 결과(브라우저/음성 수/시작·오류 이벤트/원인 추정)를
        // 글로 보여 준다(TTSCore.selfTest). 폰은 콘솔을 못 열어서 "크롬은 영어만 되고 엣지는 안 된다" 같은 증상의
        // 원인을 화면에서 바로 확인하기 위한 것이다. 진행 중에는 버튼을 잠가 중복 실행을 막는다.
        (function bindVoiceDiagnosis() {
            const btn = document.getElementById('ttsDiagBtn');
            const out = document.getElementById('ttsDiagOut');
            if (!btn || !out || btn.dataset.boundClick === '1') return;
            btn.dataset.boundClick = '1';
            btn.addEventListener('click', () => {
                if (!App.TTS.Core || typeof App.TTS.Core.selfTest !== 'function') return;
                btn.disabled = true;
                out.style.display = 'block';
                out.textContent = '…';
                let settled = false;
                const show = (text) => {
                    if (settled) return;
                    settled = true;
                    out.textContent = text;
                    btn.disabled = false;
                };
                try {
                    App.TTS.Core.selfTest(show);
                } catch (e) {
                    console.warn('[tts_voices.js] 음성 진단 실패:', e);
                    show(String(e && e.message || e));
                }
            });
        })();

        // 설정 팝업을 열 때 호출: 아직 목록이 비어 있으면 재시도 횟수를 리셋하고
        // 즉시 다시 조회한다(로드 후 15초가 지나 재시도가 멈춘 경우 대비).
        // 이미 채워져 있으면 음성 개수가 바뀐 경우에만 다시 그린다(아래 주석 참고).
        function refreshVoiceListIfEmpty() {
            const sel = document.getElementById('voiceSelect');
            if (!sel) return;
            if (sel.dataset.noVoices !== '1') {
                // 목록이 이미 있어도, 앱을 연 채로 새 언어 음성을 내려받았다면 목록이 낡아 있다(모바일은 voiceschanged가
                // 안 오는 일이 있어 "독일어 음성을 받았는데 목록에 안 뜬다"가 된다). 음성 개수가 그려 둔 때와 달라졌을
                // 때만 다시 그린다 — 같으면 사용자가 보고 있는 select를 건드리지 않는다.
                try {
                    if (('speechSynthesis' in window) && (window.speechSynthesis.getVoices() || []).length !== Number(sel.dataset.voiceCount || 0)) {
                        updateVoiceList();
                    }
                } catch (e) { console.warn('[tts_voices.js]', e); }
                return;
            }
            _voiceRetryCount = 0;
            updateVoiceList();
        }

        // TTS 음성 초기화
        if ('speechSynthesis' in window) {
            updateVoiceList();
            // onvoiceschanged 대입 대신 addEventListener — 다른 코드가 onvoiceschanged를
            // 덮어써도 이 갱신이 끊기지 않는다.
            if (typeof window.speechSynthesis.addEventListener === 'function') {
                window.speechSynthesis.addEventListener('voiceschanged', updateVoiceList);
            } else if (window.speechSynthesis.onvoiceschanged !== undefined) {
                window.speechSynthesis.onvoiceschanged = updateVoiceList;
            }
        }

        // 역할 변경 이벤트 (이 파일 다른 곳과 동일하게 요소 존재를 먼저 확인 —
        // 없으면 여기서 예외가 나 아래 updateStats()/updateUILanguage() 초기화까지
        // 전부 못 도는 걸 막는다)
        const dialogRoleAEl = document.getElementById('dialogRoleA');
        const dialogRoleBEl = document.getElementById('dialogRoleB');
        if (dialogRoleAEl && dialogRoleBEl) {
            dialogRoleAEl.addEventListener('change', function() {
                App.Settings.set('dialogRoleB', this.value === 'A' ? 'B' : 'A');
            });

            dialogRoleBEl.addEventListener('change', function() {
                App.Settings.set('dialogRoleA', this.value === 'A' ? 'B' : 'A');
            });
        }

        // 초기화
        if (typeof App.UI.updateStats === 'function') {
            App.UI.updateStats();
        }
        if (typeof App.I18N.updateUILanguage === 'function') {
            App.I18N.updateUILanguage();
        }

window.App = window.App || {};
window.App.TTS = window.App.TTS || {};
window.App.TTS.updateVoiceList = updateVoiceList;
window.App.TTS.refreshVoiceListIfEmpty = refreshVoiceListIfEmpty;
})();