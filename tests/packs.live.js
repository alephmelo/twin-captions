// Real, opt-in downloads into a disposable browser profile. The players use
// controlled captions so the translation assertions do not depend on a title.
import { test } from "node:test";
import assert from "node:assert/strict";
import { launch } from "./browser.js";
import { simulate, netflix, youtube } from "./fixtures.js";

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
  for (let i = 9; i < 30; i++) source.addCue(new VTTCue(i, i + 1, "Nummer " + i + "."));
  source.addCue(new VTTCue(30, 32, "Mein Bruder hat zwei Hunde."));
  const english = video.addTextTrack("subtitles", "English", "en");
  english.mode = "hidden";
  english.addCue(new VTTCue(0, 3, "Come on! The lock is broken."));
  english.addCue(new VTTCue(3, 5, "The castle is old."));
}

test("German · close the popup mid-download, restart the translator offline and save a contextual meaning", async t => {
  const b = await browser(t);
  const { context, popup, page, menu, open, url } = b;
  await click(popup, "Offline");
  await popup.getByRole("searchbox").fill("Français");
  await click(popup, "Download French");
  await click(popup, "Cancel French");
  await popup.getByRole("button", { name: "Download French" }).waitFor();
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
  assert.match(await card.innerText(), /^(?:the )?lock\n+the lock on the door is broken\.?$/i);
  assert.equal(await menu.locator('a[href*="translate.google"]').count(), 0);
  await click(menu, "Save word");
  await menu.getByText("Saved", { exact: true }).waitFor();
  const saved = await control.evaluate(async () => (await chrome.storage.local.get("words")).words[0]);
  assert.match(saved.meaning, /lock/i);
  assert.equal(saved.other, "Come on! The lock is broken.");
  await click(menu, "Close word");
  await open();
  await click(menu, "Choose bottom line");
  await click(menu, "English offline");
  await caption(menu, 1).filter({ hasText: /lock on the door/i }).waitFor();
  await menu.getByText("Offline from German (Germany)").waitFor();
  await click(menu, "Adjust timing");
  assert.equal(await menu.getByRole("button", { name: "Bottom line earlier" }).count(), 0);
  await click(menu, "Top line later");
  await caption(menu, 1).filter({ hasText: /^$/ }).waitFor({ state: "attached" });
  await click(menu, "+0.25 s");
  await caption(menu, 1).filter({ hasText: /lock on the door/i }).waitFor();
  await click(menu, "Swap languages");
  await caption(menu, 0).filter({ hasText: /lock on the door/i }).waitFor();
  await click(menu, "Transcript");
  await menu.locator(".cue-row").first().getByText(/lock on the door/i).waitFor();
  const last = menu.locator(".cue-row").last();
  await last.scrollIntoViewIfNeeded();
  await last.locator("small").filter({ hasText: /brother has two dogs/i }).waitFor();
  await menu.getByRole("searchbox").fill("dogs");
  assert.equal(await menu.locator(".cue-row").count(), 1);
  assert.equal(await page.locator("video").evaluate(v => v.currentTime), 0);
  await click(menu, "Languages");
  await click(menu, "Swap languages");
  await click(menu, "Choose bottom line");
  await click(menu, "English");
  await caption(menu, 1).filter({ hasText: "Come on! The lock is broken." }).waitFor();
  await click(menu, "Close panel");
  await page.locator("video").evaluate(v => { v.currentTime = 3.1; });
  await top.getByText("Berg", { exact: true }).waitFor();
  await top.getByText("Schloss", { exact: true }).click();
  await card.locator("strong").filter({ hasText: /castle/i }).waitFor();
  await click(control, "Offline");
  await control.getByRole("status").filter({ hasText: "37.3 MB" }).waitFor();
  await click(control, "Remove German");
  await control.getByRole("status").filter({ hasText: "MB" }).waitFor({ state: "hidden" });
  await menu.getByRole("link", { name: "Translate", exact: true }).waitFor();
  assert.equal(await card.count(), 0);
  assert.equal(await caption(menu, 1).innerText(), "The castle is old.");
  await control.evaluate(() => chrome.offscreen.closeDocument());
  await click(control, "Languages");
  await click(control, "Offline");
  await control.getByRole("button", { name: "Download German", exact: true }).waitFor();
  assert.deepEqual((await control.evaluate(() => chrome.storage.local.get("packs"))).packs, {});
});

function japanesePlayer() {
  const source = document.querySelector("video").addTextTrack("subtitles", "Japanese", "ja-JP");
  source.mode = "showing";
  source.addCue(new VTTCue(0, 3, "電車は何時に出ますか。"));
  source.addCue(new VTTCue(3.5, 6, "この本はとても面白いです。"));
  source.addCue(new VTTCue(6, 8, "駅までの道を教えてくれませんか。"));
}

test("Japanese · supply missing English, preserve readings and clear both lines through silence", async t => {
  const b = await browser(t);
  const { menu, open, context, page, popup } = b;
  const requests = await simulate(b, youtube, japanesePlayer);
  await open();
  await menu.getByRole("switch", { name: "Enable Twin Captions" }).click();
  await caption(menu, 0).filter({ hasText: "電車" }).waitFor();
  assert.equal(await caption(menu, 1).innerText(), "");
  await click(menu, "Offline");
  await click(menu, "Download Japanese");
  await installed(menu, "Japanese");
  await context.setOffline(true);
  await caption(menu, 1).filter({ hasText: /what time does the train leave/i }).waitFor();
  await click(menu, "Close panel");
  const train = caption(menu, 0).locator("ruby").filter({ hasText: "電車" }).first();
  assert.equal(await train.locator("rt").innerText(), "でんしゃ");
  await train.click();
  await menu.locator(".word-translation strong").filter({ hasText: /train/i }).waitFor();
  assert.match(await menu.locator(".word-translation p").innerText(), /what time does the train leave/i);
  await click(menu, "Close word");
  const seek = time => page.locator("video").evaluate((v, t) => { v.currentTime = t; }, time);
  await seek(3.2);
  await caption(menu, 0).filter({ hasText: /^$/ }).waitFor({ state: "attached" });
  assert.equal(await caption(menu, 1).innerText(), "");
  await seek(6.2);
  await caption(menu, 1).filter({ hasText: /station/i }).waitFor();
  await seek(4.1);
  await caption(menu, 1).filter({ hasText: /book is very interesting/i }).waitFor();
  await open();
  await click(menu, "Languages");
  await click(menu, "Swap languages");
  await caption(menu, 0).filter({ hasText: /book is very interesting/i }).waitFor();
  await click(menu, "Choose bottom line");
  await click(menu, "Off");
  await caption(menu, 0).filter({ hasText: "本" }).waitFor();
  assert.equal(await caption(menu, 1).innerText(), "");
  await click(menu, "Choose bottom line");
  await click(menu, "English offline");
  await caption(menu, 1).filter({ hasText: /book is very interesting/i }).waitFor();
  await click(menu, "Swap languages");
  const file = "1\n00:00:00,000 --> 00:00:08,000\n明日は日曜日です。\n";
  await menu.getByLabel("Subtitle file for bottom line").setInputFiles({
    name: "practice.ja.srt", mimeType: "text/plain", buffer: Buffer.from(file),
  });
  await caption(menu, 0).filter({ hasText: /Sunday/i }).waitFor();
  await click(popup, "Offline");
  await click(popup, "Remove Japanese");
  await caption(menu, 1).filter({ hasText: /^$/ }).waitFor({ state: "attached" });
  await caption(menu, 0).locator("ruby").filter({ hasText: "日曜日" }).first().waitFor();
  assert.equal(requests.some(r => r.searchParams.has("tlang")), false);
});
