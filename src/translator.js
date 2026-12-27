import { readPack } from "./pack-store.js";

// Talk only to the packaged Bergamot worker. Its default JS client can fetch
// remote models. Here we transfer the verified buffers straight from IndexedDB.
class Engine {
  constructor(code) {
    this.pair = { from: code, to: "en" };
    this.worker = new Worker("bergamot/translator-worker.js");
    this.pending = new Map();
    this.serial = 0;
    this.worker.onmessage = ({ data: { id, result, error } }) => {
      const job = this.pending.get(id);
      if (!job) return;
      this.pending.delete(id);
      clearTimeout(job.timer);
      if (error) job.reject(new Error("Translation failed"));
      else job.resolve(result);
    };
    this.worker.onerror = () => this.close();
    this.ready = this.load(code);
  }

  call(name, args, transfer = []) {
    if (!this.worker) throw new Error("Translator closed");
    return new Promise((resolve, reject) => {
      const id = ++this.serial;
      this.worker.postMessage({ id, name, args }, transfer);
      this.pending.set(id, { resolve, reject, timer: setTimeout(() => this.close(), 20000) });
    });
  }

  async load(code) {
    const [, files] = await Promise.all([
      this.call("initialize", [{ cacheSize: 0, useNativeIntGemm: false }]), readPack(code),
    ]);
    const { model, lex: shortlist, vocab, srcvocab, trgvocab } = files;
    const vocabs = vocab ? [vocab] : [srcvocab, trgvocab];
    await this.call("loadTranslationModel", [this.pair, { model, shortlist, vocabs }], [model, shortlist, ...vocabs]);
  }

  close() {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = null;
    for (const job of this.pending.values()) {
      clearTimeout(job.timer);
      job.reject(new Error("Translator closed"));
    }
    this.pending.clear();
    if (engines.get(this.pair.from) === this) engines.delete(this.pair.from);
  }
}

const engines = new Map();
export function release(code) { engines.get(code)?.close(); }

async function run(code, texts) {
  const engine = engines.get(code) || new Engine(code);
  engines.delete(code);
  engines.set(code, engine);
  // A second language can stay warm for lookups or a second playing tab.
  if (engines.size > 2) {
    const unused = [...engines.values()].find(e => e.idle && e !== engine);
    unused?.close();
  }
  clearTimeout(engine.idle);
  engine.idle = null;
  try {
    await engine.ready;
    const results = await engine.call("translate", [{ models: [engine.pair], texts }]);
    return results.map(r => r.target.text.trim());
  } catch (error) {
    engine.close();
    throw error;
  } finally {
    if (engine.worker && !engine.pending.size) engine.idle = setTimeout(() => engine.close(), 90000);
  }
}

export function translate(code, texts) {
  if (!Array.isArray(texts) || !texts.length || texts.length > 8 ||
      !texts.every(text => typeof text === "string" && text.length <= 4000 && text.trim())) return false;
  return run(code, texts.map(text => ({ text, html: false })));
}

function escape(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// Bergamot can carry a formatting tag to its corresponding translated phrase.
// Only the selected span is marked. Never interpret returned HTML in the page.
export async function lookup(code, { word, sentence, start }) {
  if (typeof sentence !== "string" || !sentence || sentence.length > 4000 ||
      typeof word !== "string" || !word || word.length > 500) return false;
  const texts = [{ text: word, html: false }];
  if (sentence !== word) {
    texts.push({ text: sentence, html: false });
    if (Number.isInteger(start) && start >= 0 && sentence.startsWith(word, start)) {
      const tagged = escape(sentence.slice(0, start)) + "<b>" + escape(word) + "</b>" + escape(sentence.slice(start + word.length));
      texts.push({ text: tagged, html: true });
    }
  }
  const [literal, line, marked = ""] = await run(code, texts);
  const phrase = [...marked.matchAll(/<b>(.*?)<\/b>/gs)].map(m => m[1]).join(" ")
    .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")
    .replace(/^[\s.,!?:;]+|[\s.,!?:;]+$/g, "");
  return { word: phrase || literal, sentence: line || "" };
}
