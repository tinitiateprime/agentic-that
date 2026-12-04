// Personas on the website: the persona records and their schedule rows, and
// the plan that turns rows into the workspace's scheduled posts. Everything
// here is pure; personas-store.js reads and saves, and runs the plan.

import { randomUUID } from "node:crypto";
import {
  APP_LABELS,
  appLabel,
  checkRows,
  FIRST_WEEK_HOLD_MS,
  MAX_ROWS_PER_PERSONA,
  MAX_SKILL_CHARS,
  normalizeCadence,
  parseApp,
  PERSONA_APPS,
  rowStatus,
  utcToZoned,
  validTimeZone,
  zonedToUtcIso,
  isDate,
  isTime,
  addDays,
  mediaKindOf,
  mediaMimeType,
  youtubeParts,
  DEFAULT_PICTURE_APPS,
  NEEDS_PICTURE_APPS,
} from "../../../services/publishing/queue-runner/shared/personas.js";

export const MAX_PERSONAS = 50;
const HISTORY_SIZE = 40;
const KEEP_POSTED_DAYS = 30;

const nowIso = (now) => new Date(now).toISOString();
const newId = (prefix) => `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
const text = (value, limit) => String(value ?? "").replace(/\r\n?/g, "\n").trim().slice(0, limit);

export class PersonaInputError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

export function emptyPersonasDocument() {
  return { version: 1, personas: [], uploadPillars: {} };
}

export function coercePersonasDocument(value) {
  const personas = Array.isArray(value?.personas) ? value.personas.filter((item) => item && typeof item.id === "string") : [];
  // Labels for posts made in Publishing on a persona's account (persona rows keep their own).
  const uploadPillars = {};
  for (const [id, pillar] of Object.entries(value?.uploadPillars || {})) {
    if (PERSON_PILLARS.includes(pillar)) uploadPillars[id] = pillar;
  }
  return { version: 1, personas, uploadPillars };
}

// ---------------------------------------------------------------------------
// Content kinds. A persona's posts are about their niche (their work and
// expertise) or personal (their own life). The company's own accounts post
// brand content. The label only organises the calendar; it never changes a post.

export const PERSON_PILLARS = ["niche", "personal"];

export function pillarOf(value) {
  return value === "personal" ? "personal" : "niche";
}

/** Labels a persona's post. Doesn't count as a change to the post, so it's never re-sent. */
export function setRowPillar(persona, rowId, pillar) {
  if (!PERSON_PILLARS.includes(pillar)) throw new PersonaInputError("Choose Niche or Personal.");
  const row = persona.rows.find((item) => item.id === rowId && !item.deleted);
  if (!row) throw Object.assign(new Error("This post no longer exists."), { status: 404 });
  row.pillar = pillar;
  return row;
}

// ---------------------------------------------------------------------------
// The person's own login. A persona can be linked to one company member (with
// the "Persona (own posts only)" role), who then sees and adds only its posts.

export function normalizeMemberEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new PersonaInputError("Enter the person's email address.");
  return email;
}

/** The personas this signed-in member is linked to: by their user id, or by the email they were invited at. */
export function personasOfMember(personas, { userId, email }) {
  const mail = String(email || "").trim().toLowerCase();
  return personas.filter((persona) => {
    const member = persona.member;
    if (!member) return false;
    if (member.userId && userId) return member.userId === String(userId);
    return Boolean(mail) && member.email === mail;
  });
}

/** What the website shows about the person's login. */
export function memberView(member) {
  if (!member?.email) return null;
  return {
    email: member.email,
    status: member.userId ? "joined" : "invited",
    invitedAt: member.invitedAt || null,
    joinedAt: member.joinedAt || null,
  };
}

// ---------------------------------------------------------------------------
// Persona settings

function cleanName(value) {
  const name = text(value, 80).replace(/\s+/g, " ");
  if (!name) throw new PersonaInputError("Give the persona a name.");
  return name;
}

/** The linked accounts as { app: { accountId, linkedinPageId? } }, one per app. */
function cleanAccounts(value) {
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

/** Apps whose planned posts get a picture. Instagram and YouTube always do: they can't post text alone. */
export function normalizePictureApps(value) {
  const chosen = Array.isArray(value) ? value.filter((app) => PERSONA_APPS.includes(app)) : DEFAULT_PICTURE_APPS;
  return [...new Set([...NEEDS_PICTURE_APPS, ...chosen])];
}

function pictureAppsOf(persona) {
  return normalizePictureApps(persona.pictureApps);
}

export function newPersona(input, { userId, now = Date.now() }) {
  const created = nowIso(now);
  const name = cleanName(input.name);
  // A person who posts their own posts needs no voice for the AI: just a name and accounts.
  const autoFill = input.autoFill !== false;
  const persona = {
    id: newId("persona"),
    name,
    skill: text(input.skill, MAX_SKILL_CHARS) || (autoFill ? "" : `# ${name}`),
    skillUpdatedAt: created,
    timeZone: validTimeZone(input.timeZone),
    cadence: normalizeCadence(input.cadence),
    accounts: cleanAccounts(input.accounts),
    autoFill,
    pictureApps: normalizePictureApps(input.pictureApps),
    // The person agreed to have their own accounts posted from this company.
    consentedAt: input.consent === true ? created : null,
    /** Photos and videos stored for this persona, by file name (written only by the server). */
    library: /** @type {Record<string, any>} */ ({}),
    // The first week's posts wait for a check before they go out.
    holdUntil: input.holdFirstWeek === false ? null : new Date(now + FIRST_WEEK_HOLD_MS).toISOString(),
    fillRequestedAt: autoFill ? created : null,
    lastFilledAt: null,
    fillError: null,
    history: /** @type {string[]} */ ([]),
    skips: /** @type {string[]} */ ([]),
    mediaSeen: /** @type {string[]} */ ([]),
    rows: /** @type {any[]} */ ([]),
    createdByUserId: userId || null,
    createdAt: created,
    updatedAt: created,
  };
  if (!persona.skill) throw new PersonaInputError("The persona needs a skill: who it is and how it writes.");
  return persona;
}

/** Changes a persona's settings. Only the fields given change. */
export function updatePersonaSettings(persona, input, { now = Date.now() } = {}) {
  const stamp = nowIso(now);
  if (input.name !== undefined) persona.name = cleanName(input.name);
  if (input.skill !== undefined) {
    const skill = text(input.skill, MAX_SKILL_CHARS);
    if (!skill) throw new PersonaInputError("The skill can't be empty.");
    if (skill !== persona.skill) {
      persona.skill = skill;
      persona.skillUpdatedAt = input.skillUpdatedAt && Date.parse(input.skillUpdatedAt) ? new Date(input.skillUpdatedAt).toISOString() : stamp;
    }
  }
  if (input.timeZone !== undefined) persona.timeZone = validTimeZone(input.timeZone);
  if (input.cadence !== undefined) persona.cadence = normalizeCadence(input.cadence);
  if (input.accounts !== undefined) persona.accounts = cleanAccounts(input.accounts);
  if (input.autoFill !== undefined) persona.autoFill = input.autoFill !== false;
  if (input.pictureApps !== undefined) {
    persona.pictureApps = normalizePictureApps(input.pictureApps);
    // Planned posts that haven't got a picture yet follow the new choice.
    for (const row of persona.rows) {
      if (row.deleted || row.media || row.pictureMode === "ai") continue;
      row.pictureMode = persona.pictureApps.includes(row.app) ? "card" : "none";
    }
  }
  persona.updatedAt = stamp;
  return persona;
}

// ---------------------------------------------------------------------------
// Rows

/** A row's fields as stored. Unreadable dates, times and apps are kept as typed, so the sheet can show them with a warning. */
function cleanRowFields(fields) {
  const clean = {};
  if (fields.date !== undefined) clean.date = text(fields.date, 40);
  if (fields.time !== undefined) clean.time = text(fields.time, 40);
  if (fields.app !== undefined) clean.app = parseApp(fields.app) || text(fields.app, 40);
  if (fields.text !== undefined) clean.text = text(fields.text, 5000);
  if (fields.hold !== undefined) clean.hold = fields.hold === true;
  return clean;
}

function newRow(fields, { now, source, ideaId = null, versions = {} }) {
  const stamp = nowIso(now);
  return {
    id: newId("row"),
    ideaId,
    source,
    date: "",
    time: "",
    app: "",
    text: "",
    versions,
    hold: false,
    media: null,
    uploadId: null,
    note: null,
    createdAt: stamp,
    updatedAt: stamp,
    ...cleanRowFields(fields),
  };
}

/**
 * A dropped photo or video: its name in the persona's media folder, the copy
 * the Companion publishes from, and a fingerprint so it's only used once.
 */
function cleanMedia(value) {
  if (!value || typeof value !== "object") return null;
  const name = text(value.name, 200).replace(/[\\/]/g, "");
  const fileName = text(value.fileName, 200);
  const kind = mediaKindOf(name);
  if (!name || !kind || !/^[A-Za-z0-9._-]+$/.test(fileName) || mediaKindOf(fileName) !== kind) return null;
  return {
    name,
    kind,
    fileName,
    mimeType: mediaMimeType(fileName),
    size: Math.max(0, Math.round(Number(value.size) || 0)),
    sha256: /^[a-f0-9]{64}$/.test(String(value.sha256 || "")) ? String(value.sha256) : "",
  };
}

function cleanVersions(value) {
  const versions = {};
  for (const app of [...PERSONA_APPS, "card"]) {
    const post = text(value?.[app], 5000);
    if (post) versions[app] = post;
  }
  return versions;
}

function libraryMedia(persona, fileName) {
  const record = fileName ? persona.library?.[String(fileName)] : null;
  return record ? { ...record } : null;
}

/** "card" when the app gets pictures (unless the sender said "none"), else "none". */
function defaultPictureMode(persona, app, requested) {
  if (requested === "none" && !NEEDS_PICTURE_APPS.includes(app)) return "none";
  return pictureAppsOf(persona).includes(app) ? "card" : "none";
}

/**
 * Adds rows (from the sheet, the website or the AI). Rows written while the
 * first week is held are held too.
 */
export function addRows(persona, rows, { now = Date.now(), source = "app" } = {}) {
  const live = persona.rows.filter((row) => !row.deleted).length;
  if (live + rows.length > MAX_ROWS_PER_PERSONA) throw new PersonaInputError(`A persona can have at most ${MAX_ROWS_PER_PERSONA} posts in its schedule.`);
  const holding = Boolean(persona.holdUntil && Date.parse(persona.holdUntil) > now);
  // Photos and videos already turned into posts: a deleted post's file isn't used again.
  const seen = new Set(persona.mediaSeen || []);
  const added = rows.map((fields) => {
    const versions = cleanVersions(fields.versions);
    const fromAi = fields.source === "ai" || fields.source === "media";
    const row = newRow(fields, { now, source: fromAi ? fields.source : source, ideaId: text(fields.ideaId, 80) || null, versions });
    if (!row.text && versions[row.app]) row.text = versions[row.app];
    // A stored photo or video is named by its file name; the server's record is used, never the sender's.
    row.media = libraryMedia(persona, fields.mediaRef) || cleanMedia(fields.media);
    if (row.media?.sha256) seen.add(row.media.sha256);
    row.pictureMode = row.media ? "own" : defaultPictureMode(persona, row.app, fields.pictureMode);
    row.pictureRequest = null;
    row.captionFromPicture = false;
    if (holding && fields.hold === undefined) row.hold = true;
    return row;
  });
  persona.mediaSeen = [...seen].slice(-500);
  persona.rows.push(...added);
  persona.updatedAt = nowIso(now);
  return added;
}

/**
 * Applies edits to rows. Newest edit wins: an edit made in the sheet before
 * the row last changed on the website (after the sheet was written) is
 * skipped. Rows whose post is already publishing or published don't change.
 * Returns what happened to each edit.
 */
export function applyRowEdits(persona, edits, { now = Date.now(), editedAt = now, baseWrittenAt = null, lockedRowIds = new Set() } = {}) {
  const outcomes = [];
  const editTime = Number.isFinite(Date.parse(editedAt)) ? Date.parse(editedAt) : Number(editedAt) || now;
  const base = baseWrittenAt ? Date.parse(baseWrittenAt) : null;
  for (const edit of edits) {
    const row = persona.rows.find((item) => item.id === edit.id && !item.deleted);
    if (!row) {
      outcomes.push({ id: edit.id, result: "missing" });
      continue;
    }
    const fields = cleanRowFields(edit.fields || {});
    if (edit.versions) row.versions = { ...(row.versions || {}), ...cleanVersions(edit.versions) };
    // The AI rewrote the caption to match the person's own picture.
    if (edit.captioned === true) row.captionFromPicture = false;
    const changed = Object.keys(fields).filter((key) => fields[key] !== row[key]);
    if (!changed.length) {
      outcomes.push({ id: row.id, result: "same" });
      continue;
    }
    const rowTime = Date.parse(row.updatedAt);
    if (base !== null && rowTime > base && rowTime > editTime) {
      outcomes.push({ id: row.id, result: "newer-on-website" });
      continue;
    }
    if (lockedRowIds.has(row.id)) {
      row.note = "Already posted or posting; changes were not applied.";
      row.updatedAt = nowIso(now);
      outcomes.push({ id: row.id, result: "locked" });
      continue;
    }
    const previousApp = row.app;
    for (const key of changed) row[key] = fields[key];
    // A new app takes that app's version of the idea; text the AI wrote for
    // the old app is written again for the new one.
    if (fields.app !== undefined && fields.app !== previousApp && fields.text === undefined) {
      if (row.versions?.[row.app]) row.text = row.versions[row.app];
      else if ((row.source === "ai" || row.source === "media") && row.text === row.versions?.[previousApp]) row.text = "";
    }
    if (fields.text !== undefined && row.app && fields.text && row.versions) row.versions[row.app] = fields.text;
    // A post moved to another app gets that app's kind of picture (its own picture stays).
    if (fields.app !== undefined && fields.app !== previousApp && !row.media && row.pictureMode !== "ai") {
      row.pictureMode = defaultPictureMode(persona, row.app);
    }
    row.note = null;
    row.updatedAt = nowIso(now);
    outcomes.push({ id: row.id, result: "applied" });
  }
  if (outcomes.some((item) => item.result === "applied" || item.result === "locked")) persona.updatedAt = nowIso(now);
  return outcomes;
}

/**
 * Marks rows deleted; the plan removes their scheduled posts, then the rows.
 * The AI doesn't fill a deleted post's day on that app again.
 */
export function deleteRows(persona, ids, { now = Date.now(), keepDayFree = true } = {}) {
  const wanted = new Set(ids);
  const today = utcToZoned(now, persona.timeZone).date;
  const skips = new Set((persona.skips || []).filter((key) => key.split("|")[1] >= today));
  let count = 0;
  for (const row of persona.rows) {
    if (!wanted.has(row.id) || row.deleted) continue;
    row.deleted = true;
    row.updatedAt = nowIso(now);
    if (keepDayFree && PERSONA_APPS.includes(row.app) && isDate(row.date) && row.date >= today) skips.add(`${row.app}|${row.date}`);
    count += 1;
  }
  persona.skips = [...skips].slice(-200);
  if (count) persona.updatedAt = nowIso(now);
  return count;
}

/**
 * What the Companion sends: sheet edits (newest edit wins), new and deleted
 * rows, an edited skill file (if newer than the website's), and posts the AI
 * wrote. Returns what happened to each edit.
 */
export function applyCompanionChanges(persona, payload = {}, { now = Date.now(), lockedRowIds = new Set() } = {}) {
  const editedAt = Number.isFinite(Date.parse(payload.editedAt)) ? Date.parse(payload.editedAt) : now;
  const edits = Array.isArray(payload.edits) ? payload.edits.slice(0, 500) : [];
  const creates = Array.isArray(payload.creates) ? payload.creates.slice(0, 200) : [];
  const deletes = Array.isArray(payload.deletes) ? payload.deletes.map(String).slice(0, 500) : [];
  const outcomes = edits.length
    ? applyRowEdits(persona, edits, { now, editedAt, baseWrittenAt: payload.baseWrittenAt || null, lockedRowIds })
    : [];
  if (creates.length) addRows(persona, creates, { now, source: "sheet" });
  if (deletes.length) deleteRows(persona, deletes, { now });
  const skill = payload.skill;
  if (skill?.text && Date.parse(skill.editedAt) > Date.parse(persona.skillUpdatedAt || 0)) {
    updatePersonaSettings(persona, { skill: skill.text, skillUpdatedAt: skill.editedAt }, { now });
  }
  if (payload.filled) {
    persona.lastFilledAt = nowIso(now);
    persona.fillRequestedAt = null;
    persona.fillError = payload.filled.error ? String(payload.filled.error).slice(0, 300) : null;
  }
  return outcomes;
}

// ---------------------------------------------------------------------------
// Pictures (only the server calls these: it checks what it stores)

const LIBRARY_SIZE = 300;

/** Remembers a stored photo or video for this persona and returns its record. */
export function addLibraryMedia(persona, record) {
  const library = persona.library ||= {};
  library[record.fileName] = { ...record, addedAt: record.addedAt || new Date().toISOString() };
  const names = Object.keys(library);
  if (names.length > LIBRARY_SIZE) {
    const used = new Set(persona.rows.map((row) => row.media?.fileName).filter(Boolean));
    for (const name of names.sort((a, b) => String(library[a].addedAt).localeCompare(String(library[b].addedAt)))) {
      if (Object.keys(library).length <= LIBRARY_SIZE) break;
      if (!used.has(name)) delete library[name];
    }
  }
  return library[record.fileName];
}

function findRow(persona, rowId) {
  const row = persona.rows.find((item) => item.id === rowId && !item.deleted);
  if (!row) throw Object.assign(new Error("This post no longer exists."), { status: 404 });
  return row;
}

/**
 * Sets a post's picture: a stored photo or video (by file name), or none.
 * `mode` is how it was made ("own", "card", "ai"); `recaption` asks the AI to
 * rewrite the caption to match the person's own picture.
 *
 * @param {any} persona
 * @param {string} rowId
 * @param {{ fileName?: string | null, mode?: string, recaption?: boolean }} [picture]
 * @param {{ now?: number }} [options]
 */
export function setRowPicture(persona, rowId, { fileName = null, mode = "own", recaption = false } = {}, { now = Date.now() } = {}) {
  const row = findRow(persona, rowId);
  if (fileName) {
    const media = libraryMedia(persona, fileName);
    if (!media) throw new PersonaInputError("That picture isn't stored for this persona.");
    row.media = media;
    row.pictureMode = mode;
    row.captionFromPicture = recaption;
  } else {
    if (NEEDS_PICTURE_APPS.includes(row.app) && row.pictureMode !== "card") {
      // Instagram and YouTube can't go without one: a picture card is made instead.
      row.pictureMode = "card";
    } else {
      row.pictureMode = "none";
    }
    row.media = null;
    row.captionFromPicture = false;
  }
  row.pictureRequest = null;
  row.note = null;
  row.updatedAt = nowIso(now);
  persona.updatedAt = row.updatedAt;
  return row;
}

/** Asks the Companion for a new picture: a picture card, or an AI-made picture. */
export function requestRowPicture(persona, rowId, kind, { now = Date.now() } = {}) {
  if (kind !== "card" && kind !== "ai") throw new PersonaInputError("Choose a picture card or an AI picture.");
  const row = findRow(persona, rowId);
  row.pictureRequest = { kind, at: nowIso(now) };
  if (!row.media) row.pictureMode = kind;
  row.note = null;
  row.updatedAt = nowIso(now);
  persona.updatedAt = row.updatedAt;
  return row;
}

/** The Companion couldn't make the picture: say why, and stop asking. */
export function failRowPicture(persona, rowId, reason, { now = Date.now() } = {}) {
  const row = findRow(persona, rowId);
  row.pictureRequest = null;
  if (!row.media && row.pictureMode === "ai") row.pictureMode = "card";
  row.note = String(reason || "The picture couldn't be made.").slice(0, 300);
  row.updatedAt = nowIso(now);
  return row;
}

/** Lets every held post go out, and ends the first-week hold. */
export function releaseHolds(persona, { now = Date.now() } = {}) {
  const stamp = nowIso(now);
  let count = 0;
  for (const row of persona.rows) {
    if (row.deleted || !row.hold) continue;
    row.hold = false;
    row.updatedAt = stamp;
    count += 1;
  }
  persona.holdUntil = null;
  persona.updatedAt = stamp;
  return count;
}

// ---------------------------------------------------------------------------
// From rows to scheduled posts

const LIVE_UPLOAD = new Set(["queued", "processing", "posted"]);

function linkedApps(persona, accountsById) {
  return Object.entries(persona.accounts || {})
    .filter(([app, link]) => {
      const account = accountsById.get(link.accountId);
      return account && account.enabled !== false && account.platform === app;
    })
    .map(([app]) => app);
}

/** A row's post text: a YouTube video's first line is its title, the rest its description. */
export function postText(row) {
  if (row.app === "youtube" && row.media?.kind === "video") {
    const { title, description } = youtubeParts(row.text);
    return { caption: description, title };
  }
  return { caption: row.text, title: "" };
}

/** The rows' problems, given which rows already have a live scheduled post. */
export function rowIssues(persona, { uploadsById, accountsById, now = Date.now() }) {
  const scheduledRowIds = new Set(persona.rows
    .filter((row) => row.uploadId && LIVE_UPLOAD.has(uploadsById.get(row.uploadId)?.status))
    .map((row) => row.id));
  return checkRows(persona.rows, { linkedApps: linkedApps(persona, accountsById), timeZone: persona.timeZone, now, scheduledRowIds });
}

/**
 * What to do so the workspace's scheduled posts match the rows:
 *   create  — a row ready to post with no scheduled post yet
 *   update  — its text or time changed
 *   delete  — the row was deleted, held, or can't be posted any more
 *   replace — its app changed, or a failed post's row was changed: remove the
 *             old post and schedule a new one
 *   detach  — its post was removed in Publishing: the row is held
 *   drop    — a deleted row whose post is gone or already published
 * Posts already publishing or published are never changed; failed ones only
 * when their row changes after the failure.
 */
export function planReconcile(persona, { uploadsById, accountsById, now = Date.now() }) {
  const issues = rowIssues(persona, { uploadsById, accountsById, now });
  const actions = [];
  for (const row of persona.rows) {
    const upload = row.uploadId ? uploadsById.get(row.uploadId) : null;
    const editable = upload?.status === "queued";
    if (row.deleted) {
      actions.push(editable ? { type: "delete", rowId: row.id, uploadId: upload.id, then: "drop" } : { type: "drop", rowId: row.id });
      continue;
    }
    if (row.uploadId && !upload) {
      actions.push({ type: "detach", rowId: row.id });
      continue;
    }
    // A failed or missed post gets a fresh try once its row is changed (a new time, say).
    const retry = upload?.status === "failed" && Date.parse(row.updatedAt) > Date.parse(upload.updatedAt || upload.scheduledAt || 0);
    if (upload && !editable && !retry) continue;
    const issue = issues.get(row.id);
    const blocked = row.hold || !row.text || Boolean(issue);
    if (blocked) {
      if (upload && editable) actions.push({ type: "delete", rowId: row.id, uploadId: upload.id });
      continue;
    }
    const link = persona.accounts[row.app];
    const scheduledAt = zonedToUtcIso(row.date, row.time, persona.timeZone);
    const { caption, title } = postText(row);
    const input = {
      accountId: link.accountId,
      linkedinPageId: row.app === "linkedin" ? link.linkedinPageId || null : null,
      caption,
      scheduledAt,
      ...(title ? { title } : {}),
      ...(row.media ? { media: row.media } : {}),
    };
    if (!upload) {
      actions.push({ type: "create", rowId: row.id, input });
    } else if (retry) {
      actions.push({ type: "replace", rowId: row.id, uploadId: upload.id, input, retry: true });
    } else if (upload.accountId !== link.accountId || (upload.linkedinTarget?.id || null) !== input.linkedinPageId) {
      actions.push({ type: "replace", rowId: row.id, uploadId: upload.id, input });
    } else if ((upload.fileName || "") !== (row.media?.fileName || "")) {
      actions.push({ type: "replace", rowId: row.id, uploadId: upload.id, input });
    } else if (upload.caption !== caption || (title && upload.title !== title) || Date.parse(upload.scheduledAt || "") !== Date.parse(scheduledAt)) {
      actions.push({ type: "update", rowId: row.id, uploadId: upload.id, input: { caption, scheduledAt, ...(title ? { title } : {}) } });
    }
  }
  return actions;
}

/**
 * Records what running the plan did: { rowId, uploadId?, error?, drop?, detached? }.
 * Also forgets posts published more than 30 days ago, keeping their text so the
 * AI doesn't repeat them.
 */
export function applyReconcileResults(persona, results, { uploadsById = new Map(), now = Date.now() } = {}) {
  const stamp = nowIso(now);
  for (const result of results) {
    const index = persona.rows.findIndex((row) => row.id === result.rowId);
    if (index < 0) continue;
    const row = persona.rows[index];
    if (result.drop) {
      persona.rows.splice(index, 1);
      continue;
    }
    if (result.detached) {
      row.uploadId = null;
      row.hold = true;
      row.note = "Removed in Publishing. Clear Hold to schedule it again.";
      row.updatedAt = stamp;
      continue;
    }
    if (result.error) {
      row.note = String(result.error).slice(0, 300);
      continue;
    }
    if (result.attempt !== undefined) row.attempt = result.attempt;
    if (result.uploadId !== undefined && row.uploadId !== result.uploadId) {
      row.uploadId = result.uploadId;
      row.note = null;
    }
  }
  // Published posts join the history the AI reads, and leave the sheet after 30 days.
  const cutoff = addDays(utcToZoned(now, persona.timeZone).date, -KEEP_POSTED_DAYS);
  const history = new Set(persona.history || []);
  persona.rows = persona.rows.filter((row) => {
    const upload = row.uploadId ? uploadsById.get(row.uploadId) : null;
    if (upload?.status === "posted" && row.text) history.add(row.text.slice(0, 600));
    return !(upload?.status === "posted" && isDate(row.date) && row.date < cutoff);
  });
  persona.history = [...history].slice(-HISTORY_SIZE);
}

// ---------------------------------------------------------------------------
// What the website and the Companion see

function sortRows(rows) {
  return [...rows].sort((left, right) => {
    const leftKey = `${isDate(left.date) ? left.date : "9999"} ${isTime(left.time) ? left.time : "99"}`;
    const rightKey = `${isDate(right.date) ? right.date : "9999"} ${isTime(right.time) ? right.time : "99"}`;
    return leftKey.localeCompare(rightKey) || left.createdAt.localeCompare(right.createdAt);
  });
}

export function personaView(persona, { uploadsById = new Map(), accountsById = new Map(), now = Date.now(), writing = false } = {}) {
  const issues = rowIssues(persona, { uploadsById, accountsById, now });
  const apps = linkedApps(persona, accountsById);
  const rows = sortRows(persona.rows.filter((row) => !row.deleted)).map((row) => {
    const upload = row.uploadId ? uploadsById.get(row.uploadId) || null : null;
    const issue = upload ? "" : issues.get(row.id) || "";
    return {
      id: row.id,
      ideaId: row.ideaId,
      source: row.source,
      date: row.date,
      time: row.time,
      app: row.app,
      appLabel: APP_LABELS[row.app] || row.app,
      text: row.text,
      pillar: pillarOf(row.pillar),
      media: row.media
        ? {
          name: row.media.name,
          kind: row.media.kind,
          fileName: row.media.fileName,
          sha256: row.media.sha256 || "",
          size: row.media.size || 0,
          durationSeconds: row.media.durationSeconds || 0,
          // Stored photos and videos can be shown anywhere; older folder files only exist on the Companion's computer.
          url: row.media.artifact ? `/api/personas/${encodeURIComponent(persona.id)}/media/${encodeURIComponent(row.media.fileName)}` : "",
        }
        : null,
      pictureMode: row.pictureMode || (row.media ? "own" : "none"),
      pictureRequest: row.pictureRequest?.kind || null,
      captionFromPicture: Boolean(row.captionFromPicture),
      card: row.versions?.card || "",
      hold: row.hold,
      status: rowStatus(row, { upload, issue, writing }),
      issue,
      note: row.note,
      link: upload?.postUrl || "",
      uploadId: upload ? upload.id : null,
      // Publishing or published: it can't change. A failed post can get a new time.
      locked: ["processing", "posted"].includes(upload?.status),
      updatedAt: row.updatedAt,
    };
  });
  const counts = rows.reduce((totals, row) => {
    const key = row.status.startsWith("Scheduled") ? "scheduled"
      : row.status === "Posted" ? "posted"
        : row.status === "Hold" ? "held"
          : row.status.startsWith("⚠") || row.status.startsWith("Failed") || row.status.startsWith("Missed") ? "attention"
            : "waiting";
    totals[key] += 1;
    return totals;
  }, { scheduled: 0, posted: 0, held: 0, attention: 0, waiting: 0 });
  return {
    id: persona.id,
    name: persona.name,
    skill: persona.skill,
    skillUpdatedAt: persona.skillUpdatedAt,
    timeZone: persona.timeZone,
    cadence: persona.cadence,
    accounts: persona.accounts,
    linkedApps: apps,
    missingApps: Object.keys(persona.cadence || {}).filter((app) => !apps.includes(app)).map(appLabel),
    autoFill: persona.autoFill,
    member: memberView(persona.member),
    // Made with "Create a persona from a role": photos saved in the company's Google Drive.
    profile: persona.profile
      ? {
        bio: persona.profile.bio || "",
        about: persona.profile.about || "",
        topics: persona.profile.topics || [],
        folderUrl: persona.profile.folderUrl || "",
        hasPhoto: Boolean(persona.profile.photoFileId),
        photoCount: (persona.profile.photoFileIds || []).length,
        savedAt: persona.profile.savedAt || null,
      }
      : null,
    pictureApps: pictureAppsOf(persona),
    holdUntil: persona.holdUntil,
    fillRequestedAt: persona.fillRequestedAt,
    lastFilledAt: persona.lastFilledAt,
    fillError: persona.fillError,
    history: persona.history || [],
    skips: persona.skips || [],
    mediaSeen: persona.mediaSeen || [],
    createdAt: persona.createdAt,
    updatedAt: persona.updatedAt,
    counts,
    rows,
  };
}

export { PERSONA_APPS };
