import { EVENT, RESULT, movieKey, delay, findVideo, language } from "./common.js";
import { htmlCues } from "./cues.js";
import { netflixLoad, netflixPlayer, netflixTracks, observeNetflix, selectedSubtitle } from "./netflix.js";
import { currentYouTube, getYouTubeState, observeYouTube, resolveYouTube, restoreYouTube,
  showYouTube, stopLoadingYouTube, youtubeLoad, youtubeTracks } from "./youtube.js";

import { existingTranscript, forgetTranscript, transcriptTracks } from "./transcript.js";
import { contextSignal as signal, disconnect } from "./runtime.js";

const youtube = location.hostname === "www.youtube.com";
if (youtube) observeYouTube();
else observeNetflix();

function listTracks(key) {
  const tracks = youtube ? youtubeTracks(key) : netflixTracks(key);
  for (const [i, track] of Array.from(findVideo()?.textTracks || []).entries()) {
    if (!["captions", "subtitles"].includes(track.kind)) continue;
    const lang = track.language || "und";
    const matching = tracks.find(t => t.lang === lang && t.kind !== "auto" && !t.html && (!track.label || t.label === track.label));
    if (matching) matching.html = track;
    else tracks.push({ id: "html:" + i, lang, label: track.label || language(lang),
      kind: track.kind === "captions" ? "cc" : "sub", preferred: track.mode === "showing", html: track });
  }
  return tracks;
}

async function readHtml(track, current) {
  const mode = track.mode;
  try {
    if (mode === "disabled") track.mode = "hidden";
    for (let i = 0; i < 20 && current(); i++) {
      if (track.cues?.length) return htmlCues(track);
      await delay(80);
    }
    return [];
  } finally { if (mode === "disabled" && track.mode === "hidden") track.mode = mode; }
}

let revision = 0, release, queue = Promise.resolve();
const empty = () => ({ cues: [], mode: "missing" });

async function pair(key, ids, rev) {
  const current = () => movieKey() === key && revision === rev;
  if (!current()) return [];
  const all = listTracks(key);
  const selected = ids.map((id, i) => {
    const t = all.find(t => t.id === id);
    return youtube && (t?.native || t?.kind === "auto") ? resolveYouTube(t, all, ids[1 - i]) : t;
  });
  const result = selected.map(empty);
  const yt = youtube ? getYouTubeState() : null;
  const undo = [];
  let usingNative = false;
  function reset() {
    for (const fn of undo.splice(0).reverse()) {
      try { fn(); } catch { /* The player may have been replaced. */ }
    }
    if (yt?.touched) { restoreYouTube(yt); yt.touched = false; }
  }
  release = reset;
  try {
    for (const [i, t] of selected.entries()) {
      if (!current()) return [];
      if (!t) continue;
      const duplicate = selected.findIndex(prev => prev?.id === t.id);
      if (duplicate !== i) { result[i] = result[duplicate]; continue; }
      try {
        const recent = yt && existingTranscript(key, t);
        if (recent) { result[i] = { cues: recent, mode: "transcript" }; continue; }
        let cues = t.html ? await readHtml(t.html, current) : [];
        if (!cues.length && current() && yt && t.native) {
          cues = await youtubeLoad(t, yt);
        } else if (!cues.length && !yt && t.urls) cues = await netflixLoad(t, key, current);
        if (cues.length) result[i] = { cues, mode: "timed", source: t.source };
      } catch { /* Keep a working line if the other one fails. */ }
    }
    if (!current()) return [];
    if (yt) {
      const missing = selected.filter((t, i) => t?.native && t.kind !== "auto" && !result[i].cues.length);
      const transcripts = await transcriptTracks(key, missing, all, current).catch(() => new Map());
      for (const [i, t] of selected.entries()) {
        if (transcripts.get(t?.id)?.length) result[i] = { cues: transcripts.get(t.id), mode: "transcript" };
      }
    }
    if (!current()) return [];
    // One track can still be mirrored from the visible native subtitles if a
    // service doesn't supply a readable text file, including rolling live TV.
    for (const [i, t] of selected.entries()) {
      if (!t?.native || result[i].cues.length || usingNative || !current()) continue;
      try {
        if (youtube) {
          yt.touched = true;
          if (!showYouTube(t) || !currentYouTube(t)) continue;
        } else {
          const player = netflixPlayer();
          const previous = selectedSubtitle(player);
          if (!player?.setTimedTextTrack || !previous) continue;
          undo.push(() => { if (movieKey() === key) Promise.resolve(player.setTimedTextTrack(previous)).catch(() => {}); });
          await player.setTimedTextTrack(t.native);
        }
        usingNative = true;
        result[i] = { mode: "live", cues: [], source: t.source };
      } catch { /* No compatible native track. */ }
    }
    if (!current()) return [];
    if (!usingNative && yt?.touched) { restoreYouTube(yt); yt.touched = false; }
    if (result.some(r => r.cues.length || r.mode === "live")) {
      for (const t of Array.from(findVideo()?.textTracks || [])) {
        if (t.mode !== "showing" || !["captions", "subtitles"].includes(t.kind)) continue;
        t.mode = "hidden";
        undo.push(() => { if (t.mode === "hidden") t.mode = "showing"; });
      }
    }
    return result;
  } catch (error) {
    reset();
    throw error;
  } finally { if (!current()) reset(); }
}

function cancel() {
  revision++;
  if (youtube) stopLoadingYouTube();
  release?.();
  release = null;
}

async function request({ cmd, key, ids, value, retry }) {
  if (cmd === "off") { cancel(); return true; }
  if (!key || key !== movieKey()) return null;
  if (!youtube && cmd === "time") {
    // Netflix seek() and its timed text share a title-relative millisecond
    // timeline. The underlying media element can have a different origin.
    const ms = netflixPlayer()?.getCurrentTime?.();
    return Number.isFinite(ms) && ms >= 0 ? ms / 1000 : null;
  }
  if (!youtube && (cmd === "pause" || cmd === "play")) {
    // On public title pages a second session.pause() can unload the
    // expanded trailer. Its media element supports repeated study pauses.
    if (/\/title\/\d+/.test(location.pathname)) return false;
    const session = netflixPlayer();
    if (typeof session?.[cmd] !== "function") return false;
    await session[cmd]();
    return true;
  }
  if (!youtube && cmd === "speed" && Number.isFinite(value) && value >= .5 && value <= 2) {
    const session = netflixPlayer();
    if (!session?.setPlaybackRate) return false;
    await session.setPlaybackRate(value);
    return true;
  }
  if (cmd === "list") {
    return listTracks(key).map(({ id, lang, kind, label, variant, preferred, urls, html, native }) => ({
      id, lang, kind, label, variant, preferred, hasText: !!(urls?.length || html), canSelect: !!native || youtube,
    }));
  }
  if (cmd === "load" && Array.isArray(ids) && ids.length === 2) {
    cancel();
    if (retry && youtube) forgetTranscript();
    const rev = revision;
    queue = queue.catch(() => {}).then(() => pair(key, ids, rev));
    return queue;
  }
  if (cmd === "seek" && Number.isFinite(value) && value >= 0) {
    const nf = !youtube && netflixPlayer();
    const video = findVideo();
    if (nf?.seek) await nf.seek(Math.round(value * 1000));
    // Setting currentTime on Netflix's managed media source can reset the player.
    // Wait for the matching session instead. Plain HTML video can seek directly.
    else if (video && (youtube || !video.currentSrc.startsWith("blob:"))) video.currentTime = value;
    else return false;
    return true;
  }
  return null;
}

function resetPlayer() {
  cancel();
  forgetTranscript();
}

document.addEventListener(EVENT, async e => {
  if (typeof e.detail !== "string" || e.detail.length > 2000) return;
  let id, data;
  try {
    const msg = JSON.parse(e.detail);
    id = msg.id;
    if (typeof id !== "string") return;
    if (msg.cmd === "dispose") {
      resetPlayer();
      disconnect();
      return;
    }
    data = await request(msg);
  } catch { data = null; }
  if (signal.aborted) return;
  document.dispatchEvent(new CustomEvent(RESULT, { detail: JSON.stringify({ id, data }) }));
}, { signal });
document.addEventListener("yt-navigate-start", forgetTranscript, { signal });
window.addEventListener("pagehide", resetPlayer, { signal });
