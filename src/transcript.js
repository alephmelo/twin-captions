import { delay, movieKey, normalized } from "./common.js";
import { seconds, timeline, MAX_BYTES } from "./cues.js";
import { contextSignal as signal } from "./runtime.js";

const expanded = 'ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]';
const rows = "transcript-segment-view-model, ytd-transcript-segment-renderer";
const panel = () => [...document.querySelectorAll(expanded)].find(node => node.querySelector(rows));
const same = s => String(s || "").normalize().replace(/[\u200e\u200f]/g, "").trim().toLowerCase();
let session;

// Limit traversal to the already displayed transcript, never the watch page's
// recommendation tree or user data. The language sheet can be nested in a list.
function* properties(root, name, depth = 0) {
  if (!root || typeof root !== "object" || depth > 34) return;
  for (const [k, item] of Object.entries(root)) {
    if (k === name) yield item;
    if (item && typeof item === "object") yield* properties(item, name, depth + 1);
  }
}

function extract(header) {
  const options = [];
  for (const entry of properties(header, "listItemViewModel")) {
    const title = entry.title?.content;
    if (!title) continue;
    const commands = entry.rendererContext?.commandContext;
    const endpoint = properties(commands, "refreshPanelEndpoint").next().value;
    if (endpoint?.identifier?.tag !== "PAmodern_transcript_view") continue;
    const value = endpoint.reloadContinuationData?.continuation;
    if (typeof value !== "string" || !value) continue;
    options.push({ label: same(title), current: entry.isSelected === true, value });
  }
  return options;
}

function read(node) {
  const cues = [];
  for (const item of node.querySelectorAll(rows)) {
    const time = item.querySelector(".ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp")?.textContent;
    const line = item.querySelector('[role="text"], .segment-text')?.textContent;
    if (time && line) cues.push({ start: seconds(time), text: line });
  }
  return timeline(cues);
}

function names(track) {
  const labels = [track.label, track.native?.displayName];
  if (track.kind !== "asr" && !track.variant) labels.push(track.native?.languageName);
  return labels.map(same).filter(Boolean);
}

function panelCues(data) {
  const cues = [];
  for (const segment of properties(data?.content, "transcriptSegmentViewModel")) {
    const stamp = segment.timestamp;
    const text = segment.attributedText?.content ?? segment.simpleText;
    if (typeof text !== "string" || !stamp) continue;
    const start = seconds(stamp);
    const line = text.startsWith(stamp) && segment.textUtf16Length < text.length
      ? text.slice(stamp.length).trim() : text;
    if (Number.isFinite(start)) cues.push({ start, text: line });
  }
  return timeline(cues);
}

const panelId = "PAmodern_transcript_view";
const transcriptButton = () => document.querySelector("ytd-video-description-transcript-section-renderer button, ytd-video-description-transcript-section-renderer a, button[aria-label='Show transcript']");

// The standalone and combined chapter layouts supply different commands for
// the same transcript. Use only the parameters on the current title's button.
function panelParams(id) {
  const button = transcriptButton();
  const watchId = button?.closest("ytd-watch-flexy")?.getAttribute("video-id");
  if (watchId && watchId !== id) return null;
  const command = button?.closest("ytd-button-renderer")?.data?.command;
  for (const action of command?.commandExecutorCommand?.commands || []) {
    const entry = action.updateEngagementPanelContentCommand || action.showEngagementPanelEndpoint;
    const tag = (entry?.contentSourcePanelIdentifier || entry?.identifier)?.tag;
    const params = entry?.globalConfiguration?.params;
    if (tag === panelId && typeof params === "string" && params) return params;
  }
  return null;
}

async function requestPanel(selection, hl = document.documentElement.lang || "en") {
  const version = window.ytcfg?.get?.("INNERTUBE_CLIENT_VERSION");
  if (!version) return [];
  const client = { clientName: "WEB", clientVersion: version, hl };
  const response = await fetch("/youtubei/v1/get_panel?prettyPrint=false", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ context: { client }, ...selection }),
    redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
  });
  if (!response.ok || Number(response.headers.get("content-length")) > MAX_BYTES) return [];
  return panelCues(await response.json());
}

async function observe(id, valid) {
  const first = panel();
  if (document.querySelector(expanded) && !first) return null;
  const trigger = transcriptButton();
  if (!first && !trigger) return null;
  if (!first) trigger.click();
  let active = first;
  try {
    for (let i = 0; i < 65 && valid(); i++) {
      active ||= panel();
      if (active) {
        const cues = read(active);
        const options = extract(active.data?.header);
        if (cues.length) return { options, cues };
      }
      await delay(65);
    }
    return null;
  } finally {
    if (!first && movieKey() === id) {
      (active || panel())?.querySelector("#visibility-button button, #header button[aria-label^='Close']")?.click();
    }
  }
}

export function forgetTranscript() { session = null; }
export function existingTranscript(id, track) {
  return session?.id === id && session.results.get(track.id);
}

// Some layouts have no language menu. The same title's transcript panel can
// be localized, but the service may silently return the original transcript.
// Limit this to languages listed for this video and compare against the source.
function fingerprint(cues) {
  return cues.map(cue => cue.text).join("").normalize().replace(/[\s\u200e\u200f]+/g, "");
}

function plausible(text, lang) {
  if (!text) return false;
  try {
    const script = new Intl.Locale(lang).maximize().script;
    if (script === "Jpan") return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
    if (script === "Kore") return /[\p{Script=Hangul}\p{Script=Han}]/u.test(text);
    if (script === "Hans" || script === "Hant") return /\p{Script=Han}/u.test(text);
    return !script || new RegExp("\\p{Script_Extensions=" + script + "}", "u").test(text);
  } catch { return true; } // Some valid BCP-47 scripts have no Unicode property.
}

function store(state, track, cues) {
  state.results.set(track.id, cues);
  if (state.results.size > 10) state.results.delete(state.results.keys().next().value);
}

async function localized(state, wanted, tracks, valid) {
  const params = panelParams(state.id);
  if (!params) return;
  const source = tracks.find(t => t.spoken);
  if (!source) return;
  // A locale cannot distinguish named variants or ASR from a manual track.
  const unambiguous = t => !t.variant && !tracks.some(other => other !== t && other.id !== t.id &&
    other.native && normalized(other.lang) === normalized(t.lang) && (other.kind !== "asr" || t.kind === "asr"));
  const eligible = wanted.filter(unambiguous);
  if (!eligible.length) return;
  const request = track => requestPanel({ panelId, params }, track.lang).catch(() => []);
  const primary = state.original || await request(source);
  if (!valid() || !primary.length) return;
  const original = fingerprint(primary);
  if (!plausible(original, source.lang)) return;
  state.original = primary;
  await Promise.all(eligible.map(async track => {
    if (track.id === source.id) return store(state, track, primary);
    const cues = await request(track);
    if (!valid() || !cues.length) return;
    const text = fingerprint(cues);
    if (text !== original && plausible(text, track.lang)) store(state, track, cues);
  }));
}

export async function transcriptTracks(id, wanted, tracks, valid) {
  const found = new Map();
  if (!wanted.length || !valid()) return found;
  if (session?.id !== id) session = { id, results: new Map() };
  const state = session;
  const missing = () => wanted.filter(track => !state.results.has(track.id));
  await localized(state, missing(), tracks, valid);
  if (!valid()) return found;
  // Older interfaces and variant-specific transcripts can require a particular
  // choice from the on-screen menu. Leave a panel opened by the viewer alone.
  if (missing().length && !state.panel) state.panel = await observe(id, valid);
  if (!valid()) return found;
  if (state.panel) {
    const { options, cues } = state.panel;
    await Promise.all(missing().map(async track => {
      const labels = names(track);
      const option = options.find(item => labels.includes(item.label));
      let lines;
      if (option?.current || (!options.length && track.spoken && !state.original)) lines = cues;
      else if (option) lines = await requestPanel({ continuation: option.value }).catch(() => []);
      if (valid() && lines?.length) store(state, track, lines);
    }));
  }
  for (const track of wanted) {
    if (state.results.has(track.id)) found.set(track.id, state.results.get(track.id));
  }
  return found;
}
