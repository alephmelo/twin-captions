import css from "./panel.css";
import { el, btn, fold, picker, searchBox, icon, watchInterfaceFont } from "./dom.js";
import { language } from "./common.js";
import { review } from "./review.js";

document.head.prepend(el("style", "", css));
watchInterfaceFont();
const list = document.querySelector("#list");
const exportButton = document.querySelector("#export");
exportButton.prepend(icon("download"));
const reviewButton = document.querySelector("#review");
reviewButton.prepend(icon("book"));
reviewButton.addEventListener("click", () => review(shown));
let records = [], shown = [], filter = "", lang = "";

function draw() {
  const count = records.length;
  shown = records.filter(r => (!lang || r.lang === lang)
    && (!filter || fold([r.word, r.lemma, r.reading, r.line, r.other, r.meaning, r.note || ""].join(" ")).includes(filter)));
  reviewButton.disabled = exportButton.disabled = !shown.length;
  document.querySelector("#count").textContent = (shown.length < count ? shown.length + " of " : "") +
    count + (count === 1 ? " word" : " words");
  list.replaceChildren();
  if (!shown.length) list.append(el("p", "nothing", count ?
    "No matches. Try a different language or word." : "Click a word in your subtitles and choose Save word to keep it here."));
  for (const r of shown) {
    const row = el("article");
    const title = el("div", "term");
    const word = el("h2", "", r.word);
    word.dir = "auto";
    word.lang = r.lang;
    const label = [language(r.lang), r.word !== r.lemma && r.lemma, r.word !== r.reading && r.reading].filter(Boolean).join(" · ");
    title.append(word, el("div", "detail", label));
    if (r.meaning) title.append(el("p", "", r.meaning));
    const example = el("div", "example");
    const primary = el("div", "line", r.line);
    const secondary = el("p", "", r.other);
    primary.dir = secondary.dir = "auto";
    const edit = btn(r.note || "Add a meaning", null, () => {
      const form = el("form", "note-form");
      const input = el("input");
      input.type = "text";
      input.dir = "auto";
      input.maxLength = 400;
      input.placeholder = "Meaning or memory hint";
      input.setAttribute("aria-label", "Meaning or memory hint");
      input.value = r.note || "";
      const cancel = () => form.replaceWith(edit);
      input.addEventListener("keydown", e => { if (e.key === "Escape") cancel(); });
      form.addEventListener("submit", async e => {
        e.preventDefault();
        const value = input.value.trim();
        if (value === (r.note || "")) return cancel();
        const ok = await chrome.runtime.sendMessage({ type: "note", id: r.id, value });
        if (!ok) input.setCustomValidity("Couldn’t save this note.");
      });
      const save = btn("Save meaning", "check", () => {});
      save.type = "submit";
      form.append(input, save, btn("Cancel", "close", cancel));
      edit.replaceWith(form);
      input.focus();
    }, "edit-note");
    edit.title = "Edit meaning";
    edit.dir = "auto";
    example.append(primary, secondary, edit);
    const remove = btn("Remove " + r.word, "trash", () => chrome.runtime.sendMessage({ type: "remove", id: r.id }));
    row.append(title, example, remove);
    list.append(row);
  }
}

function update(words) {
  records = words;
  const langs = [...new Set(words.map(r => r.lang))].sort();
  if (!langs.includes(lang)) lang = "";
  const selection = picker("Filter by language", [["", "All languages"], ...langs.map(id => [id, language(id)])],
    lang, value => { lang = value; draw(); });
  const filters = document.querySelector("#filters");
  if (filters.querySelector("select")) filters.querySelector("select").replaceWith(selection);
  else filters.append(searchBox("Search words and examples", value => { filter = fold(value); draw(); }), selection);
  draw();
}

function safeField(raw) {
  const field = String(raw ?? "").replace(/[\t\r\n]+/g, " ").trim();
  return /^[=+\-@]/.test(field) ? "'" + field : field;
}
exportButton.addEventListener("click", () => {
  const fields = ["word", "lang", "lemma", "reading", "meaning", "line", "other", "otherLang", "note"];
  const rows = [fields.join("\t"), ...shown.map(r => fields.map(k => safeField(r[k])).join("\t"))];
  const a = el("a");
  a.download = "twin-captions.tsv";
  a.href = URL.createObjectURL(new Blob([rows.join("\r\n")], { type: "text/tab-separated-values;charset=utf-8" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.words) update(changes.words.newValue || []);
});
chrome.storage.local.get("words").then(({ words = [] }) => update(words));
