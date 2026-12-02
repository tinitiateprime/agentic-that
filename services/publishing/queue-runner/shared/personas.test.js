import assert from "node:assert/strict";
import test from "node:test";
import {
  checkRows,
  displayDate,
  displayTime,
  excelDateSerial,
  excelTimeFraction,
  ideasForSlots,
  parseApp,
  parsePersonaPosts,
  parseSheetDate,
  parseSheetTime,
  personaFileNames,
  personaPostsPrompt,
  PERSONA_PRESETS,
  planSlots,
  rowStatus,
  skillFromAnswers,
  statusAsksHold,
  utcToZoned,
  zonedToUtcIso,
} from "./personas.js";

test("apps are read from what people type", () => {
  assert.equal(parseApp("LinkedIn"), "linkedin");
  assert.equal(parseApp(" twitter "), "x");
  assert.equal(parseApp("X"), "x");
  assert.equal(parseApp("FB"), "facebook");
  assert.equal(parseApp("tiktok"), "");
});

test("file names come from the persona's name and are safe on every computer", () => {
  assert.deepEqual(personaFileNames("Placement Coach"), {
    folder: "Placement Coach",
    skill: "Placement Coach.skill.md",
    sheet: "Placement Coach - Schedule.xlsx",
    readme: "How this works.txt",
  });
  assert.equal(personaFileNames('Jobs: "Fresh"/Grads?').folder, "Jobs Fresh Grads");
  assert.equal(personaFileNames("CON").folder, "Persona");
  assert.equal(personaFileNames("...").folder, "Persona");
});

test("dates and times turn into the right UTC moment and back", () => {
  assert.equal(zonedToUtcIso("2026-12-05", "09:30", "Asia/Kolkata"), "2026-12-05T04:00:00.000Z");
  assert.equal(zonedToUtcIso("2026-07-01", "09:00", "America/New_York"), "2026-07-01T13:00:00.000Z");
  assert.equal(zonedToUtcIso("2026-12-01", "09:00", "America/New_York"), "2026-12-01T14:00:00.000Z");
  assert.equal(zonedToUtcIso("2026-12-05", "09:30", "Not/AZone"), "2026-12-05T09:30:00.000Z");
  assert.deepEqual(utcToZoned("2026-12-05T04:00:00.000Z", "Asia/Kolkata"), { date: "2026-12-05", time: "09:30", weekday: "Sat" });
  assert.throws(() => zonedToUtcIso("2026-02-30", "09:30", "UTC"));
});

test("sheet dates are read from Excel serials and typed dates, day first", () => {
  assert.equal(parseSheetDate(excelDateSerial("2026-12-05")), "2026-12-05");
  assert.equal(parseSheetDate("05-12-2026"), "2026-12-05");
  assert.equal(parseSheetDate("5/12/26"), "2026-12-05");
  assert.equal(parseSheetDate("2026-12-05"), "2026-12-05");
  assert.equal(parseSheetDate("Sat 05 Dec 2026"), "2026-12-05");
  assert.equal(parseSheetDate("5th December 2026"), "2026-12-05");
  assert.equal(parseSheetDate("Dec 5, 2026"), "2026-12-05");
  assert.equal(parseSheetDate("31-02-2026"), "");
  assert.equal(parseSheetDate("tomorrow"), "");
  assert.equal(displayDate("2026-12-05"), "Sat 05 Dec 2026");
});

test("sheet times are read from Excel fractions and typed times", () => {
  assert.equal(parseSheetTime(excelTimeFraction("09:30")), "09:30");
  assert.equal(parseSheetTime(46000 + excelTimeFraction("18:05")), "18:05");
  assert.equal(parseSheetTime("9:30 AM"), "09:30");
  assert.equal(parseSheetTime("6:30pm"), "18:30");
  assert.equal(parseSheetTime("12 am"), "00:00");
  assert.equal(parseSheetTime("12:15 PM"), "12:15");
  assert.equal(parseSheetTime("18:00"), "18:00");
  assert.equal(parseSheetTime("18.45"), "18:45");
  assert.equal(parseSheetTime("9"), "");
  assert.equal(parseSheetTime("25:00"), "");
  assert.equal(displayTime("18:30"), "6:30 PM");
});

test("planning fills each app's days in the next week and skips days already taken", () => {
  // Tuesday 1 Dec 2026, 08:00 in India.
  const now = Date.parse("2026-12-01T02:30:00.000Z");
  const slots = planSlots({
    cadence: { linkedin: { perWeek: 5, times: ["09:30"] }, x: { perWeek: 2, times: ["18:30"] } },
    timeZone: "Asia/Kolkata",
    rows: [{ app: "linkedin", date: "2026-12-02" }],
    now,
    random: () => 0.5,
  });
  const linkedinDates = slots.filter((slot) => slot.app === "linkedin").map((slot) => slot.date);
  assert.deepEqual(linkedinDates, ["2026-12-01", "2026-12-03", "2026-12-04", "2026-12-07"]);
  assert.deepEqual(slots.filter((slot) => slot.app === "x").map((slot) => slot.date), ["2026-12-01", "2026-12-03"]);
  assert.ok(slots.every((slot) => slot.time === "09:30" || slot.time === "18:30"));
});

test("planned times move a few minutes and never land in the next half hour", () => {
  const now = Date.parse("2026-12-01T03:45:00.000Z"); // 09:15 in India
  const slots = planSlots({ cadence: { linkedin: { perWeek: 7, times: ["09:30"] } }, timeZone: "Asia/Kolkata", now, random: () => 0 });
  assert.equal(slots[0].date, "2026-12-02");
  assert.equal(slots[0].time, "09:23");
  assert.equal(slots.length, 6);
});

test("more than seven posts a week adds a second time on some days", () => {
  const now = Date.parse("2026-11-29T00:00:00.000Z");
  const slots = planSlots({ cadence: { x: { perWeek: 9, times: ["09:00", "19:00"] } }, timeZone: "UTC", now, random: () => 0.5 });
  assert.equal(slots.length, 9);
  assert.equal(slots.filter((slot) => slot.time === "19:00").length, 2);
});

test("rows that can't be scheduled say why", () => {
  const now = Date.parse("2026-12-01T00:00:00.000Z");
  const rows = [
    { id: "a", date: "2026-11-30", time: "09:00", app: "linkedin", text: "x" },
    { id: "b", date: "2026-12-02", time: "09:00", app: "facebook", text: "x" },
    { id: "c", date: "2026-12-02", time: "09:00", app: "linkedin", text: "x" },
    { id: "d", date: "2026-12-02", time: "09:30", app: "linkedin", text: "x" },
    { id: "e", date: "2026-12-02", time: "12:00", app: "linkedin", text: "x" },
    { id: "f", date: "2026-12-02", time: "15:00", app: "linkedin", text: "x" },
    { id: "g", date: "2026-12-03", time: "09:00", app: "x", text: "y".repeat(300) },
    { id: "h", date: "2026-12-03", time: "09:00", app: "instagram", text: "x" },
    { id: "i", date: "bad", time: "09:00", app: "x" },
    { id: "j", date: "2026-12-04", time: "09:00", app: "", text: "x" },
    { id: "k", date: "2026-12-04", time: "09:00", app: "linkedin", text: "x", hold: true },
    { id: "l", date: "2026-12-04", time: "09:10", app: "linkedin", text: "x" },
  ];
  const issues = checkRows(rows, { linkedApps: ["linkedin", "x", "instagram"], timeZone: "UTC", now });
  assert.equal(issues.get("a"), "Time has passed");
  assert.equal(issues.get("b"), "No Facebook account yet");
  assert.equal(issues.has("c"), false);
  assert.equal(issues.get("d"), "Within 60 min of another LinkedIn post");
  assert.equal(issues.has("e"), false);
  assert.equal(issues.get("f"), "More than 2 LinkedIn posts this day");
  assert.equal(issues.get("g"), "Too long for X (300/280)");
  assert.equal(issues.get("h"), "Instagram needs a picture or video");
  assert.equal(issues.get("i"), "Date not readable");
  assert.equal(issues.get("j"), "Pick an app");
  assert.equal(issues.has("k"), false);
  assert.equal(issues.has("l"), false, "a held post doesn't block the time next to it");
});

test("a row already scheduled isn't flagged when its time arrives", () => {
  const now = Date.parse("2026-12-02T09:00:30.000Z");
  const rows = [{ id: "a", date: "2026-12-02", time: "09:00", app: "linkedin", text: "x" }];
  assert.equal(checkRows(rows, { linkedApps: ["linkedin"], timeZone: "UTC", now, scheduledRowIds: new Set(["a"]) }).size, 0);
});

test("the skill is written from the answers, and the jobs preset fills every answer", () => {
  const skill = skillFromAnswers("Placement Coach", PERSONA_PRESETS[0].answers);
  assert.match(skill, /^# Placement Coach/);
  assert.match(skill, /## Never\nNever promise or guarantee a job/);
  assert.doesNotMatch(skill, /Describe who this persona is/);
  assert.match(skillFromAnswers("Empty", {}), /Describe who this persona is/);
  assert.match(skill, /## What I post about\n- Resume and CV tips[^\n]*\n- Interview preparation/);
  assert.match(skill, /- Confidence, rejection and staying consistent during the job search\n/, "long answers are kept whole");
});

test("posts on the same day share one idea; a second post on one app gets its own", () => {
  const ideas = ideasForSlots([
    { app: "linkedin", date: "2026-12-02", time: "09:30" },
    { app: "x", date: "2026-12-02", time: "18:30" },
    { app: "x", date: "2026-12-02", time: "21:00" },
    { app: "x", date: "2026-12-03", time: "18:30" },
  ]);
  assert.deepEqual(ideas.map((idea) => idea.apps), [["linkedin", "x"], ["x"], ["x"]]);
});

test("the AI's answer is read per idea and app, ignoring formatting and extra apps", () => {
  const ideas = [{ apps: ["linkedin", "x"] }, { apps: ["x"] }];
  const prompt = personaPostsPrompt({ name: "Coach", skill: "# Coach", ideas, recent: ["Old post"], today: "Tue 01 Dec 2026" });
  assert.match(prompt, /\[IDEA 1\]\n\[LINKEDIN\]\n<the LinkedIn post>\n\[X\]/);
  assert.match(prompt, /• Old post/);
  const answer = [
    "Sure! Here are your posts.",
    "**[IDEA 1]**",
    "[LINKEDIN]",
    "**Your resume has 6 seconds.**",
    "",
    "Make them count.",
    "[X]",
    "\"6 seconds. That's all a recruiter gives your resume.\"",
    "[FACEBOOK]",
    "Not asked for",
    "[IDEA 2]",
    "[TWITTER]",
    "Practise one answer out loud today.",
    "[END]",
  ].join("\n");
  assert.deepEqual(parsePersonaPosts(answer, ideas), [
    { linkedin: "Your resume has 6 seconds.\n\nMake them count.", x: "6 seconds. That's all a recruiter gives your resume." },
    { x: "Practise one answer out loud today." },
  ]);
  assert.deepEqual(parsePersonaPosts("[IDEA 1]\n[LINKEDIN]\n<the LinkedIn post>", [{ apps: ["linkedin"] }]), [{}]);
});

test("status words come from the scheduled post or the row", () => {
  assert.equal(rowStatus({ text: "x" }, { upload: { status: "posted" } }), "Posted");
  assert.equal(rowStatus({ text: "x" }, { upload: { status: "queued", statusDetail: "queued" } }), "Scheduled");
  assert.equal(rowStatus({ text: "x" }, { upload: { status: "queued", statusDetail: "waiting_for_companion" } }), "Scheduled (Companion offline)");
  assert.equal(rowStatus({ text: "x" }, { upload: { status: "failed", failureReason: "Missed: the computer was off." } }), "Missed: computer was off");
  assert.equal(rowStatus({ text: "x" }, { upload: { status: "failed", failureReason: "Login needed" } }), "Failed: Login needed");
  assert.equal(rowStatus({ text: "x", hold: true }), "Hold");
  assert.equal(rowStatus({ text: "x" }, { issue: "Time has passed" }), "⚠ Time has passed");
  assert.equal(rowStatus({ text: "" }), "Waiting for AI");
  assert.equal(statusAsksHold("HOLD please"), true);
  assert.equal(statusAsksHold("Scheduled"), false);
});

test("dropped files are photos or videos by their type", async () => {
  const { mediaKindOf, mediaMimeType } = await import("./personas.js");
  assert.equal(mediaKindOf("Team Photo.JPG"), "photo");
  assert.equal(mediaKindOf("reel.mov"), "video");
  assert.equal(mediaKindOf("notes.pdf"), "");
  assert.equal(mediaKindOf("photo.heic"), "");
  assert.equal(mediaMimeType("a.webm"), "video/webm");
});

test("a dropped file goes to each app's next free day, at its planned time", async () => {
  const { planMediaSlots } = await import("./personas.js");
  const now = Date.parse("2026-12-01T02:30:00.000Z"); // 08:00 in India
  const slots = planMediaSlots({
    apps: ["instagram", "youtube"],
    cadence: { instagram: { perWeek: 3, times: ["20:00"] } },
    timeZone: "Asia/Kolkata",
    rows: [{ app: "instagram", date: "2026-12-01" }],
    skips: ["instagram|2026-12-02"],
    now,
    random: () => 0.5,
  });
  assert.deepEqual(slots, [
    { app: "instagram", date: "2026-12-03", time: "20:00" },
    { app: "youtube", date: "2026-12-01", time: "17:00" },
  ]);
});

test("a YouTube post's first line is its title", async () => {
  const { youtubeParts } = await import("./personas.js");
  assert.deepEqual(youtubeParts("Title: 5 resume mistakes\n\nDescription: Watch this before applying. #Resume"), { title: "5 resume mistakes", description: "Watch this before applying. #Resume" });
  assert.deepEqual(youtubeParts("Only a title"), { title: "Only a title", description: "Only a title" });
});

test("the media prompt names the file and asks for each app", async () => {
  const { mediaPostsPrompt, parsePersonaPosts } = await import("./personas.js");
  const attached = mediaPostsPrompt({ name: "Coach", skill: "# Coach", kind: "video", fileName: "mock-interview.mp4", apps: ["instagram", "youtube"], attached: true });
  assert.match(attached, /The video is attached \(file name: "mock-interview\.mp4"\)\. Write about what it actually shows and says\./);
  assert.match(attached, /\[IDEA 1\]\n\[INSTAGRAM\]\n<the Instagram post>\n\[YOUTUBE\]/);
  assert.match(mediaPostsPrompt({ name: "Coach", skill: "#", kind: "photo", fileName: "a.jpg", apps: ["instagram"], attached: false }), /isn't attached/);
  const [versions] = parsePersonaPosts("[IDEA 1]\n[INSTAGRAM]\nCaption #Jobs\n[YOUTUBE]\nMock interview tips\n\nWatch it.\n[END]", [{ apps: ["instagram", "youtube"] }]);
  assert.deepEqual(versions, { instagram: "Caption #Jobs", youtube: "Mock interview tips\n\nWatch it." });
});

test("a persona is drafted from one line", async () => {
  const { parsePersonaDraft, personaDraftPrompt, DEFAULT_CADENCE } = await import("./personas.js");
  assert.match(personaDraftPrompt("Fitness coach for working women"), /"Fitness coach for working women"[\s\S]*\[PLAN\]\nLinkedIn: <0–7> a week at <HH:MM>/);
  const draft = parsePersonaDraft([
    "Here you go!",
    "**[NAME]**",
    "Fit at Work",
    "[WHO]",
    "A certified trainer who helps busy women stay fit.",
    "[AUDIENCE]",
    "Working women aged 25–45 in Indian cities.",
    "[TOPICS]",
    "1. 15-minute home workouts",
    "- Desk stretches",
    "• Healthy tiffin ideas",
    "[VOICE]",
    "Warm and motivating.",
    "[NEVER]",
    "Never give medical advice.",
    "[PLAN]",
    "LinkedIn: 3 a week at 08:00",
    "X: 0 a week at 12:00",
    "Facebook: 4 a week at 7:30 pm",
    "[END]",
  ].join("\n"));
  assert.equal(draft.name, "Fit at Work");
  assert.equal(draft.answers.topics, "15-minute home workouts\nDesk stretches\nHealthy tiffin ideas");
  assert.equal(draft.answers.avoid, "Never give medical advice.");
  assert.deepEqual(draft.cadence, { linkedin: { perWeek: 3, times: ["08:00"] }, facebook: { perWeek: 4, times: ["19:30"] } });
  assert.equal(parsePersonaDraft("Sorry, I can't help."), null);
  assert.deepEqual(parsePersonaDraft("[NAME]\nX\n[WHO]\nSomeone").cadence, DEFAULT_CADENCE);
});

test("a post waits while its picture is made, and a video too long for the app is flagged", async () => {
  const { checkRows, rowStatus, PICTURE_WAITING } = await import("./personas.js");
  const now = Date.parse("2026-12-01T00:00:00.000Z");
  const rows = [
    { id: "card", date: "2026-12-02", time: "09:00", app: "facebook", text: "x", pictureMode: "card" },
    { id: "done", date: "2026-12-02", time: "12:00", app: "instagram", text: "x", pictureMode: "card", media: { kind: "photo" } },
    { id: "long", date: "2026-12-03", time: "09:00", app: "linkedin", text: "x", media: { kind: "video", durationSeconds: 20 * 60, size: 1000 } },
    { id: "fits", date: "2026-12-03", time: "09:00", app: "youtube", text: "Title\n\nx", media: { kind: "video", durationSeconds: 60, size: 1000 } },
  ];
  const issues = checkRows(rows, { linkedApps: ["facebook", "instagram", "linkedin", "youtube"], timeZone: "UTC", now });
  assert.equal(issues.get("card"), PICTURE_WAITING);
  assert.equal(rowStatus(rows[0], { issue: issues.get("card") }), "Making its picture…");
  assert.equal(issues.has("done"), false);
  assert.match(issues.get("long"), /^Too long: LinkedIn allows up to 15:00/);
  assert.equal(issues.has("fits"), false);
});

test("ideas with a picture app ask for the picture's words, and they're read back", async () => {
  const { ideasForSlots, personaPostsPrompt, parsePersonaPosts, cardWords } = await import("./personas.js");
  const ideas = ideasForSlots([
    { app: "x", date: "2026-12-02", time: "18:00" },
    { app: "instagram", date: "2026-12-03", time: "19:00" },
  ]);
  assert.deepEqual(ideas.map((idea) => idea.card), [false, true]);
  const prompt = personaPostsPrompt({ name: "Coach", skill: "#", ideas });
  assert.match(prompt, /- CARD: the words printed on the post's picture/);
  assert.match(prompt, /\[IDEA 2\]\n\[INSTAGRAM\]\n<the Instagram post>\n\[CARD\]\n<the words for the picture>/);
  assert.doesNotMatch(prompt.split("[IDEA 2]")[0], /\[CARD\]/);
  assert.match(prompt, /YouTube|Never use AI-sounding phrases/);
  const posts = parsePersonaPosts("[IDEA 1]\n[X]\nShort one\n[CARD]\nIgnored\n[IDEA 2]\n[INSTAGRAM]\nCaption\n[CARD]\n20-minute workouts that stick\n- Pick one slot\n- Repeat it daily\n[END]", ideas);
  assert.deepEqual(posts, [{ x: "Short one" }, { instagram: "Caption", card: "20-minute workouts that stick\nPick one slot\nRepeat it daily" }]);
  assert.deepEqual(cardWords({ versions: posts[1] }), { headline: "20-minute workouts that stick", points: ["Pick one slot", "Repeat it daily"] });
  assert.deepEqual(cardWords({ text: "Skip the perfect plan. Start with 20 minutes today. #Fitness" }), { headline: "Skip the perfect plan.", points: [] });
});
