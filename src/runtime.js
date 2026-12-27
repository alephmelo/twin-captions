// Reloading or disabling an extension can leave its content script alive
// in an open tab. A sleeping service worker still has a valid runtime ID.
const context = new AbortController();
export const contextSignal = context.signal;

export function connected() {
  if (contextSignal.aborted) return false;
  try {
    if (globalThis.chrome?.runtime?.id) return true;
  } catch { /* A revoked binding may itself throw on access. */ }
  context.abort();
  return false;
}

// Chrome can throw synchronously, before an API returns a promise, or
// invalidate a context while the call is outstanding.
export async function extensionCall(run) {
  if (!connected()) return;
  try {
    return await run();
  } catch (error) {
    if (error?.message?.includes("Extension context invalidated")) context.abort();
    else if (connected()) throw error;
  }
}

export function sendMessage(message) {
  return extensionCall(() => chrome.runtime.sendMessage(message)).catch(() => false);
}
