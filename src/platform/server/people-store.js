import { setBusinessStaff } from "../personas/business-model.js";
import { businessType } from "../personas/business-types.js";
import { cleanPersonInput, personCadence, personDraft, personDraftPrompt, suggestedPeople, topicChoices } from "../personas/people-model.js";
import { changeBusinessRecord, geminiJson, getBusiness, readBusinessRecord } from "./businesses-store.js";
import { createPersona, listPersonaViews, personaAccountChoices } from "./personas-store.js";

// Adding the people who post for a business persona, the simple way: who to
// add (suggested from the kind of business), a few easy answers, their voice
// and a sample post written for a check, then they're added and linked.

let deps = {
  ai: geminiJson,
  accounts: personaAccountChoices,
  personas: listPersonaViews,
  create: createPersona,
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
