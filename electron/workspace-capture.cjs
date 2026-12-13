// Native file dialogs and external apps aren't workspace windows.
const failures = new WeakSet();
let setAffinity;
function applyWindowsExclusion(win, enabled) {
  if (!setAffinity) {
    const path = require('node:path');
    const user32 = require('koffi').load(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'user32.dll'));
    setAffinity = user32.func('int __stdcall SetWindowDisplayAffinity(uintptr_t hwnd, uint32_t value)');
  }
  const bytes = win.getNativeWindowHandle();
  const handle = bytes.length === 8 ? bytes.readBigUInt64LE() : bytes.readUInt32LE();
  return !!setAffinity(handle, enabled ? 0x11 : 0); // WDA_EXCLUDEFROMCAPTURE / WDA_NONE
}

function setWindowExclusion(win, enabled) {
  if (win.isDestroyed()) return;
  failures.add(win);
  win.setContentProtection(enabled);
  // On some Windows hosts the Electron call returns with WDA_NONE, especially
  // before the first show. Verify and apply directly to our own HWND if needed.
  if (win.isContentProtected() !== enabled && process.platform === 'win32' && win.getNativeWindowHandle) {
    applyWindowsExclusion(win, enabled);
  }
  if (win.isContentProtected() !== enabled) throw Error('작업 창의 캡처 설정을 확인하지 못했습니다.');
  failures.delete(win);
}
const incompleteExclusion = windows => windows.some(win => !win.isDestroyed() && failures.has(win));

function changeWorkspaceExclusion(windows, preferences, enabled) {
  if (typeof enabled !== 'boolean') throw Error('작업 창 캡처 설정을 확인하세요.');
  const previous = preferences.value.excludeWorkspaceCapture;
  try {
    for (const win of windows) setWindowExclusion(win, enabled);
    preferences.setCaptureExclusion(enabled);
  } catch {
    let restored = true;
    for (const win of windows) {
      try { setWindowExclusion(win, previous); } catch { restored = false; }
    }
    throw Error(restored ? '변경 사항을 적용하지 못해 이전 캡처 설정을 유지합니다.'
      : '일부 작업 창에 캡처 설정을 적용하지 못했습니다. 송출 전 미리보기를 확인하세요.');
  }
}
module.exports = { setWindowExclusion, changeWorkspaceExclusion, incompleteExclusion };
