// Uploads a photo or video for one persona straight to private storage, in
// parts: the website asks /api/personas/<persona>/uploads for each batch's
// signed upload links, sends the parts, and confirms them. Works for the
// company and for the person with their own login. Returns the staged upload
// id, which /media (new posts) or /rows/<row>/picture (one post) then uses.

const BATCH_PARTS = 4;
const RETRIES = 3;

async function post(path, body) {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.message || data.error || "The upload failed. Please try again."), { status: response.status });
  return data;
}

async function retry(step) {
  let lastError;
  for (let attempt = 0; attempt < RETRIES; attempt += 1) {
    try {
      return await step();
    } catch (error) {
      lastError = error;
      // A refusal (not allowed, invalid) won't change on a second try.
      if (error?.status && error.status < 500 && error.status !== 408 && error.status !== 429) throw error;
      await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
    }
  }
  throw lastError;
}

function putPart(signedUrl, body, mimeType, onLoaded) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(signedUrl);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && local))) throw new Error("invalid");
    } catch {
      reject(new Error("The upload link is invalid."));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url.toString(), true);
    xhr.timeout = 180_000;
    xhr.setRequestHeader("Content-Type", mimeType || "application/octet-stream");
    xhr.setRequestHeader("Cache-Control", "max-age=3600");
    xhr.setRequestHeader("X-Upsert", "true");
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onLoaded(Math.min(event.loaded, body.size)); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onLoaded(body.size);
        resolve();
      } else {
        reject(Object.assign(new Error(`The upload stopped (${xhr.status}). Please try again.`), { status: xhr.status >= 500 ? 503 : 500 }));
      }
    };
    xhr.onerror = () => reject(Object.assign(new Error("The connection dropped during the upload."), { status: 503 }));
    xhr.ontimeout = () => reject(Object.assign(new Error("The upload took too long."), { status: 503 }));
    xhr.send(body);
  });
}

/**
 * @param {string} personaId
 * @param {File} file
 * @param {(percent: number) => void} [onProgress]
 */
export async function uploadPersonaMedia(personaId, file, onProgress) {
  return uploadStagedMedia(`/api/personas/${encodeURIComponent(personaId)}/uploads`, file, onProgress);
}

/**
 * The same upload to any endpoint with /start, /<id>/parts/authorize and
 * /<id>/parts/complete (Personas, the Google Sheet page).
 * @param {string} base
 * @param {File} file
 * @param {(percent: number) => void} [onProgress]
 */
export async function uploadStagedMedia(base, file, onProgress) {
  const session = await post(`${base}/start`, { name: file.name, mimeType: file.type, size: file.size });
  const chunk = Number(session.chunkSize);
  if (!session.id || !Number.isInteger(chunk) || chunk < 1) throw new Error("The upload couldn't start. Please try again.");
  let offset = Number(session.offset) || 0;
  const report = (bytes) => onProgress?.(Math.min(100, Math.round((bytes / file.size) * 100)));
  report(offset);
  while (offset < file.size) {
    const parts = [];
    for (let index = 0; index < BATCH_PARTS; index += 1) {
      const partOffset = offset + index * chunk;
      if (partOffset >= file.size) break;
      parts.push({ index: partOffset / chunk, offset: partOffset, byteSize: Math.min(chunk, file.size - partOffset) });
    }
    const signed = await retry(() => post(`${base}/${encodeURIComponent(session.id)}/parts/authorize`, { parts }));
    const byIndex = new Map((Array.isArray(signed) ? signed : []).map((part) => [part.index, part]));
    const loaded = new Map(parts.map((part) => [part.index, 0]));
    const batchStart = offset;
    await Promise.all(parts.map(async (part) => {
      const link = byIndex.get(part.index);
      if (!link?.signedUrl || link.offset !== part.offset || link.byteSize !== part.byteSize) throw new Error("The upload couldn't be prepared. Please try again.");
      await retry(() => putPart(link.signedUrl, file.slice(part.offset, part.offset + part.byteSize), file.type, (bytes) => {
        loaded.set(part.index, bytes);
        report(batchStart + [...loaded.values()].reduce((total, value) => total + value, 0));
      }));
    }));
    const result = await retry(() => post(`${base}/${encodeURIComponent(session.id)}/parts/complete`, { parts }));
    if (!Number.isInteger(result.offset) || result.offset <= offset) throw new Error("The upload couldn't be confirmed. Please try again.");
    offset = result.offset;
    report(offset);
  }
  return session.id;
}
