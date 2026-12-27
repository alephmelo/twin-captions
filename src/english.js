import { sendMessage } from "./runtime.js";

export const english = { id: "local:en", lang: "en", kind: "offline", label: "English" };

// Keep a small window ahead of the player. A seek replaces the queue, while
// completed translations remain usable for replay and transcript browsing.
export class EnglishLine {
  constructor(code, changed, failed) {
    this.code = code;
    this.changed = changed;
    this.failed = failed;
    this.cache = new Map();
    this.queue = [];
    this.join = code === "ja" || code.startsWith("zh-") ? "" : " ";
  }

  get(text) { return this.cache.get(text) || ""; }

  follow(text, cues, index) {
    if (this.closed || (this.current === text && this.index === index)) return;
    this.current = text;
    this.index = index;
    const next = cues.slice(index + 1, index + 7).map(c => c.text);
    this.queue = [text, ...next];
    this.pump();
  }

  async pump() {
    if (this.closed || this.busy) return;
    const missing = this.queue.filter(text => text && !this.cache.has(text));
    if (!missing.length) return;
    // Show the current cue first, especially after a seek or on a live stream.
    const batch = missing.slice(0, missing[0] === this.current ? 1 : 6);
    this.busy = true;
    await this.translate(batch);
    this.busy = false;
    this.pump();
  }

  async translate(lines) {
    const batch = [...new Set(lines.filter(text => text && !this.cache.has(text)))];
    if (this.closed || !batch.length) return;
    const texts = batch.map(text => text.replace(/\n/g, this.join).slice(0, 4000));
    const result = await sendMessage({ type: "offline", op: "translate", code: this.code, texts });
    if (this.closed) return;
    if (!Array.isArray(result) || result.length !== batch.length) {
      this.closed = true;
      this.failed();
      return;
    }
    batch.forEach((text, i) => this.cache.set(text, result[i]));
    if (this.cache.size > 2000) {
      for (const key of this.cache.keys()) {
        if (!this.queue.includes(key)) this.cache.delete(key);
        if (this.cache.size <= 1800) break;
      }
    }
    if (batch.includes(this.current)) this.changed();
  }

  close() { this.closed = true; }
}
