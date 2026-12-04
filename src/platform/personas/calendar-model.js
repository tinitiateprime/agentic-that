// Personas → Content calendar. One list of the company's posts, each labelled:
//   niche    — a persona's post about their work and expertise
//   personal — a persona's post about their own life
//   brand    — a post from the company's own accounts
// Persona posts come from the persona rows; everything else scheduled or
// posted in Publishing belongs to the persona whose account it's on, or else
// to the company's brand. Pure: personas-store.js reads the data.

import { APP_LABELS, isDate, isTime, utcToZoned, zonedToUtcIso } from "../../../services/publishing/queue-runner/shared/personas.js";
import { personaView, pillarOf } from "./personas-model.js";

export const PILLARS = ["niche", "personal", "brand"];

// Posts from about four months back to a year ahead.
const PAST_DAYS = 120;
const FUTURE_DAYS = 400;
const DAY_MS = 86_400_000;
const TEXT_LIMIT = 600;

const UPLOAD_STATUS = { queued: "Scheduled", processing: "Posting", posted: "Posted", failed: "Failed" };

function short(value) {
  const text = String(value || "").trim();
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT - 1)}…` : text;
}

function uploadTime(upload) {
  return upload.scheduledAt || upload.postedAt || upload.uploadedAt || upload.createdAt || null;
}

/**
 * @param {any[]} personas stored personas
 * @param {{ uploads: any[], accounts: any[], uploadPillars?: Record<string, string>, canSee?: (platform: string) => boolean, now?: number }} state
 */
export function calendarView(personas, { uploads, accounts, uploadPillars = {}, canSee = () => true, now = Date.now() }) {
  const uploadsById = new Map(uploads.map((upload) => [upload.id, upload]));
  const accountsById = new Map(accounts.map((account) => [account.id, account]));
  const from = now - PAST_DAYS * DAY_MS;
  const until = now + FUTURE_DAYS * DAY_MS;
  const inWindow = (iso) => {
    const time = Date.parse(iso || "");
    return Number.isFinite(time) && time >= from && time <= until;
  };

  const people = personas.map((persona) => ({ id: persona.id, name: persona.name, timeZone: persona.timeZone }));
  // Which persona each account belongs to, so posts made in Publishing on it are theirs.
  const ownerOfAccount = new Map();
  for (const persona of personas) {
    for (const link of Object.values(persona.accounts || {})) {
      if (link?.accountId && !ownerOfAccount.has(link.accountId)) ownerOfAccount.set(link.accountId, persona.id);
    }
  }

  const posts = [];
  const rowUploadIds = new Set();
  for (const persona of personas) {
    const view = personaView(persona, { uploadsById, accountsById, now });
    for (const row of view.rows) {
      if (row.uploadId) rowUploadIds.add(row.uploadId);
      if (!isDate(row.date) || (row.app && !canSee(row.app))) continue;
      const at = isTime(row.time) ? zonedToUtcIso(row.date, row.time, persona.timeZone) : null;
      if (at && !inWindow(at)) continue;
      posts.push({
        id: `row:${persona.id}:${row.id}`,
        source: "persona",
        personaId: persona.id,
        rowId: row.id,
        pillar: row.pillar,
        // A persona's post is on its own day, in its own time zone.
        date: row.date,
        time: isTime(row.time) ? row.time : "",
        timeZone: persona.timeZone,
        at,
        app: row.app,
        appLabel: row.appLabel,
        text: short(row.text),
        picture: row.media?.kind === "photo" && row.media.url ? row.media.url : "",
        mediaKind: row.media?.kind || "",
        status: row.status,
        link: row.link,
        // Posting or posted: it can't move. A label can always change.
        movable: !row.locked,
      });
    }
  }

  for (const upload of uploads) {
    if (upload.persona || rowUploadIds.has(upload.id)) continue;
    const account = accountsById.get(upload.accountId);
    const app = upload.platform || account?.platform || "";
    if (!canSee(app)) continue;
    const at = uploadTime(upload);
    if (!inWindow(at)) continue;
    const personaId = ownerOfAccount.get(upload.accountId) || null;
    const owner = personaId ? personas.find((persona) => persona.id === personaId) : null;
    const local = owner ? utcToZoned(Date.parse(at), owner.timeZone) : null;
    const hasPicture = upload.postFormat === "image" && upload.fileName;
    posts.push({
      id: `upload:${upload.id}`,
      source: "publishing",
      uploadId: upload.id,
      personaId,
      pillar: personaId ? pillarOf(uploadPillars[upload.id]) : "brand",
      // A brand post's day is shown in the viewer's own time zone; a persona's in theirs.
      date: local?.date || "",
      time: local?.time || "",
      timeZone: owner?.timeZone || "",
      at,
      app,
      appLabel: APP_LABELS[app] || app,
      // Which business a brand post belongs to goes by its account.
      accountId: upload.accountId || "",
      accountName: account?.displayName || account?.handle || "",
      text: short(upload.title ? `${upload.title}\n${upload.caption || ""}` : upload.caption),
      picture: hasPicture ? `/api/publishing/media/${encodeURIComponent(upload.fileName)}` : "",
      mediaKind: upload.postFormat === "video" ? "video" : hasPicture ? "photo" : "",
      status: UPLOAD_STATUS[upload.status] || upload.status || "",
      link: upload.postUrl || "",
      // Only a post still waiting for an exact time can move.
      movable: upload.status === "queued" && Boolean(upload.scheduledAt) && !upload.scheduleId,
    });
  }

  posts.sort((left, right) => String(left.at || left.date).localeCompare(String(right.at || right.date)));
  return { people, posts, serverTime: new Date(now).toISOString() };
}

/** Why a Publishing post can't be moved from the calendar, or "" when it can. */
export function companyPostMoveProblem(upload, scheduledAt, { now = Date.now() } = {}) {
  if (!upload) return "This post no longer exists.";
  if (upload.persona) return "Move a persona's planned post on its own day in the calendar.";
  if (upload.status !== "queued") return "This post is already posting or posted, so it can't move.";
  if (!upload.scheduledAt || upload.scheduleId) return "Only a post with an exact time can move.";
  const time = Date.parse(scheduledAt || "");
  if (!Number.isFinite(time)) return "Choose a day for the post.";
  if (time <= now) return "Choose a time in the future.";
  return "";
}
