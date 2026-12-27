import { mkdir, readFile, rm, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { strict as assert } from "node:assert";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const manifest = JSON.parse(await readFile("extension/manifest.json", "utf8"));
assert.equal(manifest.version, JSON.parse(await readFile("package.json", "utf8")).version);
assert.deepEqual(manifest.permissions, ["storage", "offscreen"]);
assert(!manifest.host_permissions && !manifest.optional_host_permissions &&
  !manifest.externally_connectable && !manifest.web_accessible_resources);
for (const script of manifest.content_scripts) {
  assert.deepEqual(script.matches, ["https://www.youtube.com/*", "https://www.netflix.com/*"]);
}
// An explicit file list keeps test output and any browser-generated metadata
// out of the installation package, even after loading it unpacked in Brave.
const files = [
  "manifest.json", "fonts.css", "native.css", "player.js", "content.js", "worker.js", "popup.html", "popup.js",
  "library.html", "library.js", "library.css", ...Object.values(manifest.icons),
  "offline.html", "offline.js", "bergamot/translator-worker.js", "bergamot/bergamot-translator-worker.js",
  "bergamot/bergamot-translator-worker.wasm", "notices/bergamot-license.txt",
  ...["base", "cc", "check", "tid", "tid_map", "tid_pos", "unk", "unk_char", "unk_compat",
    "unk_invoke", "unk_map", "unk_pos"].map(name => "data/" + name + ".dat.gz"),
  "data/ja.json.gz",
  ...["README.txt", "dictionary-license.txt", "japanese-license.txt", "doublearray.txt", "ipadic.md",
    "ja.md", "ja-en.md", "kuromoji.txt", "wanakana.txt", "source-sans-3.txt", "source-serif-4.txt"].map(name => "notices/" + name),
].sort();
for (const file of files) {
  const local = "extension/" + file;
  assert((await stat(local)).size > 0, "Empty file " + file);
  if (!/\.(gz|png|wasm)$/.test(file)) {
    let source = await readFile(local, "utf8");
    // Emscripten's virtual filesystem has a literal, synthetic HOME entry.
    if (file === "bergamot/bergamot-translator-worker.js") source = source.replace('"HOME": "/home/web_user"', "");
    assert(!/(?:\/Users\/|\/home\/|Brave-Browser\/|\.pem\b|BEGIN PRIVATE KEY|\.dioco\.io|languagereactor\.com)/i.test(source), file);
  }
}
await mkdir("dist", { recursive: true });
const out = resolve("dist/twin-captions.zip");
await rm(out, { force: true });
execFileSync("zip", ["-q", "-X", out, ...files], { cwd: "extension" });
execFileSync("unzip", ["-tq", out]);
const packed = execFileSync("unzip", ["-Z1", out], { encoding: "utf8" }).trim().split("\n");
assert.deepEqual(packed, files);
console.log("Verified " + files.length + " files in dist/twin-captions.zip");
