// Internally, all times are seconds on the same timeline as HTMLMediaElement.
export const MAX_BYTES = 8 * 1024 * 1024;

const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", lrm: "\u200e", rlm: "\u200f" };
function plainText(source) {
  return source.replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>\n]*>/g, "")
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, entity) => {
      if (entity[0] !== "#") return Object.hasOwn(entities, entity) ? entities[entity] : whole;
      const n = entity[1] === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    });
}

function clean(text) {
  return text.replace(/[\t \u00a0]+/g, " ").replace(/ *\n+ */g, "\n").trim().slice(0, 4000);
}

export function timeline(input) {
  const cues = [];
  for (const item of input) {
    if (cues.length >= 50000) break;
    if (!item || typeof item.text !== "string" || !Number.isFinite(item.start) || item.start < 0) continue;
    const text = clean(item.text);
    if (!text || item.start > 604800) continue;
    cues.push({ start: item.start, end: item.end, text });
  }
  cues.sort((a, b) => a.start - b.start);
  const merged = [];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i], prev = merged.at(-1);
    if (!Number.isFinite(cue.end) || cue.end <= cue.start) cue.end = cues[i + 1]?.start || cue.start + 4;
    if (prev?.start === cue.start && prev.end === cue.end) {
      if (cue.text !== prev.text) prev.text = (prev.text + "\n" + cue.text).slice(0, 4000);
    } else {
      merged.push(cue);
    }
  }
  return merged;
}

// A prefix maximum lets overlapping speakers and long cues survive a binary search.
export function indexCues(cues) {
  let latest = 0;
  return cues.map(({ start, end, text }) => ({ start, end, text, latest: latest = Math.max(latest, end) }));
}

export function cursor(cues, time) {
  let lo = 0, hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].start <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

const MAX_ACTIVE = 4;

export function active(cues, time) {
  const found = [];
  for (let i = cursor(cues, time); i >= 0 && cues[i].latest > time; i--) {
    if (cues[i].end > time) found.unshift(cues[i]);
    if (found.length === MAX_ACTIVE) break;
  }
  return found;
}

// Netflix often splits a sentence in just one language. Pair cues when the
// midpoint of the shorter one falls inside the longer one, in either order.
// This ignores small overlaps with the previous or next line. Keep each
// bottom cue only once, even when it spans several consecutive top cues.
export function matchTiming(top, bottom) {
  const groups = new Map();
  for (const b of bottom) {
    for (const a of active(top, (b.start + b.end) / 2)) {
      if (b.end - b.start > a.end - a.start) continue;
      if (!groups.has(a)) groups.set(a, []);
      groups.get(a).push(b);
    }
  }
  const spans = new Map();
  for (const a of top) {
    const parts = groups.get(a) || [];
    for (const b of active(bottom, (a.start + a.end) / 2)) {
      if (a.end - a.start < b.end - b.start) parts.push(b);
    }
    // A long sign or sound effect may overlap a whole conversation. Keep
    // those replies on their own clock instead of dropping words on screen.
    if (parts.length > MAX_ACTIVE) continue;
    for (const b of parts) {
      const span = spans.get(b);
      if (span) span.end = Math.max(span.end, a.end);
      else spans.set(b, { start: a.start, end: a.end, text: b.text });
    }
  }
  // Keep sounds and dialogue with no counterpart on their original clock.
  return indexCues(bottom.map(b => spans.get(b) || b).sort((a, b) => a.start - b.start));
}

export function timeLabel(t) {
  const n = Math.floor(Math.max(0, t));
  return [Math.floor(n / 3600) || null, Math.floor(n / 60) % 60, n % 60]
    .filter(x => x !== null).map((v, i) => i ? String(v).padStart(2, "0") : v).join(":");
}

export function seconds(value, tickRate = 10000000, frameRate = 30) {
  if (value == null) return NaN;
  const stamp = String(value).trim().replace(",", ".");
  const unit = stamp.match(/^(\d+(?:\.\d+)?)(ms|h|m|s|t|f)$/);
  if (unit) return Number(unit[1]) * ({ ms: 0.001, s: 1, m: 60, h: 3600, t: 1 / tickRate, f: 1 / frameRate })[unit[2]];
  if (!/^(?:\d+:){0,3}\d+(?:\.\d+)?$/.test(stamp)) return NaN;
  const numbers = stamp.split(":").map(Number);
  const frames = numbers.length === 4 ? numbers.pop() / frameRate : 0;
  return numbers.reduce((t, v) => t * 60 + v, 0) + frames;
}

function fromVtt(source) {
  const cues = [];
  for (const block of source.split(/\n[ \t]*\n+/)) {
    if (/^\s*(NOTE|STYLE|REGION)\b/.test(block)) continue;
    const lines = block.split("\n");
    const i = lines.findIndex(line => line.includes("-->"));
    if (i < 0) continue;
    const m = lines[i].trim().match(/^(\S+)\s*-->\s*(\S+)/);
    if (!m) continue;
    cues.push({ start: seconds(m[1]), end: seconds(m[2]), text: plainText(lines.slice(i + 1).join("\n")) });
  }
  return cues;
}

// SSA/ASS is treated strictly as text. Ignore fonts, styling directives,
// attachments and vector drawings. Commas in the final text field are literal.
function fromAss(source) {
  const section = source.split(/^\s*\[Events\]\s*$/im)[1];
  if (!section) return [];
  let fields = ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"];
  const cues = [];
  for (const raw of section.split("\n")) {
    const row = raw.trim();
    if (row.startsWith("[")) break;
    if (/^format:/i.test(row)) fields = row.slice(7).split(",").map(key => key.trim().toLowerCase());
    if (!/^dialogue:/i.test(row) || fields.at(-1) !== "text") continue;
    const values = row.slice(9).split(",");
    if (values.length < fields.length) continue;
    const dialogue = values.slice(fields.length - 1).join(",");
    if (/\{[^}]*\\p[1-9]/.test(dialogue)) continue;
    const text = plainText(dialogue.replace(/\{[^}]*\}/g, "").replace(/\\[nN]/g, "\n").replace(/\\h/g, " "));
    cues.push({ start: seconds(values[fields.indexOf("start")]), end: seconds(values[fields.indexOf("end")]), text });
  }
  return cues;
}

// Both TTML files and Netflix's rendered captions can split words across
// nested spans and use an explicit break between adjacent lines.
export function subtitleText(node) {
  if (node.nodeType === 3 || node.nodeType === 4) return node.nodeValue;
  if (node.localName === "br") return "\n";
  if (node.localName === "rt" || node.getAttribute?.("tts:ruby") === "text") return "";
  return Array.from(node.childNodes, subtitleText).join("");
}

function fromXml(source) {
  if (/<!DOCTYPE/i.test(source)) return [];
  const doc = new DOMParser().parseFromString(source, "application/xml");
  const root = doc.documentElement;
  if (doc.querySelector("parsererror")) return [];
  const rate = (name, fallback) => Number(Array.from(root.attributes).find(a => a.localName === name)?.value) || fallback;
  const stamp = s => seconds(s, rate("tickRate", 10_000_000), rate("frameRate", 30));
  const cues = [];
  for (const node of doc.getElementsByTagNameNS("*", "*")) {
    if (node.localName !== "p" && node.localName !== "text") continue;
    const ms = node.hasAttribute("t");
    const start = ms ? Number(node.getAttribute("t")) / 1000 : stamp(node.getAttribute("begin") ?? node.getAttribute("start"));
    const end = node.hasAttribute("end") ? stamp(node.getAttribute("end"))
      : start + (ms ? Number(node.getAttribute("d")) / 1000 : stamp(node.getAttribute("dur")));
    cues.push({ start, end, text: subtitleText(node) });
  }
  return cues;
}

function fromJson(data) {
  if (!Array.isArray(data?.events)) return [];
  const cues = [];
  for (const ev of data.events) {
    if (!Array.isArray(ev.segs) || !ev.segs.length) continue;
    const start = (ev.tStartMs ?? 0) / 1000;
    const text = ev.segs.map(s => s.utf8 ?? "").join("");
    if (!text.trim()) continue;
    const prev = cues.at(-1);
    // YouTube's rolling ASR windows retain the previous line for several seconds.
    if (prev && prev.end > start && (ev.aAppend || ev.segs.some(s => s.tOffsetMs != null))) prev.end = start;
    cues.push({ start, end: start + ev.dDurationMs / 1000, text });
  }
  return cues;
}

export function parseTrack(body) {
  try {
    if (typeof body !== "string" || body.length > MAX_BYTES) return [];
    const source = body.replace(/^\uFEFF/, "").trim().replace(/\r\n?/g, "\n");
    if (source.startsWith("{")) return timeline(fromJson(JSON.parse(source)));
    if (source.startsWith("<")) return timeline(fromXml(source));
    if (/^\s*\[Events\]\s*$/im.test(source)) return timeline(fromAss(source));
    return timeline(fromVtt(source));
  } catch {
    return [];
  }
}

export function htmlCues(track) {
  return timeline(Array.from(track.cues || [], c => ({
    start: c.startTime, end: c.endTime, text: plainText(String(c.text || "")),
  })));
}
