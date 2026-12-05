// Personas: saved per workspace, and kept in step with the workspace's
// scheduled posts. Each change to a persona or its rows runs the plan from
// personas-model.js against the publishing queue, then records the outcome.

import { createHash } from "node:crypto";
import path from "node:path";
import { DurableDocumentStore } from "../../../lib/durable-document-store.ts";
import { getDatabaseSql, isDatabaseDocumentStoreConfigured } from "../../../lib/database-document-store.js";
import {
  addLibraryMedia,
  addRows,
  applyCompanionChanges,
  failRowPicture,
  requestRowPicture,
  setRowPicture,
  applyReconcileResults,
  applyRowEdits,
  coercePersonasDocument,
  deleteRows,
  emptyPersonasDocument,
  MAX_PERSONAS,
  newPersona,
  normalizeMemberEmail,
  PersonaInputError,
  personasOfMember,
  personaView,
  PERSON_PILLARS,
  planReconcile,
  releaseHolds,
  setRowPillar,
  updatePersonaSettings,
} from "../personas/personas-model.js";
import { calendarView, companyPostMoveProblem } from "../personas/calendar-model.js";
import { MEDIA_APPS, mediaKindOf, PERSONA_APPS, planMediaSlots } from "../../../services/publishing/queue-runner/shared/personas.js";
import { finishStagedMedia } from "./publishing-staged-media.js";
import {
  advanceCentralStagedUploadParts,
  createCentralStagedUpload,
  createCentralUploads,
  deleteCentralUpload,
  getCentralStagedUpload,
  publishingWorkspaceSnapshot,
  updateCentralUpload,
} from "./publishing-central-store.js";
import { authorizeSupabaseJobArtifactPartUploads, verifySupabaseJobArtifactPartUploads } from "./supabase-job-control.js";

const DOCUMENT_PREFIX = "platform.publishing-personas.v1";
const stores = new Map();
const queues = new Map();

// The publishing queue the persona rows become posts in (swapped in tests).
let publishing = {
  snapshot: publishingWorkspaceSnapshot,
  createUploads: createCentralUploads,
  updateUpload: updateCentralUpload,
  deleteUpload: deleteCentralUpload,
  finishStaged: finishStagedMedia,
};

export const personasTestHooks = {
  usePublishing(fake) {
    publishing = fake;
    stores.clear();
  },
};

function dataDirectory() {
  return process.env.PERSONAS_DATA_DIR?.trim() || path.join(process.cwd(), "data", "personas");
}

function storeFor(workspaceId) {
  if (!workspaceId) throw new PersonaInputError("A workspace is required.");
  if (!stores.has(workspaceId)) {
    const file = path.join(dataDirectory(), `${createHash("sha256").update(workspaceId).digest("hex")}.json`);
    stores.set(workspaceId, new DurableDocumentStore(`${DOCUMENT_PREFIX}/${workspaceId}`, file, emptyPersonasDocument, coercePersonasDocument));
  }
  return stores.get(workspaceId);
}

/** Runs one persona change at a time per workspace on this server. */
function serialized(workspaceId, operation) {
  const pending = (queues.get(workspaceId) || Promise.resolve()).then(operation);
  queues.set(workspaceId, pending.catch(() => undefined));
  return pending;
}

function notFound() {
  return Object.assign(new Error("This persona no longer exists."), { status: 404 });
}

async function publishingState(workspaceId) {
  const snapshot = await publishing.snapshot(workspaceId);
  return {
    uploadsById: new Map(snapshot.uploads.map((upload) => [upload.id, upload])),
    accountsById: new Map(snapshot.accounts.map((account) => [account.id, account])),
    accounts: snapshot.accounts,
    uploads: snapshot.uploads,
  };
}

/** Rows whose post is publishing or published: those don't change. (A failed post's row can, to try again.) */
function lockedRowIds(persona, uploadsById) {
  return new Set(persona.rows
    .filter((row) => ["processing", "posted"].includes(uploadsById.get(row.uploadId)?.status))
    .map((row) => row.id));
}

/** Who the persona's posts are created as in Publishing: the person who made the persona. */
function personaPrincipal(workspaceId, persona) {
  return {
    workspaceId,
    userId: persona.createdByUserId,
    name: `${persona.name} (persona)`,
    email: "",
  };
}

function uploadInput(persona, row, input, account, attempt = row.attempt || 0) {
  const linkedinTarget = input.linkedinPageId
    ? account?.linkedinManagedPages?.find((page) => page.id === input.linkedinPageId)
    : undefined;
  if (input.linkedinPageId && !linkedinTarget) throw new Error("The persona's LinkedIn Page is no longer available. Link the account again.");
  // A photo or video from the persona's media folder: the Companion publishes
  // its own copy, so nothing is uploaded. The person put the file in their
  // persona's folder to be posted, which is their confirmation of the rights.
  const media = input.media
    ? {
      postFormat: input.media.kind === "video" ? "video" : "image",
      fileName: input.media.fileName,
      // Stored media is fetched by whichever Companion posts it; older folder files only exist on one computer.
      artifact: input.media.artifact || null,
      mimeType: input.media.mimeType,
      extension: path.extname(input.media.fileName).toLowerCase(),
      originalName: input.media.name,
      size: input.media.size,
      rightsConfirmed: true,
      ...(account?.platform === "youtube" && input.media.kind === "video"
        ? { title: input.title, platformOptions: { youtube: { audience: "not_made_for_kids", visibility: "public" } } }
        : {}),
    }
    : { postFormat: "text", originalName: "Text post" };
  return {
    accountId: input.accountId,
    linkedinTarget,
    caption: input.caption,
    scheduledAt: input.scheduledAt,
    ...media,
    // The same row (and try) always makes the same post, so running the plan twice never posts twice.
    sourceSubmissionId: `persona:${persona.id}:${row.id}${attempt ? `:${attempt}` : ""}`,
    persona: { id: persona.id, rowId: row.id },
  };
}

/** Carries out the plan for one persona and returns the results to record. */
async function runPlan(workspaceId, persona, actions, accountsById) {
  const principal = personaPrincipal(workspaceId, persona);
  const results = [];
  for (const action of actions) {
    const row = persona.rows.find((item) => item.id === action.rowId);
    try {
      if (action.type === "drop") results.push({ rowId: action.rowId, drop: true });
      else if (action.type === "detach") results.push({ rowId: action.rowId, detached: true });
      else if (action.type === "delete") {
        await publishing.deleteUpload(principal, action.uploadId).catch((error) => {
          if (!/not found|no longer/i.test(error?.message || "")) throw error;
        });
        results.push(action.then === "drop" ? { rowId: action.rowId, drop: true } : { rowId: action.rowId, uploadId: null });
      } else if (action.type === "update") {
        await publishing.updateUpload(principal, action.uploadId, action.input);
        results.push({ rowId: action.rowId, uploadId: action.uploadId });
      } else if (action.type === "create" || action.type === "replace") {
        if (action.type === "replace") {
          await publishing.deleteUpload(principal, action.uploadId).catch((error) => {
            if (!/not found|no longer/i.test(error?.message || "")) throw error;
          });
          results.push({ rowId: action.rowId, uploadId: null });
        }
        const attempt = (row.attempt || 0) + (action.retry ? 1 : 0);
        const [upload] = await publishing.createUploads(principal, [uploadInput(persona, row, action.input, accountsById.get(action.input.accountId), attempt)]);
        results.push({ rowId: action.rowId, uploadId: upload.id, attempt });
      }
    } catch (error) {
      results.push({ rowId: action.rowId, error: error instanceof Error ? error.message : "Couldn't schedule this post." });
    }
  }
  return results;
}

/**
 * Changes a persona (or creates one) under the workspace lock, then brings
 * its scheduled posts in line with its rows. `change` gets the document and
 * the publishing state, and returns the persona id it changed.
 */
async function changePersona(workspaceId, change) {
  return serialized(workspaceId, async () => {
    const store = storeFor(workspaceId);
    const state = await publishingState(workspaceId);
    const outcome = await store.mutate((document) => change(document, state));
    const personaId = outcome?.personaId;
    if (!personaId) return outcome;
    await reconcilePersona(workspaceId, personaId, state);
    return outcome;
  });
}

async function reconcilePersona(workspaceId, personaId, knownState) {
  const store = storeFor(workspaceId);
  const document = await store.read();
  const persona = document.personas.find((item) => item.id === personaId);
  if (!persona) return;
  const state = knownState || await publishingState(workspaceId);
  const actions = planReconcile(persona, { uploadsById: state.uploadsById, accountsById: state.accountsById });
  const results = actions.length ? await runPlan(workspaceId, persona, actions, state.accountsById) : [];
  const after = actions.length ? await publishingState(workspaceId) : state;
  await store.mutate((current) => {
    const target = current.personas.find((item) => item.id === personaId);
    if (target) applyReconcileResults(target, results, { uploadsById: after.uploadsById });
  });
}

async function viewOf(workspaceId, personaId) {
  const [document, state] = await Promise.all([storeFor(workspaceId).read(), publishingState(workspaceId)]);
  const persona = document.personas.find((item) => item.id === personaId);
  if (!persona) throw notFound();
  return personaView(persona, state);
}

function findPersona(document, personaId) {
  const persona = document.personas.find((item) => item.id === personaId);
  if (!persona) throw notFound();
  return persona;
}

function checkAccounts(accounts, state) {
  for (const [app, link] of Object.entries(accounts || {})) {
    const accountId = typeof link === "string" ? link : link?.accountId;
    if (!accountId) continue;
    const account = state.accountsById.get(accountId);
    if (!account) throw new PersonaInputError(`The ${app} account you picked isn't in this workspace any more.`);
    if (account.platform !== app) throw new PersonaInputError(`That account is on ${account.platform}, not ${app}.`);
  }
}

// ---------------------------------------------------------------------------
// The website

export async function listPersonaViews(workspaceId) {
  const [document, state] = await Promise.all([storeFor(workspaceId).read(), publishingState(workspaceId)]);
  return document.personas.map((persona) => personaView(persona, state));
}

export async function getPersonaView(workspaceId, personaId) {
  return viewOf(workspaceId, personaId);
}

/** The workspace's accounts a persona can post from, by app. */
export async function personaAccountChoices(workspaceId) {
  const { accounts } = await publishingState(workspaceId);
  return accounts
    .filter((account) => PERSONA_APPS.includes(account.platform))
    .map((account) => ({
      id: account.id,
      platform: account.platform,
      name: account.displayName || account.handle || account.platform,
      handle: account.handle || "",
      enabled: account.enabled !== false,
      linkedinPages: account.platform === "linkedin" ? (account.linkedinManagedPages || []).map((page) => ({ id: page.id, name: page.name })) : [],
    }));
}

export async function createPersona(principal, input) {
  const { personaId } = await changePersona(principal.workspaceId, (document, state) => {
    if (document.personas.length >= MAX_PERSONAS) throw new PersonaInputError(`A workspace can have at most ${MAX_PERSONAS} personas.`);
    checkAccounts(input.accounts, state);
    const persona = newPersona(input, { userId: principal.userId });
    if (document.personas.some((item) => item.name.toLowerCase() === persona.name.toLowerCase())) {
      throw new PersonaInputError("There's already a persona with this name.");
    }
    document.personas.push(persona);
    return { personaId: persona.id };
  });
  return viewOf(principal.workspaceId, personaId);
}

export async function updatePersona(principal, personaId, input) {
  await changePersona(principal.workspaceId, (document, state) => {
    const persona = findPersona(document, personaId);
    if (input.accounts !== undefined) checkAccounts(input.accounts, state);
    if (input.name !== undefined && document.personas.some((item) => item.id !== personaId && item.name.toLowerCase() === String(input.name).trim().toLowerCase())) {
      throw new PersonaInputError("There's already a persona with this name.");
    }
    updatePersonaSettings(persona, input);
    return { personaId };
  });
  return viewOf(principal.workspaceId, personaId);
}

/** Removes the persona and its posts that haven't gone out yet. Published posts stay on the apps. */
export async function deletePersona(principal, personaId) {
  await changePersona(principal.workspaceId, (document) => {
    const persona = findPersona(document, personaId);
    deleteRows(persona, persona.rows.map((row) => row.id), { keepDayFree: false });
    return { personaId };
  });
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    document.personas = document.personas.filter((item) => item.id !== personaId);
  }));
  return { ok: true };
}

export async function addPersonaRows(principal, personaId, rows) {
  await changePersona(principal.workspaceId, (document) => {
    const persona = findPersona(document, personaId);
    addRows(persona, (Array.isArray(rows) ? rows : [rows]).slice(0, 100), { source: "app" });
    return { personaId };
  });
  return viewOf(principal.workspaceId, personaId);
}

export async function editPersonaRow(principal, personaId, rowId, fields) {
  await changePersona(principal.workspaceId, (document, state) => {
    const persona = findPersona(document, personaId);
    const [outcome] = applyRowEdits(persona, [{ id: rowId, fields }], { lockedRowIds: lockedRowIds(persona, state.uploadsById) });
    if (outcome.result === "missing") throw notFound();
    if (outcome.result === "locked") throw new PersonaInputError("This post is already publishing or published, so it can't change.");
    return { personaId };
  });
  return viewOf(principal.workspaceId, personaId);
}

export async function deletePersonaRow(principal, personaId, rowId) {
  await changePersona(principal.workspaceId, (document) => {
    deleteRows(findPersona(document, personaId), [rowId]);
    return { personaId };
  });
  return viewOf(principal.workspaceId, personaId);
}

export async function releasePersonaHolds(principal, personaId) {
  await changePersona(principal.workspaceId, (document) => {
    releaseHolds(findPersona(document, personaId));
    return { personaId };
  });
  return viewOf(principal.workspaceId, personaId);
}

/** Asks the Companion to fill the schedule now instead of at its next weekly check. */
export async function requestPersonaFill(principal, personaId) {
  await changePersona(principal.workspaceId, (document) => {
    const persona = findPersona(document, personaId);
    persona.fillRequestedAt = new Date().toISOString();
    persona.fillError = null;
    return { personaId };
  });
  return viewOf(principal.workspaceId, personaId);
}

// ---------------------------------------------------------------------------
// Personas → Content calendar

/**
 * The company's posts for the calendar: every persona's posts (niche or
 * personal) and the company's own brand posts. `canSee` hides apps the
 * viewer's role can't see.
 */
export async function personaCalendar(workspaceId, { canSee, personaIds = null } = {}) {
  const [document, state] = await Promise.all([storeFor(workspaceId).read(), publishingState(workspaceId)]);
  const view = calendarView(document.personas, { uploads: state.uploads, accounts: state.accounts, uploadPillars: document.uploadPillars, canSee });
  if (!personaIds) return view;
  // A person with their own login: only their own posts, no brand posts.
  const own = new Set(personaIds);
  return { ...view, people: view.people.filter((person) => own.has(person.id)), posts: view.posts.filter((post) => post.personaId && own.has(post.personaId)) };
}

// ---------------------------------------------------------------------------
// The person's own login

/**
 * The personas a signed-in member is linked to. The first time someone who
 * was invited by email signs in, their account is linked to the persona.
 */
export async function memberPersonaIds(principal) {
  const document = await storeFor(principal.workspaceId).read();
  const mine = personasOfMember(document.personas, { userId: principal.userId, email: principal.email });
  if (mine.some((persona) => !persona.member.userId)) {
    await linkMember(principal.workspaceId, mine.map((persona) => persona.id), principal.userId);
  }
  return mine.map((persona) => persona.id);
}

async function linkMember(workspaceId, personaIds, userId) {
  await serialized(workspaceId, () => storeFor(workspaceId).mutate((document) => {
    for (const persona of document.personas) {
      if (!personaIds.includes(persona.id) || !persona.member || persona.member.userId) continue;
      persona.member.userId = String(userId);
      persona.member.joinedAt = new Date().toISOString();
    }
  }));
}

/** Links the person who accepted a persona's invitation to it (if it's still waiting for them). */
export async function linkPersonaMemberOnAccept(workspaceId, personaId, { userId, email }) {
  const document = await storeFor(workspaceId).read();
  const persona = document.personas.find((item) => item.id === personaId);
  if (!persona?.member || persona.member.userId || persona.member.email !== String(email || "").toLowerCase()) return false;
  await linkMember(workspaceId, [personaId], userId);
  return true;
}

/** Remembers who the persona's login is: invited at `email` (and the invitation, to resend or cancel). */
export async function setPersonaMember(principal, personaId, { email, invitationId = null, userId = null }) {
  const mail = normalizeMemberEmail(email);
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    const persona = findPersona(document, personaId);
    const other = document.personas.find((item) => item.id !== personaId && item.member?.email === mail);
    if (other) throw new PersonaInputError(`${mail} is already the login of ${other.name}.`);
    const now = new Date().toISOString();
    persona.member = { email: mail, invitationId, invitedAt: now, userId: userId ? String(userId) : null, joinedAt: userId ? now : null };
  }));
  return viewOf(principal.workspaceId, personaId);
}

/** The persona's login link, as stored (for resending or cancelling its invitation). */
export async function personaMember(workspaceId, personaId) {
  const document = await storeFor(workspaceId).read();
  return findPersona(document, personaId).member || null;
}

/** Forgets the persona's login. Returns what it was. */
export async function clearPersonaMember(principal, personaId) {
  let before = null;
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    const persona = findPersona(document, personaId);
    before = persona.member || null;
    persona.member = null;
  }));
  return before;
}

/** A new invitation for the same login (sent again). */
export async function updatePersonaInvitation(principal, personaId, invitationId) {
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    const persona = findPersona(document, personaId);
    if (persona.member) {
      persona.member.invitationId = invitationId;
      persona.member.invitedAt = new Date().toISOString();
    }
  }));
  return viewOf(principal.workspaceId, personaId);
}

/** Labels a persona's post Niche or Personal. Only the calendar changes; the post itself doesn't. */
export async function setPersonaRowPillar(principal, personaId, rowId, pillar) {
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    setRowPillar(findPersona(document, personaId), rowId, pillar);
  }));
  return { ok: true };
}

/** Labels a post made in Publishing on a persona's account. */
export async function setCompanyPostPillar(principal, uploadId, pillar) {
  if (!PERSON_PILLARS.includes(pillar)) throw new PersonaInputError("Choose Niche or Personal.");
  const state = await publishingState(principal.workspaceId);
  const upload = state.uploadsById.get(uploadId);
  if (!upload) throw Object.assign(new Error("This post no longer exists."), { status: 404 });
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    const owned = document.personas.some((persona) => Object.values(persona.accounts || {}).some((link) => link?.accountId === upload.accountId));
    if (!owned) throw new PersonaInputError("This post is on the company's own account, so it's a brand post.");
    document.uploadPillars ||= {};
    document.uploadPillars[uploadId] = pillar;
    // Forget labels of posts that are gone.
    for (const id of Object.keys(document.uploadPillars)) if (!state.uploadsById.has(id)) delete document.uploadPillars[id];
  }));
  return { ok: true };
}

/**
 * The Kind column of the Google Sheet: `kinds` maps each sheet post to
 * "niche", "personal" or "brand". Niche and personal stick to posts on a
 * persona's account; brand (the company's own) clears a label.
 */
export async function labelSheetUploads(workspaceId, kinds = {}) {
  const state = await publishingState(workspaceId);
  await serialized(workspaceId, () => storeFor(workspaceId).mutate((document) => {
    const personaAccounts = new Set(document.personas.flatMap((persona) => Object.values(persona.accounts || {}).map((link) => link?.accountId).filter(Boolean)));
    document.uploadPillars ||= {};
    for (const [uploadId, kind] of Object.entries(kinds)) {
      const upload = state.uploadsById.get(uploadId);
      if (!upload) continue;
      if (kind === "brand") delete document.uploadPillars[uploadId];
      else if (PERSON_PILLARS.includes(kind) && personaAccounts.has(upload.accountId)) document.uploadPillars[uploadId] = kind;
    }
  }));
}

/** Moves a post made in Publishing (a brand post, say) to a new time. */
export async function moveCompanyPost(principal, uploadId, scheduledAt) {
  const state = await publishingState(principal.workspaceId);
  const upload = state.uploadsById.get(uploadId);
  const problem = companyPostMoveProblem(upload, scheduledAt);
  if (problem) throw new PersonaInputError(problem);
  await publishing.updateUpload(principal, uploadId, { scheduledAt: new Date(Date.parse(scheduledAt)).toISOString() });
  return { ok: true, platform: upload.platform };
}

/** The platform of a Publishing post, for checking the viewer's access before changing it. */
export async function companyPostPlatform(workspaceId, uploadId) {
  const state = await publishingState(workspaceId);
  const upload = state.uploadsById.get(uploadId);
  if (!upload) throw Object.assign(new Error("This post no longer exists."), { status: 404 });
  return upload.platform || state.accountsById.get(upload.accountId)?.platform || "";
}

// ---------------------------------------------------------------------------
// The Companion: it keeps each persona's sheet and skill file, and writes posts.

const companionAuthCache = new Map();

/** The workspace of a paired Companion, from its pairing token. */
export async function authenticatePersonaCompanion(token) {
  const value = String(token || "").trim();
  if (value.length < 20) throw Object.assign(new Error("Pair the Companion with AgenticThat first."), { status: 401 });
  const tokenHash = createHash("sha256").update(value).digest("hex");
  const cached = companionAuthCache.get(tokenHash);
  if (cached && cached.expiresAt > Date.now()) return cached.companion;
  if (!isDatabaseDocumentStoreConfigured()) throw Object.assign(new Error("Companion pairing isn't available on this server."), { status: 401 });
  const sql = await getDatabaseSql();
  const [row] = await sql`
    SELECT id, workspace_id FROM public.companion_devices
     WHERE token_hash = ${tokenHash} AND revoked_at IS NULL
     LIMIT 1`;
  if (!row) throw Object.assign(new Error("This Companion pairing is no longer valid. Pair it again."), { status: 401 });
  const companion = { id: row.id, workspaceId: row.workspace_id };
  companionAuthCache.set(tokenHash, { companion, expiresAt: Date.now() + 60_000 });
  return companion;
}

/** Every persona with its rows, for the Companion to write the sheets and fill the schedule. */
export async function companionPersonaState(workspaceId) {
  return { personas: await listPersonaViews(workspaceId), serverTime: new Date().toISOString() };
}

/**
 * Applies what changed on the computer: sheet edits, new and deleted rows,
 * an edited skill file, and posts the AI wrote.
 */
export async function applyCompanionPersonaChanges(workspaceId, personaId, payload = {}) {
  const outcome = await changePersona(workspaceId, (document, state) => {
    const persona = findPersona(document, personaId);
    const outcomes = applyCompanionChanges(persona, payload, { lockedRowIds: lockedRowIds(persona, state.uploadsById) });
    return { personaId, outcomes };
  });
  return { persona: await viewOf(workspaceId, personaId), outcomes: outcome.outcomes };
}

// ---------------------------------------------------------------------------
// Photos and videos

const MAX_MEDIA_BYTES = 2 * 1024 * 1024 * 1024;

/** The persona's record of a finished upload. Only the server writes these. */
async function storedMediaRecord(principal, stagedUploadId, { durationSeconds, sha256, source }) {
  const media = await publishing.finishStaged(principal, String(stagedUploadId || ""));
  if (/\.hei[cf]$/i.test(media.originalName) || /^image\/hei[cf]/i.test(media.mimeType)) {
    throw new PersonaInputError("iPhone HEIC photos can't be posted. Upload it from the iPhone's browser (it converts it), or save it as JPG first.");
  }
  // The apps take JPG, PNG and WebP photos and MP4, MOV and WebM videos.
  const kind = mediaKindOf(media.originalName);
  if (!kind) throw new PersonaInputError("Choose a photo (JPG, PNG or WebP) or a video (MP4, MOV or WebM).");
  return {
    name: String(media.originalName).slice(0, 200),
    kind,
    fileName: media.fileName,
    mimeType: media.mimeType,
    size: media.size,
    artifact: media.artifact,
    durationSeconds: Math.max(0, Math.min(86_400, Number(durationSeconds) || 0)),
    sha256: /^[a-f0-9]{64}$/.test(String(sha256 || "")) ? String(sha256) : "",
    source: ["upload", "folder", "card", "ai"].includes(source) ? source : "upload",
  };
}

/** Rows for a new photo or video: each of its apps at the next free time. The AI writes them. */
function mediaRows(persona, record) {
  const slots = planMediaSlots({
    apps: MEDIA_APPS[record.kind],
    cadence: persona.cadence,
    timeZone: persona.timeZone,
    rows: persona.rows,
    skips: persona.skips || [],
  });
  return slots.map((slot) => ({ ...slot, source: "media", ideaId: `media:${record.fileName}`, mediaRef: record.fileName }));
}

/** A photo or video uploaded on the website becomes new posts, which the AI writes from it. */
export async function addPersonaMedia(principal, personaId, input = {}) {
  const record = await storedMediaRecord(principal, input.stagedUploadId, { durationSeconds: input.durationSeconds, source: "upload" });
  await changePersona(principal.workspaceId, (document) => {
    const persona = findPersona(document, personaId);
    addLibraryMedia(persona, record);
    addRows(persona, mediaRows(persona, record), { source: "media" });
    return { personaId };
  });
  return viewOf(principal.workspaceId, personaId);
}

/**
 * Changes one post's picture: `stagedUploadId` puts the person's own photo or
 * video on it (and the AI rewrites the caption to match), `action: "remove"`
 * takes it off, and `action: "card"` or `"ai"` asks the Companion for a new one.
 */
export async function changeRowPicture(principal, personaId, rowId, input = {}) {
  const record = input.stagedUploadId
    ? await storedMediaRecord(principal, input.stagedUploadId, { durationSeconds: input.durationSeconds, source: "upload" })
    : null;
  await changePersona(principal.workspaceId, (document, state) => {
    const persona = findPersona(document, personaId);
    if (lockedRowIds(persona, state.uploadsById).has(rowId)) throw new PersonaInputError("This post is already publishing or published, so it can't change.");
    if (record) {
      addLibraryMedia(persona, record);
      setRowPicture(persona, rowId, { fileName: record.fileName, mode: "own", recaption: input.recaption !== false });
    } else if (input.action === "remove") {
      setRowPicture(persona, rowId, { fileName: null });
    } else if (input.action === "card" || input.action === "ai") {
      requestRowPicture(persona, rowId, input.action);
    } else {
      throw new PersonaInputError("Choose a picture to upload, or what to do with this one.");
    }
    return { personaId };
  });
  return viewOf(principal.workspaceId, personaId);
}

/** A stored photo or video of the persona, to show or download. */
export async function personaMediaRecord(workspaceId, personaId, fileName) {
  const document = await storeFor(workspaceId).read();
  const persona = findPersona(document, personaId);
  const record = persona.library?.[String(fileName)];
  if (!record?.artifact) throw Object.assign(new Error("This picture isn't stored any more."), { status: 404 });
  return { ...record, workspaceId };
}

// The Companion stores what it makes (picture cards, AI pictures) and the
// files dropped into a persona's media folder, sending each part straight to
// storage as the website does.

export async function companionStartMedia(workspaceId, personaId, input = {}) {
  const document = await storeFor(workspaceId).read();
  const persona = findPersona(document, personaId);
  const size = Number(input.size);
  if (!Number.isInteger(size) || size < 1 || size > MAX_MEDIA_BYTES) throw new PersonaInputError("The file is empty or larger than 2 GB.");
  const name = String(input.name || "").replace(/[\\/]/g, "").slice(0, 200);
  if (!mediaKindOf(name)) throw new PersonaInputError("Only photos and videos can be stored.");
  return createCentralStagedUpload(personaPrincipal(workspaceId, persona), { originalName: name, mimeType: String(input.mimeType || ""), size });
}

function partsOf(stage, input) {
  const parts = (Array.isArray(input?.parts) ? input.parts : []).map((part) => ({
    index: Number(part?.index), offset: Number(part?.offset), byteSize: Number(part?.byteSize),
  }));
  if (parts.length < 1 || parts.length > 8) throw new PersonaInputError("The upload batch is invalid.");
  for (const part of parts) {
    const expected = Math.min(stage.chunkSize, stage.size - part.offset);
    if (!Number.isInteger(part.offset) || part.offset < 0 || part.offset % stage.chunkSize !== 0 || part.index !== part.offset / stage.chunkSize || part.byteSize !== expected) {
      throw new PersonaInputError("The upload parts don't match the upload.");
    }
  }
  return parts;
}

export async function companionAuthorizeMediaParts(workspaceId, personaId, stagedUploadId, input) {
  findPersona(await storeFor(workspaceId).read(), personaId);
  const stage = await getCentralStagedUpload(workspaceId, String(stagedUploadId));
  const parts = partsOf(stage, input);
  return authorizeSupabaseJobArtifactPartUploads(parts.map((part) => ({ workspaceId, fileName: stage.fileName, mimeType: stage.mimeType, ...part })));
}

export async function companionCompleteMediaParts(workspaceId, personaId, stagedUploadId, input) {
  const persona = findPersona(await storeFor(workspaceId).read(), personaId);
  const stage = await getCentralStagedUpload(workspaceId, String(stagedUploadId));
  const parts = partsOf(stage, input).filter((part) => part.offset >= stage.offset);
  if (!parts.length) return { offset: stage.offset };
  if (parts[0].offset !== stage.offset) throw new PersonaInputError("The upload parts arrived out of order.");
  const verified = await verifySupabaseJobArtifactPartUploads(parts.map((part) => ({ workspaceId, fileName: stage.fileName, ...part })));
  return advanceCentralStagedUploadParts(personaPrincipal(workspaceId, persona), stage.id, verified);
}

/**
 * The Companion finished storing a file. A dropped file (`rows: "new"`)
 * becomes posts; a picture made for a post (`rowId`) goes on that post.
 * Answers with the stored file's name, which new rows refer to.
 */
export async function companionFinishMedia(workspaceId, personaId, stagedUploadId, input = {}) {
  const document = await storeFor(workspaceId).read();
  const persona = findPersona(document, personaId);
  const record = await storedMediaRecord(personaPrincipal(workspaceId, persona), stagedUploadId, input);
  await changePersona(workspaceId, (current, state) => {
    const target = findPersona(current, personaId);
    addLibraryMedia(target, record);
    if (input.rowId) {
      const row = target.rows.find((item) => item.id === input.rowId && !item.deleted);
      // The post may have been deleted, or already have the person's own picture, meanwhile.
      if (row && !lockedRowIds(target, state.uploadsById).has(row.id) && !(row.pictureMode === "own" && row.media)) {
        setRowPicture(target, row.id, { fileName: record.fileName, mode: record.source === "ai" ? "ai" : "card" });
      }
    } else if (input.rows === "new") {
      addRows(target, mediaRows(target, record), { source: "media" });
    }
    return { personaId };
  });
  return { fileName: record.fileName, persona: await viewOf(workspaceId, personaId) };
}

/** The Companion couldn't make a post's picture. */
export async function companionPictureFailed(workspaceId, personaId, rowId, reason) {
  await changePersona(workspaceId, (document) => {
    const persona = findPersona(document, personaId);
    if (persona.rows.some((row) => row.id === rowId && !row.deleted)) failRowPicture(persona, rowId, reason);
    return { personaId };
  });
  return viewOf(workspaceId, personaId);
}

// ---------------------------------------------------------------------------
// Profiles made from a role (persona-profile-store.js): the bio, look and the
// Drive files of the photos.

export async function attachPersonaProfile(workspaceId, personaId, profile) {
  await serialized(workspaceId, () => storeFor(workspaceId).mutate((document) => {
    findPersona(document, personaId).profile = profile;
  }));
  return viewOf(workspaceId, personaId);
}

/**
 * A person's own profile photo (uploaded from People), saved in the company's
 * Google Drive. Keeps the rest of their profile (an AI-made person's look and photos).
 */
export async function setPersonaPhoto(workspaceId, personaId, { photoFileId, folderUrl = "" }) {
  await serialized(workspaceId, () => storeFor(workspaceId).mutate((document) => {
    const persona = findPersona(document, personaId);
    persona.profile = { ...(persona.profile || {}), photoFileId: String(photoFileId), ...(folderUrl ? { folderUrl } : {}), savedAt: new Date().toISOString() };
  }));
  return viewOf(workspaceId, personaId);
}

/** Every persona's name and look, so a new one can look like nobody else. */
export async function personaLooks(workspaceId) {
  const document = await storeFor(workspaceId).read();
  return document.personas.map((persona) => ({ name: persona.name, look: persona.profile?.look || null }));
}

/** The Drive file of a persona's profile photo (0) or photo 1–4. */
export async function personaProfileFileId(workspaceId, personaId, index) {
  const persona = findPersona(await storeFor(workspaceId).read(), personaId);
  const profile = persona.profile;
  const fileId = Number(index) === 0 ? profile?.photoFileId : profile?.photoFileIds?.[Number(index) - 1];
  if (!fileId) throw Object.assign(new Error("This photo isn't there."), { status: 404 });
  return fileId;
}
