import assert from "node:assert/strict";
import test from "node:test";
import { personaPostMissed } from "./missed.js";

const due = "2026-12-01T09:00:00.000Z";

test("a persona's post more than 2 hours late is missed; other posts never are", () => {
  assert.equal(personaPostMissed({ persona: { id: "p" }, scheduledAt: due }, Date.parse("2026-12-01T10:59:00.000Z")), null);
  assert.match(personaPostMissed({ persona: { id: "p" }, scheduledAt: due }, Date.parse("2026-12-01T14:00:00.000Z")) || "", /^Missed: .*\(5 hours ago\)/);
  assert.equal(personaPostMissed({ scheduledAt: due }, Date.parse("2026-12-03T00:00:00.000Z")), null);
  assert.equal(personaPostMissed({ persona: { id: "p" }, scheduledAt: null }, Date.parse("2026-12-03T00:00:00.000Z")), null);
});

test("a persona's photo that isn't on this computer fails with a plain reason", async () => {
  const { personaMediaMissing } = await import("./missed.js");
  const upload = { persona: { id: "p" }, fileName: "persona-abc.jpg", originalName: "team.jpg" };
  assert.equal(personaMediaMissing(upload, () => true), null);
  assert.match(personaMediaMissing(upload, () => false) || "", /\(team\.jpg\) isn't on this computer/);
  assert.equal(personaMediaMissing({ ...upload, artifact: { fileName: "x" } }, () => false), null, "uploaded media is downloaded as usual");
  assert.equal(personaMediaMissing({ fileName: "x.jpg" }, () => false), null, "other posts are untouched");
});
