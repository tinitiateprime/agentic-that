// Higgsfield: realistic photos of a persona. Soul V2 makes the pictures; a
// Soul ID ("character") trained on the chosen face keeps the same person in
// every later photo. Requests are queued at Higgsfield and checked later.
//
// Key: HIGGSFIELD_API_KEY, or HIGGSFIELD_API_KEY_ID + HIGGSFIELD_API_KEY_SECRET (console.higgsfield.ai).

const BASE = "https://api.higgsfield.ai";
const SOUL = "/higgsfield-ai/soul/v2/standard";

export class HiggsfieldError extends Error {
  constructor(message, status = 502, retryAfterMs = 0) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function credentials() {
  const id = String(process.env.HIGGSFIELD_API_KEY_ID || "").trim();
  const secret = String(process.env.HIGGSFIELD_API_KEY_SECRET || "").trim();
  // Or one value: the key as Higgsfield shows it ("id:secret", or a single key).
  // Pasted with quotes, spaces or a line break: only the key itself counts.
  const single = String(process.env.HIGGSFIELD_API_KEY || "").replace(/[\s"'`]+/g, "");
  if (id && secret) return `${id}:${secret}`;
  return single;
}

export function higgsfieldConfigured() {
  return Boolean(credentials());
}

async function call(path, { method = "GET", body, idempotencyKey, timeout = 25_000 } = {}) {
  const key = credentials();
  if (!key) throw new HiggsfieldError("Add the Higgsfield API key (HIGGSFIELD_API_KEY) to the server first.", 503);
  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        authorization: `Key ${key}`,
        accept: "application/json",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new HiggsfieldError("Higgsfield didn't answer in time. Trying again shortly.", 503);
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  const found = data?.detail?.message || data?.detail || data?.message || data?.error || "";
  const reason = (typeof found === "string" ? found : JSON.stringify(found)).slice(0, 200);
  // Higgsfield's own words, so a refusal can be understood.
  const said = reason ? ` Higgsfield said: “${reason}” (${response.status}).` : ` (Higgsfield answered ${response.status}.)`;
  if (response.status === 402 || /credit|balance|insufficient|payment|subscription|plan/i.test(reason)) {
    throw new HiggsfieldError(`The Higgsfield account has no API credits for this.${said}`, 402);
  }
  if (response.status === 401 || response.status === 403) {
    throw new HiggsfieldError(`Higgsfield refused the API key. It needs the key ID and the secret together, as ID:SECRET.${said}`, 401);
  }
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after"));
    throw new HiggsfieldError("Higgsfield is busy with other pictures. Trying again shortly.", 429, Number.isFinite(seconds) ? seconds * 1000 : 30_000);
  }
  if (response.status >= 500) throw new HiggsfieldError("Higgsfield is having trouble. Trying again shortly.", 503);
  throw new HiggsfieldError(`Higgsfield couldn't do that${reason && typeof reason === "string" ? `: ${reason}` : ""}.`, 400);
}

/** Queues Soul V2 pictures. Returns the request id. */
export async function generateImages({ prompt, aspectRatio = "1:1", batchSize = 1, referenceId = "", referenceStrength = 0.9, seed, idempotencyKey }) {
  const body = {
    prompt: String(prompt).slice(0, 2000),
    aspect_ratio: aspectRatio,
    resolution: "1080p",
    batch_size: batchSize === 4 ? 4 : 1,
    enhance_prompt: false,
  };
  if (referenceId) {
    body.custom_reference_id = referenceId;
    body.custom_reference_strength = referenceStrength;
  }
  if (Number.isInteger(seed) && seed >= 1 && seed <= 1_000_000) body.seed = seed;
  const data = await call(SOUL, { method: "POST", body, idempotencyKey });
  if (!data?.request_id) throw new HiggsfieldError("Higgsfield didn't accept the picture request.", 502);
  return data.request_id;
}

const DONE = new Set(["completed", "failed", "nsfw", "canceled", "cancelled"]);

/** Where a picture request is: { status, images: [url], done }. */
export async function imageStatus(requestId) {
  const data = await call(`/requests/${encodeURIComponent(requestId)}/status`);
  const status = String(data?.status || "queued").toLowerCase();
  const images = (Array.isArray(data?.images) ? data.images : [])
    .map((image) => (typeof image === "string" ? image : image?.url))
    .filter((url) => typeof url === "string" && url.startsWith("https://"));
  return { status, images, done: DONE.has(status) };
}

/** Starts training a Soul ID on one or more face pictures. Returns its id. */
export async function createCharacter({ name, imageUrls }) {
  const data = await call("/v1/custom-references", {
    method: "POST",
    body: {
      name: String(name).slice(0, 80),
      model_version: "v2",
      input_images: imageUrls.map((url) => ({ type: "image_url", image_url: url })),
    },
    timeout: 40_000,
  });
  const id = data?.id || data?.custom_reference_id || data?.reference_id;
  if (!id) throw new HiggsfieldError("Higgsfield didn't start learning the face.", 502);
  return String(id);
}

/** { status: not_ready | queued | in_progress | completed | failed, done } */
export async function characterStatus(id) {
  const data = await call(`/v1/custom-references/${encodeURIComponent(id)}`);
  const status = String(data?.status || "queued").toLowerCase();
  return { status, done: status === "completed" || status === "failed" };
}

/** Downloads a finished picture (Higgsfield keeps them for 7 days). */
export async function downloadImage(url) {
  if (!/^https:\/\//.test(String(url))) throw new HiggsfieldError("That picture address isn't valid.", 400);
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new HiggsfieldError("A picture couldn't be downloaded from Higgsfield. Try again.", 503);
  }
  if (!response.ok) throw new HiggsfieldError("A picture is no longer at Higgsfield (they keep them 7 days). Make the photos again.", 410);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 25 * 1024 * 1024) throw new HiggsfieldError("A picture from Higgsfield was too big.", 502);
  const type = String(response.headers.get("content-type") || "").split(";")[0].trim();
  const mimeType = /^image\/(png|jpeg|webp)$/.test(type) ? type : "image/jpeg";
  return { bytes, mimeType, extension: mimeType === "image/png" ? ".png" : mimeType === "image/webp" ? ".webp" : ".jpg" };
}
