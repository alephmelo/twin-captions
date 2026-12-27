import { build } from "esbuild";
import { Resvg } from "@resvg/resvg-js";
import { readFile, writeFile, readdir, copyFile, mkdir, cp, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const dest = "extension/";
for (const dir of ["", "icons", "data", "notices"]) await mkdir(dest + dir, { recursive: true });

for (const file of ["manifest.json", "native.css", "popup.html", "library.html", "library.css", "offline.html"]) {
  await copyFile("src/" + file, dest + file);
}
// Bundle the font subsets into a single local stylesheet. Register them at
// document level so the player's shadow root and both extension pages see them.
const { outputFiles } = await build({
  entryPoints: ["src/fonts.css"], bundle: true, write: false, minify: true,
  loader: { ".woff2": "dataurl" }, target: "chrome119",
});
const fonts = outputFiles[0].text
  .replaceAll("Source Sans 3 Variable", "TC Source Sans 3")
  .replaceAll("Source Serif 4 Variable", "TC Source Serif 4");
await writeFile(dest + "fonts.css", fonts);

const svg = await readFile("src/icon.svg");
for (const width of [16, 32, 48, 128]) {
  const image = new Resvg(svg, { fitTo: { mode: "width", value: width } }).render();
  await writeFile(dest + "icons/" + width + ".png", image.asPng());
}
await build({
  entryPoints: ["src/player.js", "src/content.js", "src/popup.js", "src/library.js", "src/worker.js", "src/offline.js"],
  bundle: true, outdir: dest, format: "iife", target: "chrome119", charset: "utf8",
  loader: { ".css": "text", ".svg": "text" },
  legalComments: "inline", logLevel: "info",
});

async function readDict(dir) {
  const result = Object.create(null);
  for (const file of (await readdir(dir)).sort()) {
    if (/^dict-\d+.json$/.test(file)) Object.assign(result, JSON.parse(await readFile(dir + "/" + file)));
  }
  return result;
}

const deps = "node_modules/";
// Only the packaged worker can execute. Optional downloads are model data.
await cp(deps + "@browsermt/bergamot-translator/worker", dest + "bergamot", { recursive: true, force: true });
await copyFile("src/bergamot-license.txt", dest + "notices/bergamot-license.txt");
const cacheName = dest + "data/ja.json.gz";
const built = await stat(cacheName).catch(() => ({ mtimeMs: 0 }));
if (built.mtimeMs < Math.max((await stat("package-lock.json")).mtimeMs, (await stat("scripts/build.js")).mtimeMs)) {
  const entries = await readDict(deps + "@langle/ja/entries");
  const meanings = await readDict(deps + "@langle/ja-en");
  const table = Object.create(null);
  for (const [word, entry] of Object.entries(entries)) {
    const senses = meanings[word]?.slice(0, 2).map(pair => pair[1]).join(" · ") || "";
    table[word] = [entry[2][0] || "", senses.slice(0, 260)];
  }
  for (const [word, entry] of Object.entries(entries)) {
    for (const alternate of entry[0]) table[alternate] ??= table[word];
  }
  console.log("Bundled Japanese headwords", Object.keys(entries).length);
  await writeFile(cacheName, gzipSync(JSON.stringify(table), { level: 9 }));
}
await cp(deps + "kuromoji/dict", dest + "data", { recursive: true, force: true });
const notices = {
  "@fontsource-variable/source-sans-3/LICENSE": "source-sans-3.txt",
  "@fontsource-variable/source-serif-4/LICENSE": "source-serif-4.txt",
  "kuromoji/LICENSE-2.0.txt": "kuromoji.txt",
  "kuromoji/NOTICE.md": "ipadic.md",
  "doublearray/LICENSE.txt": "doublearray.txt",
  "wanakana/LICENSE": "wanakana.txt",
  "@langle/ja/README.md": "ja.md",
  "@langle/ja/LICENSE": "japanese-license.txt",
  "@langle/ja-en/README.md": "ja-en.md",
  "@langle/ja-en/LICENSE": "dictionary-license.txt",
};
for (const [source, name] of Object.entries(notices)) await copyFile(deps + source, dest + "notices/" + name);
await writeFile(dest + "notices/README.txt", "Source Sans 3 and Source Serif 4 are bundled via Fontsource under the SIL Open Font License. See source-sans-3.txt and source-serif-4.txt.\n" +
  "Bergamot Translator 0.4.9 is bundled unmodified under the Mozilla Public License 2.0. See bergamot-license.txt and https://github.com/browsermt/bergamot-translator for source.\n" +
  "Optional English translation models from Mozilla are distributed under MPL 2.0. See bergamot-license.txt and https://github.com/mozilla/translations for provenance and training code.\n" +
  "Japanese morphology uses kuromoji.js and IPADIC. Romanization uses WanaKana.\n" +
  "The adapted Japanese dictionary in data/ja.json.gz combines headwords, first readings, alternate spellings and up to two abbreviated English glosses from @langle/ja and @langle/ja-en. The dictionary is shared under CC BY-SA 4.0. See ja.md and ja-en.md for full credits, sources and links.\n");
