// The isolated and page scripts each get their own controller. Only the
// isolated script can check Chrome, so it sends "dispose" to the page.
const context = new AbortController();
export const contextSignal = context.signal;
export function disconnect() { context.abort(); }

// Reloading or disabling can leave the old script alive in an open tab.
// A sleeping service worker still has a valid runtime ID.
export function connected() {
  if (contextSignal.aborted) return false;
  try {
    if (globalThis.chrome?.runtime?.id) return true;
  } catch { /* A revoked binding may itself throw on access. */ }
  disconnect();
  return false;
}

// Chrome can throw synchronously, before an API returns a promise, or
// invalidate a context while the call is outstanding.
export async function extensionCall(run) {
  if (!connected()) return;
  try {
    return await run();
  } catch (error) {
    if (error?.message?.includes("Extension context invalidated")) disconnect();
    else if (connected()) throw error;
  }
}

export function sendMessage(message) {
  return extensionCall(() => chrome.runtime.sendMessage(message)).catch(() => false);
}
