import assert from "node:assert/strict";
import test from "node:test";
import { calendarView, companyPostMoveProblem } from "./calendar-model.js";
import { addRows, coercePersonasDocument, memberView, newPersona, normalizeMemberEmail, personasOfMember, personaView, setRowPillar } from "./personas-model.js";

const NOW = Date.parse("2026-12-01T00:00:00.000Z");
const accounts = [
  { id: "acc_arjun_ig", platform: "instagram", enabled: true, displayName: "Arjun" },
  { id: "acc_brand_ig", platform: "instagram", enabled: true, displayName: "Saffron Table" },
  { id: "acc_brand_x", platform: "x", enabled: true, displayName: "Saffron Table" },
];

function arjun() {
  const persona = newPersona({
    name: "Arjun Menon",
    skill: "# Arjun",
    timeZone: "Asia/Kolkata",
    accounts: { instagram: { accountId: "acc_arjun_ig" } },
    holdFirstWeek: false,
    consent: true,
  }, { userId: "user_1", now: NOW });
  addRows(persona, [
    { date: "2026-12-03", time: "09:00", app: "instagram", text: "Three biryani tips" },
    { date: "2026-12-05", time: "18:30", app: "instagram", text: "Sunday cricket" },
  ], { now: NOW });
  return persona;
}

const upload = (fields) => ({ status: "queued", postFormat: "text", caption: "Post", ...fields });

test("a new persona records that the person agreed", () => {
  assert.ok(arjun().consentedAt);
  assert.equal(newPersona({ name: "Naina", skill: "# Naina" }, { now: NOW }).consentedAt, null);
});

test("persona posts start as niche and can be labelled personal without counting as a change", () => {
  const persona = arjun();
  const [, second] = persona.rows;
  const before = second.updatedAt;
  setRowPillar(persona, second.id, "personal");
  assert.equal(second.updatedAt, before, "a label never re-sends the post");
  const view = personaView(persona, { now: NOW });
  assert.deepEqual(view.rows.map((row) => row.pillar), ["niche", "personal"]);
  assert.throws(() => setRowPillar(persona, second.id, "brand"), /Niche or Personal/);
});

test("the calendar has persona posts, posts on their accounts, and the company's brand posts", () => {
  const persona = arjun();
  const [first] = persona.rows;
  first.uploadId = "up_row";
  const uploads = [
    upload({ id: "up_row", accountId: "acc_arjun_ig", platform: "instagram", scheduledAt: "2026-12-03T03:30:00.000Z", persona: { id: persona.id, rowId: first.id } }),
    upload({ id: "up_brand", accountId: "acc_brand_ig", platform: "instagram", scheduledAt: "2026-12-04T06:00:00.000Z", postFormat: "image", fileName: "menu.jpg" }),
    upload({ id: "up_manual", accountId: "acc_arjun_ig", platform: "instagram", scheduledAt: "2026-12-06T06:00:00.000Z" }),
    upload({ id: "up_old", accountId: "acc_brand_x", platform: "x", scheduledAt: "2025-01-01T00:00:00.000Z", status: "posted" }),
  ];
  const { people, posts } = calendarView([persona], { uploads, accounts, uploadPillars: { up_manual: "personal" }, now: NOW });

  assert.deepEqual(people.map((person) => person.name), ["Arjun Menon"]);
  // The row's own scheduled post isn't shown twice; the old post is out of range.
  assert.deepEqual(posts.map((post) => post.id).sort(), [`row:${persona.id}:${persona.rows[0].id}`, `row:${persona.id}:${persona.rows[1].id}`, "upload:up_brand", "upload:up_manual"].sort());
  const brand = posts.find((post) => post.uploadId === "up_brand");
  assert.equal(brand.pillar, "brand");
  assert.equal(brand.personId, undefined);
  assert.equal(brand.picture, "/api/publishing/media/menu.jpg");
  assert.equal(brand.movable, true);
  const manual = posts.find((post) => post.uploadId === "up_manual");
  assert.equal(manual.personaId, persona.id);
  assert.equal(manual.pillar, "personal");
  assert.equal(manual.date, "2026-12-06", "a persona's post is on its day in their time zone");
  assert.equal(manual.time, "11:30");
  const row = posts.find((post) => post.rowId === persona.rows[0].id);
  assert.equal(row.pillar, "niche");
  assert.equal(row.date, "2026-12-03");
  assert.equal(row.at, "2026-12-03T03:30:00.000Z");
});

test("the calendar leaves out apps the viewer's role can't see", () => {
  const uploads = [upload({ id: "up_x", accountId: "acc_brand_x", platform: "x", scheduledAt: "2026-12-04T06:00:00.000Z" })];
  const { posts } = calendarView([arjun()], { uploads, accounts, canSee: (app) => app === "x", now: NOW });
  assert.deepEqual(posts.map((post) => post.id), ["upload:up_x"]);
});

test("only a waiting post with an exact time can move, and only into the future", () => {
  const waiting = upload({ id: "a", scheduledAt: "2026-12-04T06:00:00.000Z" });
  assert.equal(companyPostMoveProblem(waiting, "2026-12-08T06:00:00.000Z", { now: NOW }), "");
  assert.match(companyPostMoveProblem(waiting, "2026-11-20T06:00:00.000Z", { now: NOW }), /future/);
  assert.match(companyPostMoveProblem({ ...waiting, status: "posted" }, "2026-12-08T06:00:00.000Z", { now: NOW }), /can't move/);
  assert.match(companyPostMoveProblem({ ...waiting, scheduleId: 3 }, "2026-12-08T06:00:00.000Z", { now: NOW }), /exact time/);
  assert.match(companyPostMoveProblem({ ...waiting, persona: { id: "p", rowId: "r" } }, "2026-12-08T06:00:00.000Z", { now: NOW }), /persona/);
  assert.match(companyPostMoveProblem(undefined, "2026-12-08T06:00:00.000Z", { now: NOW }), /no longer exists/);
});

test("stored labels keep only niche and personal", () => {
  const document = coercePersonasDocument({ personas: [], uploadPillars: { a: "personal", b: "brand", c: "niche" } });
  assert.deepEqual(document.uploadPillars, { a: "personal", c: "niche" });
  assert.deepEqual(coercePersonasDocument({}).uploadPillars, {});
});

test("a person who posts their own posts needs only a name: no voice, plan or AI writing", () => {
  const person = newPersona({ name: "Arjun Menon", autoFill: false, holdFirstWeek: false, consent: true, accounts: { instagram: { accountId: "acc_arjun_ig" } } }, { now: NOW });
  assert.equal(person.autoFill, false);
  assert.equal(person.fillRequestedAt, null, "the AI is never asked to write for them");
  assert.deepEqual(person.cadence, {});
  assert.equal(person.skill, "# Arjun Menon");
  assert.throws(() => newPersona({ name: "Naina" }, { now: NOW }), /needs a skill/, "an AI persona still needs its voice");
});

test("a persona's own login: found by user id once joined, by the invited email before", () => {
  const arjunPersona = { id: "p1", member: { email: "arjun@gmail.com", userId: null } };
  const naina = { id: "p2", member: { email: "naina@gmail.com", userId: "user_naina" } };
  const nobody = { id: "p3", member: null };
  const personas = [arjunPersona, naina, nobody];
  assert.deepEqual(personasOfMember(personas, { userId: "user_arjun", email: "Arjun@Gmail.com" }).map((item) => item.id), ["p1"]);
  assert.deepEqual(personasOfMember(personas, { userId: "user_naina", email: "other@x.com" }).map((item) => item.id), ["p2"]);
  // Once joined, only that account is the persona's person, even with the same email.
  assert.deepEqual(personasOfMember(personas, { userId: "user_other", email: "naina@gmail.com" }), []);
  assert.deepEqual(personasOfMember(personas, { userId: "", email: "" }), []);
  assert.deepEqual(memberView({ email: "a@b.co", userId: null, invitedAt: "x" }), { email: "a@b.co", status: "invited", invitedAt: "x", joinedAt: null });
  assert.equal(memberView({ email: "a@b.co", userId: "u", joinedAt: "y" }).status, "joined");
  assert.equal(memberView(null), null);
  assert.equal(normalizeMemberEmail("  Arjun@Gmail.COM "), "arjun@gmail.com");
  assert.throws(() => normalizeMemberEmail("arjun"), /email/);
});
