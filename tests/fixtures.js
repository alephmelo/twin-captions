import { readFile } from "node:fs/promises";

export const youtube = "https://www.youtube.com/watch?v=fixture";
export const netflix = "https://www.netflix.com/watch/101";

// One German subtitle spans two English ones, then the split goes the other
// way. Include a sound effect with no counterpart and a real pause in speech.
export function stationTracks() {
  const video = document.querySelector("video");
  function add(label, lang, rows) {
    const track = video.addTextTrack("subtitles", label, lang);
    track.mode = lang === "de" ? "showing" : "hidden";
    for (const row of rows) track.addCue(new VTTCue(...row));
  }
  add("German", "de", [
    [0, 2.85, "Die Fahrkarten! Wo ist der Zug?"],
    [2.96, 4.34, "Gleis drei."],
    [4.42, 5.95, "Beeil dich!"],
    [7.05, 8.6, "Zu spät."],
  ]);
  add("English", "en", [
    [.08, 1.21, "The tickets!"],
    [1.32, 2.68, "Where is the train?"],
    [2.8, 5.81, "Platform three. Hurry!"],
    [6.1, 6.55, "[whistle]"],
    [7.14, 8.64, "Too late."],
  ]);
}

export const texts = {
  ja: ["猫は魚を食べる。", "静かな朝です。", "東京へ行きます。"],
  en: ["The cat eats fish.", "It's a quiet morning.", "I'm going to Tokyo."],
  de: ["Die Katze frisst Fisch.", "Es ist ein ruhiger Morgen.", "Ich fahre nach Tokio."],
  ar: ["القطة تأكل السمك.", "إنه صباح هادئ.", "أنا ذاهب إلى طوكيو."],
  "pt-BR": ["O gato come peixe.", "É uma manhã tranquila.", "Vou para Tóquio."],
  "pt-PT": ["O gato come peixe.", "É uma manhã calma.", "Vou para Tóquio."],
  fr: ["Le chat mange du poisson.", "C'est un matin calme.", "Je vais à Tokyo."],
  hi: ["बिल्ली मछली खाती है।", "शांत सुबह है।", "मैं टोक्यो जा रहा हूँ।"],
};
export function vtt(code, prefix = "") {
  return "WEBVTT\n\n" + texts[code].map((line, i) => (i + 1) + "\n00:00:0" + i * 3 +
    ".000 --> 00:00:0" + (i * 3 + 3) + ".000 align:middle\n" + prefix + "<c>" + line + "</c>\n").join("\n");
}
export function xml(code, prefix = "") {
  return '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="1000"><body><div>' +
    texts[code].map((line, i) => '<p begin="' + i * 3000 + 't" end="' + (i + 1) * 3000 + 't"><span>' + prefix + line + "</span></p>").join("") +
    "</div></body></tt>";
}
function json3(code) {
  return JSON.stringify({ events: texts[code].map((line, i) => ({
    tStartMs: i * 3000, dDurationMs: 3000, segs: [{ utf8: line }],
  })) });
}

function ytPlayer() {
  const pl = document.querySelector("#movie_player");
  const source = ["ja", "en", "ar", "pt-BR", "pt-PT"];
  const manual = source.map(languageCode => ({ languageCode, kind: "", is_translateable: true,
    languageName: new Intl.DisplayNames("en", { type: "language" }).of(languageCode), vss_id: "." + languageCode }));
  const langs = ["de", "hi", "fr", "ja", "en"].map(languageCode => ({ languageCode }));
  let current = {};
  pl.getPlayerResponse = () => ({
    videoDetails: { videoId: new URL(location.href).searchParams.get("v") },
    captions: { playerCaptionsTracklistRenderer: {
      audioTracks: [{ defaultCaptionTrackIndex: 0 }],
      captionTracks: manual.map(t => ({ languageCode: t.languageCode, name: {simpleText: t.languageName}, isTranslatable: true, vssId: t.vss_id })),
      translationLanguages: langs,
    } },
  });
  pl.getOption = (_, name) => ({ tracklist: manual, track: current, translationLanguages: langs })[name];
  pl.isSubtitlesOn = () => !!current.languageCode;
  pl.loadModule = () => {};
  pl.setOption = (_, name, track) => {
    if (name !== "track") return;
    current = track;
    if (!track?.languageCode) return;
    const url = new URL("/api/timedtext", location.href);
    url.searchParams.set("lang", track.languageCode);
    url.searchParams.set("v", new URL(location.href).searchParams.get("v"));
    const target = track.translationLanguage?.languageCode;
    if (target) url.searchParams.set("tlang", target);
    if (target || track.languageCode === "ar") fetch(url).then(r => r.text());
    else { const xhr = new XMLHttpRequest(); xhr.open("GET", url.href); xhr.send(); }
  };
}

function nfPlayer() {
  const video = document.querySelector("video");
  // The watch page puts a transparent click target above a separate video
  // stacking context. An overlay inside the canvas can look fine but miss clicks.
  const view = video.parentElement;
  const watch = document.createElement("div");
  watch.className = "watch-video";
  watch.style.cssText = "position:relative;width:1200px;height:675px;margin:80px auto";
  view.before(watch);
  watch.append(view);
  view.style.cssText = "margin:0;isolation:isolate";
  const canvas = document.createElement("div");
  canvas.dataset.uia = "video-canvas";
  canvas.style.cssText = "position:absolute;inset:0;transform:translateZ(0)";
  view.prepend(canvas);
  canvas.append(video);
  const controls = document.createElement("div");
  controls.dataset.uia = "controls-standard";
  controls.style.cssText = "position:absolute;inset:0;z-index:2";
  watch.append(controls);
  window.controlClicks = 0;
  controls.addEventListener("click", () => { window.controlClicks++; });
  const langs = ["en", "ja", "ar", "pt-BR", "pt-PT", "de"];
  window.mediaLead = 0;
  window.playbackCalls = [];
  // Like the public player, report a new position only on timeupdate.
  let position = video.currentTime;
  video.addEventListener("timeupdate", () => { position = video.currentTime; });
  const off = { isNoneTrack: true, trackId: "off" };
  let current = off;
  let native = [];
  const session = {
    getMovieId: () => location.pathname.split("/").pop(),
    getCurrentTime: () => Math.round(position * 1000) - window.mediaLead,
    setPlaybackRate(rate) { window.sessionRate = rate; video.playbackRate = rate; },
    play() { window.playbackCalls.push("play"); return video.play(); },
    pause() { window.playbackCalls.push("pause"); video.pause(); },
    getTimedTextTrackList: () => native,
    getTimedTextTrack: () => current,
    setTimedTextTrack(t) { current = t; },
    seek(ms) { window.playbackCalls.push("seek"); video.currentTime = (ms + window.mediaLead) / 1000; },
  };
  window.netflix = { appContext: { state: { playerApp: { getAPI: () => ({
    videoPlayer: { getAllPlayerSessionIds: () => [1], getVideoPlayerBySessionId: () => session },
  }) } } } };
  function offer(id, legacy) {
    const tracks = langs.map((bcp47, i) => {
      const url = "https://assets.nflxvideo.net/" + id + "/" + bcp47;
      const download = { [i % 2 ? "imsc1.1" : "webvtt-lssdh-ios8"]: legacy ? { downloadUrls: { 1: url } } : { urls: [{ url }] } };
      return { bcp47, rawTrackType: i === 1 ? "SDH" : "Subtitles", languageDescription: new Intl.DisplayNames("en", { type: "language" }).of(bcp47),
        ...(legacy ? { new_track_id: String(i), ttDownloadables: download } : { id: String(i), downloadables: download }) };
    });
    const data = { movieId: id, [legacy ? "timedtexttracks" : "textTracks"]: [...tracks, { isForcedNarrative: true, bcp47: "fr" }] };
    JSON.parse(JSON.stringify({ result: data }));
    return [off, ...tracks.map(({ bcp47, rawTrackType }, i) => ({ bcp47, rawTrackType, trackId: String(i) }))];
  }
  native = offer(101, false);
  offer(202, true);
  window.nextEpisode = () => {
    history.pushState(null, "", "/watch/202");
    video.currentTime = 0;
    video.dispatchEvent(new Event("loadedmetadata"));
  };
}

function pageHtml(platform, customPlayer) {
  const yt = platform === "youtube";
  return '<!doctype html><meta charset="utf-8"><title>Language lesson</title>' +
    '<style>body{margin:0;background:#111}#movie_player,.watch-video--player-view{position:relative;width:1200px;height:675px;margin:80px auto}video{width:100%;height:100%}.caption-window,.player-timedtext{color:white}</style>' +
    (yt ? '<main id="movie_player">' : '<main class="watch-video--player-view">') +
    '<video muted playsinline preload="auto" class="html5-main-video" src="/sample.webm"></video>' +
    (yt ? '<div class="caption-window">Native</div>' : '<div class="player-timedtext">Native</div>') + '</main>' +
    '<script>(' + (customPlayer || (yt ? ytPlayer : nfPlayer)).toString() + ')()</script>';
}

export async function simulate(browser, address, customPlayer) {
  const { context, page, menu } = browser;
  const clip = await readFile(new URL("silent.webm", import.meta.url));
  const requests = [];
  await context.route("https://**/*", async route => {
    const url = new URL(route.request().url());
    requests.push(url);
    if (url.href === address) return route.fulfill({ contentType: "text/html", body: pageHtml(address === youtube ? "youtube" : "netflix", customPlayer) });
    if (url.pathname === "/sample.webm") {
      const range = route.request().headers().range?.match(/bytes=(\d+)-(\d*)/);
      const start = Number(range?.[1] || 0);
      const end = Math.min(clip.length - 1, Number(range?.[2] || clip.length - 1));
      const headers = { "Accept-Ranges": "bytes", "Content-Length": String(end - start + 1) };
      if (range) headers["Content-Range"] = "bytes " + start + "-" + end + "/" + clip.length;
      return route.fulfill({ status: range ? 206 : 200, headers, contentType: "video/webm", body: clip.subarray(start, end + 1) });
    }
    if (url.pathname === "/api/timedtext") {
      const code = url.searchParams.get("tlang") || url.searchParams.get("lang");
      return route.fulfill({ contentType: "application/json", body: json3(code) });
    }
    if (url.hostname === "assets.nflxvideo.net") {
      const code = url.pathname.split("/").pop();
      const prefix = url.pathname.includes("/202/") ? "Episode 2 · " : "";
      const ttml = ["ja", "pt-BR", "de"].includes(code);
      return route.fulfill({ contentType: ttml ? "application/ttml+xml" : "text/vtt",
        headers: { "Access-Control-Allow-Origin": "https://www.netflix.com" },
        body: ttml ? xml(code, prefix) : vtt(code, prefix) });
    }
    return route.abort();
  });
  await page.goto(address);
  await menu.waitFor();
  await page.waitForFunction(() => document.querySelector("video")?.readyState >= 2);
  return requests;
}
