import { Panel } from "./panel.js";
import css from "./panel.css";
import { el, watchInterfaceFont } from "./dom.js";

document.head.append(el("style", "", css));
watchInterfaceFont();
const panel = new Panel(document.querySelector("#popup"), send);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.packs) panel.packs?.update(changes.packs.newValue || {});
});
let target;
let adjustment = 0;

async function send(cmd, value) {
  if (!target) return;
  if (cmd === "adjust") adjustment++;
  const before = adjustment;
  const result = await chrome.tabs.sendMessage(target, { cmd, value }).catch(() => null);
  if (cmd === "transcript" || cmd === "englishRows" || cmd === "adjust") return result;
  // A poll started before the most recent slider input is already stale.
  if (cmd === "status" && before !== adjustment) return;
  if (result?.prefs) panel.update(result, cmd !== "status" && cmd !== "size");
  else if (panel.state || !panel.node.firstChild) panel.empty();
  return result;
}

chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
  target = tab?.id;
  if (target) {
    await send("status");
    setInterval(() => send("status"), 600);
  } else panel.empty();
});
