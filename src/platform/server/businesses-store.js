// Business personas, saved per workspace in their own document. The people
// personas (personas-store.js) stay where they are; a business only lists
// which of them are its staff voices, and which of the workspace's accounts
// are its own brand accounts.

import { createHash } from "node:crypto";
import path from "node:path";
import { DurableDocumentStore } from "../../../lib/durable-document-store.ts";
import {
  BusinessInputError,
  businessDraftPrompt,
  businessView,
  coerceBusinessesDocument,
  emptyBusinessesDocument,
  MAX_BUSINESSES,
  newBusiness,
  ownsPost,
  postOwnership,
  readBusinessDraft,
  setBusinessStaff,
  updateBusiness,
} from "../personas/business-model.js";
import { businessTypeChoices } from "../personas/business-types.js";
import {
  applyPlainAnswer,
  askedBefore,
  draftFromInterview,
  emptyInterviewProfile,
  fallbackQuestion,
  interviewDone,
  interviewPrompt,
  MAX_QUESTIONS,
  mergeProfile,
  readInterviewTurn,
} from "../personas/interview-model.js";
import { listPersonaViews, personaAccountChoices, personaCalendar, updatePersona } from "./personas-store.js";

const DOCUMENT_PREFIX = "platform.businesses.v1";
const UPCOMING_DAYS = 7;
const UPCOMING_LIMIT = 30;
const stores = new Map();
const queues = new Map();

// What the businesses read from elsewhere (swapped in tests).
let deps = {
  personas: (workspaceId) => listPersonaViews(workspaceId),
  accounts: (workspaceId) => personaAccountChoices(workspaceId),
  calendar: (workspaceId, options) => personaCalendar(workspaceId, options),
  stopPosting: (principal, personaId) => updatePersona(principal, personaId, { autoFill: false, cadence: {} }),
  ai: geminiJson,
};

export const businessesTestHooks = {
  use(fakes) {
    deps = { ...deps, ...fakes };
    stores.clear();
  },
};

function dataDirectory() {
  return process.env.BUSINESSES_DATA_DIR?.trim() || path.join(process.cwd(), "data", "businesses");
}

function storeFor(workspaceId) {
  if (!workspaceId) throw new BusinessInputError("A workspace is required.");
  if (!stores.has(workspaceId)) {
    const file = path.join(dataDirectory(), `${createHash("sha256").update(workspaceId).digest("hex")}.json`);
    stores.set(workspaceId, new DurableDocumentStore(`${DOCUMENT_PREFIX}/${workspaceId}`, file, emptyBusinessesDocument, coerceBusinessesDocument));
  }
  return stores.get(workspaceId);
}

/** One change at a time per workspace on this server. */
function serialized(workspaceId, operation) {
  const pending = (queues.get(workspaceId) || Promise.resolve()).then(operation);
  queues.set(workspaceId, pending.catch(() => undefined));
  return pending;
}

const notFound = () => Object.assign(new Error("This persona no longer exists."), { status: 404 });

function findBusiness(document, businessId) {
  const business = document.businesses.find((item) => item.id === businessId);
  if (!business) throw notFound();
  return business;
}

/** Brand accounts must be the workspace's own, on the right app. */
function checkAccounts(accounts, choices) {
  const byId = new Map(choices.map((account) => [account.id, account]));
  for (const [app, link] of Object.entries(accounts || {})) {
    const accountId = link?.accountId ?? link;
    if (!accountId) continue;
    const account = byId.get(accountId);
    if (!account) throw new BusinessInputError("That account isn't connected to this workspace any more.");
    if (account.platform !== app) throw new BusinessInputError(`That account is on ${account.platform}, not ${app}.`);
  }
}

/** The persona's posts in the next week: its people's posts, and posts on its own accounts. */
function upcomingOf(business, businesses, posts, now = Date.now()) {
  const ownership = postOwnership(business, businesses);
  const until = now + UPCOMING_DAYS * 86_400_000;
  const inWeek = (at) => {
    const time = Date.parse(at || "");
    return Number.isFinite(time) && time >= now && time <= until;
  };
  // Google updates are scheduled at Zernio, so they're kept on the persona itself.
  const google = (business.googlePosts || [])
    .filter((post) => post.status === "scheduled" && inWeek(post.scheduledFor))
    .map((post) => ({ id: `google:${post.id}`, source: "google", at: post.scheduledFor, app: "googlebusiness", appLabel: "Google", text: post.text }));
  return [...posts.filter((post) => inWeek(post.at) && ownsPost(ownership, post)), ...google]
    .sort((left, right) => String(left.at).localeCompare(String(right.at)));
}

function viewWith(business, { businesses, personas, calendarPosts }) {
  const byId = new Map(personas.map((persona) => [persona.id, persona]));
  const staff = business.staffPersonaIds.map((id) => byId.get(id)).filter(Boolean).map((persona) => ({
    id: persona.id,
    name: persona.name,
    role: business.staffRoles?.[persona.id]?.role || "",
    // Who writes their posts, which of their own apps, and how many are coming.
    writer: persona.autoFill === false ? "self" : "ai",
    apps: persona.linkedApps || [],
    photo: Boolean(persona.profile?.hasPhoto),
    // Changes when a new photo is saved, so the old one isn't shown from the cache.
    photoVersion: persona.profile?.savedAt || "",
  }));
  const upcoming = upcomingOf(business, businesses, calendarPosts);
  return {
    view: businessView(business, { staff, linkedApps: Object.keys(business.accounts || {}), upcoming: upcoming.length }),
    upcoming,
  };
}

/** Every business, and what's needed to make or change one. */
export async function listBusinesses(workspaceId, { canSee } = {}) {
  const [document, personas, accounts, calendar] = await Promise.all([
    storeFor(workspaceId).read(),
    deps.personas(workspaceId),
    deps.accounts(workspaceId),
    deps.calendar(workspaceId, { canSee }),
  ]);
  const businessOf = new Map();
  for (const business of document.businesses) for (const id of business.staffPersonaIds) businessOf.set(id, business.id);
  return {
    businesses: document.businesses.map((business) => viewWith(business, { businesses: document.businesses, personas, calendarPosts: calendar.posts }).view),
    personas: personas.map((persona) => ({ id: persona.id, name: persona.name, businessId: businessOf.get(persona.id) || null })),
    accounts,
    types: businessTypeChoices(),
  };
}

/** One business for its home page, with its coming week of posts. */
export async function getBusiness(workspaceId, businessId, { canSee } = {}) {
  const [document, personas, calendar] = await Promise.all([
    storeFor(workspaceId).read(),
    deps.personas(workspaceId),
    deps.calendar(workspaceId, { canSee }),
  ]);
  const { view, upcoming } = viewWith(findBusiness(document, businessId), { businesses: document.businesses, personas, calendarPosts: calendar.posts });
  return { business: view, upcoming: upcoming.slice(0, UPCOMING_LIMIT) };
}

/**
 * Makes a persona. `staffPersonaIds`: people who post for it from the start
 * (only people who don't post for another persona yet).
 */
export async function createBusiness(principal, input = {}) {
  const [accounts, personas] = await Promise.all([
    input.accounts ? deps.accounts(principal.workspaceId) : [],
    input.staffPersonaIds?.length ? deps.personas(principal.workspaceId) : [],
  ]);
  checkAccounts(input.accounts, accounts);
  const business = await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    if (document.businesses.length >= MAX_BUSINESSES) throw new BusinessInputError(`A workspace can have at most ${MAX_BUSINESSES} personas.`);
    const created = newBusiness(input, { userId: principal.userId });
    if (document.businesses.some((item) => item.name.toLowerCase() === created.name.toLowerCase())) {
      throw new BusinessInputError("There's already a persona with this name.");
    }
    document.businesses.push(created);
    if (input.staffPersonaIds?.length) {
      const taken = new Set(document.businesses.flatMap((item) => item.staffPersonaIds));
      const free = input.staffPersonaIds.filter((id) => !taken.has(id));
      setBusinessStaff(document, created.id, free, { knownPersonaIds: personas.map((persona) => persona.id) });
    }
    return created;
  }));
  return getBusiness(principal.workspaceId, business.id);
}

export async function changeBusiness(principal, businessId, input = {}) {
  if (input.accounts !== undefined) checkAccounts(input.accounts, await deps.accounts(principal.workspaceId));
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    const business = findBusiness(document, businessId);
    if (input.name !== undefined && document.businesses.some((item) => item.id !== businessId && item.name.toLowerCase() === String(input.name).trim().toLowerCase())) {
      throw new BusinessInputError("There's already a persona with this name.");
    }
    updateBusiness(business, input);
  }));
  return getBusiness(principal.workspaceId, businessId);
}

/** Who posts for this business. Someone moved here leaves their old business. */
export async function setStaffVoices(principal, businessId, personaIds) {
  const personas = await deps.personas(principal.workspaceId);
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    setBusinessStaff(document, businessId, personaIds, { knownPersonaIds: personas.map((persona) => persona.id) });
  }));
  return getBusiness(principal.workspaceId, businessId);
}

/**
 * Makes an avatar (made with the avatar maker) the business's AI presenter
 * for marketing videos. It never posts by itself, so its own AI writing and
 * plan are switched off; it isn't one of the business's people.
 */
export async function setBusinessAvatar(principal, businessId, personaId, { fromPerson = false } = {}) {
  const personas = await deps.personas(principal.workspaceId);
  const persona = personas.find((item) => item.id === personaId);
  if (!persona) throw new BusinessInputError("That avatar doesn't exist any more. Make it again.");
  // An AI-made avatar never posts. A real person (with their OK) stays one of the
  // people and keeps posting; their photo becomes the presenter for videos.
  if (!fromPerson) await deps.stopPosting(principal, persona.id);
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    const business = findBusiness(document, businessId);
    const now = new Date().toISOString();
    business.avatar = { personaId: persona.id, name: persona.name, linkedAt: now, ...(fromPerson ? { fromPerson: true, consentedAt: now } : {}) };
    if (!fromPerson) business.staffPersonaIds = business.staffPersonaIds.filter((id) => id !== persona.id);
  }));
  return getBusiness(principal.workspaceId, businessId);
}

/** Unlinks the avatar (it stays in the workspace and in Drive). */
export async function clearBusinessAvatar(principal, businessId) {
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    delete findBusiness(document, businessId).avatar;
  }));
  return getBusiness(principal.workspaceId, businessId);
}

/** Removes the business. Its staff voices, accounts and posts stay. */
export async function deleteBusiness(principal, businessId) {
  await serialized(principal.workspaceId, () => storeFor(principal.workspaceId).mutate((document) => {
    findBusiness(document, businessId);
    document.businesses = document.businesses.filter((item) => item.id !== businessId);
  }));
  return { ok: true };
}

/** How many business personas the workspace has (with one, every brand post and comment is its own). */
export async function countBusinesses(workspaceId) {
  return (await storeFor(workspaceId).read()).businesses.length;
}

/** A persona as stored (for the Google Business code). */
export async function readBusinessRecord(workspaceId, businessId) {
  return findBusiness(await storeFor(workspaceId).read(), businessId);
}

/** Changes a persona as stored, one change at a time; returns what `change` returns. */
export async function changeBusinessRecord(workspaceId, businessId, change) {
  return serialized(workspaceId, () => storeFor(workspaceId).mutate((document) => change(findBusiness(document, businessId), document)));
}

/**
 * Which calendar posts belong to a persona, for the calendar inside it.
 * @returns {Promise<{ personaIds: Set<string>, accountIds: Set<string> | null }>}
 */
export async function personaPostOwnership(workspaceId, businessId) {
  const document = await storeFor(workspaceId).read();
  return postOwnership(findBusiness(document, businessId), document.businesses);
}

// ---------------------------------------------------------------------------
// One line → a profile to check, written by Gemini with the server's key.

export async function draftBusiness(input = {}) {
  const oneLine = String(input.oneLine || "").trim();
  if (oneLine.length < 4) throw new BusinessInputError("Describe your business in a line, like the example.");
  const draft = readBusinessDraft(await deps.ai(businessDraftPrompt(oneLine, input.type)), oneLine);
  if (!draft) throw new BusinessInputError("The AI couldn't set this up. Describe your business a little differently, or fill it in yourself.", 502);
  return draft;
}

/** Whole answer within this, to stay under the host's ~30 s request limit. */
const AI_DEADLINE_MS = 27_000;
/** No answer by then: ask again in parallel and take whichever comes first. */
const AI_SECOND_TRY_MS = 8_000;

/**
 * Gemini usually answers a profile in 3–5 s, but now and then the same
 * request takes 25 s or more. Rather than wait on a slow one, a second
 * identical request goes out after a few seconds and the first answer wins.
 */
async function firstAnswer(send) {
  const controllers = [new AbortController()];
  const deadline = setTimeout(() => controllers.forEach((controller) => controller.abort()), AI_DEADLINE_MS);
  let backup;
  const attempts = [send(controllers[0].signal)];
  attempts.push(new Promise((resolve, reject) => {
    backup = setTimeout(() => {
      controllers.push(new AbortController());
      send(controllers[1].signal).then(resolve, reject);
    }, AI_SECOND_TRY_MS);
  }));
  try {
    return await Promise.any(attempts);
  } finally {
    clearTimeout(deadline);
    clearTimeout(backup);
    controllers.forEach((controller) => controller.abort());
  }
}

// ---------------------------------------------------------------------------
// Setting up by talking: one question at a time. The browser keeps the
// conversation and sends it each turn; nothing is saved until "Create".

const FIRST_QUESTION = {
  question: "Hi! What does your business do? Say it the way you'd tell a friend.",
  field: "about",
  placeholder: "We make fresh idli and dosa every morning in Hebbal",
  suggestions: [],
  multi: false,
};

function cleanTurns(turns) {
  return (Array.isArray(turns) ? turns : []).slice(0, MAX_QUESTIONS).map((turn) => ({
    question: String(turn?.question || "").slice(0, 200),
    answer: String(turn?.answer || "").slice(0, 1200),
    field: String(turn?.field || "").slice(0, 40),
  }));
}

/**
 * One turn of the interview: the profile so far with the last answer read
 * into it, and the next question (or the finished draft for "Meet <name>").
 */
export async function interviewTurn(input = {}) {
  const turns = cleanTurns(input.turns);
  let profile = mergeProfile(emptyInterviewProfile(), input.profile || {});
  if (!turns.length) return { profile, reply: "", next: FIRST_QUESTION, done: false };

  const finish = turns.length >= MAX_QUESTIONS;
  let reply = "";
  let next = null;
  let samples = [];
  let read = null;
  try {
    read = readInterviewTurn(await deps.ai(interviewPrompt({ profile, turns, finish })), profile);
  } catch {
    read = null;
  }
  if (read) {
    ({ profile, reply, next, samples } = read);
  } else {
    // No AI (slow, busy or no key): the last answer goes straight into its field.
    const last = turns[turns.length - 1];
    profile = applyPlainAnswer(profile, last.field, last.answer);
  }
  // The AI mustn't stop before what matters is known, nor go on past the limit.
  const enough = interviewDone(profile, turns.length);
  const done = finish || (enough && (!read || read.done || !next));
  // Never the same thing twice, even in other words (a phone after "WhatsApp later").
  if (!done && (!next || askedBefore(turns, next.field) || turns.some((turn) => turn.question === next.question))) {
    next = fallbackQuestion(profile, turns);
  }
  if (done || !next) {
    if (!samples.length && profile.about) {
      try {
        samples = readBusinessDraft(await deps.ai(businessDraftPrompt(`${profile.name ? `${profile.name}: ` : ""}${profile.about}`, profile.type)), profile.about)?.samples || [];
      } catch {
        samples = [];
      }
    }
    return { profile, reply, next: null, done: true, draft: draftFromInterview(profile, samples, turns[0]?.answer) };
  }
  return { profile, reply, next, done: false };
}

/** Asks Gemini for JSON with the server's key (also used for review replies). */
export async function geminiJson(prompt) {
  const apiKey = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey) throw new BusinessInputError("Add GEMINI_API_KEY to the server so the AI can fill in the business, or fill it in yourself.", 503);
  const model = String(process.env.GEMINI_MODEL || "gemini-3.6-flash").trim();
  const send = async (signal) => {
    const answer = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.7,
          // Gemini 3 thinks before answering; filling in a profile needs very little of it.
          ...(/^gemini-3/.test(model) ? { thinkingConfig: { thinkingLevel: "minimal" } } : {}),
        },
      }),
      signal,
    });
    // A busy or refused answer is final; don't wait for the other try.
    return { status: answer.status, ok: answer.ok, payload: await answer.json().catch(() => null) };
  };
  let response;
  try {
    response = await firstAnswer(send);
  } catch {
    throw new BusinessInputError("The AI took too long. Try again, or fill it in yourself.", 503);
  }
  const payload = response.payload;
  if (!response.ok) {
    if (response.status === 429) throw new BusinessInputError("The AI is busy (Gemini's limit was reached). Try again in a minute.", 429);
    throw new BusinessInputError("The AI couldn't fill in the business. Try again, or fill it in yourself.", 502);
  }
  const reply = (payload?.candidates?.[0]?.content?.parts || []).map((part) => part?.text || "").join("").trim();
  try {
    return JSON.parse(reply.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
}
