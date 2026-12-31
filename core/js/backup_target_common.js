/*
 * 역할 구분:
 * - 성격: 공통 로직(브라우저의 파일 저장 기능은 env로 주입 — DOM 접근 없음)
 * - 주 책임: 백업을 "같은 파일에 덮어써서" 옛 백업이 쌓이지 않게 한다(지원하는 브라우저에서만), 아니면 일반 다운로드
 * - DOM 직접 접근: 없음
 * - 플랫폼 의존: File System Access API(showSaveFilePicker, 파일 핸들). PC 크롬/엣지만 지원하고 폰 브라우저는 대부분 지원하지 않는다.
 * - 핸들 보관(IndexedDB)·버튼·안내 문구는 js/backup_target_ui.js가 맡는다.
 */

/* ========== 💾 Backup Target (백업을 같은 파일에 덮어쓰기) ========== */
/**
 * 웹 앱은 다운로드 폴더의 파일을 지울 수 없다. 대신 사용자가 "백업 파일"을 한 번 골라 두면 핸들을 기억했다가
 * 다음 백업부터 그 파일에 덮어쓴다 → 옛 백업이 쌓이지 않는다.
 *
 * 지켜야 할 것:
 *  1. 파일 선택창과 권한 요청은 "사용자 클릭 직후 몇 초 안"에만 열린다. 백업 만드는 데 오래 걸리면 만료되므로
 *     백업 버튼을 누른 즉시(데이터를 읽기 전에) acquire()로 핸들과 권한부터 확보한다.
 *  2. 덮어쓰기는 임시 파일에 다 쓴 뒤 닫을 때 교체된다(createWritable). 도중에 실패하면 abort해 옛 백업을 둔다.
 *  3. 새 백업이 기존 파일보다 훨씬 작으면(빈 새 기기에서 백업 버튼 등) 좋은 백업을 망가뜨리지 않게 덮어쓰기 전에 확인한다.
 *  4. 실패하거나 미지원이면 일반 다운로드로 돌아간다(백업이 안 만들어지는 일은 없다).
 */
(function () {
  "use strict";

  const SHRINK_RATIO = 0.5;            // 새 백업이 기존의 절반 미만이면 확인한다
  const SHRINK_MIN_BYTES = 100 * 1024; // 기존 파일이 이보다 작으면(잡음) 확인하지 않는다

  // env = {
  //   picker: showSaveFilePicker 또는 null(미지원),
  //   load(kind) → 핸들|null, save(kind, handle), forget(kind),
  //   declined() → bool, setDeclined(bool)      // 사용자가 선택창을 닫았으면 다음부터 묻지 않는다(위치 정하기 버튼으로만 다시)
  //   confirmShrink(oldBytes, newBytes) → bool | Promise<bool>,
  //   download(name, parts, mime)               // 일반 다운로드
  // }
  function create(env) {
    function supported() { return typeof env.picker === 'function'; }

    // 백업 버튼을 누른 즉시 부른다. 쓸 수 있는 핸들을 돌려주고, 못 쓰면(미지원/거절/취소) null → 일반 다운로드.
    async function acquire(kind, suggestedName, types) {
      if (!supported()) return null;
      const stored = await env.load(kind).catch(() => null);
      if (stored) {
        try {
          let p = await stored.queryPermission({ mode: 'readwrite' });
          if (p !== 'granted') p = await stored.requestPermission({ mode: 'readwrite' });
          if (p === 'granted') return stored;
        } catch (e) { console.warn('[backup_target_common.js]', e); }
        return null;   // 권한을 안 주면 이번엔 일반 다운로드(핸들은 남겨 둔다)
      }
      if (env.declined()) return null;
      try {
        const handle = await env.picker({ suggestedName, types });
        await env.save(kind, handle);
        return handle;
      } catch (e) {
        // 사용자가 선택창을 닫았거나(AbortError) 보안 조건이 안 맞음 → 일반 다운로드. 닫은 경우엔 다음부터 묻지 않는다.
        if (e && e.name === 'AbortError') env.setDeclined(true);
        return null;
      }
    }

    // 백업 내용(parts: 문자열/Blob 조각 배열 또는 Blob)을 핸들에 덮어쓴다. 어떤 방식으로 저장됐는지 돌려준다:
    // 'overwritten' | 'download' | 'download-fallback' | 'cancelled'
    async function deliver({ handle, kind, parts, name, mime }) {
      const blob = parts instanceof Blob ? parts : new Blob(parts, { type: mime });
      if (!handle) { env.download(name, [blob], mime); return 'download'; }
      let writable = null;
      try {
        const old = await handle.getFile();
        if (old.size >= SHRINK_MIN_BYTES && blob.size < old.size * SHRINK_RATIO && !(await env.confirmShrink(old.size, blob.size))) return 'cancelled';
        writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return 'overwritten';
      } catch (e) {
        console.warn('[backup_target_common.js]', e);
        if (writable) { try { await writable.abort(); } catch { /* 이미 닫힘 */ } }   // 옛 백업을 그대로 둔다
        if (e && e.name === 'NotFoundError') await env.forget(kind).catch(() => { /* 무시 */ });   // 파일이 지워졌거나 옮겨짐 → 다음엔 다시 고르게
        env.download(name, [blob], mime);
        return 'download-fallback';
      }
    }

    return { supported, acquire, deliver };
  }

  window.App = window.App || {};
  window.App.BackupTarget = Object.assign(window.App.BackupTarget || {}, { create, SHRINK_RATIO, SHRINK_MIN_BYTES });
})();
