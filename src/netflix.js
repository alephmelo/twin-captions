import { delay, language, movieKey, normalized } from "./common.js";
import { MAX_BYTES, parseTrack } from "./cues.js";
import { contextSignal as signal } from "./runtime.js";

const profiles = /webvtt|dfxp|ttml|imsc|vtt|simplesdh/i;
const loaded = new Map();
const archives = new Map();

function digits(value) {
  return /^\d+$/.test(String(value)) ? String(value) : "";
}

function isTextUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      /(^|\.)(netflix\.com|nflxvideo\.net|nflxso\.net|nflxext\.com)$/.test(url.hostname);
  } catch { return false; }
}

function textUrls(track) {
  const streams = track.downloadables || track.ttDownloadables || track.textDownloadables || {};
  const urls = [];
  for (const [profile, data] of Object.entries(streams)) {
    const format = data?.contentProfile || data?.profile || profile;
    if (!profiles.test(format) || !data || data.isImage || data.isEncrypted || data.drmHeader || data.encrypted) continue;
    const refs = data.urls || data.downloadUrls || data.downloadURLs || [data.url];
    for (const ref of typeof refs === "string" ? [refs] : Object.values(refs)) {
      const url = typeof ref === "string" ? ref : ref?.url;
      if (isTextUrl(url)) urls.push({ priority: /vtt/i.test(format) ? 0 : 1, url });
    }
  }
  return [...new Set(urls.sort((a, b) => a.priority - b.priority).map(item => item.url))];
}

function standardTrack(track, index) {
  if (!track || track.isNoneTrack || track.trackType === "NONE") return null;
  const forced = track.isForcedNarrative || track.isForced || /forced/i.test(track.rawTrackType || "");
  const lang = track.bcp47 || track.languageCode || track.language;
  if (typeof lang !== "string" || !lang || /^(zxx|none)$/i.test(lang)) return null;
  const code = lang.replaceAll("_", "-");
  const desc = track.displayName || track.languageDescription || track.name || language(code);
  const cc = track.isAssistive || /sdh|assistive|closed[ _-]?caption|\[cc\]/i.test([track.rawTrackType, track.trackType, desc].join(" "));
  const name = typeof desc === "string" ? desc : language(code);
  return {
    id: "nf:" + (track.trackId ?? track.id ?? track.new_track_id ?? index),
    lang: code, label: name, kind: forced ? "forced" : cc ? "cc" : "sub",
    variant: name, preferred: !forced && !!track.isDefault,
    urls: textUrls(track),
  };
}

function remember(payload) {
  const rows = payload?.textTracks || payload?.timedtexttracks;
  if (!Array.isArray(rows) || !rows.some(t => t?.downloadables || t?.ttDownloadables || t?.textDownloadables)) return;
  const key = digits(payload.movieId) || digits(payload.viewableId) || digits(payload.videoId) || digits(payload.titleId) || movieKey();
  if (!key) return;
  const tracks = rows.map(standardTrack).filter(Boolean);
  const previous = archives.get(key) || [];
  if (!tracks.length) return;
  const original = payload.audioTracks?.find(t => t?.isOriginal) || payload.audiotracks?.find(t => t?.isOriginal);
  const lang = original?.bcp47 || original?.language;
  const preferred = tracks.find(t => lang && normalized(lang) === normalized(t.lang) && t.kind === "sub");
  if (preferred) preferred.preferred = true;
  // Some sessions send a follow-up containing only a newly selected track.
  for (const t of previous) {
    const next = tracks.find(item => t.id === item.id && t.lang === item.lang);
    if (!next) tracks.push(t);
    else if (!next.urls.length && t.urls.length) next.urls = t.urls;
  }
  archives.delete(key);
  archives.set(key, tracks);
  if (archives.size > 5) archives.delete(archives.keys().next().value);
}

// Watch decoded *subtitle metadata* only. The original player object and the
// input to Netflix are never changed. Prefetched episodes keep separate IDs.
export function observeNetflix() {
  const parse = JSON.parse;
  function captionParse(raw, ...rest) {
    const obj = Reflect.apply(parse, this, [raw, ...rest]);
    if (!signal.aborted && typeof raw === "string" && (raw.includes('"textTracks"') || raw.includes('"timedtexttracks"'))) {
      try {
        for (const item of [obj, obj?.result, obj?.data, obj?.result?.manifest, obj?.manifest]) {
          if (Array.isArray(item)) item.slice(0, 10).forEach(remember);
          else remember(item);
        }
      } catch { /* Optional metadata must never interrupt the player. */ }
    }
    return obj;
  }
  JSON.parse = captionParse;
  signal.addEventListener("abort", () => {
    archives.clear();
    loaded.clear();
    if (JSON.parse === captionParse) JSON.parse = parse;
  }, { once: true });
}

export function netflixPlayer() {
  try {
    const key = movieKey();
    if (!key) return null;
    // Netflix's media session also handles the expanded, signed-out previews.
    // The last player may belong to a different episode or background trailer.
    const recent = window.netflix?.player?.MediaSession?.lastPlayingPlayer;
    if (String(recent?.getMovieId?.()) === key) return recent;
    const api = window.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
    const list = (api?.getAllPlayerSessionIds?.() || []).map(id => api.getVideoPlayerBySessionId(id)).filter(Boolean);
    return list.find(p => String(p.getMovieId?.()) === key) || (list.length === 1 && !list[0].getMovieId ? list[0] : null);
  } catch { return null; }
}

export function netflixTracks(key) {
  const player = netflixPlayer();
  let active, live = [];
  try {
    active = player?.getTimedTextTrack?.();
    live = player?.getTimedTextTrackList?.() || [];
  } catch { /* The player session can disappear between episodes. */ }
  const tracks = (archives.get(key) || []).map(t => ({ ...t }));
  for (const [i, native] of live.entries()) {
    const item = standardTrack(native, i);
    if (!item) continue;
    let track = tracks.find(t => t.id === item.id) ||
      tracks.find(t => !t.native && normalized(t.lang) === normalized(item.lang) && t.kind === item.kind);
    if (!track) tracks.push(track = item);
    else if (!track.urls.length) track.urls = item.urls;
    track.native = native;
    if (track.kind !== "forced" && (active === native || (native.trackId != null && active?.trackId === native.trackId))) track.preferred = true;
  }
  return tracks;
}

async function readFiles(urls, current) {
  for (const url of urls.slice(0, 3)) {
    if (!current()) return [];
    try {
      const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer",
        redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) });
      if (!response.ok || Number(response.headers.get("content-length")) > MAX_BYTES) continue;
      const body = await response.text();
      if (body.length > MAX_BYTES) continue;
      const cues = parseTrack(body);
      if (cues.length) return cues;
      // Some unencrypted IMSC deliveries put complete plain TTML documents
      // between container headers. Only use XML already present in the clear.
      if (body.includes("<tt ") && body.includes("</tt>")) {
        const embedded = [...body.matchAll(/<tt\s[^>]*>[\s\S]*?<\/tt>/g)].flatMap(m => parseTrack(m[0]));
        if (embedded.length) return embedded;
      }
    } catch { /* Try the next text format or the player's visible track. */ }
  }
  return [];
}

export function selectedSubtitle(player) {
  return player?.getTimedTextTrack?.() || player?.getTimedTextTrackList?.()?.find(t => t.isNoneTrack);
}

export async function netflixLoad(track, key, current) {
  const cacheKey = [key, track.lang, track.kind, track.id].join("|");
  if (loaded.has(cacheKey)) return loaded.get(cacheKey);
  let cues = await readFiles(track.urls, current);
  if (!cues.length && current() && track.native) {
    // When the player supplies a URL only on selection, wait for that ordinary
    // update. Restore the user's subtitle choice even if the request fails.
    const player = netflixPlayer();
    const previous = selectedSubtitle(player);
    if (!player?.setTimedTextTrack || !previous) return [];
    let urls = [];
    try {
      await player.setTimedTextTrack(track.native);
      for (let i = 0; i < 38 && current(); i++) {
        const currentTracks = netflixTracks(key);
        const updated = currentTracks.find(t => t.id === track.id && t.lang === track.lang)
          || currentTracks.find(t => t.lang === track.lang && t.kind === track.kind);
        urls = (updated?.urls || []).filter(url => !track.urls.includes(url));
        if (urls.length) break;
        await delay(80);
      }
    } finally {
      if (key === movieKey()) await player.setTimedTextTrack(previous);
    }
    cues = await readFiles(urls, current);
  }
  if (current() && cues.length) {
    loaded.set(cacheKey, cues);
    if (loaded.size > 10) loaded.delete(loaded.keys().next().value);
  }
  return cues;
}
