import { language, packCode } from "./common.js";
import { btn, el, fold, icon, searchBox } from "./dom.js";
import { sendMessage } from "./runtime.js";

const size = bytes => (bytes / 1e6).toFixed(1) + " MB";
const aliases = {
  hbs: "bs hr sr cnr bosanski hrvatski srpski српски montenegrin",
  nb: "no norwegian norsk", tl: "fil filipino tagalog",
  "zh-Hans": "zh-cn zh-sg 简体中文", "zh-Hant": "zh-tw zh-hk zh-mo 繁體中文",
};

function describe({ code, bytes }) {
  const title = code === "hbs" ? "Bosnian, Croatian & Serbian" : language(code);
  const own = code === "hbs" ? "" : new Intl.DisplayNames([code], { type: "language" }).of(code);
  const label = own && fold(own) !== fold(title) ? "\u2068" + own + "\u2069 · " + size(bytes) : size(bytes);
  const search = fold([title, code, own, aliases[code]].join(" "));
  return { code, bytes, title, label, search };
}

function packRow({ title, code, label, bytes }) {
  const row = el("div", "pack-row");
  const info = el("div", "pack-info");
  const note = el("small", "", label);
  const progress = el("progress");
  progress.max = 100;
  progress.setAttribute("aria-label", title + " download");
  info.append(el("span", "", title), note, progress);
  const button = btn("", null, async event => {
    // Inside a player the page can also see these controls. A script cannot
    // initiate network requests or erase downloaded files by calling click().
    if (!event.isTrusted) return;
    const op = button.dataset.op;
    button.disabled = true;
    const ok = await sendMessage({ type: "offline", op, code });
    button.disabled = false;
    if (!ok && op === button.dataset.op) note.textContent = "Couldn’t " + op + ". Try again.";
  }, "pack-action");
  row.append(info, button);
  function update({ status, message, progress: percent } = {}) {
    const ready = status === "ready";
    const busy = status === "downloading" || status === "queued";
    const action = ready ? "Remove" : busy ? "Cancel" : message ? "Retry" : "Download";
    if (action !== button.textContent) {
      button.dataset.op = ready ? "remove" : busy ? "cancel" : "download";
      button.replaceChildren(icon(ready ? "trash" : busy ? "close" : "download", 15), action);
      button.setAttribute("aria-label", action + " " + title);
      row.classList.toggle("installed", ready);
    }
    progress.hidden = status !== "downloading";
    note.textContent = status === "queued" ? "Queued · " + size(bytes)
      : busy ? (percent === 100 ? "Verifying…" : "Downloading · " + percent + "%")
      : ready ? "Installed · " + size(bytes) : message || label;
    if (!progress.hidden) progress.value = percent;
  }
  return { row, update };
}

export class PackPanel {
  constructor(body, player) {
    this.body = body;
    this.current = new Set(player?.lines.map(line => packCode(player.tracks.find(t => t.id === line.id)?.lang)));
    body.classList.add("packs");
    this.load();
  }

  async load() {
    const { body } = this;
    const heading = el("div", "pack-heading");
    this.total = el("span");
    this.total.setAttribute("role", "status");
    heading.append(el("h2", "", "Offline translation"), this.total);
    this.help = el("p", "pack-help");
    const list = el("div", "pack-list");
    list.append(el("p", "muted", "Loading languages…"));
    body.replaceChildren(heading, this.help, list);
    const result = await sendMessage({ type: "offline", op: "list" });
    if (!body.isConnected) return;
    if (!result?.catalog) {
      list.replaceChildren(el("p", "muted", "Couldn’t open language packs."), btn("Retry", null, () => this.load(), "flat"));
      return;
    }

    const entries = result.catalog.map(describe).sort((a, b) => a.title.localeCompare(b.title));
    for (const entry of entries) Object.assign(entry, packRow(entry));
    this.entries = entries;
    this.update(this.state || result.state);
    const render = query => {
      const term = fold(query);
      const codeMatch = packCode(term);
      const groups = [[], [], []];
      for (const entry of entries) {
        const { code, search, row } = entry;
        if (!search.includes(term) && codeMatch !== code) continue;
        const group = this.current.has(code) ? 0 : this.state[code] ? 1 : 2;
        groups[group].push(row);
      }
      list.replaceChildren();
      for (const [i, rows] of groups.entries()) {
        if (!rows.length) continue;
        const label = ["Current subtitles", "Your packs", "Available languages"][i];
        list.append(el("div", "group-label", label), ...rows);
      }
      if (!list.childElementCount) list.append(el("p", "muted", "No matching language pack."));
      list.scrollTop = 0;
    };
    list.before(searchBox("Search language packs", render));
    render("");
  }

  update(state) {
    this.state = state;
    if (!this.entries) return;
    let bytes = 0;
    for (const entry of this.entries) {
      const item = state[entry.code];
      if (item?.status === "ready") bytes += entry.bytes;
      if (entry.status !== item?.status || item?.status === "downloading" || !entry.row.isConnected) entry.update(item);
      entry.status = item?.status;
    }
    if (this.bytes !== bytes) {
      this.bytes = bytes;
      this.total.textContent = bytes ? size(bytes) + " on disk" : "";
      this.help.textContent = bytes ? "Click a word for its meaning or choose English offline for the other subtitle line."
        : "Download a language to translate words and captions into English on this device.";
    }
  }
}
