export const EVENT = "twin-captions:request:v1";
export const RESULT = "twin-captions:response:v1";
export const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
export const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export function movieKey() {
  const url = new URL(location.href);
  if (location.hostname === "www.netflix.com") {
    const watchId = url.pathname.match(/\/watch\/(\d+)/)?.[1];
    if (watchId) return watchId;
    // Public title pages have several silent background videos. Only attach
    // to the full player launched by the viewer, keyed by its own trailer ID.
    if (/\/title\/\d+/.test(url.pathname)) {
      const id = expandedPreview()?.parentElement?.id;
      if (/^\d+$/.test(id)) return id;
    }
    return "";
  }
  if (url.pathname === "/watch") return url.searchParams.get("v") || "";
  return url.pathname.match(/^\/(?:live|shorts|embed)\/([^/]+)/)?.[1] || "";
}

const display = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
export function language(code) {
  try { return display.of(code) || code; } catch { return code || "Unknown"; }
}
export function normalized(code) {
  try { return Intl.getCanonicalLocales(code.replaceAll("_", "-"))[0].toLowerCase(); }
  catch { return String(code || "").toLowerCase(); }
}
export function base(code) { return normalized(code).split("-")[0]; }

// Model IDs describe the source. Keep player language tags (including region)
// intact for subtitle selection, pronunciation and saved words.
export function packCode(lang) {
  const code = base(lang);
  if (code === "zh") {
    try { return new Intl.Locale(normalized(lang)).maximize().script === "Hant" ? "zh-Hant" : "zh-Hans"; }
    catch { return "zh-Hans"; }
  }
  if (["bs", "hr", "sr", "cnr", "sh"].includes(code)) return "hbs";
  if (code === "no") return "nb";
  if (code === "fil") return "tl";
  return code;
}

export function choice(track) {
  if (!track) return null;
  return { lang: track.lang, kind: track.kind, variant: track.variant || "" };
}

export function matchChoice(tracks, pref) {
  if (!pref?.lang) return null;
  const code = normalized(pref.lang);
  // A scene-only translation should never replace a saved full subtitle.
  const allowed = tracks.filter(t => t.kind !== "forced" || pref.kind === "forced");
  const target = allowed.filter(t => normalized(t.lang) === code);
  const pool = target.length ? target : allowed.filter(t => base(t.lang) === base(code) && t.kind !== "auto");
  return pool.find(t => t.kind === pref.kind && (t.variant || "") === (pref.variant || ""))
    || pool.find(t => t.kind === pref.kind) || pool.find(t => t.kind !== "auto") || pool[0] || null;
}

export const sliders = {
  size: { label: "Text size", min: 60, max: 170, step: 5 },
  width: { label: "Caption width", min: 30, max: 100, step: 1, auto: 94 },
  bottom: { label: "Height", min: 4, max: 60, step: 1 },
  background: { label: "Background", min: 0, max: 100, step: 5 },
};
export const defaults = {
  on: false, pair: [null, null], single: false,
  size: 100, width: null, bottom: 13, background: 75, tone: "soft", typeface: "sans", interfaceFont: "mixed", reading: "kana",
  pause: false, hover: false, controls: true, reveal: "always", matchTiming: true,
};

export function autoPair(tracks, prefs) {
  const complete = tracks.filter(t => t.kind !== "forced" && t.kind !== "file");
  const source = complete.find(t => t.preferred) || complete.find(t => t.kind !== "auto");
  const a = matchChoice(tracks, prefs.pair[0]) || source;
  const b = matchChoice(tracks, prefs.pair[1]);
  if (prefs.single) return [a, null];
  if (b && b.id !== a?.id) return [a, b];
  const different = complete.filter(t => base(t.lang) !== base(a?.lang));
  const options = different.filter(t => t.kind !== "auto");
  const preferences = [...navigator.languages, "en", "ja", "pt-BR"];
  const fallback = preferences.map(lang => matchChoice(options, { lang, kind: "sub" })).find(Boolean)
    || preferences.map(lang => matchChoice(different, { lang, kind: "auto" })).find(Boolean);
  return [a, fallback || (options.length === 1 ? options[0] : null)];
}

function expandedPreview() {
  return document.querySelector("[data-uia='nf-player-wrapper'] [data-uia='player'] video");
}

function byArea(a, b) {
  return b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight;
}

export function findVideo() {
  if (location.hostname !== "www.netflix.com") {
    return document.querySelector("#movie_player video.html5-main-video") || [...document.querySelectorAll("video")].sort(byArea)[0];
  }
  const id = location.pathname.match(/\/watch\/(\d+)/)?.[1];
  if (!id) return expandedPreview();
  // Netflix can leave a trailer mounted and preload a hidden episode. Even
  // when its ID matches the new URL, a hidden player can't host word clicks.
  const videos = [...document.querySelectorAll("video")]
    .filter(v => v.clientWidth && v.clientHeight && v.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
    .sort(byArea);
  return videos.find(v => v.closest('[id="' + id + '"]'))
    || videos.find(v => v.closest(".watch-video, .watch-video--player-view"))
    || videos.find(v => v.closest("[data-uia='video-canvas']"))
    || videos.find(v => !v.closest("[data-uia='nf-player-wrapper']") || !/^\d+$/.test(v.parentElement.id));
}
