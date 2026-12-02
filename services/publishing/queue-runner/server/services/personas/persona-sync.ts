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
import { createHash } from "node:crypto";
import { cardWords, MEDIA_APPS, mediaKindOf, personaFileNames, planMediaSlots, safeFileName } from "../../../shared/personas.js";
import { mp4DurationSeconds } from "../video-duration.js";
import { themeFor, type CardSpec } from "./cards.js";
import { storePersonaBytes, storePersonaFile, type PersonaRequest, type StoredMedia } from "./media-upload.js";
import { buildSheet, diffSheet, hasChanges, readSheet, snapshotOf, type PersonaRowView, type SheetSnapshotRow } from "./sheet.js";
import { SheetReadError } from "./xlsx.js";
import { mediaRowsNeedingText, needsFill, rowsNeedingText, writePersonaPosts, type AskFunction, type MediaFiles, type WriterPersona } from "./writer.js";

/** A file still being copied in is left until it has been still this long. */
const MEDIA_SETTLE_MS = 10_000;
/** New files fingerprinted per sync (a big video takes a few seconds). */
const MEDIA_PER_SYNC = 3;

async function sha256File(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Copies a file unless a copy of the same size is already there. */
async function copyIfMissing(source: string, target: string, size: number) {
  const existing = await fsp.stat(target).catch(() => null);
  if (existing?.size === size) return;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID().slice(0, 8)}.tmp`;
  await fsp.copyFile(source, temporary);
  await fsp.rename(temporary, target);
}

/** The Companion's own copy of a dropped file: named by its contents, with its type. */
export function mediaCopyName(sha256: string, fileName: string) {
  return `persona-${sha256.slice(0, 24)}${path.extname(fileName).toLowerCase()}`;
}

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
  /** Fingerprints of files in the media folder, so big videos aren't read again every minute. */
  mediaHashes?: Record<string, { size: number; mtimeMs: number; sha256: string }>;
  /** When making picture cards last failed (they're tried again 30 minutes later). */
  cardsFailedAt?: number;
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
  ai?: {
    providers: () => string[];
    ask: AskFunction;
    /** Apps that can make pictures (ChatGPT, Gemini), and asking one for a picture. */
    imageProviders?: () => string[];
    image?: (provider: string, prompt: string) => Promise<{ bytes: Buffer; mimeType: string }>;
  };
  /** Draws picture cards (the Companion's browser). */
  renderCards?: (specs: CardSpec[]) => Promise<Buffer[]>;
  /** The Companion's media folder: dropped photos and videos are published from copies here. */
  mediaStore?: string;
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
    "media",
    "  Drop a photo (jpg, png, webp) or a video (mp4, mov, m4v, webm) here, and it becomes posts:",
    "  a photo on Instagram, a video on Instagram (as a Reel) and YouTube, at the next free time.",
    "  The AI looks at it and writes the caption (and the YouTube title). Change the date, time or app",
    "  in the sheet like any other post. Only add photos and videos you own or may post.",
    "  Leave the file here until it has been posted.",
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

  /** The website calls the media uploader makes, signed with this Companion's pairing. */
  private requester(token: string): PersonaRequest {
    return <T>(method: "GET" | "POST", pathName: string, body?: unknown) => this.request<T>(token, method, pathName, body);
  }

  /** Saves a stored photo or video of the persona on this computer (for the AI to look at, and to post). */
  private async download(token: string, personaId: string, fileName: string, target: string) {
    const fetchImpl = this.options.fetchImpl || fetch;
    const response = await fetchImpl(`${this.options.origin.replace(/\/$/, "")}/api/personas/companion/${encodeURIComponent(personaId)}/media/${encodeURIComponent(fileName)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`The picture couldn't be downloaded (${response.status}).`);
    const bytes = Buffer.from(await response.arrayBuffer());
    await writeAtomic(target, bytes);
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
    const readmeNow = await fsp.readFile(readme, "utf8").catch(() => "");
    if (readmeNow !== readmeText(persona.name)) await writeAtomic(readme, readmeText(persona.name));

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

    // 3. Photos and videos dropped into the media folder become posts.
    const mediaFolder = path.join(folder, "media");
    await fsp.mkdir(mediaFolder, { recursive: true });
    if (this.options.mediaStore) {
      const stored = await this.storeDroppedMedia(token, persona, mediaFolder, saved);
      if (stored.persona) {
        persona = stored.persona;
        outcome.pushed = true;
      }
      if (stored.creates.length) await push({ creates: stored.creates, editedAt: new Date(this.now() + clockOffset).toISOString() });
      await this.keepMediaCopies(persona, mediaFolder);
      await this.fetchMediaForAi(token, persona);
    }

    // 4. Posts for the coming week, written by the person's own AI.
    // A row added without text (or a new photo or video) is written right away,
    // unless the last try failed; gaps in the week are filled at most every 30 minutes.
    const now = this.now();
    const askedAgain = persona.fillRequestedAt && Date.parse(persona.fillRequestedAt) - clockOffset > saved.lastFillAttemptAt;
    const due = askedAgain
      || now - saved.lastFillAttemptAt > FILL_RETRY_MS
      || (saved.lastFillOk !== false && (rowsNeedingText(persona).length > 0 || mediaRowsNeedingText(persona).length > 0));
    if (mayFill && this.options.ai && needsFill(persona, now) && due) {
      saved.lastFillAttemptAt = now;
      const providers = this.options.ai.providers();
      const fill = await writePersonaPosts(persona, providers, this.options.ai.ask, now, this.mediaFiles());
      saved.lastFillOk = !fill.error && fill.creates.length + fill.edits.length > 0;
      await push({ creates: fill.creates, edits: fill.edits, editedAt: new Date(now + clockOffset).toISOString(), filled: { error: fill.error } });
      outcome.filled = true;
      this.log(`${persona.name}: ${fill.error || `${fill.creates.length + fill.edits.length} post(s) written with ${fill.provider}`}`);
    }

    // 5. Pictures: picture cards for posts that get one, and AI pictures people asked for.
    if (mayFill && this.options.mediaStore) {
      const updated = await this.makePictures(token, persona, saved);
      if (updated) {
        persona = updated;
        outcome.pushed = true;
      }
    }

    // 6. The sheet, rewritten with the latest posts and status (never while it's open).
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

    // 7. The skill file, when the website has a newer skill.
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

  /** Finds the Companion's copies of dropped files, for the AI to look at. */
  private mediaFiles(): MediaFiles | undefined {
    const store = this.options.mediaStore;
    if (!store) return undefined;
    return {
      pathOf: (fileName) => {
        const file = path.join(store, path.basename(fileName));
        return fs.existsSync(file) ? file : null;
      },
      sizeOf: (fileName) => fs.statSync(path.join(store, path.basename(fileName)), { throwIfNoEntry: false })?.size || 0,
    };
  }

  /**
   * New photos and videos in the media folder. Each is stored with AgenticThat
   * and becomes posts there (a photo on Instagram and Facebook, a video also on
   * YouTube), at each app's next free time. A file is used once (by its
   * contents), so a deleted post's file doesn't come back. With a website that
   * can't store files yet, the posts use this computer's copy instead.
   */
  private async storeDroppedMedia(token: string, persona: PersonaView, mediaFolder: string, saved: PersonaState) {
    const store = this.options.mediaStore!;
    const entries = await fsp.readdir(mediaFolder, { withFileTypes: true }).catch(() => []);
    const used = new Set([
      ...((persona as { mediaSeen?: string[] }).mediaSeen || []),
      ...persona.rows.map((row) => row.media?.sha256).filter(Boolean) as string[],
    ]);
    const hashes = saved.mediaHashes ||= {};
    const planned: Array<{ app: string; date: string; deleted?: boolean }> = [...persona.rows];
    const creates: Array<Record<string, unknown>> = [];
    let latest: PersonaView | null = null;
    let fingerprinted = 0;
    for (const entry of entries) {
      if (!entry.isFile() || /^[.~]/.test(entry.name)) continue;
      const kind = mediaKindOf(entry.name) as "photo" | "video" | "";
      if (!kind) continue;
      const file = path.join(mediaFolder, entry.name);
      const stat = await statOrNull(file);
      if (!stat?.size || Date.now() - stat.mtimeMs < MEDIA_SETTLE_MS) continue;
      let known = hashes[entry.name];
      if (!known || known.size !== stat.size || known.mtimeMs !== stat.mtimeMs) {
        if (fingerprinted >= MEDIA_PER_SYNC) continue;
        fingerprinted += 1;
        known = hashes[entry.name] = { size: stat.size, mtimeMs: stat.mtimeMs, sha256: await sha256File(file) };
      }
      if (used.has(known.sha256)) continue;
      used.add(known.sha256);
      const durationSeconds = kind === "video" ? mp4DurationSeconds(file) : 0;
      try {
        const result = await storePersonaFile(this.requester(token), {
          personaId: persona.id,
          name: entry.name,
          file,
          finish: { rows: "new", source: "folder", sha256: known.sha256, durationSeconds },
        }, this.options.fetchImpl || fetch) as StoredMedia & { persona: PersonaView };
        // Posting uses this copy; no need to download it again.
        await copyIfMissing(file, path.join(store, path.basename(result.fileName)), stat.size);
        latest = result.persona;
        this.log(`${persona.name}: ${entry.name} stored and planned as posts`);
        continue;
      } catch (error) {
        if ((error as { status?: number }).status !== 404) {
          used.delete(known.sha256);
          this.log(`${persona.name}: ${entry.name} couldn't be stored (${error instanceof Error ? error.message : error}); trying again next time.`);
          continue;
        }
      }
      const fileName = mediaCopyName(known.sha256, entry.name);
      await copyIfMissing(file, path.join(store, fileName), stat.size);
      const slots = planMediaSlots({
        apps: MEDIA_APPS[kind],
        cadence: persona.cadence,
        timeZone: persona.timeZone,
        rows: planned,
        skips: persona.skips || [],
        now: this.now(),
      });
      for (const slot of slots) {
        planned.push(slot);
        creates.push({
          ...slot,
          source: "media",
          ideaId: `media:${known.sha256.slice(0, 24)}`,
          media: { name: entry.name, fileName, size: stat.size, sha256: known.sha256 },
        });
      }
      this.log(`${persona.name}: ${entry.name} becomes ${slots.map((slot) => `${slot.app} on ${slot.date} ${slot.time}`).join(" and ")}`);
    }
    // Forget files that were removed.
    const present = new Set(entries.map((entry) => entry.name));
    for (const name of Object.keys(hashes)) if (!present.has(name)) delete hashes[name];
    return { creates, persona: latest };
  }

  /** Stored photos and videos the AI is about to write about, saved on this computer first. */
  private async fetchMediaForAi(token: string, persona: PersonaView) {
    const store = this.options.mediaStore!;
    for (const group of mediaRowsNeedingText(persona).slice(0, 2)) {
      const media = group[0].media as { fileName: string; url?: string } | undefined;
      if (!media?.url) continue;
      const target = path.join(store, path.basename(media.fileName));
      if (await statOrNull(target)) continue;
      await this.download(token, persona.id, media.fileName, target).catch((error) => {
        this.log(`${persona.name}: couldn't fetch ${media.fileName} for the AI (${error instanceof Error ? error.message : error}).`);
      });
    }
  }

  /**
   * Makes pictures: picture cards (drawn here, a few per sync) for posts that
   * get one, and one AI picture per sync for posts people asked one for. Each
   * is stored and put on its post. Answers with the persona as it is after.
   */
  private async makePictures(token: string, persona: PersonaView, saved: PersonaState): Promise<PersonaView | null> {
    type Row = PersonaView["rows"][number] & { pictureMode?: string; pictureRequest?: string | null; card?: string; versions?: Record<string, string> };
    const rows = persona.rows as Row[];
    const request = this.requester(token);
    let latest: PersonaView | null = null;
    const store = async (row: Row, bytes: Buffer, extension: string, source: "card" | "ai") => {
      const name = `${safeFileName(persona.name)} ${source === "ai" ? "picture" : "card"} ${row.date || "post"}${extension}`;
      const result = await storePersonaBytes(request, { personaId: persona.id, name, bytes, finish: { rowId: row.id, source } }, this.options.fetchImpl || fetch);
      latest = result.persona as PersonaView;
      await writeAtomic(path.join(this.options.mediaStore!, path.basename(result.fileName)), bytes).catch(() => undefined);
    };

    // AI pictures: one per sync, from ChatGPT or Gemini.
    const wantsAi = rows.find((row) => row.pictureRequest === "ai" && !row.locked);
    if (wantsAi && this.options.ai?.image) {
      const providers = this.options.ai.imageProviders?.() || [];
      let reason = providers.length ? "" : "Connect ChatGPT or Gemini in the Companion to make AI pictures.";
      for (const provider of providers) {
        try {
          const picture = await this.options.ai.image(provider, aiPicturePrompt(persona, wantsAi));
          const extension = picture.mimeType.includes("jpeg") ? ".jpg" : picture.mimeType.includes("webp") ? ".webp" : ".png";
          await store(wantsAi, picture.bytes, extension, "ai");
          this.log(`${persona.name}: AI picture made with ${provider}`);
          reason = "";
          break;
        } catch (error) {
          reason = `${provider} couldn't make the picture: ${error instanceof Error ? error.message : error}`;
        }
      }
      if (reason) {
        const result = await this.request<{ persona: PersonaView }>(token, "POST", `companion/${encodeURIComponent(persona.id)}/rows/${encodeURIComponent(wantsAi.id)}/picture-failed`, { reason });
        latest = result.persona;
        this.log(`${persona.name}: ${reason}`);
      }
    }

    // Picture cards: for posts with their text, a few per sync.
    const current = (latest as PersonaView | null) || persona;
    const wantsCard = (current.rows as Row[]).filter((row) => !row.locked && row.text
      && ((row.pictureMode === "card" && !row.media && row.pictureRequest !== "ai") || row.pictureRequest === "card")).slice(0, 6);
    if (wantsCard.length && this.options.renderCards && Date.now() - (saved.cardsFailedAt || 0) > FILL_RETRY_MS) {
      try {
        const theme = themeFor(persona.id);
        const pictures = await this.options.renderCards(wantsCard.map((row) => ({ personaName: persona.name, theme, ...cardWords({ text: row.text, versions: { card: row.card || "" } }) })));
        for (const [index, row] of wantsCard.entries()) await store(row, pictures[index], ".png", "card");
        this.log(`${persona.name}: ${wantsCard.length} picture card(s) made`);
        saved.cardsFailedAt = 0;
      } catch (error) {
        saved.cardsFailedAt = Date.now();
        this.log(`${persona.name}: picture cards couldn't be made (${error instanceof Error ? error.message : error}); trying again in 30 minutes.`);
      }
    }
    return latest;
  }

  /** Puts back the Companion's copy of a dropped file that hasn't been posted yet, if it went missing. */
  private async keepMediaCopies(persona: PersonaView, mediaFolder: string) {
    const store = this.options.mediaStore!;
    for (const row of persona.rows) {
      if (!row.media || row.status === "Posted") continue;
      const target = path.join(store, path.basename(row.media.fileName));
      if (await statOrNull(target)) continue;
      const source = path.join(mediaFolder, path.basename(row.media.name));
      const stat = await statOrNull(source);
      if (stat) await copyIfMissing(source, target, stat.size).catch(() => undefined);
    }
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

/** What to ask ChatGPT or Gemini for: a real-looking photo that fits the post and the persona. */
export function aiPicturePrompt(persona: { name: string; skill: string }, row: { app: string; text: string }) {
  // Who the persona is and who it's for: the skill's first two sections, not its instructions.
  const section = (title: string) => {
    const lines = persona.skill.replace(/\r/g, "").split("\n");
    const start = lines.findIndex((line) => line.replace(/^#+\s*/, "").trim().toLowerCase() === title.toLowerCase() && line.startsWith("#"));
    if (start < 0) return "";
    const end = lines.findIndex((line, index) => index > start && line.startsWith("#"));
    return lines.slice(start + 1, end < 0 ? undefined : end).join(" ").replace(/\s+/g, " ").trim();
  };
  const about = [section("Who I am"), section("Who I write for")].filter(Boolean).join(" ").slice(0, 600);
  const app = row.app === "linkedin" ? "LinkedIn" : row.app === "x" ? "X" : row.app[0].toUpperCase() + row.app.slice(1);
  return [
    `Generate a new image: one realistic photo to go with this ${app} post by "${persona.name}". Make the picture now; there is nothing to upload or edit.`,
    about ? `Who the post is from and for: ${about}` : "",
    `The post: "${row.text.replace(/#[\w-]+/g, "").replace(/\s+/g, " ").trim().slice(0, 600)}"`,
    "The photo must look like a real, candid photo taken on a good phone camera: natural light, real people and real places that fit the persona's audience, nothing staged or glossy.",
    "No text, words, logos or watermarks in the picture. No collage. Portrait 4:5 or square.",
  ].filter(Boolean).join("\n");
}
