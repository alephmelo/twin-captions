import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const brave = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
export const extension = process.env.EXTENSION_PATH || fileURLToPath(new URL("../extension", import.meta.url));

export async function launch({ blockPackDownloads = false } = {}) {
  const executablePath = process.env.BROWSER_PATH || (existsSync(brave) ? brave : undefined);
  const context = await chromium.launchPersistentContext("", {
    ...(executablePath ? { executablePath } : { channel: "chromium" }),
    viewport: { width: 1440, height: 900 }, locale: "en-US",
    headless: !process.env.SHOW,
    args: ["--mute-audio", "--disable-sync", "--disable-extensions-except=" + extension, "--load-extension=" + extension,
      // Playwright's page-level offline emulation leaves offscreen extension documents online.
      ...(blockPackDownloads ? ["--host-resolver-rules=MAP storage.googleapis.com ~NOTFOUND"] : [])],
  });
  const errors = [];
  context.on("weberror", error => errors.push(error.error().message.slice(0, 220)));
  context.setDefaultTimeout(7500);
  try {
    const popup = await context.newPage();
    await popup.goto("chrome://extensions/");
    const item = popup.locator("extensions-item").filter({ hasText: "Twin Captions" });
    const id = await item.getAttribute("id", { timeout: 6000 });
    const url = "chrome-extension://" + id + "/";
    await popup.goto(url + "popup.html");
    const page = await context.newPage();
    const menu = page.locator("twin-captions-player");
    const open = async () => {
      await menu.locator(".launcher").click();
      await menu.locator(".panel").waitFor();
    };
    return { context, page, menu, open, popup, url, errors };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function choose(menu, which, search, { auto = false, first = false } = {}) {
  await menu.getByRole("button", { name: "Choose " + which + " line", exact: true }).click();
  await menu.getByRole("searchbox", { name: "Search languages" }).fill(search);
  const results = menu.locator(".option");
  if (first) await results.first().click();
  else if (auto) await results.last().click();
  else await results.filter({ hasText: search }).first().click();
}

// A CSS font-family string alone also matches when the page blocks the font.
export async function showsFont(locator, family = "TC Source Sans 3") {
  return locator.evaluate(async (node, family) => {
    const style = getComputedStyle(node);
    const first = style.fontFamily.split(",")[0].replace(/['"]/g, "");
    if (first !== family) return false;
    if (family === "system-ui") return true;
    const faces = await document.fonts.load(style.fontWeight + ' ' + style.fontSize + ' "' + family + '"', "Português");
    return faces.length > 0 && faces.every(face => face.status === "loaded");
  }, family);
}

// Check the video before releasing the pointer. The slider can show a new
// value even when the captions only change on mouse-up.
export async function dragSlider(panel, name, inspect) {
  const slider = panel.getByRole("slider", { name, exact: true });
  await slider.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await slider.boundingBox();
  const { mouse } = slider.page();
  const move = async fraction => {
    await mouse.move(x + fraction * width, y + height / 2, { steps: 4 });
    return Number(await slider.inputValue());
  };
  await move(.5);
  await mouse.down();
  try { await inspect(move); }
  finally { await mouse.up(); }
}

export async function checkWidthPreview(menu, player) {
  const panel = menu.locator(".panel");
  await panel.getByRole("button", { name: "Settings" }).click();
  await dragSlider(panel, "Caption width", async move => {
    for (const fraction of [.2, .85]) {
      const percent = await move(fraction);
      const screen = await player.boundingBox();
      const lines = await menu.locator(".subtitles").boundingBox();
      assert.ok(Math.abs(lines.width - screen.width * percent / 100) < 2, "Preview width on the playing surface.");
      assert.ok(Math.abs(lines.x + lines.width / 2 - screen.x - screen.width / 2) < 2, "Keep captions centered.");
    }
  });
  await panel.getByRole("button", { name: "Reset caption width" }).click();
}
