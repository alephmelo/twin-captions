import { el, btn, mark, link } from "./dom.js";
import { Panel, captionSize } from "./panel.js";
import { base, clamp, sliders } from "./common.js";
import { sendMessage } from "./runtime.js";
import panelCSS from "./panel.css";
import overlayCSS from "./overlay.css";

const segmenters = new Map();
function split(text, lang) {
  try {
    if (!segmenters.has(lang)) segmenters.set(lang, new Intl.Segmenter(lang, { granularity: "word" }));
    return Array.from(segmenters.get(lang).segment(text), ({ segment }) => ({ word: segment }));
  } catch { return text.split(/([\p{L}\p{N}\p{M}]+)/u).map(word => ({ word })); }
}

function renderTokens(tokens, reading) {
  const text = el("span", "caption-text");
  let offset = 0;
  for (const token of tokens) {
    const { word, roman } = token;
    const start = offset;
    offset += word.length;
    if (!/[\p{L}\p{N}]/u.test(word)) { text.append(word); continue; }
    let annotation = "";
    if (reading === "roman") annotation = roman;
    if (reading === "kana" && /\p{Script=Han}/u.test(word)) annotation = token.reading;
    const node = el(annotation ? "ruby" : "span", "word", word);
    node.token = { ...token, start };
    if (annotation) node.append(el("rt", "", annotation));
    text.append(node);
  }
  return text;
}

// Keep the word's position in the original subtitle, without ruby readings.
// A wrapped caption can contain two sentences with the same word.
function translationContext({ word, start }, line, lang) {
  let sentence = line;
  try {
    // Treat line wraps as spaces for segmentation while preserving offsets.
    const sentences = new Intl.Segmenter(lang, { granularity: "sentence" }).segment(line.replace(/\n/g, " "));
    const part = sentences.containing(start);
    if (part) {
      sentence = line.slice(part.index, part.index + part.segment.length);
      start -= part.index;
    }
  } catch { /* Use the visible caption for unrecognized language tags. */ }
  const join = ["ja", "zh"].includes(base(lang)) ? "" : " ";
  start = sentence.slice(0, start).trimStart().replace(/\n/g, join).length;
  return { word, start, sentence: sentence.trim().replace(/\n/g, join) };
}

export class Overlay {
  constructor(app, video, container) {
    this.app = app;
    this.video = video;
    this.showOnMove = () => this.showButton();
    this.controller = new AbortController();
    const { signal } = this.controller;
    this.host = el("twin-captions-player");
    this.host.style.cssText = "position:absolute;inset:0;pointer-events:none;display:block;z-index:2147483600;";
    this.root = this.host.attachShadow({ mode: "open" });
    this.ui = el("div", "app");
    this.launcher = btn("Twin Captions (Alt+C)", null, () => this.openPanel(), "launcher");
    this.launcher.replaceChildren(mark());
    this.launcher.title = "Twin Captions (Alt+C)";
    const send = (cmd, value) => app.command(cmd, value);
    this.tools = el("div", "player-tools");
    this.size = captionSize(send);
    this.tools.append(this.launcher, this.size.node);
    this.lines = el("div", "subtitles");
    this.rows = [el("div", "caption"), el("div", "caption")];
    this.hint = btn("Reveal bottom line", null, () => this.reveal(), "reveal");
    this.hint.title = "Reveal until the next line (Alt+R)";
    this.hint.hidden = true;
    this.lines.append(...this.rows, this.hint);
    this.panelEl = el("div", "player-panel");
    this.card = el("div", "lookup");
    this.toast = el("div", "toast");
    this.toast.setAttribute("role", "status");
    this.panelEl.hidden = this.card.hidden = this.toast.hidden = true;
    this.ui.append(this.lines, this.tools, this.card, this.panelEl, this.toast);
    this.root.append(el("style", "", panelCSS + overlayCSS), this.ui);
    this.mount(container);
    document.addEventListener("fullscreenchange", () => this.mount(this.container), { signal });
    this.panel = new Panel(this.panelEl, send, () => this.closePanel());
    this.tokens = new Map();
    this.last = ["", ""];
    for (const type of ["click", "dblclick", "pointerdown", "mousedown", "mouseup", "keydown", "keyup", "keypress", "wheel"]) {
      this.ui.addEventListener(type, event => event.stopPropagation());
    }
    this.ui.addEventListener("keydown", event => {
      if (event.key === "Escape" && !this.card.hidden) { this.closeWord(); event.preventDefault(); }
    });
    this.lines.addEventListener("click", event => {
      const token = event.target.closest(".word")?.token;
      if (token) this.lookup(this.rows.indexOf(event.target.closest(".caption")), token);
    });
    this.lines.addEventListener("pointerenter", () => this.updateHover(true));
    this.lines.addEventListener("pointerleave", () => this.updateHover(false));
    document.addEventListener("pointerdown", event => {
      if (event.composedPath().includes(this.host)) return;
      this.closePanel();
      this.closeWord();
    }, { signal, capture: true });
    video.addEventListener("play", () => { this.closeWord(false); this.updateHint(); }, { signal });
    video.addEventListener("pause", () => this.updateHint(), { signal });
    this.resize = new ResizeObserver(entries => {
      if (entries.some(entry => entry.target !== this.lines)) {
        this.fitVideo();
        this.style();
      }
      // The available space also changes with the player menu and late fonts.
      this.queueFit();
    });
    this.resize.observe(video);
    this.resize.observe(this.lines);
    if (location.hostname === "www.netflix.com") this.resize.observe(this.host);
    this.style();
    this.showButton();
  }

  mount(container) {
    if (this.container !== container) {
      this.container?.removeEventListener("pointermove", this.showOnMove);
      if (this.container?.hasAttribute("data-twin-captions")) {
        this.container.removeAttribute("data-twin-captions");
        container.setAttribute("data-twin-captions", "active");
      }
      this.container = container;
      container.addEventListener("pointermove", this.showOnMove, { signal: this.controller.signal });
      this.ui.classList.toggle("netflix-preview", container.matches("[data-uia='nf-player-wrapper']"));
    }
    // Only descendants of the active fullscreen element are painted.
    const full = document.fullscreenElement;
    const parent = full && full !== this.video && container.contains(full) && full.contains(this.video) ? full : container;
    if (this.host.parentElement !== parent) parent.append(this.host);
    this.fitVideo();
  }

  fitVideo() {
    if (location.hostname !== "www.netflix.com") return;
    // The host sits over the controls, but the menu, words and hit targets
    // belong to the video. Percentages also work inside a scaled player.
    const box = this.host.getBoundingClientRect();
    const video = this.video.getBoundingClientRect();
    if (!box.width || !box.height || !video.width || !video.height) return;
    const inset = [(video.top - box.top) / box.height, (box.right - video.right) / box.width,
      (box.bottom - video.bottom) / box.height, (video.left - box.left) / box.width];
    this.ui.style.inset = inset.map(value => Math.max(0, value * 100) + "%").join(" ");
  }

  queueFit() {
    if (this.fitFrame || this.lines.hidden) return;
    this.fitFrame = requestAnimationFrame(() => {
      this.fitFrame = null;
      const { lines, ui } = this;
      const limit = ui.clientHeight * .96;
      if (!limit || lines.hidden) return;
      // Always start a new cue at the requested size. Only an exceptionally
      // tall block needs smaller type after using the space below it.
      lines.style.removeProperty("font-size");
      if (lines.offsetHeight > limit) {
        let low = 1, high = parseFloat(getComputedStyle(lines).fontSize);
        while (high - low > .5) {
          const size = (low + high) / 2;
          lines.style.fontSize = size + "px";
          if (lines.offsetHeight > limit) high = size;
          else low = size;
        }
        lines.style.fontSize = low + "px";
      }
      lines.style.setProperty("--text-height", lines.offsetHeight + "px");
      if (!this.card.hidden) this.positionWord();
    });
  }

  showButton(showSize = false) {
    this.tools.classList.add("show");
    if (showSize) this.tools.classList.add("sizing");
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.tools.classList.remove("show", "sizing"), showSize ? 1100 : 2300);
  }

  openPanel() {
    if (!this.panelEl.hidden) return this.closePanel();
    this.closeWord();
    this.panelEl.hidden = false;
    this.tools.hidden = true;
    this.panel.update(this.app.status(), true);
  }

  closePanel() {
    if (!this.panelEl.hidden) {
      this.panelEl.hidden = true;
      this.tools.hidden = !this.app.prefs.controls;
      this.showButton();
    }
  }

  message(text, duration = 3400) {
    if (!this.panelEl.hidden) return;
    this.toast.textContent = text;
    this.toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toast.hidden = true; }, duration);
  }

  updateHover(over) {
    if (over && this.app.prefs.hover) {
      if (!this.video.paused) { this.hoverPaused = true; this.app.pause(); }
    } else if (this.hoverPaused) {
      this.hoverPaused = false;
      if (this.card.hidden && this.video.paused) this.app.play();
    }
  }

  style() {
    const prefs = this.app.prefs;
    const width = this.video.clientWidth || 900;
    const size = clamp(width * .031, 16, 54) * prefs.size / 100;
    this.ui.dataset.interfaceFont = prefs.interfaceFont;
    this.lines.dataset.typeface = prefs.typeface;
    this.lines.dataset.tone = prefs.tone;
    this.lines.toggleAttribute("data-reflow", prefs.width != null);
    this.lines.style.setProperty("--width", (prefs.width ?? sliders.width.auto) + "%");
    this.lines.style.setProperty("--bottom", prefs.bottom + "%");
    this.lines.style.setProperty("--size", size + "px");
    this.lines.style.setProperty("--shade", prefs.background / 100);
    if (this.tools.hidden && prefs.controls && this.panelEl.hidden) this.showButton();
    this.tools.hidden = !prefs.controls || !this.panelEl.hidden;
    this.size.update(prefs.size);
    this.launcher.classList.toggle("on", prefs.on);
    this.lines.hidden = !prefs.on;
    if (prefs.hover !== this.pauseOnHover) {
      this.pauseOnHover = prefs.hover;
      this.updateHover(this.lines.matches(":hover"));
    }
    this.updateHint();
  }

  updateHint() {
    const { reveal } = this.app.prefs;
    if (this.revealMode !== reveal) {
      this.revealMode = reveal;
      this.revealed = false;
    }
    const mask = reveal === "hint" || (reveal === "pause" && !this.video.paused);
    const hidden = mask && !!this.bottomText && !this.revealed;
    this.hint.hidden = !hidden;
    this.rows[1].hidden = hidden;
    this.queueFit();
  }

  reveal() {
    if (!this.hint.hidden) {
      this.revealed = true;
      this.updateHint();
    }
  }

  draw(index, text, lang) {
    const row = this.rows[index];
    const ja = base(lang) === "ja";
    const reading = ja ? this.app.prefs.reading : "off";
    const signature = [text, lang, reading].join("\u0000");
    if (this.last[index] === signature) return;
    this.last[index] = signature;
    this.queueFit();
    if (index === 1 && this.bottomText !== text) {
      this.bottomText = text;
      this.revealed = false;
      this.updateHint();
    }
    row.dir = "auto";
    row.lang = lang || "und";
    if (!text) { row.replaceChildren(); return; }
    const draw = tokens => row.replaceChildren(renderTokens(tokens, reading));
    const saved = ja && this.tokens.get(text);
    draw(saved || split(text, lang));
    if (ja && !saved) {
      sendMessage({ type: "japanese", line: text }).then(tokens => {
        if (!Array.isArray(tokens) || !this.host.isConnected) return;
        this.tokens.set(text, tokens);
        if (this.tokens.size > 160) this.tokens.delete(this.tokens.keys().next().value);
        if (this.last[index] === signature) { draw(tokens); this.queueFit(); }
      });
    }
  }

  closeWord(resume = true) {
    if (this.card.hidden) return;
    this.activeWord = null;
    this.card.hidden = true;
    this.card.replaceChildren();
    if (resume && this.resume && this.video.paused) this.app.play();
    this.resume = false;
  }

  lookup(i, token) {
    const { video, card, app } = this;
    this.activeWord = { i, token };
    const lang = app.track(i)?.lang || "und";
    const otherLang = app.track(1 - i)?.lang || "";
    const { word, lemma = word, reading, roman, meaning } = token;
    const line = app.visible[i], other = app.visible[1 - i];
    this.resume = this.resume || this.hoverPaused || !video.paused;
    if (!video.paused) app.pause();
    this.closePanel();
    const header = el("div", "lookup-head");
    const title = el("strong", "", word);
    title.dir = "auto";
    title.lang = lang;
    header.append(title);
    const voice = window.speechSynthesis?.getVoices().find(v => v.localService && base(v.lang) === base(lang));
    if (voice) header.append(btn("Pronounce offline", "speaker", () => {
      const speech = new SpeechSynthesisUtterance(word);
      speech.voice = voice;
      speech.lang = voice.lang;
      speech.rate = .86;
      speechSynthesis.speak(speech);
    }));
    header.append(btn("Close word", "close", () => this.closeWord()));
    card.replaceChildren(header);
    const note = [lemma !== word && lemma, reading !== word && reading, roman].filter(Boolean).join(" · ");
    if (note) card.append(el("div", "lemma", note));
    if (meaning) card.append(el("p", "", meaning));
    const context = translationContext(token, line, lang);
    const code = app.pack(lang);
    const translation = code ? this.translateWord(code, context) : null;
    const actions = el("div", "look-actions");
    const save = btn("Save word", null, async event => {
      if (!event.isTrusted) return;
      save.disabled = true;
      const english = await translation;
      const ok = await sendMessage({ type: "save", item:
        { word, lemma, reading, meaning: meaning || english?.word, lang, line,
          other: other || english?.sentence, otherLang: !other && english?.sentence ? "en" : otherLang } });
      save.textContent = ok ? "Saved" : "Try again";
      save.setAttribute("aria-label", save.textContent);
      save.disabled = ok;
    }, "flat");
    const dict = link("Dictionary", "https://en.wiktionary.org/wiki/" + encodeURIComponent(lemma));
    dict.title = "Look up this word on Wiktionary";
    actions.append(save, dict);
    if (!code) {
      const source = base(lang);
      const target = otherLang && otherLang !== "und" ? otherLang : (source === "en" ? navigator.language : "en");
      const text = context.sentence && context.sentence !== word ? word + "\n" + context.sentence : word;
      const translate = link("Translate", "https://translate.google.com/?" + new URLSearchParams({
        sl: !source || source === "und" ? "auto" : source, tl: base(target), text, op: "translate",
      }));
      translate.title = "Open this word and its sentence in Google Translate";
      actions.append(translate);
    }
    card.append(actions);
    card.hidden = false;
    this.positionWord();
  }

  async translateWord(code, context) {
    const section = el("div", "word-translation", "Translating…");
    section.lang = "en";
    section.setAttribute("role", "status");
    this.card.append(section);
    const result = await sendMessage({ type: "offline", op: "lookup", code, ...context });
    // The viewer may already have selected another word or resumed the video.
    if (!section.isConnected) return result;
    if (result?.word) {
      section.replaceChildren(el("strong", "", result.word));
      if (result.sentence) section.append(el("p", "", result.sentence));
    } else section.textContent = "Translation failed. Check your language pack.";
    this.positionWord();
    return result;
  }

  positionWord() {
    const { card } = this;
    const top = this.lines.offsetTop - card.offsetHeight - 14;
    card.style.top = (top < 10 ? Math.min(this.ui.clientHeight - card.offsetHeight - 10, this.lines.offsetTop + this.lines.offsetHeight + 10) : top) + "px";
  }

  remove() {
    this.controller.abort();
    this.panel.rowObserver?.disconnect();
    this.resize.disconnect();
    cancelAnimationFrame(this.fitFrame);
    clearTimeout(this.hideTimer);
    clearTimeout(this.toastTimer);
    this.host.remove();
    this.tokens.clear();
  }
}
