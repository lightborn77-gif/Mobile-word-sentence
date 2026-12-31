/* =========================================================
 * 백업 알림 판단 (App.BackupReminder)
 * - 앱을 켤 때 "마지막 백업이 N일 전입니다"를 띄울지 정하는 순수 함수만 둔다. 파일을 몰래 만들거나
 *   지우지 않는다(웹앱은 파일을 덮어쓸 수 없어 자동 백업은 다운로드 폴더에 계속 쌓이기만 한다).
 * - 저장 키 두 개(App.Storage): lastBackupAt(ISO, 백업 내려받을 때 기록), backupRemindShownOn(YYYY-MM-DD,
 *   하루 한 번만 띄우려는 표시). 둘 다 전체 백업에 자동으로 포함된다.
 * - core 계층이라 DOM에 의존하지 않는다(화면 연결은 js/backup_restore.js, 테스트는 tests/run-core-tests.js).
 * ========================================================= */
(function () {
  'use strict';

  window.App = window.App || {};

  // 기본 알림 간격(일). 사용자가 메뉴에서 1/3/7/14일/끄기로 바꿀 수 있고(opts.intervalDays, 0=끄기), 값이 없거나 이상하면 이 기본값을 쓴다.
  const INTERVAL_DAYS = 3;

  // 로컬 날짜(YYYY-MM-DD). "하루에 한 번" 판단은 사용자의 달력 기준이어야 해서 UTC가 아니라 로컬을 쓴다.
  function localDateKey(now) {
    const d = new Date(now); // date-lint: now는 ms 숫자
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // 마지막 백업 이후 지난 날수(달력 기준: 어제 밤 백업이면 오늘 아침에 1일). 24시간 단위로 세면 같은 날에도
  // 백업한 시각이 지나야 날수가 올라 알림 뜨는 때가 들쭉날쭉했다. 기록이 없거나 깨졌으면 null. 미래 날짜면 0.
  function daysSince(lastBackupAt, now) {
    const T = window.App.Time;
    const days = T.daysBetween(T.toDateKey(lastBackupAt), localDateKey(now));
    return isNaN(days) ? null : Math.max(0, days);
  }

  // 알림 간격 정규화: 0 이상 정수만 받고(0=알림 끄기), 그 밖의 값은 기본값.
  function _interval(v) {
    const n = Number(v);
    return (v === null || v === undefined || v === '' || !Number.isInteger(n) || n < 0) ? INTERVAL_DAYS : n;
  }

  // 알림 여부. 백업할 데이터가 아직 없으면(처음 설치) 조용히 넘어간다.
  // 반환: { remind, days } — days가 null이면 "백업한 적 없음".
  function check(opts) {
    const now = opts.now == null ? Date.now() : opts.now;
    const days = daysSince(opts.lastBackupAt, now);
    const interval = _interval(opts.intervalDays);
    if (!opts.hasData || interval === 0) return { remind: false, days };
    if (opts.shownOn === localDateKey(now)) return { remind: false, days };
    if (days !== null && days < interval) return { remind: false, days };
    return { remind: true, days };
  }

  window.App.BackupReminder = { INTERVAL_DAYS, localDateKey, daysSince, check };
})();
