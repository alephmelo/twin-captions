// Real, opt-in downloads into a disposable browser profile. The players use
// controlled captions so the translation assertions do not depend on a title.
import { test } from "node:test";
import assert from "node:assert/strict";
import { launch } from "./browser.js";
import { simulate, netflix } from "./fixtures.js";

const click = (node, name) => node.getByRole("button", { name, exact: true }).click();
const caption = (menu, i) => menu.locator(".caption").nth(i);
const installed = async (menu, lang) => {
  const remove = menu.getByRole("button", { name: "Remove " + lang, exact: true });
  const retry = menu.getByRole("button", { name: "Retry " + lang, exact: true });
  await remove.or(retry).waitFor({ timeout: 90000 });
  assert.equal(await retry.count(), 0, await menu.locator(".pack-list").innerText());
};
async function browser(t) {
  const b = await launch();
  t.after(async () => { await b.context.close(); assert.deepEqual(b.errors, []); });
  return b;
}

function germanPlayer() {
  const video = document.querySelector("video");
  const source = video.addTextTrack("subtitles", "German", "de-DE");
  source.mode = "showing";
  source.addCue(new VTTCue(0, 3, "Komm mit! Das Schloss an der Tür ist kaputt."));
  source.addCue(new VTTCue(3, 5, "Das Schloss auf dem Berg ist alt."));
  source.addCue(new VTTCue(6, 8, "Wo ist der Bahnhof?"));
  const english = video.addTextTrack("subtitles", "English", "en");
  english.mode = "hidden";
  english.addCue(new VTTCue(0, 3, "Come on! The lock is broken."));
  english.addCue(new VTTCue(3, 5, "The castle is old."));
}

test("German · close the popup mid-download, restart the translator offline and save a contextual meaning", async t => {
  const b = await browser(t);
  const { context, popup, page, menu, open, url } = b;
  await click(popup, "Offline");
  await popup.getByRole("searchbox").fill("Deutsch");
  await click(popup, "Download German");
  await popup.getByRole("button", { name: "Cancel German" }).waitFor();
  await popup.close();
  await simulate(b, netflix, germanPlayer);
  await open();
  await click(menu, "Offline");
  await installed(menu, "German");
  await click(menu, "Languages");
  await menu.getByRole("switch", { name: "Enable Twin Captions" }).click();
  await caption(menu, 1).getByText("lock").waitFor();
  await click(menu, "Close panel");
  const control = await context.newPage();
  await page.bringToFront();
  await control.goto(url + "popup.html");
  await context.setOffline(true);
  await control.evaluate(() => chrome.offscreen.closeDocument());

  const top = caption(menu, 0);
  const card = menu.locator(".word-translation");
  await top.getByText("Tür", { exact: true }).click();
  await top.getByText("Schloss", { exact: true }).click();
  await card.locator("strong").filter({ hasText: /lock/i }).waitFor();
  assert.match(await card.locator("p").innerText(), /lock on the door is broken/i);
  assert.doesNotMatch(await card.innerText(), /come with|come on/i);
  assert.equal(await menu.locator('a[href*="translate.google"]').count(), 0);
  await click(menu, "Save word");
  await menu.getByText("Saved", { exact: true }).waitFor();
  const saved = await control.evaluate(async () => (await chrome.storage.local.get("words")).words[0]);
  assert.match(saved.meaning, /lock/i);
  assert.equal(saved.other, "Come on! The lock is broken.");
  await click(menu, "Close word");
  await page.locator("video").evaluate(v => { v.currentTime = 3.1; });
  await top.getByText("Berg", { exact: true }).waitFor();
  await top.getByText("Schloss", { exact: true }).click();
  await card.locator("strong").filter({ hasText: /castle/i }).waitFor();
  await click(control, "Offline");
  await click(control, "Remove German");
  await menu.getByRole("link", { name: "Translate", exact: true }).waitFor();
  assert.equal(await card.count(), 0);
  assert.equal(await caption(menu, 1).innerText(), "The castle is old.");
});
