/* =========================================================
 * Viewport/Keyboard 대응
 * - 왜: .bottom-nav가 position:fixed; bottom:0인데, 가상 키보드(타이핑 연습의 textarea 등)가 올라오면
 *   레이아웃 뷰포트는 그대로고 "보이는" 영역(visualViewport)만 줄어드는 브라우저가 많아 하단 바가 키보드
 *   뒤에 가려지거나 중간에 뜬다.
 * - 입력창에 포커스가 있고 확대 상태가 아닐 때만, visualViewport의 resize/scroll/포커스 변화에서 두 뷰포트 바닥의 차이
 *   (키보드 높이)를 --kb-inset CSS 변수로 올려 .bottom-nav의 bottom에 반영한다(css/05-bars.css).
 * - orientationchange/resize도 듣는다 — 회전 직후 치수 갱신이 늦는 기기가 있어 약간 지연 후 한 번 더 계산한다.
 * - visualViewport 미지원 브라우저는 --kb-inset이 0이라 순수 bottom:0 그대로다.
 * ========================================================= */

(function () {
'use strict';

    function _setVar(name, value) {
        document.documentElement.style.setProperty(name, value);
    }

    // 입력창에 포커스가 있을 때만 키보드로 본다 — 확대(핀치)·주소창 변화로도 두 뷰포트 높이가 어긋나는데,
    // 그 값이 남으면 하단 바가 위로 뜬 채 굳고 아래가 빈다. 키보드가 닫힐 때 resize 이벤트가 안 오는 기기도 있어 포커스 이탈로 푼다.
    function _isTyping() {
        var el = document.activeElement;
        if (!el) return false;
        var tag = el.tagName;
        return tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable ||
            (tag === 'INPUT' && !/^(button|checkbox|radio|range|submit|reset|file|image|color)$/i.test(el.type));
    }

    function _applyViewportMetrics() {
        var vv = window.visualViewport;
        if (vv && _isTyping() && Math.abs(vv.scale - 1) < 0.01) {
            var kbInset = Math.max(0, window.innerHeight - (vv.height + vv.offsetTop));
            _setVar('--kb-inset', kbInset + 'px');
        } else {
            _setVar('--kb-inset', '0px');
        }
    }

    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', _applyViewportMetrics);
        window.visualViewport.addEventListener('scroll', _applyViewportMetrics);
    }
    document.addEventListener('focusin', _applyViewportMetrics);
    // 포커스가 옮겨 가는 중엔 activeElement가 body라 잠깐 뒤에 다시 잰다.
    document.addEventListener('focusout', function () { setTimeout(_applyViewportMetrics, 100); });
    window.addEventListener('resize', _applyViewportMetrics);
    window.addEventListener('orientationchange', function () {
        // 회전 직후 일부 기기는 치수 갱신이 한 프레임 늦게 반영된다.
        setTimeout(_applyViewportMetrics, 50);
    });
    _applyViewportMetrics();
})();
