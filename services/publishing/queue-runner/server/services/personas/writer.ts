// Writes a persona's posts with the person's own ChatGPT, Gemini or Claude:
// one prompt for the coming days, each day's idea adapted to every app it
// goes to. If one app is at its limit or fails, the next connected one is used.

import {
  displayDate,
  FILL_DAYS,
  ideasForSlots,
  parsePersonaPosts,
  personaPostsPrompt,
  planSlots,
  TEXT_APPS,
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
  rows: Array<PersonaRowView & { source?: string }>;
};

export type AskFunction = (provider: string, prompt: string) => Promise<string>;

export type FillResult = {
  creates: Array<{ date: string; time: string; app: string; source: "ai"; ideaId: string; versions: Record<string, string> }>;
  edits: Array<{ id: string; fields: { text: string }; versions: Record<string, string> }>;
  provider: string | null;
  error: string | null;
};

/** Text-only apps from the persona's cadence: the AI can't make photos or videos. */
function textCadence(persona: WriterPersona) {
  return Object.fromEntries(Object.entries(persona.cadence || {}).filter(([app]) => TEXT_APPS.includes(app)));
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
  return persona.rows.filter((row) => !row.text && !row.locked && TEXT_APPS.includes(row.app) && !/passed|not readable/i.test(row.status));
}

/** True when the schedule has a gap soon, a row needs text, or someone asked for a fill. */
export function needsFill(persona: WriterPersona, now = Date.now()) {
  if (!persona.autoFill && !persona.fillRequestedAt) return false;
  if (persona.fillRequestedAt) return true;
  if (rowsNeedingText(persona).length) return true;
  return planSlots({ cadence: textCadence(persona), timeZone: persona.timeZone, rows: takenDays(persona), now, days: FILL_WHEN_GAP_WITHIN_DAYS }).length > 0;
}

/** What to write: new posts for the next week's gaps, and text for rows that have none. */
export function fillPlan(persona: WriterPersona, now = Date.now(), random = Math.random) {
  const slots = persona.autoFill || persona.fillRequestedAt
    ? planSlots({ cadence: textCadence(persona), timeZone: persona.timeZone, rows: takenDays(persona), now, days: FILL_DAYS, random })
    : [];
  const ideas: Array<{ key: string; apps: string[]; slots?: Array<{ app: string; date: string; time: string }>; rowId?: string }> = [
    ...rowsNeedingText(persona).map((row) => ({ key: row.id, apps: [row.app], rowId: row.id })),
    ...ideasForSlots(slots),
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
export async function writePersonaPosts(persona: WriterPersona, providers: string[], ask: AskFunction, now = Date.now()): Promise<FillResult> {
  const ideas = fillPlan(persona, now);
  const result: FillResult = { creates: [], edits: [], provider: null, error: null };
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
