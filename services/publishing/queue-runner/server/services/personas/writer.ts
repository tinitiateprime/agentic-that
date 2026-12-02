// Writes a persona's posts with the person's own ChatGPT, Gemini or Claude:
// one prompt for the coming days, each day's idea adapted to every app it
// goes to. If one app is at its limit or fails, the next connected one is used.

import {
  displayDate,
  FILL_DAYS,
  ideasForSlots,
  MEDIA_VERSION_APPS,
  mediaPostsPrompt,
  parsePersonaPosts,
  personaPostsPrompt,
  planSlots,
  PLANNABLE_APPS,
  DEFAULT_PICTURE_APPS,
  utcToZoned,
} from "../../../shared/personas.js";
import type { PersonaRowView } from "./sheet.js";

/** Ideas per prompt; the rest are written next time. */
const MAX_IDEAS_PER_PROMPT = 12;
/** Fill when the next this-many days have a gap. */
const FILL_WHEN_GAP_WITHIN_DAYS = 4;
const PROVIDER_ORDER = ["chatgpt", "gemini", "claude"] as const;
const ASK_TIMEOUT_MS = 8 * 60_000;

export type WriterPersona = {
  id: string;
  name: string;
  skill: string;
  timeZone: string;
  cadence: Record<string, { perWeek: number; times: string[] }>;
  autoFill: boolean;
  fillRequestedAt: string | null;
  history: string[];
  /** "app|date" days the person cleared by deleting a post: not filled again. */
  skips?: string[];
  /** Apps whose posts get a picture (their ideas also get the picture's words). */
  pictureApps?: string[];
  rows: Array<PersonaRowView & {
    source?: string;
    pictureMode?: string;
    pictureRequest?: string | null;
    captionFromPicture?: boolean;
    card?: string;
  }>;
};

/** A photo (file path) or video given to the AI app with the prompt. */
export type AskAttachment = { images?: string[]; video?: { file: string; sizeBytes: number } };
export type AskFunction = (provider: string, prompt: string, attachment?: AskAttachment) => Promise<string>;

export type FillResult = {
  creates: Array<{ date: string; time: string; app: string; source: "ai"; ideaId: string; versions: Record<string, string> }>;
  edits: Array<{ id: string; fields: { text: string }; versions: Record<string, string> }>;
  provider: string | null;
  error: string | null;
};

/** The apps the AI plans posts for (Instagram and YouTube posts get a picture card). */
function textCadence(persona: WriterPersona) {
  return Object.fromEntries(Object.entries(persona.cadence || {}).filter(([app]) => PLANNABLE_APPS.includes(app)));
}

function pictureAppsOf(persona: WriterPersona) {
  return persona.pictureApps || DEFAULT_PICTURE_APPS;
}

/** The rows, plus the days the person cleared, as taken days for planning. */
function takenDays(persona: WriterPersona) {
  const cleared = (persona.skips || []).map((key) => {
    const [app, date] = key.split("|");
    return { app, date };
  });
  return [...persona.rows, ...cleared];
}

/** Rows the person added with only a date, time and app: the AI writes their text. */
export function rowsNeedingText(persona: WriterPersona) {
  return persona.rows.filter((row) => !row.text && !row.media && !row.locked && PLANNABLE_APPS.includes(row.app) && !/passed|not readable/i.test(row.status));
}

/**
 * Rows with a photo or video that need text: new ones, and posts the person
 * gave their own picture (the caption is rewritten to match). Grouped by file,
 * one prompt each.
 */
export function mediaRowsNeedingText(persona: WriterPersona) {
  const groups = new Map<string, Array<WriterPersona["rows"][number]>>();
  for (const row of persona.rows) {
    if (!row.media || row.locked || (row.text && !row.captionFromPicture)) continue;
    const key = row.media.sha256 || row.media.fileName;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return [...groups.values()];
}

/** True when the schedule has a gap soon, a row needs text, or someone asked for a fill. */
export function needsFill(persona: WriterPersona, now = Date.now()) {
  if (!persona.autoFill && !persona.fillRequestedAt) return false;
  if (persona.fillRequestedAt) return true;
  if (rowsNeedingText(persona).length || mediaRowsNeedingText(persona).length) return true;
  return planSlots({ cadence: textCadence(persona), timeZone: persona.timeZone, rows: takenDays(persona), now, days: FILL_WHEN_GAP_WITHIN_DAYS }).length > 0;
}

/** What to write: new posts for the next week's gaps, and text for rows that have none. */
export function fillPlan(persona: WriterPersona, now = Date.now(), random = Math.random) {
  const slots = persona.autoFill || persona.fillRequestedAt
    ? planSlots({ cadence: textCadence(persona), timeZone: persona.timeZone, rows: takenDays(persona), now, days: FILL_DAYS, random })
    : [];
  const pictureApps = pictureAppsOf(persona);
  const ideas: Array<{ key: string; apps: string[]; card?: boolean; slots?: Array<{ app: string; date: string; time: string }>; rowId?: string }> = [
    ...rowsNeedingText(persona).map((row) => ({ key: row.id, apps: [row.app], rowId: row.id, card: pictureApps.includes(row.app) })),
    ...ideasForSlots(slots, pictureApps),
  ];
  return ideas.slice(0, MAX_IDEAS_PER_PROMPT);
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
}

/** The connected AI apps, in the order they are tried. */
export function providerOrder(status: { providers: Array<{ id: string; connected: boolean }> }) {
  const connected = new Set(status.providers.filter((provider) => provider.connected).map((provider) => provider.id));
  return PROVIDER_ORDER.filter((id) => connected.has(id));
}

/** Asks the AI apps in turn until one answers with posts, and returns them as rows and edits. */
export async function writePersonaPosts(persona: WriterPersona, providers: string[], ask: AskFunction, now = Date.now(), media?: MediaFiles): Promise<FillResult> {
  const ideas = fillPlan(persona, now);
  const result: FillResult = { creates: [], edits: [], provider: null, error: null };
  // One dropped photo or video per run, with the file given to the AI.
  const [mediaRows] = mediaRowsNeedingText(persona);
  if (mediaRows && media) {
    const written = await writeMediaPost(persona, mediaRows, providers, ask, media);
    if (written.error && !ideas.length) return { ...result, error: written.error };
    result.edits.push(...written.edits);
    result.provider = written.provider;
  }
  if (!ideas.length) return result;
  if (!providers.length) return { ...result, error: "Connect ChatGPT, Gemini or Claude in the Companion so it can write this persona's posts." };
  const upcoming = persona.rows.filter((row) => row.text).map((row) => row.text);
  const prompt = personaPostsPrompt({
    name: persona.name,
    skill: persona.skill,
    ideas,
    recent: [...(persona.history || []).slice(-20), ...upcoming.slice(-10)],
    today: displayDate(utcToZoned(now, persona.timeZone).date),
  });
  const failures: string[] = [];
  for (const provider of providers) {
    try {
      const answer = await withTimeout(ask(provider, prompt), ASK_TIMEOUT_MS, `${provider} took too long to answer.`);
      const posts = parsePersonaPosts(answer, ideas);
      if (!posts.some((post) => Object.keys(post).length)) {
        failures.push(`${provider}: its answer had no posts in the expected format`);
        continue;
      }
      ideas.forEach((idea, index) => {
        const versions = posts[index] || {};
        if (idea.rowId) {
          const app = idea.apps[0];
          if (versions[app]) result.edits.push({ id: idea.rowId, fields: { text: versions[app] }, versions });
          return;
        }
        for (const slot of idea.slots || []) {
          if (!versions[slot.app]) continue;
          result.creates.push({ date: slot.date, time: slot.time, app: slot.app, source: "ai", ideaId: `${persona.id}:${idea.key}`, versions });
        }
      });
      result.provider = provider;
      return result;
    } catch (error) {
      failures.push(`${provider}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  return { ...result, error: `The AI couldn't write posts this time (${failures.join("; ")}). It tries again in 30 minutes.`.slice(0, 300) };
}

/** Where the Companion keeps its copies of dropped media, to give them to the AI. */
export type MediaFiles = { pathOf: (fileName: string) => string | null; sizeOf: (fileName: string) => number };

/**
 * Writes the posts for one dropped photo or video. The file goes to the AI
 * with the prompt (videos to Gemini first, which can watch them); if an app
 * won't take it, the post is written from the file name instead.
 */
export async function writeMediaPost(
  persona: WriterPersona,
  rows: WriterPersona["rows"],
  providers: string[],
  ask: AskFunction,
  media: MediaFiles,
): Promise<{ edits: Array<FillResult["edits"][number] & { captioned?: boolean }>; provider: string | null; error: string | null }> {
  const file = rows[0].media!;
  if (!providers.length) return { edits: [], provider: null, error: "Connect ChatGPT, Gemini or Claude in the Companion so it can write this persona's posts." };
  const kind = file.kind as "photo" | "video";
  const apps = [...new Set([...rows.map((row) => row.app), ...(MEDIA_VERSION_APPS[kind] || [])])];
  const local = media.pathOf(file.fileName);
  const order = kind === "video" ? [...providers].sort((left, right) => Number(right === "gemini") - Number(left === "gemini")) : providers;
  const recent = [...(persona.history || []).slice(-10), ...persona.rows.filter((row) => row.text).map((row) => row.text).slice(-5)];
  const failures: string[] = [];
  for (const provider of order) {
    const attempts: Array<AskAttachment | undefined> = local
      ? [kind === "video" ? { video: { file: local, sizeBytes: media.sizeOf(file.fileName) } } : { images: [local] }, undefined]
      : [undefined];
    for (const attachment of attempts) {
      try {
        const prompt = mediaPostsPrompt({ name: persona.name, skill: persona.skill, kind, fileName: file.name, apps, attached: Boolean(attachment), recent });
        const answer = await withTimeout(ask(provider, prompt, attachment), ASK_TIMEOUT_MS, `${provider} took too long to answer.`);
        const [versions] = parsePersonaPosts(answer, [{ apps }]);
        const edits = rows.filter((row) => versions[row.app]).map((row) => ({ id: row.id, fields: { text: versions[row.app] }, versions, captioned: true }));
        if (edits.length) return { edits, provider, error: null };
        failures.push(`${provider}: its answer had no posts in the expected format`);
        break;
      } catch (error) {
        failures.push(`${provider}: ${error instanceof Error ? error.message : "failed"}`);
        // A used-up plan won't take a second try either.
        if ((error as { limit?: boolean })?.limit) break;
      }
    }
  }
  return { edits: [], provider: null, error: `The AI couldn't write the post for ${file.name} (${failures.join("; ")}). It tries again in 30 minutes.`.slice(0, 300) };
}
