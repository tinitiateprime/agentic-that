import assert from "node:assert/strict";
import test from "node:test";
import { rankImageModels } from "./gemini-images.js";

test("the newest stable flash image model is preferred", () => {
  const ranked = rankImageModels([
    "gemini-3.6-flash", "imagen-4.0-generate", "gemini-2.5-flash-image", "gemini-3-pro-image-preview",
    "gemini-3.1-flash-image", "gemini-3.2-flash-image-preview", "text-embedding-005",
  ]);
  assert.deepEqual(ranked, ["gemini-3.1-flash-image", "gemini-2.5-flash-image", "gemini-3.2-flash-image-preview", "gemini-3-pro-image-preview"]);
});
