import { el, btn } from "./dom.js";
import { language } from "./common.js";

function phrase(tag, cls, text, lang) {
  const node = el(tag, cls, text);
  node.dir = "auto";
  node.lang = lang || "und";
  return node;
}

// A review is deliberately session-only. The list comes from the current
// filters. "Again" moves the card to the end of this deck.
export function review(words) {
  if (!words.length) return;
  const deck = [...words];
  const dialog = el("dialog", "review");
  const frame = el("div", "review-frame");
  const header = el("div", "review-line");
  const lang = el("span");
  const progress = el("span", "counter");
  const exit = btn("End review", "close", () => dialog.close());
  const face = el("div", "face");
  face.setAttribute("aria-live", "polite");
  const actions = el("div", "review-actions");
  header.append(lang, progress, exit);
  frame.append(header, face, actions);
  dialog.append(frame);
  dialog.setAttribute("aria-label", "Word review");
  document.body.append(dialog);

  let revealed = false;
  function show() {
    revealed = false;
    const card = deck[0];
    header.hidden = !card;
    if (!card) {
      face.replaceChildren(el("h2", "", words.length + (words.length === 1 ? " word reviewed" : " words reviewed")));
      actions.replaceChildren(btn("Done", null, () => dialog.close(), "primary"));
    } else {
      lang.textContent = language(card.lang);
      progress.textContent = deck.length + " left";
      const term = phrase("h2", "", card.word, card.lang);
      const source = phrase("p", "sentence", card.line, card.lang);
      face.replaceChildren(term, source);
      actions.replaceChildren(btn("Show answer", null, answer, "primary"));
    }
    actions.firstChild.focus({ preventScroll: true });
    face.scrollTop = 0;
  }
  function answer() {
    if (revealed || !deck.length) return;
    revealed = true;
    const card = deck[0];
    const notes = el("div", "answer");
    const reading = [card.word !== card.lemma && card.lemma, card.word !== card.reading && card.reading].filter(Boolean);
    if (reading.length) notes.append(phrase("div", "pronunciation", [...new Set(reading)].join(" · "), card.lang));
    if (card.note) notes.append(phrase("p", "note", card.note));
    if (card.meaning) notes.append(phrase("p", "definition", card.meaning, "en"));
    if (card.other) notes.append(phrase("p", "translation", card.other, card.otherLang));
    if (!notes.childElementCount) notes.append(el("p", "definition", "No meaning saved."));
    face.append(notes);
    if (face.scrollHeight > face.clientHeight) face.scrollTop = notes.offsetTop - face.offsetTop;
    actions.replaceChildren(btn("Again", null, () => grade(false), "again"),
      btn("Got it", null, () => grade(true), "primary"));
    actions.lastChild.focus({ preventScroll: true });
  }
  function grade(known) {
    if (!revealed) return;
    const card = deck.shift();
    if (!known) deck.push(card);
    show();
  }
  dialog.addEventListener("keydown", event => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || !deck.length) return;
    if (event.key === " " && !revealed && event.target !== exit) answer();
    else if (event.key === "ArrowLeft" && revealed) grade(false);
    else if (event.key === "ArrowRight" && revealed) grade(true);
    else return;
    event.preventDefault();
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
  show();
}
