import css from "./panel.css";
import { el, btn, fold, picker, searchBox, watchInterfaceFont } from "./dom.js";
import { language } from "./common.js";
import { review } from "./review.js";

document.head.prepend(el("style", "", css));
watchInterfaceFont();
const list = document.querySelector("#list");
const filters = document.querySelector("#filters");
const exportButton = document.querySelector("#export");
const reviewButton = document.querySelector("#review");
reviewButton.addEventListener("click", () => review(shown));
let records = [], shown = [], filter = "", lang = "";
const search = searchBox("Search words", value => { filter = fold(value); draw(); });
const searchInput = search.querySelector("input");
filters.append(search);

function draw() {
  const count = records.length;
  shown = records.filter(r => (!lang || r.lang === lang)
    && (!filter || fold([r.word, r.lemma, r.reading, r.line, r.other, r.meaning, r.note || ""].join(" ")).includes(filter)));
  reviewButton.disabled = exportButton.disabled = !shown.length;
  document.querySelector("#count").textContent = count ? (shown.length < count ? shown.length + " of " : "") + count : "";
  filters.hidden = document.querySelector(".tools").hidden = !count;
  list.replaceChildren();
  if (!shown.length) {
    const empty = el("p", "nothing", count ? "No matches." : "Select a word in a caption to save it here.");
    if (count) empty.append(btn("Clear filters", null, () => {
      filter = lang = "";
      searchInput.value = "";
      filters.querySelector("select").value = "";
      draw();
      searchInput.focus();
    }, "flat"));
    list.append(empty);
  }
  for (const record of shown) list.append(wordRow(record));
}

function editNote(r, note, edit) {
  edit.disabled = true;
  const form = el("form", "note-form");
  const input = el("input");
  input.type = "text";
  input.dir = "auto";
  input.maxLength = 400;
  input.placeholder = "Meaning or hint";
  input.setAttribute("aria-label", "Note");
  input.value = r.note || "";
  const cancel = () => {
    form.replaceWith(note);
    edit.disabled = false;
    edit.focus();
  };
  input.addEventListener("keydown", e => { if (e.key === "Escape") cancel(); });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const value = input.value.trim();
    if (value === (r.note || "")) return cancel();
    const ok = await chrome.runtime.sendMessage({ type: "note", id: r.id, value });
    if (!ok) {
      input.setCustomValidity("Couldn’t save this note.");
      input.reportValidity();
      input.setCustomValidity("");
    }
  });
  const save = btn("Save note", "check", () => {});
  save.type = "submit";
  form.append(input, save, btn("Cancel", "close", cancel));
  note.replaceWith(form);
  input.focus();
}

function wordRow(r) {
  const row = el("article");
  row.dataset.id = r.id;
  const title = el("div", "term");
  const word = el("h2", "", r.word);
  word.dir = "auto";
  word.lang = r.lang;
  const label = [!lang && language(r.lang), r.word !== r.lemma && r.lemma, r.word !== r.reading && r.reading].filter(Boolean);
  title.append(word);
  if (label.length) title.append(el("div", "detail", [...new Set(label)].join(" · ")));
  if (r.meaning) title.append(el("p", "", r.meaning));
  const example = el("div", "example");
  const primary = el("div", "line", r.line);
  const secondary = el("p", "", r.other);
  primary.dir = secondary.dir = "auto";
  primary.lang = r.lang;
  secondary.lang = r.otherLang || "und";
  example.append(primary);
  if (r.other) example.append(secondary);
  const note = el("p", "note", r.note);
  note.dir = "auto";
  example.append(note);
  const edit = btn(r.note ? "Edit note" : "Add note", "edit", () => editNote(r, note, edit));
  edit.setAttribute("aria-description", r.word);
  const actions = el("div", "word-actions");
  const remove = btn("Remove " + r.word, "trash", () => chrome.runtime.sendMessage({ type: "remove", id: r.id }));
  actions.append(edit, remove);
  row.append(title, example, actions);
  return row;
}

function update(words) {
  const editing = document.querySelector(".note-form:focus-within")?.closest("article").dataset.id;
  records = words;
  const langs = [...new Set(words.map(r => r.lang))].sort();
  if (langs.length < 2 || !langs.includes(lang)) lang = "";
  if (!words.length) searchInput.value = filter = "";
  const selection = picker("Filter by language", [["", "All languages"], ...langs.map(id => [id, language(id)])],
    lang, value => { lang = value; draw(); });
  selection.hidden = langs.length < 2;
  filters.querySelector("select")?.remove();
  filters.append(selection);
  draw();
  if (editing) list.querySelector('[data-id="' + CSS.escape(editing) + '"] .word-actions button')?.focus({ preventScroll: true });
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
