import logo from "./icon.svg";
import { defaults } from "./common.js";

// Extension pages can be open without a video or an active player session.
export function watchInterfaceFont() {
  const apply = prefs => { document.body.dataset.interfaceFont = prefs?.interfaceFont || defaults.interfaceFont; };
  chrome.storage.local.get("prefs").then(({ prefs }) => apply(prefs));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.prefs) apply(changes.prefs.newValue);
  });
}

const paths = {
  close: "M6 6l12 12M6 18 18 6",
  back: "M20 12H4m7-7-7 7 7 7",
  down: "m6 9 6 6 6-6",
  check: "m4 12 5 5L20 6",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  swap: "M7 20V4m-4 4 4-4 4 4m6-4v16m-4-4 4 4 4-4",
  file: "M6 20H4V4h10l5 5v11h-2M14 4v5h5m-8 12V12m-3 3 3-3 3 3",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
  book: "M12 6C8 3 4 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-2-1-6-2-10 1Zm0 0v14",
  save: "M6 3h12v18l-6-4-6 4Z",
  loop: "M4 11V9a4 4 0 0 1 4-4h12m-4-3 4 3-4 4M20 13v2a4 4 0 0 1-4 4H4m4 3-4-3 4-4",
  previous: "M6 5v14m12 0L9 12l9-7Z",
  next: "M18 5v14M6 19l9-7-9-7Z",
  replay: "M4 10a8 8 0 1 1 1 7M4 4v6h6",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2",
  speaker: "M3 9h4l5-4v14l-5-4H3ZM16 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  trash: "M3 6h18M9 6V3h6v3m-9 0 1 15h10l1-15m-8 4v7m4-7v7",
};

export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

export function mark() {
  const img = el("img", "brand-mark");
  img.alt = "";
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(logo);
  return img;
}

export function icon(name, size = 17) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-width": "1.8",
    width: size, height: size, "aria-hidden": "true" })) svg.setAttribute(k, v);
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}

export function btn(label, glyph, click, cls = "icon-button", showText = false) {
  const b = el("button", cls);
  b.type = "button";
  b.setAttribute("aria-label", label);
  if (glyph) b.append(icon(glyph));
  if (!glyph || showText) b.append(document.createTextNode(label));
  if (glyph && !showText) b.title = label;
  b.addEventListener("click", click);
  return b;
}

export function link(label, url, cls = "text-link") {
  const node = el("a", cls, label);
  node.href = url;
  node.rel = "noopener noreferrer";
  node.target = "_blank";
  return node;
}

export function control(label, checked, onChange, small = false) {
  const toggle = btn(label, null, () => {
    const next = toggle.getAttribute("aria-checked") !== "true";
    toggle.setAttribute("aria-checked", String(next));
    onChange(next);
  }, "switch" + (small ? " small" : ""));
  toggle.textContent = "";
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-checked", String(checked));
  toggle.title = label;
  return toggle;
}

export function picker(label, options, value, onChange) {
  const select = el("select", "choice");
  select.setAttribute("aria-label", label);
  for (const [id, text] of options) select.append(new Option(text, id));
  select.value = String(value);
  select.addEventListener("change", () => onChange(select.value));
  return select;
}

export function searchBox(label, change) {
  const box = el("div", "search");
  const input = el("input");
  input.type = "search";
  input.placeholder = label;
  input.setAttribute("aria-label", label);
  input.autocomplete = "off";
  input.addEventListener("input", () => change(input.value));
  box.append(icon("search"), input);
  return box;
}

export const fold = text => String(text).normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
