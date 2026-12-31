/* =========================================================
 * UI Handlers (popup/설정 로직 + 상태 업데이트)
 * - 팝업 열기/닫기, 범위·속도·글자크기·퀴즈·필터·SRS 설정 등
 *   저위험 버튼 핸들러들이 이 파일에 있고, ui_bindings.js가
 *   이 함수들을 이벤트에 연결한다. 학습 진행/TTS 루프/PDF 핵심
 *   로직 같은 복잡한 흐름은 이 파일이 아닌 다른 엔진 파일에 있음.
 * - 이 파일의 핸들러는 전역이 아니라 파일 끝의 Object.assign(App.UI, {...})로
 *   App.UI에만 노출된다(ui_bindings.js / index.html data-* 디스패치가 App.UI를 찾는다).
 * ========================================================= */

(function () {
'use strict';
        function showRangePopup() {
            // 분할 라운드가 켜진 퀴즈에서는 범위가 라운드로 자동 정해지므로 직접 못 바꾸게 하고, 위치를 바꿀 설정 팝업으로 안내한다.
            if (App.SplitRounds.isOn() && App.State.getCurrentMode() === 'quiz') {
                const msg = App.I18N.bundle().splitLockedRange || 'The range is automatic during split rounds. Change the start position in Quiz Settings';
                if (App.UI.showToast) App.UI.showToast(msg, 3500); else App.UI.notify(msg);
                showQuizSettingsPopup();
                return;
            }
            uiUpdateStudyRound();
            App.UI.uiShowPopup('rangePopup');
        }

        function showSpeedPopup() {
            App.UI.uiShowPopup('speedPopup');
        }

        function showSizePopup() {
            // ✍️ 타이핑 연습 모드일 때만 "원문=답 / 해석=문제·입력창" 힌트를 보여준다.
            // (일반 깜박이 모드에서는 그냥 원문/해석이라 힌트가 오히려 헷갈릴 수 있어 숨김)
            try {
                const isTypingMode = App.State.getSetting('readingMode') === 'kor-eng-type';
                const wordHint = document.getElementById('wordFontSizeHint');
                const meaningHint = document.getElementById('meaningFontSizeHint');
                if (wordHint) wordHint.style.display = isTypingMode ? 'inline' : 'none';
                if (meaningHint) meaningHint.style.display = isTypingMode ? 'inline' : 'none';
            } catch (e) { App.Diag.swallow('ui_handlers.showSizePopup.getElementById', e); }
            App.UI.uiShowPopup('sizePopup');
        }

        function showReadingPopup() {
            // 🔊 팝업을 열 때마다 소리 체크박스를 실제 설정값과 맞춰준다(방어적 동기화).
            try {
                const checkbox = document.getElementById('filterReadingAutoSpeak');
                if (checkbox) checkbox.classList.toggle('checked', !!App.State.getSetting('readingAutoSpeak'));
            } catch (e) { App.Diag.swallow('ui_handlers.showReadingPopup.getElementById', e); }
            App.UI.uiShowPopup('readingPopup');
        }

        function showQuizSettingsPopup() {
            uiUpdateQuizTarget();   // 저장값이 기본값(90)이면 복원 경로를 안 타서 칸이 비어 있다
            uiUpdateSplit();
            App.UI.uiShowPopup('quizSettingsPopup');
        }

        function showFilterPopup() {
            App.UI.uiShowPopup('filterPopup');
        }

        function showSRSSettingsPopup() {
            // updateStats()가 대시보드 숫자(틀린/확인할/새 단어 — #mobileSrsDashWordCount 등)를 갱신한다.
            // 이 팝업을 열 때 호출해주지 않으면 마지막으로 updateStats()가 실행됐던
            // 시점(퀴즈 종료, 통계 모달 열기 등)의 값이 그대로 남아 실제 범위/복습
            // 대상 수와 다르게 표시될 수 있다.
            if (typeof App.UI.updateStats === 'function') App.UI.updateStats();
            App.UI.uiShowPopup('srsSettingsPopup');
        }

        function showDialogSettingsPopup() {
            App.UI.uiShowPopup('dialogSettingsPopup');
        }

        // 📜 회화 "문장 이동" 팝업 — 열 때마다 목록을 새로 그려서 지금 줄(currentIndex)
        // 하이라이트가 항상 최신 상태이게 한다(js/dialog_review.js의 renderDialogJumpList).
        function showDialogJumpPopup() {
            const searchInput = document.getElementById('dialogJumpSearchInput');
            if (searchInput) searchInput.value = '';
            try { App.UI.renderDialogJumpList(); } catch (e) { console.warn('[ui_handlers.js]', e); }
            App.UI.uiShowPopup('dialogJumpPopup');
        }

        function showTTSSettingsPopup() {
            // 모바일은 로드 직후 음성 목록이 비어 있을 수 있어 팝업을 열 때 한 번 더 조회한다.
            // refreshVoiceListIfEmpty는 js/tts_voices.js가 App.TTS에 붙인다.
            try { if (typeof App.TTS.refreshVoiceListIfEmpty === 'function') App.TTS.refreshVoiceListIfEmpty(); } catch (e) { console.warn('[ui_handlers.js]', e); }
            App.UI.uiShowPopup('ttsSettingsPopup');
        }

        function showMenu() {
            App.UI.uiShowPopup('menuPopup');
            try { renderSavedListsUI(); } catch (e) { console.warn('[ui_handlers.js]', e); }
        }

        function closePopup(id) {
            App.UI.uiHidePopup(id);
        }

        function closeModal(id) {
            App.UI.uiHidePopup(id);
        }

        // ── 범위 설정 ──
        function setRange(start, end, btn) {
            document.getElementById('startIdx').value = start;
            document.getElementById('endIdx').value = end;
            document.querySelectorAll('#rangePopup .option-btn').forEach(btn => btn.classList.remove('active'));
            if (btn && btn.classList) { btn.classList.add('active'); }
        }

        function setRangeAll(btn) {
            // "전체" 범위는 vocabulary.length(개수)가 아니라 실제 로드된 단어들의
            // num 최솟값~최댓값을 써야 한다(시작번호가 501처럼 1이 아니면 개수 기준
            // 범위와 실제 num이 어긋난다).
            const { min: minLoadedNum, max: maxLoadedNum } = App.Env.loadedNumRange(App.State.getVocabulary());
            document.getElementById('startIdx').value = minLoadedNum;
            document.getElementById('endIdx').value = maxLoadedNum;
            document.querySelectorAll('#rangePopup .option-btn').forEach(btn => btn.classList.remove('active'));
            if (btn && btn.classList) { btn.classList.add('active'); }
        }

        function applyRange() {
            const startEl = document.getElementById('startIdx');
            const endEl = document.getElementById('endIdx');
            const start = parseInt(startEl.value, 10);
            const end = parseInt(endEl.value, 10);

            // 시작/끝이 비었거나(NaN) 1보다 작거나 시작>끝이면 미리 걸러 안내한다
            // (안 그러면 필터가 조용히 빈 결과를 내 원인을 알기 어렵다) — 팝업은
            // 안 닫아 그 자리에서 수정 가능.
            const _t = App.I18N.bundle();
            if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || start > end) {
                App.UI.notify(_t.invalidRange || '범위를 다시 확인해 주세요 (시작 번호는 1 이상, 끝 번호보다 작거나 같아야 합니다)');
                return;
            }

            // core/js/srs_common.js·quiz_pool_common.js·quiz_engine_common.js는 이 값을
            // App.State에서만 읽는다(js/app_state.js 참고, DOM 입력칸은 안 읽음) — 그래서
            // 입력칸만 바꾸지 말고 상태에도 반드시 반영한다.
            App.Settings.set('startIdx', start);
            App.Settings.set('endIdx', end);

            App.UI.uiUpdateRangeLabels(start, end);
            closePopup('rangePopup');
            _onPoolConditionChanged();
        }

        // 범위·필터가 바뀌면 지금 재생 목록은 옛 조건 그대로라, 계속 돌리면 옛 범위를 한 바퀴 더 돈다.
        // 재생 중이면 멈추고, 다음 ▶부터 새 조건의 처음으로 시작한다(js/engine_run.js resetStudyShuffleAnchor).
        function _onPoolConditionChanged() {
            const stop = App.State.getIsRunning() && App.State.getCurrentMode() !== 'dialog';
            if (stop) App.Engine.stopApp();
            if (typeof window.App.Engine.resetStudyShuffleAnchor === 'function') window.App.Engine.resetStudyShuffleAnchor();
            if (!App.State.getIsRunning()) App.UI.updateDisplay();
            if (stop && App.UI.showToast) App.UI.showToast(App.I18N.pick('목록 조건이 바뀌어 멈췄어요. ▶를 누르면 새 목록으로 시작해요', 'The list changed, so playback stopped. Press ▶ to start the new list'), 3500);
        }

        // ── 속도 설정 ──
        // 빠름(1)/보통(2)/느림(3) 버튼값이 아니면(직접입력 5초 등) "느림" 같은 애매한 라벨 대신
        // 실제 초 수를 보여준다. 언어 전환 때 라벨을 다시 쓰는 mobile_i18n_apply도 이 함수를 쓴다.
        function speedLabel(speed) {
            const _t = App.I18N.bundle();
            if (speed === 1.0) return (_t.fast || '빠름');
            if (speed === 2.0) return (_t.normal || '보통');
            if (speed === 3.0) return (_t.slow || '느림');
            const secLabel = (speed % 1 === 0) ? String(speed) : speed.toFixed(1);
            return App.I18N.pick(secLabel + '초', secLabel + 's');
        }

        function setSpeed(speed) {
            App.Settings.set('speed', speed);
            document.getElementById('speedText').textContent = speedLabel(speed);
            // 모든 버튼 비활성화
            document.getElementById('speedFast').classList.remove('active');
            document.getElementById('speedNormal').classList.remove('active');
            document.getElementById('speedSlow').classList.remove('active');
            // 선택된 버튼만 활성화 (버튼 3종에 해당하지 않는 직접입력 값이면 셋 다 비활성 상태로 둔다)
            if (speed === 1.0) {
                document.getElementById('speedFast').classList.add('active');
            } else if (speed === 2.0) {
                document.getElementById('speedNormal').classList.add('active');
            } else if (speed === 3.0) {
                document.getElementById('speedSlow').classList.add('active');
            }
            closePopup('speedPopup');
        }

        // 속도 직접입력 적용 (#speedCustomInput 값 사용)
        function setSpeedCustom() {
            const input = document.getElementById('speedCustomInput');
            if (!input) return;
            const raw = parseFloat(input.value);
            // 0.5~60초 범위로만 허용 (0초 이하는 무의미, 과도하게 큰 값은 실수 방지)
            if (!isFinite(raw) || raw < 0.5 || raw > 60) {
                input.focus();
                return;
            }
            setSpeed(raw);
            input.value = '';
        }

        // ── 크기 설정 ──
        function updateFontSize(size) {
            App.Settings.set('fontSize', parseInt(size));
            App.UI.uiUpdateFontSize(size);
            // 타이핑 연습 모드에서는 cardWord가 원문이 아니라 해석을 보여주고 있으므로,
            // uiUpdateFontSize()가 방금 cardWord에 적용한 원문 크기를 updateDisplay()로
            // 다시 정리해 올바른(해석) 크기로 되돌린다. 다른 모드에서는 값이 같아 무해하다.
            try { App.UI.updateDisplay(); } catch (e) { App.Diag.swallow('ui_handlers.updateFontSize.updateDisplay', e); }
        }

        // ✍️ 해석(cardMeaning) 전용 글자 크기 — 원문과 독립적으로 조절
        function updateMeaningFontSize(size) {
            App.Settings.set('meaningFontSize', parseInt(size));
            App.UI.uiUpdateMeaningFontSize(size);
            try { App.UI.updateDisplay(); } catch (e) { App.Diag.swallow('ui_handlers.updateMeaningFontSize.updateDisplay', e); }
        }

        // 🔤 원문(cardWord) 글자 굵기 — 500(가늘게)/600(보통)/700(굵게) 3단계.
        function setWordFontWeight(weight) {
            const w = parseInt(weight);
            App.Settings.set('wordFontWeight', w);
            App.UI.uiUpdateWordFontWeight(w);
            // 모든 버튼 비활성화
            document.getElementById('weightLight').classList.remove('active');
            document.getElementById('weightNormal').classList.remove('active');
            document.getElementById('weightBold').classList.remove('active');
            // 선택된 버튼만 활성화
            if (w === 500) document.getElementById('weightLight').classList.add('active');
            else if (w === 600) document.getElementById('weightNormal').classList.add('active');
            else if (w === 700) document.getElementById('weightBold').classList.add('active');
        }

        // ── 퀴즈 설정 ──
        function adjustQuizCount(delta) {
            if (App.SplitRounds.isOn()) {
                const msg = App.I18N.bundle().splitLockedCount || 'The question count follows the round size during split rounds';
                if (App.UI.showToast) App.UI.showToast(msg, 3000); else App.UI.notify(msg);
                return;
            }
            const maxCount = App.State.getVocabulary().length > 0 ? App.State.getVocabulary().length : 100;
            // 하한 5는 리스트가 5개 미만이면 리스트 길이까지만 — 안 그러면 3개짜리 리스트도 문제 수가 5로 맞춰진다.
            const newCount = Math.max(Math.min(5, maxCount), Math.min(maxCount, App.State.getSetting('quizCount') + delta));
            App.Settings.set('quizCount', newCount);
            App.UI.uiUpdateQuizCountLabel(newCount);
        }

        function setQuizDelay(delay) {
            App.Settings.set('quizDelay', delay);
            // 모든 버튼 비활성화
            document.getElementById('delayFast').classList.remove('active');
            document.getElementById('delayNormal').classList.remove('active');
            document.getElementById('delaySlow').classList.remove('active');
            // 선택된 버튼만 활성화
            if (delay === 0.5) {
                document.getElementById('delayFast').classList.add('active');
            } else if (delay === 1.0) {
                document.getElementById('delayNormal').classList.add('active');
            } else if (delay === 1.5) {
                document.getElementById('delaySlow').classList.add('active');
            }
        }

        // 🃏 깜박이 카드 공개 방식(off/wordFirst/meaningFirst/mixed) 설정.
        // 실제 지연 공개 로직은 js/render_stats.js의 updateDisplay()가 담당한다.
        function setStudyRevealMode(mode) {
            App.Settings.set('studyRevealMode', mode);
            ['studyRevealOff', 'studyRevealWordFirst', 'studyRevealMeaningFirst', 'studyRevealMixed'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.classList.remove('active');
            });
            const idMap = { off: 'studyRevealOff', wordFirst: 'studyRevealWordFirst', meaningFirst: 'studyRevealMeaningFirst', mixed: 'studyRevealMixed' };
            const activeEl = document.getElementById(idMap[mode] || 'studyRevealOff');
            if (activeEl) activeEl.classList.add('active');
            // 카드가 바뀌지 않아도 방식이 바뀌면 화면에 바로 반영되어야 한다.
            if (typeof App.UI.updateDisplay === 'function') App.UI.updateDisplay();
        }

        // 🃏 깜박이 자동 읽기(word/derivative/example/both). 다음 카드부터 적용된다(js/engine_run.js playNext).
        function setStudyAutoRead(mode) {
            const idMap = { word: 'studyAutoReadWord', derivative: 'studyAutoReadDerivative', example: 'studyAutoReadExample', both: 'studyAutoReadBoth' };
            if (!idMap[mode]) mode = 'word';
            App.Settings.set('studyAutoRead', mode);
            Object.keys(idMap).forEach(k => {
                const el = document.getElementById(idMap[k]);
                if (el) el.classList.toggle('active', k === mode);
            });
        }

        function setQuizDirection(direction) {
            App.Settings.set('quizDirection', direction);
            // 모든 버튼 비활성화
            document.getElementById('dirEngToKor').classList.remove('active');
            document.getElementById('dirKorToEng').classList.remove('active');
            document.getElementById('dirMixed').classList.remove('active');
            // 선택된 버튼만 활성화
            if (direction === 'wordToMeaning') {
                document.getElementById('dirEngToKor').classList.add('active');
            } else if (direction === 'meaningToWord') {
                document.getElementById('dirKorToEng').classList.add('active');
            } else if (direction === 'mixed') {
                document.getElementById('dirMixed').classList.add('active');
            }
        }

        // 퀴즈 답 방식(객관식/주관식/OX)과, 주관식일 때만 의미 있는 "뜻이 여러 개일 때" 기준.
        // 값들은 core/js/quiz_engine_common.js가 다음 문제를 그릴 때 읽는다.
        function setQuizAnswerMode(mode) {
            let m = (mode === 'typing' || mode === 'ox') ? mode : 'choice';
            App.Settings.set('quizAnswerMode', m);
            ['choice', 'typing', 'ox'].forEach(function (k) {
                const btn = document.getElementById('answerMode' + k.charAt(0).toUpperCase() + k.slice(1));
                if (btn) btn.classList.toggle('active', m === k);
            });
            const multiGroup = document.getElementById('quizMultiMeaningGroup');
            if (multiGroup) multiGroup.style.display = (m === 'typing') ? '' : 'none';
            const oxGroup = document.getElementById('quizOxGroup');
            if (oxGroup) oxGroup.style.display = (m === 'ox') ? '' : 'none';
            const targetGroup = document.getElementById('quizTargetGroup');
            if (targetGroup) targetGroup.style.display = (m === 'typing') ? 'none' : '';   // 주관식은 시계가 없어 비교 대상이 아니다
            uiUpdateOx();
            uiUpdateQuizTarget();
        }

        // OX 설정 표시(프리셋 선택, 직접 입력 칸, 제한시간·오답 표시 시간 값)를 저장값에 맞춘다.
        function uiUpdateOx() {
            const ratio = App.State.getSetting('oxFakeRatio');
            [25, 50, 75].forEach(function (r) {
                const b = document.getElementById('oxFake' + r);
                if (b) b.classList.toggle('active', ratio === r);
            });
            const custom = document.getElementById('oxFakeCustom');
            if (custom && document.activeElement !== custom) custom.value = [25, 50, 75].includes(ratio) ? '' : ratio;
            const t = document.getElementById('oxTimeLimitValue');
            if (t) t.textContent = App.State.getSetting('oxTimeLimit');
            const w = document.getElementById('oxWrongSecValue');
            if (w) w.textContent = App.State.getSetting('oxWrongSec');
        }

        // 목표 정답률 입력칸을 저장값에 맞춘다(입력 중인 칸은 건드리지 않는다).
        function uiUpdateQuizTarget() {
            const input = document.getElementById('quizTargetRate');
            if (input && document.activeElement !== input) input.value = App.State.getSetting('quizTargetRate');
        }

        // 분할 라운드 설정 표시(켜짐 체크, 이 리스트의 라운드 크기·다음 시작 위치, 이번 라운드 안내)를 저장값에 맞춘다.
        function uiUpdateSplit() {
            const SR = App.SplitRounds;
            const on = SR.isOn();
            const box = document.getElementById('quizSplitOn');
            if (box) box.classList.toggle('checked', on);
            const revBox = document.getElementById('quizSplitReverse');
            if (revBox) revBox.classList.toggle('checked', SR.isReverse());
            const st = SR.getState(App.State.getCurrentFileName());
            const sizeEl = document.getElementById('splitRoundSize');
            const posEl = document.getElementById('splitRoundPos');
            const round = SR.currentRound();
            if (sizeEl && document.activeElement !== sizeEl) sizeEl.value = st.r;
            // 거꾸로 위치가 비어 있으면(맨 뒤) currentRound가 채워 저장한 값을 보여 준다. 꺼져 있어 라운드가 없으면 저장값 그대로.
            if (posEl && document.activeElement !== posEl) posEl.value = SR.isReverse() ? ((round && round.pos) || st.rpos || '') : st.pos;
            const info = document.getElementById('splitRoundInfo');
            if (info) {
                const _t = App.I18N.bundle();
                const fill = (s, vars) => Object.keys(vars).reduce((acc, k) => acc.split('{' + k + '}').join(vars[k]), s);
                info.textContent = round
                    ? fill(_t.splitInfo || 'Current round {start}-{end} ({count} Q) · lap {lap}', { start: round.start, end: round.end, count: round.count, lap: round.laps + 1 })
                    : (_t.splitInfoOff || 'Turn on to see the current round here');
            }
        }

        // 켜짐·크기·위치가 바뀌면 이번 라운드를 범위·문제 수에 반영한다(퀴즈 모드일 때만 — 다른 모드의 범위는 건드리지 않는다).
        function syncSplitRound() {
            if (App.SplitRounds.isOn()) {
                if (App.State.getCurrentMode() === 'quiz') App.SplitRounds.prepareRound();
            } else {
                // 끄면 칩을 실제 범위·문제 수 설정에 되돌린다(라운드 끝에서 칩만 다음 라운드로 바뀌어 있을 수 있다).
                App.UI.uiUpdateRangeLabels(App.State.getSetting('startIdx'), App.State.getSetting('endIdx'));
                App.UI.uiUpdateQuizCountLabel(App.State.getSetting('quizCount'));
            }
            uiUpdateSplit();
        }

        function setSplitRoundSize(value) {
            const name = App.State.getCurrentFileName();
            const st = App.SplitRounds.getState(name);
            App.SplitRounds.setState(name, { r: App.SplitRounds.clampR(value), pos: st.pos, laps: st.laps });
            syncSplitRound();
        }

        function setSplitRoundPos(value) {
            const n = Math.floor(Number(value));
            if (!Number.isFinite(n)) { uiUpdateSplit(); return; }
            const name = App.State.getCurrentFileName();
            const st = App.SplitRounds.getState(name);
            App.SplitRounds.setState(name, App.SplitRounds.isReverse()
                ? { r: st.r, pos: st.pos, rpos: Math.max(1, n), laps: st.laps }
                : { r: st.r, pos: Math.max(1, n), laps: st.laps });
            syncSplitRound();
        }

        // 깜박이 분할 라운드 표시(범위 팝업). 깜박이 모드에서만 보이고, 켜져 있으면 범위가 자동이라 손으로 고르는 칸·적용 버튼은 감춘다.
        function uiUpdateStudyRound() {
            const SR = App.StudyRounds;
            const study = App.State.getCurrentMode() === 'study';
            const auto = study && SR.isOn();
            const show = (id, v) => { const el = document.getElementById(id); if (el) el.style.display = v ? '' : 'none'; };
            show('studyRoundGroup', study);
            show('rangeManualGroup', !auto);
            show('btnApply1', !auto);
            const onBox = document.getElementById('studyRoundOnBox');
            if (onBox) onBox.classList.toggle('checked', SR.isOn());
            const revBox = document.getElementById('studyRoundRevBox');
            if (revBox) revBox.classList.toggle('checked', SR.isReverse());
            const st = SR.getState(App.State.getCurrentFileName());
            const round = SR.currentRound();
            const sizeEl = document.getElementById('studyRoundSize');
            const posEl = document.getElementById('studyRoundPos');
            if (sizeEl && document.activeElement !== sizeEl) sizeEl.value = st.r;
            if (posEl && document.activeElement !== posEl) posEl.value = SR.isReverse() ? ((round && round.pos) || st.rpos || '') : st.pos;
            const info = document.getElementById('studyRoundInfo');
            if (info) info.textContent = round
                ? App.I18N.t('studyRoundInfo', '이번 라운드 {start}-{end} ({count}개) · {lap}바퀴째', { start: round.start, end: round.end, count: round.count, lap: round.laps + 1 })
                : App.I18N.t('splitInfoOff', '켜면 이번 라운드가 여기에 보입니다');
        }

        // 깜박이 모드면 이번 라운드를 범위에 반영한다(다른 모드의 범위는 건드리지 않는다). 끄면 칩을 실제 범위 설정에 되돌린다.
        function syncStudyRound() {
            if (App.StudyRounds.isOn()) {
                if (App.State.getCurrentMode() === 'study') App.StudyRounds.prepareRound();
            } else if (App.State.getCurrentMode() === 'study') {
                App.UI.uiUpdateRangeLabels(App.State.getSetting('startIdx'), App.State.getSetting('endIdx'));
            }
            uiUpdateStudyRound();
        }

        // 켜짐·방향·크기·위치를 바꾸면 보던 풀은 이번 라운드가 아니므로 범위를 바꿨을 때처럼 새로 잡게 한다.
        function _studyRoundChanged() {
            syncStudyRound();
            if (App.State.getCurrentMode() === 'study') _onPoolConditionChanged();
        }

        function toggleStudyRound(which) {
            App.Settings.toggle(which === 'reverse' ? 'studyRoundReverse' : 'studyRoundOn');
            _studyRoundChanged();
        }

        function setStudyRoundSize(value) {
            const name = App.State.getCurrentFileName();
            const st = App.StudyRounds.getState(name);
            App.StudyRounds.setState(name, { r: App.StudyRounds.clampR(value), pos: st.pos, laps: st.laps });
            _studyRoundChanged();
        }

        function setStudyRoundPos(value) {
            const n = Math.floor(Number(value));
            if (!Number.isFinite(n)) { uiUpdateStudyRound(); return; }
            const name = App.State.getCurrentFileName();
            const st = App.StudyRounds.getState(name);
            App.StudyRounds.setState(name, App.StudyRounds.isReverse()
                ? { r: st.r, pos: st.pos, rpos: Math.max(1, n), laps: st.laps }
                : { r: st.r, pos: Math.max(1, n), laps: st.laps });
            _studyRoundChanged();
        }

        // 목표 정답률은 10~100%로 맞춰 저장(−/+ 버튼은 5% 단위).
        function setQuizTargetRate(value) {
            App.Settings.set('quizTargetRate', App.QuizRecords.clampTarget(value));
            uiUpdateQuizTarget();
        }

        function adjustQuizTarget(delta) {
            const cur = Number(App.State.getSetting('quizTargetRate')) || App.QuizRecords.TARGET_DEFAULT;
            setQuizTargetRate(cur + delta);
        }

        function setOxFakeRatio(value) {
            const n = Math.round(Number(value));
            if (!Number.isFinite(n)) { uiUpdateOx(); return; }
            App.Settings.set('oxFakeRatio', Math.max(10, Math.min(90, n)));
            uiUpdateOx();
        }

        // 제한시간은 1초 단위(0~30, 0=끔), 오답 표시 시간은 0.5초 단위(0.5~5).
        function adjustOx(key, delta) {
            const cur = Number(App.State.getSetting(key)) || 0;
            const next = key === 'oxTimeLimit'
                ? Math.max(0, Math.min(30, Math.round(cur + delta)))
                : Math.max(0.5, Math.min(5, Math.round((cur + delta) * 10) / 10));
            App.Settings.set(key, next);
            uiUpdateOx();
        }

        function setQuizMultiMeaning(value) {
            const v = (value === 'all') ? 'all' : 'first';
            App.Settings.set('quizMultiMeaning', v);
            const firstBtn = document.getElementById('multiMeaningFirst');
            const allBtn = document.getElementById('multiMeaningAll');
            if (firstBtn) firstBtn.classList.toggle('active', v === 'first');
            if (allBtn) allBtn.classList.toggle('active', v === 'all');
        }

        function toggleQuizSetting(type) {
            if (type === 'hint') {
                App.Settings.toggle('quizHint');
                document.getElementById('quizHint').classList.toggle('checked');
            } else if (type === 'elapsed') {
                App.Settings.toggle('quizShowElapsed');
                document.getElementById('quizShowElapsed').classList.toggle('checked');
            } else if (type === 'shuffle') {
                App.Settings.toggle('quizShuffle');
                document.getElementById('quizShuffle').classList.toggle('checked');
            } else if (type === 'splitRound') {
                const on = App.Settings.toggle('splitRoundOn');
                document.getElementById('quizSplitOn').classList.toggle('checked', !!on);
                syncSplitRound();
            } else if (type === 'splitReverse') {
                App.Settings.toggle('splitRoundReverse');
                syncSplitRound();
            } else if (type === 'wrongRevive') {
                App.Settings.toggle('wrongRevive');
                document.getElementById('quizWrongRevive').classList.toggle('checked');
                App.State.clearCache();
            }
        }

        // 필터 토글
        function toggleFilter(type) {
            const newValue = App.Settings.toggle(type);
            const checkbox = document.getElementById('filter' + type.charAt(0).toUpperCase() + type.slice(1));
            // 인자 없는 classList.toggle('checked')는 DOM 현재 상태를 반전시킬
            // 뿐이라 이미 값이 어긋나 있으면 여전히 틀릴 수 있다 — 두 번째 인자로
            // 목표 상태(newValue)를 명시해 항상 실제 값과 일치시킨다.
            if (checkbox) checkbox.classList.toggle('checked', !!newValue);

            // 필터가 바뀌면 캐시 클리어
            if (['unmem', 'star', 'safe', 'wrongOnly', 'memOnly', 'memExclude', 'typingStuck', 'readingStuck'].includes(type)) {
                App.State.clearCache();
                _onPoolConditionChanged();
                return;
            }

            if (!App.State.getIsRunning()) App.UI.updateDisplay();
        }

        // 품사별 모아 보기(칩 4개, 라디오처럼 하나만). 켜 둔 칩을 다시 누르면 전체로 돌아간다.
        // 풀 조건이 바뀌는 것이라 다른 필터와 같이 캐시를 비우고 재생 중이면 멈춘다.
        function syncPosChips() {
            const cur = App.Settings.get('posFilter') || 'all';
            document.querySelectorAll('[data-bind="pos-filter"]').forEach(chip => {
                const box = chip.querySelector('.checkbox');
                if (box) box.classList.toggle('checked', chip.dataset.pos === cur);
            });
        }
        function togglePosFilter(pos) {
            const cur = App.Settings.get('posFilter') || 'all';
            const v = (['noun', 'verb', 'adj', 'adv'].includes(pos) && cur !== pos) ? pos : 'all';
            App.Settings.set('posFilter', v);
            syncPosChips();
            App.State.clearCache();
            _onPoolConditionChanged();
        }

        // ── 저장된 리스트 관리 (저장 / 목록표시 / 로드 / 삭제) ──

        // 현재 로드된 단어장을 "내 리스트"로 저장한다.
        // 저장 이름을 직접 입력/수정할 수 있는 프롬프트를 띄운다.
        // 기본값은 업로드했던 원본 파일명이지만, 여기서 이름을
        // 바꾸면 "영작독해용"/"회화용"처럼 서로 다른 항목으로 따로 저장·관리할
        // 수 있다. 이미 같은 이름이 저장돼 있으면 "덮어쓸지" 먼저 확인해
        // 모르고 이전 자료를 지워버리는 사고를 막는다.
        async function saveCurrentListUI() {
            // 회화 모드는 currentFileName이 아니라 dialogFileName을 쓴다.
            const isDialogMode = (App.State.getCurrentMode() === 'dialog');
            const fileName = isDialogMode
                ? App.State.getDialogFileName()
                : App.State.getCurrentFileName();
            if (!fileName) {
                App.UI.notify(App.I18N.t('noListToSave', '저장할 리스트가 없습니다'));
                return;
            }

            const _t = App.I18N.bundle();
            const promptMsg = _t.saveListNamePrompt || '저장할 이름을 입력하세요 (다른 이름으로 저장하려면 수정):';
            const input = await App.UI.askText({ title: App.I18N.pick('리스트 저장', 'Save list'), message: promptMsg, defaultValue: fileName });
            if (input === null) return; // 취소

            const saveName = input.trim();
            if (!saveName) {
                App.UI.notify(_t.saveListNameEmpty || '이름을 입력해야 저장할 수 있어요.');
                return;
            }

            // 이미 같은 이름의 저장 항목이 있으면 덮어쓰기 여부를 먼저 확인
            const existingLists = App.Data.getSavedLists();
            const isDuplicate = existingLists.some(l => l.fileName === saveName);
            if (isDuplicate) {
                const overwriteMsg = (_t.saveListOverwriteConfirm || '"{name}" 이름으로 이미 저장된 리스트가 있어요. 덮어쓸까요?')
                    .replace('{name}', saveName);
                if (!(await App.UI.confirmAction(overwriteMsg, { okLabel: App.I18N.pick('덮어쓰기', 'Overwrite') }))) return;
            }

            const ok = App.Data.saveList(saveName);
            if (ok) {
                renderSavedListsUI();
                const _savedMsg = (_t.listSaved || '리스트가 저장되었습니다') + `: ${saveName}`;
                if (App.UI.showToast) App.UI.showToast('✅ ' + _savedMsg); else App.UI.notify(_savedMsg);
            } else {
                App.UI.notify(_t.saveListFailed || '저장할 단어가 없어 리스트를 저장하지 못했습니다.');
            }
        }

        // 언어 칩 줄 HTML. 칩이 하나뿐이면(전부 같은 언어) 걸러 볼 이유가 없으니 그리지 않는다.
        // 표시 이름은 학습 언어 선택(#studyLangSelect)의 이름을 그대로 쓴다. 모르는 코드는 코드 자체를 보인다.
        function _savedListLangChipsHtml(counts, selected, totalCount) {
            const kinds = counts.langs.length + (counts.other > 0 ? 1 : 0);
            if (kinds < 2) return '';
            const nameOf = (code) => {
                const opt = document.querySelector('#studyLangSelect option[value="' + code + '"]');
                return opt ? opt.textContent.trim() : code;
            };
            const chip = (code, text, n) => `<button type="button" class="saved-list-lang-chip${code === selected ? ' active' : ''}" data-bind="saved-list-lang" data-lang="${App.Text.escapeHtml(code)}" aria-pressed="${code === selected}">${App.Text.escapeHtml(text)} <span class="saved-list-lang-n">${n}</span></button>`;
            let h = `<div class="saved-list-lang-chips">` + chip(App.ListTools.LANG_ALL, App.I18N.pick('전체', 'All'), totalCount);
            counts.langs.forEach(e => { h += chip(e.lang, nameOf(e.lang), e.count); });
            if (counts.other > 0) h += chip(App.ListTools.LANG_OTHER, App.I18N.pick('기타', 'Other'), counts.other);
            return h + `</div>`;
        }

        // "언어 지정" 고르기 줄(처음엔 숨김). 체크한 리스트들을 고른 언어 칩으로 분류한다 — 학습 언어 선택 목록과 같은 언어들 + 자동 감지로 되돌리기.
        function _savedListLangPickerHtml() {
            let h = `<div class="saved-list-lang-chips saved-list-lang-picker" hidden>`;
            document.querySelectorAll('#studyLangSelect option').forEach(o => {
                h += `<button type="button" class="saved-list-lang-chip" data-bind="assign-saved-list-lang" data-lang="${App.Text.escapeHtml(o.value)}">${App.Text.escapeHtml(o.textContent.trim())}</button>`;
            });
            h += `<button type="button" class="saved-list-lang-chip" data-bind="assign-saved-list-lang" data-lang="">${App.I18N.pick('↩ 자동 감지로', '↩ Auto-detect')}</button></div>`;
            return h;
        }

        function toggleSavedListLangPicker() {
            const p = document.querySelector('#savedListsContainer .saved-list-lang-picker');
            if (p) p.hidden = !p.hidden;
        }

        async function assignSavedListLang(lang) {
            const names = _savedListChecks().filter(el => el.checked).map(el => el.dataset.filename);
            if (names.length === 0) return;
            const n = await App.Data.setListLang(names, lang || null);
            renderSavedListsUI();
            const msg = App.I18N.pick(`리스트 ${n}개의 언어를 ${lang ? '지정했습니다' : '자동 감지로 되돌렸습니다'}`, `Language ${lang ? 'set' : 'reset to auto-detect'} for ${n} list(s)`);
            if (App.UI.showToast) App.UI.showToast('🌐 ' + msg); else App.UI.notify(msg);
        }

        function setSavedListLang(lang) {
            App.Storage.set(App.StorageKeys.SAVED_LIST_LANG, String(lang || App.ListTools.LANG_ALL));
            renderSavedListsUI();
        }

        // "내 리스트" 영역을 다시 그림. 메뉴 팝업을 열 때와, 저장/삭제 직후 호출된다.
        function renderSavedListsUI() {
            // 참고자료 목록(js/ref_import_ui.js)도 같이 다시 그린다(저장소가 비동기라 기다리지 않는다).
            if (typeof App.UI.renderRefListsUI === 'function') App.UI.renderRefListsUI();
            if (App.StorageHealth && App.StorageHealth.refreshUsage) App.StorageHealth.refreshUsage();   // 메뉴를 열 때 저장 공간 줄도 새로 읽는다
            const container = document.getElementById('savedListsContainer');
            if (!container) return;

            // 정렬 방식은 기억해 둔다(core/js/list_tools_common.js). 기본은 최근 저장순.
            const sortMode = App.Storage.get(App.StorageKeys.SAVED_LIST_SORT, 'recent');
            const allLists = App.Data.getSavedLists();
            if (allLists.length === 0) {
                container.textContent = '';
                return;
            }
            // 언어 칩: 리스트 본문에서 감지한 언어(listIndex의 lang)별로 거른다. 선택값이 지금 없는 언어면 전체로 본다.
            const langCounts = App.ListTools.countByLang(allLists);
            const langSel = App.ListTools.effectiveLang(App.Storage.get(App.StorageKeys.SAVED_LIST_LANG, App.ListTools.LANG_ALL), langCounts);
            const lists = App.ListTools.sortLists(App.ListTools.filterByLang(allLists, langSel), sortMode);

            const _t = App.I18N.bundle();
            const label = _t.myLists || '내 리스트';
            const sortOptions = [
                ['recent', App.I18N.pick('최근 저장순', 'Recently saved')],
                ['oldest', App.I18N.pick('오래된 순', 'Oldest first')],
                ['name', App.I18N.pick('이름순', 'Name A→Z')],
                ['nameDesc', App.I18N.pick('이름 역순', 'Name Z→A')],
                ['countDesc', App.I18N.pick('항목 많은 순', 'Most items')],
                ['countAsc', App.I18N.pick('항목 적은 순', 'Fewest items')]
            ].map(([v, t]) => `<option value="${v}"${v === sortMode ? ' selected' : ''}>${t}</option>`).join('');

            let html = `<div class="saved-list-header">` +
                `<span class="saved-list-caption">${label}</span>` +
                `<label class="saved-list-sort-label">${App.I18N.pick('정렬', 'Sort')} ` +
                `<select id="savedListSort" class="saved-list-sort">${sortOptions}</select></label></div>`;
            html += _savedListLangChipsHtml(langCounts, langSel, allLists.length);
            // 선택 도구줄: 전체 선택 / 선택 해제 / 고른 것에 할 일(언어 지정·옮기기·내보내기·삭제). 삭제는 "선택 삭제"를 눌러야만 하고,
            // 그때도 확인창을 한 번 더 거친다(전체 선택만으로는 아무것도 지워지지 않는다).
            html += `
            <div class="saved-list-toolbar">
                <button type="button" class="option-btn saved-list-tool-btn" data-bind="select-all-saved-lists">${App.I18N.t('savedListSelectAll', '전체 선택')}</button>
                <button type="button" class="option-btn saved-list-tool-btn" data-bind="clear-saved-list-selection">${App.I18N.t('savedListClearSelection', '선택 해제')}</button>
                <button type="button" class="option-btn saved-list-tool-btn" data-bind="toggle-lang-picker" disabled>${App.I18N.pick('🌐 언어 지정 (0)', '🌐 Set language (0)')}</button>
                <button type="button" class="option-btn saved-list-tool-btn" data-ref-move disabled>${App.I18N.pick('📚 참고자료로 옮기기 (0)', '📚 Move to reference (0)')}</button>
                <button type="button" class="option-btn saved-list-tool-btn" data-bind="export-selected-saved-lists" disabled>${App.I18N.t('savedListExportSelected', '⬇️ 선택 내보내기 ({n})', { n: 0 })}</button>
                <button type="button" class="option-btn saved-list-tool-btn saved-list-danger" data-bind="delete-selected-saved-lists" disabled>${App.I18N.t('savedListDeleteSelected', '선택 삭제 ({n})', { n: 0 })}</button>
            </div>` + _savedListLangPickerHtml();
            if (lists.length === 0) {
                html += `<div class="list-empty-note">${App.I18N.pick('이 언어의 리스트가 없어요.', 'No lists in this language.')}</div>`;
            }
            lists.forEach(item => {
                const dateStr = item.savedAt ? App.Time.toDateKey(item.savedAt) : '';
                // 💬 회화(dialog) 리스트는 아이콘으로 구분 표시
                const typeIcon = item.type === 'dialog' ? '💬 ' : '';
                // 파일명은 그대로 innerHTML에 넣지 않고 data-* 속성으로만 전달해 XSS
                // 여지를 없앤다(이스케이프는 core/js/util_common.js의 공용 escapeHtml()).
                html += `
                <div class="saved-list-item">
                    <label class="saved-list-select">
                        <input type="checkbox" data-bind="select-saved-list" data-filename="${App.Text.escapeHtml(item.fileName)}" aria-label="${App.Text.escapeHtml(App.I18N.t('savedListSelectOne', '{name} 선택', { name: item.fileName }))}" class="saved-list-check">
                    </label>
                    <div class="saved-list-load" data-bind="load-saved-list" data-filename="${App.Text.escapeHtml(item.fileName)}">
                        <div class="saved-list-name">${typeIcon}${App.Text.escapeHtml(item.fileName)}</div>
                        <div class="saved-list-meta">${Number(item.count) || 0}${_t.wordsUnit || '개'} · ${App.Text.escapeHtml(dateStr)}</div>
                    </div>
                    <div class="saved-list-export saved-list-icon-btn" data-bind="export-saved-list" data-filename="${App.Text.escapeHtml(item.fileName)}" title="${App.Text.escapeHtml(App.I18N.t('titleExportList', '텍스트 파일로 내보내기'))}">⬇️</div>
                    <div class="saved-list-delete saved-list-icon-btn saved-list-icon-del" data-bind="delete-saved-list" data-filename="${App.Text.escapeHtml(item.fileName)}">🗑️</div>
                </div>`;
            });
            container.innerHTML = html;
        }

        // 저장된 리스트를 불러와 현재 학습 데이터로 세팅
        async function loadSavedListUI(fileName) {
            const ok = await App.Data.loadSavedListAsync(fileName);
            if (!ok) {
                const _t = App.I18N.bundle();
                App.UI.notify(_t.loadListFailed || '저장된 리스트를 불러오지 못했습니다.');
                return;
            }

            // setRangeAll()과 동일하게, 실제 로드된 num의 최솟값/최댓값으로 범위를
            // 맞춘다(개수만으로 채우면 시작번호가 1이 아닌 파일에서 범위가 어긋난다).
            // 회화(dialog) 리스트는 num이 숫자 범위가 아니라 문자열 해시라 이
            // range 개념 자체가 없으므로 건너뛴다.
            if (App.State.getCurrentMode() !== 'dialog') {
                const loadedVocab = App.State.getVocabulary() || [];
                const startIdxInput = document.getElementById('startIdx');
                const endIdxInput = document.getElementById('endIdx');
                const { min: minLoadedNum, max: maxLoadedNum } = App.Env.loadedNumRange(loadedVocab);
                if (startIdxInput) startIdxInput.value = minLoadedNum;
                if (endIdxInput) endIdxInput.value = maxLoadedNum;
                App.Settings.set('startIdx', minLoadedNum);
                App.Settings.set('endIdx', maxLoadedNum);
                if (typeof App.UI.uiUpdateRangeLabels === 'function') App.UI.uiUpdateRangeLabels(minLoadedNum, maxLoadedNum);
                syncSplitRound();
                syncStudyRound();
            }

            if (typeof closePopup === 'function') closePopup('menuPopup');
            if (typeof App.UI.updateDisplay === 'function') App.UI.updateDisplay();
        }

        // 저장 리스트를 이 앱이 다시 읽을 수 있는 txt로 내려받는다(저장 시점의 스냅샷).
        async function exportSavedListUI(fileName) {
            const ok = await App.Data.exportListAsText(fileName);
            const msg = ok ? App.I18N.pick('⬇️ 텍스트 파일로 내보냈습니다', '⬇️ Exported as a text file') : App.I18N.pick('내보낼 내용이 없습니다', 'Nothing to export');
            if (App.UI.showToast) App.UI.showToast(msg); else App.UI.notify(msg);
        }

        // 저장된 리스트 + 관련 학습기록 삭제 (되돌릴 수 없으므로 확인창을 거친다)
        async function deleteSavedListUI(fileName) {
            const _t = App.I18N.bundle();
            const confirmMsg = (_t.confirmDeleteList || '이 리스트와 학습 기록을 모두 삭제할까요?') + `\n"${fileName}"`;
            if (!(await App.UI.confirmAction(confirmMsg, { okLabel: App.I18N.pick('삭제', 'Delete') }))) return;

            App.Data.deleteList(fileName);
            renderSavedListsUI();
        }

        // ── 내 리스트: 선택한 것 한꺼번에 내보내기·삭제 ──
        // 선택 상태는 화면의 체크박스가 그대로 기억한다(다시 그리면 선택은 풀린다).
        function _savedListChecks() {
            const c = document.getElementById('savedListsContainer');
            return c ? Array.from(c.querySelectorAll('input[data-bind="select-saved-list"]')) : [];
        }

        function updateSavedListSelectionUI() {
            const c = document.getElementById('savedListsContainer');
            if (!c) return;
            const n = _savedListChecks().filter(el => el.checked).length;
            const langBtn = c.querySelector('[data-bind="toggle-lang-picker"]');
            if (langBtn) {
                langBtn.disabled = n === 0;
                langBtn.textContent = App.I18N.pick(`🌐 언어 지정 (${n})`, `🌐 Set language (${n})`);
                if (n === 0) { const p = c.querySelector('.saved-list-lang-picker'); if (p) p.hidden = true; }
            }
            const moveBtn = c.querySelector('[data-ref-move]');
            if (moveBtn) {
                moveBtn.disabled = n === 0;
                moveBtn.textContent = App.I18N.pick(`📚 참고자료로 옮기기 (${n})`, `📚 Move to reference (${n})`);
            }
            const exportBtn = c.querySelector('[data-bind="export-selected-saved-lists"]');
            if (exportBtn) {
                exportBtn.disabled = n === 0;
                exportBtn.textContent = App.I18N.t('savedListExportSelected', '⬇️ 선택 내보내기 ({n})', { n });
            }
            const btn = c.querySelector('[data-bind="delete-selected-saved-lists"]');
            if (!btn) return;
            btn.disabled = n === 0;
            btn.textContent = App.I18N.t('savedListDeleteSelected', '선택 삭제 ({n})', { n });
        }

        function setAllSavedListSelection(checked) {
            _savedListChecks().forEach(el => { el.checked = !!checked; });
            updateSavedListSelectionUI();
        }

        // 선택한 리스트를 zip 하나로 내려받는다. 하나만 골랐으면 압축을 풀 필요가 없게 ⬇️와 같은 txt로 준다.
        // 선택은 그대로 둔다 — 내보낸 뒤 이어서 지우거나 옮길 수 있다.
        async function exportSelectedSavedListsUI() {
            const names = _savedListChecks().filter(el => el.checked).map(el => el.dataset.filename);
            if (names.length === 0) return;
            if (names.length === 1) { await exportSavedListUI(names[0]); return; }
            // 리스트가 많으면 읽는 데 시간이 걸리므로, 그동안 또 눌러 두 번 받지 않게 막는다.
            const btn = document.querySelector('#savedListsContainer [data-bind="export-selected-saved-lists"]');
            if (btn) btn.disabled = true;
            const zipName = App.I18N.pick('내리스트_', 'my_lists_') + App.Time.toDateKey(new Date()) + '.zip';
            const n = await App.Data.exportListsAsZip(names, zipName).finally(updateSavedListSelectionUI);
            const skipped = names.length - n;
            let msg = n ? App.I18N.t('savedListsExported', '⬇️ 리스트 {n}개를 zip 파일로 내보냈습니다', { n }) : App.I18N.pick('내보낼 내용이 없습니다', 'Nothing to export');
            if (n && skipped) msg += App.I18N.t('savedListsExportSkipped', ' (비어 있는 {n}개는 뺐습니다)', { n: skipped });
            if (App.UI.showToast) App.UI.showToast(msg); else App.UI.notify(msg);
        }

        // 선택한 리스트와 학습 기록을 한꺼번에 지운다(되돌릴 수 없으므로 개수와 앞쪽 이름을 보여 주는 확인창을 한 번 거친다).
        async function deleteSelectedSavedListsUI() {
            const names = _savedListChecks().filter(el => el.checked).map(el => el.dataset.filename);
            if (names.length === 0) return;
            const preview = names.slice(0, 5).map(n => '· ' + n).join('\n') + (names.length > 5 ? '\n…' : '');
            const msg = App.I18N.t('confirmDeleteSelectedLists', '선택한 리스트 {n}개와 학습 기록을 모두 삭제할까요? 되돌릴 수 없습니다.', { n: names.length }) + '\n\n' + preview;
            if (!(await App.UI.confirmAction(msg, { okLabel: App.I18N.pick('삭제', 'Delete') }))) return;

            names.forEach(n => App.Data.deleteList(n));
            renderSavedListsUI();
            const done = App.I18N.t('savedListsDeleted', '리스트 {n}개를 삭제했습니다', { n: names.length });
            if (App.UI.showToast) App.UI.showToast(done); else App.UI.notify(done);
        }

        // ── SRS 설정 ──
        function toggleSRSFilter(type) {
            const newValue = App.Settings.toggle(type);
            const checkbox = document.getElementById(type);
            // toggleFilter()와 동일하게, 목표 상태(newValue)를 두 번째 인자로 명시해
            // DOM 체크박스가 항상 실제 값과 일치하게 한다.
            if (checkbox) checkbox.classList.toggle('checked', !!newValue);
        }

        function setEaseMode(ease) {
            App.Settings.set('easeMode', ease);
            // 모든 버튼 비활성화
            document.getElementById('easeFast').classList.remove('active');
            document.getElementById('easeNormal').classList.remove('active');
            document.getElementById('easeSlow').classList.remove('active');
            // 선택된 버튼만 활성화
            if (ease === 2.0) {
                document.getElementById('easeFast').classList.add('active');
            } else if (ease === 2.5) {
                document.getElementById('easeNormal').classList.add('active');
            } else if (ease === 3.0) {
                document.getElementById('easeSlow').classList.add('active');
            }
        }

        // 하루 새 단어 상한(5/10/20). 복습량은 대략 하루 새 단어 수의 10배까지 늘어나므로 기본 10.
        function setSrsNewPerDay(n) {
            const v = parseInt(n, 10);
            const val = [5, 10, 20].includes(v) ? v : 10;
            App.Settings.set('srsNewPerDay', val);
            ['srsNew5', 'srsNew10', 'srsNew20'].forEach((id) => {
                const el = document.getElementById(id);
                if (el) el.classList.toggle('active', id === 'srsNew' + val);
            });
            if (typeof App.UI.updateStats === 'function') App.UI.updateStats();
        }

        // SRS 설정의 "오늘 복습 퀴즈": 복습할 단어 먼저 + 남은 자리에 오늘 몫의 새 단어(core/js/srs_common.js getSRSReviewPool)로
        // 일회용 퀴즈 묶음(App.Pool.forcedQuizPool — 검색 결과 퀴즈와 같은 방식)을 만들어 바로 시작한다. 퀴즈 탭의 범위 필터는 그대로.
        function startSrsReviewQuiz() {
            const pool = App.SRS.getSRSReviewPool(App.State.getSetting('quizCount') || 20);
            if (!pool.length) {
                const msg = App.I18N.pick('오늘 복습할 단어가 없어요.', 'Nothing to review today.');
                if (App.UI.showToast) App.UI.showToast(msg); else App.UI.notify(msg);
                return;
            }
            App.Pool.forcedQuizPool = pool.slice();
            closePopup('srsSettingsPopup');
            App.Engine.selectMode('quiz');
            App.Quiz.startQuiz();
        }

        function setLapseMode(lapse) {
            // 옛 버튼 값 0.2(20% 유지)는 이제 없다 — 저장된 0.2는 30% 복귀로 옮긴다.
            if (lapse === 0.2) lapse = 0.3;
            App.Settings.set('lapseMode', lapse);
            // 모든 버튼 비활성화
            document.getElementById('lapseReset').classList.remove('active');
            document.getElementById('lapse30').classList.remove('active');
            document.getElementById('lapse50').classList.remove('active');
            // 선택된 버튼만 활성화
            if (lapse === 0.0) {
                document.getElementById('lapseReset').classList.add('active');
            } else if (lapse === 0.3) {
                document.getElementById('lapse30').classList.add('active');
            } else if (lapse === 0.5) {
                document.getElementById('lapse50').classList.add('active');
            }
        }

        // ── 오답 복습 기준일 설정 ──
        function setWrongDays(days) {
            App.Settings.set('wrongDays', days);
            // 입력 필드도 업데이트
            const input = document.getElementById('wrongDaysInput');
            if (input) input.value = days;
            // 모든 버튼 비활성화
            ['wrongDays3', 'wrongDays7', 'wrongDays14', 'wrongDays30'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.classList.remove('active');
            });
            // 선택된 버튼만 활성화
            const selectedBtn = document.getElementById(`wrongDays${days}`);
            if (selectedBtn) selectedBtn.classList.add('active');
            App.State.clearCache();
        }
        
        // 입력 필드에서 직접 일수 설정
        function setWrongDaysFromInput() {
            const input = document.getElementById('wrongDaysInput');
            if (input) {
                // parseInt("")는 NaN인데 `NaN < 1`/`NaN > 365`가 둘 다 false라 클램핑을
                // 통과한다(입력칸을 비우고 포커스를 옮기면 발생) — 정수가 아니면 기본값
                // 7로 되돌린다(안 그러면 getSettingsHash()의 캐시 키까지 오염된다).
                let days = parseInt(input.value, 10);
                if (!Number.isFinite(days)) days = 7;
                if (days < 1) days = 1;
                if (days > 365) days = 365;
                input.value = days;
                App.Settings.set('wrongDays', days);
                
                // 버튼 활성화 해제 (커스텀 값이므로)
                ['wrongDays3', 'wrongDays7', 'wrongDays14', 'wrongDays30'].forEach(id => {
                    const el = document.getElementById(id);
                    if (el) el.classList.remove('active');
                });
                
                // 만약 프리셋 값이면 해당 버튼 활성화
                if ([3, 7, 14, 30].includes(days)) {
                    const btn = document.getElementById(`wrongDays${days}`);
                    if (btn) btn.classList.add('active');
                }
                
                App.State.clearCache();
            }
        }
        
window.App = window.App || {};
window.App.UI = window.App.UI || {};
Object.assign(window.App.UI, {
    showRangePopup,
    showSpeedPopup,
    showSizePopup,
    showReadingPopup,
    showQuizSettingsPopup,
    showFilterPopup,
    showSRSSettingsPopup,
    showDialogSettingsPopup,
    showTTSSettingsPopup,
    showDialogJumpPopup,
    showMenu,
    closePopup,
    closeModal,
    setRange,
    setRangeAll,
    applyRange,
    setSpeed,
    speedLabel,
    setSpeedCustom,
    updateFontSize,
    updateMeaningFontSize,
    setWordFontWeight,
    adjustQuizCount,
    setQuizDelay,
    setQuizDirection,
    setQuizAnswerMode, setOxFakeRatio, adjustOx, uiUpdateOx, setQuizTargetRate, adjustQuizTarget, uiUpdateSplit, syncSplitRound, setSplitRoundSize, setSplitRoundPos,
    uiUpdateStudyRound, syncStudyRound, toggleStudyRound, setStudyRoundSize, setStudyRoundPos,
    setQuizMultiMeaning,
    setStudyRevealMode,
    setStudyAutoRead,
    toggleQuizSetting,
    toggleFilter,
    togglePosFilter, syncPosChips,
    saveCurrentListUI,
    renderSavedListsUI,
    setSavedListLang,
    toggleSavedListLangPicker,
    assignSavedListLang,
    loadSavedListUI,
    deleteSavedListUI,
    updateSavedListSelectionUI,
    setAllSavedListSelection,
    deleteSelectedSavedListsUI,
    exportSelectedSavedListsUI,
    exportSavedListUI,
    toggleSRSFilter,
    setEaseMode,
    setLapseMode,
    setSrsNewPerDay,
    startSrsReviewQuiz,
    setWrongDays,
    setWrongDaysFromInput,
});
})();
