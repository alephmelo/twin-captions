import { Panel } from "./panel.js";
import css from "./panel.css";
import { el, watchInterfaceFont } from "./dom.js";

document.head.append(el("style", "", css));
watchInterfaceFont();
const panel = new Panel(document.querySelector("#popup"), send);
let target;

async function send(cmd, value) {
  if (!target) return;
  const result = await chrome.tabs.sendMessage(target, { cmd, value }).catch(() => null);
  if (cmd === "transcript" || cmd === "adjust") return result;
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
