import { EVENT, RESULT, movieKey, findVideo, defaults, autoPair, choice, clamp, sliders, packCode, base } from "./common.js";
import { parseTrack, timeline, indexCues, cursor, active, matchTiming, subtitleText } from "./cues.js";
import { Overlay } from "./overlay.js";
import { fileLanguage } from "./file.js";
import { connected, contextSignal, extensionCall } from "./runtime.js";
import { english, EnglishLine } from "./english.js";

const youtube = location.hostname === "www.youtube.com";
const waiting = new Map();

document.addEventListener(RESULT, e => {
  if (typeof e.detail !== "string") return;
  try {
    const { id, data } = JSON.parse(e.detail);
    waiting.get(id)?.(data);
  } catch { /* Ignore unrelated page events. */ }
}, { signal: contextSignal });

function postToPlayer(message) {
  document.dispatchEvent(new CustomEvent(EVENT, { detail: JSON.stringify(message) }));
}

function player(cmd, key, props) {
  if (contextSignal.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    const id = crypto.randomUUID();
    const timer = setTimeout(() => finish(null), cmd === "load" ? 42000 : 1600);
    function finish(data) {
      clearTimeout(timer);
      waiting.delete(id);
      resolve(data);
    }
    waiting.set(id, finish);
    postToPlayer({ cmd, key, id, ...props });
  });
}

function line(id = null, offset = 0) { return { id, offset, mode: "idle", cues: [] }; }
function liveText(container) {
  if (youtube) {
    const nodes = document.querySelectorAll("#movie_player .ytp-caption-segment");
    return Array.from(nodes, el => el.textContent.trim()).filter(Boolean).join(" ").slice(0, 1000);
  }
  // Read just one layer of the active player. A combined selector can match
  // the same dialogue twice, once on the parent and once on its child.
  let nodes = container.querySelectorAll(".player-timedtext-text-container");
  if (!nodes.length) nodes = container.querySelectorAll(".player-timedtext");
  return Array.from(nodes, el => subtitleText(el).trim()).filter(Boolean).join("\n").slice(0, 1000);
}
function getContainer(video) {
  if (youtube) return video.closest("#movie_player") || video.parentElement;
  // Netflix's canvas and playback controls can be siblings in separate
  // stacking contexts. Prefer their common watch surface over the nearest layer.
  return video.closest(".watch-video") || video.closest("[data-uia='nf-player-wrapper']") ||
    video.closest(".watch-video--player-view") || video.closest(".nf-player-container, [data-uia='player']") ||
    video.closest("[data-uia='video-canvas']") || video.parentElement;
}

class Session {
  constructor(key, video, prefs, packs) {
    this.key = key;
    this.video = video;
    this.prefs = prefs;
    this.packs = packs;
    this.pendingLayout = {};
    this.tracks = [];
    this.files = new Map();
    this.lines = [line(), line()];
    this.visible = ["", ""];
    this.loading = false;
    this.error = "";
    this.version = 0;
    this.generation = 0;
    this.loop = -1;
    this.index = -1;
    this.lastTime = -1;
    this.overlay = new Overlay(this, video, getContainer(video));
    this.clockDelta = 0;
    if (!youtube) {
      // Netflix refreshes its episode clock on timeupdate. Read it after the
      // player's listeners, then follow the smooth media clock between events.
      this.alignClock = () => {
        if (!this.anchor()) return;
        clearTimeout(this.clockTimer);
        this.clockTimer = setTimeout(() => this.tick(true), 0);
      };
      video.addEventListener("timeupdate", this.alignClock);
      this.resume = () => { this.holdEnd = false; };
      video.addEventListener("play", this.resume);
      this.resetClock = () => {
        this.lastTime = -1;
        this.pausedEnd = null;
        this.nextClockCheck = 0;
      };
      video.addEventListener("seeking", this.resetClock);
    }
    this.tickTimer = setInterval(() => this.tick(), 60);
    this.nextCheck = 0;
    this.refresh();
  }

  track(i) {
    const id = this.lines[i]?.id;
    return id === english.id ? english : this.tracks.find(t => t.id === id);
  }
  pack(lang) {
    if (!lang) return null;
    const code = packCode(lang);
    return this.packs[code]?.status === "ready" ? code : null;
  }

  packsChanged(packs) {
    this.overlay.panel.packs?.update(packs);
    const before = this.lines.map((l, i) => this.pack(this.track(i)?.lang));
    this.packs = packs;
    const changes = before.map((code, i) => this.pack(this.track(i)?.lang) !== code);
    if (!changes.some(Boolean)) return;
    const previous = this.lines.map(l => l.id);
    this.syncEnglish();
    if (this.lines.some((l, i) => l.id !== previous[i])) {
      this.load();
      return;
    }
    const open = this.overlay.activeWord;
    if (open && changes[open.i]) this.overlay.lookup(open.i, open.token);
    this.notify();
  }

  nativeEnglish() {
    return this.tracks.find(t => base(t.lang) === "en" && !["auto", "file", "forced"].includes(t.kind));
  }

  suggested() {
    const { prefs, tracks } = this;
    const side = prefs.pair.findIndex(p => p?.kind === "offline");
    if (side >= 0 && !prefs.single) {
      const [source] = autoPair(tracks, { single: true, pair: [prefs.pair[1 - side], null] });
      const target = this.pack(source?.lang) ? english : this.nativeEnglish();
      if (target && source && target.id !== source.id) return side ? [source, target] : [target, source];
      return [source, null];
    }
    return autoPair(tracks, prefs);
  }

  // The generated line always follows the other selected track, including
  // after swaps and imports. Never replace an explicitly chosen third language.
  syncEnglish() {
    const { pair, single } = this.prefs;
    const side = this.lines.findIndex(l => l.id === english.id);
    if (side >= 0) {
      const fallback = this.nativeEnglish();
      if (this.pack(this.track(1 - side)?.lang) && (!fallback || pair[side]?.kind === "offline")) return;
      this.lines[side] = line(fallback?.id !== this.lines[1 - side].id ? fallback?.id : null);
      if (!this.lines[0].id) this.lines.reverse();
      return;
    }
    if (single) return;
    const saved = pair.findIndex(p => p?.kind === "offline");
    if (saved === 0 && !this.lines[1].id && this.pack(this.track(0)?.lang)) {
      this.lines = [line(english.id), this.lines[0]];
    } else if (saved >= 0 && this.pack(this.track(1 - saved)?.lang) &&
        (!this.lines[saved].id || base(this.track(saved)?.lang) === "en")) {
      this.lines[saved] = line(english.id);
    } else if (saved < 0 && !this.nativeEnglish() && this.pack(this.track(0)?.lang) &&
        (!pair[1] || (base(pair[1].lang) === "en" && pair[1].kind !== "auto")) &&
        this.track(1)?.kind !== "file") {
      this.lines[1] = line(english.id);
    }
  }

  anchor() { return this.lines.find(l => l.cues.length); }
  inAd() { return youtube && this.overlay.container.classList.contains("ad-showing"); }

  nativeVisible(visible) {
    if (this.done && !visible) return;
    const root = youtube ? document.documentElement : this.overlay.container;
    if (visible !== root.hasAttribute("data-twin-captions")) return;
    if (visible) root.removeAttribute("data-twin-captions");
    else root.setAttribute("data-twin-captions", "active");
  }

  async play() {
    if (!youtube && await player("play", this.key)) return;
    if (!this.done) this.video.play().catch(() => {});
  }

  async pause() {
    if (!youtube && await player("pause", this.key)) return;
    if (!this.done) this.video.pause();
  }

  status() {
    return {
      key: this.key, tracks: this.tracks, prefs: this.prefs, version: this.version,
      lines: this.lines.map(({ id, mode, offset, source, hasLive }, i) => {
        const from = this.track(1 - i)?.lang;
        return { id, mode, offset, source, hasLive, offlineFrom: this.pack(from) ? from : null };
      }),
      error: this.error, loading: this.loading, waitingForVideo: this.waitingForVideo, speed: this.video.playbackRate,
      loop: this.loop >= 0, index: this.index, hasCues: !!this.anchor(), canMatch: !!this.lines[1].matched,
    };
  }

  notify(redraw = true) {
    if (this.done) return;
    if (redraw) this.version++;
    this.overlay.style();
    if (!this.overlay.panelEl.hidden) this.overlay.panel.update(this.status());
  }

  async refresh(force = false) {
    if (this.refreshing || (!force && performance.now() < this.nextCheck)) return;
    this.refreshing = true;
    const tracks = await player("list", this.key);
    this.refreshing = false;
    if (this.done || !Array.isArray(tracks)) return;
    this.nextCheck = performance.now() + (tracks.length ? (youtube ? 12000 : 4500) : 900);
    const sig = tracks.map(t => [t.id, t.lang, t.hasText, t.canSelect, t.kind].join("/")).join(",");
    if (!force && sig === this.signature) return;
    const initial = this.signature == null;
    const previous = this.tracks;
    this.signature = sig;
    this.tracks = tracks.concat([...this.files.values()].map(item => item.track));
    const suggested = this.suggested();
    const next = this.lines.map((l,i) => this.track(i) ? l : line(suggested[i]?.id));
    if (next[0].id === next[1].id && next[0].id) next[1] = line();
    // Loading a Netflix language can extend the catalog a moment later. Keep
    // both active lines, the loop point and open lookup when only metadata changed.
    const currentIds = this.lines.map(l => l.id);
    const retryable = next.some((l, i) => {
      if (!["missing", "live"].includes(l.mode)) return false;
      const old = previous.find(t => t.id === l.id);
      const current = this.track(i);
      return (current?.hasText && !old?.hasText) || (current?.canSelect && !old?.canSelect);
    });
    this.lines = next;
    this.syncEnglish();
    const unchanged = this.lines.every((l, i) => currentIds[i] === l.id);
    if (!force && !initial && unchanged && !retryable) {
      if (!this.overlay.panelEl.hidden) this.overlay.panel.update(this.status());
      return;
    }
    this.load(force);
  }

  reset() {
    this.generation++;
    this.english?.close();
    this.english = null;
    this.loop = this.index = this.lastTime = -1;
    this.pausedEnd = null;
    this.error = "";
    this.loading = false;
    this.waitingForVideo = false;
    this.lines = this.lines.map(l => line(l.id, l.offset));
    this.visible = ["", ""];
    this.overlay.closeWord(false);
    if (!this.prefs.on) this.overlay.tokens.clear();
    this.overlay.draw(0, "", "");
    this.overlay.draw(1, "", "");
    this.nativeVisible(true);
  }

  async load(retry = false) {
    if (this.done) return;
    this.reset();
    const generation = this.generation;
    if (!this.prefs.on || !this.lines.some(l => l.id)) {
      player("off", this.key);
      this.notify();
      return;
    }
    this.loading = true;
    this.waitingForVideo = this.inAd();
    this.notify();
    if (this.waitingForVideo) return;
    const ids = this.lines.map(l => this.files.has(l.id) || l.id === english.id ? null : l.id);
    const result = await player("load", this.key, { ids, retry });
    if (this.done || generation !== this.generation) return;
    this.loading = false;
    for (const [i, l] of this.lines.entries()) {
      if (!l.id) continue;
      if (l.id === english.id) {
        l.mode = "offline";
        l.source = this.track(1 - i).lang;
        this.english = new EnglishLine(this.pack(l.source), () => this.drawEnglish(i), () => {
          this.error = "Offline translation failed. Retry or check your pack.";
          this.notify();
          this.overlay.message(this.error);
        });
        continue;
      }
      const source = this.files.get(l.id) || result?.[i];
      l.cues = indexCues(timeline(Array.isArray(source?.cues) ? source.cues : []));
      l.mode = l.cues.length ? source.mode : source?.mode === "live" ? "live" : "missing";
      l.source = source?.source;
    }
    if (!youtube && this.lines.every((l, i) => l.mode === "timed" && this.track(i)?.kind !== "forced")) {
      const [top, bottom] = this.lines;
      bottom.matched = matchTiming(top.cues, bottom.cues);
    }
    const missing = this.lines.some(l => l.mode === "missing");
    if (missing) this.error = "A track didn’t load. Try CC or import a file.";
    this.liveSince = performance.now();
    this.tick();
    this.notify();
    if (missing) this.overlay.message(this.error);
  }

  prefsChanged(next, fromStorage = false) {
    const previous = this.prefs;
    // A storage event can arrive during a drag or while a key is held.
    // Keep only the local adjustments that have yet to be saved.
    if (fromStorage && this.saveTimer) next = { ...next, ...this.pendingLayout };
    const changed = previous.single !== next.single || previous.pair.some((p, i) => {
      const current = next.pair[i];
      return p?.lang !== current?.lang || p?.kind !== current?.kind || p?.variant !== current?.variant;
    });
    // chrome.storage may return object keys in a different order.
    const fields = Object.keys(defaults).filter(k => k !== "pair" && next[k] !== previous[k]);
    if (!changed && !fields.length) return;
    this.prefs = next;
    if (!changed && fields.every(key => Object.hasOwn(sliders, key))) {
      // Reflow the visible text immediately. Leave the focused control,
      // current transcript and playing tracks in place.
      if (!fromStorage) {
        for (const key of fields) this.pendingLayout[key] = next[key];
        clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => this.persist(), 120);
      }
      this.notify(false);
      return;
    }
    if (!fromStorage) this.persist();
    if (fromStorage && changed && !this.files.size) {
      this.lines = this.suggested().map(t => line(t?.id));
      this.syncEnglish();
    }
    if (next.on !== previous.on || changed) this.load();
    else {
      this.lastTime = -1;
      this.notify();
      this.tick();
    }
  }

  persist() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.pendingLayout = {};
    extensionCall(() => chrome.storage.local.set({ prefs: this.prefs })).catch(() => {
      if (!this.done) this.overlay.message("Couldn’t save preferences.");
    });
  }

  rememberPair() {
    // Capture both displayed choices when either changes. Keep local filenames
    // and imported text in this tab, never in the saved preferences.
    const pair = this.lines.map((l, i) => this.files.has(l.id) ? this.prefs.pair[i] : choice(this.track(i)));
    const single = this.files.size ? this.prefs.single : !this.lines[1].id;
    this.prefs = { ...this.prefs, pair, on: true, single };
    this.persist();
    this.load();
  }

  choose(i, id) {
    if (id === english.id) {
      if (!this.pack(this.track(1 - i)?.lang)) return;
    } else if (id && !this.tracks.some(t => t.id === id)) return;
    if (id && this.lines[1 - i].id === id && this.lines[i].id) return this.swap();
    // English has no independent clock. Turning the source off after a swap
    // keeps the original track as the one visible line.
    if (i === 1 && !id && this.lines[0].id === english.id) this.lines.reverse();
    const replacing = this.lines[i].id === english.id;
    this.lines[i] = line(id);
    if (!replacing && (this.lines[1 - i].id === english.id || (i === 0 && id !== english.id))) this.syncEnglish();
    this.rememberPair();
  }

  swap() {
    if (!this.lines.every(l => l.id)) return;
    this.lines.reverse();
    this.rememberPair();
  }

  upload({ i, name, body }) {
    const cues = parseTrack(body);
    if (!cues.length) return false;
    const id = "file:" + crypto.randomUUID();
    const basename = name.replace(/\.[^.]+$/, "");
    const lang = fileLanguage(name, this.track(i)?.lang);
    const track = { id, label: basename.slice(0, 100), kind: "file", lang };
    this.files.set(id, { track, cues, mode: "file" });
    this.tracks.push(track);
    this.choose(i, id);
    return true;
  }

  timedText(line, time, transcript = false) {
    const match = line.matched && this.prefs.matchTiming && this.lines[0].offset === line.offset;
    let at = time - line.offset;
    if (!youtube && !transcript && line.mode === "timed") {
      // Bridge only the few blank frames between adjacent Netflix captions.
      // Use the same instant for both matched lines, without moving the real
      // boundaries used by auto-pause, looping, seeking or transcript search.
      const clock = match ? this.lines[0].cues : line.cues;
      const i = cursor(clock, at);
      if (i >= 0 && clock[i + 1]) {
        const end = clock[i].latest;
        if (at >= end && clock[i + 1].start - end <= .18) at = end - .001;
      }
    }
    const cues = active(match ? line.matched : line.cues, at);
    return cues.map(c => c.text).join(match || transcript ? " " : "\n");
  }

  transcript() {
    const anchor = this.anchor();
    if (!anchor) return [];
    const secondary = this.lines.find(l => l !== anchor);
    return anchor.cues.map(c => {
      const time = Math.max(0, c.start + anchor.offset);
      const mid = time + (c.end - c.start) * .5;
      const other = this.english ? this.english.get(c.text) : this.timedText(secondary, mid, true);
      return { time, text: c.text, other };
    });
  }

  async englishRows(indices) {
    const translator = this.english;
    const anchor = this.anchor();
    if (!translator || !anchor || !Array.isArray(indices) || indices.length > 6) return [];
    const texts = indices.map(i => anchor.cues[i]?.text);
    await translator.translate(texts);
    if (this.english !== translator) return [];
    return texts.map(text => translator.get(text));
  }

  drawEnglish(i) {
    this.visible[i] = this.english.get(this.visible[1 - i]);
    this.overlay.draw(i, this.visible[i], "en");
  }

  async jump(index, play = true) {
    const a = this.anchor();
    if (!a?.cues.length) return;
    const i = clamp(index, 0, a.cues.length - 1);
    if (this.loop >= 0) this.loop = i;
    const time = Math.max(0, a.cues[i].start + a.offset + .015);
    this.lastTime = -1;
    this.pausedEnd = null;
    const moved = await player("seek", this.key, { value: time });
    if (!moved && !this.done) {
      this.loop = -1;
      this.error = "Seeking isn’t ready. Try the player’s timeline.";
      this.notify();
      this.overlay.message(this.error);
      return;
    }
    if (play && !this.done) this.play();
    this.tick();
  }

  async command(cmd, value) {
    if (this.done || !connected()) return null;
    switch (cmd) {
      case "prefs": this.prefsChanged({ ...this.prefs, ...value }); break;
      case "adjust":
        this.prefsChanged({ ...this.prefs, ...value });
        return true; // Avoid sending the track catalog on every drag event.
      case "size": {
        const { min, max, step } = sliders.size;
        const size = value ? clamp(this.prefs.size + value * step, min, max) : defaults.size;
        if (size !== this.prefs.size) this.prefsChanged({ ...this.prefs, size });
        break;
      }
      case "choose": this.choose(value.i, value.id); break;
      case "swap": this.swap(); break;
      case "import": {
        const imported = this.upload(value);
        return { ...this.status(), imported };
      }
      case "retry": await this.refresh(true); break;
      case "offset":
        this.lines[value.i].offset = clamp(value.n, -90, 90);
        this.pausedEnd = null;
        this.lastTime = -1;
        this.tick();
        this.notify();
        break;
      case "speed":
        if (youtube || !await player("speed", this.key, { value })) {
          if (!this.done) this.video.playbackRate = value;
        }
        this.notify();
        break;
      case "previous": await this.jump(this.index - 1); break;
      case "replay": await this.jump(this.index); break;
      case "next": await this.jump(this.index + 1); break;
      case "jump": await this.jump(value); break;
      case "loop":
        this.loop = this.loop >= 0 || !this.anchor() ? -1 : Math.max(0, this.index);
        if (this.loop >= 0) await this.jump(this.loop);
        this.notify();
        break;
      case "transcript": return this.transcript();
      case "englishRows": return this.englishRows(value);
    }
    return this.status();
  }

  async tick(align = false) {
    if (this.done || !connected() || !this.prefs.on) return;
    if (this.waitingForVideo && !this.inAd()) { this.refresh(true); return; }
    if (this.loading) return;
    const { video, overlay } = this;
    const ad = this.inAd();
    if (overlay.lines.hidden !== ad) overlay.lines.hidden = ad;
    if (ad) { this.lastTime = -1; this.nativeVisible(true); return; }
    const anchor = this.anchor();
    let time = video.currentTime;
    if (!youtube && anchor) {
      if (this.readingClock || video.seeking) return;
      const now = performance.now();
      if (align || !this.nextClockCheck || (video.paused && (time !== this.mediaTime || now >= this.nextClockCheck))) {
        const generation = this.generation;
        this.readingClock = true;
        this.mediaTime = time;
        this.nextClockCheck = now + 500;
        const position = await player("time", this.key);
        this.readingClock = false;
        if (this.done || video.seeking || generation !== this.generation) return;
        const delta = Number.isFinite(position) ? position - time : 0;
        // An initial read mid-playback can be one player update behind.
        // Ignore small differences until a matching timeupdate or pause.
        const tolerance = align || video.paused ? .01 : .5;
        this.clockDelta = Math.abs(delta) > tolerance ? delta : 0;
      }
      time += this.clockDelta;
      // One late session sample must not repaint the previous line during
      // forward playback. A real seek clears lastTime, even for small steps.
      if (!video.paused && time < this.lastTime && this.lastTime - time < .5) time = this.lastTime;
    }
    if (this.pausedEnd != null) {
      const grace = youtube ? .45 : .45 * Math.max(1, video.playbackRate);
      if (!this.prefs.pause || time > this.pausedEnd + grace || time < this.pausedEnd - .25) this.pausedEnd = null;
    }
    // Netflix can acknowledge a pause several frames before the video stops.
    // Hold from the request until the next play event, without a rewind.
    if (!youtube && this.holdEnd && this.pausedEnd != null) {
      time = Math.min(time, this.pausedEnd - .001);
    }
    const index = anchor ? cursor(anchor.cues, time - anchor.offset) : -1;
    const before = this.index;
    if (time === this.lastTime && !this.lines.some(l => l.mode === "live")) return;
    const previous = anchor?.cues[this.loop >= 0 ? this.loop : before];
    if (previous && !video.paused && !video.seeking && this.lastTime >= 0 && time - this.lastTime < 1) {
      const end = previous.end + anchor.offset;
      if (this.lastTime < end && time >= end - .02) {
        if (this.loop >= 0) { this.jump(this.loop); return; }
        if (this.prefs.pause && end !== this.pausedEnd) {
          this.holdEnd = true;
          this.pause();
          this.lastTime = -1;
          if (youtube) player("seek", this.key, { value: Math.max(previous.start + anchor.offset, end - .07, 0) });
          this.pausedEnd = end;
          return;
        }
      }
    }
    if (!youtube && !video.paused && this.pausedEnd != null && time >= this.pausedEnd) this.pausedEnd = null;
    this.index = index;
    this.lastTime = time;
    let liveMissing = false;
    for (const [i, l] of this.lines.entries()) {
      if (l.mode === "offline") continue;
      const content = l.mode === "live" ? liveText(overlay.container) : this.timedText(l, time);
      if (l.mode === "live" && content && !l.hasLive) { l.hasLive = true; this.notify(); }
      if (l.mode === "live" && !l.hasLive) liveMissing = true;
      this.visible[i] = content;
      overlay.draw(i, content, this.track(i)?.lang);
    }
    if (this.english) {
      const i = this.lines[0].mode === "offline" ? 0 : 1;
      this.english.follow(this.visible[1 - i], this.lines[1 - i].cues, index);
      this.drawEnglish(i);
    }
    this.nativeVisible(!anchor && !this.visible.some(Boolean));
    if (liveMissing && !this.error && !video.paused && performance.now() - this.liveSince > 12000) {
      this.error = "Waiting for player captions. Try CC or import a file.";
      this.notify();
      overlay.message(this.error);
    } else if (!liveMissing && this.error.startsWith("Waiting")) { this.error = ""; this.notify(); }
    if (index !== before && !overlay.panelEl.hidden) overlay.panel.update(this.status());
  }

  dispose() {
    if (this.done) return;
    this.done = true;
    this.english?.close();
    if (contextSignal.aborted) clearTimeout(this.saveTimer);
    else if (this.saveTimer) this.persist();
    clearInterval(this.tickTimer);
    clearTimeout(this.clockTimer);
    if (this.alignClock) this.video.removeEventListener("timeupdate", this.alignClock);
    if (this.resume) this.video.removeEventListener("play", this.resume);
    if (this.resetClock) this.video.removeEventListener("seeking", this.resetClock);
    this.overlay.remove();
    this.nativeVisible(true);
    player("off", this.key);
  }
}

// Old installs used colored accents. Preserve white and give every other
// previous color the same neutral second line as a new installation.
function preferences(saved = {}) {
  const { accent, ...current } = saved;
  if (current.typeface === "geist") current.typeface = defaults.typeface;
  return { ...defaults, tone: accent === "white" ? "white" : defaults.tone, ...current };
}

async function initialize() {
  let session;
  const signal = contextSignal;
  let discoveryTimer;
  signal.addEventListener("abort", () => {
    clearInterval(discoveryTimer);
    session?.dispose();
    session = null;
    postToPlayer({ cmd: "dispose", id: crypto.randomUUID() });
    for (const finish of waiting.values()) finish(null);
  }, { once: true });

  const saved = await chrome.storage.local.get(["prefs", "packs"]);
  let prefs = preferences(saved.prefs);
  let packs = saved.packs || {};
  if (!connected()) return;
  function discover() {
    if (!connected()) return;
    const key = movieKey();
    const video = key && findVideo();
    if (session && (!video || session.key !== key || session.video !== video || (youtube && !session.overlay.host.isConnected))) {
      session.dispose();
      session = null;
    }
    if (signal.aborted || !video?.parentElement) return;
    if (!session) session = new Session(key, video, prefs, packs);
    else {
      // Netflix can move the same video into a new watch surface. Keep
      // imported tracks, manual timing and open word cards for this title.
      if (!youtube) session.overlay.mount(getContainer(video));
      session.refresh();
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.packs) {
      packs = changes.packs.newValue || {};
      session?.packsChanged(packs);
    }
    if (!changes.prefs) return;
    prefs = preferences(changes.prefs.newValue);
    session?.prefsChanged(prefs, true);
  });
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!connected() || sender.id !== chrome.runtime.id || !msg?.cmd || !session) return;
    session.command(msg.cmd, msg.value).catch(() => null).then(result => extensionCall(() => reply(result)));
    return true;
  });

  document.addEventListener("keydown", event => {
    if (!event.altKey || !session || event.metaKey || event.ctrlKey || event.isComposing || event.defaultPrevented) return;
    if (!connected()) return;
    const target = event.composedPath()[0];
    if (target?.isContentEditable || target?.matches?.("input, textarea, select, [role=textbox]")) return;
    const step = { Minus: -1, NumpadSubtract: -1, Equal: 1, NumpadAdd: 1, Digit0: 0, Numpad0: 0 }[event.code];
    const action = { ArrowLeft: "previous", ArrowDown: "replay", ArrowRight: "next" }[event.code];
    if (step != null && session.prefs.on && !session.inAd() && (!event.shiftKey || event.code === "Equal")) {
      session.command("size", step);
      session.overlay.message("Caption size " + session.prefs.size + "%", 1100);
    } else if (event.shiftKey || event.repeat) return;
    else if (event.code === "KeyC") session.overlay.openPanel();
    else if (event.code === "KeyR" && !session.overlay.hint.hidden) session.overlay.reveal();
    else if (action && session.anchor()) session.command(action);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });
  document.addEventListener("yt-navigate-finish", discover, { signal });
  document.addEventListener("loadedmetadata", () => { if (session) session.nextCheck = 0; discover(); }, { capture: true, signal });
  window.addEventListener("pageshow", discover, { signal });
  window.addEventListener("pagehide", () => { session?.dispose(); session = null; }, { signal });
  discoveryTimer = setInterval(discover, 1200);
  discover();
}
extensionCall(initialize);
