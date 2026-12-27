import { catalog, installed, installPack, removePack, IntegrityError } from "./pack-store.js";
import { lookup, translate, release } from "./translator.js";

const transfers = new Map();
const state = {};
function publish() {
  return chrome.runtime.sendMessage({ type: "pack-state", packs: state });
}

// Reconcile the small UI snapshot with actual data on startup. If the browser
// quit during a download, no partial pack is left marked as downloading.
const ready = installed().then(keys => {
  for (const code of keys) state[code] = { status: "ready" };
  return publish();
});

async function download({ code, bytes }) {
  const controller = new AbortController();
  transfers.set(code, controller);
  let received = 0, last = 0;
  state[code] = { status: "downloading", progress: 0 };
  publish();
  try {
    await installPack(code, controller.signal, n => {
      received += n;
      if (performance.now() - last < 250 && received !== bytes) return;
      last = performance.now();
      state[code].progress = Math.floor(received / bytes * 100);
      publish();
    });
    state[code] = { status: "ready" };
  } catch (error) {
    if (controller.signal.aborted) delete state[code];
    else {
      const message = error instanceof IntegrityError ? "File verification failed."
        : error?.name === "QuotaExceededError" ? "Not enough storage." : "Download failed.";
      state[code] = { status: "error", message };
    }
  } finally {
    transfers.delete(code);
    await publish();
  }
}

async function handle(request) {
  await ready;
  const { op, code } = request;
  if (op === "list") return { catalog, state };
  const entry = catalog.find(item => item.code === code);
  if (!entry) return false;
  const status = state[code]?.status;
  if (op === "download" && (!status || status === "error")) {
    download(entry);
    return true;
  }
  if (op === "cancel" && transfers.has(code)) {
    transfers.get(code).abort();
    return true;
  }
  if (status !== "ready") return false;
  if (op === "remove") {
    await removePack(code);
    release(code);
    delete state[code];
    return publish();
  }
  if (op === "translate") return translate(code, request.texts);
  if (op === "lookup") return lookup(code, request);
  return false;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab || message.type !== "to-offscreen") return;
  handle(message.request).then(reply, () => reply(false));
  return true;
});
