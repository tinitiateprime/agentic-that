"use client";

// Create in the browser: photos made smaller before sending, frames taken
// from a video (so the AI can see it without uploading it), a video sent
// straight to Google Drive, and a design drawn by the server.

const API = "/api/businesses";

export async function studioApi(businessId, path = "", { method = "GET", body } = {}) {
  const response = await fetch(`${API}/${encodeURIComponent(businessId)}/studio${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || "Something went wrong. Try again.");
  return payload;
}

/** One design as a picture (an object URL to show; revoke it when replaced). */
export async function renderDesignUrl(businessId, spec, photo = "", signal) {
  const response = await fetch(`${API}/${encodeURIComponent(businessId)}/studio/render`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ spec, photo: spec.photo ? photo : "" }),
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.message || "The design couldn't be drawn.");
  }
  return URL.createObjectURL(await response.blob());
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("That picture couldn't be opened. Use a JPG, PNG or WebP (iPhone HEIC photos: save as JPG first)."));
    image.src = src;
  });
}

function drawScaled(source, width, height, max) {
  const scale = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** A photo as a JPEG data URL, at most `max` px on its longest side. */
export async function photoDataUrl(file, max = 1400, type = "image/jpeg") {
  if (/\.hei[cf]$/i.test(file.name) || /hei[cf]/i.test(file.type)) throw new Error("iPhone HEIC photos can't be used. Save it as JPG first.");
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    return drawScaled(image, image.naturalWidth, image.naturalHeight, max).toDataURL(type, 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A logo as PNG (keeps see-through parts), at most 1200 px. */
export function logoDataUrl(file) {
  return photoDataUrl(file, 1200, "image/png");
}

/** Four frames of a video (for the AI) and a cover frame (for the design), as JPEG data URLs. */
export async function videoFrames(file) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error("That video couldn't be opened here. Use an MP4, MOV or WebM."));
    });
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const seek = (time) => new Promise((resolve) => {
      video.onseeked = resolve;
      video.currentTime = Math.min(Math.max(0, time), Math.max(0, duration - 0.1));
    });
    const frames = [];
    let cover = "";
    for (const at of [0.12, 0.35, 0.6, 0.85]) {
      await seek(duration * at);
      const canvas = drawScaled(video, video.videoWidth, video.videoHeight, 768);
      frames.push(canvas.toDataURL("image/jpeg", 0.8));
      if (at === 0.35) cover = drawScaled(video, video.videoWidth, video.videoHeight, 1400).toDataURL("image/jpeg", 0.86);
    }
    return { frames, cover, duration };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Sends a video straight into Drive (a resumable upload with the server's short-lived token). */
export async function uploadVideoToDrive({ token, folderId, fileName }, file, onProgress) {
  const start = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": file.type || "video/mp4",
      "x-upload-content-length": String(file.size),
    },
    body: JSON.stringify({ name: fileName, parents: [folderId] }),
  });
  const location = start.headers.get("location");
  if (!start.ok || !location) throw new Error("Google Drive didn't accept the video. Try again.");
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", location, true);
    xhr.setRequestHeader("content-type", file.type || "video/mp4");
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100)); };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(`The video didn't finish uploading (${xhr.status}). Try again.`));
      try { resolve(JSON.parse(xhr.responseText || "{}").id || ""); } catch { resolve(""); }
    };
    xhr.onerror = () => reject(new Error("The connection dropped while uploading the video."));
    xhr.send(file);
  });
}

/** A file picked by a drop or the file box. */
export function fileKind(file) {
  if (!file) return "";
  if (/^video\//.test(file.type) || /\.(mp4|mov|webm)$/i.test(file.name)) return "video";
  if (/^image\//.test(file.type) || /\.(jpe?g|png|webp|hei[cf])$/i.test(file.name)) return "photo";
  return "";
}
