import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const css = ["../src/styles.css", "../src/hulyInbox.css", "../public/mobile-chat-actions.css"]
  .map(file => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n");
const js = readFileSync(new URL("../public/mobile-chat-actions.js", import.meta.url), "utf8");
const browser = await (process.argv.includes("--webkit") ? webkit : chromium).launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.setContent(`<style>${css}</style><div id="root"><header class="chat-topbar"><button class="icon-button">Menu</button><div class="chat-title-copy"><p class="overline">ThinkCentre 11</p><h2>Dispatching - live chat</h2></div><div class="chat-topbar-actions">${["Rename", "Fork", "View", "Refresh"].map(label => `<button class="icon-button" aria-label="${label}" onclick="window.chosen=this.getAttribute('aria-label')">${label[0]}</button>`).join("")}</div></header><p id="outside">Chat messages</p></div>`);
  await page.addScriptTag({ content: js });
  const toggle = page.getByRole("button", { name: "Chat actions", exact: true });
  const action = page.getByRole("button", { name: "Rename", exact: true });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator(".chat-action-reveal").evaluateAll(buttons => buttons.every(b => b.inert && getComputedStyle(b).visibility === "hidden")), true);
  await toggle.click();
  await action.waitFor({ state: "visible" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  for (const label of ["Rename", "Fork", "View", "Refresh"]) {
    if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    await page.getByRole("button", { name: label, exact: true }).click();
    assert.equal(await page.evaluate(() => window.chosen), label);
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  }
  await toggle.click();
  await page.locator("#outside").click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await toggle.click();
  await toggle.press("Escape");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await page.setViewportSize({ width: 1200, height: 844 });
  await toggle.waitFor({ state: "hidden" });
  await page.waitForFunction(() => [...document.querySelectorAll(".chat-action-reveal")].every(button => !button.inert));
  assert.equal(await page.locator(".chat-action-reveal").evaluateAll(buttons => buttons.every(b => !b.inert && getComputedStyle(b).visibility === "visible")), true);
  await page.setViewportSize({ width: 390, height: 844 });
  await toggle.waitFor({ state: "visible" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await page.locator(".chat-title-copy h2").evaluate(title => {
    title.textContent = "bit68-hours-system with a deliberately long chat name";
  });
  await page.locator(".chat-title-copy").evaluate(title => {
    const inbox = document.createElement("button");
    inbox.className = "huly-trigger";
    inbox.textContent = "To Do 12";
    title.after(inbox);
  });
  const inbox = page.getByRole("button", { name: "To Do 12" });
  for (const width of [320, 390, 402, 920]) {
    await page.setViewportSize({ width, height: 844 });
    const before = await toggle.boundingBox();
    const position = await inbox.boundingBox();
    const title = await page.locator(".chat-title-copy").boundingBox();
    assert.ok(Math.abs(before.y + before.height / 2 - position.y - position.height / 2) < 1, "To Do and the menu share a row");
    assert.ok(Math.abs(before.y + before.height / 2 - title.y - title.height / 2) < 1, "title stays on the same row");
    assert.ok(title.x + title.width <= position.x && position.x + position.width <= before.x);
    await toggle.click();
    await inbox.waitFor({ state: "hidden" });
    assert.deepEqual(await toggle.boundingBox(), before, "menu does not shift when To Do hides");
    await toggle.press("Escape");
    await inbox.waitFor({ state: "visible" });
  }
  await page.setViewportSize({ width: 1200, height: 844 });
  await inbox.waitFor({ state: "visible" });
  console.log("PASS: four actions hidden initially, open/close, original handlers, outside tap, Escape, desktop and mobile resize.");
  console.log("PASS: To Do and menu share one row, To Do hides on expand and returns on close without shifting the menu.");
} finally { await browser.close(); }
