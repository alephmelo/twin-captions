import { test } from "node:test";
import assert from "node:assert/strict";
import { launch, choose, showsFont, checkWidthPreview } from "./browser.js";

// Opt in with npm run test:live. A real YouTube watch page in a throwaway
// profile. No routing, test subtitles, signed-in account or personal browser data.
test("Live Brave · Japanese and another supplied language on YouTube, swap and seek", { timeout: 175000 }, async t => {
  const { page, context, menu, open } = await launch();
  t.after(() => context.close());
  const id = "H14bBuluwB8"; // Angela Duckworth, TED
  const responses = [];
  page.on("response", r => {
    const url = new URL(r.url());
    if (url.pathname === "/api/timedtext" || url.pathname === "/youtubei/v1/get_panel") {
      responses.push([url.pathname.split("/").pop(), r.status()]);
    }
  });
  await page.goto("https://www.youtube.com/watch?v=" + id + "&hl=en", { waitUntil: "domcontentloaded", timeout: 35000 });
  const declined = page.locator("ytd-consent-bump-v2-lightbox button:visible,form button:visible")
    .filter({ hasText: /Reject all|Alle ablehnen|Recusar tudo/i }).first();
  await declined.click({ timeout: 5000 }).catch(() => {});
  await menu.waitFor({ timeout: 18000 });
  await page.waitForFunction(() => !!document.querySelector("#movie_player")?.playVideo);
  await page.evaluate(() => {
    const player = document.querySelector("#movie_player");
    player.mute();
    player.playVideo();
  });
  const skip = page.getByRole("button", { name: /^Skip( Ad| Ads)?$/i }).first();
  const ready = async () => page.evaluate(() => {
    const player = document.querySelector("#movie_player");
    const v = player?.querySelector("video");
    return !player?.classList.contains("ad-showing") && v?.duration > 200 && v.readyState >= 2;
  });
  const start = Date.now();
  while (!await ready()) {
    assert.ok(Date.now() - start < 95000, "YouTube didn’t start the requested talk.");
    if (await skip.isVisible()) await skip.click({ timeout: 1000 }).catch(() => {});
    await page.waitForTimeout(600);
  }
  const combined = await page.evaluate(() => {
    const button = document.querySelector("ytd-video-description-transcript-section-renderer button");
    const commands = button?.closest("ytd-button-renderer")?.data?.command?.commandExecutorCommand?.commands;
    return commands?.some(item => item.updateEngagementPanelContentCommand);
  });
  t.diagnostic("Combined transcript and chapters layout " + String(combined));
  const seek = async time => {
    await page.evaluate(value => {
      const player = document.getElementById("movie_player");
      player.pauseVideo();
      player.seekTo(value, true);
    }, time);
    await page.waitForFunction(value => {
      const v = document.querySelector("#movie_player video");
      return v.paused && Math.abs(v.currentTime - value) < .6;
    }, time);
  };
  await seek(47);
  await open();
  const panel = menu.locator(".panel");
  const languages = panel.locator(".line-choice strong");
  await panel.getByText("Choose language", { exact: true }).first().waitFor({ state: "hidden", timeout: 3500 }).catch(() => {});
  const toggle = panel.getByRole("switch", { name: "Enable Twin Captions" });
  if (await toggle.getAttribute("aria-checked") === "false") await toggle.click();
  const settle = async () => {
    await panel.locator(".loader").waitFor({ state: "hidden", timeout: 31000 });
    const modes = await panel.locator(".line-note").allTextContents();
    t.diagnostic("Sources " + (await languages.allTextContents()).join(" / ") + " · " + modes.join(" / "));
    assert.ok(!modes.some(s => s.includes("unavailable")), "YouTube didn’t serve both requested tracks.");
  };
  await settle();
  if (await languages.nth(1).textContent() !== "Japanese") {
    await choose(menu, "bottom", "Japanese");
    await settle();
  }
  const first = menu.locator(".caption").first(), second = menu.locator(".caption").nth(1);
  if (await languages.first().textContent() === "English") {
    await first.filter({ hasText: /[a-z]{3}/i }).waitFor();
    await second.locator("rt").first().waitFor();
  }
  if (await languages.first().textContent() !== "Arabic") await choose(menu, "top", "Arabic");
  await settle();
  await first.filter({ hasText: /\p{Script=Arabic}/u }).waitFor();
  await second.filter({ hasText: /[ぁ-ゟァ-ヿ]/ }).waitFor();
  await second.locator("rt").first().waitFor();
  const original = await first.textContent();
  await panel.getByRole("button", { name: "Swap languages" }).click();
  await settle();
  await first.locator("rt").first().waitFor();
  await second.filter({ hasText: /\p{Script=Arabic}/u }).waitFor();
  assert.equal(await second.textContent() === original, true);
  await seek(102);
  await page.waitForFunction(old => {
    const captions = document.querySelector("twin-captions-player")?.shadowRoot?.querySelectorAll(".caption");
    return captions?.[1].textContent !== old && /\p{Script=Arabic}/u.test(captions?.[1].textContent)
      && /\p{Script=Han}/u.test(captions?.[0].textContent);
  }, original);
  await choose(menu, "top", "pt-BR", { first: true });
  await settle();
  await choose(menu, "bottom", "pt-PT", { first: true });
  await settle();
  await first.filter({ hasText: /[a-z]{3}/i }).waitFor();
  await second.filter({ hasText: /[a-z]{3}/i }).waitFor();
  assert.ok(await showsFont(first), "YouTube should render the packaged font.");
  assert.ok(await showsFont(panel.locator("h1"), "TC Source Serif 4"));
  assert.ok(await showsFont(panel.getByRole("button", { name: "Settings" })));
  assert.equal(await first.getAttribute("lang"), "pt-BR");
  assert.equal(await second.getAttribute("lang"), "pt-PT");
  await checkWidthPreview(menu, page.locator("#movie_player"));
  await panel.getByRole("button", { name: "Close panel" }).click();
  const sizes = () => menu.locator(".caption").evaluateAll(rows => rows.map(row => parseFloat(getComputedStyle(row).fontSize)));
  const initial = await sizes();
  await page.keyboard.press("Alt+=");
  assert.ok((await sizes()).every((size, i) => size > initial[i]));
  await page.keyboard.press("Alt+0");
  assert.deepEqual(await sizes(), initial);
  await open();
  await panel.getByRole("button", { name: "Transcript" }).click();
  await panel.locator(".cue-row small").first().waitFor();
  const distinct = await panel.locator(".cue-row").evaluateAll(rows => rows.filter(row => {
    const lines = row.querySelectorAll("div > div, div > small");
    return lines.length === 2 && lines[0].textContent !== lines[1].textContent;
  }).length);
  assert.ok(distinct > 5, "The regional transcripts should have distinct text.");
  assert.equal(await page.locator("ytd-engagement-panel-section-list-renderer[visibility='ENGAGEMENT_PANEL_VISIBILITY_EXPANDED'] transcript-segment-view-model").count(), 0);
  await toggle.click();
  await menu.locator(".subtitles").waitFor({ state: "hidden" });
  t.diagnostic("Caption and transcript responses " + responses.length);
});
