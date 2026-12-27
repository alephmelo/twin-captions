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
  const progress = el("span", "counter");
  const meter = el("progress");
  meter.max = words.length;
  meter.setAttribute("aria-label", "Completed cards");
  const exit = btn("End review", "close", () => dialog.close());
  const face = el("div", "face");
  face.setAttribute("aria-live", "polite");
  const actions = el("div", "review-actions");
  header.append(progress, exit);
  frame.append(header, meter, face, actions);
  dialog.append(frame);
  dialog.setAttribute("aria-label", "Word review");
  document.body.append(dialog);

  let revealed = false;
  function show() {
    revealed = false;
    const card = deck[0];
    meter.value = words.length - deck.length;
    progress.textContent = meter.value + " of " + words.length + " reviewed";
    if (!card) {
      face.replaceChildren(el("div", "eyebrow", "Review complete"), el("h2", "", "All caught up"));
      actions.replaceChildren(btn("Done", null, () => dialog.close(), "primary"));
    } else {
      const term = phrase("h2", "", card.word, card.lang);
      const source = phrase("p", "sentence", card.line, card.lang);
      face.replaceChildren(el("div", "eyebrow", language(card.lang)), term, source);
      actions.replaceChildren(btn("Show answer", null, answer, "primary"));
    }
    actions.firstChild.focus({ preventScroll: true });
    frame.scrollTop = 0;
  }
  function answer() {
    if (revealed || !deck.length) return;
    revealed = true;
    const card = deck[0];
    const notes = el("div", "answer");
    const reading = [card.word !== card.lemma && card.lemma, card.word !== card.reading && card.reading].filter(Boolean).join(" · ");
    if (reading) notes.append(phrase("div", "pronunciation", reading, card.lang));
    if (card.note) notes.append(phrase("p", "note", card.note));
    if (card.meaning) notes.append(phrase("p", "definition", card.meaning, "en"));
    if (card.other) notes.append(phrase("p", "translation", card.other, card.otherLang));
    if (!notes.childElementCount) notes.append(el("p", "definition", "Add your own meaning in Saved words."));
    face.append(notes);
    actions.replaceChildren(btn("Again", "replay", () => grade(false), "again", true),
      btn("Got it", "check", () => grade(true), "primary", true));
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
    if (event.key === " " && !revealed) answer();
    else if (event.key === "ArrowLeft" && revealed) grade(false);
    else if (event.key === "ArrowRight" && revealed) grade(true);
    else return;
    event.preventDefault();
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
  show();
}
