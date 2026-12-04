// Making a persona from a role, per workspace: the AI writes the profile,
// Higgsfield makes faces to pick from and then four photos of that same
// person, and on Save the photos and a profile.txt go into the company's
// Google Drive (AgenticThat – <company>/Personas/<name>/) and the persona is
// created. Drafts are advanced by the page asking how they're doing.

import { createHash } from "node:crypto";
import path from "node:path";
import { DurableDocumentStore } from "../../../lib/durable-document-store.ts";
import {
  DRAFT_KEEP_MS,
  draftView,
  editProfile,
  FACE_COUNT,
  facePrompt,
  LEARN_LIMIT_MS,
  MAX_DRAFTS,
  newDraft,
  PHOTO_COUNT,
  photoPrompt,
  profilePrompt,
  profileProblems,
  profileText,
  ProfileInputError,
  readProfile,
  savedProfile,
  skillOfProfile,
  cleanBio,
  bioProblem,
} from "../personas/persona-profile-model.js";
import { DEFAULT_CADENCE } from "../../../services/publishing/queue-runner/shared/personas.js";
import * as higgsfield from "./higgsfield-api.js";
import { companyDriveFile, companyDriveStatus, saveToCompanyDrive } from "./publishing-sheet-store.js";
import { attachPersonaProfile, createPersona, personaLooks } from "./personas-store.js";

const DOCUMENT_PREFIX = "platform.persona-profiles.v1";
/** The page asks every few seconds; Higgsfield is asked at most this often per draft. */
const CHECK_EVERY_MS = 3_000;

const stores = new Map();
const queues = new Map();
const lastChecked = new Map();

let deps = {
  writeProfile: geminiJson,
  images: higgsfield,
  drive: { status: companyDriveStatus, save: saveToCompanyDrive, file: companyDriveFile },
  personas: { create: createPersona, attach: attachPersonaProfile, looks: personaLooks },
};
let clock = () => Date.now();

export const profileTestHooks = {
  use(fakes = {}, now) {
    deps = { ...deps, ...fakes };
    if (now) clock = now;
    stores.clear();
    lastChecked.clear();
  },
};

function emptyDocument() {
  return { version: 1, drafts: [] };
}

function coerceDocument(value) {
  return { version: 1, drafts: Array.isArray(value?.drafts) ? value.drafts.filter((draft) => draft && typeof draft.id === "string" && draft.profile) : [] };
}

function storeFor(workspaceId) {
  if (!workspaceId) throw new ProfileInputError("A workspace is required.");
  if (!stores.has(workspaceId)) {
    const directory = process.env.PERSONA_PROFILES_DATA_DIR?.trim() || path.join(process.cwd(), "data", "persona-profiles");
    const file = path.join(directory, `${createHash("sha256").update(workspaceId).digest("hex")}.json`);
    stores.set(workspaceId, new DurableDocumentStore(`${DOCUMENT_PREFIX}/${workspaceId}`, file, emptyDocument, coerceDocument));
  }
  return stores.get(workspaceId);
}

/** One change at a time per workspace on this server. */
function serialized(workspaceId, operation) {
  const pending = (queues.get(workspaceId) || Promise.resolve()).then(operation);
  queues.set(workspaceId, pending.catch(() => undefined));
  return pending;
}

const iso = (timestamp) => new Date(timestamp).toISOString();
const message = (error, fallback) => (error instanceof Error && error.message ? error.message : fallback);

function findDraft(document, draftId) {
  const draft = document.drafts.find((item) => item.id === draftId);
  if (!draft) throw new ProfileInputError("This persona draft is gone. Start again.", 404);
  return draft;
}

async function changeDraft(workspaceId, draftId, change) {
  let result;
  await storeFor(workspaceId).mutate((document) => {
    const draft = findDraft(document, draftId);
    result = change(draft);
    draft.updatedAt = iso(clock());
  });
  return result;
}

// ---------------------------------------------------------------------------
// The AI that writes the profile: Gemini, with the server's key.

export function profileAiConfigured() {
  return Boolean(String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim());
}

async function geminiJson(prompt) {
  const apiKey = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey) throw new ProfileInputError("Add GEMINI_API_KEY to the server so the AI can write the persona.", 503);
  const model = String(process.env.GEMINI_MODEL || "gemini-3.6-flash").trim();
  let response;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 1 },
      }),
      signal: AbortSignal.timeout(Math.max(5_000, Math.min(Number(process.env.GEMINI_TIMEOUT_MS) || 22_000, 22_000))),
    });
  } catch {
    throw new ProfileInputError("The AI took too long to write the persona. Try again.", 503);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 429) throw new ProfileInputError("The AI is busy (Gemini's limit was reached). Try again in a minute.", 429);
    if (response.status === 401 || response.status === 403) throw new ProfileInputError("The Gemini API key was refused.", 503);
    throw new ProfileInputError("The AI couldn't write the persona. Try again.", 502);
  }
  const reply = (payload?.candidates?.[0]?.content?.parts || []).map((part) => part?.text || "").join("").trim();
  try {
    return JSON.parse(reply.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
}

/** The other personas (saved and being made) this one must not look like. */
async function othersOf(workspaceId, exceptDraftId = "") {
  const [saved, document] = await Promise.all([deps.personas.looks(workspaceId), storeFor(workspaceId).read()]);
  const drafts = document.drafts.filter((draft) => draft.id !== exceptDraftId).map((draft) => ({ name: draft.profile.name, look: draft.profile.look }));
  return [...saved, ...drafts];
}

async function writeProfile(workspaceId, description, exceptDraftId) {
  const others = await othersOf(workspaceId, exceptDraftId);
  let problems = [];
  let best = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const read = readProfile(await deps.writeProfile(profilePrompt(description, others, problems)));
    problems = [...read.problems, ...profileProblems(read.profile, others)];
    best = read.profile;
    if (!problems.length) break;
  }
  // Still something wrong after a second try: keep it usable rather than fail.
  if (bioProblem(best.bio) || best.bio.length > 160) best.bio = cleanBio(best.bio);
  if (!best.name) throw new ProfileInputError("The AI couldn't write this persona. Describe the role a little differently and try again.", 502);
  if (best.scenes.length < PHOTO_COUNT) {
    const fallback = ["at work, mid-conversation", "relaxing at home", "walking outside on a sunny day", "at a café with a coffee"];
    best.scenes = [...best.scenes, ...fallback].slice(0, PHOTO_COUNT);
  }
  return best;
}

async function requestFaces(draft) {
  return deps.images.generateImages({
    prompt: facePrompt(draft.profile.look),
    aspectRatio: "1:1",
    batchSize: FACE_COUNT,
    idempotencyKey: `${draft.id}:faces:${draft.faces.round}`,
  });
}

// ---------------------------------------------------------------------------
// The website

export async function profileOverview(workspaceId) {
  const [document, drive] = await Promise.all([storeFor(workspaceId).read(), deps.drive.status(workspaceId)]);
  return {
    ready: { ai: profileAiConfigured(), images: deps.images.higgsfieldConfigured(), drive: drive.ready, driveReason: drive.reason },
    drafts: document.drafts.map(draftView),
  };
}

/** Starts a persona from one line about its role. */
export async function startProfile(principal, { description }) {
  const role = String(description || "").trim();
  if (role.length < 3) throw new ProfileInputError("Describe the persona's role, e.g. “fitness coach for busy working women”.");
  if (!deps.images.higgsfieldConfigured()) throw new ProfileInputError("Add the Higgsfield API key to the server first (HIGGSFIELD_API_KEY_ID and HIGGSFIELD_API_KEY_SECRET).", 503);
  const workspaceId = principal.workspaceId;
  const profile = await writeProfile(workspaceId, role, "");
  const draft = newDraft({ description: role, profile, userId: principal.userId, now: clock() });
  draft.faces.requestId = await requestFaces(draft);
  await serialized(workspaceId, () => storeFor(workspaceId).mutate((document) => {
    const now = clock();
    document.drafts = document.drafts.filter((item) => now - Date.parse(item.createdAt) < DRAFT_KEEP_MS).slice(-(MAX_DRAFTS - 1));
    document.drafts.push(draft);
  }));
  return draftView(draft);
}

/** Moves a draft on: picks up finished faces, a learned face, finished photos. */
export async function profileDraft(workspaceId, draftId) {
  const draft = findDraft(await storeFor(workspaceId).read(), draftId);
  if (!["faces", "learning", "photos"].includes(draft.stage)) return draftView(draft);
  const key = `${workspaceId}:${draftId}`;
  if (clock() - (lastChecked.get(key) || 0) < CHECK_EVERY_MS) return draftView(draft);
  lastChecked.set(key, clock());
  return serialized(workspaceId, () => advance(workspaceId, draftId));
}

async function advance(workspaceId, draftId) {
  const draft = findDraft(await storeFor(workspaceId).read(), draftId);
  try {
    if (draft.stage === "faces") {
      const status = await deps.images.imageStatus(draft.faces.requestId);
      if (status.done) {
        await changeDraft(workspaceId, draftId, (current) => {
          current.faces.images = status.status === "completed" ? status.images.slice(0, FACE_COUNT) : [];
          current.stage = "pick";
          current.error = current.faces.images.length ? "" : status.status === "nsfw"
            ? "Higgsfield didn't allow those pictures. Ask for new faces."
            : "Higgsfield couldn't make the faces. Ask for new faces.";
        });
      }
    } else if (draft.stage === "learning") {
      const status = await deps.images.characterStatus(draft.character.id);
      const tooLong = clock() - Date.parse(draft.character.startedAt) > LEARN_LIMIT_MS;
      if (status.status === "completed") {
        const round = draft.photos.round + 1;
        const requests = await photoRequests({ ...draft, photos: { ...draft.photos, round } });
        await changeDraft(workspaceId, draftId, (current) => {
          current.stage = "photos";
          current.photos = { round, requests, startedAt: iso(clock()) };
          current.error = "";
        });
      } else if (status.status === "failed" || tooLong) {
        await changeDraft(workspaceId, draftId, (current) => {
          current.stage = "pick";
          current.character = null;
          current.error = "Higgsfield couldn't learn that face. Pick another one, or try again.";
        });
      }
    } else if (draft.stage === "photos") {
      const requests = await Promise.all(draft.photos.requests.map(async (request) => {
        if (request.done) return request;
        const status = await deps.images.imageStatus(request.requestId);
        return status.done ? { ...request, done: true, images: status.status === "completed" ? status.images.slice(0, 1) : [] } : request;
      }));
      await changeDraft(workspaceId, draftId, (current) => {
        current.photos.requests = requests;
        if (requests.every((request) => request.done)) {
          current.stage = "review";
          const made = requests.filter((request) => request.images.length).length;
          current.error = made === 0 ? "Higgsfield couldn't make the photos. Press Make new photos."
            : made < requests.length ? `${requests.length - made} photo${requests.length - made === 1 ? "" : "s"} couldn't be made. Press Make new photos for a fresh set, or save these.` : "";
        }
      });
    }
  } catch (error) {
    // Busy or a network blip: the page asks again in a few seconds.
    if (error?.status === 401 || error?.status === 402 || error?.status === 400) {
      await changeDraft(workspaceId, draftId, (current) => { current.error = message(error, "Higgsfield refused this."); });
    }
  }
  return draftView(findDraft(await storeFor(workspaceId).read(), draftId));
}

async function photoRequests(draft) {
  return Promise.all(draft.profile.scenes.slice(0, PHOTO_COUNT).map(async (scene, index) => ({
    scene,
    requestId: await deps.images.generateImages({
      prompt: photoPrompt(draft.profile.look, scene),
      aspectRatio: "3:4",
      referenceId: draft.character.id,
      referenceStrength: 0.9,
      idempotencyKey: `${draft.id}:photos:${draft.photos.round}:${index}`,
    }),
    done: false,
    images: [],
  })));
}

/** Picks one of the faces; Higgsfield learns it so every photo is this same person. */
export async function chooseFace(principal, draftId, index) {
  const workspaceId = principal.workspaceId;
  return serialized(workspaceId, async () => {
    const draft = findDraft(await storeFor(workspaceId).read(), draftId);
    const choice = Number(index);
    const url = draft.faces.images[choice];
    if (!url) throw new ProfileInputError("Pick one of the faces.");
    if (!["pick", "review"].includes(draft.stage)) throw new ProfileInputError("Wait until the pictures are ready.", 409);
    // The same face again: just make new photos of them.
    if (draft.stage === "review" && draft.faceIndex === choice && draft.character?.id) return makePhotos(workspaceId, draft);
    const characterId = await deps.images.createCharacter({ name: `${draft.profile.name} ${draft.id.slice(-6)}`, imageUrls: [url] });
    await changeDraft(workspaceId, draftId, (current) => {
      current.faceIndex = choice;
      current.character = { id: characterId, startedAt: iso(clock()) };
      current.stage = "learning";
      current.photos = { round: current.photos.round, requests: [] };
      current.error = "";
    });
    return draftView(findDraft(await storeFor(workspaceId).read(), draftId));
  });
}

async function makePhotos(workspaceId, draft) {
  const round = draft.photos.round + 1;
  const requests = await photoRequests({ ...draft, photos: { ...draft.photos, round } });
  await changeDraft(workspaceId, draft.id, (current) => {
    current.stage = "photos";
    current.photos = { round, requests, startedAt: iso(clock()) };
    current.error = "";
  });
  return draftView(findDraft(await storeFor(workspaceId).read(), draft.id));
}

/** Four new photos of the same face. */
export async function redoPhotos(principal, draftId) {
  const workspaceId = principal.workspaceId;
  return serialized(workspaceId, async () => {
    const draft = findDraft(await storeFor(workspaceId).read(), draftId);
    if (draft.stage !== "review" || !draft.character?.id) throw new ProfileInputError("Wait until the photos are ready.", 409);
    return makePhotos(workspaceId, draft);
  });
}

/** Four new faces to pick from (same profile, same look). */
export async function newFaces(principal, draftId) {
  const workspaceId = principal.workspaceId;
  return serialized(workspaceId, async () => {
    const draft = findDraft(await storeFor(workspaceId).read(), draftId);
    if (!["pick", "review"].includes(draft.stage)) throw new ProfileInputError("Wait until the pictures are ready.", 409);
    const next = { ...draft, faces: { ...draft.faces, round: draft.faces.round + 1 } };
    const requestId = await requestFaces(next);
    await changeDraft(workspaceId, draftId, (current) => {
      current.faces = { round: next.faces.round, requestId, images: [] };
      current.faceIndex = null;
      current.character = null;
      current.photos = { round: current.photos.round, requests: [] };
      current.stage = "faces";
      current.error = "";
    });
    return draftView(findDraft(await storeFor(workspaceId).read(), draftId));
  });
}

/** Changes the words: name, bio, about, topics, voice. */
export async function editDraft(principal, draftId, input) {
  const workspaceId = principal.workspaceId;
  return serialized(workspaceId, async () => {
    await changeDraft(workspaceId, draftId, (current) => {
      current.profile = editProfile(current.profile, input);
    });
    return draftView(findDraft(await storeFor(workspaceId).read(), draftId));
  });
}

export async function discardDraft(principal, draftId) {
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    document.drafts = document.drafts.filter((draft) => draft.id !== draftId);
  }));
  return { ok: true };
}

const fileSafe = (name) => String(name).replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "Persona";

/** Saves the photos and profile.txt to Drive, then creates the persona. */
export async function saveDraft(principal, draftId, { timeZone } = {}) {
  const workspaceId = principal.workspaceId;
  return serialized(workspaceId, async () => {
    const draft = findDraft(await storeFor(workspaceId).read(), draftId);
    if (draft.stage !== "review") throw new ProfileInputError("Wait until the photos are ready.", 409);
    const face = draft.faces.images[draft.faceIndex];
    const photos = draft.photos.requests.map((request) => request.images[0]).filter(Boolean);
    if (!face) throw new ProfileInputError("Pick a face first.");
    const others = await deps.personas.looks(workspaceId);
    if (others.some((other) => other.name.toLowerCase() === draft.profile.name.toLowerCase())) {
      throw new ProfileInputError(`There's already a persona called ${draft.profile.name}. Change the name first.`, 409);
    }
    const drive = await deps.drive.status(workspaceId);
    if (!drive.ready) throw new ProfileInputError(drive.reason, 409);

    const name = fileSafe(draft.profile.name);
    const downloads = await Promise.all([face, ...photos].map((url) => deps.images.downloadImage(url)));
    const files = downloads.map((image, index) => ({
      name: index === 0 ? `${name} - profile photo${image.extension}` : `${name} - photo ${index}${image.extension}`,
      mimeType: image.mimeType,
      bytes: image.bytes,
    }));
    files.push({ name: `${name} - profile.txt`, mimeType: "text/plain", bytes: Buffer.from(profileText(draft.profile), "utf8") });
    const saved = await deps.drive.save(workspaceId, ["Personas", name], files);

    const persona = await deps.personas.create(principal, {
      name: draft.profile.name,
      skill: skillOfProfile(draft.profile),
      timeZone,
      cadence: DEFAULT_CADENCE,
      autoFill: true,
      holdFirstWeek: true,
    });
    const view = await deps.personas.attach(workspaceId, persona.id, savedProfile(draft, saved));
    await storeFor(workspaceId).mutate((document) => {
      document.drafts = document.drafts.filter((item) => item.id !== draftId);
    });
    return { persona: view, folderUrl: saved.folderUrl };
  });
}

/** A saved persona's photo, from the company's Drive. */
export async function profilePhoto(workspaceId, fileId) {
  return deps.drive.file(workspaceId, fileId);
}
