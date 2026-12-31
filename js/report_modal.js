/* =========================================================
 * report_modal.js — 퀴즈 결과 창(#reportModal)
 * - App.UI.showReportModal(): 정답률 + 문항별 맞음/틀림 목록(🔊 발음 버튼) 그리기.
 *   퀴즈가 끝나면 core/js/quiz_engine_common.js finishQuiz()가, 통계 창의 버튼은 js/ui_bindings.js가 부른다.
 * - "전체보기 / 틀린것만" 토글(toggleReportWrongOnly), "🔁 틀린것만 재도전"(App.UI.retryWrongQuiz).
 * - 이 동작은 tests/smoke-scenarios.js의 "결과 창" 시나리오와 브라우저 스모크의 퀴즈 한 판 단계가 확인한다.
 * ========================================================= */
(function () {
'use strict';

// 3분 42초 / 4.2초 꼴. decimal=true(문제당 평균)면 1분 미만은 소수 한 자리까지 보인다.
function formatDuration(ms, bundle, decimal) {
    const secTotal = ms / 1000;
    if (secTotal < 60) {
        const v = decimal ? (Math.round(secTotal * 10) / 10).toString() : String(Math.round(secTotal));
        return (bundle.timeSec || '{s}초').replace('{s}', v);
    }
    const whole = Math.round(secTotal);
    return (bundle.timeMinSec || '{m}분 {s}초').replace('{m}', String(Math.floor(whole / 60))).replace('{s}', String(whole % 60));
}

function showReportModal() {
    if (App.State.getQuizHistory().length === 0) {
        App.UI.notify(App.I18N.bundle().noQuiz);
        return;
    }

    const correct = App.State.getQuizHistory().filter(h => h.ok).length;
    const total = App.State.getQuizHistory().length;
    const wrongCount = total - correct;
    const rate = Math.round(correct / total * 100);

    const _t = App.I18N.bundle();

    // 총 소요 시간 — 객관식·OX를 끝까지 푼 판만 있다(주관식은 ms가 null). 경과 시간 표시 설정을 꺼도 여기엔 나온다.
    const run = (App.Quiz.getLastRun && App.Quiz.getLastRun()) || null;
    const fill = (s, vars) => Object.keys(vars).reduce((acc, k) => acc.split('{' + k + '}').join(vars[k]), s);
    let timeText = '';
    if (run && run.count > 0 && run.ms != null) {
        timeText = `⏱ ${_t.reportTotalTime || '총 소요 시간'} ${formatDuration(run.ms, _t, false)}` +
            ` · ${_t.reportAvgTime || '문제당 평균'} ${formatDuration(run.ms / run.count, _t, true)}`;
    }

    // 같은 조건(문제 수 + 답 방식 + 목표 정답률) 최고 기록과의 비교 — 판이 끝날 때 한 번 계산해 둔 결과를 보여 주기만 한다.
    let compareText = '';
    const cmp = run && run.compare;
    if (run && run.retry) {
        compareText = _t.reportRecRetry || '다시 풀기 판은 기록에 포함되지 않아요';
    } else if (cmp) {
        const t = String(cmp.targetRate);
        if (cmp.status === 'none') {
            // 주관식은 최고 기록이 없다 — 아래 "지난번" 줄만 나온다. 일반 판이 아닌 판은 왜 빠졌는지만 한 줄 알린다.
            compareText = cmp.src && cmp.src !== 'normal' ? (_t.reportRecNoBest || '약한 단어·일회용 풀 판은 최고 기록에서 빠져요') : '';
        } else if (cmp.status === 'missed') {
            compareText = fill(_t.reportRecMissed || '목표 {t}% 미달 — 최고 기록에는 안 들어가요(판 기록은 남아요)', { t });
        } else if (cmp.status === 'first') {
            compareText = fill(_t.reportRecFirst || '목표 {t}% 달성 · 첫 기록', { t });
        } else {
            const sign = cmp.diffSec < 0 ? '-' : '+';
            compareText = fill(cmp.status === 'record'
                ? (_t.reportRecNew || '🏆 신기록! 목표 {t}% 달성 · 최고 {best}보다 {diff}')
                : (_t.reportRecSlower || '목표 {t}% 달성 · 최고 {best}보다 {diff}'),
                { t, best: formatDuration(cmp.bestSec * 1000, _t, true), diff: sign + formatDuration(Math.abs(cmp.diffSec) * 1000, _t, true) });
        }
    }

    // 같은 조건(문제 수 + 답 방식 + 목표 정답률)의 바로 앞 판과 비교 — 목표 미달 판도 지난번으로 친다.
    let prevText = '';
    const pv = cmp && cmp.prev;
    if (pv && !(run && run.retry)) {
        const dRate = rate - Math.round(pv.rate);
        prevText = fill(_t.reportPrev || '지난번 {p}% → 이번 {c}% ({d}%p)',
            { p: Math.round(pv.rate), c: rate, d: (dRate > 0 ? '+' : dRate < 0 ? '-' : '±') + Math.abs(dRate) });
        if (run.ms != null && pv.sec != null) {
            prevText += ' · ' + formatDuration(pv.sec * 1000, _t, false) + ' → ' + formatDuration(run.ms, _t, false);
        }
    }

    // 판이 퀴즈 기록에 남았다는 확인 — 목표 미달·최고 기록 제외 문구만 보면 기록이 안 된 것으로 읽히기 쉽다(compare가 있으면 record가 불린 판).
    const savedText = (run && !run.retry && cmp) ? (_t.reportSaved || '✔ 이 판은 퀴즈 기록에 저장됐어요') : '';

    // 섞기 판이면 방향별 정답 수. 로그에 남긴 값과 같은 기준이라 판 기록의 byDir을 다시 세지 않고 풀이 기록에서 센다.
    let dirText = '';
    const hist = App.State.getQuizHistory();
    const dirs = { wordToMeaning: { c: 0, t: 0 }, meaningToWord: { c: 0, t: 0 } };
    hist.forEach(h => { if (h && dirs[h.dir]) { dirs[h.dir].t++; if (h.ok) dirs[h.dir].c++; } });
    if (dirs.wordToMeaning.t > 0 && dirs.meaningToWord.t > 0) {
        dirText = fill(_t.reportDirW2M || '단어→뜻 {c}/{t}', dirs.wordToMeaning) + ' · ' +
            fill(_t.reportDirM2W || '뜻→단어 {c}/{t}', dirs.meaningToWord);
    }

    // 분할 라운드로 푼 판이면 끝난 라운드와 다음 라운드를 알리고 "다음" 버튼을 둔다 — 정보는 판이 끝날 때 계산해 둔 것을 보여 주기만 한다.
    let splitText = '';
    let splitBtn = '';
    const sp = App.Quiz.getLastSplit && App.Quiz.getLastSplit();
    if (sp) {
        const nx = sp.next || { start: '', end: '', count: 0 };
        const vars = { start: sp.start, end: sp.end, nstart: nx.start, nend: nx.end, n: nx.count, lap: sp.laps + 1, laps: sp.laps };
        splitText = sp.wrapped
            ? fill(_t.reportSplitWrapped || '🎉 한 바퀴 완주! (라운드 {start}-{end}) · {laps}바퀴 마침', vars)
            : fill(_t.reportSplitDone || '📚 라운드 {start}-{end} 완료 · {lap}바퀴째 · 다음 {nstart}-{nend}', vars);
        if (sp.next) {
            const label = sp.wrapped
                ? fill(_t.splitRestartBtn || '↻ 처음부터 다시 ({n}개)', vars)
                : fill(_t.splitNextBtn || '▶ 다음 {n}개 ({nstart}-{nend})', vars);
            splitBtn = `<button type="button" class="action-btn report-next-btn" id="nextSplitRoundBtn" data-bind="next-split-round">${App.Text.escapeHtml(label)}</button>`;
        }
    }

    let html = `
                <div class="report-summary">
                    <div class="report-rate">${rate}%</div>
                    <div class="report-score">${_t.quizScore || '정답'} ${correct} / ${total}</div>
                    <div class="report-time">${App.Text.escapeHtml(timeText)}</div>
                    <div class="report-compare" data-status="${App.Text.escapeHtml(run && run.retry ? 'retry' : (cmp ? cmp.status : ''))}">${App.Text.escapeHtml(compareText)}</div>
                    <div class="report-prev">${App.Text.escapeHtml(prevText)}</div>
                    <div class="report-prev report-saved">${App.Text.escapeHtml(savedText)}</div>
                    <div class="report-dir">${App.Text.escapeHtml(dirText)}</div>
                    <div class="report-split">${App.Text.escapeHtml(splitText)}</div>
                </div>
                ${splitBtn}
            `;

    // 전체보기 / 틀린것만 토글 — 틀린 문항이 하나라도 있을 때만 노출.
    // 행마다 이미 붙여둔 data-ok 속성을 보고 toggleReportWrongOnly()가 CSS display만
    // 바꾸는 방식이라(재렌더링 없음), 목록이 길어도 토글이 즉시 반응한다.
    if (wrongCount > 0) {
        html += `
                    <div class="report-filter-toggle">
                        <button type="button" class="report-filter-btn active" id="reportFilterAllBtn"
                            data-bind="toggle-report-wrong-only" data-wrong-only="false">${_t.reportShowAll || '전체보기'} (${total})</button>
                        <button type="button" class="report-filter-btn" id="reportFilterWrongBtn"
                            data-bind="toggle-report-wrong-only" data-wrong-only="true">${_t.reportShowWrongOnly || '틀린것만'} (${wrongCount})</button>
                    </div>
                    <button type="button" class="action-btn report-retry-btn" id="retryWrongQuizBtn" data-bind="retry-wrong-quiz">🔁 ${_t.retryWrongQuiz || '틀린것만 재도전'} (${wrongCount})</button>
            `;
    }

    App.State.getQuizHistory().forEach(h => {
        const icon = h.ok ? '✓' : '✗';
        const color = h.ok ? 'var(--success-color)' : 'var(--danger-color)';
        // h.word를 onclick="speakWord('${h.word}')" 형태로 문자열 리터럴에 직접
        // 꽂으면 don't/I'm/it's처럼 apostrophe가 들어간 단어에서 속성값이
        // 중간에 끊겨 마크업이 깨진다. data-word 속성(이스케이프됨)에 담아두고
        // 클릭은 아래 이벤트 위임(리스너)에서 처리한다.
        html += `
                    <div class="report-row" data-ok="${h.ok ? '1' : '0'}">
                        <div class="report-word">
                            <div class="report-word-eng">${App.Text.escapeHtml(h.word)}</div>
                            <div class="report-word-kor">${App.Text.escapeHtml(App.Text.stripPosStamp(h.meaning))}</div>
                        </div>
                        <div class="report-mark" style="color:${color};">${icon}</div>
                        <button type="button" class="speaker-btn" data-word="${App.Text.escapeHtml(h.word)}" aria-label="${App.Text.escapeHtml(App.I18N.t('ariaSpeakWord', '발음 듣기: {word}', { word: h.word }))}">🔊</button>
                    </div>
                `;
    });

    App.UI.$id('reportContent').innerHTML = html;
    App.UI.$id('reportModal').classList.add('show');
    // 리포트는 통계 모달(#statsModal) 안의 버튼에서 열리므로, 같은 z-index의
    // 모달이 겹쳐 쌓이지 않도록 그 모달을 닫는다.
    // quiz_engine_common.js의 finishQuiz() 경로에서는 statsModal이 애초에 열려
    // 있지 않으므로 아래 제거도 무해하다.
    const _stats = App.UI.$id('statsModal');
    if (_stats) _stats.classList.remove('show');
}

// 리포트 모달의 스피커/필터/재도전 버튼 클릭 처리 (이벤트 위임).
// #reportContent는 showReportModal()에서 매번 innerHTML로 새로 그려지므로,
// 행/버튼마다 리스너를 새로 붙이는 대신 부모 컨테이너에 한 번만 위임 리스너를
// 걸어둔다. data-word는 위에서 이스케이프해 넣었지만, 브라우저가 속성값을
// 파싱해 dataset으로 돌려줄 때 자동으로 언이스케이프되므로 여기서는 원문
// 그대로의 word를 얻는다 — 별도 복원 처리가 필요 없다.
(function () {
    const reportContent = App.UI.$id('reportContent');
    if (!reportContent) return;
    reportContent.addEventListener('click', function (e) {
        const speakerBtn = e.target.closest('.speaker-btn[data-word]');
        if (speakerBtn && reportContent.contains(speakerBtn)) {
            if (typeof App.TTS.speakWord === 'function') App.TTS.speakWord(speakerBtn.dataset.word);
            return;
        }
        const filterBtn = e.target.closest('[data-bind="toggle-report-wrong-only"]');
        if (filterBtn && reportContent.contains(filterBtn)) {
            toggleReportWrongOnly(filterBtn.dataset.wrongOnly === 'true');
            return;
        }
        const nextBtn = e.target.closest('[data-bind="next-split-round"]');
        if (nextBtn && reportContent.contains(nextBtn)) {
            nextSplitRound();
            return;
        }
        const retryBtn = e.target.closest('[data-bind="retry-wrong-quiz"]');
        if (retryBtn && reportContent.contains(retryBtn)) {
            retryWrongQuiz();
        }
    });
})();

// 결과지 "전체보기 / 틀린것만" 토글. 재렌더링 없이 이미 그려진 .report-row들의
// display만 켜고 끈다 — 문항이 많아도 즉시 반응하고, 토글 버튼 자체의 active 표시도 갱신.
function toggleReportWrongOnly(wrongOnly) {
    const rows = document.querySelectorAll('#reportContent .report-row');
    rows.forEach(row => {
        const isWrong = row.dataset.ok === '0';
        row.style.display = (!wrongOnly || isWrong) ? 'flex' : 'none';
    });

    const allBtn = App.UI.$id('reportFilterAllBtn');
    const wrongBtn = App.UI.$id('reportFilterWrongBtn');
    if (allBtn) allBtn.classList.toggle('active', !wrongOnly);
    if (wrongBtn) wrongBtn.classList.toggle('active', wrongOnly);
}

// 결과지 "🔁 틀린것만 재도전" 버튼. 방금 끝난 퀴즈에서 틀린 단어의 num으로
// vocabulary 원본을 찾아 임시 퀴즈 풀 하나를 만들고 바로 시작한다. 오답
// 기록(wrongDates/SRS 등)은 checkAnswer()가 이미 정상적으로 남기므로 여기서는
// 손대지 않는다 — 순수하게 "방금 튼 것만 한 번 더 인출 연습"시키는 일회성
// 트리거이며, 설정으로 저장되거나 다시 켤 수 있는 상태로 남지 않는다.
function retryWrongQuiz() {
    const wrongNums = new Set(
        App.State.getQuizHistory().filter(h => !h.ok && h.num !== undefined).map(h => h.num)
    );
    if (wrongNums.size === 0) return;

    const pool = App.State.getVocabulary().filter(v => wrongNums.has(v.num));
    if (pool.length === 0) return;

    App.Pool.forcedQuizPool = pool;
    App.Quiz.markNextRunRetry();
    App.UI.closePopup('reportModal');
    if (App.State.getCurrentMode() !== 'quiz' && typeof window.App.Engine.selectMode === 'function') {
        window.App.Engine.selectMode('quiz');
    }
    if (typeof App.Quiz.startQuiz === 'function') App.Quiz.startQuiz();
}

// 결과지 "다음 R개" 버튼. 위치는 판이 끝날 때 이미 넘어가 있으므로 그냥 새 판을 시작하면 startQuiz가 다음 라운드를 잡는다.
// 답 방식·방향·제한시간은 지금 퀴즈 설정을 그대로 따른다.
function nextSplitRound() {
    App.UI.closePopup('reportModal');
    if (App.State.getCurrentMode() !== 'quiz' && typeof window.App.Engine.selectMode === 'function') {
        window.App.Engine.selectMode('quiz');
    }
    App.Engine.startQuizFromControl();
}
window.App.UI.retryWrongQuiz = retryWrongQuiz;
window.App.UI.showReportModal = showReportModal;
})();
