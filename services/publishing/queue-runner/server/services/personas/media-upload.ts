// Stores a file from this computer with AgenticThat for a persona: a picture
// card, an AI picture, or a photo or video dropped into its media folder. Each
// part goes straight to storage with a signed link (as the website uploads do),
// so large videos never pass through the website.

import fsp from "node:fs/promises";
import { mediaMimeType } from "../../../shared/personas.js";

export type PersonaRequest = <T>(method: "GET" | "POST", path: string, body?: unknown) => Promise<T>;

type Session = { id: string; offset: number; chunkSize: number; fileName: string };
type SignedPart = { index: number; offset: number; byteSize: number; signedUrl: string };

export type StoredMedia = { fileName: string; persona: unknown };

export type StoreOptions = {
  personaId: string;
  /** The file's name as people see it (e.g. "Campus Drive.jpg"). */
  name: string;
  size: number;
  /** Reads part of the file (large videos are never held in memory whole). */
  read: (offset: number, length: number) => Promise<Buffer>;
  /** What to do with it: put it on a post (`rowId`), or make new posts from it (`rows: "new"`). */
  finish: { rowId?: string; rows?: "new"; source: "card" | "ai" | "folder"; sha256?: string; durationSeconds?: number };
};

async function putPart(fetchImpl: typeof fetch, part: SignedPart, body: Buffer, mimeType: string) {
  const url = new URL(part.signedUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && local))) {
    throw new Error("The storage link for the upload is invalid.");
  }
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetchImpl(url.toString(), {
        method: "PUT",
        headers: { "Content-Type": mimeType || "application/octet-stream", "Cache-Control": "max-age=3600", "X-Upsert": "true" },
        body,
      });
      if (response.ok) return;
      lastError = new Error(`Storage answered ${response.status}.`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
  }
  throw lastError instanceof Error ? lastError : new Error("The upload didn't reach storage.");
}

/** Stores the file and answers with its stored name and the persona as it is now. */
export async function storePersonaMedia(request: PersonaRequest, options: StoreOptions, fetchImpl: typeof fetch = fetch): Promise<StoredMedia> {
  const { personaId, name, size, read, finish } = options;
  const mimeType = mediaMimeType(name) || "application/octet-stream";
  const base = `companion/${encodeURIComponent(personaId)}/media`;
  const session = await request<Session>("POST", `${base}/start`, { name, mimeType, size });
  for (let offset = session.offset; offset < size; offset += session.chunkSize) {
    const part = { index: Math.floor(offset / session.chunkSize), offset, byteSize: Math.min(session.chunkSize, size - offset) };
    const [signed] = await request<SignedPart[]>("POST", `${base}/${encodeURIComponent(session.id)}/parts/authorize`, { parts: [part] });
    if (!signed?.signedUrl || signed.offset !== part.offset || signed.byteSize !== part.byteSize) throw new Error("AgenticThat returned an invalid upload link.");
    await putPart(fetchImpl, signed, await read(part.offset, part.byteSize), mimeType);
    await request("POST", `${base}/${encodeURIComponent(session.id)}/parts/complete`, { parts: [part] });
  }
  return request<StoredMedia>("POST", `${base}/${encodeURIComponent(session.id)}/finish`, finish);
}

export function storePersonaBytes(request: PersonaRequest, options: Omit<StoreOptions, "size" | "read"> & { bytes: Buffer }, fetchImpl: typeof fetch = fetch) {
  const { bytes, ...rest } = options;
  return storePersonaMedia(request, { ...rest, size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) }, fetchImpl);
}

export async function storePersonaFile(request: PersonaRequest, options: Omit<StoreOptions, "size" | "read"> & { file: string }, fetchImpl: typeof fetch = fetch) {
  const { file, ...rest } = options;
  const handle = await fsp.open(file, "r");
  try {
    const { size } = await handle.stat();
    return await storePersonaMedia(request, {
      ...rest,
      size,
      read: async (offset, length) => {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        if (bytesRead !== length) throw new Error("The file changed while it was being stored.");
        return buffer;
      },
    }, fetchImpl);
  } finally {
    await handle.close();
  }
}
