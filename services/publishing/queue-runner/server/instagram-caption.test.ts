import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { detectedExternalBrowserExecutablePath } from "./engines/external-browser/index.js";
import { instagramCaptionShows } from "./services/publishers/instagram.js";

const executablePath = detectedExternalBrowserExecutablePath();

test("a short caption is found in the caption box, not in Instagram's hidden labels", { skip: !executablePath }, async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <nav><span style="display:none">Profile</span><a>Profile</a></nav>
      <div role="dialog"><h2>Create new post</h2>
        <div contenteditable="true" role="textbox" aria-label="Write a caption..."></div>
        <button>Share</button>
      </div>`);
    // Nothing typed: "profile" elsewhere on the page doesn't count.
    assert.equal(await instagramCaptionShows(page, "profile"), "missing");
    await page.locator('[contenteditable="true"]').fill("profile");
    assert.equal(await instagramCaptionShows(page, "profile"), "shown");
    await page.locator('[contenteditable="true"]').fill("🚀 Build skills that make you stand out.\n\nYour next");
    assert.equal(await instagramCaptionShows(page, "🚀 Build skills that make you s"), "shown");
  } finally {
    await browser.close();
  }
});
