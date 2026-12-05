// The people who post for a business persona, made simple: who to add
// (suggested from the kind of business), and a person's voice and plan made
// from a few easy answers. Pure: people-store.js asks the AI and saves.

import { businessType } from "./business-types.js";
import { businessSkill, listOf } from "./business-model.js";
import { normalizeCadence, skillFromAnswers } from "../../../services/publishing/queue-runner/shared/personas.js";

const text = (value, limit) => String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, limit);

/** Posts a week on each of a person's own apps: gentle, so it fits around their work. */
const PER_WEEK = 3;
const DEFAULT_TIME = "18:30";

/**
 * Who could post for this business, from its kind, with a reason; roles
 * already filled are left out ("Someone else" is always offered by the page).
 */
export function suggestedPeople(business) {
  const filled = new Set(Object.values(business.staffRoles || {}).map((entry) => entry.roleId));
  return businessType(business.type).team
    .filter((role) => !filled.has(role.id))
    .map((role) => ({ ...role, why: role.why, topics: [...role.topics] }));
}

/** What they could post about: their role's topics first, then the business's own themes. */
export function topicChoices(business, roleId) {
  const type = businessType(business.type);
  const role = type.team.find((item) => item.id === roleId);
  return [...new Set([...(role?.topics || []), ...(business.profile?.themes || []), ...type.themes])].slice(0, 8);
}

/** The answers about a new person, cleaned. */
export function cleanPersonInput(input = {}) {
  return {
    name: text(input.name, 80).replace(/\s+/g, " "),
    roleId: text(input.roleId, 40),
    role: text(input.role, 80),
    topics: listOf(input.topics, 8, 80),
    writer: input.writer === "self" ? "self" : "ai",
  };
}

/** What the AI is asked: the person's voice, in a few lines, and one sample post. */
export function personDraftPrompt({ business, person }) {
  return [
    `${person.name} posts on social media for ${business.name}, as themselves, in their own voice. Their role: ${person.role || "team member"}.`,
    "This is the business:",
    "",
    businessSkill(business),
    "",
    `They'll post about: ${person.topics.join("; ") || "their work at the business"}.`,
    "",
    "Write, in simple words, as JSON:",
    '- "about": one sentence on who they are at the business (first person, no invented facts, years or awards).',
    '- "audience": who their posts are for, in one sentence.',
    '- "voice": how they sound, in one sentence; a real person, warmer and more personal than the business page.',
    '- "avoid": what they must never say, in one sentence (no invented prices, offers or claims; nothing about customers without their OK).',
    '- "sample": one example post of 30-60 words in their voice about one of their topics, with at most 2 hashtags.',
    "Answer with the JSON object only.",
  ].join("\n");
}

/** The person's skill (what the AI reads before writing for them) and a sample post. */
export function personDraft(business, person, raw = null) {
  const fromAi = raw && typeof raw === "object" ? raw : {};
  const type = businessType(business.type);
  const answers = {
    about: text(fromAi.about, 600) || `I'm ${person.name}, ${person.role ? `the ${person.role.toLowerCase()}` : "part of the team"} at ${business.name}. ${business.profile?.about || ""}`.trim(),
    audience: text(fromAi.audience, 400) || business.profile?.audience || type.audience,
    topics: person.topics.join("; "),
    voice: text(fromAi.voice, 400) || `Friendly and personal, like ${person.name} talking to ${type.words.people} they know. ${business.profile?.voice || ""}`.trim(),
    avoid: text(fromAi.avoid, 600) || business.profile?.avoid || type.avoid,
  };
  return {
    ...person,
    about: answers.about,
    audience: answers.audience,
    voice: answers.voice,
    avoid: answers.avoid,
    skill: skillFromAnswers(person.name, answers),
    sample: text(fromAi.sample, 800),
    fromAi: Boolean(text(fromAi.about, 600) || text(fromAi.sample, 800)),
  };
}

/** A plan for their own apps: a few posts a week at the business's usual time. */
export function personCadence(business, apps) {
  const usual = Object.values(business.cadence || {})[0]?.times?.[0] || DEFAULT_TIME;
  const cadence = {};
  for (const app of apps) {
    if (app === "reddit") continue;
    cadence[app] = { perWeek: PER_WEEK, times: [business.cadence?.[app]?.times?.[0] || usual] };
  }
  return normalizeCadence(cadence);
}
