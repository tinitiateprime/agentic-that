import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { detectedExternalBrowserExecutablePath } from "./engines/external-browser/index.js";
import { mediaIsMarkedAsAi, saysMadeWithAi } from "./services/publishers/ai-media.js";
import { turnOnFacebookAiLabel } from "./services/publishers/facebook.js";

const executablePath = detectedExternalBrowserExecutablePath();

test("media made with AI is recognised from its Content Credentials", () => {
  assert.equal(saysMadeWithAi("…digitalSourceType http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia…"), true);
  assert.equal(saysMadeWithAi("compositeWithTrainedAlgorithmicMedia"), true);
  assert.equal(saysMadeWithAi("digitalCapture c2pa jumb"), false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-media-"));
  try {
    const marked = path.join(dir, "gemini.png");
    fs.writeFileSync(marked, Buffer.concat([Buffer.from("\x89PNG c2pa "), Buffer.from("trainedAlgorithmicMedia"), Buffer.alloc(1024)]));
    const plain = path.join(dir, "photo.png");
    fs.writeFileSync(plain, Buffer.concat([Buffer.from("\x89PNG "), Buffer.alloc(1024)]));
    // A note at the end of a big file (as some videos keep it).
    const tail = path.join(dir, "video.mp4");
    fs.writeFileSync(tail, Buffer.concat([Buffer.alloc(9 * 1024 * 1024), Buffer.from("trainedAlgorithmicMedia")]));
    assert.equal(mediaIsMarkedAsAi(marked), true);
    assert.equal(mediaIsMarkedAsAi(plain), false);
    assert.equal(mediaIsMarkedAsAi(tail), true);
    assert.equal(mediaIsMarkedAsAi(path.join(dir, "missing.png")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const composer = (row: string) => `<div role="dialog"><h2>Create post</h2><div contenteditable="true" role="textbox"></div>
  <div><span>Share to story</span><input type="checkbox" role="switch" aria-label="Share to story" aria-checked="false"></div>
  ${row}<div role="button">Post</div></div>`;

for (const [name, row] of [
  ["a named switch", `<div><span>Add AI label</span><input type="checkbox" role="switch" aria-label="Add AI label" aria-checked="false" onclick="this.setAttribute('aria-checked', String(this.getAttribute('aria-checked') !== 'true'))"></div>`],
  ["an unnamed switch in the AI label row", `<div><div><span>Add AI label</span><span>We require you to label certain realistic content that's made with AI.</span></div><div role="switch" aria-checked="false" style="width:40px;height:20px;background:#ccc" onclick="this.setAttribute('aria-checked','true')"></div></div>`],
] as const) {
  test(`Facebook's AI label is turned on: ${name}`, { skip: !executablePath }, async () => {
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent(composer(row));
      assert.equal(await turnOnFacebookAiLabel(page), true);
      assert.equal(await page.locator('[aria-label="Share to story"]').getAttribute("aria-checked"), "false");
      // Already on: left alone.
      assert.equal(await turnOnFacebookAiLabel(page), true);
    } finally {
      await browser.close();
    }
  });
}

test("no AI label switch: nothing is clicked", { skip: !executablePath }, async () => {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(composer(""));
    assert.equal(await turnOnFacebookAiLabel(page), false);
    assert.equal(await page.locator('[aria-label="Share to story"]').getAttribute("aria-checked"), "false");
  } finally {
    await browser.close();
  }
});
