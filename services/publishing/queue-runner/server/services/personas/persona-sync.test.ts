import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { addLibraryMedia, addRows, applyCompanionChanges, newPersona, personaView, setRowPicture } from "../../../../../../src/platform/personas/personas-model.js";
import { MEDIA_APPS, mediaKindOf, planMediaSlots } from "../../../shared/personas.js";
import { buildSheet, readSheet } from "./sheet.js";
import { PersonaSync } from "./persona-sync.js";

// Tuesday 1 Dec 2026, 08:00 in India.
const START = Date.parse("2026-12-01T02:30:00.000Z");

/**
 * The website, in memory, using the real persona model. With `cloud`, it also
 * stores files (start, signed parts, finish) and serves them back, like the
 * real one; without it, it's an older website that can't store files.
 */
function fakeWebsite(persona: ReturnType<typeof newPersona>, clock: { now: number }, { cloud = false } = {}) {
  const accountsById = new Map([["acc_li", { id: "acc_li", platform: "linkedin", enabled: true }]]);
  const requests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
  const stored = new Map<string, { name: string; size: number; parts: Buffer[] }>();
  const files = new Map<string, Buffer>();
  const view = () => personaView(persona, { accountsById, now: clock.now });
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const { pathname } = new URL(url);
    // A part sent straight to storage.
    if (url.startsWith("https://storage.example/")) {
      const [id, index] = pathname.split("/").filter(Boolean);
      stored.get(id)!.parts[Number(index)] = Buffer.from(init.body as Uint8Array);
      return new Response(null, { status: 200 });
    }
    assert.equal((init.headers as Record<string, string>).authorization, "Bearer pairing-token");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method: String(init.method || "GET"), url, body });
    const parts = pathname.replace(/^\/api\/personas\//, "").split("/").map(decodeURIComponent);
    if (parts[2] === "media" && !cloud) return Response.json({ message: "Not found." }, { status: 404 });
    if (parts[2] === "media" && (init.method || "GET") === "GET") return new Response(files.get(parts[3]) || null, { status: files.has(parts[3]) ? 200 : 404 });
    if (init.method === undefined || init.method === "GET") return Response.json({ personas: [view()], serverTime: new Date(clock.now).toISOString() });
    if (parts[2] === "media" && parts[3] === "start") {
      const id = `stage_${stored.size + 1}`;
      stored.set(id, { name: body.name, size: body.size, parts: [] });
      return Response.json({ id, offset: 0, chunkSize: 5, fileName: `media_${id}` }, { status: 201 });
    }
    if (parts[2] === "media" && parts[5] === "authorize") return Response.json(body.parts.map((part: { index: number }) => ({ ...part, signedUrl: `https://storage.example/${parts[3]}/${part.index}` })));
    if (parts[2] === "media" && parts[5] === "complete") return Response.json({ offset: 0 });
    if (parts[2] === "media" && parts[4] === "finish") {
      const upload = stored.get(parts[3])!;
      const bytes = Buffer.concat(upload.parts);
      assert.equal(bytes.length, upload.size);
      const fileName = `media_${parts[3]}${path.extname(upload.name).toLowerCase()}`;
      files.set(fileName, bytes);
      const record = addLibraryMedia(persona, { name: upload.name, kind: mediaKindOf(upload.name), fileName, mimeType: "image/png", size: bytes.length, artifact: { path: fileName }, sha256: body.sha256 || "", source: body.source });
      if (body.rowId) setRowPicture(persona, body.rowId, { fileName, mode: body.source === "ai" ? "ai" : "card" }, { now: clock.now });
      if (body.rows === "new") {
        const slots = planMediaSlots({ apps: MEDIA_APPS[record.kind as "photo" | "video"], cadence: persona.cadence as Record<string, { perWeek: number; times: string[] }>, timeZone: persona.timeZone, rows: persona.rows, now: clock.now });
        addRows(persona, slots.map((slot) => ({ ...slot, source: "media", mediaRef: fileName })), { now: clock.now });
      }
      return Response.json({ fileName, persona: view() });
    }
    if (parts[2] === "rows" && parts[4] === "picture-failed") {
      const row = persona.rows.find((item: { id: string }) => item.id === parts[3]);
      row.pictureRequest = null;
      row.note = body.reason;
      return Response.json({ persona: view() });
    }
    applyCompanionChanges(persona, body, { now: clock.now });
    return Response.json({ persona: view(), outcomes: [] });
  }) as typeof fetch;
  return { fetchImpl, requests, view, files };
}

/** An AI that writes "<app> post N" for every post it's asked for. */
function fakeAi() {
  const prompts: string[] = [];
  const attachments: unknown[] = [];
  return {
    prompts,
    attachments,
    providers: () => ["chatgpt"],
    ask: async (_provider: string, prompt: string, attachment?: unknown) => {
      prompts.push(prompt);
      attachments.push(attachment);
      const lines: string[] = [];
      let idea = 0;
      for (const line of prompt.split("\n")) {
        const ideaMatch = /^\[IDEA (\d+)\]$/.exec(line);
        if (ideaMatch) { idea = Number(ideaMatch[1]); lines.push(line); continue; }
        const appMatch = /^\[(LINKEDIN|X|FACEBOOK|INSTAGRAM|YOUTUBE)\]$/.exec(line);
        if (appMatch && idea) lines.push(line, `${appMatch[1].toLowerCase()} post ${idea}`);
      }
      return `${lines.join("\n")}\n[END]`;
    },
  };
}

async function setup({ cloud = false, pictureApps = [] as string[], renderCards = undefined as undefined | ((specs: unknown[]) => Promise<Buffer[]>) } = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "personas-"));
  const clock = { now: START };
  const persona = newPersona({
    name: "Placement Coach",
    skill: "# Placement Coach\nHelps freshers get hired.",
    timeZone: "Asia/Kolkata",
    cadence: { linkedin: { perWeek: 5, times: ["09:30"] } },
    accounts: { linkedin: { accountId: "acc_li" } },
    holdFirstWeek: false,
    pictureApps,
  }, { userId: "user_1", now: START });
  const website = fakeWebsite(persona, clock, { cloud });
  const ai = fakeAi();
  const sync = new PersonaSync({
    pairing: async () => ({ token: "pairing-token" }),
    origin: "https://site.example",
    root: path.join(root, "AgenticThat Personas"),
    stateFile: path.join(root, "state", "personas-sync.json"),
    ai,
    mediaStore: path.join(root, "companion-uploads"),
    renderCards: renderCards as never,
    fetchImpl: website.fetchImpl,
    now: () => clock.now,
    log: () => undefined,
  });
  const folder = path.join(root, "AgenticThat Personas", "Placement Coach");
  return { root, clock, persona, website, ai, sync, folder, sheet: path.join(folder, "Placement Coach - Schedule.xlsx"), skill: path.join(folder, "Placement Coach.skill.md") };
}

/** Saves a file as a person would: a minute after it last changed (file times are real, not the test clock). */
async function touchLater(file: string) {
  const at = (await fsp.stat(file)).mtimeMs + 60_000;
  await fsp.utimes(file, at / 1000, at / 1000);
}

async function saveSheet(file: string, rows: Parameters<typeof buildSheet>[1]) {
  const before = fs.existsSync(file) ? (await fsp.stat(file)).mtimeMs : Date.now();
  await fsp.writeFile(file, buildSheet("Placement Coach", rows));
  const at = Math.max(before, Date.now()) + 60_000;
  await fsp.utimes(file, at / 1000, at / 1000);
}

test("the first sync makes the folder, writes the week with the AI and fills the sheet", async () => {
  const { sync, folder, sheet, skill, persona, ai } = await setup();
  const report = await sync.syncOnce();
  assert.equal(report.filled, 1);
  assert.equal(report.written, 1);
  assert.ok(fs.existsSync(path.join(folder, "How this works.txt")));
  assert.equal(fs.readFileSync(skill, "utf8"), "# Placement Coach\nHelps freshers get hired.\n");
  assert.match(ai.prompts[0], /Helps freshers get hired\./);
  // Tue–Mon: weekdays only, starting today at 09:30.
  assert.deepEqual(persona.rows.map((row) => row.date), ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07"]);
  assert.ok(persona.rows.every((row) => /^linkedin post \d$/.test(row.text)));
  const fileRows = readSheet(fs.readFileSync(sheet));
  assert.equal(fileRows.length, 5);
  assert.deepEqual(fileRows.map((row) => row.id), persona.rows.map((row) => row.id));
  assert.equal(fileRows[0].statusText, "Scheduling…");

  // Nothing changed: nothing is sent or written again.
  const again = await sync.syncOnce();
  assert.deepEqual([again.pushed, again.written, again.filled], [0, 0, 0]);
});

test("a saved sheet sends edits, deletions and new rows; the AI writes the new row", async () => {
  const { sync, sheet, persona, clock, website } = await setup();
  await sync.syncOnce();
  const view = website.view();
  const [first, second, ...rest] = view.rows;
  clock.now += 60_000;
  await saveSheet(sheet, [
    { ...first, time: "11:00" },
    ...rest,
    { id: "", date: "2026-12-05", time: "10:00", app: "linkedin", text: "", hold: false, status: "" },
  ]);
  clock.now += 5_000;
  const report = await sync.syncOnce();
  assert.equal(report.pushed, 1);
  const push = website.requests.find((request) => request.method === "POST" && Array.isArray(request.body?.deletes) && (request.body?.deletes as string[]).length);
  assert.deepEqual(push?.body?.deletes, [second.id]);
  assert.equal(persona.rows.find((row) => row.id === first.id)?.time, "11:00");
  assert.equal(persona.rows.some((row) => row.id === second.id && !row.deleted), false);
  assert.equal(persona.rows.some((row) => row.date === second.date && !row.deleted), false, "the deleted post's day stays free");
  const added = persona.rows.find((row) => row.date === "2026-12-05");
  assert.equal(added?.source, "sheet");
  // The empty new row and the gap left by the deleted one are written by the AI.
  assert.match(added?.text || "", /^linkedin post \d$/);
  const fileRows = readSheet(fs.readFileSync(sheet));
  assert.ok(fileRows.every((row) => row.id), "the new row has its id in the sheet now");
  assert.equal(fileRows.find((row) => row.id === first.id)?.time, "11:00");
});

test("an open sheet isn't overwritten, and its new rows aren't sent twice", async () => {
  const { sync, sheet, folder, persona, clock, website } = await setup();
  await sync.syncOnce();
  const view = website.view();
  await fsp.writeFile(path.join(folder, "~$Placement Coach - Schedule.xlsx"), "lock");
  clock.now += 60_000;
  const typed = { id: "", date: "2026-12-05", time: "10:00", app: "linkedin", text: "My own post", hold: false, status: "" };
  await saveSheet(sheet, [...view.rows, typed]);
  const first = await sync.syncOnce();
  assert.deepEqual(first.waitingForExcel, ["Placement Coach"]);
  assert.equal(persona.rows.filter((row) => row.text === "My own post").length, 1);
  // Saved again while still open: the same typed row isn't added again.
  clock.now += 60_000;
  await saveSheet(sheet, [...view.rows, typed]);
  await sync.syncOnce();
  assert.equal(persona.rows.filter((row) => row.text === "My own post").length, 1);
  assert.equal(readSheet(fs.readFileSync(sheet)).filter((row) => !row.id).length, 1, "the file still holds what the person typed");
  // Excel closes: the sheet is rewritten with ids and status.
  await fsp.rm(path.join(folder, "~$Placement Coach - Schedule.xlsx"));
  const closed = await sync.syncOnce();
  assert.equal(closed.written, 1);
  assert.ok(readSheet(fs.readFileSync(sheet)).every((row) => row.id));
});

test("an edited skill file updates the persona; a newer website skill rewrites the file", async () => {
  const { sync, skill, persona, clock } = await setup();
  await sync.syncOnce();
  clock.now += 60_000;
  await fsp.writeFile(skill, "# Placement Coach\nNow also covers internships.\n");
  await touchLater(skill);
  await sync.syncOnce();
  assert.equal(persona.skill, "# Placement Coach\nNow also covers internships.");
  clock.now += 60_000;
  persona.skill = "# Placement Coach\nWebsite edit.";
  persona.skillUpdatedAt = new Date((await fsp.stat(skill)).mtimeMs + 60_000).toISOString();
  await sync.syncOnce();
  assert.equal(fs.readFileSync(skill, "utf8"), "# Placement Coach\nWebsite edit.\n");
});

test("an unreadable sheet is kept as a copy and written again", async () => {
  const { sync, sheet, folder, clock } = await setup();
  await sync.syncOnce();
  clock.now += 60_000;
  await fsp.writeFile(sheet, "not a workbook");
  await touchLater(sheet);
  await sync.syncOnce();
  assert.ok(fs.readdirSync(folder).some((name) => /\(unreadable \d+\)\.xlsx$/.test(name)));
  assert.equal(readSheet(fs.readFileSync(sheet)).length, 5);
});

test("a renamed persona's folder and files follow the new name", async () => {
  const { sync, persona, root } = await setup();
  await sync.syncOnce();
  persona.name = "Career Coach";
  await sync.syncOnce();
  const folder = path.join(root, "AgenticThat Personas", "Career Coach");
  assert.deepEqual(fs.readdirSync(folder).sort(), ["Career Coach - Schedule.xlsx", "Career Coach.skill.md", "How this works.txt", "media"]);
  assert.equal(fs.existsSync(path.join(root, "AgenticThat Personas", "Placement Coach")), false);
});

test("without a pairing nothing happens", async () => {
  const { website, root } = await setup();
  const sync = new PersonaSync({ pairing: async () => null, origin: "https://site.example", root, stateFile: path.join(root, "s.json"), fetchImpl: website.fetchImpl });
  assert.deepEqual(await sync.syncOnce(), { personas: 0, pushed: 0, written: 0, filled: 0, waitingForExcel: [], errors: [] });
  assert.equal(website.requests.length, 0);
});

test("a photo dropped in the media folder becomes an Instagram post the AI writes from the photo", async () => {
  const { sync, folder, persona, ai, root } = await setup();
  await sync.syncOnce();
  const photo = path.join(folder, "media", "Campus Drive.jpg");
  await fsp.writeFile(photo, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  // Still being copied in: left alone for now.
  await sync.syncOnce();
  assert.equal(persona.rows.some((row) => row.media), false);
  const settled = (Date.now() - 60_000) / 1000;
  await fsp.utimes(photo, settled, settled);
  await sync.syncOnce();
  const rows = persona.rows.filter((row) => row.media && row.app === "instagram");
  assert.deepEqual(persona.rows.filter((row) => row.media).map((row) => row.app).sort(), ["facebook", "instagram"]);
  assert.equal(rows[0].media.name, "Campus Drive.jpg");
  assert.equal(rows[0].media.kind, "photo");
  assert.match(rows[0].media.fileName, /^persona-[a-f0-9]{24}\.jpg$/);
  const copy = path.join(root, "companion-uploads", rows[0].media.fileName);
  assert.ok(fs.existsSync(copy), "the Companion keeps its own copy to publish from");
  // The AI got the photo and wrote the caption, plus versions for other apps.
  assert.deepEqual(ai.attachments.at(-1), { images: [copy] });
  assert.match(ai.prompts.at(-1) || "", /The photo is attached \(file name: "Campus Drive\.jpg"\)/);
  assert.equal(rows[0].text, "instagram post 1");
  assert.equal(rows[0].versions.linkedin, "linkedin post 1");
  // The sheet shows the file's name.
  assert.match(fs.readFileSync(path.join(folder, "How this works.txt"), "utf8"), /Drop a photo/);
  // The same file isn't used twice, even after its posts are deleted.
  for (const row of persona.rows.filter((item) => item.media)) row.deleted = true;
  await sync.syncOnce();
  assert.equal(persona.rows.filter((row) => row.media && !row.deleted).length, 0);
  // A lost copy is put back while the post is waiting.
  rows[0].deleted = false;
  await fsp.rm(copy);
  await sync.syncOnce();
  assert.ok(fs.existsSync(copy));
});

test("a dropped video becomes an Instagram Reel and a YouTube video with a title", async () => {
  const { sync, folder, persona, ai } = await setup();
  await sync.syncOnce();
  const video = path.join(folder, "media", "mock interview.mp4");
  await fsp.writeFile(video, Buffer.alloc(64, 1));
  const settled = (Date.now() - 60_000) / 1000;
  await fsp.utimes(video, settled, settled);
  await sync.syncOnce();
  const rows = persona.rows.filter((row) => row.media);
  assert.deepEqual(rows.map((row) => row.app).sort(), ["facebook", "instagram", "youtube"]);
  assert.ok(rows.every((row) => row.text), "both posts were written");
  assert.equal((ai.attachments.at(-1) as { video: { sizeBytes: number } }).video.sizeBytes, 64);
  assert.match(ai.prompts.at(-1) || "", /\[YOUTUBE\]/);
});

test("with a website that stores files, a dropped photo is stored once and its posts point at it", async () => {
  const { sync, folder, persona, website, root } = await setup({ cloud: true });
  await sync.syncOnce();
  const photo = path.join(folder, "media", "Team.png");
  await fsp.writeFile(photo, Buffer.from("not-really-a-png-but-12345"));
  const settled = (Date.now() - 60_000) / 1000;
  await fsp.utimes(photo, settled, settled);
  await sync.syncOnce();
  const rows = persona.rows.filter((row) => row.media);
  assert.deepEqual(rows.map((row) => row.app).sort(), ["facebook", "instagram"]);
  assert.ok(rows.every((row) => row.media.fileName === "media_stage_1.png" && row.media.artifact), "stored, not just on this computer");
  assert.equal(website.files.get("media_stage_1.png")?.toString(), "not-really-a-png-but-12345", "sent in parts, joined back the same");
  assert.ok(fs.existsSync(path.join(root, "companion-uploads", "media_stage_1.png")), "kept here too, so posting needn't download it");
  assert.ok(rows.every((row) => row.text), "the AI wrote them");
  await sync.syncOnce();
  assert.equal(persona.rows.filter((row) => row.media).length, 2, "not stored twice");
});

test("posts that get a picture get a picture card, drawn here and stored", async () => {
  const drawn: unknown[] = [];
  const { sync, persona, website } = await setup({ cloud: true, pictureApps: ["linkedin"], renderCards: async (specs) => {
    drawn.push(...specs);
    return specs.map(() => Buffer.from("PNG-card-bytes"));
  } });
  await sync.syncOnce();
  const linkedin = persona.rows.filter((row) => row.app === "linkedin");
  assert.equal(linkedin.length, 5);
  assert.ok(linkedin.every((row) => row.media?.name.startsWith("Placement Coach card ") && row.pictureMode === "card"), "each post got its card");
  assert.equal(drawn.length, 5);
  assert.match(JSON.stringify(drawn[0]), /"personaName":"Placement Coach"/);
  assert.equal(website.files.size, 5);
  const view = website.view();
  assert.ok(view.rows.every((row: { status: string }) => row.status === "Scheduling…"), "no longer waiting for pictures");
});

test("an AI picture someone asked for is made, stored and put on the post; a failure says why", async () => {
  const { sync, persona, ai } = await setup({ cloud: true });
  await sync.syncOnce();
  const [first, second] = persona.rows;
  first.pictureRequest = { kind: "ai", at: new Date(START).toISOString() };
  first.pictureMode = "ai";
  const asked: string[] = [];
  Object.assign(ai, {
    imageProviders: () => ["chatgpt"],
    image: async (_provider: string, prompt: string) => {
      asked.push(prompt);
      return { bytes: Buffer.from("JPEG-bytes"), mimeType: "image/jpeg" };
    },
  });
  await sync.syncOnce();
  assert.match(asked[0], /^Generate a new image: one realistic photo to go with this LinkedIn post by "Placement Coach"\. Make the picture now; there is nothing to upload or edit\./);
  assert.doesNotMatch(asked[0], /persona's brain/);
  assert.match(asked[0], /No text, words, logos/);
  assert.deepEqual([first.pictureMode, first.pictureRequest, first.media?.name.endsWith(".jpg")], ["ai", null, true]);
  second.pictureRequest = { kind: "ai", at: new Date(START).toISOString() };
  Object.assign(ai, { image: async () => { throw new Error("You've reached today's image limit"); } });
  await sync.syncOnce();
  assert.equal(second.pictureRequest, null);
  assert.match(second.note, /chatgpt couldn't make the picture: You've reached today's image limit/);
});
