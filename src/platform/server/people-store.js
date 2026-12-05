import { setBusinessStaff } from "../personas/business-model.js";
import { businessType } from "../personas/business-types.js";
import { cleanPersonInput, personCadence, personDraft, personDraftPrompt, suggestedPeople, topicChoices } from "../personas/people-model.js";
import { changeBusinessRecord, geminiJson, getBusiness, readBusinessRecord, setBusinessAvatar } from "./businesses-store.js";
import { createPersona, listPersonaViews, personaAccountChoices, setPersonaPhoto, updatePersona } from "./personas-store.js";
import { companyDriveStatus, saveToCompanyDrive } from "./publishing-sheet-store.js";

// Adding the people who post for a business persona, the simple way: who to
// add (suggested from the kind of business), a few easy answers, their voice
// and a sample post written for a check, then they're added and linked.

let deps = {
  ai: geminiJson,
  accounts: personaAccountChoices,
  personas: listPersonaViews,
  create: createPersona,
  update: updatePersona,
  setPhoto: setPersonaPhoto,
  driveStatus: companyDriveStatus,
  saveToDrive: saveToCompanyDrive,
  makeAvatar: setBusinessAvatar,
};

export const peopleTestHooks = {
  use(fakes) {
    deps = { ...deps, ...fakes };
  },
};

function peopleError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

/**
 * What the People section needs: suggested people (with why and what
 * they'd post about), and accounts that could be a person's own (not the
 * business's, not already someone else's).
 */
export async function peopleOverview(workspaceId, businessId) {
  const [business, accounts, personas] = await Promise.all([
    readBusinessRecord(workspaceId, businessId),
    deps.accounts(workspaceId),
    deps.personas(workspaceId),
  ]);
  const taken = new Set([
    ...Object.values(business.accounts || {}).map((link) => link.accountId),
    ...personas.flatMap((persona) => Object.values(persona.accounts || {}).map((link) => link?.accountId)),
  ]);
  return {
    suggestions: suggestedPeople(business).map((role) => ({ ...role, topics: topicChoices(business, role.id) })),
    otherTopics: topicChoices(business, ""),
    // What people do at this kind of business, for "Someone else".
    roles: businessType(business.type).team.filter((role) => role.id !== "owner").map((role) => role.role),
    accounts: accounts.filter((account) => !taken.has(account.id) && account.enabled !== false).map((account) => ({ id: account.id, app: account.platform, name: account.name, handle: account.handle })),
  };
}

/** Their voice and a sample post, to check before adding them. Without the AI, a plain voice from the business. */
export async function draftPerson(workspaceId, businessId, input = {}) {
  const business = await readBusinessRecord(workspaceId, businessId);
  const person = cleanPersonInput(input);
  if (!person.name) throw peopleError("What's their name?");
  let raw = null;
  try {
    raw = await deps.ai(personDraftPrompt({ business, person }));
  } catch {
    raw = null;
  }
  const draft = personDraft(business, person, raw);
  return { draft: { name: draft.name, roleId: draft.roleId, role: draft.role, topics: draft.topics, writer: draft.writer, about: draft.about, voice: draft.voice, sample: draft.sample, skill: draft.skill } };
}

/**
 * Adds the person and links them to this business. Only with their OK: their
 * accounts are theirs. Posts the AI writes for them wait a week for a check.
 */
export async function addPerson(principal, businessId, input = {}, { canUseApp = () => true } = {}) {
  if (input.consent !== true) throw peopleError("Ask them first: nothing is posted from someone's own accounts without their OK.");
  const business = await readBusinessRecord(principal.workspaceId, businessId);
  const person = cleanPersonInput(input);
  if (!person.name) throw peopleError("What's their name?");
  const choices = await deps.accounts(principal.workspaceId);
  const accounts = {};
  for (const accountId of Array.isArray(input.accountIds) ? input.accountIds : []) {
    const account = choices.find((item) => item.id === accountId);
    if (!account) throw peopleError("One of those accounts isn't connected any more. Reload and try again.");
    if (Object.values(business.accounts || {}).some((link) => link.accountId === accountId)) throw peopleError(`That's ${business.name}'s own account. Pick ${person.name}'s own.`);
    if (accounts[account.platform]) throw peopleError(`Pick one ${account.platform} account for ${person.name}.`);
    if (!canUseApp(account.platform)) throw peopleError(`Your role can't post on ${account.platform}, so it can't link ${person.name}'s ${account.platform} account.`, 403);
    accounts[account.platform] = { accountId };
  }
  const skill = String(input.skill || "").trim() || personDraft(business, person).skill;
  const created = await deps.create(principal, {
    name: person.name,
    skill,
    timeZone: business.timeZone,
    accounts,
    autoFill: person.writer === "ai",
    cadence: person.writer === "ai" ? personCadence(business, Object.keys(accounts)) : {},
    consent: true,
    holdFirstWeek: person.writer === "ai",
  });
  await changeBusinessRecord(principal.workspaceId, businessId, (target, document) => {
    const known = document.businesses.flatMap((item) => item.staffPersonaIds);
    setBusinessStaff(document, businessId, [...target.staffPersonaIds, created.id], { knownPersonaIds: [...known, created.id] });
    target.staffRoles = { ...(target.staffRoles || {}), [created.id]: { roleId: person.roleId || "other", role: person.role || "" } };
  });
  return { person: { id: created.id, name: created.name }, ...(await getBusiness(principal.workspaceId, businessId)) };
}

// ---------------------------------------------------------------------------
// A person's profile: their photo, name, role and who writes, and (with their
// OK) their photo as the business's presenter for marketing videos.

const PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

async function staffMember(workspaceId, businessId, personaId) {
  const business = await readBusinessRecord(workspaceId, businessId);
  if (!business.staffPersonaIds.includes(personaId)) throw peopleError(`They aren't one of ${business.name}'s people any more.`, 404);
  const persona = (await deps.personas(workspaceId)).find((item) => item.id === personaId);
  if (!persona) throw peopleError("That person doesn't exist any more.", 404);
  return { business, persona };
}

function profileOf(business, persona) {
  return {
    id: persona.id,
    name: persona.name,
    roleId: business.staffRoles?.[persona.id]?.roleId || "other",
    role: business.staffRoles?.[persona.id]?.role || "",
    writer: persona.autoFill === false ? "self" : "ai",
    apps: persona.linkedApps || [],
    photo: Boolean(persona.profile?.hasPhoto),
    photoVersion: persona.profile?.savedAt || "",
    folderUrl: persona.profile?.folderUrl || "",
    isAvatar: business.avatar?.personaId === persona.id,
  };
}

/** One person's profile, and whether photos can be saved (they go in the company's Google Drive). */
export async function personProfile(workspaceId, businessId, personaId) {
  const { business, persona } = await staffMember(workspaceId, businessId, personaId);
  const drive = await deps.driveStatus(workspaceId).catch(() => ({ ready: false, reason: "Google Drive isn't reachable right now." }));
  return { person: profileOf(business, persona), drive: { ready: Boolean(drive.ready), reason: drive.ready ? "" : drive.reason || "" } };
}

/** Changes their name, role or who writes their posts. */
export async function updatePersonProfile(principal, businessId, personaId, input = {}) {
  const { business, persona } = await staffMember(principal.workspaceId, businessId, personaId);
  const change = {};
  if (input.name !== undefined) {
    const name = cleanPersonInput({ name: input.name }).name;
    if (!name) throw peopleError("What's their name?");
    if (name !== persona.name) change.name = name;
  }
  if (input.writer !== undefined) {
    const ai = input.writer !== "self";
    if (ai !== (persona.autoFill !== false)) {
      change.autoFill = ai;
      change.cadence = ai ? personCadence(business, persona.linkedApps || []) : {};
    }
  }
  if (Object.keys(change).length) await deps.update(principal, personaId, change);
  if (input.role !== undefined || change.name) {
    const role = cleanPersonInput({ role: input.role }).role;
    await changeBusinessRecord(principal.workspaceId, businessId, (target) => {
      if (input.role !== undefined) target.staffRoles = { ...(target.staffRoles || {}), [personaId]: { roleId: target.staffRoles?.[personaId]?.roleId || "other", role } };
      if (change.name && target.avatar?.personaId === personaId) target.avatar = { ...target.avatar, name: change.name };
    });
  }
  return personProfile(principal.workspaceId, businessId, personaId);
}

/** The bytes of an uploaded photo, from a data URL ("data:image/jpeg;base64,…"). */
export function photoFromDataUrl(dataUrl) {
  const match = /^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ""));
  if (!match || !PHOTO_TYPES[match[1]]) throw peopleError("Choose a JPG, PNG or WebP photo.");
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length) throw peopleError("That photo is empty. Choose another.");
  if (bytes.length > MAX_PHOTO_BYTES) throw peopleError("That photo is over 5 MB. Choose a smaller one.");
  return { mimeType: match[1], bytes };
}

/** Saves their photo in the company's Google Drive (Personas / their name) and shows it on their profile. */
export async function uploadPersonPhoto(principal, businessId, personaId, { dataUrl } = {}, { member = null } = {}) {
  const { persona } = await staffMember(principal.workspaceId, businessId, personaId);
  const photo = photoFromDataUrl(dataUrl);
  const drive = await deps.driveStatus(principal.workspaceId);
  if (!drive.ready) throw peopleError(drive.reason || "Connect Google Drive first, so photos have somewhere to go.", 409);
  const saved = await deps.saveToDrive(principal.workspaceId, ["Personas", persona.name], [{ name: `${persona.name} - profile photo.${PHOTO_TYPES[photo.mimeType]}`, mimeType: photo.mimeType, bytes: photo.bytes }], { member });
  const fileId = saved.files?.[0]?.id || saved.files?.[0]?.fileId;
  if (!fileId) throw peopleError("Google Drive didn't save the photo. Try again.", 502);
  await deps.setPhoto(principal.workspaceId, personaId, { photoFileId: fileId, folderUrl: saved.folderUrl || "" });
  return personProfile(principal.workspaceId, businessId, personaId);
}

/**
 * Their photo becomes the business's presenter for marketing videos (HeyGen,
 * Higgsfield). Only with their OK. They stay one of the people and keep posting.
 */
export async function makePersonAvatar(principal, businessId, personaId, { consent } = {}) {
  if (consent !== true) throw peopleError("Ask them first: an AI video version of someone needs their OK.");
  const { persona } = await staffMember(principal.workspaceId, businessId, personaId);
  if (!persona.profile?.hasPhoto) throw peopleError(`Add a clear photo of ${persona.name} first. The videos are made from it.`);
  return deps.makeAvatar(principal, businessId, personaId, { fromPerson: true });
}
