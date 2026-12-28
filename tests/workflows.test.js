import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { launch, choose, showsFont, dragSlider } from "./browser.js";
import { simulate, youtube, netflix, stationTracks, texts, vtt } from "./fixtures.js";

const toggle = (menu, name = "Enable Twin Captions") => menu.getByRole("switch", { name }).click();
const click = (node, name) => node.getByRole("button", { name, exact: true }).click();
async function word(menu, index, text) {
  // A ruby word also contains the reading once the local dictionary is ready.
  await menu.locator(".caption").nth(index).locator(".word").filter({ hasText: text }).first().waitFor();
}
async function caption(menu, index, text) {
  await menu.locator(".caption").nth(index).filter({ hasText: text }).waitFor();
}

async function use(t, url, custom) {
  const b = await launch();
  t.after(async () => { await b.context.close(); assert.deepEqual(b.errors, []); });
  b.requests = await simulate(b, url, custom);
  await b.open();
  return b;
}

test("Offline · browse English packs from the idle popup and a player without downloading anything", async t => {
  const b = await launch();
  const { context, menu, open, popup } = b;
  t.after(async () => { await context.close(); assert.deepEqual(b.errors, []); });
  await click(popup, "Offline");
  const search = popup.getByRole("searchbox", { name: "Search language packs" });
  await search.fill("Deutsch");
  const german = popup.getByRole("button", { name: "Download German" });
  await german.waitFor();
  assert.match(await popup.locator(".pack-row").innerText(), /37\.3 MB/);
  for (const [term, expected] of [["日本語", "Japanese"], ["pt-BR", "Portuguese"], ["zh-TW", "Traditional"]]) {
    await search.fill(term);
    assert.match(await popup.locator(".pack-row").innerText(), new RegExp(expected));
  }
  await search.fill("English");
  await popup.getByText("No matching language pack.").waitFor();
  await click(popup, "Languages");
  assert.equal(await popup.getByRole("link", { name: "YouTube" }).getAttribute("href"), "https://www.youtube.com/");
  assert.equal(await popup.getByRole("link", { name: "Netflix" }).getAttribute("href"), "https://www.netflix.com/browse");
  const requests = await simulate(b, youtube);
  await open();
  await click(menu, "Offline");
  await menu.getByText("Current subtitles").waitFor();
  assert.match(await menu.locator(".pack-row").first().innerText(), /Japanese/);
  // A page can reach into an open shadow root. Its synthetic clicks must not
  // trigger downloads even when the real user has the panel open.
  await menu.getByRole("button", { name: "Download Japanese" }).evaluate(button => button.click());
  await click(menu, "Languages");
  await click(menu, "Offline");
  await menu.getByRole("button", { name: "Download Japanese" }).waitFor();
  assert.deepEqual((await popup.evaluate(() => chrome.storage.local.get("packs"))).packs, {});
  assert.equal(requests.filter(r => r.pathname.includes("timedtext")).length, 0);
});

test("Offline · retry an unreachable pack without losing search or keyboard focus", async t => {
  const { popup, context, errors } = await launch({ blockPackDownloads: true });
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  await click(popup, "Offline");
  const search = popup.getByRole("searchbox");
  await search.fill("Français");
  const download = popup.getByRole("button", { name: "Download French" });
  assert.match(await download.getAttribute("aria-description"), /French to English, [\d.]+ MB/);
  const retry = popup.getByRole("button", { name: "Retry French" });
  const positions = [];
  for (const action of [download, retry]) {
    positions.push((await action.boundingBox()).y);
    await action.press("Enter");
    await retry.waitFor();
    await popup.getByText("Download failed.").waitFor();
    assert.ok(await retry.evaluate(button => button.matches(":focus")));
    assert.equal(await search.inputValue(), "Français");
  }
  assert.equal(positions[1], positions[0]);
});

// Use the browser's real extension lifecycle. A page refresh alone cannot
// reproduce a content script running after its extension has gone away.
async function changeExtension({ context, popup }, action) {
  const manager = await context.newPage();
  await manager.goto("chrome://extensions/");
  const card = manager.locator("extensions-item").filter({ hasText: "Twin Captions" });
  if (action === "reload") {
    const developer = manager.locator("extensions-toolbar #devMode");
    if (!await developer.evaluate(toggle => toggle.checked)) await developer.click();
  }
  await Promise.all([
    popup.waitForEvent("close"),
    card.locator(action === "reload" ? "#dev-reload-button" : "#enableToggle").click(),
  ]);
}

test("YouTube · reload the extension with a video open, then refresh into the saved pair", async t => {
  const browser = await use(t, youtube);
  const { page, menu, context } = browser;
  await choose(menu, "bottom", "Arabic");
  await caption(menu, 1, texts.ar[0]);
  const cat = menu.locator("ruby").filter({ hasText: "猫" }).first();
  await cat.waitFor();
  await click(menu, "Close panel");
  await cat.click();
  await click(menu, "Save word");
  await menu.getByText("Saved", { exact: true }).waitFor();
  assert.equal(await page.locator(".caption-window").isVisible(), false);

  await changeExtension(browser, "reload");
  // The stale script used to attempt both a delayed write and a request
  // for fresh Japanese readings as playback moved to the next subtitle.
  await page.keyboard.press("Alt+Equal");
  await page.locator("video").evaluate(video => { video.currentTime = 3.3; });
  await menu.waitFor({ state: "detached" });
  await page.locator(".caption-window").waitFor();
  assert.equal(await page.locator("html").getAttribute("data-twin-captions"), null);
  await page.evaluate(() => document.dispatchEvent(new Event("yt-navigate-finish")));
  await page.keyboard.press("Alt+c");
  assert.equal(await menu.count(), 0);

  const popup = await context.newPage();
  await page.bringToFront();
  await popup.goto(browser.url + "popup.html");
  await popup.getByText(/refresh the tab/i).waitFor();
  await page.reload();
  await caption(menu, 1, texts.ar[0]);
  await cat.waitFor();
  assert.equal(await menu.count(), 1);
  await popup.getByRole("switch", { name: "Enable Twin Captions", checked: true }).waitFor();
  await page.keyboard.press("Alt+c");
  const opened = context.waitForEvent("page");
  await click(menu, "Saved words");
  await (await opened).getByRole("heading", { name: "猫" }).waitFor();
});

test("Netflix · disabling the extension gives the playing video and browser captions back", async t => {
  const browser = await use(t, netflix, stationTracks);
  const { page, menu } = browser;
  const video = page.locator("video");
  await toggle(menu);
  await caption(menu, 0, "Fahrkarten");
  assert.equal(await video.evaluate(v => v.textTracks[0].mode), "hidden");
  await video.evaluate(v => v.play());
  await changeExtension(browser, "disable");
  await menu.waitFor({ state: "detached" });
  await page.locator(".player-timedtext").waitFor();
  assert.equal(await page.locator("[data-twin-captions]").count(), 0);
  assert.deepEqual(await video.evaluate(v => [...v.textTracks].map(t => t.mode)), ["showing", "hidden"]);
  assert.equal(await video.evaluate(v => v.paused), false);
  await video.evaluate(v => v.dispatchEvent(new Event("loadedmetadata")));
  assert.equal(await menu.count(), 0);
});

test("Netflix · reloading mid-download cancels the subtitle request and leaves the next episode alone", async t => {
  const browser = await use(t, netflix);
  const { page, menu } = browser;
  const track = "https://assets.nflxvideo.net/101/en";
  const gate = Promise.withResolvers();
  await page.route(track, async route => { await gate.promise; await route.fallback(); });
  const started = page.waitForRequest(track);
  await toggle(menu);
  const request = await started;
  try {
    await changeExtension(browser, "reload");
    await menu.waitFor({ state: "detached" });
  } finally { gate.resolve(); }
  assert.ok(!await request.response(), "The old player must cancel the pending download.");
  assert.match(request.failure().errorText, /ABORTED/);
  await page.evaluate(() => window.nextEpisode());
  await page.locator(".player-timedtext").waitFor();
  assert.equal(await menu.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.playbackCalls), []);
});

// Sample the rendered frame through the middle of a row. Its layout box can
// be wider than the visible background, especially with balanced text.
async function pixelRow(page, y) {
  const clip = { x: 0, y: Math.floor(y), width: page.viewportSize().width, height: 1 };
  const png = await page.screenshot({ clip, scale: "css" });
  return page.evaluate(async bytes => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
    const ctx = new OffscreenCanvas(image.width, 1).getContext("2d");
    ctx.drawImage(image, 0, 0);
    return [...new Uint32Array(ctx.getImageData(0, 0, image.width, 1).data.buffer)];
  }, [...png]);
}

test("YouTube · wrapped caption backgrounds follow the words without blocking the video margins", async t => {
  const { page, menu } = await use(t, youtube, function longCaptions() {
    const video = document.querySelector("video");
    const de = video.addTextTrack("subtitles", "German", "de");
    de.mode = "showing";
    de.addCue(new VTTCue(0, 5, "Als wir den Bahnhof verlassen haben, war der letzte Zug in die Stadt schon abgefahren."));
    const en = video.addTextTrack("subtitles", "English", "en");
    en.mode = "hidden";
    en.addCue(new VTTCue(0, 5, "By the time we left the station, the last train to town was gone."));
  });
  await toggle(menu);
  await caption(menu, 0, "Bahnhof");
  await click(menu, "Settings");
  await menu.getByLabel("Subtitle font").selectOption("serif");
  await click(menu, "Close panel");
  const top = menu.locator(".caption").first();
  assert.ok(await showsFont(top, "TC Source Serif 4"));
  const video = await page.locator("video").boundingBox();
  const checkFit = async () => {
    const { left, right, y, em, lines } = await top.evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      const box = node.getBoundingClientRect(), style = getComputedStyle(node);
      return { left: rect.left, right: rect.right, y: box.top + box.height / 2,
        em: parseFloat(style.fontSize), lines: Math.round(rect.height / parseFloat(style.lineHeight)) };
    });
    assert.equal(lines, 2);
    const pixels = await pixelRow(page, y);
    const videoColor = pixels[video.x + 8];
    for (const [edge, direction] of [[left, -1], [right, 1]]) {
      assert.equal(pixels[Math.round(edge + direction * em)], videoColor, "The video must show beside the words.");
      assert.notEqual(pixels[Math.round(edge + direction * em * .2)], videoColor, "Retain a little padding.");
    }
    return { x: left - em, y };
  };
  const gap = await checkFit();
  await page.locator("#movie_player").evaluate(player => {
    player.addEventListener("click", () => { player.dataset.clicked = "yes"; });
  });
  await page.mouse.click(gap.x, gap.y);
  assert.equal(await page.locator("#movie_player").getAttribute("data-clicked"), "yes");
  await page.keyboard.press("Alt+Equal");
  await checkFit();
  await top.getByText("Zug", { exact: true }).click();
  await menu.locator(".lookup").getByText("Zug", { exact: true }).waitFor();
});

test("Transcript · highlight the current line without a bright stripe at its edge", async t => {
  const { page, menu } = await use(t, netflix);
  await choose(menu, "bottom", "German");
  await caption(menu, 0, "fish");
  await click(menu, "Transcript");
  for (const word of ["fish", "quiet"]) {
    const current = menu.locator('.cue-row[aria-current="time"]').filter({ hasText: word });
    await current.waitFor();
    assert.equal(await menu.locator('.cue-row[aria-current]').count(), 1);
    const row = await current.boundingBox();
    const pixels = await pixelRow(page, row.y + row.height / 2);
    const left = Math.round(row.x);
    assert.notEqual(pixels[left - 3], pixels[left + 6], "Keep the current row subtly highlighted.");
    assert.equal(pixels[left + 1], pixels[left + 6], "The selected row must have a uniform left edge.");
    if (word === "fish") await page.locator("video").evaluate(v => { v.currentTime = 3.2; });
  }
});

test("YouTube · local Japanese readings, word lookup, saving, export and deletion", async t => {
  const { page, context, menu, url, requests } = await use(t, youtube);
  assert.equal(requests.some(r => r.pathname.includes("timedtext")), false);
  await toggle(menu);
  await caption(menu, 1, texts.en[0]);
  const cat = menu.locator("ruby").filter({ hasText: "猫" }).first();
  await cat.waitFor();
  assert.equal(await cat.locator("rt").innerText(), "ねこ");
  const middle = await cat.evaluate(n => {
    const range = document.createRange();
    range.selectNode(n.firstChild);
    const a = range.getBoundingClientRect(), b = n.querySelector("rt").getBoundingClientRect();
    return Math.abs(a.x + a.width / 2 - b.x - b.width / 2);
  });
  assert(middle < 9, "Reading should be centered over the Japanese word");
  await click(menu, "Settings");
  await menu.getByLabel("Japanese readings").selectOption("roman");
  await menu.locator("rt").filter({ hasText: "neko" }).first().waitFor();
  await click(menu, "Close panel");
  await cat.click();
  assert.match(await menu.locator(".lookup").innerText(), /cat.*feline/);
  await click(menu, "Save word");
  await menu.getByText("Saved", { exact: true }).waitFor();
  await click(menu, "Close word");
  await page.keyboard.press("Alt+c");
  const opened = context.waitForEvent("page");
  await click(menu, "Saved words");
  const library = await opened;
  await library.waitForURL(url + "library.html");
  await library.getByRole("heading", { name: "猫" }).waitFor();
  assert.ok(await showsFont(library.locator("h1"), "TC Source Serif 4"));
  assert.ok(await showsFont(library.getByRole("searchbox")));
  assert.match(await library.locator("article").innerText(), /The cat eats fish/);
  await library.getByRole("searchbox").fill("unknown");
  assert.equal(await library.locator("article").count(), 0);
  await click(library, "Clear filters");
  assert.equal(await library.getByRole("searchbox").inputValue(), "");
  await library.getByRole("searchbox").fill("fish");
  await click(library, "Add note");
  const note = library.getByRole("textbox", { name: "Note" });
  await note.fill("gato");
  await click(library, "Save note");
  await library.getByText("gato", { exact: true }).waitFor();
  await click(library, "Edit note");
  await note.fill("cat");
  await note.press("Escape");
  await library.getByText("gato", { exact: true }).waitFor();
  await click(library, "Review");
  const dialog = library.getByRole("dialog");
  await dialog.getByRole("heading", { name: "猫" }).waitFor();
  assert.equal(await dialog.getByText("gato").count(), 0);
  await click(dialog, "Show answer");
  await dialog.getByText("gato").waitFor();
  await click(dialog, "Again");
  await click(dialog, "Show answer");
  await click(dialog, "Got it");
  await dialog.getByText("1 word reviewed").waitFor();
  await click(dialog, "Done");
  const saved = library.waitForEvent("download");
  await click(library, "Export TSV");
  const download = await saved;
  const content = await readFile(await download.path(), "utf8");
  assert.match(content, /猫\tja\t猫\tねこ/);
  assert.match(content, /\tgato$/);
  assert.doesNotMatch(content, /https?:|fixture/);
  await click(library, "Remove 猫");
  await library.locator(".nothing").waitFor();
  await library.reload();
  await library.locator(".nothing").waitFor();
  assert.equal(await library.locator("article").count(), 0);
  assert(requests.every(r => r.hostname === "www.youtube.com"));
});

test("Saved words · filter a bilingual list and review a long note in a narrow window", async t => {
  const { menu, open, context } = await use(t, youtube);
  await choose(menu, "bottom", "Arabic");
  await caption(menu, 1, texts.ar[0]);
  await menu.locator("ruby").first().waitFor();
  await click(menu, "Close panel");
  for (const index of [0, 1]) {
    await menu.locator(".caption").nth(index).locator(".word").first().click();
    await click(menu, "Save word");
    await menu.getByText("Saved", { exact: true }).waitFor();
    await click(menu, "Close word");
  }
  await open();
  const opened = context.waitForEvent("page");
  await click(menu, "Saved words");
  const library = await opened;
  await library.setViewportSize({ width: 340, height: 420 });
  await library.getByLabel("Filter by language").selectOption("ar");
  assert.equal(await library.locator("article").count(), 1);
  const line = library.getByText(texts.ar[0], { exact: true });
  assert.equal(await line.evaluate(n => getComputedStyle(n).direction), "rtl");
  const longNote = "معنى ".repeat(70).trim();
  await click(library, "Add note");
  const note = library.getByRole("textbox", { name: "Note" });
  await note.fill(longNote);
  await note.press("Enter");
  const edit = library.getByRole("button", { name: "Edit note" });
  assert.ok(await edit.evaluate(n => n.matches(":focus")));
  assert.ok(await library.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click(library, "Review");
  const dialog = library.getByRole("dialog");
  const question = dialog.getByRole("button", { name: "Show answer" });
  const before = await question.boundingBox();
  await question.press("Space");
  await dialog.getByText(longNote).waitFor();
  const after = await dialog.getByRole("button", { name: "Got it" }).boundingBox();
  assert.equal(before.y, after.y, "Revealing a long answer must leave grading controls in place.");
  assert.ok(after.y + after.height <= 420);
  await library.keyboard.press("ArrowRight");
  await dialog.getByText("1 word reviewed").waitFor();
  await click(dialog, "Done");
});

test("Translate · open the selected word and its sentence, without readings or the other subtitle", async t => {
  const { context, menu, open, requests } = await use(t, youtube);
  const visits = [];
  // Follow the real link in a new tab, but keep the test subtitles offline.
  await context.route("https://translate.google.com/**", route => {
    visits.push(new URL(route.request().url()));
    return route.fulfill({ contentType: "text/html", body: "<title>Translation</title>" });
  });
  const translate = menu.getByRole("link", { name: "Translate" });
  const follow = async (sl, tl, text) => {
    const opened = context.waitForEvent("page");
    await translate.click();
    const tab = await opened;
    await tab.waitForLoadState();
    assert.deepEqual(Object.fromEntries(visits.at(-1).searchParams), { sl, tl, text, op: "translate" });
    assert.equal(await tab.evaluate(() => document.referrer), "");
    await tab.close();
    await click(menu, "Close word");
  };
  await toggle(menu);
  await caption(menu, 1, texts.en[0]);
  await click(menu, "Close panel");
  await menu.locator("ruby").filter({ hasText: "猫" }).first().click();
  const dictionary = menu.getByRole("link", { name: "Dictionary" });
  assert.equal(await dictionary.getAttribute("href"), "https://en.wiktionary.org/wiki/" + encodeURIComponent("猫"));
  assert.equal(await menu.locator(".lookup a svg").count(), 0);
  await translate.hover();
  assert.equal(visits.length, 0);
  await follow("ja", "en", "猫\n猫は魚を食べる。");

  await open();
  const line = "The fox watches. A fox runs &amp; jumps\nover the fence! Another fox sleeps.";
  await menu.locator("input[type=file]").nth(1).setInputFiles({
    name: "story.en.srt", mimeType: "text/plain", buffer: Buffer.from("1\n00:00:00,000 --> 00:00:05,000\n" + line),
  });
  await caption(menu, 1, "The fox watches.");
  await click(menu, "Close panel");
  await menu.locator(".caption").nth(1).getByText("fox", { exact: true }).nth(1).click();
  assert.equal(visits.length, 1);
  await follow("en", "ja", "fox\nA fox runs & jumps over the fence!");
  assert.equal(visits.length, 2);
  assert.ok(requests.every(r => r.hostname === "www.youtube.com"));
});

test("YouTube · independent translation sources, swaps, RTL and a persistent pair in the popup", async t => {
  const { page, menu, popup, requests } = await use(t, youtube);
  await choose(menu, "top", "Arabic");
  await caption(menu, 0, texts.ar[0]);
  assert.equal(await menu.locator(".caption").first().evaluate(n => getComputedStyle(n).direction), "rtl");
  await choose(menu, "bottom", "German", { auto: true });
  await caption(menu, 1, texts.de[0]);
  assert(requests.some(r => r.searchParams.get("lang") === "ar" && r.searchParams.get("tlang") === "de"));
  await click(menu, "Swap languages");
  await caption(menu, 0, texts.de[0]);
  await caption(menu, 1, texts.ar[0]);
  await choose(menu, "bottom", "Hindi", { auto: true });
  await caption(menu, 1, texts.hi[0]);
  await choose(menu, "bottom", "pt-BR", { first: true });
  await caption(menu, 1, texts["pt-BR"][0]);
  await page.reload();
  await caption(menu, 0, texts.de[0]);
  await caption(menu, 1, texts["pt-BR"][0]);
  await page.bringToFront();
  await popup.reload();
  await popup.getByText("Brazilian Portuguese", { exact: true }).first().waitFor();
  await click(popup, "Swap languages");
  await caption(menu, 1, texts.de[0]);
  await toggle(popup);
  await menu.locator(".subtitles").waitFor({ state: "hidden" });
  assert.equal(await page.locator(".caption-window").isVisible(), true);
  assert.equal(await page.evaluate(() => document.getElementById("movie_player").isSubtitlesOn()), false);
});

test("Netflix · click both caption lines above watch controls, look up a word and resume only if playing", async t => {
  const b = await launch();
  const { page, context, menu, popup, open } = b;
  t.after(async () => { await context.close(); assert.deepEqual(b.errors, []); });
  await simulate(b, netflix);
  await page.bringToFront();
  await popup.reload();
  await toggle(popup);
  await caption(menu, 0, texts.en[0]);
  const video = page.locator("video");
  const lookup = menu.locator(".lookup");
  const cat = menu.getByText("cat", { exact: true });
  await cat.click({ timeout: 1800 });
  await lookup.getByText("cat", { exact: true }).waitFor();
  await click(menu, "Close word");
  assert.ok(await video.evaluate(v => v.paused));
  const kanji = menu.locator("ruby").filter({ hasText: "猫" }).first();
  await kanji.waitFor();
  await video.evaluate(v => v.play());
  await kanji.locator("rt").click();
  await lookup.getByText("猫", { exact: true }).waitFor();
  assert.ok(await video.evaluate(v => v.paused));
  await click(menu, "Save word");
  await lookup.getByText("Saved", { exact: true }).waitFor();
  await click(menu, "Close word");
  await page.waitForFunction(() => !document.querySelector("video").paused);
  assert.deepEqual(await page.evaluate(() => window.playbackCalls), ["pause", "play"]);
  await open();
  await click(menu, "Close panel");
  assert.equal(await page.evaluate(() => window.controlClicks), 0);
  await page.locator('[data-uia="controls-standard"]').click({ position: { x: 90, y: 80 } });
  assert.equal(await page.evaluate(() => window.controlClicks), 1, "Bare video must still receive its own controls.");
  await video.evaluate(v => { v.pause(); v.currentTime = 0; });
  await page.locator(".watch-video--player-view").evaluate(view => view.requestFullscreen());
  await cat.click();
  await lookup.getByText("cat", { exact: true }).waitFor();
  await page.evaluate(() => document.exitFullscreen());
  await click(menu, "Close word");
  await cat.click();
  await lookup.getByText("cat", { exact: true }).waitFor();
});

test("Netflix · keep words aligned with a resized video when the watch surface changes", async t => {
  const { page, menu } = await use(t, netflix);
  await toggle(menu);
  await click(menu, "Close panel");
  await caption(menu, 0, texts.en[0]);
  const view = page.locator(".watch-video--player-view");
  await view.evaluate(el => {
    el.style.cssText = "width:800px;height:450px;margin:0;left:45px;top:20px;isolation:isolate";
  });
  const checkPosition = async () => {
    await page.waitForFunction(() => {
      const rect = document.querySelector("video").getBoundingClientRect();
      const rows = document.querySelector("twin-captions-player")?.shadowRoot.querySelector(".subtitles")?.getBoundingClientRect();
      return rows && Math.abs(rows.bottom - (rect.bottom - rect.height * .13)) < 1 &&
        Math.abs(rows.left + rows.right - rect.left - rect.right) < 1;
    }, null, { timeout: 1800 });
  };
  await checkPosition();
  await menu.getByText("cat", { exact: true }).click();
  await menu.locator(".lookup").waitFor();
  await view.evaluate(el => {
    const watch = el.parentElement;
    const replacement = watch.cloneNode(false);
    replacement.id = "replacement";
    watch.after(replacement);
    watch.style.display = "none";
    replacement.append(el, watch.querySelector('[data-uia="controls-standard"]'));
    el.style.cssText = "margin:0;isolation:isolate";
    el.querySelector("video").dispatchEvent(new Event("loadedmetadata"));
  });
  await page.locator("#replacement twin-captions-player").waitFor();
  await checkPosition();
  await click(menu, "Close word");
  assert.equal(await page.locator(".watch-video[data-twin-captions]").count(), 1);
  await menu.getByText("cat", { exact: true }).click();
  await menu.locator(".lookup").waitFor();
});

test("Netflix · use the episode clock for both lines, seeks, timing changes and replay", async t => {
  const { page, menu } = await use(t, netflix);
  const video = page.locator("video");
  await video.evaluate(v => { window.mediaLead = 3000; v.currentTime = 3.2; });
  await toggle(menu);
  await menu.locator(".caption").first().locator(".word").first().waitFor();
  assert.equal(await menu.locator(".caption").first().innerText(), texts.en[0]);
  await word(menu, 1, "猫");
  await click(menu, "Transcript");
  await menu.locator(".cue-row.current").filter({ hasText: "fish" }).waitFor();
  await menu.locator(".cue-row").filter({ hasText: "quiet" }).click();
  await video.evaluate(v => v.pause());
  await caption(menu, 0, texts.en[1]);
  await word(menu, 1, "朝");
  assert.ok(await video.evaluate(v => v.currentTime >= 6 && v.currentTime < 6.5));
  await video.evaluate(v => { v.currentTime = 6.1; });
  await click(menu, "Languages");
  await click(menu, "Adjust timing");
  await click(menu, "Top line later");
  await caption(menu, 0, texts.en[0]);
  await word(menu, 1, "朝");
  await click(menu, "+0.25 s");
  await caption(menu, 0, texts.en[1]);
  await click(menu, "Replay line");
  await video.evaluate(v => v.pause());
  assert.ok(await video.evaluate(v => v.currentTime >= 6 && v.currentTime < 6.5));
  // Use the media element while the session's clock is unavailable, then
  // recover even if the player is still paused at the same media position.
  await video.evaluate(v => { window.mediaLead = NaN; v.currentTime = 6.4; });
  await caption(menu, 0, texts.en[2]);
  await word(menu, 1, "東京");
  await video.evaluate(() => { window.mediaLead = 3000; });
  await caption(menu, 0, texts.en[1]);
  await video.evaluate(v => { v.currentTime = 3.4; });
  await caption(menu, 0, texts.en[0]);
  await word(menu, 1, "猫");
  // Start just before the boundary. The next clock update from the player
  // won't arrive for about 250 ms, but the next cue must appear in between.
  await video.evaluate(async v => {
    v.currentTime = 5.94;
    await new Promise(resolve => v.addEventListener("seeked", resolve, { once: true }));
  });
  const onset = await menu.evaluate(async (host, expected) => {
    const row = host.shadowRoot.querySelector(".caption");
    const video = document.querySelector("video");
    const changed = new Promise(resolve => {
      const observer = new MutationObserver(() => {
        if (row.innerText !== expected) return;
        observer.disconnect();
        resolve(video.currentTime);
      });
      observer.observe(row, { childList: true });
      video.addEventListener("timeupdate", () => resolve(-1), { once: true });
    });
    await video.play();
    const time = await changed;
    video.pause();
    return time;
  }, texts.en[1]);
  assert.ok(onset >= 6 && onset < 6.18, "Render the next cue from the video clock between session updates.");
});

test("Netflix · match split translations in the player, lookup and transcript in either order", async t => {
  const { page, menu, open } = await use(t, netflix, stationTracks);
  const seek = time => page.locator("video").evaluate((v, time) => { v.currentTime = time; }, time);
  const captions = menu.locator(".caption");
  const both = "The tickets! Where is the train?";
  await seek(.55);
  await toggle(menu);
  await caption(menu, 0, "Fahrkarten");
  assert.equal(await captions.last().innerText(), both);
  await click(menu, "Transcript");
  const search = menu.getByRole("searchbox", { name: "Search the transcript" });
  for (const term of ["tickets", "train"]) {
    await search.fill(term);
    const row = menu.locator(".cue-row");
    assert.equal(await row.count(), 1);
    assert.equal(await row.locator("small").innerText(), both);
    assert.equal(await row.locator("time").innerText(), "0:00");
  }
  await click(menu, "Close panel");
  for (const [word, sentence] of [["tickets", "The tickets!"], ["train", "Where is the train?"]]) {
    await captions.last().getByText(word, { exact: true }).click();
    const href = await menu.getByRole("link", { name: "Translate" }).getAttribute("href");
    assert.equal(new URL(href).searchParams.get("text"), word + "\n" + sentence);
    await click(menu, "Close word");
  }
  await seek(3.2);
  await caption(menu, 0, "Gleis");
  assert.equal(await captions.last().innerText(), "Platform three. Hurry!");
  await seek(5.9);
  await caption(menu, 0, "Beeil");
  assert.equal(await captions.last().innerText(), "Platform three. Hurry!");
  await seek(6.3);
  await caption(menu, 1, "whistle");
  assert.equal(await captions.first().textContent(), "");
  await seek(6.8);
  await captions.last().waitFor({ state: "hidden" });
  await seek(2.83);
  await caption(menu, 0, "Fahrkarten");
  assert.equal(await captions.last().innerText(), both);
  await open();
  await click(menu, "Languages");
  await click(menu, "Swap languages");
  await caption(menu, 0, "Platform");
  assert.equal(await captions.last().innerText(), "Gleis drei. Beeil dich!");
  await seek(.55);
  await caption(menu, 0, "tickets");
  assert.equal(await captions.last().innerText(), "Die Fahrkarten! Wo ist der Zug?");
});

test("Netflix · a long scene label must not swallow a sequence of short replies", async t => {
  const { page, menu } = await use(t, netflix, function sceneLabel() {
    const video = document.querySelector("video");
    const top = video.addTextTrack("subtitles", "German", "de");
    top.mode = "showing";
    top.addCue(new VTTCue(0, 8, "Berlin, Hauptbahnhof"));
    const bottom = video.addTextTrack("captions", "English", "en");
    bottom.mode = "hidden";
    for (const [i, line] of ["Here!", "Which way?", "Left.", "Are you sure?", "Yes."].entries()) {
      bottom.addCue(new VTTCue(i * 1.5, (i + 1) * 1.5, line));
    }
  });
  await toggle(menu);
  await caption(menu, 0, "Berlin");
  assert.equal(await menu.locator(".caption").last().innerText(), "Here!");
  await page.locator("video").evaluate(v => { v.currentTime = 6.5; });
  await caption(menu, 1, "Yes.");
  assert.equal(await menu.locator(".caption").last().innerText(), "Yes.");
});

test("Netflix · use independent timings on request or when the two offsets differ", async t => {
  const { page, menu } = await use(t, netflix, stationTracks);
  await page.locator("video").evaluate(v => { v.currentTime = .55; });
  await toggle(menu);
  await caption(menu, 0, "Fahrkarten");
  await click(menu, "Adjust timing");
  await toggle(menu, "Match bottom line to top");
  const bottom = menu.locator(".caption").last();
  assert.equal(await bottom.innerText(), "The tickets!");
  await toggle(menu, "Match bottom line to top");
  await caption(menu, 1, "train");
  await click(menu, "Bottom line later");
  assert.equal(await bottom.innerText(), "The tickets!");
  await click(menu, "+0.25 s");
  await caption(menu, 1, "train");
});

// A final text assertion misses one-frame flashes. Observe each rendered pair
// while the browser is playing the clip, including any intermediate blanks.
async function watchCaptions(menu) {
  return menu.evaluateHandle(host => {
    const rows = [...host.shadowRoot.querySelectorAll(".caption")];
    const frames = [];
    const record = () => frames.push(rows.map(row => row.textContent));
    const observer = new MutationObserver(record);
    for (const row of rows) observer.observe(row, { childList: true });
    record();
    return () => { observer.disconnect(); return frames; };
  });
}

test("Netflix · switch both lines directly across short gaps and clear them for silence", async t => {
  const { page, menu } = await use(t, netflix, stationTracks);
  const video = page.locator("video");
  await video.evaluate(v => { v.currentTime = 2.5; });
  await toggle(menu);
  await caption(menu, 0, "Fahrkarten");
  await click(menu, "Close panel");
  const history = await watchCaptions(menu);
  await video.evaluate(v => v.play());
  await caption(menu, 0, "Beeil");
  await video.evaluate(v => v.pause());
  assert.deepEqual(await history.evaluate(stop => stop()), [
    ["Die Fahrkarten! Wo ist der Zug?", "The tickets! Where is the train?"],
    ["Gleis drei.", "Platform three. Hurry!"],
    ["Beeil dich!", "Platform three. Hurry!"],
  ]);
  await video.evaluate(v => { v.currentTime = 6.01; });
  await menu.locator(".caption").first().waitFor({ state: "hidden" });
  assert.deepEqual(await menu.locator(".caption").allTextContents(), ["", ""]);
});

test("Netflix · hold both words through a delayed automatic pause until playback resumes", async t => {
  const { page, menu } = await use(t, netflix);
  const video = page.locator("video");
  await video.evaluate(v => {
    const player = window.netflix.appContext.state.playerApp.getAPI().videoPlayer.getVideoPlayerBySessionId(1);
    // The session acknowledges the request before the media element stops.
    const pause = player.pause;
    player.pause = () => { setTimeout(pause, 180); };
    v.currentTime = 2.6;
  });
  await choose(menu, "bottom", "German");
  await caption(menu, 1, "Katze");
  await toggle(menu, "Pause after each line");
  await click(menu, "Close panel");
  const history = await watchCaptions(menu);
  await video.evaluate(v => v.play());
  await page.waitForFunction(() => document.querySelector("video").paused);
  assert.deepEqual(await history.evaluate(stop => stop()), [[texts.en[0], texts.de[0]]]);
  await menu.getByText("Katze", { exact: true }).click();
  await click(menu, "Close word");
  assert.deepEqual(await page.evaluate(() => window.playbackCalls), ["pause"]);
  await video.evaluate(v => v.play());
  await caption(menu, 0, "quiet");
  await caption(menu, 1, "Morgen");
});

test("Netflix · reject a stale clock reading but follow a real backward seek", async t => {
  const { page, menu } = await use(t, netflix);
  const video = page.locator("video");
  await video.evaluate(v => { v.currentTime = 2.7; });
  await choose(menu, "bottom", "German");
  await caption(menu, 1, "Katze");
  await click(menu, "Close panel");
  const history = await watchCaptions(menu);
  await video.evaluate(v => v.play());
  await page.waitForFunction(() => document.querySelector("twin-captions-player")
    .shadowRoot.querySelector(".caption").textContent.includes("quiet"));
  await video.evaluate(v => {
    // Simulate a title clock that still reports the previous timeupdate.
    const player = window.netflix.appContext.state.playerApp.getAPI().videoPlayer.getVideoPlayerBySessionId(1);
    const read = player.getCurrentTime;
    player.getCurrentTime = () => {
      player.getCurrentTime = read;
      return 2890;
    };
    v.dispatchEvent(new Event("timeupdate"));
  });
  await page.waitForFunction(() => document.querySelector("video").currentTime >= 3.27);
  assert.deepEqual(await history.evaluate(stop => stop()), [
    [texts.en[0], texts.de[0]], [texts.en[1], texts.de[1]],
  ]);
  await video.evaluate(v => { v.playbackRate = .5; v.currentTime = 2.85; });
  await caption(menu, 0, "fish");
  await video.evaluate(v => v.pause());
  await caption(menu, 1, "Katze");
});

test("Netflix · keep each paused line clickable without rewinding the player", async t => {
  const { page, menu } = await use(t, netflix);
  const video = page.locator("video");
  await toggle(menu);
  await caption(menu, 0, texts.en[0]);
  await toggle(menu, "Pause after each line");
  await click(menu, "Close panel");
  for (const [i, word] of ["cat", "quiet"].entries()) {
    await video.evaluate(async (v, i) => {
      v.currentTime = (i + 1) * 3 - .4;
      await v.play();
    }, i);
    await page.waitForFunction(() => document.querySelector("video").paused);
    await caption(menu, 0, texts.en[i]);
    await menu.getByText(word, { exact: true }).click();
    await menu.locator(".lookup").getByText(word, { exact: true }).waitFor();
    await click(menu, "Close word");
    assert.ok(await video.evaluate(v => v.paused));
  }
  assert.deepEqual(await page.evaluate(() => window.playbackCalls), ["pause", "pause"]);
  await video.evaluate(v => v.play());
  await caption(menu, 0, texts.en[2]);
});

test("Netflix · keep the watch player active when a preview and a hidden episode load", async t => {
  const { page, menu } = await use(t, netflix);
  await toggle(menu);
  await click(menu, "Close panel");
  await caption(menu, 0, texts.en[0]);
  await menu.getByText("cat", { exact: true }).click();
  await menu.locator(".lookup").waitFor();
  await page.evaluate(() => {
    const watch = document.querySelector(".watch-video");
    const old = document.createElement("div");
    old.dataset.uia = "nf-player-wrapper";
    old.style.cssText = "position:absolute;inset:0;pointer-events:none";
    old.innerHTML = '<div data-uia="player"><div id="303"><video muted></video></div></div>';
    watch.after(old);
    window.netflix.player = { MediaSession: { lastPlayingPlayer: {
      getMovieId: () => 303, getCurrentTime: () => 6800, seek() { window.movedPreview = true; },
    } } };
    const preload = document.createElement("div");
    preload.className = "watch-video--player-view";
    preload.style.visibility = "hidden";
    preload.innerHTML = '<div id="202"><video muted></video></div>';
    watch.before(preload);
    preload.querySelector("video").dispatchEvent(new Event("loadedmetadata"));
  });
  assert.equal(await menu.evaluate(n => n.parentElement.className), "watch-video");
  assert.ok(await menu.locator(".lookup").isVisible(), "A preload must not interrupt study.");
  await click(menu, "Close word");
  await page.keyboard.press("Alt+ArrowRight");
  await caption(menu, 0, texts.en[1]);
  await page.locator(".watch-video video").evaluate(v => v.pause());
  assert.ok(!await page.evaluate(() => window.movedPreview));
  await page.evaluate(() => window.nextEpisode());
  await caption(menu, 0, "Episode 2 · " + texts.en[0]);
  await menu.getByText("fish", { exact: true }).click();
  await menu.locator(".lookup").getByText("fish", { exact: true }).waitFor();
});

test("Netflix · mixed TTML/VTT, two regional tracks, sync, transcript seeking and episode prefetch", async t => {
  const { page, menu, requests, open } = await use(t, netflix);
  await toggle(menu);
  await word(menu, 0, "cat");
  await word(menu, 1, "猫");
  assert.equal(await page.locator(".player-timedtext").isVisible(), false);
  assert.equal(requests.some(r => r.pathname.includes("/202/")), false);
  await choose(menu, "top", "pt-PT", { first: true });
  await choose(menu, "bottom", "pt-BR", { first: true });
  await caption(menu, 1, texts["pt-BR"][0]);
  await click(menu, "Adjust timing");
  await click(menu, "Top line later");
  await menu.getByText("+0.25 s").waitFor();
  await click(menu, "Transcript");
  await menu.getByRole("searchbox").fill("calma");
  const searchHit = menu.locator(".cue-row");
  await searchHit.waitFor();
  assert.equal(await searchHit.count(), 1);
  assert.match(await searchHit.innerText(), /tranquila/);
  await searchHit.click();
  await page.evaluate(() => document.querySelector("video").pause());
  const time = await page.locator("video").evaluate(v => v.currentTime);
  assert(time >= 3.25 && time < 5);
  await caption(menu, 0, texts["pt-PT"][1]);
  await caption(menu, 1, texts["pt-BR"][1]);
  await menu.getByLabel("Playback speed").selectOption("0.75");
  assert.equal(await page.locator("video").evaluate(v => v.playbackRate), .75);
  assert.equal(await page.evaluate(() => window.sessionRate), .75);
  assert.equal(await menu.getByRole("searchbox").inputValue(), "calma");
  await click(menu, "Loop line");
  await menu.getByRole("button", { name: "Loop line", pressed: true }).waitFor();
  assert.equal(await menu.getByRole("searchbox").inputValue(), "calma");
  assert.equal(await searchHit.count(), 1);
  await click(menu, "Loop line");
  await page.evaluate(() => window.nextEpisode());
  await caption(menu, 0, "Episode 2 · " + texts["pt-PT"][0]);
  await caption(menu, 1, "Episode 2 · " + texts["pt-BR"][0]);
  await open();
  await choose(menu, "bottom", "Off");
  await menu.locator(".caption").nth(1).waitFor({ state: "hidden" });
  await toggle(menu);
  assert.equal(await page.locator(".player-timedtext").isVisible(), true);
  assert(requests.every(r => ["www.netflix.com", "assets.nflxvideo.net"].includes(r.hostname)));
});

test("No platform tracks · import SRT and VTT locally, then replay, loop and pause once at a boundary", async t => {
  const { page, menu, requests } = await use(t, netflix, function empty() {});
  const video = page.locator("video");
  const upload = (index, name, body) => menu.locator("input[type=file]").nth(index).setInputFiles({
    name, mimeType: "text/plain", buffer: Buffer.from(body),
  });
  await upload(0, "bad.srt", "not a subtitle");
  await menu.getByText(/No timed text/).waitFor();
  const srt = "1\r\n00:00:00,000 --> 00:00:03,000\r\n<i>Hello &amp; welcome</i>\r\n\r\n2\r\n00:00:03,000 --> 00:00:06,000\r\nSecond line.\r\n";
  await upload(0, "lesson.en.srt", srt);
  await caption(menu, 0, "Hello & welcome");
  await upload(1, "lesson.fr.vtt", vtt("fr"));
  await caption(menu, 1, texts.fr[0]);
  assert.equal(requests.length, 2);
  await click(menu, "Next line");
  await caption(menu, 0, "Second line.");
  await click(menu, "Previous line");
  await caption(menu, 0, "Hello & welcome");
  await click(menu, "Loop line");
  await video.evaluate(v => { v.currentTime = 2.65; });
  await page.waitForFunction(() => document.querySelector("video").currentTime < .8);
  await click(menu, "Loop line");
  await toggle(menu, "Pause after each line");
  await video.evaluate(v => { v.currentTime = 2.65; });
  await page.waitForFunction(() => document.querySelector("video").paused);
  await caption(menu, 0, "Hello & welcome");
  await video.evaluate(v => v.play());
  await caption(menu, 0, "Second line.");
  await video.evaluate(v => v.pause());
  assert.equal(requests.length, 2);
});


test("Netflix · subtitle links delivered on selection, forced labels and exact native restoration", async t => {
  const { page, menu, requests } = await use(t, netflix, function onDemand() {
    const off = { isNoneTrack: true, trackId: "off" };
    const tracks = [off, { trackId: "a", bcp47: "ar" }, { trackId: "b", bcp47: "en" },
      { trackId: "c", bcp47: "fr", isForcedNarrative: true }];
    let active = off;
    const player = {
      getTimedTextTrackList: () => tracks, getTimedTextTrack: () => active, getMovieId: () => 101,
      setTimedTextTrack(t) {
        active = t;
        if (t.isNoneTrack) return;
        setTimeout(() => {
          const stream = { urls: [{ url: "https://assets.nflxvideo.net/101/" + t.bcp47 }] };
          JSON.parse(JSON.stringify({ result: { movieId: 101, textTracks: [
            { id: t.trackId, bcp47: t.bcp47, downloadables: { "webvtt-lssdh-ios8": stream } },
          ] } }));
        }, 55);
      },
    };
    window.selectedLanguage = () => active.trackId;
    window.netflix = { appContext: { state: { playerApp: { getAPI: () => ({
      videoPlayer: { getAllPlayerSessionIds: () => ["video"], getVideoPlayerBySessionId: () => player },
    }) } } } };
  });
  assert.equal(await page.evaluate(() => window.selectedLanguage()), "off");
  await toggle(menu);
  await caption(menu, 0, texts.ar[0]);
  await caption(menu, 1, texts.en[0]);
  assert.equal(await page.evaluate(() => window.selectedLanguage()), "off");
  await click(menu, "Swap languages");
  await caption(menu, 0, texts.en[0]);
  await caption(menu, 1, texts.ar[0]);
  assert.equal(requests.filter(r => r.hostname === "assets.nflxvideo.net").length, 2);
  await click(menu, "Choose bottom line");
  await menu.getByRole("searchbox").fill("French");
  assert.match(await menu.locator(".option").innerText(), /Selected scenes only/);
  await click(menu, "Back");
  await toggle(menu);
  assert.equal(await page.evaluate(() => window.selectedLanguage()), "off");
});

test("Netflix · turn only the current player's native lines into clickable words", async t => {
  const { page, menu, open } = await use(t, netflix, function liveSubtitles() {
    const native = document.querySelector(".player-timedtext");
    const wrapper = document.createElement("div");
    wrapper.className = "watch-video--timed-text-container";
    native.before(wrapper);
    wrapper.append(native);
    const preview = document.createElement("div");
    preview.dataset.uia = "nf-player-wrapper";
    preview.innerHTML = '<div class="player-timedtext"><div class="player-timedtext-text-container">Unrelated preview</div></div>';
    document.body.append(preview);
    const off = { isNoneTrack: true, trackId: "off" };
    const english = { trackId: "en", bcp47: "en" };
    let active = off;
    const session = {
      getMovieId: () => 101,
      getTimedTextTrackList: () => [off, english],
      getTimedTextTrack: () => active,
      setTimedTextTrack(track) {
        active = track;
        native.innerHTML = track.isNoneTrack ? "" :
          '<div><div class="player-timedtext-text-container"><span>The cat</span><br><span>eats fish.</span></div></div>';
      },
    };
    window.netflix = { player: { MediaSession: { lastPlayingPlayer: session } } };
  });
  await toggle(menu);
  const top = menu.locator(".caption").first();
  await top.locator(".word").first().waitFor();
  assert.equal(await top.innerText(), "The cat\neats fish.");
  assert.equal(await page.locator("main .player-timedtext").isVisible(), false);
  assert.equal(await page.getByText("Unrelated preview").isVisible(), true);
  await click(menu, "Close panel");
  await top.getByText("eats", { exact: true }).click();
  await menu.locator(".lookup").getByText("eats", { exact: true }).waitFor();
  await click(menu, "Close word");
  await page.locator("main .player-timedtext").evaluate(n => { n.innerHTML = "<div>Another line.</div>"; });
  await caption(menu, 0, "Another line.");
  await open();
  await toggle(menu);
  await page.waitForFunction(() => window.netflix.player.MediaSession.lastPlayingPlayer.getTimedTextTrack().isNoneTrack);
  assert.equal(await page.locator("main").getAttribute("data-twin-captions"), null);
});

test("Native TextTracks · respect the original browser modes and leave a new route alone", async t => {
  const { page, menu } = await use(t, netflix, function textTracks() {
    const video = document.querySelector("video");
    for (const [label, lang, text] of [["Korean", "ko", "즐거운 하루"], ["English", "en", "A lovely day"]]) {
      const track = video.addTextTrack("subtitles", label, lang);
      track.mode = "hidden";
      track.addCue(new VTTCue(0, 7, text));
      track.mode = lang === "en" ? "showing" : "disabled";
    }
  });
  const modes = () => page.locator("video").evaluate(v => [...v.textTracks].map(t => t.mode));
  assert.deepEqual(await modes(), ["disabled", "showing"]);
  await toggle(menu);
  await caption(menu, 0, "A lovely day");
  await caption(menu, 1, "즐거운 하루");
  assert.deepEqual(await modes(), ["disabled", "hidden"]);
  await page.evaluate(() => { history.pushState(null, "", "/browse"); });
  await menu.waitFor({ state: "detached" });
  assert.deepEqual(await modes(), ["disabled", "showing"]);
  assert.equal(await page.locator("html").getAttribute("data-twin-captions"), null);
});

test("Listening practice · reveal on request, hide on the next line, reveal on pause", async t => {
  const { page, menu } = await use(t, youtube);
  await toggle(menu);
  await caption(menu, 1, texts.en[0]);
  await click(menu, "Settings");
  const mode = menu.getByLabel("Show bottom line");
  await mode.selectOption("hint");
  const hint = menu.getByRole("button", { name: "Reveal bottom line" });
  await hint.waitFor();
  assert.equal(await menu.locator(".caption").nth(1).isVisible(), false);
  await click(menu, "Close panel");
  await page.keyboard.press("Alt+r");
  await caption(menu, 1, texts.en[0]);
  await page.locator("video").evaluate(v => { v.currentTime = 3.2; });
  await hint.waitFor();
  await hint.click();
  await caption(menu, 1, texts.en[1]);
  await page.keyboard.press("Alt+c");
  await mode.selectOption("pause");
  await page.locator("video").evaluate(v => { v.currentTime = 6.2; return v.play(); });
  await hint.waitFor();
  await page.locator("video").evaluate(v => v.pause());
  await caption(menu, 1, texts.en[2]);
});

test("Changing one language preserves the other default, including after reload", async t => {
  const { page, menu } = await use(t, youtube);
  await choose(menu, "bottom", "Arabic");
  await caption(menu, 1, texts.ar[0]);
  await word(menu, 0, "猫");
  await page.reload();
  await caption(menu, 1, texts.ar[0]);
  await word(menu, 0, "猫");
});

test("Small player · Japanese Shift-JIS ASS import, word boundary and the panel stays clear of captions", async t => {
  const { page, menu, requests } = await use(t, netflix, function empty() {});
  await page.locator(".watch-video--player-view").evaluate(e => { e.style.width = "640px"; e.style.height = "360px"; });
  const ass = Buffer.concat([
    Buffer.from("[Script Info]\nTitle: Practice\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" +
      "Dialogue: 0,0:00:00.00,0:00:04.00,Default,,0,0,0,,{\\i1}"),
    Buffer.from("944c82aa8d4482ab82c582b78142", "hex"),
    Buffer.from("{\\i0}\nComment: 0,0:00:00.00,0:00:04.00,Default,,0,0,0,,IGNORED\n"),
  ]);
  await menu.locator("input[type=file]").first().setInputFiles({ name: "test.ja.ass", buffer: ass, mimeType: "text/plain" });
  await menu.locator("rt").filter({ hasText: "ねこ" }).first().waitFor();
  const caption = menu.locator(".caption").first();
  const text = await caption.textContent();
  assert.match(text, /猫/);
  assert.doesNotMatch(text, /IGNORED|\\i1/);
  const a = await caption.boundingBox(), b = await menu.locator(".panel").boundingBox();
  assert(a.x + a.width < b.x, "Menu overlaps the active subtitle.");
  assert.ok(await menu.locator(".panel-body").evaluate(n => n.scrollHeight === n.clientHeight));
  await click(menu, "Increase caption size");
  const previewSize = await caption.evaluate(n => getComputedStyle(n).fontSize);
  await click(menu, "Close panel");
  assert.equal(await caption.evaluate(n => getComputedStyle(n).fontSize), previewSize);
  assert.equal(requests.length, 2);
});

test("Small player · choose a track by keyboard and open Saved words with a narrow header", async t => {
  const { page, context, menu } = await use(t, youtube);
  await page.locator("#movie_player").evaluate(player => { player.style.cssText = "width:300px;height:250px"; });
  await click(menu, "Settings");
  await menu.getByLabel("Interface font").selectOption("system");
  await click(menu, "Languages");
  await click(menu, "Choose bottom line");
  const search = menu.getByRole("searchbox");
  await search.fill("pt-BR");
  await search.press("ArrowDown");
  await page.keyboard.press("Enter");
  const selected = menu.getByRole("button", { name: "Choose bottom line" });
  await selected.filter({ hasText: "Brazilian Portuguese" }).waitFor();
  await menu.locator(".loader").waitFor({ state: "hidden" });
  assert.ok(await selected.evaluate(b => b.matches(":focus")));
  const panel = menu.locator(".panel");
  assert.ok(await panel.evaluate(n => n.scrollWidth === n.clientWidth));
  await page.keyboard.press("Escape");
  await caption(menu, 1, texts["pt-BR"][0]);
  await page.keyboard.press("Alt+c");
  const opened = context.waitForEvent("page");
  await click(menu, "Saved words");
  await (await opened).getByRole("heading", { name: "Saved words" }).waitFor();
});

test("YouTube · an empty caption response falls back to the matching transcript choices and caches swaps", async t => {
  const b = await launch();
  t.after(async () => { await b.context.close(); assert.deepEqual(b.errors, []); });
  await simulate(b, youtube);
  const { page, menu } = b;
  let transcriptRequests = 0;
  await b.context.route("https://www.youtube.com/api/timedtext?*", route =>
    route.fulfill({ contentType: "application/json", body: "" }));
  await b.context.route("https://www.youtube.com/youtubei/v1/get_panel?*", route => {
    const data = route.request().postDataJSON();
    assert.equal(data.continuation, "english-menu-option");
    transcriptRequests++;
    return route.fulfill({ json: { content: { items: texts.en.map((simpleText, i) => ({
      transcriptSegmentViewModel: { simpleText, timestamp: "0:0" + i * 3 },
    })) } } });
  });
  await page.evaluate(lines => {
    window.ytcfg = { get: () => "fixture" };
    const description = document.createElement("ytd-video-description-transcript-section-renderer");
    const trigger = document.createElement("button");
    description.append(trigger);
    document.body.append(description);
    trigger.onclick = () => {
      const panel = document.createElement("ytd-engagement-panel-section-list-renderer");
      panel.setAttribute("visibility", "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED");
      const entries = ["Japanese", "English"].map((label, index) => ({
        listItemViewModel: {
          title: { content: label }, isSelected: !index,
          rendererContext: { commandContext: { onTap: { innertubeCommand: {
            refreshPanelEndpoint: { identifier: { tag: "PAmodern_transcript_view" },
              reloadContinuationData: { continuation: index ? "english-menu-option" : "japanese-menu-option" } },
          } } } },
        },
      }));
      panel.data = { header: { settings: entries } };
      for (const [i, line] of lines.entries()) {
        const segment = document.createElement("transcript-segment-view-model");
        const stamp = document.createElement("time");
        stamp.className = "ytwTranscriptSegmentViewModelTimestamp";
        stamp.textContent = "0:0" + i * 3;
        const text = document.createElement("span");
        text.setAttribute("role", "text");
        text.textContent = line;
        segment.append(stamp, text);
        panel.append(segment);
      }
      const close = document.createElement("div");
      close.id = "visibility-button";
      close.append(document.createElement("button"));
      close.onclick = () => panel.remove();
      panel.append(close);
      document.body.append(panel);
    };
  }, texts.ja);
  await b.open();
  await toggle(menu);
  await caption(menu, 1, texts.en[0]);
  await word(menu, 0, "猫");
  assert.equal(await menu.getByText("Transcript · approximate timing").count(), 2);
  assert.equal(await page.locator("transcript-segment-view-model").count(), 0);
  await click(menu, "Swap languages");
  await caption(menu, 0, texts.en[0]);
  await word(menu, 1, "猫");
  assert.equal(transcriptRequests, 1);
});

test("Replacing an in-flight pair or turning it off never restores stale subtitles", async t => {
  const { context, page, menu } = await use(t, youtube);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let intercepted;
  const started = new Promise(resolve => { intercepted = resolve; });
  await context.route("https://www.youtube.com/api/timedtext?lang=ja*", async route => {
    intercepted();
    await gate;
    await route.fallback();
  });
  await toggle(menu);
  await started;
  await choose(menu, "top", "Arabic");
  await caption(menu, 0, texts.ar[0]);
  await toggle(menu);
  release();
  await menu.locator(".subtitles").waitFor({ state: "hidden" });
  await toggle(menu);
  await caption(menu, 0, texts.ar[0]);
  assert.equal(await page.locator(".caption-window").isVisible(), false);
  await toggle(menu);
  assert.equal(await page.evaluate(() => document.getElementById("movie_player").isSubtitlesOn()), false);
});

test("Pre-roll · leave the native player alone until the video starts", async t => {
  const { page, menu, requests } = await use(t, youtube);
  const player = page.locator("#movie_player");
  await player.evaluate(n => n.classList.add("ad-showing"));
  await toggle(menu);
  await menu.getByText("Waiting for the video…").waitFor();
  assert.equal(requests.filter(r => r.pathname.includes("timedtext")).length, 0);
  assert.equal(await page.locator(".caption-window").isVisible(), true);
  await player.evaluate(n => n.classList.remove("ad-showing"));
  await caption(menu, 1, texts.en[0]);
  assert.equal(await page.locator(".caption-window").isVisible(), false);
});

test("YouTube · combined chapters panel, two regional tracks, a silent fallback and retry", async t => {
  const { page, context, menu } = await use(t, youtube);
  const requested = [];
  let available = false;
  await context.route("https://www.youtube.com/api/timedtext?*", route =>
    route.fulfill({ contentType: "application/json", body: "" }));
  await context.route("https://www.youtube.com/youtubei/v1/get_panel?*", route => {
    const data = route.request().postDataJSON();
    assert.equal(data.panelId, "PAmodern_transcript_view");
    assert.equal(data.params, "this-title");
    const lang = data.context.client.hl;
    requested.push(lang);
    const lines = !available && lang === "pt-PT" ? texts.ja : texts[lang];
    return route.fulfill({ json: { content: { items: lines.map((simpleText, i) => ({
      transcriptSegmentViewModel: { simpleText, timestamp: "0:0" + i * 3 },
    })) } } });
  });
  await page.evaluate(() => {
    window.ytcfg = { get: () => "fixture" };
    const transcript = document.createElement("ytd-video-description-transcript-section-renderer");
    const controls = document.createElement("ytd-button-renderer");
    const trigger = document.createElement("button");
    controls.data = { command: { commandExecutorCommand: { commands: [{
      updateEngagementPanelContentCommand: {
        contentSourcePanelIdentifier: { tag: "PAmodern_transcript_view" },
        globalConfiguration: { params: "this-title" },
      },
    }] } } };
    controls.append(trigger);
    transcript.append(controls);
    document.body.append(transcript);
    // A viewing panel that belongs to the viewer must stay open.
    const unrelated = document.createElement("ytd-engagement-panel-section-list-renderer");
    unrelated.setAttribute("visibility", "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED");
    unrelated.textContent = "Chapters";
    document.body.append(unrelated);
    trigger.onclick = () => { throw Error("The unrelated panel should remain open."); };
  });
  await toggle(menu);
  await caption(menu, 1, texts.en[0]);
  await word(menu, 0, "猫");
  assert.deepEqual(requested, ["ja", "en"]);
  await page.locator("video").evaluate(v => { v.currentTime = 3.2; });
  await choose(menu, "bottom", "pt-BR", { first: true });
  await caption(menu, 1, texts["pt-BR"][1]);
  await choose(menu, "top", "pt-PT", { first: true });
  await menu.getByRole("button", { name: "Retry" }).waitFor();
  await caption(menu, 1, texts["pt-BR"][1]);
  assert.equal(await menu.locator(".caption").first().textContent(), "");
  available = true;
  await click(menu, "Retry");
  await caption(menu, 0, texts["pt-PT"][1]);
  await caption(menu, 1, texts["pt-BR"][1]);
  const count = requested.length;
  await click(menu, "Swap languages");
  await caption(menu, 1, texts["pt-PT"][1]);
  assert.equal(requested.length, count);
  assert.equal(await page.locator("ytd-engagement-panel-section-list-renderer").textContent(), "Chapters");
});

test("Netflix · the expanded preview uses its own media session and leaves the background video alone", async t => {
  const { page, menu, requests } = await use(t, netflix, function preview() {
    history.replaceState(null, "", "/title/888");
    const modal = document.querySelector("main");
    modal.className = "";
    modal.dataset.uia = "nf-player-wrapper";
    const view = document.createElement("div");
    view.dataset.uia = "player";
    const holder = document.createElement("div");
    holder.id = "303";
    const video = document.querySelector("video");
    holder.append(video);
    view.append(holder);
    modal.append(view);
    const background = document.createElement("video");
    background.style.cssText = "width:1400px;height:720px";
    document.body.append(background);
    // Expand above the larger, silent background video.
    modal.style.cssText = "position:absolute;inset:30px;width:990px;height:555px;z-index:2";
    const off = { isNoneTrack: true, trackId: "off" };
    const en = { bcp47: "en", trackType: "ASSISTIVE", trackId: "en" };
    const ja = { bcp47: "ja", trackId: "ja" };
    let current = off;
    const player = {
      getMovieId: () => 303, getTimedTextTrackList: () => [off, ja, en], getTimedTextTrack: () => current,
      setTimedTextTrack(track) {
        current = track;
        if (track.trackId === "ja") offer([record("ja", "ja")]);
      },
      seek(ms) { window.sought = ms; video.currentTime = ms / 1000; },
    };
    window.netflix = { player: { MediaSession: { lastPlayingPlayer: player } } };
    function record(id, language) {
      return { id, language, downloadables: {
        "imsc1.1": { urls: [{ url: "https://assets.nflxvideo.net/303/" + language }] },
      } };
    }
    function offer(textTracks) { JSON.parse(JSON.stringify({ result: { movieId: 303, textTracks } })); }
    offer([{ ...record("scenes", "ja"), isForcedNarrative: true },
      { ...record("en", "en"), trackType: "ASSISTIVE" },
      { id: "ja", language: "ja", hydrated: false, downloadables: {
        "imsc1.1": { isImage: true, urls: [{ url: "https://assets.nflxvideo.net/303/image" }] },
      } }]);
  });
  assert.equal(await menu.evaluate(n => n.parentElement.dataset.uia), "nf-player-wrapper");
  await choose(menu, "top", "Japanese");
  await word(menu, 0, "猫");
  await caption(menu, 1, texts.en[0]);
  const top = menu.getByRole("button", { name: "Choose top line" });
  assert.equal(await top.innerText(), "Japanese");
  assert.equal(await top.getAttribute("aria-description"), "Japanese, Subtitles");
  assert.equal(requests.some(r => r.pathname.endsWith("/image")), false);
  assert.equal(await page.evaluate(() => window.netflix.player.MediaSession.lastPlayingPlayer.getTimedTextTrack().isNoneTrack), true);
  await click(menu, "Next line");
  await caption(menu, 1, texts.en[1]);
  assert.equal(await page.evaluate(() => window.sought), 3015);
  assert.equal(await page.locator("body > video").evaluate(v => v.currentTime), 0);
  await click(menu, "Loop line");
  await page.locator("main video").evaluate(v => v.pause());
  await page.evaluate(() => {
    const downloadables = { "imsc1.1": { urls: [{ url: "https://assets.nflxvideo.net/303/pt-BR" }] } };
    JSON.parse(JSON.stringify({ result: { movieId: 303, textTracks: [{ id: "pt", language: "pt-BR", downloadables }] } }));
    document.querySelector("main video").dispatchEvent(new Event("loadedmetadata"));
  });
  await click(menu, "Choose bottom line");
  await menu.getByRole("button", { name: "Brazilian Portuguese" }).waitFor();
  await click(menu, "Back");
  assert.equal(await menu.getByRole("button", { name: "Loop line" }).getAttribute("aria-pressed"), "true");
  await click(menu, "Close panel");
  await menu.locator(".caption").first().locator(".word").first().click();
  await menu.locator(".lookup").waitFor();
  await page.evaluate(() => {
    const downloadables = { "imsc1.1": { urls: [{ url: "https://assets.nflxvideo.net/303/de" }] } };
    JSON.parse(JSON.stringify({ result: { movieId: 303, textTracks: [{ id: "de", language: "de", downloadables }] } }));
    document.querySelector("main video").dispatchEvent(new Event("loadedmetadata"));
  });
  await page.waitForTimeout(150);
  assert.equal(await menu.locator(".lookup").isVisible(), true);
  await page.evaluate(() => document.querySelector("main").remove());
  await menu.waitFor({ state: "detached" });
  await page.waitForFunction(() => !document.documentElement.hasAttribute("data-twin-captions"));
});

test("YouTube · an automatic caption track can be the source for either or both translations", async t => {
  const { page, menu, requests } = await use(t, youtube, function automaticSpeech() {
    const pl = document.querySelector("#movie_player");
    const asr = { languageCode: "en", kind: "asr", vss_id: "a.en", is_translateable: true };
    const targets = ["ja", "fr", "hi", "ar"].map(languageCode => ({ languageCode }));
    let selected = {};
    pl.getOption = (_, key) => ({ tracklist: [asr], translationLanguages: targets, track: selected })[key];
    pl.setOption = (_, key, track) => {
      if (key !== "track") return;
      selected = track;
      if (!track?.languageCode) return;
      const params = new URLSearchParams({ v: "fixture", kind: "asr", lang: track.languageCode });
      if (track.translationLanguage) params.set("tlang", track.translationLanguage.languageCode);
      fetch("/api/timedtext?" + params);
    };
  });
  await toggle(menu);
  await caption(menu, 0, texts.en[0]);
  await word(menu, 1, "猫");
  await choose(menu, "top", "Hindi", { auto: true });
  await caption(menu, 0, texts.hi[0]);
  await choose(menu, "bottom", "Arabic", { auto: true });
  await caption(menu, 1, texts.ar[0]);
  assert.deepEqual(await menu.locator(".line-note").allTextContents(), ["Auto-translate from English", "Auto-translate from English"]);
  await click(menu, "Swap languages");
  await caption(menu, 0, texts.ar[0]);
  await caption(menu, 1, texts.hi[0]);
  assert.equal(requests.filter(r => r.searchParams.get("kind") === "asr").length, 4);
  await toggle(menu);
  assert.equal(await page.evaluate(() => document.getElementById("movie_player").getOption("captions", "track").languageCode), undefined);
});

test("Settings · rewrap both languages at a live video width and restore the original breaks", async t => {
  const { page, menu, popup, requests } = await use(t, netflix, function dialogue() {
    const video = document.querySelector("video");
    const de = video.addTextTrack("subtitles", "German", "de");
    de.mode = "showing";
    de.addCue(new VTTCue(0, 5, "Wir haben Zeit.\nDer Bus kommt später."));
    const en = video.addTextTrack("subtitles", "English", "en");
    en.mode = "hidden";
    en.addCue(new VTTCue(0, 5, "We have time.\nThe bus will be late."));
  });
  const rows = menu.locator(".caption");
  const lineCounts = () => rows.evaluateAll(rows => rows.map(row =>
    new Set([...row.querySelectorAll(".word")].map(word => Math.round(word.getBoundingClientRect().top))).size));
  const checkWidth = async percent => {
    await page.waitForFunction(percent => {
      const video = document.querySelector("video").getBoundingClientRect();
      const area = document.querySelector("twin-captions-player").shadowRoot.querySelector(".subtitles").getBoundingClientRect();
      return Math.abs(area.width - video.width * percent / 100) < 1 &&
        Math.abs(area.left + area.width / 2 - video.left - video.width / 2) < 1;
    }, percent);
  };
  await toggle(menu);
  await caption(menu, 0, "später");
  await caption(menu, 1, "late");
  await click(menu, "Settings");
  const reset = menu.getByRole("button", { name: "Reset caption width" });
  assert.equal(await reset.innerText(), "Auto");
  assert.deepEqual(await lineCounts(), [2, 2]);
  const count = requests.length;
  let saved;
  await dragSlider(menu, "Caption width", async move => {
    const narrow = await move(.01);
    await checkWidth(narrow);
    assert.ok((await lineCounts()).every(n => n >= 2));
    const wide = await move(.99);
    await checkWidth(wide);
    assert.deepEqual(await lineCounts(), [1, 1]);
    saved = await move(.27);
    await checkWidth(saved);
  });
  assert.equal(await reset.innerText(), saved + "%");
  await click(menu, "Close panel");
  await checkWidth(saved);
  await rows.last().getByText("bus", { exact: true }).click();
  const link = await menu.getByRole("link", { name: "Translate" }).getAttribute("href");
  assert.equal(new URL(link).searchParams.get("text"), "bus\nThe bus will be late.");
  assert.equal(requests.length, count);
  await page.reload();
  await caption(menu, 0, "später");
  await checkWidth(saved);
  await page.locator("video").evaluate(v => { v.parentElement.style.cssText = "width:800px;height:450px"; });
  await checkWidth(saved);
  await page.bringToFront();
  await popup.reload();
  await click(popup, "Settings");
  const width = popup.getByRole("slider", { name: "Caption width" });
  assert.equal(await width.inputValue(), String(saved));
  await dragSlider(popup, "Caption width", async move => {
    await checkWidth(await move(.13));
    await checkWidth(await move(.9));
    assert.deepEqual(await lineCounts(), [1, 1]);
  });
  await width.press("Home");
  await checkWidth(30);
  await click(popup, "Languages");
  await click(popup, "Settings");
  assert.equal(await width.inputValue(), "30", "Keep recent input when switching tabs before the next status poll.");
  await width.press("End");
  await checkWidth(100);
  await click(popup, "Reset caption width");
  await checkWidth(94);
  assert.deepEqual(await lineCounts(), [2, 2]);
  await page.reload();
  await caption(menu, 1, "late");
  assert.deepEqual(await lineCounts(), [2, 2]);
});

test("Settings · a tall wrapped pair fits the picture, then the next cue regains the chosen size and height", async t => {
  const { page, menu, popup } = await use(t, youtube, function longDialogue() {
    const video = document.querySelector("video");
    const de = video.addTextTrack("subtitles", "German", "de");
    de.mode = "showing";
    de.addCue(new VTTCue(0, 3, "Treffen wir uns morgen mit allen anderen an der alten Brücke beim Bahnhof?"));
    de.addCue(new VTTCue(3, 5, "Ja."));
    const en = video.addTextTrack("subtitles", "English", "en");
    en.mode = "hidden";
    en.addCue(new VTTCue(0, 3, "Shall we meet everyone at the old bridge near the station tomorrow?"));
    en.addCue(new VTTCue(3, 5, "Yes."));
  });
  await toggle(menu);
  await caption(menu, 1, "station");
  await click(menu, "Close panel");
  await page.bringToFront();
  await popup.reload();
  await click(popup, "Settings");
  const slider = name => popup.getByRole("slider", { name });
  await slider("Caption width").press("Home");
  await slider("Text size").press("End");
  await slider("Height").press("End");
  const video = page.locator("video");
  await video.evaluate(v => { v.parentElement.style.cssText = "width:640px;height:360px"; });
  await page.waitForFunction(() => {
    const video = document.querySelector("video").getBoundingClientRect();
    const lines = document.querySelector("twin-captions-player").shadowRoot.querySelector(".subtitles");
    const box = lines.getBoundingClientRect();
    return Math.abs(box.width - video.width * .3) < 1 && box.top >= video.top && box.bottom <= video.bottom;
  });
  assert.equal(await slider("Text size").inputValue(), "170");
  assert.equal(await slider("Height").inputValue(), "60");
  await video.evaluate(v => { v.currentTime = 3.5; });
  await caption(menu, 1, "Yes.");
  await page.waitForFunction(() => {
    const video = document.querySelector("video").getBoundingClientRect();
    const lines = document.querySelector("twin-captions-player").shadowRoot.querySelector(".subtitles");
    const size = parseFloat(getComputedStyle(lines).fontSize);
    return Math.abs(size - video.width * .031 * 1.7) < .02 &&
      Math.abs(lines.getBoundingClientRect().bottom - video.top - video.height * .4) < 1;
  });
});

test("Settings · size, height and opacity preview on the current frame throughout a drag", async t => {
  const { page, menu, popup, requests } = await use(t, netflix, stationTracks);
  await toggle(menu);
  await caption(menu, 0, "Fahrkarten");
  await click(menu, "Settings");
  const initial = requests.length;
  const video = await page.locator("video").boundingBox();
  const sizes = () => menu.locator(".caption").evaluateAll(rows => rows.map(row => parseFloat(getComputedStyle(row).fontSize)));
  const base = await sizes();
  await dragSlider(menu, "Text size", async move => {
    for (const fraction of [.2, .65]) {
      const size = await move(fraction);
      assert.ok((await sizes()).every((n, i) => Math.abs(n - base[i] * size / 100) < .02));
      const area = await menu.locator(".subtitles").boundingBox();
      assert.ok(Math.abs(area.x + area.width / 2 - video.x - video.width / 2) < 1);
    }
  });
  await click(menu, "Reset text size");
  assert.deepEqual(await sizes(), base);
  await dragSlider(menu, "Height", async move => {
    for (const fraction of [.3, .7]) {
      const height = await move(fraction);
      const area = await menu.locator(".subtitles").boundingBox();
      assert.ok(Math.abs(area.y + area.height - video.y - video.height * (1 - height / 100)) < 1);
    }
  });
  await click(menu, "Close panel");
  await page.bringToFront();
  await popup.reload();
  await click(popup, "Settings");
  await dragSlider(popup, "Background", async move => {
    for (const fraction of [.21, .8]) {
      const opacity = await move(fraction);
      await page.waitForFunction(alpha => {
        const rows = document.querySelector("twin-captions-player").shadowRoot.querySelectorAll(".caption");
        return [...rows].every(row => getComputedStyle(row, "::after").backgroundColor === "rgba(0, 0, 0, " + alpha + ")");
      }, opacity / 100);
    }
  });
  assert.equal(await page.locator("video").evaluate(v => v.currentTime), 0);
  assert.equal(requests.length, initial, "Dragging should not reload either subtitle track.");
});

test("Settings · change visibility, readings and player controls without leaving the same cue", async t => {
  const { page, menu, popup } = await use(t, youtube);
  await toggle(menu);
  await menu.locator(".caption ruby").first().waitFor();
  await click(menu, "Settings");
  const reveal = menu.getByLabel("Show bottom line");
  const readings = menu.getByLabel("Japanese readings");
  await reveal.selectOption("hint");
  await page.keyboard.press("Alt+r");
  await caption(menu, 1, texts.en[0]);
  await reveal.selectOption("always");
  await reveal.selectOption("hint");
  await menu.getByRole("button", { name: "Reveal bottom line" }).waitFor();
  await reveal.selectOption("always");
  await caption(menu, 1, texts.en[0]);
  await readings.selectOption("off");
  await menu.locator(".caption ruby").first().waitFor({ state: "detached" });
  await readings.selectOption("roman");
  await menu.locator(".caption rt").filter({ hasText: "neko" }).first().waitFor();
  await toggle(menu, "Pause over subtitles");
  await click(menu, "Close panel");
  await page.bringToFront();
  await popup.reload();
  await click(popup, "Settings");
  await toggle(popup, "Show player button");
  await menu.locator(".launcher").waitFor({ state: "hidden" });
  await toggle(popup, "Show player button");
  await menu.locator(".launcher").waitFor();
  const video = page.locator("video");
  await video.evaluate(v => v.play());
  await menu.locator(".caption").last().getByText("fish", { exact: true }).hover();
  await page.waitForFunction(() => document.querySelector("video").paused);
  await toggle(popup, "Pause over subtitles");
  await page.waitForFunction(() => !document.querySelector("video").paused);
});

test("Caption size · both lines scale from the menu, hover controls and popup, and persist", async t => {
  const { page, menu, popup, requests } = await use(t, netflix);
  const sizes = () => menu.locator(".caption").evaluateAll(rows => rows.map(row => parseFloat(getComputedStyle(row).fontSize)));
  const verify = async (before, factor) => {
    const after = await sizes();
    assert.ok(after.every((size, i) => Math.abs(size - before[i] * factor) < .01), "Both lines should scale by " + factor);
  };
  await toggle(menu);
  await caption(menu, 0, texts.en[0]);
  await word(menu, 1, "猫");
  const count = requests.length;
  const initial = await sizes();
  await click(menu, "Adjust timing");
  await click(menu, "Increase caption size");
  await verify(initial, 1.05);
  assert.ok(await menu.getByRole("button", { name: "Top line earlier" }).isVisible());
  await click(menu, "Decrease caption size");
  await verify(initial, 1);
  await click(menu, "Close panel");
  const full = await sizes();
  const tools = menu.locator(".player-tools");
  const size = tools.getByRole("button", { name: "Reset caption size" });
  await page.mouse.move(400, 400);
  assert.equal(await size.isVisible(), false);
  await menu.locator(".launcher").hover();
  assert.equal(await size.innerText(), "100%");
  const minus = tools.getByRole("button", { name: "Decrease caption size" });
  const box = await minus.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 15 });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await verify(full, .95);
  await size.click();
  await verify(full, 1);
  await click(tools, "Increase caption size");
  await click(tools, "Increase caption size");
  await verify(full, 1.1);
  await page.mouse.move(400, 400);
  await size.waitFor({ state: "hidden" });
  assert.equal(requests.length, count, "Resizing should not reload either subtitle track.");
  assert.equal(await page.locator("video").evaluate(v => v.paused && v.currentTime === 0), true);
  await page.reload();
  await caption(menu, 0, texts.en[0]);
  await verify(full, 1.1);
  await page.bringToFront();
  await popup.reload();
  await popup.getByText("110%", { exact: true }).waitFor();
  await click(popup, "Decrease caption size");
  await popup.getByText("105%", { exact: true }).waitFor();
  await verify(full, 1.05);
  await click(popup, "Settings");
  assert.equal(await popup.getByRole("slider", { name: "Text size" }).inputValue(), "105");
});

test("Caption size · keyboard adjustments, limits, reset and text entry", async t => {
  const { page, menu, open } = await use(t, youtube);
  const percent = menu.locator(".panel").getByRole("button", { name: "Reset caption size" });
  const press = combo => page.keyboard.press(combo);
  await press("Alt+=");
  assert.equal(await percent.innerText(), "100%", "Leave shortcuts alone while disabled.");
  await toggle(menu);
  await caption(menu, 1, texts.en[0]);
  await click(menu, "Transcript");
  const search = menu.getByRole("searchbox");
  await search.fill("fish");
  await press("Alt+=");
  assert.equal(await search.inputValue(), "fish");
  await search.press("Tab");
  await press("Alt+=");
  assert.equal(await search.inputValue(), "fish", "A size change should keep the transcript filter.");
  await click(menu, "Languages");
  assert.equal(await percent.innerText(), "105%", "Only the shortcut outside the search field should resize.");
  await percent.click();
  await click(menu, "Close panel");
  const quickSize = menu.locator(".player-tools").getByRole("button", { name: "Reset caption size" });
  await press("Alt+=");
  await press("Alt+Shift+Equal");
  await quickSize.filter({ hasText: "110%" }).waitFor();
  assert.equal(await menu.getByRole("status").count(), 0, "Use the size control in place of a toast over the video.");
  await press("Alt+-");
  await quickSize.filter({ hasText: "105%" }).waitFor();
  await press("Alt+0");
  await quickSize.filter({ hasText: "100%" }).waitFor();
  await page.keyboard.down("Alt");
  for (let i = 0; i < 13; i++) await page.keyboard.down("Equal");
  await page.keyboard.up("Equal");
  await page.keyboard.up("Alt");
  await quickSize.filter({ hasText: "165%" }).waitFor();
  await page.reload();
  await caption(menu, 1, texts.en[0]);
  await open();
  assert.equal(await percent.innerText(), "165%", "Reload immediately after holding the size shortcut.");
  await click(menu, "Settings");
  const slider = menu.getByRole("slider", { name: "Text size" });
  for (const [key, limit, action] of [["Home", 60, "Decrease"], ["End", 170, "Increase"]]) {
    await slider.press(key);
    await click(menu, "Languages");
    const button = menu.getByRole("button", { name: action + " caption size" });
    assert.ok(await button.isDisabled());
    await press(key === "Home" ? "Alt+-" : "Alt+=");
    assert.equal(await percent.innerText(), limit + "%");
    await percent.click();
    await click(menu, "Settings");
    assert.equal(await slider.inputValue(), "100");
  }
});

test("Interface font · menus, lookup, review and the idle popup follow one choice independently of subtitles", async t => {
  const { page, context, menu, open, popup, requests } = await use(t, netflix);
  const serif = "TC Source Serif 4", sans = "TC Source Sans 3";
  await toggle(menu);
  await caption(menu, 0, texts.en[0]);
  const line = menu.locator(".caption").first();
  const count = requests.length;
  await click(menu, "Close panel");
  await line.getByText("fish", { exact: true }).click();
  assert.ok(await showsFont(menu.locator(".lookup-head strong"), serif));
  assert.ok(await showsFont(menu.getByRole("link", { name: "Translate" }), sans));
  await click(menu, "Save word");
  await menu.getByText("Saved", { exact: true }).waitFor();
  await click(menu, "Close word");
  await open();
  const opened = context.waitForEvent("page");
  await click(menu, "Saved words");
  const library = await opened;
  await click(library, "Review");
  const dialog = library.getByRole("dialog");
  await dialog.getByRole("heading", { name: "fish" }).waitFor();
  assert.ok(await showsFont(dialog.locator("h2"), serif));
  assert.ok(await showsFont(dialog.getByRole("button", { name: "Show answer" }), sans));

  await page.bringToFront();
  await popup.reload();
  await click(popup, "Settings");
  await click(menu, "Settings");
  for (const [mode, font] of [["system", "system-ui"], ["sans", sans], ["serif", serif]]) {
    await popup.getByLabel("Interface font").selectOption(mode);
    await library.locator('body[data-interface-font="' + mode + '"]').waitFor();
    assert.ok(await showsFont(popup.locator("h1"), font));
    assert.ok(await showsFont(popup.getByLabel("Subtitle font"), font));
    assert.ok(await showsFont(menu.getByLabel("Interface font"), font));
    assert.ok(await showsFont(dialog.locator("h2"), font));
    assert.ok(await showsFont(dialog.getByRole("button", { name: "Show answer" }), font));
    assert.ok(await showsFont(line, sans));
    assert.ok(await popup.locator(".settings").evaluate(n => n.scrollWidth === n.clientWidth && n.scrollHeight === n.clientHeight));
  }
  await menu.getByLabel("Subtitle font").selectOption("system");
  assert.ok(await showsFont(line, "system-ui"));
  assert.ok(await showsFont(menu.getByLabel("Interface font"), serif));
  assert.equal(requests.length, count, "Changing fonts should not send any requests to the streaming service.");
  await page.reload();
  await caption(menu, 0, texts.en[0]);
  await open();
  await click(menu, "Settings");
  assert.equal(await menu.getByLabel("Interface font").inputValue(), "serif");
  assert.equal(await menu.getByLabel("Subtitle font").inputValue(), "system");
  await click(menu, "Close panel");
  await line.getByText("fish", { exact: true }).click();
  assert.ok(await showsFont(menu.getByRole("link", { name: "Translate" }), serif));

  await page.evaluate(() => { history.pushState(null, "", "/browse"); });
  await menu.waitFor({ state: "detached" });
  await popup.reload();
  await popup.getByRole("link", { name: "Netflix" }).waitFor();
  assert.ok(await showsFont(popup.getByRole("link", { name: "Netflix" }), serif));
});

test("Appearance · older color settings become grayscale and both local fonts survive reloads", async t => {
  const b = await launch();
  const { page, context, menu, open, popup } = b;
  t.after(async () => { await context.close(); assert.deepEqual(b.errors, []); });
  await popup.evaluate(() => chrome.storage.local.set({ prefs: { on: true, accent: "mint", typeface: "geist", size: 110 } }));
  const requests = await simulate(b, youtube);
  const bottom = menu.locator(".caption").nth(1);
  const brightness = () => bottom.evaluate(node => getComputedStyle(node).color.match(/\d+/g).map(Number));
  await caption(menu, 1, texts.en[0]);
  assert.ok(await showsFont(bottom));
  assert.equal(await page.locator("video").evaluate(v => getComputedStyle(v).filter), "none");
  const [r, g, blue] = await brightness();
  assert.ok(r === g && r === blue && r >= 200 && r < 255, "Use a neutral, readable second line.");
  await open();
  assert.ok(await showsFont(menu.locator("h1"), "TC Source Serif 4"));
  await click(menu, "Settings");
  assert.equal(await menu.getByLabel("Interface font").inputValue(), "mixed");
  assert.equal(await menu.getByLabel("Subtitle font").inputValue(), "sans");
  assert.ok(await showsFont(menu.getByLabel("Interface font")));
  assert.equal(await menu.getByRole("slider", { name: "Text size" }).inputValue(), "110");
  assert.equal(await menu.getByLabel("Bottom line tone").inputValue(), "soft");
  await menu.getByLabel("Subtitle font").selectOption("serif");
  await menu.getByLabel("Bottom line tone").selectOption("silver");
  assert.ok(await showsFont(bottom, "TC Source Serif 4"));
  assert.ok((await brightness()).every(value => value < r));
  await page.reload();
  await caption(menu, 1, texts.en[0]);
  assert.ok(await showsFont(bottom, "TC Source Serif 4"));
  await page.bringToFront();
  await popup.reload();
  await click(popup, "Settings");
  assert.ok(await showsFont(popup.locator("h1"), "TC Source Serif 4"));
  assert.ok(await showsFont(popup.getByLabel("Subtitle font")));
  assert.equal(await popup.getByLabel("Bottom line tone").inputValue(), "silver");
  assert.equal(await popup.getByLabel("Subtitle font").inputValue(), "serif");
  await popup.getByLabel("Bottom line tone").selectOption("white");
  assert.deepEqual(await brightness(), [255, 255, 255]);
  await popup.getByLabel("Subtitle font").selectOption("sans");
  assert.ok(await showsFont(bottom));
  assert.ok(requests.every(r => r.hostname === "www.youtube.com" && !r.pathname.includes("font")));
});
