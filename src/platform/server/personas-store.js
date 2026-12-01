// Personas: saved per workspace, and kept in step with the workspace's
// scheduled posts. Each change to a persona or its rows runs the plan from
// personas-model.js against the publishing queue, then records the outcome.

import { createHash } from "node:crypto";
import path from "node:path";
import { DurableDocumentStore } from "../../../lib/durable-document-store.ts";
import { getDatabaseSql, isDatabaseDocumentStoreConfigured } from "../../../lib/database-document-store.js";
import {
  addRows,
  applyCompanionChanges,
  applyReconcileResults,
  applyRowEdits,
  coercePersonasDocument,
  deleteRows,
  emptyPersonasDocument,
  MAX_PERSONAS,
  newPersona,
  PersonaInputError,
  personaView,
  planReconcile,
  releaseHolds,
  updatePersonaSettings,
} from "../personas/personas-model.js";
import { PERSONA_APPS } from "../../../services/publishing/queue-runner/shared/personas.js";
import {
  createCentralUploads,
  deleteCentralUpload,
  publishingWorkspaceSnapshot,
  updateCentralUpload,
} from "./publishing-central-store.js";

const DOCUMENT_PREFIX = "platform.publishing-personas.v1";
const stores = new Map();
const queues = new Map();

// The publishing queue the persona rows become posts in (swapped in tests).
let publishing = {
  snapshot: publishingWorkspaceSnapshot,
  createUploads: createCentralUploads,
  updateUpload: updateCentralUpload,
  deleteUpload: deleteCentralUpload,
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
