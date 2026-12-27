import { delay, language, movieKey, normalized } from "./common.js";
import { MAX_BYTES, parseTrack } from "./cues.js";
import { contextSignal as signal } from "./runtime.js";

const cache = new Map(), pending = new Map();
const player = () => document.getElementById("movie_player");
const text = s => typeof s === "string" ? s : s?.simpleText || s?.runs?.map(r => r.text).join("") || "";
const keyFor = (id, lang, kind, name, translated) => [id, lang, kind || "", name || "", translated || ""].join("|");

function timedText(value) {
  try {
    const url = new URL(value, location.href);
    if (url.hostname !== "www.youtube.com" || url.pathname !== "/api/timedtext") return null;
    const q = url.searchParams;
    if (q.get("v") !== movieKey() || !q.has("lang")) return null;
    return keyFor(q.get("v"), q.get("lang"), q.get("kind"), q.get("name"), q.get("tlang"));
  } catch { return null; }
}

function capture(key, raw) {
  if (!key || !pending.has(key) || !key.startsWith(movieKey() + "|") || typeof raw !== "string") return;
  const cues = parseTrack(raw);
  if (cues.length) {
    cache.set(key, cues);
    if (cache.size > 10) cache.delete(cache.keys().next().value);
  }
  pending.get(key)?.(cues);
}

// Read only subtitle responses that YouTube itself requests. In particular,
// never copy signed player URLs, headers, cookies or proof-of-origin values.
export function observeYouTube() {
  const open = XMLHttpRequest.prototype.open;
  function captionOpen(method, url, ...rest) {
    const key = pending.size && String(url).includes("/api/timedtext") && timedText(url);
    if (key && pending.has(key)) this.addEventListener("load", () => {
      try {
        if (this.responseType === "json") capture(key, JSON.stringify(this.response));
        else if (this.responseType === "" || this.responseType === "text") capture(key, this.responseText);
        else if (this.responseType === "arraybuffer") capture(key, new TextDecoder().decode(this.response));
      } catch { /* Optional caption format. */ }
    }, { once: true, signal });
    return Reflect.apply(open, this, [method, url, ...rest]);
  }
  const fetch = window.fetch;
  function captionFetch(input, ...rest) {
    const result = Reflect.apply(fetch, this, [input, ...rest]);
    if (!pending.size) return result;
    const address = input?.url || input;
    const key = String(address).includes("/api/timedtext") && timedText(address);
    if (key && pending.has(key)) result.then(async response => {
      if (pending.has(key) && Number(response.headers.get("content-length")) <= MAX_BYTES) capture(key, await response.clone().text());
    }).catch(() => {});
    return result;
  }
  XMLHttpRequest.prototype.open = captionOpen;
  window.fetch = captionFetch;
  document.addEventListener("yt-navigate-start", () => cache.clear(), { signal });
  signal.addEventListener("abort", () => {
    cache.clear();
    // Keep any wrappers the site installed after ours.
    if (XMLHttpRequest.prototype.open === captionOpen) XMLHttpRequest.prototype.open = open;
    if (window.fetch === captionFetch) window.fetch = fetch;
  }, { once: true });
}

function option(pl, name) {
  try { return pl?.getOption?.("captions", name); } catch { return null; }
}

export function youtubeTracks(id) {
  const pl = player();
  const response = pl?.getPlayerResponse?.() || window.ytInitialPlayerResponse;
  if (response?.videoDetails?.videoId && response.videoDetails.videoId !== id) return [];
  const data = response?.captions?.playerCaptionsTracklistRenderer;
  const available = option(pl, "tracklist") || [];
  const raw = data?.captionTracks?.length ? data.captionTracks : available;
  const audio = data?.audioTracks?.[data.defaultAudioTrackIndex || 0];
  const spoken = raw.find(t => t.kind === "asr")?.languageCode || raw[audio?.defaultCaptionTrackIndex]?.languageCode
    || available.find(t => t.is_default)?.languageCode || option(pl, "serverDefaultTrack")?.languageCode;
  const tracks = [];
  for (const [i, t] of raw.entries()) {
    const lang = t.languageCode, vss = t.vssId || t.vss_id;
    if (!lang || t.is_servable === false) continue;
    const native = available.find(it => vss && it.vss_id === vss)
      || available.find(it => it.languageCode === lang && (it.kind || "") === (t.kind || "") && it.name === (t.trackName || ""))
      || { languageCode: lang, kind: t.kind || "", name: t.trackName || "", vss_id: vss };
    const name = t.trackName || native.name || "";
    const label = text(t.displayName) || text(t.name) || language(lang);
    const kind = t.kind === "asr" ? "asr" : "sub";
    tracks.push({
      id: "yt:" + (vss || i), lang, kind, label, variant: name, native,
      translatable: t.isTranslatable ?? native.is_translateable ?? true,
      key: keyFor(id, lang, t.kind, name),
    });
  }
  const main = tracks.find(t => t.lang === spoken && t.kind !== "asr") ||
    tracks.find(t => t.lang === spoken) || tracks.find(t => t.lang === "en") || tracks[0];
  if (!main) return [];
  main.preferred = true;
  main.spoken = main.lang === spoken || tracks.length === 1;
  const list = option(pl, "translationLanguages") || [];
  const translated = list.length ? list : data?.translationLanguages || [];
  if (tracks.some(t => t.translatable)) {
    const seen = new Set();
    for (const t of translated) {
      const lang = t.languageCode;
      if (!lang || seen.has(lang) || !tracks.some(r => r.translatable && r.lang !== lang)) continue;
      seen.add(lang);
      tracks.push({ id: "auto:" + lang, lang, kind: "auto", label: text(t.languageName) || text(t.name) || language(lang),
        translation: t, variant: "" });
    }
  }
  return tracks;
}

export function resolveYouTube(track, tracks, partner) {
  if (track.kind !== "auto") return track;
  const candidates = tracks.filter(t => t.translatable && normalized(t.lang) !== normalized(track.lang));
  const source = candidates.find(t => t.id === partner) || candidates.find(t => t.preferred) || candidates[0];
  if (!source) return null;
  return { ...track, key: source.key + track.lang, native: { ...source.native, translationLanguage: track.translation },
    source: source.lang };
}

export function getYouTubeState() {
  const pl = player();
  const old = option(pl, "track");
  const isOn = pl?.isSubtitlesOn?.() ?? (pl?.querySelector(".ytp-subtitles-button")?.ariaPressed === "true");
  return { pl, old, isOn, id: movieKey() };
}

function select(pl, target) {
  pl.loadModule?.("captions");
  pl.setOption("captions", "track", target);
}

export function restoreYouTube({ pl, old, isOn, id }) {
  if (!pl || pl !== player() || movieKey() !== id) return;
  try {
    if (isOn && old?.languageCode) select(pl, old);
    else if (!isOn) pl.setOption("captions", "track", {});
  } catch { /* Detached player. */ }
}

export function currentYouTube(track) {
  const current = option(player(), "track");
  return current?.languageCode === track.native.languageCode &&
    (current.kind || "") === (track.native.kind || "") &&
    (current.name || "") === (track.native.name || "") &&
    (current.translationLanguage?.languageCode || "") === (track.native.translationLanguage?.languageCode || "");
}

export function showYouTube(track) {
  select(player(), track.native);
  return currentYouTube(track);
}

export function stopLoadingYouTube() {
  for (const resolve of pending.values()) resolve([]);
  pending.clear();
}

export async function youtubeLoad(track, state) {
  if (cache.has(track.key)) return cache.get(track.key);
  const pl = state.pl;
  if (!pl?.setOption || state.id !== movieKey()) return [];
  const loaded = new Promise(resolve => pending.set(track.key, resolve));
  try {
    const wasSame = currentYouTube(track);
    state.touched = true;
    select(pl, track.native);
    if (wasSame && !cache.has(track.key)) pl.setOption("captions", "reload", true);
    return await Promise.race([loaded, delay(4200).then(() => [])]);
  } finally { pending.delete(track.key); }
}
