import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_STORE = "json";
process.env.PERSONAS_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "personas-store-"));

const {
  addPersonaMedia,
  addPersonaRows,
  changeRowPicture,
  companionPictureFailed,
  personaMediaRecord,
  applyCompanionPersonaChanges,
  createPersona,
  deletePersona,
  deletePersonaRow,
  editPersonaRow,
  listPersonaViews,
  clearPersonaMember,
  getPersonaView,
  linkPersonaMemberOnAccept,
  memberPersonaIds,
  setPersonaMember,
  moveCompanyPost,
  personaCalendar,
  setCompanyPostPillar,
  setPersonaRowPillar,
  personaAccountChoices,
  personasTestHooks,
  releasePersonaHolds,
  updatePersona,
} = await import("./personas-store.js");

/** The workspace's publishing queue, in memory, with the real queue's rules that matter here. */
function fakePublishing() {
  const uploads = new Map();
  const calls = [];
  let next = 1;
  const accounts = [
    { id: "acc_li", platform: "linkedin", displayName: "Coach LinkedIn", handle: "coach", enabled: true, linkedinManagedPages: [{ id: "page_1", name: "Coach Page" }] },
    { id: "acc_x", platform: "x", displayName: "Coach X", handle: "@coach", enabled: true },
  ];
  return {
    uploads,
    calls,
    snapshot: async () => ({ accounts, uploads: [...uploads.values()].map((upload) => ({ ...upload })) }),
    createUploads: async (principal, inputs) => inputs.map((input) => {
      calls.push(["create", input.sourceSubmissionId]);
      const existing = [...uploads.values()].find((upload) => upload.sourceSubmissionId === input.sourceSubmissionId && upload.accountId === input.accountId);
      if (existing) return existing;
      if (Date.parse(input.scheduledAt) <= Date.now()) throw new Error("Scheduled publishing time must be in the future.");
      const upload = {
        id: `up_${next++}`, workspaceId: principal.workspaceId, accountId: input.accountId, platform: accounts.find((item) => item.id === input.accountId).platform,
        caption: input.caption, scheduledAt: input.scheduledAt, status: "queued", statusDetail: "queued", sourceSubmissionId: input.sourceSubmissionId,
        persona: input.persona, linkedinTarget: input.linkedinTarget, createdByUserId: principal.userId,
      };
      uploads.set(upload.id, upload);
      return upload;
    }),
    updateUpload: async (_principal, id, input) => {
      calls.push(["update", id]);
      Object.assign(uploads.get(id), input);
      return uploads.get(id);
    },
    deleteUpload: async (_principal, id) => {
      calls.push(["delete", id]);
      if (!uploads.delete(id)) throw new Error("Post not found.");
      return { ok: true };
    },
  };
}

const principal = { workspaceId: "ws_1", userId: "user_1", name: "Owner" };
const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test("a persona's rows become scheduled posts and follow every change", async () => {
  const queue = fakePublishing();
  personasTestHooks.usePublishing(queue);

  const persona = await createPersona(principal, {
    name: "Placement Coach", pictureApps: [],
    skill: "# Placement Coach",
    timeZone: "UTC",
    cadence: { linkedin: { perWeek: 5, times: ["09:30"] } },
    holdFirstWeek: false,
  });
  assert.deepEqual(persona.missingApps, ["LinkedIn"]);
  await assert.rejects(createPersona(principal, { name: "placement coach", skill: "x" }), /already a persona/);
  await assert.rejects(updatePersona(principal, persona.id, { accounts: { linkedin: "acc_x" } }), /on x, not linkedin/);

  // A row before any account is linked waits.
  let view = await addPersonaRows(principal, persona.id, [{ date: inDays(2), time: "09:30", app: "linkedin", text: "Resume tip" }]);
  const rowId = view.rows[0].id;
  assert.equal(view.rows[0].status, "⚠ No LinkedIn account yet");
  assert.equal(queue.uploads.size, 0);

  // Linking the account schedules it, on the chosen LinkedIn page.
  view = await updatePersona(principal, persona.id, { accounts: { linkedin: { accountId: "acc_li", linkedinPageId: "page_1" } } });
  assert.equal(view.rows[0].status, "Scheduled");
  const [upload] = queue.uploads.values();
  assert.equal(upload.scheduledAt, `${inDays(2)}T09:30:00.000Z`);
  assert.deepEqual(upload.persona, { id: persona.id, rowId });
  assert.equal(upload.linkedinTarget.id, "page_1");
  assert.equal(upload.sourceSubmissionId, `persona:${persona.id}:${rowId}`);

  // A new time and text update the same post.
  view = await editPersonaRow(principal, persona.id, rowId, { time: "11:15", text: "Better resume tip" });
  assert.equal(queue.uploads.size, 1);
  assert.equal(upload.scheduledAt, `${inDays(2)}T11:15:00.000Z`);
  assert.equal(upload.caption, "Better resume tip");

  // Hold takes it out of the queue; letting it go puts it back.
  view = await editPersonaRow(principal, persona.id, rowId, { hold: true });
  assert.equal(queue.uploads.size, 0);
  assert.equal(view.rows[0].status, "Hold");
  view = await releasePersonaHolds(principal, persona.id);
  assert.equal(queue.uploads.size, 1);
  assert.equal(view.rows[0].status, "Scheduled");

  // Moving it to X (no X account linked) takes it out again, with the reason.
  view = await editPersonaRow(principal, persona.id, rowId, { app: "X" });
  assert.equal(queue.uploads.size, 0);
  assert.equal(view.rows[0].status, "⚠ No X account yet");
  view = await updatePersona(principal, persona.id, { accounts: { linkedin: { accountId: "acc_li" }, x: { accountId: "acc_x" } } });
  assert.equal([...queue.uploads.values()][0].accountId, "acc_x");

  // Missed while the computer was off: a new time tries again with a fresh post.
  const missed = [...queue.uploads.values()][0];
  missed.status = "failed";
  missed.failureReason = "Missed: the computer was off at the planned time.";
  missed.updatedAt = new Date(Date.now() - 60_000).toISOString();
  view = (await listPersonaViews("ws_1")).find((item) => item.id === persona.id);
  assert.equal(view.rows[0].status, "Missed: computer was off");
  view = await editPersonaRow(principal, persona.id, rowId, { date: inDays(3) });
  assert.equal(view.rows[0].status, "Scheduled");
  assert.equal(queue.uploads.has(missed.id), false);
  const retried = [...queue.uploads.values()][0];
  assert.equal(retried.sourceSubmissionId, `persona:${persona.id}:${rowId}:1`);
  assert.equal(retried.scheduledAt, `${inDays(3)}T11:15:00.000Z`);

  const choices = await personaAccountChoices("ws_1");
  assert.deepEqual(choices.map((item) => [item.id, item.platform]), [["acc_li", "linkedin"], ["acc_x", "x"]]);
});

test("the Companion's sheet changes, a post removed in Publishing, and deleting the persona", async () => {
  const queue = fakePublishing();
  personasTestHooks.usePublishing(queue);
  const persona = await createPersona(principal, {
    name: "Career Switch Guide", pictureApps: [],
    skill: "# Guide",
    timeZone: "UTC",
    accounts: { linkedin: { accountId: "acc_li" } },
    holdFirstWeek: false,
  });
  let view = await addPersonaRows(principal, persona.id, [
    { date: inDays(1), time: "09:00", app: "linkedin", text: "One" },
    { date: inDays(2), time: "09:00", app: "linkedin", text: "Two" },
  ]);
  const [one, two] = view.rows;
  assert.equal(queue.uploads.size, 2);

  const result = await applyCompanionPersonaChanges("ws_1", persona.id, {
    edits: [{ id: one.id, fields: { time: "10:00" } }],
    creates: [{ date: inDays(3), time: "09:00", app: "linkedin", text: "Three", hold: false }],
    deletes: [two.id],
    baseWrittenAt: new Date(Date.now() - 1000).toISOString(),
    editedAt: new Date().toISOString(),
    skill: { text: "# Guide\nNewer", editedAt: new Date(Date.now() + 1000).toISOString() },
  });
  view = result.persona;
  assert.deepEqual(view.rows.map((row) => [row.text, row.time, row.status]), [["One", "10:00", "Scheduled"], ["Three", "09:00", "Scheduled"]]);
  assert.equal(view.skill, "# Guide\nNewer");
  assert.equal(queue.uploads.size, 2);
  assert.deepEqual(view.skips, [`linkedin|${inDays(2)}`]);

  // Removed in Publishing by someone: the row is held, not posted again.
  const threeUpload = [...queue.uploads.values()].find((upload) => upload.caption === "Three");
  queue.uploads.delete(threeUpload.id);
  view = await editPersonaRow(principal, persona.id, one.id, { time: "10:30" });
  const three = view.rows.find((row) => row.text === "Three");
  assert.equal(three.status, "Hold. Removed in Publishing. Clear Hold to schedule it again.".split(".")[0]);
  assert.match(three.note, /Removed in Publishing/);
  assert.equal(queue.uploads.size, 1);

  // A published post can't be changed.
  const oneUpload = [...queue.uploads.values()][0];
  oneUpload.status = "posted";
  oneUpload.postUrl = "https://www.linkedin.com/feed/update/9";
  await assert.rejects(editPersonaRow(principal, persona.id, one.id, { time: "12:00" }), /already publishing or published/);
  view = (await listPersonaViews("ws_1")).find((item) => item.id === persona.id);
  assert.equal(view.rows.find((row) => row.id === one.id).link, "https://www.linkedin.com/feed/update/9");

  // Deleting a row whose post went out keeps the post; deleting the persona cancels what's left.
  view = await deletePersonaRow(principal, persona.id, one.id);
  assert.equal(queue.uploads.size, 1);
  await addPersonaRows(principal, persona.id, [{ date: inDays(4), time: "09:00", app: "linkedin", text: "Four" }]);
  assert.equal(queue.uploads.size, 2);
  await deletePersona(principal, persona.id);
  assert.equal(queue.uploads.size, 1, "only the published post is left");
  assert.equal((await listPersonaViews("ws_1")).some((item) => item.id === persona.id), false);
});

test("a dropped video's rows reach Publishing as a Reel and a YouTube video with title and settings", async () => {
  const queue = fakePublishing();
  queue.calls.length = 0;
  personasTestHooks.usePublishing({
    ...queue,
    snapshot: async () => ({
      accounts: [
        { id: "acc_ig", platform: "instagram", displayName: "Coach IG", enabled: true },
        { id: "acc_yt", platform: "youtube", displayName: "Coach YT", enabled: true },
      ],
      uploads: [...queue.uploads.values()],
    }),
    createUploads: async (principal, inputs) => inputs.map((input) => {
      const upload = { id: `up_${queue.uploads.size + 1}`, status: "queued", ...input };
      queue.uploads.set(upload.id, upload);
      return upload;
    }),
  });
  const persona = await createPersona(principal, {
    name: "Video Coach", pictureApps: [],
    skill: "# Video Coach",
    timeZone: "UTC",
    accounts: { instagram: { accountId: "acc_ig" }, youtube: { accountId: "acc_yt" } },
    holdFirstWeek: false,
  });
  const media = { name: "mock interview.mp4", fileName: "persona-0123456789abcdef01234567.mp4", size: 2048, sha256: "a".repeat(64) };
  const result = await applyCompanionPersonaChanges("ws_1", persona.id, {
    creates: [
      { date: inDays(2), time: "19:00", app: "instagram", source: "media", media, versions: { instagram: "Reel caption #Jobs", youtube: "Mock interview tips\n\nWatch before your interview." } },
      { date: inDays(2), time: "17:00", app: "youtube", source: "media", media, versions: { instagram: "Reel caption #Jobs", youtube: "Mock interview tips\n\nWatch before your interview." } },
    ],
  });
  assert.deepEqual(result.persona.rows.map((row) => [row.app, row.status, row.media.name]), [["youtube", "Scheduled", "mock interview.mp4"], ["instagram", "Scheduled", "mock interview.mp4"]]);
  assert.deepEqual(result.persona.mediaSeen, ["a".repeat(64)]);
  const uploads = [...queue.uploads.values()];
  const reel = uploads.find((upload) => upload.accountId === "acc_ig");
  const youtube = uploads.find((upload) => upload.accountId === "acc_yt");
  assert.deepEqual(
    [reel.postFormat, reel.fileName, reel.mimeType, reel.originalName, reel.size, reel.rightsConfirmed, reel.caption, reel.title],
    ["video", media.fileName, "video/mp4", "mock interview.mp4", 2048, true, "Reel caption #Jobs", undefined],
  );
  assert.deepEqual(
    [youtube.title, youtube.caption, youtube.platformOptions],
    ["Mock interview tips", "Watch before your interview.", { youtube: { audience: "not_made_for_kids", visibility: "public" } }],
  );
  // A media file name that isn't the Companion's own copy is refused.
  const bad = await applyCompanionPersonaChanges("ws_1", persona.id, {
    creates: [{ date: inDays(3), time: "19:00", app: "instagram", source: "media", media: { ...media, fileName: "../../secret.mp4" }, versions: { instagram: "x" } }],
  });
  // Its file is refused, so it waits for a picture card instead.
  assert.equal(bad.persona.rows.find((row) => row.date === inDays(3)).status, "Making its picture…");
});

test("a photo uploaded on the website becomes posts, and pictures can be replaced, removed or asked for", async () => {
  const queue = fakePublishing();
  const staged = new Map([
    ["stage_photo", { originalName: "Gym Day.jpg", fileName: "media_gym.jpg", mimeType: "image/jpeg", size: 1200, artifact: { bucket: "b", path: "ws_1/media_gym.jpg" } }],
    ["stage_heic", { originalName: "IMG_0001.HEIC", fileName: "media_img.heic", mimeType: "image/heic", size: 1200, artifact: { bucket: "b", path: "x" } }],
    ["stage_own", { originalName: "me.png", fileName: "media_me.png", mimeType: "image/png", size: 900, artifact: { bucket: "b", path: "ws_1/media_me.png" } }],
  ]);
  personasTestHooks.usePublishing({
    ...queue,
    snapshot: async () => ({
      accounts: [{ id: "acc_ig", platform: "instagram", enabled: true }, { id: "acc_fb", platform: "facebook", enabled: true }, { id: "acc_li", platform: "linkedin", enabled: true }],
      uploads: [...queue.uploads.values()],
    }),
    createUploads: async (_principal, inputs) => inputs.map((input) => {
      const upload = { id: `up_${queue.uploads.size + 1}`, status: "queued", ...input };
      queue.uploads.set(upload.id, upload);
      return upload;
    }),
    finishStaged: async (_principal, id) => {
      if (!staged.has(id)) throw new Error("The media upload has not finished yet.");
      return staged.get(id);
    },
  });
  const persona = await createPersona(principal, {
    name: "Gym Coach",
    skill: "# Gym Coach",
    timeZone: "UTC",
    accounts: { instagram: { accountId: "acc_ig" }, facebook: { accountId: "acc_fb" }, linkedin: { accountId: "acc_li" } },
    holdFirstWeek: false,
  });
  await assert.rejects(addPersonaMedia(principal, persona.id, { stagedUploadId: "stage_heic" }), /iPhone HEIC/);
  let view = await addPersonaMedia(principal, persona.id, { stagedUploadId: "stage_photo" });
  assert.deepEqual(view.rows.map((row) => row.app).sort(), ["facebook", "instagram"]);
  assert.ok(view.rows.every((row) => row.media.url === `/api/personas/${persona.id}/media/media_gym.jpg` && row.status === "Waiting for AI"));
  const record = await personaMediaRecord("ws_1", persona.id, "media_gym.jpg");
  assert.deepEqual([record.kind, record.artifact.path, record.workspaceId], ["photo", "ws_1/media_gym.jpg", "ws_1"]);

  // A text post gets the person's own picture: the AI is asked to rewrite its caption.
  view = await addPersonaRows(principal, persona.id, [{ date: inDays(3), time: "09:00", app: "linkedin", text: "Leg day tips" }]);
  const linkedin = view.rows.find((row) => row.app === "linkedin");
  assert.equal(linkedin.status, "Making its picture…");
  view = await changeRowPicture(principal, persona.id, linkedin.id, { stagedUploadId: "stage_own" });
  let row = view.rows.find((item) => item.id === linkedin.id);
  assert.deepEqual([row.media.name, row.pictureMode, row.captionFromPicture, row.status], ["me.png", "own", true, "Scheduled"]);
  const upload = [...queue.uploads.values()].find((item) => item.accountId === "acc_li");
  assert.deepEqual([upload.postFormat, upload.fileName, upload.artifact.path], ["image", "media_me.png", "ws_1/media_me.png"]);

  // Removed: LinkedIn goes as text; asking for an AI picture holds it until the picture comes.
  view = await changeRowPicture(principal, persona.id, linkedin.id, { action: "remove" });
  row = view.rows.find((item) => item.id === linkedin.id);
  assert.deepEqual([row.media, row.pictureMode, row.status], [null, "none", "Scheduled"]);
  assert.equal([...queue.uploads.values()].find((item) => item.accountId === "acc_li").postFormat, "text");
  view = await changeRowPicture(principal, persona.id, linkedin.id, { action: "ai" });
  row = view.rows.find((item) => item.id === linkedin.id);
  assert.deepEqual([row.pictureRequest, row.status], ["ai", "Making its picture…"]);
  assert.equal([...queue.uploads.values()].some((item) => item.accountId === "acc_li"), false, "it waits for its picture");
  view = await companionPictureFailed("ws_1", persona.id, linkedin.id, "Gemini couldn't make a picture.");
  row = view.rows.find((item) => item.id === linkedin.id);
  assert.deepEqual([row.pictureRequest, row.note], [null, "Gemini couldn't make a picture."]);
  await assert.rejects(changeRowPicture(principal, persona.id, linkedin.id, {}), /Choose a picture/);
});

test("the content calendar: persona posts, labels, and moving a brand post", async () => {
  const queue = fakePublishing();
  personasTestHooks.usePublishing(queue);
  const workspace = { ...principal, workspaceId: "ws_calendar" };

  const persona = await createPersona(workspace, {
    name: "Arjun Menon", pictureApps: [], skill: "# Arjun", timeZone: "UTC",
    accounts: { x: { accountId: "acc_x" } }, holdFirstWeek: false, consent: true,
  });
  const view = await addPersonaRows(workspace, persona.id, [{ date: inDays(2), time: "09:30", app: "x", text: "Biryani tips" }]);
  const rowId = view.rows[0].id;
  const scheduled = [...queue.uploads.values()][0];
  // A brand post from the company's own LinkedIn, and one made in Publishing on Arjun's X.
  queue.uploads.set("up_brand", { id: "up_brand", accountId: "acc_li", platform: "linkedin", caption: "Diwali menu", scheduledAt: `${inDays(3)}T10:00:00.000Z`, status: "queued" });
  queue.uploads.set("up_manual", { id: "up_manual", accountId: "acc_x", platform: "x", caption: "Weekend", scheduledAt: `${inDays(4)}T10:00:00.000Z`, status: "queued" });

  let calendar = await personaCalendar(workspace.workspaceId);
  assert.equal(calendar.posts.length, 3, "the row's own scheduled post isn't shown twice");
  assert.ok(!calendar.posts.some((post) => post.uploadId === scheduled.id));
  assert.deepEqual(calendar.posts.map((post) => post.pillar), ["niche", "brand", "niche"]);

  // Labels change only the calendar: the scheduled post isn't touched.
  queue.calls.length = 0;
  await setPersonaRowPillar(workspace, persona.id, rowId, "personal");
  await setCompanyPostPillar(workspace, "up_manual", "personal");
  await assert.rejects(setCompanyPostPillar(workspace, "up_brand", "personal"), /brand post/);
  assert.deepEqual(queue.calls, []);
  calendar = await personaCalendar(workspace.workspaceId);
  assert.deepEqual(calendar.posts.map((post) => post.pillar), ["personal", "brand", "personal"]);

  // A brand post moves to another day; a persona's scheduled post can't move this way.
  await moveCompanyPost(workspace, "up_brand", `${inDays(5)}T10:00:00.000Z`);
  assert.equal(queue.uploads.get("up_brand").scheduledAt, `${inDays(5)}T10:00:00.000Z`);
  await assert.rejects(moveCompanyPost(workspace, scheduled.id, `${inDays(5)}T10:00:00.000Z`), /persona/);
  await assert.rejects(moveCompanyPost(workspace, "up_brand", "2020-01-01T00:00:00.000Z"), /future/);
});

test("a person's own login: invited by email, linked on sign-in, sees only their own posts", async () => {
  const queue = fakePublishing();
  personasTestHooks.usePublishing(queue);
  const owner = { ...principal, workspaceId: "ws_login" };
  const arjun = await createPersona(owner, { name: "Arjun", autoFill: false, timeZone: "UTC", accounts: { x: { accountId: "acc_x" } }, holdFirstWeek: false, consent: true });
  const naina = await createPersona(owner, { name: "Naina", autoFill: false, timeZone: "UTC", holdFirstWeek: false, consent: true });
  await addPersonaRows(owner, arjun.id, [{ date: inDays(2), time: "09:30", app: "x", text: "Biryani tips" }]);
  queue.uploads.set("up_brand", { id: "up_brand", accountId: "acc_li", platform: "linkedin", caption: "Diwali menu", scheduledAt: `${inDays(3)}T10:00:00.000Z`, status: "queued" });

  let view = await setPersonaMember(owner, arjun.id, { email: "Arjun@Gmail.com", invitationId: "invite_1" });
  assert.deepEqual({ email: view.member.email, status: view.member.status }, { email: "arjun@gmail.com", status: "invited" });
  await assert.rejects(setPersonaMember(owner, naina.id, { email: "arjun@gmail.com" }), /already the login of Arjun/);

  // Accepting links the account; someone else with no link sees nothing.
  assert.equal(await linkPersonaMemberOnAccept("ws_login", arjun.id, { userId: "user_arjun", email: "arjun@gmail.com" }), true);
  const person = { workspaceId: "ws_login", userId: "user_arjun", email: "arjun@gmail.com" };
  assert.deepEqual(await memberPersonaIds(person), [arjun.id]);
  assert.deepEqual(await memberPersonaIds({ workspaceId: "ws_login", userId: "user_x", email: "x@y.co" }), []);
  assert.equal((await getPersonaView("ws_login", arjun.id)).member.status, "joined");

  // Their calendar: only their posts, no brand posts and no other persona.
  const calendar = await personaCalendar("ws_login", { personaIds: [arjun.id] });
  assert.deepEqual(calendar.people.map((item) => item.name), ["Arjun"]);
  assert.ok(calendar.posts.length >= 1 && calendar.posts.every((post) => post.personaId === arjun.id));

  // Linking by email on first sign-in works too (if the accept step didn't).
  await setPersonaMember(owner, naina.id, { email: "naina@gmail.com", invitationId: "invite_2" });
  assert.deepEqual(await memberPersonaIds({ workspaceId: "ws_login", userId: "user_naina", email: "naina@gmail.com" }), [naina.id]);
  assert.equal((await getPersonaView("ws_login", naina.id)).member.status, "joined");

  // Unlinking forgets the login.
  const before = await clearPersonaMember(owner, naina.id);
  assert.equal(before.userId, "user_naina");
  assert.deepEqual(await memberPersonaIds({ workspaceId: "ws_login", userId: "user_naina", email: "naina@gmail.com" }), []);
});
