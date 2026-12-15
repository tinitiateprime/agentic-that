// What Create keeps per workspace: each business's brand kit and styles, the
// series numbers, and the posts saved to Google Drive (so the posting sheet
// can fill in a row's text when its picture is picked). Logos are kept apart,
// one small document per business.

import { createHash } from "node:crypto";
import path from "node:path";
import { DurableDocumentStore } from "../../../lib/durable-document-store.ts";

const DOCUMENT_PREFIX = "platform.studio.v1";
const LOGO_PREFIX = "platform.studio-logo.v1";
/** Saved posts remembered for the sheet (the oldest are forgotten first). */
const MAX_SAVED = 3000;
const MAX_RECENT = 24;
const stores = new Map();

function dataDirectory() {
  return process.env.STUDIO_DATA_DIR?.trim() || path.join(process.cwd(), "data", "studio");
}

const hash = (value) => createHash("sha256").update(value).digest("hex");

export function emptyStudioDocument() {
  return { version: 1, brands: {}, styles: {}, series: {}, saved: {}, recent: {} };
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function coerceStudioDocument(value) {
  const document = plainObject(value);
  return {
    version: 1,
    brands: plainObject(document.brands),
    styles: Object.fromEntries(Object.entries(plainObject(document.styles)).map(([key, list]) => [key, Array.isArray(list) ? list : []])),
    series: plainObject(document.series),
    saved: plainObject(document.saved),
    recent: Object.fromEntries(Object.entries(plainObject(document.recent)).map(([key, list]) => [key, Array.isArray(list) ? list : []])),
  };
}

export function studioStore(workspaceId) {
  if (!workspaceId) throw Object.assign(new Error("A workspace is required."), { status: 400 });
  const key = `doc:${workspaceId}`;
  if (!stores.has(key)) {
    const file = path.join(dataDirectory(), `${hash(workspaceId)}.json`);
    stores.set(key, new DurableDocumentStore(`${DOCUMENT_PREFIX}/${workspaceId}`, file, emptyStudioDocument, coerceStudioDocument));
  }
  return stores.get(key);
}

const emptyLogo = () => ({ version: "", mimeType: "", data: "", width: 0, height: 0 });
const coerceLogo = (value) => ({ ...emptyLogo(), ...plainObject(value) });

export function logoStore(workspaceId, businessId) {
  const key = `logo:${workspaceId}:${businessId}`;
  if (!stores.has(key)) {
    const file = path.join(dataDirectory(), "logos", `${hash(`${workspaceId}/${businessId}`)}.json`);
    stores.set(key, new DurableDocumentStore(`${LOGO_PREFIX}/${workspaceId}/${businessId}`, file, emptyLogo, coerceLogo));
  }
  return stores.get(key);
}

/** Remembers posts saved to Drive, keyed by the picture's (or video's) Drive file id. */
export async function rememberSaved(workspaceId, businessId, records) {
  await studioStore(workspaceId).mutate((document) => {
    for (const record of records) document.saved[record.fileId] = record;
    const ids = Object.keys(document.saved);
    if (ids.length > MAX_SAVED) {
      ids.sort((a, b) => String(document.saved[a].createdAt).localeCompare(String(document.saved[b].createdAt)));
      for (const id of ids.slice(0, ids.length - MAX_SAVED)) delete document.saved[id];
    }
    const recent = [
      ...records.map((record) => ({ fileId: record.fileId, name: record.name, by: record.by, kind: record.kind, video: Boolean(record.video), url: record.url || "", createdAt: record.createdAt })),
      ...(document.recent[businessId] || []),
    ];
    document.recent[businessId] = recent.slice(0, MAX_RECENT);
  });
}

/** The saved posts, found by their file name (as the sheet's Media column writes it) and by Drive id. */
export async function savedPostsLookup(workspaceId) {
  const document = await studioStore(workspaceId).read();
  const byName = new Map();
  const byId = new Map();
  for (const record of Object.values(document.saved)) {
    if (!record?.fileId) continue;
    byId.set(record.fileId, record);
    const name = String(record.name || "").toLowerCase();
    const known = byName.get(name);
    if (!known || String(record.createdAt) > String(known.createdAt)) byName.set(name, record);
  }
  return { byName, byId };
}

/** New words for a saved post (its .txt was edited in Drive). */
export async function updateSavedWords(workspaceId, fileId, change) {
  await studioStore(workspaceId).mutate((document) => {
    if (document.saved[fileId]) document.saved[fileId] = { ...document.saved[fileId], ...change };
  });
}
