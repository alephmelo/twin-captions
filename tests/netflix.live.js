import { test } from "node:test";
import assert from "node:assert/strict";
import { launch, choose, showsFont, checkWidthPreview } from "./browser.js";

// This is the public trailer player, with a disposable signed-out profile.
// No account details, subtitle URLs, media files or dialogue are recorded.
test("Live Brave · Netflix trailer, full Japanese, swap, seek and another language pair", { timeout: 125000 }, async t => {
  const { page, context, menu, open } = await launch();
  t.after(() => context.close());
  await page.goto("https://www.netflix.com/title/80057281", { waitUntil: "domcontentloaded", timeout: 35000 });
  await page.locator("button:visible").filter({ hasText: /Reject|ablehnen|Recusar/i }).first()
    .click({ timeout: 2200 }).catch(() => {});
  assert.equal(await menu.count(), 0, "Stay off background videos.");
  await page.locator("[data-uia='hero-expand-player']").first().click({ timeout: 14000 });
  const video = page.locator("[data-uia='nf-player-wrapper'] [data-uia='player'] video").first();
  await video.waitFor({ timeout: 14000 });
  await page.waitForFunction(() => {
    const v = document.querySelector("[data-uia='nf-player-wrapper'] [data-uia='player'] video");
    const player = window.netflix?.player?.MediaSession?.lastPlayingPlayer;
    return v?.readyState >= 2 && String(player?.getMovieId?.()) === v.parentElement.id;
  }, null, { timeout: 14000 });
  const nativeTrack = () => page.evaluate(() => window.netflix.player.MediaSession.lastPlayingPlayer.getTimedTextTrack()?.trackId);
  const original = await nativeTrack();
  await video.evaluate(v => v.pause());
  await open();
  const panel = menu.locator(".panel");
  const languages = panel.locator(".line-choice strong");
  const button = name => panel.getByRole("button", { name, exact: true });
  const switchOn = panel.getByRole("switch", { name: "Enable Twin Captions" });
  const ready = async () => {
    await panel.locator(".loader").waitFor({ state: "hidden", timeout: 30000 });
    const details = await panel.locator(".line-note").allTextContents();
    t.diagnostic("Sources " + (await languages.allTextContents()).join(" / ") + " · " + details.join(" / "));
    assert.ok(!details.some(text => /unavailable|Selected scenes|Waiting/.test(text)));
  };
  await panel.getByText("Choose language", { exact: true }).first().waitFor({ state: "hidden", timeout: 7000 });
  if (await languages.first().textContent() !== "Japanese") await choose(menu, "top", "Japanese");
  if (await switchOn.getAttribute("aria-checked") === "false") await switchOn.click();
  await ready();
  if (await languages.nth(1).textContent() !== "English") {
    await choose(menu, "bottom", "English");
    await ready();
  }
  assert.equal(await nativeTrack() === original, true, "Restore Netflix’s initial subtitle choice.");
  await button("Adjust timing").click();
  const match = panel.getByRole("switch", { name: "Match bottom line to top" });
  assert.equal(await match.getAttribute("aria-checked"), "true");
  await button("Adjust timing").click();
  await button("Transcript").click();
  const speed = panel.getByLabel("Playback speed");
  for (const rate of [.75, 1]) {
    await speed.selectOption(String(rate));
    await page.waitForFunction(rate => {
      const v = document.querySelector("[data-uia='nf-player-wrapper'] video");
      const player = window.netflix.player.MediaSession.lastPlayingPlayer;
      return v.playbackRate === rate && player.getPlaybackRate() === rate;
    }, rate);
  }
  const paired = panel.locator(".cue-row:has(small)");
  await paired.first().waitFor();
  t.diagnostic("Bilingual transcript rows " + await paired.count());
  assert.ok(await paired.count() > 5);
  const captions = menu.locator(".caption");
  const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  const target = paired.filter({ hasText: /\p{Script=Han}/u }).nth(2);
  const start = await target.locator("time").innerText();
  await target.click();
  const time = start.split(":").reduce((n, value) => n * 60 + Number(value), 0);
  await page.waitForFunction(seconds => {
    const v = document.querySelector("[data-uia='nf-player-wrapper'] video");
    return v && !v.seeking && v.currentTime >= seconds && v.currentTime < seconds + 2;
  }, time);
  await video.evaluate(v => v.pause());
  await captions.first().filter({ hasText: japanese }).waitFor();
  await captions.first().locator("rt").first().waitFor();
  await captions.nth(1).filter({ hasText: /[a-z]{2}/i }).waitFor();
  // Compare in the page so failed assertions never print Netflix dialogue.
  const agrees = await menu.evaluate(host => {
    const root = host.shadowRoot;
    const row = root.querySelector(".cue-row.current");
    const text = node => node?.textContent.trim().replace(/\s+/g, " ");
    const pair = [row?.querySelector(":scope > div > div"), row?.querySelector("small")];
    return [...root.querySelectorAll(".caption")].every((caption, i) => {
      const copy = caption.cloneNode(true);
      copy.querySelectorAll("rt").forEach(reading => reading.remove());
      return text(copy) === text(pair[i]);
    });
  });
  assert.ok(agrees, "Both paused lines should match the highlighted transcript row.");
  assert.ok(await showsFont(captions.nth(1)), "Netflix should render the packaged font.");
  assert.ok(await showsFont(panel.locator("h1"), "TC Source Serif 4"));
  assert.ok(await showsFont(button("Settings")));
  await checkWidthPreview(menu, video);
  await button("Close panel").click();
  const lookup = menu.locator(".lookup");
  await captions.first().locator("rt").first().click();
  await lookup.waitFor();
  await lookup.getByRole("button", { name: "Close word" }).click();
  assert.ok(await video.evaluate(v => v.paused), "Looking up a word on a paused frame must leave it paused.");
  await video.evaluate(v => v.play());
  await captions.nth(1).locator(".word").first().click();
  await lookup.waitFor();
  await page.waitForFunction(() => document.querySelector("[data-uia='nf-player-wrapper'] video").paused);
  await lookup.getByRole("button", { name: "Close word" }).click();
  await page.waitForFunction(() => !document.querySelector("[data-uia='nf-player-wrapper'] video").paused);
  await video.evaluate(v => v.pause());
  await open();
  await button("Languages").click();
  const sizes = () => captions.evaluateAll(rows => rows.map(row => parseFloat(getComputedStyle(row).fontSize)));
  const initial = await sizes();
  await button("Decrease caption size").click();
  assert.ok((await sizes()).every((size, i) => size < initial[i]));
  await button("Reset caption size").click();
  assert.deepEqual(await sizes(), initial);
  await button("Swap languages").click();
  await ready();
  await captions.nth(1).filter({ hasText: japanese }).waitFor();
  await captions.first().filter({ hasText: /[a-z]{2}/i }).waitFor();
  // The expanded trailer can unload on the second managed pause. Check
  // that both paused lines remain available for study on the real player.
  const pauseEach = panel.getByRole("switch", { name: "Pause after each line" });
  await pauseEach.click();
  await button("Close panel").click();
  for (let i = 0; i < 2; i++) {
    const from = await video.evaluate(v => v.currentTime);
    await video.evaluate(v => v.play());
    await page.waitForFunction(from => {
      const v = document.querySelector("[data-uia='nf-player-wrapper'] video");
      return v?.paused && !v.seeking && v.currentTime > from;
    }, from, { timeout: 14000 });
    await captions.first().locator(".word").first().click();
    await lookup.getByRole("button", { name: "Close word" }).click();
    assert.ok(await video.evaluate(v => v.paused));
  }
  await open();
  await pauseEach.click();
  await choose(menu, "top", "pt-BR", { first: true });
  await ready();
  await choose(menu, "bottom", "Arabic");
  await ready();
  await button("Transcript").click();
  await paired.filter({ hasText: /\p{Script=Arabic}/u }).first().waitFor();
  const pairs = await paired.evaluateAll(nodes => nodes.filter(r =>
    /\p{Script=Arabic}/u.test(r.querySelector("small")?.textContent) && /[a-z]{2}/i.test(r.querySelector("div > div")?.textContent)).length);
  assert.ok(pairs > 5, "The transcript should include separate Portuguese and Arabic text.");
  await switchOn.click();
  await menu.locator(".subtitles").waitFor({ state: "hidden" });
  assert.equal(await nativeTrack() === original, true);
  await page.getByRole("button", { name: "Close", exact: true }).last().click();
  await menu.waitFor({ state: "detached" });
});
