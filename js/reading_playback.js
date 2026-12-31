/* =========================================================
 * Reading mode playback / controls
 * - 다른 파일이 쓰는 것만 App.Reading.X = X 로 노출한다(전역 이름을 늘리지 말 것). index.html의
 *   data-change/data-input 핸들러는 ui_bindings.js가 App.Reading에서 찾는다.
 * - App.Reading.readingStep(0/1)은 "문제 표시" ↔ "답 표시"를 나타내는 공유 플래그다. 영어 문장이 화면에
 *   나오는 타이밍(readingMode 'eng-kor'면 step=0, 'kor-eng'면 step=1)에 TTS로 읽는다(runReadingMobile의 shouldSpeak).
 * - ⚠️ 값은 이 파일만 바꾼다. 다른 파일은 reveal / next / restart / reset을 부른다(수동 답보기·Enter,
 *   재생 중 ◀/▶, 정지). 읽는 곳은 js/render_stats.js(문제/답 표시)와 js/ui_keyboard.js(handleReadingEnterKey).
 *   생각시간/답보는시간이 0(수동)이면 자동 타이머가 안 걸리고 Enter가 reveal/next로 진행시킨다.
 * ========================================================= */

(function () {
'use strict';

// 다른 파일(render_stats, ui_bindings 등)이 이 파일보다 먼저 로드돼도 런타임에만
// 참조하므로 순서에 기대지 않고 가드만 둔다.
window.App.Reading = window.App.Reading || {};

        function togglePlayPause() {
            // 🗣️ 회화 모드는 vocabulary 체크 불필요
            if (App.State.getCurrentMode() !== 'dialog' && App.State.getVocabulary().length === 0) {
                App.UI.notify(App.I18N.bundle().loadFileFirst);
                return;
            }
            
            // 회화 모드에서 대화 파일 체크
            if (App.State.getCurrentMode() === 'dialog' && App.State.getDialogScript().length === 0) {
                App.UI.notify(App.I18N.bundle().loadDialogFirst);
                return;
            }
            
            if (App.State.getIsRunning()) App.Engine.stopApp();
            else startPlayback();
        }

        // 지금 모드로 재생을 시작·재개하는 유일한 입구 — ▶·Space와 검색결과 "이 단어들만 깜박이"가 같이 쓴다.
        // 입구가 갈라지면 독해 모드에서 검색결과가 일반 깜박이로 돌거나, 퀴즈가 이어 풀기 대신 새 판으로 시작한다.
        function startPlayback() {
            // readingMode는 study 전용이다 — 다른 모드에 남은 값으로 독해 재생이 시작되지 않게 study일 때만 본다.
            const readingMode = App.State.getCurrentMode() === 'study' ? App.State.getSetting('readingMode') : 'off';

            if (readingMode !== 'off') startReading();
            else if (App.State.getCurrentMode() === 'quiz') App.Quiz.resumeQuiz();
            else if (App.State.getCurrentMode() === 'dialog') App.Engine.startApp();
            else App.Engine.continueApp();
        }
        
        // 🔍 독해/영작 모드 UI 업데이트
        function updateReadingMode() {
            const mode = App.State.getSetting('readingMode');
            const container = document.getElementById('thinkTimeContainer');
            const soundContainer = document.getElementById('readingSoundContainer');
            const typingInfoContainer = document.getElementById('typingModeInfoContainer');
            const typingDirectionContainer = document.getElementById('typingDirectionContainer');
            const readingDescContainer = document.getElementById('readingDescriptionContainer');
            const isTypingMode = (mode === 'kor-eng-type');

            if (mode === 'off') {
                container.style.display = 'none';
            } else if (isTypingMode) {
                // ✍️/📖 타이핑 연습 모드: 생각시간/답보는시간(자동 타이머) 설정 불필요
                container.style.display = 'none';
            } else {
                container.style.display = 'block';
            }

            // 🔊 소리(readingAutoSpeak) 설정은 독해/영작/타이핑연습 모드 모두에서 쓰이므로
            // 'off'가 아닌 한 항상 노출한다.
            if (soundContainer) soundContainer.style.display = (mode === 'off') ? 'none' : 'block';

            // ✍️/📖 방향(영작/독해) 선택은 타이핑 연습 모드에서만 노출.
            // select 값은 저장된 설정(typingPracticeDirection)과 항상 동기화해서,
            // 팝업을 다시 열었을 때도 마지막으로 골랐던 방향이 그대로 보이게 한다.
            if (typingDirectionContainer) {
                typingDirectionContainer.style.display = isTypingMode ? 'block' : 'none';
                if (isTypingMode) {
                    const dirSelect = document.getElementById('typingPracticeDirection');
                    if (dirSelect) {
                        const savedDir = App.State.getSetting('typingPracticeDirection') || 'kor-eng';
                        dirSelect.value = savedDir;
                    }
                    const input = document.getElementById('typingPracticeInput');
                    if (input) {
                        const savedDir = App.State.getSetting('typingPracticeDirection') || 'kor-eng';
                        input.placeholder = (savedDir === 'eng-kor')
                            ? App.I18N.t('typingPracticePlaceholderReading', '여기에 해석을 입력해보세요')
                            : App.I18N.t('typingPracticePlaceholderWriting', '여기에 원문을 입력해보세요');
                    }
                }
            }

            if (typingInfoContainer) typingInfoContainer.style.display = isTypingMode ? 'block' : 'none';
            if (readingDescContainer) readingDescContainer.style.display = isTypingMode ? 'none' : 'block';

            // 🪧 재생 전에도 선택한 모드의 준비 화면을 카드에 바로 반영
            // (재생 중이면 진행 중인 흐름을 건드리지 않도록 건드리지 않음)
            if (!App.State.getIsRunning()) {
                // 독해는 원래 순서 목록으로 새로 시작하므로(startReading), 랜덤재생 풀에 붙들려 있던
                // 정지 화면을 미리 풀어 둔다 — 안 그러면 ▶를 누르는 순간 다른 카드로 바뀐다.
                if (typeof App.Engine.resetStudyShuffleAnchor === 'function') App.Engine.resetStudyShuffleAnchor();
                try { App.UI.updateDisplay(); } catch (e) { App.Diag.swallow('reading_playback.updateReadingMode.updateDisplay', e); }
            }
        }

        // 코드에서 독해 모드를 바꾸는 입구. 값만 바꾸면 생각시간 칸·설명 패널 표시가 옛 모드에 머문다.
        function setReadingMode(mode) {
            App.Settings.set('readingMode', mode);
            updateReadingMode();
        }

        // ✍️/📖 타이핑 연습 방향(영작 ↔ 독해) 변경.
        // 방향이 바뀌면 문제 표시 기준(word/meaning)이 완전히 뒤집히고 버벅임 카운트도
        // 서로 다른 필드(typingStuckCount/readingStuckCount)를 보게 되므로, 사용자가
        // 헷갈리지 않도록 항상 처음 문제(currentIndex = 0)부터 다시 시작한다.
        function onTypingPracticeDirectionChange() {
            const dirSelect = document.getElementById('typingPracticeDirection');
            if (!dirSelect) return;
            const dir = dirSelect.value === 'eng-kor' ? 'eng-kor' : 'kor-eng';

            App.State.setSetting('typingPracticeDirection', dir);

            App.State.setCurrentIndex(0);
            App.Reading.typingRevealed = false;
            App.Reading._typingPracticeCursor = undefined;

            const input = document.getElementById('typingPracticeInput');
            if (input) {
                input.value = '';
                // 재생 전(준비 화면)이라 updateTypingPracticeArea()가 아직 안 불려도
                // placeholder는 바로 방향에 맞게 보이도록 여기서도 미리 반영해둔다.
                input.placeholder = (dir === 'eng-kor')
                    ? App.I18N.t('typingPracticePlaceholderReading', '여기에 해석을 입력해보세요')
                    : App.I18N.t('typingPracticePlaceholderWriting', '여기에 원문을 입력해보세요');
            }

            try { App.UI.updateDisplay(); } catch (e) { App.Diag.swallow('reading_playback.onTypingPracticeDirectionChange.updateDisplay', e); }
        }
        App.Reading.onTypingPracticeDirectionChange = onTypingPracticeDirectionChange;

// 직접입력으로 넘어갈 때 채울 직전 표준값(fieldId → 값). 이 세션에서 표준값을 고른 적이 없으면 설정 기본값을 쓴다.
        const _lastStandard = {};

// ⏱️ 생각시간/답보는시간(fieldId 'thinkTime'|'answerTime')이 "직접입력"이면 숫자 입력창을 보여준다.
// 설정 복원(js/settings_persist.js applyToUI())도 opts.silent(포커스 이동 없음)로 이 함수를 불러 표시 로직을 한 곳에 둔다.
        function onReadingTimeSelectChange(fieldId, opts) {
            const customInput = document.getElementById(fieldId + 'CustomInput');
            if (!customInput) return;
            const silent = opts && opts.silent;
            const selected = App.State.getSetting(fieldId);

            if (selected === 'custom') {
                customInput.style.display = 'block';
                // 비어 있으면 직전 표준값으로 채워 0부터 입력하지 않아도 되게 한다(0은 수동모드라 빈칸이 아니다).
                if (App.State.getSetting(fieldId + 'CustomInput') === null) {
                    App.Settings.set(fieldId + 'CustomInput', fieldId in _lastStandard ? _lastStandard[fieldId] : App.State.getSettingDefault(fieldId));
                }
                // silent(설정 복원 시)면 포커스를 뺏지 않는다 — 페이지 로드 중 숨겨진
                // 팝업 안 입력창으로 포커스가 튀는 건 사용자가 의도한 동작이 아니다.
                if (!silent) customInput.focus();
            } else {
                customInput.style.display = 'none';
                // 표준 옵션으로 돌아가면 그 값을 기억해둔다(다음에 직접입력 눌렀을 때 기본값으로 사용).
                _lastStandard[fieldId] = selected;
            }
        }
        App.Reading.onReadingTimeSelectChange = onReadingTimeSelectChange;

        // ⏱️ 직접입력 숫자칸의 시각 피드백만 맡는다 — 값 반영은 settings_persist.js가, 사용값 계산은 getReadingTimeValue가 한다.
        function onReadingTimeCustomInput(fieldId) {
            const customInput = document.getElementById(fieldId + 'CustomInput');
            if (!customInput) return;
            const v = parseFloat(customInput.value);
            // 0은 수동모드(Enter로 진행)로 유효한 값이라 경고하지 않는다.
            // 음수이거나 숫자가 아니면 시각적으로만 경고 표시(값 자체는 그대로 둬서 입력을 막지 않음)
            const invalid = !customInput.value || isNaN(v) || v < 0;
            customInput.style.borderColor = invalid ? 'var(--color-wrong)' : 'var(--border-color-2)';
        }
        App.Reading.onReadingTimeCustomInput = onReadingTimeCustomInput;

        // ⏱️ 재생 루프가 쓸 초 값. 비었거나 음수·숫자 아님은 3초로 폴백한다.
        // 0은 "수동모드"라 그대로 통과 — runReadingMobile()이 타이머 없이 Enter(handleReadingEnterKey)를 기다린다.
        function getReadingTimeValue(fieldId) {
            const selected = App.State.getSetting(fieldId);
            const v = selected === 'custom' ? App.State.getSetting(fieldId + 'CustomInput') : selected;
            return (v !== null && v >= 0) ? v : 3;
        }
        App.Reading.getReadingTimeValue = getReadingTimeValue;

        // 🔊 독해/영작모드 전용 소리 on/off 토글 (필터 팝업의 "자동 발음"과는 별개 설정).
        function toggleReadingAutoSpeak() {
            const cur = App.State.getSetting('readingAutoSpeak');
            App.State.setSetting('readingAutoSpeak', !cur);
            const checkbox = document.getElementById('filterReadingAutoSpeak');
            if (checkbox) checkbox.classList.toggle('checked', !cur);
        }
        App.Reading.toggleReadingAutoSpeak = toggleReadingAutoSpeak;
        
        // 🔍 독해/영작 모드 시작
        function startReading() {
            // 일시정지 뒤 재개면 지금 풀을 그대로 이어 간다 — 다시 조회하면 검색결과 풀이 원래 목록으로 바뀐다.
            const forced = Array.isArray(App.Pool.forcedStudyPool);
            const resume = !forced && App.Engine.hasPlayedThisPool() && App.State.getCurrentPool().length > 0;
            const p = resume ? App.State.getCurrentPool() : App.Engine.takeStudyPool();
            if (p.length === 0) {
                App.UI.notify(App.I18N.bundle().noWordsMatch);
                return;
            }
            if (forced) App.State.setCurrentIndex(0);

            const readingMode = App.State.getSetting('readingMode');

            // 타이핑 연습 모드는 nextWord()가 인덱스를 순환시켜(범위를 넘지 않음)
            // playbackFinished로 "끝까지 돌았는지" 판별이 안 된다 — 대신 마지막
            // 문항에 멈춰 있으면 처음(0)으로 되돌린다. 중간에 멈춘 경우는 사용자가
            // 일부러 멈춘 위치이므로 그대로 둔다.
            if (readingMode === 'kor-eng-type' && p.length > 0 && App.State.getCurrentIndex() === p.length - 1) {
                App.State.setCurrentIndex(0);
            }

            App.State.setIsRunning(true);
            App.State.setCurrentPool(p);
            App.Engine.markPoolStarted();
            App.Reading.readingStep = 0; // 재개해도 같은 문장의 문제부터
            document.getElementById('playPauseBtn').textContent = '⏸';

            if (readingMode === 'kor-eng-type') {
                // ✍️ 타이핑 연습 모드: 자동 진행 타이머 없이, 카드 안 입력창 + 원문보기 버튼만 사용
                document.getElementById('manualAnswerBtn').style.display = 'none';
                try { App.Engine.WakeLock.acquire(); } catch (e) { App.Diag.swallow('reading_playback.startReading.acquire', e); }
                App.UI.updateDisplay();
                return;
            }

            // 수동 답보기 버튼 표시
            document.getElementById('manualAnswerBtn').style.display = 'block';
            
            // 🔆 화면 꺼짐 방지
            try { App.Engine.WakeLock.acquire(); } catch (e) { App.Diag.swallow('reading_playback.startReading.acquire2', e); }
            
            runReadingMobile();
        }
        
        // 답 → 다음 문장의 문제. 답보는시간 타이머와 수동 next()가 같이 쓴다(타이머 정리는 호출부 몫).
        function advance() {
            App.Reading.readingStep = 0;
            App.State.setCurrentIndex(App.State.getCurrentIndex() + 1);
            App.UI.logStudy(1);
            runReadingMobile();
        }

        // 수동 입구는 값을 바꾸기 전에 예전 타이머·발음을 지운다 — 안 그러면 예전 생각시간/답보는시간 타이머가
        // 나중에 또 터져 영어 TTS가 한 번 더 나오거나 문장이 두 칸 넘어간다.
        function cancelPending() {
            App.Timers.clearAll();
            try { speechSynthesis.cancel(); } catch (e) { App.Diag.swallow('reading_playback.cancelPending', e); }
        }

        // 문제 → 답 (답보기 버튼·Enter). 재생 중 && 문제 단계일 때만 — 연타로 단계를 건너뛰지 않게.
        function reveal() {
            if (!App.State.getIsRunning() || App.Reading.readingStep !== 0) return;
            cancelPending();
            App.Reading.readingStep = 1;
            runReadingMobile();
        }

        // 답 → 다음 문장 (Enter). 수동모드(0초)의 유일한 진행 수단.
        function next() {
            if (!App.State.getIsRunning() || App.Reading.readingStep !== 1) return;
            cancelPending();
            advance();
        }

        // 재생 중 ◀/▶ 뒤 새 위치의 문제부터 다시 시작. 타이머·발음 정리는 호출부(engine_nav)가 이미 했다.
        function restart() {
            App.Reading.readingStep = 0;
            runReadingMobile();
        }

        // 정지(stopApp): 독해 재생 중이 아님을 뜻하는 undefined로 되돌린다.
        function reset() { App.Reading.readingStep = undefined; }

        // 👁️ 독해/영작 모드 메인 진행 루프 (문제 표시 -> 대기 -> 답 표시 -> 대기 -> 다음)
        function runReadingMobile() {
            if (!App.State.getIsRunning() || App.State.getCurrentIndex() >= App.State.getCurrentPool().length) {
                // 여기 도달하는 건 항상 풀을 끝까지 다 돈 경우다(일시정지는 위/아래
                // setTimeout 콜백들이 미리 걸러냄) — 이때 currentIndex를 0으로
                // 되돌려야, 다음 startReading()에서 곧바로 이 조건에 다시 걸려
                // 화면이 안 바뀌는 걸 막는다.
                if (App.State.getCurrentIndex() >= App.State.getCurrentPool().length) {
                    App.State.setCurrentIndex(0);
                }
                App.Engine.stopApp();
                App.Engine.completeStudyRound();   // 분할 라운드였으면 다음 라운드로
                return;
            }

            // ✍️ 타이핑 연습 모드는 자동 타이머 없이 수동으로만 진행되므로
            // (startReading에서 이미 이 루프를 호출하지 않지만) 안전 가드로 한 번 더 방어.
            const _readingModeGuard = App.State.getSetting('readingMode');
            if (_readingModeGuard === 'kor-eng-type') {
                App.UI.updateDisplay();
                return;
            }

            App.UI.updateDisplay();
            
            const readingMode = App.State.getSetting('readingMode');
            // getReadingTimeValue()는 "직접입력" 선택 시 옆 숫자칸 값을, 아니면
            // select 옵션값을 반환한다.
            const thinkTime = getReadingTimeValue('thinkTime') * 1000;
            const answerTime = getReadingTimeValue('answerTime') * 1000; // 설정값 사용

            // 🔊 영어 문장 TTS 읽기
            // eng-kor(독해): step=0 에서 영어(word) 표시 → TTS 읽기
            // kor-eng(영작): step=1 에서 영어(word) 표시 → TTS 읽기
            // readingAutoSpeak(독해/영작 전용, 깜박이 autoSpeak와는 별개)이 꺼져
            // 있으면 TTS를 재생하지 않는다.
            const curItem = App.State.getCurrentPool()[App.State.getCurrentIndex()];
            const shouldSpeak =
                App.State.getSetting('readingAutoSpeak') &&
                ((readingMode === 'eng-kor' && App.Reading.readingStep === 0) ||
                 (readingMode === 'kor-eng' && App.Reading.readingStep === 1));

            if (shouldSpeak && curItem && curItem.word) {
                App.TTS.speakWordWithCallback(curItem.word, null);
            }

            // ⚠️ 생각시간/답보는시간을 0으로 설정하면 "수동모드"다 — 회화 모드의
            // waitTime===0(수동, Enter로 넘김) 관례와 동일하게, 여기서는 타이머를 걸지
            // 않고 화면만 표시한 채 대기한다. 다음 단계로의 진행은 사용자가 Enter를
            // 눌러 handleReadingEnterKey(ui_keyboard.js)가 호출하는 reveal()/next()가 담당한다.
            if (App.Reading.readingStep === 0) {
                // 문제 표시
                if (thinkTime > 0) {
                    App.Timers.setTimeout(() => {
                        if (!App.State.getIsRunning()) return;
                        App.Reading.readingStep = 1;
                        runReadingMobile();
                    }, thinkTime);
                }
            } else {
                // 답 표시 (설정된 시간)
                if (answerTime > 0) {
                    App.Timers.setTimeout(() => {
                        if (!App.State.getIsRunning()) return;
                        advance();
                    }, answerTime);
                }
            }
        }

// ═════════════════════════════════════════════════════════
// ✍️/📖 영작·독해모드 - 타이핑 연습
//   - 영작(kor-eng, 기본값): 해석을 보고 영어를 타이핑 → "원문보기"로 영어 원문과 대조
//   - 독해(eng-kor): 영어를 보고 해석을 타이핑 → "해석보기"로 한글 해석과 대조
// 채점/판정 없음. readingStep(자동재생 타이머용 플래그)과 별개로 문항별 "정답을 이미 봤는지"는
// App.Reading.typingRevealed로 관리한다. 버벅임(S키) 카운트는 방향별로 typingStuckCount(영작) /
// readingStuckCount(독해)에 완전히 분리 저장되고, 필터 팝업의 두 체크박스도 독립이다.
// ═════════════════════════════════════════════════════════

        // 현재 타이핑 연습 방향을 반환: 'kor-eng'(영작, 기본값) 또는 'eng-kor'(독해)
        function getTypingPracticeDirection() {
            const dir = App.State.getSetting('typingPracticeDirection');
            return dir === 'eng-kor' ? 'eng-kor' : 'kor-eng';
        }
        App.Reading.getTypingPracticeDirection = getTypingPracticeDirection;

        // 현재 문항에서 "문제로 보여줄 텍스트"와 "정답(원문보기로 공개할 텍스트)"을
        // 방향에 따라 반환한다. 영작이면 문제=해석/정답=영어, 독해면 문제=영어/정답=해석.
        function getTypingPracticeTexts(item) {
            const isReadingDir = getTypingPracticeDirection() === 'eng-kor';
            return {
                prompt: item ? (isReadingDir ? item.word : App.Text.stripPosStamp(item.meaning)) : '',
                answer: item ? (isReadingDir ? App.Text.stripPosStamp(item.meaning) : item.word) : '',
                isReadingDir
            };
        }

        // 현재 문항 항목(vocabulary 원본)의 "버벅임" 카운트 필드명을 방향에 따라 반환.
        // 영작 방향은 typingStuckCount, 독해 방향은 readingStuckCount — 서로 완전히
        // 별개 필드라 한쪽에서 S키를 눌러도 다른 쪽 기록에는 영향이 없다.
        function getTypingStuckFieldName() {
            return getTypingPracticeDirection() === 'eng-kor' ? 'readingStuckCount' : 'typingStuckCount';
        }
        App.Reading.getTypingStuckFieldName = getTypingStuckFieldName;

        // 현재 카드에 해당하는 타이핑 입력창/정답보기 버튼 상태를 갱신
        function updateTypingPracticeArea(item) {
            const area = document.getElementById('typingPracticeArea');
            const input = document.getElementById('typingPracticeInput');
            const revealBtn = document.getElementById('typingPracticeRevealBtn');
            const originalRow = document.getElementById('typingPracticeOriginalRow');
            const originalBox = document.getElementById('typingPracticeOriginal');
            if (!area || !input || !revealBtn || !originalRow || !originalBox) return;

            area.style.display = 'flex';

            // currentIndex만 비교하면 필터/범위 변경으로 풀이 바뀌었는데 인덱스가
            // 우연히 같을 때 초기화를 놓친다 — 항목 자체(num)도 함께 비교한다.
            const _itemKey = item ? String(item.num) : '';
            const _cursor = App.State.getCurrentIndex() + '@' + _itemKey;
            if (App.Reading._typingPracticeCursor !== _cursor) {
                App.Reading._typingPracticeCursor = _cursor;
                App.Reading.typingRevealed = false;
                input.value = '';
            }

            const { answer, isReadingDir } = getTypingPracticeTexts(item);

            // 🔤 "문제란"(문제 + 내가 쓰는 입력창)은 해석 글자 크기를 함께 따른다.
            input.style.fontSize = (App.State.getSetting('meaningFontSize') || 34) + 'px';
            // 📖 독해 방향에서는 한글 해석을 입력하므로 안내 placeholder도 그에 맞춘다.
            input.placeholder = isReadingDir
                ? App.I18N.t('typingPracticePlaceholderReading', '여기에 해석을 입력해보세요')
                : App.I18N.t('typingPracticePlaceholderWriting', '여기에 원문을 입력해보세요');

            // 버튼/영역 라벨도 방향에 맞춰 "원문보기"/"해석보기"로 전환
            const revealLabelKr = revealBtn.querySelector('.lang-kr');
            const revealLabelEn = revealBtn.querySelector('.lang-en');
            if (revealLabelKr) revealLabelKr.textContent = isReadingDir ? '해석보기' : '원문보기';
            if (revealLabelEn) revealLabelEn.textContent = isReadingDir ? 'Show Translation' : 'Show Original';

            if (App.Reading.typingRevealed) {
                originalBox.textContent = answer || '';
                // 🔤 답란 글자 크기: 영작(정답=영어 원문)은 원문 크기, 독해(정답=한글 해석)는 해석 크기를 따른다.
                originalBox.style.fontSize = (isReadingDir ? (App.State.getSetting('meaningFontSize') || 34) : (App.State.getSetting('fontSize') || 48)) + 'px';
                originalRow.style.display = 'flex';
                revealBtn.style.display = 'none';
            } else {
                originalBox.textContent = '';
                originalRow.style.display = 'none';
                revealBtn.style.display = 'inline-block';
            }
        }

        // 🔊 원문 발음 재생 (원문보기 첫 자동재생 / 🔊 다시듣기 버튼 / Space 반복듣기가 모두 공유)
        // forcePlay=true면 readingAutoSpeak 설정과 무관하게 항상 재생한다 — 사용자가
        // 🔊 버튼이나 Space를 직접 눌러 "지금 들려달라"고 명시한 경우가 여기 해당하며,
        // 이런 명시적 요청까지 "자동 발음 끄기"로 막아버리면 오히려 불편하기 때문이다.
        // forcePlay가 없는(=원문 최초 공개 시 자동 1회 재생) 경우에만 설정을 따른다.
        function playTypingOriginalAudio(forcePlay) {
            try {
                if (!forcePlay && !App.State.getSetting('readingAutoSpeak')) return;
                const curItem = App.State.getCurrentPool()[App.State.getCurrentIndex()];
                if (curItem && curItem.word && typeof App.TTS.speakWordWithCallback === 'function') {
                    App.TTS.speakWordWithCallback(curItem.word, null);
                }
            } catch (e) { App.Diag.swallow('reading_playback.playTypingOriginalAudio.getSetting', e); }

            // 🔊 버튼에 짧은 펄스 애니메이션 (눌렀다는 시각 피드백, 반복 클릭에도 재적용되도록 리셋)
            const replayBtn = document.getElementById('typingPracticeReplayBtn');
            if (replayBtn) {
                replayBtn.classList.remove('playing');
                void replayBtn.offsetWidth; // reflow로 애니메이션 재시작 강제
                replayBtn.classList.add('playing');
            }
        }
        App.Reading.playTypingOriginalAudio = playTypingOriginalAudio;

        // 카드 영역 안 "원문보기/해석보기" 버튼 클릭 시 호출
        function revealTypingOriginal() {
            if (!App.State.getIsRunning()) return;
            const readingMode = App.State.getSetting('readingMode');
            if (readingMode !== 'kor-eng-type') return;

            App.Reading.typingRevealed = true;
            App.UI.updateDisplay();

            // 🔊 정답 최초 공개 시 자동으로 한 번 읽어준다 (다국어 자동 대응).
            // readingAutoSpeak 설정이 꺼져 있으면 이 자동 재생은 건너뛴다.
            // 영작/독해 어느 방향이든 항상 "영어 문장"을 읽어준다(발음 연습 대상은
            // 항상 영어이므로 playTypingOriginalAudio는 방향과 무관하게 curItem.word를 읽음).
            playTypingOriginalAudio(false);
        }
        App.Reading.revealTypingOriginal = revealTypingOriginal;

        // 🔊 다시듣기 버튼 / Space 반복듣기: 원문이 이미 보인 상태에서만 동작.
        // 사용자가 직접 요청한 재생이므로 readingAutoSpeak 설정과 무관하게 항상 재생한다.
        function replayTypingOriginal() {
            if (!App.State.getIsRunning()) return;
            if (!App.Reading.typingRevealed) return;
            const readingMode = App.State.getSetting('readingMode');
            if (readingMode !== 'kor-eng-type') return;

            playTypingOriginalAudio(true);
        }
        App.Reading.replayTypingOriginal = replayTypingOriginal;

        // 타이핑 연습 모드가 아닐 때 카드 영역 숨기기 (다른 모드로 전환/정지 시)
        function hideTypingPracticeArea() {
            const area = document.getElementById('typingPracticeArea');
            if (area) area.style.display = 'none';
        }

        // ⌨️ 타이핑 연습 모드 - 키보드로 다음/이전 문제 이동
        // (typingPracticeInput 안에서든 밖에서든 동일하게 동작하도록 ui_keyboard.js의
        //  전역 keydown 핸들러에서 이 함수들을 호출한다)
        function typingPracticeGoNext() {
            if (!App.State.getIsRunning()) return;
            if (App.State.getSetting('readingMode') !== 'kor-eng-type') return;
            if (typeof window.App.Engine.nextWord === 'function') window.App.Engine.nextWord();
        }
        App.Reading.typingPracticeGoNext = typingPracticeGoNext;

        function typingPracticeGoPrev() {
            if (!App.State.getIsRunning()) return;
            if (App.State.getSetting('readingMode') !== 'kor-eng-type') return;
            if (typeof window.App.Engine.prevWord === 'function') window.App.Engine.prevWord();
        }
        App.Reading.typingPracticeGoPrev = typingPracticeGoPrev;

// ✍️/📖 S키: 현재 문장 "버벅임(막힘)" 카운트 +1. 채점이 아니라 스스로 체크하는 표시.
// 5회 이상은 숫자 대신 🔴★로 통일 표시한다(별도 필터로 모아보기 위한 임계값일 뿐 카운트는 계속 누적).
// 방향에 따라 typingStuckCount(영작)/readingStuckCount(독해)에 따로 누적되어 서로 섞이지 않는다.
// num만으로 찾으면 번호가 중복될 때(파트를 합친 파일 등) 항상 첫 항목에 기록되므로, 참조 일치(currentPool은
// 보통 vocabulary와 같은 객체 참조)를 먼저 확인하고 num은 폴백으로만 쓴다.
        function _resolveVocabItem(poolItem) {
            if (!poolItem) return null;
            if (App.State.getVocabulary().indexOf(poolItem) !== -1) return poolItem;   // 참조 일치
            if (poolItem.num === undefined || poolItem.num === null) return poolItem;
            return App.State.getVocabulary().find(v => v.num === poolItem.num) || poolItem;
        }

        function typingPracticeMarkStuck() {
            if (!App.State.getIsRunning()) return;
            const readingMode = App.State.getSetting('readingMode');
            if (readingMode !== 'kor-eng-type') return;

            const currentItemInPool = App.State.getCurrentPool()[App.State.getCurrentIndex()];
            if (!currentItemInPool) return;

            // vocabulary 배열 안의 실제 항목을 찾아 갱신해야 저장(saveLocal)과 필터에 반영된다.
            const it = _resolveVocabItem(currentItemInPool);
            if (!it) return;
            const field = getTypingStuckFieldName();
            it[field] = (it[field] || 0) + 1;

            try { App.Data.saveLocal(); } catch (e) { console.warn('[typingPracticeMarkStuck] App.Data.saveLocal 실패:', e); }
            try { if (typeof App.State.clearCache === 'function') App.State.clearCache(); } catch (e) { App.Diag.swallow('reading_playback.typingPracticeMarkStuck.clearCache', e); }
            App.UI.updateDisplay();
        }
        App.Reading.typingPracticeMarkStuck = typingPracticeMarkStuck;

        // ↺ R키 / 카드 안 리셋 버튼: 현재 문장의 버벅임 카운트만 0으로 되돌린다.
        // 현재 선택된 방향의 필드(typingStuckCount/readingStuckCount)만 리셋하고
        // 다른 방향의 기록은 건드리지 않는다.
        // (전체 문장 일괄 초기화는 필터 팝업의 별도 버튼 — resetAllTypingStuckCounts)
        function typingPracticeResetStuck() {
            if (!App.State.getIsRunning()) return;
            const readingMode = App.State.getSetting('readingMode');
            if (readingMode !== 'kor-eng-type') return;

            const currentItemInPool = App.State.getCurrentPool()[App.State.getCurrentIndex()];
            if (!currentItemInPool) return;

            const it = _resolveVocabItem(currentItemInPool);
            if (!it) return;
            const field = getTypingStuckFieldName();
            if (!it[field]) return; // 이미 0이면 할 일 없음

            it[field] = 0;

            try { App.Data.saveLocal(); } catch (e) { console.warn('[typingPracticeResetStuck] App.Data.saveLocal 실패:', e); }
            try { if (typeof App.State.clearCache === 'function') App.State.clearCache(); } catch (e) { App.Diag.swallow('reading_playback.typingPracticeResetStuck.clearCache', e); }
            App.UI.updateDisplay();
        }
        App.Reading.typingPracticeResetStuck = typingPracticeResetStuck;

        // ↺ 필터 팝업의 "전체 버벅임 카운트 초기화" 버튼: 재생 중이 아니어도, 어떤
        // readingMode에서도 호출 가능(전체 vocabulary를 대상으로 하는 일괄 작업이라
        // 개별 리셋과 달리 타이핑 모드 재생 여부에 종속되지 않는다). 실수 방지를 위해 확인창을 띄운다.
        // 영작(typingStuckCount)/독해(readingStuckCount) 기록을 한 번에 모두 초기화한다
        // (개별 리셋은 방향별로 나뉘지만, 전체 초기화는 "다 지우기"라는 의도가 명확하므로
        // 굳이 방향별 버튼을 따로 두지 않고 하나로 합쳐 둔다).
        async function resetAllTypingStuckCounts() {
            if (App.State.getVocabulary().length === 0) return;

            const stuckCount = App.State.getVocabulary().filter(v => (v.typingStuckCount || 0) > 0 || (v.readingStuckCount || 0) > 0).length;
            if (stuckCount === 0) {
                App.UI.notify(App.I18N.t('typingStuckResetNone', '초기화할 버벅임 기록이 없어요.'));
                return;
            }

            const msg = App.I18N.t('typingStuckResetConfirm', '{count}개 문장의 버벅임 카운트를 모두 0으로 초기화할까요?')
                .replace('{count}', stuckCount);
            if (!(await App.UI.confirmAction(msg, { okLabel: App.I18N.pick('초기화', 'Reset') }))) return;

            App.State.getVocabulary().forEach(v => { v.typingStuckCount = 0; v.readingStuckCount = 0; });

            try { App.Data.saveLocal(); } catch (e) { console.warn('[resetAllTypingStuckCounts] App.Data.saveLocal 실패:', e); }
            try { if (typeof App.State.clearCache === 'function') App.State.clearCache(); } catch (e) { App.Diag.swallow('reading_playback.resetAllTypingStuckCounts.clearCache', e); }
            try { App.UI.updateDisplay(); } catch (e) { App.Diag.swallow('reading_playback.resetAllTypingStuckCounts.updateDisplay', e); }
        }
        App.Reading.resetAllTypingStuckCounts = resetAllTypingStuckCounts;

        App.Reading.togglePlayPause = togglePlayPause;
        App.Reading.startPlayback = startPlayback;
        App.Reading.updateReadingMode = updateReadingMode;
        App.Reading.setReadingMode = setReadingMode;
        App.Reading.startReading = startReading;
        App.Reading.runReadingMobile = runReadingMobile;
        App.Reading.reveal = reveal;
        App.Reading.next = next;
        App.Reading.restart = restart;
        App.Reading.reset = reset;
        App.Reading.getTypingPracticeTexts = getTypingPracticeTexts;
        App.Reading.updateTypingPracticeArea = updateTypingPracticeArea;
        App.Reading.hideTypingPracticeArea = hideTypingPracticeArea;

})();