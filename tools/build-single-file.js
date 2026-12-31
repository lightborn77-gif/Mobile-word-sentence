/* =========================================================
 * index.html + css + js 전부를 한 파일(word-and-sentence.html)로 합친다.
 *
 * 왜 필요한가: 폰에서 파일 관리자로 index.html을 탭해 열면 브라우저가 content:// 로
 * 그 파일 "하나"만 열어서, 옆의 css/·js/·core/ 폴더를 못 읽는다(스타일도 스크립트도
 * 안 붙어 화면이 분해되어 나오고 음성 목록도 안 채워짐). 한 파일에 다 넣으면 폰으로
 * 이 파일 하나만 옮겨도 열린다.
 *
 * 사용: node tools/build-single-file.js            → word-and-sentence.html (가벼운 기본판)
 *       node tools/build-single-file.js --offline   → ws_mobile_single_offline.html
 *         (위와 같되 PDF.js 본체·워커·한중일 글자 지도·대체 글꼴을 base64 데이터로 함께 넣어
 *          인터넷 없이도 PDF 불러오기가 된다. 약 4MB 커진다. 자세한 건 core/js/pdf_loader.js)
 *       (또는 tools/build-single-file.bat 더블클릭 — 두 파일을 모두 만든다)
 * 소스(index.html, css/, js/, core/js/)를 고친 뒤에는 다시 실행해서 갱신할 것 —
 * 두 단일 파일 모두 생성물이라 직접 고치지 않는다.
 *
 * 하는 일은 index.html의 <link rel="stylesheet" href="…">와 <script src="…"></script>를
 * 같은 순서 그대로 인라인 <style>/<script>로 바꾸는 것뿐이다(로드 순서가 중요한
 * 프로젝트라 순서는 절대 안 건드림). 외부 URL(CDN)은 그대로 둔다.
 * ========================================================= */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// WS_SINGLE_OUT: 테스트(run-browser-smoke-tests.js)가 "지금 소스로 새로 빌드한 결과"를
// 임시 경로에 만들어 기존 word-and-sentence.html과 비교(낡았는지 검사)할 때만 쓴다.
const OFFLINE = process.argv.includes('--offline');
const OUT = process.env.WS_SINGLE_OUT || path.join(ROOT, OFFLINE ? 'word-and-sentence_offline.html' : 'word-and-sentence.html');

function read(rel) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) throw new Error('파일이 없음: ' + rel);
    return fs.readFileSync(full, 'utf8').replace(/^﻿/, '');
}

// 인라인 <script>/<style> 안에서 HTML 파서가 닫는 태그로 오해하는 것만 막는다.
function escapeForScript(js) { return js.replace(/<\/(script)/gi, '<\\/$1'); }
function escapeForStyle(css) { return css.replace(/<\/(style)/gi, '<\\/$1'); }

let html = read('index.html');
let scriptCount = 0, cssCount = 0;

html = html.replace(/<link\s+rel="stylesheet"\s+href="([^"]+)"\s*\/?>/g, (m, href) => {
    if (/^(https?:)?\/\//.test(href)) return m;
    cssCount++;
    return '<style>\n' + escapeForStyle(read(href)) + '\n</style>';
});

// data-optional이 붙은 스크립트(plugins/ 아래 선택 플러그인)는 파일이 없으면 에러 대신 조용히
// 뺀다 — 플러그인 폴더를 지운 채로도 단일 파일이 만들어져야 "떼었다 붙였다"가 되기 때문이다.
let skippedOptional = 0;
html = html.replace(/<script\s+src="([^"]+)"(\s+data-optional)?\s*><\/script>/g, (m, src, optional) => {
    if (/^(https?:)?\/\//.test(src)) return m;
    if (optional && !fs.existsSync(path.join(ROOT, src))) { skippedOptional++; return ''; }
    scriptCount++;
    return '<script>\n/* ' + src + ' */\n' + escapeForScript(read(src)) + '\n</script>';
});

// 인라인되지 않고 남은 상대경로 참조가 있으면 폰에서 또 깨지므로 여기서 실패시킨다.
const leftover = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="(?!https?:|\/\/|#|data:)([^"]+)"/g)].map(x => x[1]);
if (leftover.length) throw new Error('인라인 안 된 상대경로 참조: ' + leftover.join(', '));

// ── 오프라인판: PDF 자료를 "실행되지 않는 JSON 데이터 덩어리"로 </body> 앞에 넣는다 ──
// pdf_loader.js의 버전 문자열(3.11.174)과 같은 버전의 node_modules/pdfjs-dist 파일을 쓴다.
// 형식: { version, lib, worker, cmaps: {이름: base64}, fonts: {파일명: base64}, licenses }
// (cmaps는 .bcmap 확장자를 뗀 이름 — PDF.js가 이름으로 요청한다)
function buildPdfPack() {
    const dir = path.join(ROOT, 'node_modules', 'pdfjs-dist');
    const ver = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
    const loaderVer = (read('core/js/pdf_loader.js').match(/pdf\.js\/([\d.]+)\/pdf\.min\.js/) || [])[1];
    if (ver !== loaderVer) throw new Error('node_modules/pdfjs-dist ' + ver + ' ≠ pdf_loader.js의 ' + loaderVer);
    const b64 = (f) => fs.readFileSync(f).toString('base64');
    const pack = { version: ver, lib: b64(path.join(dir, 'build/pdf.min.js')),
        worker: b64(path.join(dir, 'build/pdf.worker.min.js')), cmaps: {}, fonts: {}, licenses: {} };
    // readdirSync 순서는 OS마다 다르다(윈도우=대소문자 무시 알파벳순, 리눅스=디렉터리 순서) — 정렬해야 어디서 빌드해도 같은 파일이 나온다.
    for (const f of fs.readdirSync(path.join(dir, 'cmaps')).sort()) {
        if (f.endsWith('.bcmap')) pack.cmaps[f.slice(0, -'.bcmap'.length)] = b64(path.join(dir, 'cmaps', f));
    }
    for (const f of fs.readdirSync(path.join(dir, 'standard_fonts')).sort()) {
        const full = path.join(dir, 'standard_fonts', f);
        if (/^LICENSE/.test(f)) pack.licenses[f] = fs.readFileSync(full, 'utf8');
        else pack.fonts[f] = b64(full);
    }
    pack.licenses['pdfjs-LICENSE'] = fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8');
    return pack;
}
let packInfo = '';
if (OFFLINE) {
    const pack = buildPdfPack();
    const json = JSON.stringify(pack);
    if (/<\/script/i.test(json)) throw new Error('PDF 데이터에 </script 가 들어 있음');
    // 인라인 JS 문자열 안(예: 인쇄 창 HTML)에도 '</body>'가 있으므로 반드시 "마지막" 것에 넣는다.
    const bodyEnd = html.lastIndexOf('</body>');
    if (bodyEnd < 0) throw new Error('</body>를 찾지 못함');
    html = html.slice(0, bodyEnd) + '<script type="application/json" id="wsPdfPack">' + json + '</script>\n' + html.slice(bodyEnd);
    packInfo = ' [PDF 내장: cmaps ' + Object.keys(pack.cmaps).length + '개, 글꼴 ' + Object.keys(pack.fonts).length + '개]';
}

fs.writeFileSync(OUT, html, 'utf8');
console.log('OK  CSS ' + cssCount + '개 + JS ' + scriptCount + '개 → ' + path.basename(OUT) +
    ' (' + (Buffer.byteLength(html) / 1024).toFixed(0) + ' KB)' +
    packInfo + (skippedOptional ? ' — 없는 선택 플러그인 스크립트 ' + skippedOptional + '개는 뺌' : ''));
