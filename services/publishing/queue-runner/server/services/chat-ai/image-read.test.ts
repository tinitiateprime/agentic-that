import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { detectedExternalBrowserExecutablePath } from "../../engines/external-browser/index.js";
import { readPageImage } from "./chat-ai.js";

const executablePath = detectedExternalBrowserExecutablePath();

test("a picture whose link can't be fetched (as in Gemini) is still read at full size", { skip: !executablePath && "No Chrome or Edge here" }, async () => {
  const browser = await chromium.launch({ executablePath: executablePath!, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent("<body></body>");
    const src = await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 1000;
      const context = canvas.getContext("2d")!;
      for (let index = 0; index < 3000; index += 1) {
        context.fillStyle = `hsl(${index % 360}, 70%, 50%)`;
        context.fillRect((index * 37) % 800, (index * 91) % 1000, 9, 9);
      }
      const blob: Blob = await new Promise((resolve) => canvas.toBlob((value) => resolve(value!), "image/png"));
      const url = URL.createObjectURL(blob);
      const image = document.createElement("img");
      image.src = url;
      document.body.append(image);
      await image.decode();
      URL.revokeObjectURL(url);
      return url;
    });
    const picture = await readPageImage(page, src);
    assert.equal(picture.mimeType, "image/png");
    assert.ok(picture.bytes.length > 10_000);
    assert.equal(picture.bytes.readUInt32BE(16), 800, "full width");
    assert.equal(picture.bytes.readUInt32BE(20), 1000, "full height");
  } finally {
    await browser.close();
  }
});
