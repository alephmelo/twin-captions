import models from "./models.json" with { type: "json" };

// The catalog ships with the extension. Never accept a URL or digest from a
// video, a message or the download server itself.
const origin = "https://storage.googleapis.com/storage/v1/b/moz-fx-translations-data--303e-prod-translations-data/o/";
export const catalog = Object.entries(models).map(([code, { version, ...files }]) => ({
  code, bytes: Object.values(files).reduce((sum, file) => sum + file.bytes, 0),
}));

let connection;
async function store(mode, action, signal) {
  connection ??= new Promise((resolve, reject) => {
    const open = indexedDB.open("twin-captions-models", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("packs");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  }).catch(error => { connection = null; throw error; });
  const db = await connection;
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("packs", mode);
    const request = action(tx.objectStore("packs"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || signal?.reason);
    signal?.addEventListener("abort", () => {
      try { tx.abort(); } catch { /* The write already committed. */ }
    }, { once: true });
  });
}

export const installed = () => store("readonly", packs => packs.getAllKeys());
export const readPack = code => store("readonly", packs => packs.get(code));
export const removePack = code => store("readwrite", packs => packs.delete(code));

export class IntegrityError extends Error {}

async function downloadFile({ path, bytes, sha256 }, signal, advance) {
  const response = await fetch(origin + encodeURIComponent(path) + "?alt=media", {
    credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store", signal,
  });
  if (!response.ok || !response.body) throw new Error("Download failed");
  const reader = response.body.pipeThrough(new DecompressionStream("gzip")).getReader();
  const data = new Uint8Array(bytes);
  let offset = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > bytes) {
      await reader.cancel();
      throw new IntegrityError();
    }
    data.set(value, offset);
    offset += value.length;
    advance(value.length);
  }
  if (offset !== bytes) throw new IntegrityError();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  if (digest.some((byte, i) => byte !== parseInt(sha256.slice(i * 2, i * 2 + 2), 16))) throw new IntegrityError();
  return data.buffer;
}

export async function installPack(code, signal, advance) {
  const { version, ...parts } = models[code];
  const files = {};
  for (const [part, file] of Object.entries(parts)) {
    files[part] = await downloadFile(file, signal, advance);
  }
  // One transaction for the entire verified pack. No partial files to clean
  // up if a transfer is cancelled or the browser quits.
  await store("readwrite", packs => packs.put({ version, ...files }, code), signal);
}
