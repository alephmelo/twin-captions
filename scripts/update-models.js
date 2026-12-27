// Maintenance only. Builds and ordinary use must never fetch a remote catalog.
// Match the public distributions to the same uncompressed files in Firefox's
// Remote Settings so every model, vocabulary and shortlist has a pinned digest.
import { readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

const root = "https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data";
async function get(path, url) {
  if (path) return JSON.parse(await readFile(path));
  const result = await fetch(url);
  if (!result.ok || result.headers.has("next-page")) throw new Error("Incomplete model catalog");
  return result.json();
}
const { models } = await get(process.argv[2], root + "/db/models.json");
const { data } = await get(process.argv[3], "https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-models/records");
const rows = [];
const parts = { model: "model", lexicalShortlist: "lex", vocab: "vocab", srcVocab: "srcvocab", trgVocab: "trgvocab" };
for (const pair of Object.keys(models).sort()) {
  // Norwegian and Bokmål share a model. Firefox uses the same hbs model for
  // Bosnian, Croatian and Serbian. Keep one copy of each on disk.
  if (!pair.endsWith("-en") || pair === "no-en") continue;
  const model = models[pair].find(m => ["Release", "Release Desktop"].includes(m.releaseStatus));
  if (!model) continue;
  const { files, sourceLanguage: lang, targetLanguage } = model;
  assert.equal(targetLanguage, "en");
  assert.match(lang, /^[a-z]{2,3}(_hant)?$/);
  const code = ({ zh: "zh-Hans", zh_hant: "zh-Hant" })[lang] || lang;
  const { fromLang, version } = data.find(record => record.toLang === "en" && record.fileType === "model" &&
    /^\d+\.\d+$/.test(record.version) && record.attachment.hash === files.model.uncompressedHash);
  assert(files.model.path.endsWith(".intgemm.alphas.bin.gz"));
  const entries = [];
  for (const [part, name] of Object.entries(parts)) {
    if (!files[part]) continue;
    const { path } = files[part];
    assert.match(path, /^models\/[a-z_]+-en\/[\w.-]+\/exported\/[\w.-]+\.(bin|spm)\.gz$/);
    const { attachment } = data.find(a => a.fromLang === fromLang && a.toLang === "en" && a.version === version && a.fileType === name);
    assert.match(attachment.hash, /^[0-9a-f]{64}$/);
    assert(Number.isSafeInteger(attachment.size) && attachment.size > 0 && attachment.size < 100_000_000);
    entries.push('    "' + name + '": ' + JSON.stringify({ path, bytes: attachment.size, sha256: attachment.hash }));
  }
  assert.equal(entries.length, files.vocab ? 3 : 4);
  rows.push('  "' + code + '": {\n    "version": "' + version + '",\n' + entries.join(",\n") + "\n  }");
}
assert(rows.length && models["de-en"] && models["ja-en"]);
await writeFile(new URL("../src/models.json", import.meta.url), "{\n" + rows.join(",\n") + "\n}\n");
console.log("Pinned", rows.length, "desktop translation packs into English.");
