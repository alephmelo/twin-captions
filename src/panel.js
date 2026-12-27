import { el, btn, icon, link, control, mark, picker, searchBox, fold } from "./dom.js";
import { defaults, language, sizeRange } from "./common.js";
import { decodeFile } from "./file.js";
import { MAX_BYTES, timeLabel } from "./cues.js";
import { sendMessage } from "./runtime.js";

const kinds = { sub: "Subtitles", cc: "Closed captions", asr: "Auto-generated", forced: "Selected scenes only", auto: "Auto-translate", file: "Local file" };
const lineName = ["Top line", "Bottom line"];
const nameCache = new Map();
function names(track) {
  const { lang, label, kind } = track;
  if (!nameCache.has(lang)) {
    let own;
    try { own = new Intl.DisplayNames([lang], { type: "language" }).of(lang); } catch { /* Non-BCP language. */ }
    nameCache.set(lang, [language(lang), own || ""]);
  }
  const [english, endonym] = nameCache.get(lang);
  const title = kind === "file" || !english || english === lang ? label : english;
  const detail = [endonym, label].find(s => s && fold(s) !== fold(title) && !/auto.generated|^off$/i.test(s));
  return { title, detail, search: fold([lang, english, label, endonym, kinds[kind]].join(" ")) };
}

function prefRow(label, field) {
  const row = el("div", "pref-row");
  row.append(el("span", "", label), field);
  return row;
}

export function captionSize(send) {
  const node = el("div", "caption-size");
  node.setAttribute("role", "group");
  node.setAttribute("aria-label", "Caption size");
  const smaller = btn("Decrease caption size", "minus", () => send("size", -1));
  const reset = btn("Reset caption size", null, () => send("size", 0), "flat");
  const larger = btn("Increase caption size", "plus", () => send("size", 1));
  smaller.title = "Decrease caption size (Alt+−)";
  reset.title = "Reset to " + defaults.size + "% (Alt+0)";
  larger.title = "Increase caption size (Alt+=)";
  node.append(smaller, reset, larger);
  return { node, update(size) {
    smaller.disabled = size <= sizeRange.min;
    larger.disabled = size >= sizeRange.max;
    reset.textContent = size + "%";
    reset.setAttribute("aria-description", "Current size " + size + "%");
  } };
}

export class Panel {
  constructor(node, send, close) {
    this.node = node;
    this.send = send;
    this.size = captionSize(send);
    this.close = close;
    this.tab = "Languages";
    this.selector = -1;
    this.key = "";
    this.node.classList.add("panel");
    node.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        if (this.selector !== -1) this.back();
        else if (close) close();
        else window.close();
        e.preventDefault();
      }
    });
  }

  update(state, force = false) {
    if (!state?.prefs) return this.empty();
    const prev = this.state;
    const changed = this.key !== state.key;
    if (changed) {
      this.key = state.key;
      this.timingOpen = null;
      this.selector = -1;
      this.tab = "Languages";
    }
    this.state = state;
    if (this.selector !== -1) return;
    if (!force && !changed && prev && prev.version === state.version) {
      if (this.tab === "Transcript") this.highlight();
      if (this.tab === "Languages" && prev.tracks.length !== state.tracks.length) this.draw();
      if (prev.prefs.size === state.prefs.size) return;
      if (this.tab === "Languages") this.size.update(state.prefs.size);
      if (this.tab !== "Settings") return;
    }
    const settings = this.node.querySelector(".settings");
    const focus = settings?.getRootNode().activeElement;
    const label = settings?.contains(focus) && focus.getAttribute("aria-label");
    const scrollTop = settings?.scrollTop;
    this.draw();
    if (settings && this.tab === "Settings") {
      this.node.querySelector(".settings").scrollTop = scrollTop;
      if (label) this.node.querySelector('[aria-label="' + CSS.escape(label) + '"]')?.focus({ preventScroll: true });
    }
  }

  empty() {
    this.state = null;
    this.key = "";
    const header = this.header();
    const card = el("div", "start");
    card.append(el("h2", "", "Choose two languages"), el("p", "", "Open a video on YouTube or Netflix, then select your top and bottom subtitles here."));
    const sites = el("div", "sites");
    sites.append(link("YouTube", "https://www.youtube.com/"), link("Netflix", "https://www.netflix.com/browse"));
    card.append(sites);
    this.node.replaceChildren(header, card, this.footer());
  }

  header() {
    const header = el("header", "brand");
    header.append(mark(), el("h1", "", "Twin Captions"));
    if (this.state) header.append(control("Enable Twin Captions", this.state.prefs.on, on => this.send("prefs", { on })));
    if (this.close) header.append(
      btn("Saved words", "book", () => sendMessage({ type: "library" }), "icon-button compact-library"),
      btn("Close panel", "close", this.close),
    );
    return header;
  }

  footer() {
    const foot = el("footer", "panel-footer");
    foot.append(btn("Saved words", "book", () => sendMessage({ type: "library" }), "flat", true));
    if (this.state) {
      const shortcut = el("span", "shortcut", "Open player menu");
      shortcut.append(el("kbd", "", "Alt + C"));
      foot.append(shortcut);
    } else foot.append(el("span", "shortcut", "Stored locally"));
    return foot;
  }

  back() {
    const previous = this.selector;
    this.selector = -1;
    this.draw();
    this.node.querySelectorAll(".line-choice")[previous]?.focus();
  }

  draw() {
    const nav = el("nav", "tabs");
    for (const name of ["Languages", "Transcript", "Settings"]) {
      const node = btn(name, null, () => { this.tab = name; this.draw(); }, "tab");
      node.setAttribute("aria-pressed", String(this.tab === name));
      nav.append(node);
    }
    const body = el("div", "panel-body");
    this.node.replaceChildren(this.header(), nav, body, this.footer());
    if (this.tab === "Languages") this.languages(body);
    else if (this.tab === "Settings") this.settings(body);
    else this.transcript(body);
  }

  languages(body) {
    const { prefs, tracks, lines, error, loading } = this.state;
    const pair = el("div", "pair");
    for (const [i, line] of lines.entries()) {
      const track = tracks.find(t => t.id === line.id);
      const row = el("div", "line-row");
      const button = btn("Choose " + lineName[i].toLowerCase(), null, () => this.choose(i), "line-choice");
      button.replaceChildren();
      const labels = el("div", "line-label");
      const name = track ? names(track).title : i === 1 && prefs.single ? "Off" : "Choose language";
      const meta = el("span", "line-meta");
      meta.append(el("span", "", lineName[i]));
      const strong = el("strong", "", name);
      strong.dir = "auto";
      labels.append(strong, meta);
      if (track) {
        let detail = kinds[track.kind];
        if (line.mode === "transcript") detail = "Transcript · approximate timing";
        else if (line.mode === "live") detail = line.hasLive ? "Live player text · no seeking" : "Waiting for player captions…";
        else if (line.mode === "missing" && prefs.on && !loading) detail = "Track unavailable";
        else if (line.source) detail += " from " + language(line.source);
        else if (track.kind === "sub" && track.variant && track.variant !== name) detail = track.variant;
        const description = el("span", "line-note", detail);
        if (line.mode === "missing" && prefs.on && !loading) description.classList.add("warn");
        meta.append(description);
      }
      button.append(labels, icon("down"));
      const upload = btn("Import " + lineName[i].toLowerCase() + " subtitles", "file", () => input.click());
      const input = el("input");
      input.type = "file";
      input.accept = ".srt,.vtt,.ttml,.xml,.dfxp,.json,.json3,.ass,.ssa";
      input.hidden = true;
      input.setAttribute("aria-label", "Subtitle file for " + lineName[i].toLowerCase());
      input.addEventListener("change", () => {
        const file = input.files[0];
        input.value = "";
        this.import(i, file);
      });
      row.addEventListener("dragover", e => { e.preventDefault(); row.classList.add("drag"); });
      row.addEventListener("dragleave", () => row.classList.remove("drag"));
      row.addEventListener("drop", e => {
        e.preventDefault();
        row.classList.remove("drag");
        this.import(i, e.dataTransfer?.files[0]);
      });
      row.append(button, upload, input);
      pair.append(row);
    }
    const swap = btn("Swap languages", "swap", () => this.send("swap"), "swap icon-button");
    swap.disabled = !lines[0].id || !lines[1].id;
    pair.append(swap);
    body.append(pair);
    const status = el("div", "status");
    status.setAttribute("role", "status");
    const adjustments = el("div", "timing");
    adjustments.hidden = true;
    if (loading) status.append(el("span", "loader"), this.state.waitingForVideo ? "Waiting for the video…" : "Loading subtitles…");
    else if (error || !tracks.length || lines.some(l => l.mode === "live" && !l.hasLive)) {
      const suggestion = tracks.length ? "No player text yet. Check CC or import a file." : "No tracks found. Import SRT or VTT files.";
      status.append(el("span", "warn", error || suggestion));
      status.append(btn("Retry", null, () => this.send("retry"), "flat"));
    } else if (!prefs.on) status.append(el("span", "", "Turn on Twin Captions or choose a language to start."));
    else {
      adjustments.hidden = !(this.timingOpen ?? lines.some(l => l.offset));
      const timing = btn("Adjust timing", "clock", () => {
        adjustments.hidden = !adjustments.hidden;
        this.timingOpen = !adjustments.hidden;
        timing.setAttribute("aria-expanded", String(!adjustments.hidden));
      }, "flat", true);
      timing.setAttribute("aria-expanded", String(!adjustments.hidden));
      const count = tracks.filter(t => t.kind !== "auto" && t.kind !== "file").length;
      status.append(timing, el("span", "", count + (count === 1 ? " subtitle track" : " subtitle tracks")));
    }
    if (this.state.canMatch) {
      adjustments.append(lines[0].offset === lines[1].offset
        ? this.settingToggle("Match bottom line to top", "matchTiming")
        : el("div", "pref-row", "Different offsets use original timing."));
    }
    for (const [i, line] of lines.entries()) {
      if (!line.id || line.mode === "live") continue;
      const fields = el("div", "stepper");
      const n = line.offset;
      fields.append(btn(lineName[i] + " earlier", "minus", () => this.send("offset", { i, n: n - 0.25 })),
        btn((n > 0 ? "+" : "") + n.toFixed(2) + " s", null, () => this.send("offset", { i, n: 0 }), "flat"),
        btn(lineName[i] + " later", "plus", () => this.send("offset", { i, n: n + 0.25 })));
      adjustments.append(prefRow(lineName[i], fields));
    }
    this.size.update(prefs.size);
    body.append(status, adjustments, this.playback(), prefRow("Caption size", this.size.node),
      this.settingToggle("Pause after each line", "pause"));
  }

  async import(i, file) {
    if (!file) return;
    const fail = msg => { const status = this.node.querySelector(".status"); if (status) status.replaceChildren(el("span", "warn", msg)); };
    if (file.size > MAX_BYTES) return fail("Choose a subtitle file under 8 MB.");
    try {
      const fallback = this.state.tracks.find(t => t.id === this.state.lines[i].id)?.lang;
      const body = await decodeFile(file, fallback);
      const result = await this.send("import", { i, name: file.name, body });
      if (!result?.imported) fail("No timed text found. Try an SRT or VTT file.");
    } catch { fail("Couldn’t open this file. Try the in-player menu."); }
  }

  choose(i) {
    this.selector = i;
    const header = el("header", "selection-title");
    header.append(btn("Back", "back", () => this.back()), el("h2", "", lineName[i] + " language"));
    const list = el("div", "options");
    const { tracks, lines } = this.state;
    const options = tracks.map(t => ({ ...t, ...names(t) })).sort((a, b) =>
      a.title.localeCompare(b.title) || Number(a.kind === "forced") - Number(b.kind === "forced"));
    const select = id => {
      this.selector = -1;
      this.send("choose", { i, id });
    };
    const draw = query => {
      const q = fold(query);
      list.replaceChildren();
      const add = (track, title, detail) => {
        const chosen = (track?.id || null) === lines[i].id;
        const b = btn(title, null, () => select(track?.id || null), "option");
        b.setAttribute("aria-pressed", String(chosen));
        const label = el("div");
        label.append(el("span", "", title));
        if (detail) label.append(el("small", "", detail));
        b.replaceChildren(label);
        if (chosen) b.append(icon("check"));
        list.append(b);
      };
      if (i === 1 && (!q || "off".includes(q))) add(null, "Off", "Show the top line only");
      for (const [name, types] of [["On this video", ["sub", "cc", "asr", "forced", "file"]], ["YouTube auto-translate", ["auto"]]]) {
        const results = options.filter(t => types.includes(t.kind) && t.search.includes(q));
        if (results.length) list.append(el("div", "group-label", name));
        for (const t of results) {
          const note = [t.detail, ["cc", "asr", "forced"].includes(t.kind) ? kinds[t.kind] : null].filter(Boolean).join(" · ");
          add(t, t.title, note);
        }
      }
      if (!list.childElementCount) list.append(el("p", "muted", "No matching language on this video."));
      list.scrollTop = 0;
    };
    const search = searchBox("Search languages", draw);
    this.node.replaceChildren(header, search, list);
    draw("");
    const input = search.querySelector("input");
    input.addEventListener("keydown", e => {
      if (e.key === "Enter" && input.value.trim()) list.querySelector("button")?.click();
      if (e.key === "ArrowDown") { e.preventDefault(); list.querySelector("button")?.focus(); }
    });
    list.addEventListener("keydown", e => {
      if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
      e.preventDefault();
      const options = [...list.querySelectorAll("button")];
      (options[options.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)] || input).focus();
    });
    input.focus();
  }

  settingToggle(label, key) {
    return prefRow(label, control(label, this.state.prefs[key], value => this.send("prefs", { [key]: value }), true));
  }

  settings(body) {
    body.classList.add("settings");
    const { prefs } = this.state;
    const fonts = [["sans", "Source Sans 3"], ["serif", "Source Serif 4"], ["system", "System"]];
    const uiFont = picker("Interface font", [["mixed", "Sans + serif"], ...fonts], prefs.interfaceFont,
      interfaceFont => this.send("prefs", { interfaceFont }));
    const typeface = picker("Subtitle font", fonts, prefs.typeface,
      typeface => this.send("prefs", { typeface }));
    const tone = picker("Bottom line tone", [["white", "White"], ["soft", "Soft white"], ["silver", "Silver"]], prefs.tone,
      tone => this.send("prefs", { tone }));
    body.append(prefRow("Interface font", uiFont), prefRow("Subtitle font", typeface), prefRow("Bottom line tone", tone));
    for (const [name, key, min, max, step] of [
      ["Text size", "size", sizeRange.min, sizeRange.max, sizeRange.step],
      ["Height", "bottom", 4, 60, 1], ["Background", "background", 0, 100, 5],
    ]) {
      const slider = el("input");
      slider.type = "range";
      Object.assign(slider, { min, max, step, value: prefs[key] });
      slider.setAttribute("aria-label", name);
      const controls = el("div", "slider");
      const output = el("span");
      const showValue = () => {
        output.textContent = slider.value + "%";
        slider.style.setProperty("--fill", (slider.valueAsNumber - min) / (max - min) * 100 + "%");
      };
      showValue();
      slider.addEventListener("input", showValue);
      slider.addEventListener("change", () => this.send("prefs", { [key]: Number(slider.value) }));
      controls.append(slider, output);
      body.append(prefRow(name, controls));
    }
    const readings = picker("Japanese readings", [["kana", "Hiragana"], ["roman", "Romaji"], ["off", "Off"]], prefs.reading,
      reading => this.send("prefs", { reading }));
    const reveal = picker("Show bottom line", [["always", "Always"], ["pause", "On pause"], ["hint", "On request"]], prefs.reveal,
      reveal => this.send("prefs", { reveal }));
    body.append(prefRow("Show bottom line", reveal), prefRow("Japanese readings", readings), this.settingToggle("Pause over subtitles", "hover"),
      this.settingToggle("Show player button", "controls"));
  }

  playback() {
    const bar = el("div", "playback");
    const speed = picker("Playback speed", [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map(n => [n, n + "×"]),
      this.state.speed, value => this.send("speed", Number(value)));
    if (speed.selectedIndex < 0) speed.add(new Option(this.state.speed + "×", this.state.speed, true, true));
    for (const [glyph, name] of [["previous", "Previous line"], ["replay", "Replay line"], ["next", "Next line"], ["loop", "Loop line"]]) {
      const button = btn(name, glyph, () => this.send(glyph));
      button.disabled = !this.state.hasCues;
      if (glyph === "loop") button.setAttribute("aria-pressed", String(this.state.loop));
      bar.append(button);
    }
    bar.append(speed);
    return bar;
  }

  async transcript(body) {
    const { hasCues, loading, prefs } = this.state;
    if (!hasCues) {
      body.append(el("p", "muted", !prefs.on ? "Turn on Twin Captions to see the transcript." : loading
        ? "Loading transcript…" : "Select or import a timed subtitle track to see the transcript."));
      return;
    }
    const data = await this.send("transcript");
    if (!body.isConnected || !Array.isArray(data)) return;
    const list = el("div", "transcript-list");
    this.list = list;
    const render = query => {
      const filter = fold(query);
      list.replaceChildren();
      for (let i = 0; i < data.length; i++) {
        const { time, text, other } = data[i];
        if (filter && !fold(text + " " + other).includes(filter)) continue;
        const b = btn("Play from " + timeLabel(time), null, () => this.send("jump", i), "cue-row");
        b.dataset.index = i;
        const copy = el("div");
        const line = el("div", "", text);
        line.dir = "auto";
        copy.append(line);
        if (other) { const otherLine = el("small", "", other); otherLine.dir = "auto"; copy.append(otherLine); }
        b.replaceChildren(el("time", "", timeLabel(time)), copy);
        list.append(b);
        if (list.childElementCount >= 5000) break;
      }
      if (!list.firstChild) list.append(el("p", "muted", "No lines found."));
      this.highlight(true);
    };
    const search = searchBox("Search the transcript", render);
    body.classList.add("study");
    body.append(search, list, this.playback());
    render("");
  }

  highlight(force = false) {
    if (!this.list?.isConnected) return;
    const old = this.list.querySelector(".current");
    const current = this.list.querySelector('[data-index="' + this.state.index + '"]');
    if (!force && current === old) return;
    old?.classList.remove("current");
    old?.removeAttribute("aria-current");
    current?.classList.add("current");
    current?.setAttribute("aria-current", "time");
    if (current && !this.list.matches(":hover")) {
      this.list.scrollTop = current.offsetTop - (this.list.clientHeight - current.clientHeight) / 2;
    }
  }
}
