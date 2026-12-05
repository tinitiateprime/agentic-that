// Business personas: a restaurant, a clothing shop, a salon… that AgenticThat
// builds a whole solution around (its posts, link page, Google profile,
// website, WhatsApp and phone). A workspace can have several. The people who
// post for a business (personas-model.js) are its staff voices.
//
// Pure: businesses-store.js reads and saves. Businesses are kept in their own
// document, so the people personas and their posting work exactly as before.

import { randomUUID } from "node:crypto";
import { normalizeCadence, PERSONA_APPS, validTimeZone, APP_LABELS } from "../../../services/publishing/queue-runner/shared/personas.js";
import { BUSINESS_TYPES, businessType, isBusinessType } from "./business-types.js";

export const MAX_BUSINESSES = 20;

const nowIso = (now) => new Date(now).toISOString();
const newId = () => `business_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
const text = (value, limit) => String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, limit);

export class BusinessInputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function emptyBusinessesDocument() {
  return { version: 1, businesses: [] };
}

export function coerceBusinessesDocument(value) {
  const businesses = Array.isArray(value?.businesses) ? value.businesses.filter((item) => item && typeof item.id === "string") : [];
  return { version: 1, businesses };
}

// ---------------------------------------------------------------------------
// The profile: one place for what every part of the solution needs to know.

/** Items typed one per line or separated by ";". */
export function listOf(value, limit = 12, size = 120) {
  const items = Array.isArray(value) ? value : String(value ?? "").split(/\s*(?:;|\n)\s*/);
  return [...new Set(items.map((item) => text(String(item).replace(/^[-•*]\s*/, ""), size)).filter(Boolean))].slice(0, limit);
}

function cleanUrl(value, label) {
  const raw = text(value, 500);
  if (!raw) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw new BusinessInputError(`${label} isn't a web address.`);
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new BusinessInputError(`${label} must start with https://.`);
  return url.toString();
}

function cleanPhone(value, label) {
  const raw = text(value, 40);
  if (!raw) return "";
  const digits = raw.replace(/[^\d]/g, "");
  if (digits.length < 6 || digits.length > 15 || !/^\+?[\d\s().-]+$/.test(raw)) throw new BusinessInputError(`${label} doesn't look right. Use digits, with the country code if you like (+91 98450 12345).`);
  return raw;
}

function cleanEmail(value) {
  const email = text(value, 254).toLowerCase();
  if (!email) return "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BusinessInputError("The email address doesn't look right.");
  return email;
}

const PROFILE_TEXT = { about: 1200, audience: 400, voice: 400, avoid: 600, address: 300, city: 80, hours: 400, priceRange: 80 };
const PROFILE_URLS = { mapsUrl: "The Google Maps link", website: "The website", bookingUrl: "The booking or order link" };
const PROFILE_PHONES = { phone: "The phone number", whatsapp: "The WhatsApp number" };

/** The profile fields given in `input`, cleaned. Fields not given are left out. */
function cleanProfile(input = {}) {
  const profile = {};
  for (const [field, limit] of Object.entries(PROFILE_TEXT)) if (input[field] !== undefined) profile[field] = text(input[field], limit);
  for (const [field, label] of Object.entries(PROFILE_URLS)) if (input[field] !== undefined) profile[field] = cleanUrl(input[field], label);
  for (const [field, label] of Object.entries(PROFILE_PHONES)) if (input[field] !== undefined) profile[field] = cleanPhone(input[field], label);
  if (input.email !== undefined) profile.email = cleanEmail(input.email);
  if (input.offerings !== undefined) profile.offerings = listOf(input.offerings, 20, 120);
  if (input.themes !== undefined) profile.themes = listOf(input.themes, 8, 80);
  return profile;
}

function cleanName(value) {
  const name = text(value, 80).replace(/\s+/g, " ");
  if (!name) throw new BusinessInputError("Give the business a name.");
  return name;
}

function cleanType(value) {
  const id = text(value, 40);
  if (!isBusinessType(id)) throw new BusinessInputError(`Choose what kind of business it is: ${BUSINESS_TYPES.map((type) => type.label).join(", ")}.`);
  return id;
}

/** The brand accounts as { app: { accountId, linkedinPageId? } }, one per app. */
export function cleanAccounts(value) {
  const accounts = {};
  for (const app of PERSONA_APPS) {
    const entry = value?.[app];
    const accountId = text(entry?.accountId ?? entry, 120);
    if (!accountId) continue;
    accounts[app] = { accountId };
    const pageId = text(entry?.linkedinPageId, 180);
    if (app === "linkedin" && pageId) accounts[app].linkedinPageId = pageId;
  }
  return accounts;
}

export function newBusiness(input, { userId, now = Date.now() } = {}) {
  const created = nowIso(now);
  const type = cleanType(input.type);
  const defaults = businessType(type);
  const profile = {
    about: "", offerings: [], audience: "", voice: "", avoid: "", themes: [],
    address: "", city: "", mapsUrl: "", hours: "", priceRange: "",
    phone: "", whatsapp: "", email: "", website: "", bookingUrl: "",
    // The profile's fields, given in `profile` (as when changing a business) or at the top.
    ...cleanProfile({ ...input, ...(input.profile || {}) }),
  };
  // What the person left empty comes from the business type, so the posts have a voice from day one.
  if (!profile.audience) profile.audience = defaults.audience;
  if (!profile.voice) profile.voice = defaults.voice;
  if (!profile.avoid) profile.avoid = defaults.avoid;
  if (!profile.themes.length) profile.themes = [...defaults.themes];
  const cadence = normalizeCadence(input.cadence);
  return {
    id: newId(),
    name: cleanName(input.name),
    type,
    oneLine: text(input.oneLine, 300),
    profile,
    timeZone: validTimeZone(input.timeZone),
    cadence: Object.keys(cadence).length ? cadence : normalizeCadence(defaults.cadence),
    accounts: cleanAccounts(input.accounts),
    staffPersonaIds: [],
    createdByUserId: userId || null,
    createdAt: created,
    updatedAt: created,
  };
}

/** Changes a business. Only the fields given change. */
export function updateBusiness(business, input, { now = Date.now() } = {}) {
  if (input.name !== undefined) business.name = cleanName(input.name);
  if (input.type !== undefined) business.type = cleanType(input.type);
  if (input.oneLine !== undefined) business.oneLine = text(input.oneLine, 300);
  if (input.timeZone !== undefined) business.timeZone = validTimeZone(input.timeZone);
  if (input.cadence !== undefined) business.cadence = normalizeCadence(input.cadence);
  if (input.accounts !== undefined) business.accounts = cleanAccounts(input.accounts);
  if (input.skippedSteps !== undefined) setSkippedSteps(business, input.skippedSteps, { now });
  const profile = cleanProfile(input.profile || {});
  business.profile = { ...business.profile, ...profile };
  business.updatedAt = nowIso(now);
  return business;
}

// ---------------------------------------------------------------------------
// Staff voices: the people personas who post for a business. A person posts
// for one business at most.

/** Sets who posts for this business; anyone moved here leaves their old business. */
export function setBusinessStaff(document, businessId, personaIds, { knownPersonaIds, now = Date.now() } = {}) {
  const business = document.businesses.find((item) => item.id === businessId);
  if (!business) throw Object.assign(new Error("This persona no longer exists."), { status: 404 });
  const known = new Set(knownPersonaIds || []);
  const wanted = [...new Set((Array.isArray(personaIds) ? personaIds : []).map((id) => text(id, 80)).filter(Boolean))];
  const unknown = wanted.filter((id) => !known.has(id));
  if (unknown.length) throw new BusinessInputError("One of those people is no longer a persona. Reload and try again.");
  for (const other of document.businesses) {
    if (other.id === businessId) continue;
    const before = other.staffPersonaIds.length;
    other.staffPersonaIds = other.staffPersonaIds.filter((id) => !wanted.includes(id));
    if (other.staffRoles) for (const id of wanted) delete other.staffRoles[id];
    if (other.staffPersonaIds.length !== before) other.updatedAt = nowIso(now);
  }
  business.staffPersonaIds = wanted;
  // Each person's role here ("Head chef"), kept only for people still here.
  business.staffRoles = Object.fromEntries(Object.entries(business.staffRoles || {}).filter(([id]) => wanted.includes(id)));
  business.updatedAt = nowIso(now);
  return business;
}

/** The business a person posts for, or null. */
export function businessOfPersona(businesses, personaId) {
  return businesses.find((business) => business.staffPersonaIds.includes(personaId)) || null;
}

// ---------------------------------------------------------------------------
// The business's skill: what the AI reads before writing its brand posts,
// replies and pages.

export function businessSkill(business) {
  const type = businessType(business.type);
  const profile = business.profile || {};
  const bullets = (items) => items.map((item) => `- ${item}`).join("\n");
  const facts = [
    profile.address && `Address: ${profile.address}`,
    profile.city && !profile.address && `City: ${profile.city}`,
    profile.hours && `Hours: ${profile.hours}`,
    profile.phone && `Phone: ${profile.phone}`,
    profile.whatsapp && `WhatsApp: ${profile.whatsapp}`,
    profile.website && `Website: ${profile.website}`,
    profile.bookingUrl && `Booking or orders: ${profile.bookingUrl}`,
    profile.priceRange && `Prices: ${profile.priceRange}`,
  ].filter(Boolean);
  return [
    `# ${business.name}`,
    "",
    `A ${type.label.toLowerCase()}. ${profile.about || business.oneLine || ""}`.trim(),
    "",
    "## Who we talk to",
    profile.audience || type.audience,
    "",
    `## ${type.offeringsLabel}`,
    profile.offerings?.length ? bullets(profile.offerings) : "Not filled in yet: don't name specific items.",
    "",
    "## What we post about",
    bullets(profile.themes?.length ? profile.themes : type.themes),
    "",
    "## How we sound",
    profile.voice || type.voice,
    "",
    "## Facts we can share",
    facts.length ? bullets(facts) : "None yet: never make up an address, hours, prices or a phone number.",
    "",
    "## Never",
    profile.avoid || type.avoid,
    "- Never invent facts, prices, offers, dates, links or phone numbers that aren't listed above.",
    "- Never repeat a post that was already published.",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Making a business from one line: the AI fills in the profile for a check.

export function businessDraftPrompt(oneLine, typeHint = "") {
  return [
    "You set up the marketing profile of a real business, brand or creator from one line its owner wrote.",
    `The owner wrote: ${text(oneLine, 300)}`,
    typeHint && isBusinessType(typeHint) ? `The owner says it is a: ${businessType(typeHint).label}.` : "",
    "",
    "Answer as JSON with these fields:",
    `- "type": one of ${BUSINESS_TYPES.map((type) => `"${type.id}"`).join(", ")} (${BUSINESS_TYPES.map((type) => `${type.id} = ${type.label}`).join("; ")}).`,
    '- "name": the business name if the owner gave one, else a short fitting name.',
    '- "about": 2 sentences about the business, from what the owner wrote. Don\'t invent awards, years, numbers or prices.',
    '- "city": the city or area if the owner gave one, else "".',
    '- "offerings": 3 to 8 things it sells or offers, as an array of short strings. Only things that fit what the owner wrote.',
    '- "audience": who its customers are, in one sentence.',
    '- "voice": how its posts should sound, in one sentence.',
    '- "avoid": what its posts must never say or do, in one sentence.',
    '- "themes": 4 to 6 short themes its social media posts rotate through.',
    '- "samples": 3 example posts it could publish this week, as an array of { "app", "day", "text" }. "app" is one of "instagram", "facebook", "linkedin", "x", "youtube" or "google" (a Google Business update, only for a business people visit), each used once, the ones that fit it best. "day" is a weekday (Mon to Sun), in order. "text" is 25 to 60 words in its voice, about one of its themes; no hashtags on google, at most 3 elsewhere. Never invent prices, offers, dates or phone numbers.',
    "Answer with the JSON object only.",
  ].filter(Boolean).join("\n");
}

/** The AI's answer as the fields of a new business, or null when it's unusable. */
export function readBusinessDraft(raw, oneLine = "") {
  if (!raw || typeof raw !== "object") return null;
  const name = text(raw.name, 80).replace(/\s+/g, " ");
  if (!name) return null;
  return {
    type: isBusinessType(raw.type) ? raw.type : "other",
    name,
    oneLine: text(oneLine, 300),
    about: text(raw.about, 1200),
    city: text(raw.city, 80),
    offerings: listOf(raw.offerings, 8, 120),
    audience: text(raw.audience, 400),
    voice: text(raw.voice, 400),
    avoid: text(raw.avoid, 600),
    themes: listOf(raw.themes, 6, 80),
    samples: readSamples(raw.samples),
  };
}

const SAMPLE_APPS = { instagram: "Instagram", facebook: "Facebook", google: "Google", linkedin: "LinkedIn", x: "X", youtube: "YouTube" };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The AI's example posts, for the preview before a persona is made (never posted). */
function readSamples(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const app = String(item?.app || "").toLowerCase().replace(/[^a-z]/g, "");
      const day = WEEKDAYS.find((name) => String(item?.day || "").toLowerCase().startsWith(name.toLowerCase())) || "";
      return { app: SAMPLE_APPS[app] ? app : "instagram", appLabel: SAMPLE_APPS[app] || "Instagram", day, text: text(item?.text, 600) };
    })
    .filter((item) => item.text)
    .slice(0, 3);
}

// ---------------------------------------------------------------------------
// The persona's home: a short guided path, one step at a time, then what's
// coming. A step is done by doing it, or (if optional) by skipping it.

export const STEP_IDS = ["accounts", "google", "contact", "people", "posts"];
const OPTIONAL_STEPS = new Set(["google", "people"]);

const capitalize = (value) => String(value || "").charAt(0).toUpperCase() + String(value || "").slice(1);

/** What the profile still needs before the AI can write well about the business. */
export function profileGaps(business) {
  const profile = business.profile || {};
  const type = businessType(business.type);
  const gaps = [];
  if (!profile.about) gaps.push("a short description");
  if (!profile.offerings?.length) gaps.push(type.offeringsLabel.toLowerCase());
  if (type.local && !profile.address && !profile.city) gaps.push("where it is");
  if (type.local && !profile.phone && !profile.whatsapp) gaps.push("a phone or WhatsApp number");
  if (!type.local && !profile.email && !profile.whatsapp && !profile.website) gaps.push("an email, WhatsApp or website");
  return gaps;
}

/** How customers reach the business: what's missing. Creators and online brands need no address or hours. */
function contactGaps(business) {
  const profile = business.profile || {};
  const gaps = [];
  if (!businessType(business.type).local) {
    if (!profile.email && !profile.whatsapp && !profile.website && !profile.bookingUrl) gaps.push("an email, WhatsApp or website");
    return gaps;
  }
  if (!profile.phone && !profile.whatsapp) gaps.push("a phone or WhatsApp number");
  if (!profile.address && !profile.mapsUrl) gaps.push("the address or Google Maps link");
  if (!profile.hours) gaps.push("opening hours");
  return gaps;
}

/** Marks optional steps as skipped (or not). Unknown or required steps are ignored. */
export function setSkippedSteps(business, steps, { now = Date.now() } = {}) {
  business.skippedSteps = [...new Set((Array.isArray(steps) ? steps : []).filter((step) => OPTIONAL_STEPS.has(step)))];
  business.updatedAt = nowIso(now);
  return business;
}

/**
 * The guided steps, in order, each { id, title, detail, done, optional, skipped, action }.
 * `action` is where the step is done: a tab of the persona.
 * @param {any} business
 * @param {{ staff?: Array<{ id: string, name: string }>, linkedApps?: string[], upcoming?: number }} state
 */
export function journeySteps(business, { staff = [], linkedApps = [], upcoming = 0 } = {}) {
  const skipped = new Set(business.skippedSteps || []);
  const type = businessType(business.type);
  const appNames = linkedApps.map((app) => APP_LABELS[app] || app).join(", ");
  const contact = contactGaps(business);
  const steps = [
    {
      id: "accounts",
      minutes: 2,
      title: "Connect your accounts",
      detail: linkedApps.length ? `Posting on ${appNames}.` : `Choose ${business.name}'s own Instagram, Facebook and other accounts.`,
      done: linkedApps.length > 0,
      action: "accounts",
    },
    {
      id: "google",
      minutes: 1,
      title: `Put ${business.name} on Google Maps`,
      detail: business.google?.accountId
        ? `Connected${business.google.name ? `: ${business.google.name}` : ""}.`
        : `${capitalize(type.words.people)} nearby find you on Google, and your address, phone and hours fill in by themselves. Optional.`,
      done: Boolean(business.google?.accountId),
      optional: true,
      action: "google",
    },
    {
      id: "contact",
      minutes: 2,
      title: `Add how ${type.words.people} reach you`,
      detail: contact.length ? `Add ${contact.join(", ")}. Posts, replies and pages use them instead of guessing.` : "Phone, address and hours are in.",
      done: contact.length === 0,
      action: "profile",
    },
    {
      id: "people",
      minutes: 2,
      title: "Add the people who post for you",
      detail: staff.length ? staff.map((person) => person.name).join(", ") : "Like the head chef or the store manager, posting in their own voice. Optional.",
      done: staff.length > 0,
      optional: true,
      action: "people",
    },
    {
      id: "posts",
      minutes: 3,
      title: "Plan this week's posts",
      detail: upcoming
        ? `${upcoming} post${upcoming === 1 ? "" : "s"} in the next 7 days.`
        : `Nothing planned for the next 7 days. Write your first post about ${type.words.thing}: the AI drafts it in your voice.`,
      done: upcoming > 0,
      action: "posts",
    },
  ];
  return steps
    // Google Business is for a place people visit; a creator sees it only if already connected.
    .filter((step) => step.id !== "google" || type.local || step.done)
    .map((step) => ({ ...step, optional: Boolean(step.optional), skipped: !step.done && skipped.has(step.id) }));
}

/** The first step still to do (skipped optional steps don't count), or null when all are done. */
export function nextStep(steps) {
  return steps.find((step) => !step.done && !step.skipped) || null;
}

/** What AgenticThat builds next for the persona, with what it does for this kind of business. */
export function comingSoon(business) {
  const type = businessType(business.type);
  return [
    { id: "avatar", label: "AI character", use: "A face and voice for the business in reels, chats and calls" },
    { id: "link", label: "Link page", use: type.uses.link },
    { id: "website", label: "Website", use: type.uses.website },
    { id: "whatsapp", label: "WhatsApp", use: type.uses.whatsapp },
    { id: "phone", label: "Phone", use: type.uses.phone },
  ];
}

export function businessView(business, { staff = [], linkedApps = [], upcoming = 0 } = {}) {
  const type = businessType(business.type);
  const steps = journeySteps(business, { staff, linkedApps, upcoming });
  return {
    id: business.id,
    name: business.name,
    type: business.type,
    typeLabel: type.label,
    words: type.words,
    oneLine: business.oneLine,
    profile: business.profile,
    timeZone: business.timeZone,
    cadence: business.cadence,
    accounts: business.accounts,
    google: business.google?.accountId ? { name: business.google.name || "", connectedAt: business.google.connectedAt || null } : null,
    // The AI presenter for its marketing videos (made with the avatar maker; never posts by itself).
    avatar: business.avatar?.personaId ? { personaId: business.avatar.personaId, name: business.avatar.name || "", linkedAt: business.avatar.linkedAt || null, fromPerson: Boolean(business.avatar.fromPerson) } : null,
    staff,
    skill: businessSkill(business),
    gaps: profileGaps(business),
    steps,
    next: nextStep(steps),
    comingSoon: comingSoon(business),
    createdAt: business.createdAt,
    updatedAt: business.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Which posts belong to a persona: its people's posts, and posts on its own
// accounts. When the workspace has a single persona, every brand post is its own.

/** @returns {{ personaIds: Set<string>, accountIds: Set<string> | null }} accountIds null = every brand post */
export function postOwnership(business, businesses) {
  const personaIds = new Set(business.staffPersonaIds || []);
  if (businesses.length <= 1) return { personaIds, accountIds: null };
  return { personaIds, accountIds: new Set(Object.values(business.accounts || {}).map((link) => link.accountId)) };
}

/** Whether a calendar post ({ personaId, accountId, pillar }) belongs to the persona. */
export function ownsPost({ personaIds, accountIds }, post) {
  if (post.personaId) return personaIds.has(post.personaId);
  return accountIds === null || (Boolean(post.accountId) && accountIds.has(post.accountId));
}
