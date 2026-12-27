import Tokenizer from "kuromoji/src/Tokenizer.js";
import DynamicDictionaries from "kuromoji/src/dict/DynamicDictionaries.js";
import { toHiragana, toRomaji } from "wanakana";

async function unpack(name) {
  const response = await fetch(chrome.runtime.getURL("data/" + name + ".gz"));
  if (!response.ok) throw new Error("Missing packaged dictionary");
  return new Response(response.body.pipeThrough(new DecompressionStream("gzip")));
}

async function prepareJapanese() {
  const dict = new DynamicDictionaries();
  const read = async (name, Type = Uint8Array) => new Type(await (await unpack(name + ".dat")).arrayBuffer());
  const core = await Promise.all([read("base", Int32Array), read("check", Int32Array), read("cc", Int16Array)]);
  dict.loadTrie(core[0], core[1]);
  dict.loadConnectionCosts(core[2]);
  dict.loadTokenInfoDictionaries(...await Promise.all([read("tid"), read("tid_pos"), read("tid_map")]));
  dict.loadUnknownDictionaries(...await Promise.all([read("unk"), read("unk_pos"), read("unk_map"),
    read("unk_char"), read("unk_compat", Uint32Array), read("unk_invoke")]));
  return { tokenizer: new Tokenizer(dict), glosses: await (await unpack("ja.json")).json() };
}

let japanese;
async function analyze(line) {
  japanese ??= prepareJapanese().catch(err => { japanese = null; throw err; });
  const { tokenizer, glosses } = await japanese;
  const tokens = tokenizer.tokenize(line);
  return tokens.map(token => {
    const word = token.surface_form;
    let lemma = token.basic_form;
    if (!lemma || lemma === "*") lemma = word;
    const entry = Object.hasOwn(glosses, lemma) ? glosses[lemma] : null;
    const kana = toHiragana(token.reading || entry?.[0] || word, { passRomaji: true });
    const reading = /[\u3041-\u30fa]/.test(kana) ? kana : "";
    const roman = token.pos === "助詞" && (word === "は" || word === "へ") ? (word === "は" ? "wa" : "e") : toRomaji(reading);
    return { word, lemma, reading, roman, meaning: entry?.[1] || "" };
  });
}

// Keep saved words in extension storage. No page receives the reading list.
let writes = Promise.resolve();
async function save(item) {
  if (!item || typeof item.word !== "string" || !item.word.trim()) return false;
  const record = { id: crypto.randomUUID(), saved: Date.now() };
  for (const field of ["word", "lang", "lemma", "reading", "meaning", "line", "other", "otherLang"]) {
    record[field] = String(item[field] ?? "").slice(0, 1000);
  }
  const { words = [] } = await chrome.storage.local.get("words");
  const previous = words.find(w => w.word === record.word && w.lang === record.lang && w.line === record.line);
  if (previous?.note) record.note = previous.note;
  const keep = words.filter(w => w !== previous);
  await chrome.storage.local.set({ words: [record, ...keep] });
  return true;
}

// A single extension document owns the translation workers and downloads.
// Neither depends on the lifetime of the popup, video or service worker.
const offlinePage = chrome.runtime.getURL("offline.html");
let creating;
async function offline(request) {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [offlinePage] });
  if (!contexts.length && !creating) {
    creating = chrome.offscreen.createDocument({
      url: offlinePage, reasons: ["WORKERS"],
      justification: "Run the local caption translation worker and keep language downloads alive when the popup closes.",
    }).finally(() => { creating = null; });
  }
  if (creating) await creating;
  return chrome.runtime.sendMessage({ type: "to-offscreen", request });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  let task;
  if (msg.type === "offline") task = offline(msg);
  else if (msg.type === "pack-state" && sender.url === offlinePage) {
    // Offscreen documents can use runtime messaging but not chrome.storage.
    task = chrome.storage.local.set({ packs: msg.packs }).then(() => true);
  } else if (msg.type === "japanese" && typeof msg.line === "string" && msg.line.length <= 1200) task = analyze(msg.line);
  else if (msg.type === "save") task = writes = writes.catch(() => {}).then(() => save(msg.item));
  else if (msg.type === "library") task = chrome.tabs.create({ url: chrome.runtime.getURL("library.html") }).then(() => true);
  else if (["note", "remove"].includes(msg.type) && sender.url === chrome.runtime.getURL("library.html")) {
    task = writes = writes.catch(() => {}).then(async () => {
      const { words = [] } = await chrome.storage.local.get("words");
      if (msg.type === "note") {
        const word = words.find(w => w.id === msg.id);
        if (!word) return false;
        word.note = String(msg.value || "").trim().slice(0, 400);
        await chrome.storage.local.set({ words });
      } else await chrome.storage.local.set({ words: words.filter(w => w.id !== msg.id) });
      return true;
    });
  } else return;
  task.then(reply).catch(() => reply(false));
  return true;
});
