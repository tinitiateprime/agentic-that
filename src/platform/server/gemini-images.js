// Gemini pictures for personas, with the server's GEMINI_API_KEY. A picture
// can be given a reference photo, so the same face shows in every photo.
// Images made through the API carry Google's invisible SynthID mark only.
//
// The model: GEMINI_IMAGE_MODEL, or the best image model the key can use.

const API = "https://generativelanguage.googleapis.com/v1beta";
const FALLBACK_MODEL = "gemini-2.5-flash-image";

export class GeminiImageError extends Error {
  constructor(message, status = 502, { retry = false } = {}) {
    super(message);
    this.status = status;
    this.retry = retry;
  }
}

function apiKey() {
  return String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
}

export function geminiImagesConfigured() {
  return Boolean(apiKey());
}

let chosenModel = null;

/** Newest stable "flash" image model first; previews and "pro" after. */
export function rankImageModels(names) {
  const version = (name) => Number(String(name).match(/gemini-(\d+(?:\.\d+)?)/)?.[1] || 0);
  return names
    .filter((name) => /image/i.test(name) && !/imagen|embedding|tts|live|audio/i.test(name))
    .sort((a, b) => (Number(/preview|exp/i.test(a)) - Number(/preview|exp/i.test(b)))
      || (Number(!/flash/i.test(a)) - Number(!/flash/i.test(b)))
      || (version(b) - version(a))
      || a.localeCompare(b));
}

async function imageModel(key) {
  const configured = String(process.env.GEMINI_IMAGE_MODEL || "").trim();
  if (configured) return configured;
  if (chosenModel) return chosenModel;
  try {
    const response = await fetch(`${API}/models?pageSize=1000`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(10_000) });
    const data = await response.json().catch(() => ({}));
    const names = (data.models || [])
      .filter((model) => (model.supportedGenerationMethods || []).includes("generateContent"))
      .map((model) => String(model.name || "").replace(/^models\//, ""));
    chosenModel = rankImageModels(names)[0] || FALLBACK_MODEL;
  } catch {
    return FALLBACK_MODEL;
  }
  return chosenModel;
}

async function request(key, model, body) {
  try {
    return await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(50_000),
    });
  } catch {
    throw new GeminiImageError("Gemini took too long to make a picture. Trying again.", 503, { retry: true });
  }
}

/**
 * One picture. `reference` ({ bytes, mimeType }) is a photo of the person to
 * keep. Returns { bytes, mimeType }.
 */
export async function generateImage({ prompt, aspectRatio = "1:1", reference = null }) {
  const key = apiKey();
  if (!key) throw new GeminiImageError("Add GEMINI_API_KEY to the server to make pictures with Gemini.", 503);
  const model = await imageModel(key);
  const parts = [
    ...(reference ? [{ inlineData: { mimeType: reference.mimeType || "image/jpeg", data: Buffer.from(reference.bytes).toString("base64") } }] : []),
    { text: prompt },
  ];
  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio } },
  };
  let response = await request(key, model, body);
  // An older model that doesn't know the picture shape: ask without it.
  if (response.status === 400) {
    delete body.generationConfig.imageConfig;
    response = await request(key, model, body);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = String(data?.error?.message || "").slice(0, 200);
    if (response.status === 429) throw new GeminiImageError(`Gemini's picture limit was reached for now${reason ? ` (${reason})` : ""}. Trying again shortly.`, 429, { retry: true });
    if (response.status >= 500) throw new GeminiImageError("Gemini is busy. Trying again shortly.", 503, { retry: true });
    if (response.status === 401 || response.status === 403) throw new GeminiImageError(`Gemini refused the key for pictures${reason ? `: ${reason}` : ""}.`, 403);
    if (response.status === 404) {
      chosenModel = null;
      throw new GeminiImageError(`The Gemini picture model "${model}" isn't available to this key. Set GEMINI_IMAGE_MODEL to one it can use.`, 404);
    }
    throw new GeminiImageError(`Gemini couldn't make the picture${reason ? `: ${reason}` : ""}.`, 400);
  }
  const candidate = data?.candidates?.[0];
  const image = (candidate?.content?.parts || []).map((part) => part.inlineData || part.inline_data).find((inline) => inline?.data);
  if (!image) {
    const blocked = /SAFETY|PROHIBITED|BLOCK|IMAGE_OTHER/i.test(`${candidate?.finishReason || ""} ${data?.promptFeedback?.blockReason || ""}`);
    throw new GeminiImageError(blocked ? "Gemini didn't allow this picture." : "Gemini answered without a picture.", 422, { retry: !blocked });
  }
  return { bytes: Buffer.from(image.data, "base64"), mimeType: image.mimeType || image.mime_type || "image/png" };
}

/** A smaller JPEG for storing and showing (Gemini sends PNG). */
export async function asJpeg(picture) {
  try {
    const { default: sharp } = await import("sharp");
    const bytes = await sharp(picture.bytes).rotate().jpeg({ quality: 90, mozjpeg: true }).toBuffer();
    return { bytes, mimeType: "image/jpeg" };
  } catch {
    return picture;
  }
}
