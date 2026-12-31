/* =========================================================
 * TTS playback
 * - 노출: App.TTS.Core / speakWord / speakLine / speakWordWithCallback / speakLineWithCallback. 나머지는 로컬(파일 끝 참고).
 * - speakWord(): 버튼 클릭·회화 자동발음처럼 "말하고 끝"인 곳(재생 완료를 기다리지 않음).
 *   speakWordWithCallback(): engine_run.js·reading_playback.js처럼 발음이 끝나야 다음으로 넘어가는 곳
 *   (재생 실패 시 무한 대기하지 않도록 watchdog 타이머 포함).
 *   dialog_controls.js의 speakShadowing()도 콜백+watchdog 구조는 같지만 cancel() 타이밍이 다르다
 *   (TTSCore.speak() 참고).
 * - ⚠️ 세 호출부의 utterance/watchdog/cancel 배관과 텍스트 정제·lang·voice 결정(resolveVoice: #voiceSelect 값,
 *   없으면 학습 언어 prefix 폴백)은 TTSCore에 한 곳으로 모여 있다. 새 TTS 호출 지점은 이 셋 중 하나를
 *   감싸거나 TTSCore.speak()를 쓰고, speechSynthesis를 직접 부르지 말 것.
 * - 이 파일이 dialog_controls.js보다 먼저 로드되므로(index.html) 거기서 TTSCore를 바로 참조할 수 있다.
 * ========================================================= */

(function () {
'use strict';
// TTS 공통 로직 (텍스트 정제 + 발음 언어 결정).
// speakWord / speakWordWithCallback / speakShadowing 세 곳에서 공용으로 사용.
window.App = window.App || {};
window.App.TTS = window.App.TTS || {};
window.App.TTS.Core = window.App.TTS.Core || (function () {
    // 학습 언어(currentStudyLang) 기준으로 이모지/괄호 등 부가 기호만 제거하고
    // 본문 문자는 보존한다. cleanTextForTTS가 아직 로드되지 않은 경우를 대비해
    // 영문자만 허용하는 최소한의 폴백을 둔다.
    function cleanText(word, lang) {
        const studyLang = lang || (typeof App.I18N.currentStudyLang !== 'undefined' ? App.I18N.currentStudyLang : 'en');
        return (typeof App.Text.cleanTextForTTS === 'function')
            ? App.Text.cleanTextForTTS(word, studyLang)
            : String(word || '').replace(/[^a-zA-Z0-9\s\-']/g, '').trim();
    }

    // 발음 언어(BCP-47, 예: 'en-US') 결정. getTTSLang이 아직 로드되지 않은
    // 경우를 대비한 폴백 포함.
    function resolveLang() {
        return (typeof App.I18N.getTTSLang === 'function') ? App.I18N.getTTSLang() : 'en-US';
    }

// 재생에 쓸 voice 결정. 1순위: #voiceSelect에서 고른 voice 이름과 정확히 일치. 2순위(다른 학습 언어의 voice
// 이름이 남은 경우 등): 학습 언어 prefix(예: 'en')로 시작하는 첫 voice. 그래도 없으면 undefined —
// 호출부는 utterance.lang만으로 브라우저 기본 voice가 고르게 둔다(speakWord/speakShadowing 공통).
// 음성 고르기는 여기 한 곳에서만 한다. 호출부마다 따로 두지 말 것.
    function resolveVoice() {
        if (!('speechSynthesis' in window)) return undefined;
        const voices = window.speechSynthesis.getVoices();
        if (!voices || voices.length === 0) return undefined;

        const voiceSelect = document.getElementById('voiceSelect');
        const selectedName = voiceSelect ? voiceSelect.value : '';
        let voice = selectedName ? voices.find(v => v.name === selectedName) : undefined;

        if (!voice) {
            const lang = resolveLang();
            const prefix = (typeof lang === 'string' && lang) ? lang.split('-')[0].toLowerCase() : '';
            if (prefix) {
                // tts_voices.js와 같은 기준(소문자 비교, 'en_US'/'en-US' 모두 허용)
                voice = voices.find(v => v.lang && String(v.lang).toLowerCase().startsWith(prefix));
            }
        }

        return voice;
    }

    // 진짜 값은 App.State다. DOM은 TTSCore가 App.State 없이 로드될 때(테스트 샌드박스 등)의 안전망으로만 둔다.
    function resolveRate(defaultValue) {
        const s = (typeof App !== 'undefined' && App.State && App.State.getSetting) ? App.State.getSetting('ttsRate') : undefined;
        if (typeof s === 'number' && Number.isFinite(s)) return s;
        const el = document.getElementById('ttsRate');
        const v = el ? parseFloat(el.value) : NaN;
        return Number.isFinite(v) ? v : defaultValue;
    }

    function resolvePitch(defaultValue) {
        const s = (typeof App !== 'undefined' && App.State && App.State.getSetting) ? App.State.getSetting('ttsPitch') : undefined;
        if (typeof s === 'number' && Number.isFinite(s)) return s;
        const el = document.getElementById('ttsPitch');
        const v = el ? parseFloat(el.value) : NaN;
        return Number.isFinite(v) ? v : defaultValue;
    }

    /* ── 재생 문제 안내 / 진단 ──────────────────────────────────────────
     * onerror를 console.error로만 끝내지 않는다 — 소리가 안 나는데 화면에 안내가 없으면 원인(브라우저의
     * 자동재생 차단인지, 기기에 그 언어 음성이 없는지, 엔진 오류인지)을 사용자가 알 수 없다. 오류를 종류별로
     * 가려 #stMsg(모드와 무관한 한 줄 안내)에 짧게 알린다.
     *  · 'canceled'/'interrupted'는 우리가 cancel()해서 생기는 정상 결과라 안내하지 않는다.
     *  · 같은 안내가 연달아 뜨지 않게 쿨다운을 둔다(자동재생 중 오류가 매번 나도 한 줄이 깜박이지 않게). */
    const NOTICE_COOLDOWN_MS = 8000;
    const NOTICE_SHOW_MS = 7000;
    const _noticeAt = {};
    const _shownOnce = {};

    
    function langPrefix(l) { return String(l || '').toLowerCase().split(/[-_]/)[0]; }

    // 'ja-JP' → 학습 언어 표시 이름('日本語'). 설정에 없으면 코드 그대로.
    function langName(lang) {
        const pre = langPrefix(lang);
        const cfg = App.I18N.STUDY_LANG_CONFIG;
        if (cfg) {
            for (const k of Object.keys(cfg)) {
                if (langPrefix(cfg[k].ttsLang) === pre || k === pre) return cfg[k].name || lang;
            }
        }
        return lang || '';
    }

    // 같은 cooldownKey의 안내는 쿨다운 안에서 다시 띄우지 않는다(notifyOnce는 세션당 한 번으로 더 강하게 막는다).
    function notify(key, fallback, vars, cooldownKey) {
        try {
            const now = Date.now();
            const k = cooldownKey || key;
            if (_noticeAt[k] && now - _noticeAt[k] < NOTICE_COOLDOWN_MS) return;
            _noticeAt[k] = now;
            const el = document.getElementById('stMsg');
            if (!el) return;
            const msg = App.I18N.t(key, fallback, vars);
            el.textContent = msg;
            App.Timers.setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, NOTICE_SHOW_MS);
        } catch (e) { console.warn('[tts_playback.js]', e); }
    }

    function notifyOnce(onceKey, key, fallback, vars) {
        if (_shownOnce[onceKey]) return;
        _shownOnce[onceKey] = true;
        notify(key, fallback, vars, onceKey);
    }

    const BENIGN_ERRORS = { 'canceled': true, 'interrupted': true };
    function errorCode(event) { return (event && event.error) ? String(event.error) : ''; }
    function isBenignError(event) { return !!BENIGN_ERRORS[errorCode(event)]; }

    // utterance.onerror에서 부른다. event.error: not-allowed(자동재생 정책) / language-unavailable·voice-unavailable
    // (그 언어 음성 없음) / synthesis-failed·synthesis-unavailable·audio-busy·network 등(엔진 오류) / canceled·interrupted(정상).
    function handleError(event, opts) {
        if (isBenignError(event)) return;
        const code = errorCode(event) || 'unknown';
        console.warn('[TTS] error:', code, { lang: opts && opts.lang, voice: opts && opts.voice && opts.voice.name });
        if (code === 'not-allowed') {
            notify('ttsErrBlocked', '🔇 The browser blocked audio. Tap the screen once and try again.');
        } else if (code === 'language-unavailable' || code === 'voice-unavailable') {
            const lang = langName(opts && opts.lang);
            notify('ttsErrNoVoice', '🔇 This device has no {lang} voice.', { lang }, 'noVoice:' + langPrefix(opts && opts.lang));
        } else {
            notify('ttsErrFailed', '🔇 Speech playback failed. Check the device text-to-speech settings and volume.');
        }
    }

    // 발화 직전 점검: 이 기기에 학습 언어 음성이 있는지, 고른 음성이 그 언어인지. 문제가 있어도 재생은 그대로
    // 시도한다(안내만). 음성 목록이 아직 비어 있으면(모바일은 늦게 채워진다) 모르는 것이라 경고하지 않는다.
    function checkVoiceForLang(lang, voice) {
        if (!('speechSynthesis' in window)) return;
        const voices = window.speechSynthesis.getVoices() || [];
        const pre = langPrefix(lang);
        if (!voices.length || !pre) return;
        if (!voices.some((v) => langPrefix(v.lang) === pre)) {
            // "이 기기에 음성이 없다"고 단정하지 않는다 — 브라우저가 내주는 목록에 없을 뿐, 기본 음성(시스템 엔진)은 그 언어를
            // 읽는 경우가 실제로 있다(폰 크롬의 아랍어, 엣지의 모든 언어). 진짜로 못 읽으면 onerror(language-unavailable)나
            // 조용한 실패 감지가 따로 "음성이 없습니다"를 알린다.
            notifyOnce('noLangVoice:' + pre, 'ttsNoListedVoice',
                'ℹ️ No {lang} voice in the list, so the default voice is used. If it sounds wrong, check the installed voice data.', { lang: langName(lang) });
            return;
        }
        // "Multilingual" 음성은 여러 언어를 읽을 수 있어 표시 언어가 달라도 정상이다.
        if (voice && langPrefix(voice.lang) !== pre && !/multilingual/i.test(voice.name || '')) {
            notifyOnce('mismatch:' + voice.name + ':' + pre, 'ttsVoiceMismatch',
                '🔊 The selected voice ({voice}) does not match the study language ({lang}).', { voice: voice.name, lang: langName(lang) });
        }
    }

    // 콘솔에서 App.TTS.Core.diagnose()를 부르면 지금 TTS 상태를 한눈에 보여 준다 — "소리가 안 난다" 제보를 받았을 때
    // 음성 목록이 비었는지, 학습 언어 음성이 있는지, 어떤 음성이 골라졌는지, 엔진이 멈춰 있는지 바로 알 수 있다.
    function diagnose() {
        const ss = ('speechSynthesis' in window) ? window.speechSynthesis : null;
        const voices = (ss && ss.getVoices && ss.getVoices()) || [];
        const lang = resolveLang();
        const pre = langPrefix(lang);
        const sel = document.getElementById('voiceSelect');
        const v = resolveVoice();
        const info = {
            supported: !!ss,
            studyLang: lang,
            totalVoices: voices.length,
            langVoices: voices.filter((x) => langPrefix(x.lang) === pre).map((x) => x.name + ' (' + x.lang + ')'),
            selectedInList: sel ? (sel.value || '(기본)') : null,
            resolvedVoice: v ? v.name + ' (' + v.lang + ')' : null,
            speaking: !!(ss && ss.speaking), pending: !!(ss && ss.pending), paused: !!(ss && ss.paused),
            mobileUA: isMobileUA()
        };
        console.log('[TTS diagnose]', info);
        return info;
    }

    /* ── 조용한 실패 감지 ────────────────────────────────────────────────
     * 일부 브라우저(예: 안드로이드 엣지)는 speechSynthesis 객체는 있는데 음성 목록이 비어 있고 speak()를 해도
     * onstart/onend/onerror 중 아무것도 안 오는 "조용한 실패"를 한다 — 위 onerror 안내는 오류 이벤트가 와야만
     * 뜨므로 이 경우엔 화면에 아무것도 안 나온다. speak() 뒤 일정 시간 안에 onstart가 안 오면 그 사실을 알린다.
     * (모바일은 첫 발화가 원래 느릴 수 있어 여유를 두고, 안내만 하며 재생을 끊지는 않는다.) */
    const START_CHECK_MS = 5000;
    function handleSilentStart(opts) {
        const voices = (window.speechSynthesis && window.speechSynthesis.getVoices && window.speechSynthesis.getVoices()) || [];
        console.warn('[TTS] no start event within ' + START_CHECK_MS + 'ms', { lang: opts && opts.lang, totalVoices: voices.length });
        if (!voices.length) {
            notify('ttsErrNoVoices', '🔇 This browser provides no speech voices. Check the device text-to-speech engine or open the app in Chrome.');
        } else {
            notify('ttsErrSilent', '🔇 Playback did not start. Check the device volume/silent mode and text-to-speech settings.');
        }
    }

    /* ── 음성 진단 ───────────────────────────────────────────────────────
     * 폰에서는 콘솔을 열 수 없어 diagnose()를 못 쓴다 — 설정 팝업의 "음성 진단" 버튼이 이걸 불러, 학습 언어의
     * 짧은 문장을 실제로 한 번 읽혀 보고 (브라우저/음성 목록/언어별 음성 수/시작·종료·오류 이벤트)를 글로 보여 준다.
     * "크롬은 영어만 되고 엣지는 아예 안 된다" 같은 제보를 받았을 때 어느 단계에서 막혔는지 바로 알 수 있다. */
    const TEST_SAMPLE = {
        en: 'Hello', ko: '안녕하세요', ja: 'こんにちは', zh: '你好', es: 'Hola', fr: 'Bonjour',
        de: 'Hallo', it: 'Ciao', pt: 'Olá', ru: 'Привет', ar: 'مرحبا', hi: 'नमस्ते'
    };
    const SELFTEST_TIMEOUT_MS = 6000;

    function browserLabel() {
        const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
        const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iPod/i.test(ua) ? 'iOS'
            : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'macOS' : 'Other OS';
        const br = /EdgA|EdgiOS|Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/i.test(ua) ? 'Samsung Internet'
            : /Firefox|FxiOS/i.test(ua) ? 'Firefox' : /Chrome|CriOS/i.test(ua) ? 'Chrome'
            : /Safari/i.test(ua) ? 'Safari' : 'Unknown browser';
        return br + ' / ' + os;
    }

    // 안드로이드 앱 안의 내장 뷰어(내 파일 등)는 UA에 "; wv)"가 있는데도 Chrome으로 보인다. 이 뷰어는 시스템 음성 목록을
    // 일부만 주거나 아예 안 줘서 "음성을 받았는데 안 보인다"의 원인이 되므로, 진단에서 따로 알린다.
    function isEmbeddedWebView() {
        const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
        return /Android/i.test(ua) && /; wv\)/.test(ua);
    }

    // { en: 3, ko: 1 } → 'en×3, ko×1'
    function voiceLangSummary(voices) {
        const count = {};
        voices.forEach((v) => { const p = langPrefix(v.lang) || '?'; count[p] = (count[p] || 0) + 1; });
        return Object.keys(count).sort().map((p) => p + '×' + count[p]).join(', ');
    }

    function selfTest(done) {
                const ss = ('speechSynthesis' in window) ? window.speechSynthesis : null;
        const head = [browserLabel()];
        if (isEmbeddedWebView()) {
            head.push(App.I18N.pick('⚠️ 앱 안의 내장 뷰어로 열려 있습니다(내 파일 등). 음성 목록이 불완전할 수 있으니 Chrome 앱에서 직접 열어 보세요.',
                '⚠️ Opened in an in-app viewer (e.g. a file manager). The voice list may be incomplete — open it directly in the Chrome app.'));
        }
        if (!ss) {
            head.push(App.I18N.pick('❌ 이 브라우저는 음성 합성(speechSynthesis)을 지원하지 않습니다. 다른 브라우저(크롬 등)로 열어 보세요.',
                '❌ This browser does not support speech synthesis. Try another browser (e.g. Chrome).'));
            done(head.join('\n'));
            return;
        }

        const lang = resolveLang();
        const pre = langPrefix(lang);
        const sample = TEST_SAMPLE[pre] || 'Hello';
        const ev = {};
        let finished = false;
        let timeoutId = null;
        const t0 = Date.now();

        const finishTest = () => {
            if (finished) return;
            finished = true;
            if (timeoutId !== null) { App.Timers.clearTimeout(timeoutId); }
            try { ss.cancel(); } catch (e) { console.warn('[tts_playback.js]', e); }

            const voices = ss.getVoices() || [];
            const langVoices = voices.filter((v) => langPrefix(v.lang) === pre);
            const lines = head.slice();
            lines.push(App.I18N.pick('음성 ' + voices.length + '개 (' + (voiceLangSummary(voices) || '없음') + ')',
                voices.length + ' voices (' + (voiceLangSummary(voices) || 'none') + ')'));
            lines.push(App.I18N.pick(langName(lang) + ' 음성 ' + langVoices.length + '개', langName(lang) + ' voices: ' + langVoices.length)
                + (langVoices.length ? ' — ' + langVoices.slice(0, 3).map((v) => v.name).join(', ') : ''));
            // 폰에서 "받았는데 안 잡힌다"를 가르려면 브라우저가 실제로 준 이름/언어 코드를 봐야 한다(ja가 아닌 코드로 오는지, 엔진이 다른지).
            if (voices.length) {
                lines.push(App.I18N.pick('받은 음성 목록: ', 'Voices received: ') + voices.slice(0, 40).map((v) => v.name + '[' + v.lang + ']').join(', ') + (voices.length > 40 ? ' …' : ''));
            }
            const used = resolveVoice();
            lines.push(App.I18N.pick('사용할 음성: ', 'Voice in use: ') + (used ? used.name + ' (' + used.lang + ')' : App.I18N.pick('(브라우저 기본)', '(browser default)')));
            lines.push(App.I18N.pick('테스트 문장 "' + sample + '": ', 'Test "' + sample + '": ')
                + (ev.start !== undefined ? App.I18N.pick('시작 ' + ev.start + 'ms', 'started ' + ev.start + 'ms') : App.I18N.pick('시작 안 됨', 'never started'))
                + ', ' + (ev.end !== undefined ? App.I18N.pick('끝남', 'finished') : App.I18N.pick('끝 이벤트 없음', 'no end event'))
                + (ev.error ? ', ' + App.I18N.pick('오류 ', 'error ') + ev.error : ''));

            let verdict;
            if (ev.error === 'not-allowed') {
                verdict = App.I18N.pick('❌ 브라우저가 소리를 차단했습니다. 화면을 한 번 터치한 뒤 다시 눌러 보세요.', '❌ The browser blocked audio. Tap the screen once and try again.');
            } else if (ev.error === 'language-unavailable' || ev.error === 'voice-unavailable') {
                verdict = App.I18N.pick('❌ 이 기기에 ' + langName(lang) + ' 음성이 없습니다. 기기 설정의 텍스트 음성 변환(TTS)에서 음성 데이터를 설치하세요.',
                    '❌ This device has no ' + langName(lang) + ' voice. Install the voice data in the device text-to-speech settings.');
            } else if (ev.error) {
                verdict = App.I18N.pick('❌ 음성 엔진 오류(' + ev.error + '). 기기의 TTS 엔진 설정과 음량을 확인하세요.', '❌ Speech engine error (' + ev.error + '). Check the device text-to-speech engine and volume.');
            } else if (ev.start === undefined && !voices.length) {
                verdict = App.I18N.pick('❌ 이 브라우저는 음성 목록을 주지 않고 재생도 시작하지 않습니다. 기기의 TTS 엔진(예: Google 음성 서비스)이 없거나 이 브라우저가 지원하지 않는 것입니다. 크롬으로 열어 보세요.',
                    '❌ This browser provides no voices and never starts playback. The device TTS engine (e.g. Google Speech Services) is missing or unsupported here. Try Chrome.');
            } else if (ev.start === undefined) {
                verdict = App.I18N.pick('❌ 재생이 시작되지 않았습니다. 기기 음량/무음 모드와 TTS 엔진 설정을 확인하세요.', '❌ Playback did not start. Check the device volume/silent mode and text-to-speech settings.');
            } else if (!langVoices.length) {
                verdict = App.I18N.pick('⚠️ 재생은 시작됐지만 음성 목록에 ' + langName(lang) + ' 음성이 없어 기본 음성으로 읽습니다. 그 언어로 제대로 들리는지 직접 확인하세요(잘 들리면 문제없음).',
                    '⚠️ Playback started, but the voice list has no ' + langName(lang) + ' voice, so the default voice is used. Listen to check it sounds right (if it does, all is fine).');
            } else {
                verdict = App.I18N.pick('✅ 정상 동작합니다. 소리가 들렸는지 확인하세요(안 들리면 기기 음량/무음 모드).', '✅ Working. Make sure you heard it (if not, check the device volume/silent mode).');
            }
            lines.push(verdict);
            done(lines.join('\n'));
        };

        const start = () => {
            if (finished) return;
            try {
                const u = new SpeechSynthesisUtterance(sample);
                u.lang = lang;
                const v = resolveVoice();
                if (v) {
                    u.voice = v;
                    if (v.lang && langPrefix(v.lang) === pre) u.lang = String(v.lang).replace('_', '-');   // speak()와 같은 규칙
                }
                u.onstart = () => { if (ev.start === undefined) ev.start = Date.now() - t0; };
                u.onend = () => { ev.end = Date.now() - t0; finishTest(); };
                u.onerror = (e) => { if (!isBenignError(e)) ev.error = errorCode(e) || 'unknown'; finishTest(); };
                ss.speak(u);
            } catch {
                ev.error = 'exception';
                finishTest();
            }
        };

        timeoutId = App.Timers.setTimeout(finishTest, SELFTEST_TIMEOUT_MS);
        // 앞선 발화가 남아 있으면 비우고 잠깐 기다렸다 읽는다(cancel() 직후 speak()가 삼켜지는 것을 피한다).
        if (ss.speaking || ss.pending) {
            try { ss.cancel(); } catch (e) { console.warn('[tts_playback.js]', e); }
            App.Timers.setTimeout(start, 100);
        } else {
            start();
        }
    }

    /* ── 15초 하트비트 ───────────────────────────────────────────────────
     * 데스크톱 크롬/엣지(특히 온라인 음성)는 긴 발화가 약 15초 근처에서 onend도 onerror도 없이 멈추는 알려진
     * 버그가 있다 — 그러면 아래 watchdog이 강제 종료해서 "소리가 중간에 끊기고 다음으로 넘어감"으로 보인다.
     * 발화 중에 10초마다 pause()→resume()을 부르면 엔진이 깨어나 이어 읽는다(짧은 단어는 10초 전에 끝나서 아무 일도
     * 없다). 모바일은 pause()가 제대로 지원되지 않거나 오히려 발화를 끊는 일이 있고, 사파리·파이어폭스에는 이 버그가
     * 없어서 데스크톱 크로미엄에만 켠다. 아이패드는 데스크톱 UA를 쓰지만 "Chrome/"이 없어(Safari, CriOS) 빠진다. */
    const HEARTBEAT_MS = 10000;
    function userAgent() { return (typeof navigator !== 'undefined' && navigator.userAgent) || ''; }
    function isMobileUA() { return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent()); }
    function isDesktopChromium() { return /Chrome\//.test(userAgent()) && !isMobileUA(); }
    function startHeartbeat() {
        if (!isDesktopChromium()) return null;
        return App.Timers.setInterval(() => {
            try {
                if (speechSynthesis.speaking && !speechSynthesis.paused) {
                    speechSynthesis.pause();
                    speechSynthesis.resume();
                }
            } catch (e) { console.warn('[tts_playback.js]', e); }
        }, HEARTBEAT_MS);
    }

    /* ── 재생 시간 어림 (watchdog 상한 계산용) ─────────────────────────────
     * watchdog은 "끝 이벤트가 안 오는 고장" 대비용인데, 상한이 실제 재생 시간보다 짧으면 멀쩡히 읽는 중에 소리를
     * 끊고 다음으로 넘어가 버린다. 글자당 걸리는 시간이 언어마다 크게 달라서 영어 기준(글자당 ~120ms)을 일본어/중국어에
     * 그대로 쓰면 특히 짧다 — 일본어는 한자 하나가 여러 박(あした=明日)이고 중국어도 글자마다 한 음절이라 실제로는
     * 글자당 200~300ms가 걸린다. (30자 일본어 문장: 영어 기준 어림 4초 vs 실제 7~9초 → "읽다 끊기고 넘어감".)
     * watchdog은 정상 재생에서는 발동하지 않는 안전장치라, 넉넉히 잡아도 정상 동작엔 영향이 없다. */
    const CJK_MS_PER_CHAR = 300;
    const CJK_WATCHDOG_CAP_MS = 40000;
    function isCJKStudyLang() {
        const p = langPrefix(resolveLang());
        return p === 'ja' || p === 'zh';
    }
    // 호출부가 영어 기준으로 정한 글자당 ms(defaultMs)를 넘기면, 일본어/중국어일 땐 더 큰 값으로 바꿔 준다.
    function msPerChar(defaultMs) { return isCJKStudyLang() ? Math.max(defaultMs, CJK_MS_PER_CHAR) : defaultMs; }
    // 호출부의 상한(defaultCapMs)도 마찬가지 — 긴 일본어/중국어 문장이 상한에 막혀 잘리지 않게 한다.
    function watchdogCap(defaultCapMs) { return isCJKStudyLang() ? Math.max(defaultCapMs, CJK_WATCHDOG_CAP_MS) : defaultCapMs; }

    // 소리가 실제로 시작하기까지의 여유. 모바일은 첫 발화(특히 일본어 등 음성 데이터를 불러오는 언어)의 시작이
    // 1~3초 늦을 수 있다 — watchdog을 speak() 호출 시점부터 재면 이 대기 시간만큼 재생 시간을 깎아 먹는다.
    // 그래서 처음엔 여유를 더해 걸어 두고, onstart가 오면 그 시점부터 다시 잰다.
    const WATCHDOG_START_GRACE_MS = 3000;

    // 가장 최근 speak() 호출 번호. preCancel 흐름에서 지연(speakDelayMs) 동안 더 최근 호출이 생겼는지 판단한다.
    let speakSeq = 0;
    // 크롬은 지역 변수로만 들고 있는 utterance를 재생 중에 가비지 컬렉션해 onend가 안 오기도 한다 — 다음 발화까지 붙잡아 둔다.
    let liveUtterance = null;

// ⚠️ speakWord/speakWordWithCallback(이 파일)과 speakShadowing(dialog_controls.js)이 함께 쓰는 재생 배관.
// 세 곳이 각자 utterance 생성 + watchdog + cancel() 타이밍을 구현하면 소유자 없는 speechSynthesis를 여러
// 모듈이 다루게 되어 취소/재생이 충돌한다. 콜백 유무·cancel 타이밍·watchdog 상한은 세 함수가 서로 달라
// 억지로 통일하지 않고, "utterance 준비 + watchdog + finish 처리"만 여기 두며 호출부는 옵션만 다르게 넘긴다.
//
// opts:
//   lang, voice, rate, pitch, volume — utterance 속성
//   preCancel(bool) — 먼저 cancel()하고, 지연 뒤 speak()할 때 더 최근 호출이 있으면 건너뛸지
//     (speakWord/speakWordWithCallback: true, speakShadowing: false — 이유는 각 호출부 주석)
//   speakDelayMs(number) — cancel() 후 speak() 전 지연(0이면 즉시)
//   heartbeat(bool) — false면 발화 중 pause/resume 하트비트를 끈다(기본 켜짐, 데스크톱 크로미엄에서만 씀)
//   watchdogMs(number|null) — onend/onerror가 안 올 때 강제 종료할 상한. null/0이면 없음(콜백 없는 speakWord 용)
//   onEnd(fn), onError(fn) — 각각 한 번만 호출(watchdog이 먼저 발동하면 onEnd만)
    function speak(text, opts) {
        opts = opts || {};
        if (!('speechSynthesis' in window)) {
            if (opts.onEnd) opts.onEnd();
            return;
        }

        const mySeq = ++speakSeq;
        let done = false;
        let watchdogId = null;
        let heartbeatId = null;
        let startCheckId = null;
        let started = false;
        let flushRetries = 0;
        const finish = () => {
            if (done) return;
            done = true;
            if (startCheckId !== null) {
                App.Timers.clearTimeout(startCheckId);
            }
            if (watchdogId !== null) {
                App.Timers.clearTimeout(watchdogId);
            }
            if (heartbeatId !== null) {
                App.Timers.clearInterval(heartbeatId);
            }
            if (opts.onEnd) opts.onEnd();
        };

        // watchdog을 (재)건다. 처음엔 시작 대기 여유를 더해 걸고, onstart가 오면 그 시점부터
        // watchdogMs로 다시 건다(위 WATCHDOG_START_GRACE_MS 설명 참고).
        const armWatchdog = (ms) => {
            if (watchdogId !== null) {
                App.Timers.clearTimeout(watchdogId);
            }
            watchdogId = App.Timers.setTimeout(() => {
                try { speechSynthesis.cancel(); } catch (e) { console.warn('[tts_playback.js]', e); }
                finish();
            }, ms);
        };
        if (opts.watchdogMs) armWatchdog(opts.watchdogMs + WATCHDOG_START_GRACE_MS);

        const doSpeak = () => {
            if (done) return;
            if (opts.preCancel) {
                // 지연(speakDelayMs) 동안 더 최근의 speak() 호출이 생겼으면 이번 발화는 건너뛴다 — 그러지 않으면
                // 같은 함수가 연달아 호출됐을 때 단어가 여러 개 큐잉되어 순서대로 다 읽힌다. (speak() 직전에
                // cancel()을 한 번 더 하는 방식으로 막지 않는다 — 크롬/엣지는 cancel() 바로 뒤의 speak()를
                // 삼키는 일이 있어, "cancel → 50ms → cancel → speak" 구조는 오히려 첫 발화를 잃게 만든다.)
                // 건너뛰는 호출도 finish()를 불러 콜백이 정확히 한 번 불리는 계약을 지킨다.
                if (mySeq !== speakSeq) { finish(); return; }
                // 앞선 발화가 아직 안 비워졌으면(모바일 엔진에서 cancel()이 늦게 처리되는 경우) 새 발화가 그 뒤에
                // 큐잉되어 늦거나 안 들린다. 이때만 cancel()을 다시 하되, cancel() 직후 바로 speak()하지 않고
                // 한 번 더 기다린다(최대 2회 — 좀비 상태에서 무한 대기하지 않게).
                if (flushRetries < 2 && (speechSynthesis.speaking || speechSynthesis.pending)) {
                    flushRetries++;
                    try { speechSynthesis.cancel(); } catch (e) { console.warn('[tts_playback.js]', e); }
                    App.Timers.setTimeout(doSpeak, opts.speakDelayMs || 50);
                    return;
                }
            }
            try {
                checkVoiceForLang(opts.lang, opts.voice);
                const utterance = new SpeechSynthesisUtterance(text);
                utterance.lang = opts.lang;
                if (opts.voice) {
                    utterance.voice = opts.voice;
                    // 앱의 학습 언어 코드는 지역까지 못 박혀 있다(ar-SA, pt-PT, zh-CN…). 기기의 음성이 같은 언어의 다른 지역
                    // 코드(ar-XA, pt-BR, zh-TW…)이면, 엔진에 넘어가는 utterance.lang과 고른 음성이 어긋나 "지원 안 함"
                    // 오류가 날 수 있다 — 그래서 같은 언어일 때만 고른 음성의 코드를 따른다. 다른 언어(다국어 음성이
                    // en-US로 일본어를 읽는 경우 등)는 원래 학습 언어 코드를 그대로 둔다.
                    if (opts.voice.lang && langPrefix(opts.voice.lang) === langPrefix(opts.lang)) {
                        utterance.lang = String(opts.voice.lang).replace('_', '-');
                    }
                }
                utterance.rate = opts.rate;
                utterance.pitch = opts.pitch;
                utterance.volume = (opts.volume !== undefined) ? opts.volume : 1.0;
                utterance.onstart = () => {
                    started = true;
                    if (opts.watchdogMs && !done) armWatchdog(opts.watchdogMs);
                };
                utterance.onend = () => finish();
                utterance.onerror = (event) => {
                    handleError(event, opts);
                    if (opts.onError) opts.onError(event);
                    finish();
                };
                liveUtterance = utterance;
                speechSynthesis.speak(liveUtterance);
                // 조용한 실패 감지 — 이벤트가 하나도 안 오는 브라우저를 위해(handleSilentStart 주석 참고). 발화가 끝나면 finish()가 지운다.
                startCheckId = App.Timers.setTimeout(() => { if (!done && !started) handleSilentStart(opts); }, START_CHECK_MS);
                if (opts.heartbeat !== false && heartbeatId === null && !done) heartbeatId = startHeartbeat();
                // 일부 모바일 엔진은 첫 발화 뒤에야 음성 목록을 채운다 — 설정 팝업의
                // 음성 select가 비어 있었다면 이때 한 번 더 채워 준다(js/tts_voices.js).
                if (typeof App.TTS.refreshVoiceListIfEmpty === 'function') {
                    App.Timers.setTimeout(App.TTS.refreshVoiceListIfEmpty, 1000);
                }
            } catch (e) {
                handleError({ error: 'exception', message: String(e && e.message || e) }, opts);
                if (opts.onError) opts.onError(e);
                finish();
            }
        };

        if (opts.preCancel) {
            try { speechSynthesis.cancel(); } catch (e) { console.warn('[tts_playback.js]', e); }
        }

        if (opts.speakDelayMs) {
            App.Timers.setTimeout(doSpeak, opts.speakDelayMs);
        } else {
            doSpeak();
        }
    }

    return {
        cleanText: cleanText,
        resolveLang: resolveLang,
        resolveVoice: resolveVoice,
        resolveRate: resolveRate,
        resolvePitch: resolvePitch,
        speak: speak,
        msPerChar: msPerChar,
        watchdogCap: watchdogCap,
        diagnose: diagnose,
        selfTest: selfTest,
        isBenignError: isBenignError
    };
})();

        function speakWord(word) {
            // word 파라미터가 명시적으로 전달된 경우만 사용
            if (word && typeof word === 'string') {
                // 리포트 등에서 직접 단어를 전달한 경우
                // 일단 그대로 유지
            } else {
                // 카드 클릭 시 - vocabulary 데이터에서 직접 가져오기
                if (App.State.getCurrentMode() === 'dialog' && App.State.getDialogScript().length > 0) {
                    word = App.State.getDialogScript()[App.State.getCurrentIndex()].text;
                } else {
                    const p = App.Pool.getVisiblePool();
                    if (p.length === 0) return;
                    word = p[App.State.getCurrentIndex()].word; // vocabulary 데이터의 word 필드
                }
            }
            
            // ✅ 한글 감지: shouldSkipTTS 함수 사용 (뜻(meaning) 필드가 잘못 들어온 경우 방지)
            if (App.I18N.shouldSkipTTS(word)) {
                return;
            }
            speakLine(word);
        }

        // 카드 파생어·예문 줄(js/render_stats.js)도 쓴다 — 그 줄은 "seeker 구하는 사람"처럼 한글이 섞이는 게 정상이라
        // speakWord의 한글 검사(뜻이 잘못 들어온 경우 거르기)를 거치면 통째로 무음이 된다.
        function speakLine(word) {
            // 학습 언어(currentStudyLang)에 맞는 문자만 남기고 이모지/괄호 등 부가 기호만 제거.
            word = App.TTS.Core.cleanText(word);

            if (!word || word.length === 0) return;

            // preCancel:true + speakDelayMs:50 — cancel() 직후 곧바로 speak()를 부르면
            // 브라우저가 cancel()을 아직 처리 중이라 speak()가 무시될 수 있어서, 먼저 cancel()하고
            // 50ms 뒤에 speak()한다(그 사이 더 최근 호출이 생기면 이번 발화는 건너뛴다 — TTSCore.speak()
            // 내부 주석 참고). watchdog 없음(콜백이 없는 fire-and-forget 용도라 필요 없음).
            App.TTS.Core.speak(word, {
                lang: App.TTS.Core.resolveLang(),
                voice: App.TTS.Core.resolveVoice(),
                rate: App.TTS.Core.resolveRate(0.9),
                pitch: App.TTS.Core.resolvePitch(1.0),
                volume: 1.0,
                preCancel: true,
                speakDelayMs: 50
                // 오류는 TTSCore.speak() 안에서 종류별로 로그·화면 안내한다(정상 취소는 조용히 넘긴다).
            });
        }

        // 콜백 있는 발음 함수 (재생 완료 후 다음 단계로 넘어가야 하는 곳에서 사용)
        function speakWordWithCallback(word, callback) {
            // 한글 감지 (뜻(meaning) 필드가 잘못 들어온 경우 방지)
            if (App.I18N.shouldSkipTTS(word)) {
                if (callback) callback();
                return;
            }
            speakLineWithCallback(word, callback);
        }

        // 깜박이 자동 읽기의 파생어·예문 줄(js/engine_run.js) — speakLine과 같은 이유로 한글 검사를 건너뛴다.
        function speakLineWithCallback(word, callback) {
            // speakWord()와 동일하게 학습 언어 기준으로 문자를 정제한다 (다국어 지원).
            word = App.TTS.Core.cleanText(word);
            if (!word) {
                if (callback) callback();
                return;
            }

            // watchdog 상한은 기본 최대 20초까지, 재생 속도(rate)가 느릴수록 필요한
            // 시간이 늘어나는 걸 반영해 기준 시간(word.length * 120ms)을 rate로
            // 나눠 보정한다 — 긴 문장/느린 속도에서도 다 읽기 전에 안 잘리게 한다.
            const rate = App.TTS.Core.resolveRate(0.9);
            // 글자당 시간과 상한은 언어별로 다르다(일본어/중국어는 더 김 — TTSCore.msPerChar 설명 참고).
            const baseMs = (word.length * App.TTS.Core.msPerChar(120)) / Math.max(0.5, Math.min(2.0, rate));
            const maxMs = Math.min(App.TTS.Core.watchdogCap(20000) / Math.max(0.5, Math.min(1, rate)), Math.max(1800, baseMs));

// preCancel:true + speakDelayMs:50 — speakWord()와 같은 이유(cancel() 직후 speak()하면 무시될 수 있음).
// watchdog은 App.Timers.setTimeout 기반(TTSCore.speak() 내부)이라 engine_run.js의 stopApp()이 부르는
// App.Timers.clearAll()로 확실히 취소된다 — 순수 setTimeout이면 정지 후에도 콜백이 뒤늦게 실행된다.
// (긴 문장이 크롬의 "약 15초 뒤 멈춤" 버그에 걸리는 것은 TTSCore.speak()의 하트비트가 막는다.)
            App.TTS.Core.speak(word, {
                lang: App.TTS.Core.resolveLang(),
                voice: App.TTS.Core.resolveVoice(),
                rate,
                pitch: App.TTS.Core.resolvePitch(1.0),
                preCancel: true,
                speakDelayMs: 50,
                watchdogMs: maxMs,
                onEnd: () => { if (callback) callback(); }
            });
        }

window.App = window.App || {};
window.App.TTS = window.App.TTS || {};
window.App.TTS.speakWord = speakWord;
window.App.TTS.speakLine = speakLine;
window.App.TTS.speakWordWithCallback = speakWordWithCallback;
window.App.TTS.speakLineWithCallback = speakLineWithCallback;
})();

/* =========================================================
 * 구간(/) 분할 재생 UI 바인딩 (App.TTS.SegmentCommon 사용, 구간 재생 로직 자체는 core에 있다)
 * speakShadowing()(dialog_controls.js)의 watchdog 타이머 덕분에 speechSynthesis 에러가 나도
 * 이 순차재생이 멈추지 않고 다음 구간으로 넘어간다 — 이 블록에서 별도 에러 처리를 하지 않는 이유.
 * 위 IIFE와 분리해 둔 것은 위쪽의 TTSCore가 이 UI 없이도(테스트 샌드박스 등) 로드되게 하려는 것.
 * ========================================================= */
(function () {
    if (typeof App.TTS.SegmentCommon === 'undefined') return;

    function getRate() {
        const shadowRate = App.State.getSetting('shadowRate');
        if (shadowRate !== null) return shadowRate || 1.0;
        return parseFloat(App.State.getSetting('ttsRate')) || 1.0;
    }

    function getAutoAdvance() {
        return !!App.State.getSetting('segAutoAdvance');
    }

    const player = App.TTS.SegmentCommon.createPlayer({
        speak: function (text, rate, callback) {
            // 모바일 쉐도잉용 콜백 기반 TTS 함수 재사용 (음성/속도/피치 설정 동일하게 적용)
            window.App.Engine.speakShadowing(text, rate, callback);
        },
        getRate: getRate,
        getAutoAdvance: getAutoAdvance,
        gapMs: 350,
        onStateChange: function (state, wrapId, idx) {
            renderHighlight(state, wrapId, idx);
        }
    });

    function clearHighlights() {
        document.querySelectorAll('.tts-seg-chip.active').forEach(function (el) {
            el.classList.remove('active');
        });
        document.querySelectorAll('.tts-seg-playall').forEach(function (el) {
            el.textContent = '🔊';
            el.classList.remove('playing');
        });
    }

    function renderHighlight(state, wrapId, idx) {
        clearHighlights();
        if (!wrapId) return;

        if (idx >= 0) {
            const chip = document.querySelector('.tts-seg-chip[data-seg-wrap="' + wrapId + '"][data-seg-idx="' + idx + '"]');
            if (chip) chip.classList.add('active');
        }

        const icon = document.querySelector('.tts-seg-playall[data-seg-wrap="' + wrapId + '"]');
        if (!icon) return;

        if (state === 'sequence' || state === 'single') {
            icon.textContent = '⏸';
            icon.classList.add('playing');
        } else if (state === 'paused') {
            icon.textContent = '▶';
        } else {
            icon.textContent = '🔊';
        }
    }

    // 병음 플러그인이 칩 글자에 루비를 얹으면 textContent에 병음까지 들어가 낭독된다.
    function chipText(chip) {
        const copy = chip.cloneNode(true);
        copy.querySelectorAll('rt').forEach(function (rt) { rt.remove(); });
        return copy.textContent;
    }

    // 이벤트 위임: cardWord 안에서 발생하는 칩/재생아이콘 탭 처리
    document.addEventListener('click', function (e) {
        const chip = e.target.closest && e.target.closest('.tts-seg-chip');
        if (chip) {
            e.stopPropagation();
            const wrapId = chip.getAttribute('data-seg-wrap');
            const idx = parseInt(chip.getAttribute('data-seg-idx'), 10);
            const wrapEl = document.getElementById(wrapId);
            if (!wrapEl) return;
            const chips = wrapEl.querySelectorAll('.tts-seg-chip');
            const segs = Array.prototype.map.call(chips, chipText);
            player.playSingle(segs, wrapId, idx);
            return;
        }

        const icon = e.target.closest && e.target.closest('.tts-seg-playall');
        if (icon) {
            e.stopPropagation();
            const wrapId2 = icon.getAttribute('data-seg-wrap');
            const wrapEl2 = document.getElementById(wrapId2);
            if (!wrapEl2) return;
            const chips2 = wrapEl2.querySelectorAll('.tts-seg-chip');
            const segs2 = Array.prototype.map.call(chips2, chipText);
            player.toggleFromIcon(segs2, wrapId2);
            return;
        }
    });

    window.App = window.App || {};
    window.App.TTS = window.App.TTS || {};
    window.App.TTS.segmentPlayer = player;
})();
