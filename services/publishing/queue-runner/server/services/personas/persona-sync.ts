// Keeps each persona's folder on this computer in step with AgenticThat:
//
//   Documents/AgenticThat Personas/<Persona>/
//     <Persona>.skill.md          who the persona is; the AI reads it for every post
//     <Persona> - Schedule.xlsx   the schedule: change Date, Time or App and save
//     How this works.txt
//
// Every minute (and soon after a file is saved) it sends what the person
// changed, lets the AI fill the coming week, and rewrites the sheet with the
// latest posts and their status. A sheet that's open in Excel is never
// overwritten; it's rewritten once Excel closes it.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { personaFileNames } from "../../../shared/personas.js";
import { buildSheet, diffSheet, hasChanges, readSheet, snapshotOf, type PersonaRowView, type SheetSnapshotRow } from "./sheet.js";
import { SheetReadError } from "./xlsx.js";
import { needsFill, rowsNeedingText, writePersonaPosts, type AskFunction, type WriterPersona } from "./writer.js";

const SYNC_INTERVAL_MS = 60_000;
const WATCH_DEBOUNCE_MS = 4_000;
const FILL_RETRY_MS = 30 * 60_000;

export type PersonaView = WriterPersona & {
  skillUpdatedAt: string;
  lastFilledAt: string | null;
  rows: Array<PersonaRowView & { source?: string; updatedAt?: string }>;
};

type PersonaState = {
  folder: string;
  sheetWrittenAt: string | null;
  sheetMtimeMs: number;
  rows: Record<string, SheetSnapshotRow> | null;
  /** New rows already sent while the sheet couldn't be rewritten, so they aren't sent twice. */
  sentCreates: string[];
  skillText: string;
  skillMtimeMs: number;
  lastFillAttemptAt: number;
  /** Whether the last AI try wrote anything. */
  lastFillOk?: boolean;
};

type SyncState = { version: 1; personas: Record<string, PersonaState> };

export type PersonaSyncOptions = {
  /** The paired workspace's token, or null when the Companion isn't paired. */
  pairing: () => Promise<{ token: string } | null>;
  /** The AgenticThat website, e.g. https://www.agenticthat.com */
  origin: string;
  /** Where the persona folders live. */
  root: string;
  /** Where this computer remembers what it last wrote. */
  stateFile: string;
  ai?: { providers: () => string[]; ask: AskFunction };
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: (message: string) => void;
};

export type PersonaSyncReport = { personas: number; pushed: number; written: number; filled: number; waitingForExcel: string[]; errors: string[] };

// ---------------------------------------------------------------------------

async function readState(file: string): Promise<SyncState> {
  try {
    const value = JSON.parse(await fsp.readFile(file, "utf8"));
    if (value?.version === 1 && value.personas && typeof value.personas === "object") return value;
  } catch {
    // First run, or an unreadable file: start again (the sheets are then rewritten, not diffed).
  }
  return { version: 1, personas: {} };
}

async function writeAtomic(file: string, data: Uint8Array | string) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID().slice(0, 8)}.tmp`);
  await fsp.writeFile(temporary, data);
  try {
    await fsp.rename(temporary, file);
  } catch (error) {
    await fsp.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function statOrNull(file: string) {
  return fsp.stat(file).catch(() => null);
}

/** True while Excel or LibreOffice has the file open (they leave a lock file beside it). */
export function sheetIsOpen(folder: string, sheetName: string) {
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(folder);
  } catch {
    return false;
  }
  const tail = sheetName.slice(2).toLowerCase();
  return entries.some((entry) => {
    const name = entry.toLowerCase();
    return (name.startsWith("~$") && (name === `~$${sheetName.toLowerCase()}` || name === `~$${tail}`))
      || name === `.~lock.${sheetName.toLowerCase()}#`;
  });
}

function readmeText(name: string) {
  const files = personaFileNames(name);
  return [
    `${name}: posts scheduled by AgenticThat`,
    "",
    `${files.sheet}`,
    "  The posts. You only need to change Date, Time or App (pick it from the list), then save.",
    "  Delete a row to cancel that post. Add a row with just a date, time and app and the AI writes it.",
    "  Type Hold in Status to keep a post back; clear it to let it go out.",
    "  Status, Link and the posts are filled in for you. Keep the file closed when you're not editing:",
    "  the latest status is written into it once Excel closes it.",
    "",
    `${files.skill}`,
    "  Who this persona is and how it writes. The AI reads it before every post. Edit it any time.",
    "",
    "Your computer has to be on, with the AgenticThat Companion open, for posts to go out.",
    "A post more than 2 hours late is not sent; its Status says Missed, so you can give it a new time.",
    "",
  ].join("\r\n");
}

function sameSnapshot(left: Record<string, SheetSnapshotRow> | null, right: Record<string, SheetSnapshotRow>) {
  return Boolean(left) && JSON.stringify(left) === JSON.stringify(right);
}

const createKey = (row: { date: string; time: string; app: string; text: string }) => `${row.date}|${row.time}|${row.app}|${row.text}`;

// ---------------------------------------------------------------------------

export class PersonaSync {
  private timer: NodeJS.Timeout | null = null;
  private watcher: fs.FSWatcher | null = null;
  private debounce: NodeJS.Timeout | null = null;
  private running: Promise<PersonaSyncReport> | null = null;
  private again = false;

  constructor(private readonly options: PersonaSyncOptions) {}

  get root() {
    return this.options.root;
  }

  /** The persona's folder on this computer, once it has been made. */
  async folderOf(personaId: string) {
    const state = await readState(this.options.stateFile);
    return state.personas[personaId]?.folder || null;
  }

  /** Syncs now and waits for it to finish. */
  async syncNow() {
    this.trigger();
    while (this.running) await this.running;
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  private log(message: string) {
    (this.options.log || ((text: string) => console.log(`[personas] ${text}`)))(message);
  }

  private async request<T>(token: string, method: "GET" | "POST", pathName: string, body?: unknown): Promise<T> {
    const fetchImpl = this.options.fetchImpl || fetch;
    const response = await fetchImpl(`${this.options.origin.replace(/\/$/, "")}/api/personas/${pathName}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json().catch(() => ({})) as { message?: string };
    if (!response.ok) throw Object.assign(new Error(payload.message || `AgenticThat answered ${response.status}.`), { status: response.status });
    return payload as T;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.trigger(), SYNC_INTERVAL_MS);
    this.trigger();
    this.watch();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.watcher?.close();
    this.watcher = null;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
  }

  /** Saving a sheet or skill file syncs a few seconds later instead of within the minute. */
  private watch() {
    try {
      fs.mkdirSync(this.options.root, { recursive: true });
      this.watcher = fs.watch(this.options.root, { recursive: true }, (_event, file) => {
        const name = String(file || "");
        if (!/\.(xlsx|md)$/i.test(name) || /(^|[\\/])(~\$|\.~lock|\.)/.test(name)) return;
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => this.trigger(), WATCH_DEBOUNCE_MS);
      });
      this.watcher.on("error", () => undefined);
    } catch {
      // Watching isn't available everywhere (some Linux setups); the minute timer still syncs.
    }
  }

  trigger() {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.syncOnce()
      .catch((error) => {
        this.log(`sync failed: ${error instanceof Error ? error.message : error}`);
        return null as unknown as PersonaSyncReport;
      })
      .finally(() => {
        this.running = null;
        if (this.again) {
          this.again = false;
          this.trigger();
        }
      });
  }

  /** One full pass over every persona. */
  async syncOnce(): Promise<PersonaSyncReport> {
    const report: PersonaSyncReport = { personas: 0, pushed: 0, written: 0, filled: 0, waitingForExcel: [], errors: [] };
    const pairing = await this.options.pairing();
    if (!pairing) return report;
    const fetchedAt = this.now();
    const remote = await this.request<{ personas: PersonaView[]; serverTime?: string }>(pairing.token, "GET", "companion");
    // Times sent to the website are on its clock, so "newest edit wins" is fair.
    const clockOffset = remote.serverTime && Number.isFinite(Date.parse(remote.serverTime)) ? Date.parse(remote.serverTime) - fetchedAt : 0;
    const state = await readState(this.options.stateFile);
    report.personas = remote.personas.length;
    let fillUsed = false;
    for (const original of remote.personas) {
      try {
        const outcome = await this.syncPersona(pairing.token, original, state, clockOffset, !fillUsed);
        fillUsed ||= outcome.filled;
        report.pushed += outcome.pushed ? 1 : 0;
        report.written += outcome.written ? 1 : 0;
        report.filled += outcome.filled ? 1 : 0;
        if (outcome.waitingForExcel) report.waitingForExcel.push(original.name);
      } catch (error) {
        const message = `${original.name}: ${error instanceof Error ? error.message : error}`;
        report.errors.push(message);
        this.log(message);
        if ((error as { status?: number }).status === 401) break;
      }
      await writeAtomic(this.options.stateFile, JSON.stringify(state));
    }
    // Personas removed on the website: their folders stay; this computer forgets them.
    const ids = new Set(remote.personas.map((persona) => persona.id));
    for (const id of Object.keys(state.personas)) if (!ids.has(id)) delete state.personas[id];
    await writeAtomic(this.options.stateFile, JSON.stringify(state));
    return report;
  }

  private async syncPersona(token: string, initial: PersonaView, state: SyncState, clockOffset: number, mayFill: boolean) {
    let persona = initial;
    const outcome = { pushed: false, written: false, filled: false, waitingForExcel: false };
    const files = personaFileNames(persona.name);
    const folder = path.join(this.options.root, files.folder);
    const saved: PersonaState = state.personas[persona.id] ||= {
      folder, sheetWrittenAt: null, sheetMtimeMs: 0, rows: null, sentCreates: [], skillText: "", skillMtimeMs: 0, lastFillAttemptAt: 0,
    };
    await this.followRename(saved, folder, files);
    await fsp.mkdir(folder, { recursive: true });
    const readme = path.join(folder, files.readme);
    if (!(await statOrNull(readme))) await writeAtomic(readme, readmeText(persona.name));

    const sheetPath = path.join(folder, files.sheet);
    const skillPath = path.join(folder, files.skill);
    const push = async (body: Record<string, unknown>) => {
      const result = await this.request<{ persona: PersonaView }>(token, "POST", `companion/${encodeURIComponent(persona.id)}`, body);
      persona = result.persona;
      outcome.pushed = true;
    };

    // 1. What the person changed in the sheet since it was written.
    const sheetStat = await statOrNull(sheetPath);
    if (sheetStat && saved.rows && sheetStat.mtimeMs > saved.sheetMtimeMs + 1) {
      let fileRows = null;
      try {
        fileRows = readSheet(await fsp.readFile(sheetPath));
      } catch (error) {
        if (!(error instanceof SheetReadError)) throw error;
        // A sheet that can't be read is kept as a copy and written again, so nothing typed is lost.
        const stamp = new Date(this.now()).toISOString().slice(0, 16).replace(/[-:T]/g, "");
        const copy = path.join(folder, files.sheet.replace(/\.xlsx$/i, ` (unreadable ${stamp}).xlsx`));
        await fsp.rename(sheetPath, copy).catch(() => undefined);
        this.log(`${persona.name}: the sheet couldn't be read (${error.message}). It was kept as "${path.basename(copy)}" and written again.`);
        saved.rows = null;
      }
      if (fileRows) {
        const changes = diffSheet(saved.rows || {}, fileRows);
        changes.creates = changes.creates.filter((row) => !saved.sentCreates.includes(createKey(row)));
        if (hasChanges(changes)) {
          await push({
            ...changes,
            baseWrittenAt: saved.sheetWrittenAt,
            editedAt: new Date(sheetStat.mtimeMs + clockOffset).toISOString(),
          });
          saved.sentCreates.push(...changes.creates.map(createKey));
        }
        saved.sheetMtimeMs = sheetStat.mtimeMs;
      }
    }

    // 2. An edited skill file.
    const skillStat = await statOrNull(skillPath);
    if (skillStat && skillStat.mtimeMs > saved.skillMtimeMs + 1) {
      const text = (await fsp.readFile(skillPath, "utf8")).replace(/^﻿/, "").trim();
      if (text && text !== saved.skillText.trim() && text !== persona.skill.trim()) {
        await push({ skill: { text, editedAt: new Date(skillStat.mtimeMs + clockOffset).toISOString() } });
        saved.skillText = persona.skill;
      }
      saved.skillMtimeMs = skillStat.mtimeMs;
    }

    // 3. Posts for the coming week, written by the person's own AI.
    // A row added without text is written right away, unless the last try failed;
    // gaps in the week are filled at most every 30 minutes.
    const now = this.now();
    const askedAgain = persona.fillRequestedAt && Date.parse(persona.fillRequestedAt) - clockOffset > saved.lastFillAttemptAt;
    const due = askedAgain
      || now - saved.lastFillAttemptAt > FILL_RETRY_MS
      || (saved.lastFillOk !== false && rowsNeedingText(persona).length > 0);
    if (mayFill && this.options.ai && needsFill(persona, now) && due) {
      saved.lastFillAttemptAt = now;
      const providers = this.options.ai.providers();
      const fill = await writePersonaPosts(persona, providers, this.options.ai.ask, now);
      saved.lastFillOk = !fill.error && fill.creates.length + fill.edits.length > 0;
      await push({ creates: fill.creates, edits: fill.edits, editedAt: new Date(now + clockOffset).toISOString(), filled: { error: fill.error } });
      outcome.filled = true;
      this.log(`${persona.name}: ${fill.error || `${fill.creates.length + fill.edits.length} post(s) written with ${fill.provider}`}`);
    }

    // 4. The sheet, rewritten with the latest posts and status (never while it's open).
    const snapshot = snapshotOf(persona.rows);
    const currentStat = await statOrNull(sheetPath);
    const changedSinceRead = currentStat && currentStat.mtimeMs > saved.sheetMtimeMs + 1;
    if (!currentStat || !sameSnapshot(saved.rows, snapshot)) {
      if (sheetIsOpen(folder, files.sheet) || (changedSinceRead && saved.rows)) {
        outcome.waitingForExcel = true;
      } else {
        try {
          await writeAtomic(sheetPath, buildSheet(persona.name, persona.rows));
          const written = await fsp.stat(sheetPath);
          saved.sheetMtimeMs = written.mtimeMs;
          saved.sheetWrittenAt = new Date(this.now() + clockOffset).toISOString();
          saved.rows = snapshot;
          saved.sentCreates = [];
          outcome.written = true;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === "EBUSY" || code === "EPERM" || code === "EACCES") outcome.waitingForExcel = true;
          else throw error;
        }
      }
    }

    // 5. The skill file, when the website has a newer skill.
    const skillNow = await statOrNull(skillPath);
    const fileSkill = skillNow ? (await fsp.readFile(skillPath, "utf8")).replace(/^﻿/, "").trim() : "";
    if (!skillNow || (fileSkill !== persona.skill.trim() && Date.parse(persona.skillUpdatedAt) > skillNow.mtimeMs + clockOffset)) {
      await writeAtomic(skillPath, `${persona.skill.trim()}\n`);
      saved.skillMtimeMs = (await fsp.stat(skillPath)).mtimeMs;
    }
    saved.skillText = persona.skill;
    saved.folder = folder;
    return outcome;
  }

  /** A renamed persona: its folder and files take the new name. */
  private async followRename(saved: PersonaState, folder: string, files: ReturnType<typeof personaFileNames>) {
    if (!saved.folder || saved.folder === folder) return;
    const oldFolder = saved.folder;
    if (!(await statOrNull(oldFolder)) || (await statOrNull(folder))) {
      saved.folder = folder;
      return;
    }
    await fsp.rename(oldFolder, folder);
    const entries = await fsp.readdir(folder);
    const oldSheet = entries.find((entry) => entry.endsWith(" - Schedule.xlsx"));
    const oldSkill = entries.find((entry) => entry.endsWith(".skill.md"));
    if (oldSheet && oldSheet !== files.sheet) await fsp.rename(path.join(folder, oldSheet), path.join(folder, files.sheet));
    if (oldSkill && oldSkill !== files.skill) await fsp.rename(path.join(folder, oldSkill), path.join(folder, files.skill));
    const renamed = await statOrNull(path.join(folder, files.sheet));
    if (renamed) saved.sheetMtimeMs = renamed.mtimeMs;
    saved.folder = folder;
  }
}

let active: PersonaSync | null = null;

export function startPersonaSync(options: PersonaSyncOptions) {
  if (active) return active;
  active = new PersonaSync(options);
  active.start();
  return active;
}

export function activePersonaSync() {
  return active;
}

export function stopPersonaSync() {
  active?.stop();
  active = null;
}
