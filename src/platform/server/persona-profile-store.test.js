import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_STORE = "json";
process.env.PERSONA_PROFILES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "persona-profiles-"));
process.env.PERSONAS_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "persona-profiles-personas-"));
process.env.PUBLISHING_SHEET_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "persona-profiles-sheet-"));

const {
  chooseFace, discardDraft, editDraft, newFaces, profileDraft, profileOverview, profileTestHooks, redoPhotos, saveDraft, startProfile,
} = await import("./persona-profile-store.js");

let now = Date.parse("2026-12-04T00:00:00.000Z");

function profileAnswer(overrides = {}) {
  return {
    name: "Riya Sharma",
    bio: "Strong in 30 mins a day 💪 | Mumbai",
    about: "A trainer who left a corporate job.",
    audience: "Working women",
    topics: ["Home workouts", "Desk stretches", "Protein on a budget", "Sleep"],
    voice: "Warm and direct.",
    avoid: "No crash diets.",
    look: { gender: "woman", age: 29, ethnicity: "Indian", skin: "medium brown", hair: "long black ponytail", build: "athletic", face: "wide smile", style: "sportswear", signature: "gold nose stud" },
    scenes: ["Squats at home", "Stretching at a desk", "Jogging at sunrise", "Cooking breakfast"],
    ...overrides,
  };
}

function fakeWorld({ answers = [profileAnswer()] } = {}) {
  const calls = { prompts: [], generate: [], characters: [], saved: [], created: [] };
  const requests = new Map();
  let nextRequest = 0;
  const personas = [];
  const world = {
    calls,
    requests,
    personas,
    driveReady: true,
    characterState: "in_progress",
    finish(requestId, status = "completed", count = 1) {
      requests.set(requestId, { status, images: Array.from({ length: count }, (_, index) => `https://cdn.higgsfield.test/${requestId}/${index}.jpg`) });
    },
    finishAll(count = 1) {
      for (const [id, request] of requests) if (request.status === "queued") world.finish(id, "completed", count);
    },
  };
  profileTestHooks.use({
    writeProfile: async (prompt) => {
      calls.prompts.push(prompt);
      return answers[Math.min(calls.prompts.length - 1, answers.length - 1)];
    },
    images: {
      higgsfieldConfigured: () => true,
      generateImages: async (input) => {
        calls.generate.push(input);
        const id = `req_${++nextRequest}`;
        requests.set(id, { status: "queued", images: [] });
        return id;
      },
      imageStatus: async (id) => {
        const request = requests.get(id);
        return { ...request, done: ["completed", "failed", "nsfw"].includes(request.status) };
      },
      createCharacter: async (input) => {
        calls.characters.push(input);
        return `char_${calls.characters.length}`;
      },
      characterStatus: async () => ({ status: world.characterState, done: ["completed", "failed"].includes(world.characterState) }),
      downloadImage: async (url) => ({ bytes: Buffer.from(url), mimeType: "image/jpeg", extension: ".jpg" }),
    },
    drive: {
      status: async () => (world.driveReady ? { ready: true, reason: "" } : { ready: false, reason: "Connect Google first." }),
      save: async (workspaceId, folders, files) => {
        calls.saved.push({ folders, files });
        return { folderId: "folder_1", folderUrl: "https://drive.google.com/drive/folders/folder_1", files: files.map((file, index) => ({ id: `file_${index}`, name: file.name })) };
      },
      file: async () => ({ bytes: Buffer.from("x"), mimeType: "image/jpeg" }),
    },
    personas: {
      looks: async () => personas.map((persona) => ({ name: persona.name, look: persona.profile?.look || null })),
      create: async (principal, input) => {
        if (personas.some((persona) => persona.name === input.name)) throw new Error("There's already a persona with this name.");
        const persona = { id: `persona_${personas.length + 1}`, ...input, profile: null };
        personas.push(persona);
        calls.created.push(input);
        return persona;
      },
      attach: async (workspaceId, personaId, profile) => {
        const persona = personas.find((item) => item.id === personaId);
        persona.profile = profile;
        return { id: persona.id, name: persona.name, profile };
      },
    },
  }, () => now);
  return world;
}

/** Lets the page's next "how is it going" reach Higgsfield. */
const later = () => { now += 5_000; };

test("a role becomes a profile, faces, a learned face, photos, then a saved persona in Drive", async () => {
  const world = fakeWorld();
  const principal = { workspaceId: "ws_profile_1", userId: "user_1" };

  let draft = await startProfile(principal, { description: "Fitness influencer for busy working women" });
  assert.equal(draft.stage, "faces");
  assert.equal(draft.profile.name, "Riya Sharma");
  assert.equal(world.calls.generate[0].batchSize, 4);
  assert.match(world.calls.generate[0].prompt, /29-year-old Indian woman/);

  // Not ready yet: stays on faces.
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  assert.equal(draft.stage, "faces");

  world.finish("req_1", "completed", 4);
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  assert.equal(draft.stage, "pick");
  assert.equal(draft.faces.length, 4);

  draft = await chooseFace(principal, draft.id, 2);
  assert.equal(draft.stage, "learning");
  assert.equal(world.calls.characters[0].imageUrls[0], "https://cdn.higgsfield.test/req_1/2.jpg");

  world.characterState = "completed";
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  assert.equal(draft.stage, "photos");
  const photoCalls = world.calls.generate.slice(1);
  assert.equal(photoCalls.length, 4);
  assert.ok(photoCalls.every((call) => call.referenceId === "char_1" && call.aspectRatio === "3:4"));
  assert.notEqual(photoCalls[0].idempotencyKey, photoCalls[1].idempotencyKey);

  world.finishAll();
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  assert.equal(draft.stage, "review");
  assert.equal(draft.photos.length, 4);
  assert.equal(draft.face, "https://cdn.higgsfield.test/req_1/2.jpg");

  draft = await editDraft(principal, draft.id, { bio: "New bio", topics: ["A", "B", "C"] });
  assert.equal(draft.profile.bio, "New bio");

  const result = await saveDraft(principal, draft.id, { timeZone: "Asia/Kolkata" });
  assert.deepEqual(world.calls.saved[0].folders, ["Personas", "Riya Sharma"]);
  assert.deepEqual(world.calls.saved[0].files.map((file) => file.name), [
    "Riya Sharma - profile photo.jpg", "Riya Sharma - photo 1.jpg", "Riya Sharma - photo 2.jpg", "Riya Sharma - photo 3.jpg", "Riya Sharma - photo 4.jpg", "Riya Sharma - profile.txt",
  ]);
  assert.match(world.calls.saved[0].files[5].bytes.toString("utf8"), /New bio/);
  assert.equal(world.calls.created[0].autoFill, true);
  assert.match(world.calls.created[0].skill, /^# Riya Sharma/);
  assert.equal(result.persona.profile.photoFileId, "file_0");
  assert.deepEqual(result.persona.profile.photoFileIds, ["file_1", "file_2", "file_3", "file_4"]);
  assert.equal(result.persona.profile.characterId, "char_1");
  assert.equal((await profileOverview(principal.workspaceId)).drafts.length, 0);
});

test("a new persona that looks like an existing one is written again, told who to look different from", async () => {
  const twin = profileAnswer({ name: "Ananya Rao" });
  const different = profileAnswer({ name: "Kavya Iyer", look: { ...profileAnswer().look, age: 45, hair: "short grey bob", signature: "red glasses" } });
  const world = fakeWorld({ answers: [twin, different] });
  world.personas.push({ id: "persona_old", name: "Riya Sharma", profile: { look: profileAnswer().look } });
  const draft = await startProfile({ workspaceId: "ws_profile_2", userId: "user_1" }, { description: "Yoga teacher" });
  assert.equal(world.calls.prompts.length, 2);
  assert.match(world.calls.prompts[0], /Riya Sharma: woman, 29, Indian/);
  assert.match(world.calls.prompts[1], /Ananya Rao looks too much like Riya Sharma/);
  assert.equal(draft.profile.name, "Kavya Iyer");
});

test("a bio that still mentions AI after a second try is cleaned", async () => {
  const world = fakeWorld({ answers: [profileAnswer({ bio: "Your AI fitness buddy. Mumbai" })] });
  const draft = await startProfile({ workspaceId: "ws_profile_3", userId: "user_1" }, { description: "Fitness" });
  assert.equal(world.calls.prompts.length, 2);
  assert.equal(draft.profile.bio, "Mumbai");
});

test("failed faces ask for new ones; new photos and a different face work from review", async () => {
  const world = fakeWorld();
  const principal = { workspaceId: "ws_profile_4", userId: "user_1" };
  let draft = await startProfile(principal, { description: "Chef" });
  world.finish("req_1", "nsfw", 0);
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  assert.equal(draft.stage, "pick");
  assert.match(draft.error, /didn't allow/);

  draft = await newFaces(principal, draft.id);
  assert.equal(draft.stage, "faces");
  assert.equal(world.calls.generate[1].idempotencyKey.endsWith(":faces:2"), true);
  world.finish("req_2", "completed", 4);
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  draft = await chooseFace(principal, draft.id, 0);
  world.characterState = "completed";
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  world.finishAll();
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  assert.equal(draft.stage, "review");

  draft = await redoPhotos(principal, draft.id);
  assert.equal(draft.stage, "photos");
  assert.equal(world.calls.characters.length, 1, "the same face isn't learned again");

  world.finishAll();
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  world.characterState = "in_progress";
  draft = await chooseFace(principal, draft.id, 3);
  assert.equal(draft.stage, "learning");
  assert.equal(world.calls.characters.length, 2);
});

test("saving waits for Google Drive, and a taken name is refused before anything is saved", async () => {
  const world = fakeWorld();
  const principal = { workspaceId: "ws_profile_5", userId: "user_1" };
  let draft = await startProfile(principal, { description: "Chef" });
  world.finish("req_1", "completed", 4);
  later();
  await profileDraft(principal.workspaceId, draft.id);
  await chooseFace(principal, draft.id, 1);
  world.characterState = "completed";
  later();
  await profileDraft(principal.workspaceId, draft.id);
  world.finishAll();
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);

  world.driveReady = false;
  await assert.rejects(saveDraft(principal, draft.id, {}), /Connect Google first/);
  world.driveReady = true;
  world.personas.push({ id: "persona_x", name: "Riya Sharma", profile: null });
  await assert.rejects(saveDraft(principal, draft.id, {}), /already a persona called Riya Sharma/);
  assert.equal(world.calls.saved.length, 0);

  await discardDraft(principal, draft.id);
  assert.equal((await profileOverview(principal.workspaceId)).drafts.length, 0);
});

function geminiFakes(world, { failFirst = 0, refuse = false } = {}) {
  const stored = new Map();
  const made = [];
  let failures = failFirst;
  return {
    stored,
    made,
    hooks: {
      gemini: {
        configured: () => true,
        generate: async (input) => {
          if (refuse) throw Object.assign(new Error("Gemini didn't allow this picture."), { retry: false });
          if (failures > 0) {
            failures -= 1;
            throw Object.assign(new Error("Gemini is busy. Trying again shortly."), { retry: true });
          }
          made.push(input);
          return { bytes: Buffer.from(`png:${made.length}`), mimeType: "image/png" };
        },
        toJpeg: async (picture) => ({ bytes: Buffer.from(`jpg:${picture.bytes}`), mimeType: "image/jpeg" }),
      },
      storage: {
        put: async (workspaceId, name, bytes) => { stored.set(name, bytes); },
        get: async (workspaceId, name) => {
          if (!stored.has(name)) throw new Error("missing");
          return stored.get(name);
        },
        remove: async (workspaceId, name) => { stored.delete(name); },
      },
    },
  };
}

test("with Gemini: faces, then photos of the chosen face, stored privately, then saved to Drive", async () => {
  const world = fakeWorld();
  const gemini = geminiFakes(world);
  profileTestHooks.use(gemini.hooks, () => now);
  const principal = { workspaceId: "ws_profile_g1", userId: "user_1" };
  const { draftImage } = await import("./persona-profile-store.js");

  let draft = await startProfile(principal, { description: "Career counsellor", provider: "gemini" });
  assert.equal(draft.provider, "gemini");
  assert.equal(draft.stage, "faces");
  assert.equal(world.calls.generate.length, 0, "Higgsfield isn't used");

  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  assert.equal(draft.stage, "pick");
  assert.equal(draft.faces.length, 4);
  assert.match(draft.faces[0], new RegExp(`^/api/personas/profiles/${draft.id}/image/persona-draft-${draft.id}-face-1-1\.jpg$`));

  draft = await chooseFace(principal, draft.id, 1);
  assert.equal(draft.stage, "photos", "no face learning with Gemini");
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  assert.equal(draft.stage, "review");
  assert.equal(draft.photos.length, 4);
  const photoCalls = gemini.made.slice(4);
  assert.ok(photoCalls.every((call) => call.aspectRatio === "3:4" && String(call.reference.bytes) === "jpg:png:2"), "every photo uses the chosen face");
  assert.match(photoCalls[0].prompt, /exactly this same person/);

  const picture = await draftImage(principal.workspaceId, draft.id, `persona-draft-${draft.id}-photo-1-1.jpg`);
  assert.ok(picture.length > 0);
  await assert.rejects(draftImage(principal.workspaceId, draft.id, "persona-draft-other-face-1-1.jpg"), /isn't part of this draft/);

  await saveDraft(principal, draft.id, { timeZone: "Asia/Kolkata" });
  assert.equal(String(world.calls.saved[0].files[0].bytes), "jpg:png:2");
  assert.equal(world.calls.saved[0].files[0].name, "Riya Sharma - profile photo.jpg");
  assert.equal(gemini.stored.size, 0, "stored pictures are removed once they're in Drive");
});

test("with Gemini: busy is tried again, a refusal is shown", async () => {
  const world = fakeWorld();
  const busy = geminiFakes(world, { failFirst: 4 });
  profileTestHooks.use(busy.hooks, () => now);
  const principal = { workspaceId: "ws_profile_g2", userId: "user_1" };
  let draft = await startProfile(principal, { description: "Chef" });
  assert.equal(draft.provider, "gemini", "Gemini is the default when it's set up");
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  assert.equal(draft.stage, "faces");
  assert.match(draft.error, /busy/);
  later();
  draft = await profileDraft(principal.workspaceId, draft.id);
  assert.equal(draft.stage, "pick");
  assert.equal(draft.error, "");

  const refused = geminiFakes(world, { refuse: true });
  profileTestHooks.use(refused.hooks, () => now);
  const other = await startProfile({ workspaceId: "ws_profile_g3", userId: "user_1" }, { description: "Chef" });
  later();
  const after = await profileDraft("ws_profile_g3", other.id);
  assert.equal(after.stage, "pick");
  assert.match(after.error, /didn't allow this picture\. Ask for new faces\./);
});
