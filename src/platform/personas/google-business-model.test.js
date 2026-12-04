import assert from "node:assert/strict";
import test from "node:test";
import {
  directionsUrl,
  googlePostBody,
  googleSuggestions,
  hoursLine,
  mapEmbedUrl,
  profileChangesFromGoogle,
  profileFromGoogle,
  readReviewReply,
  reviewReplyPrompt,
  reviewView,
} from "./google-business-model.js";

const DETAILS = {
  title: "Saffron Table",
  location: { name: "Saffron Table", mapsUri: "https://maps.google.com/?cid=1", reviewUrl: "https://g.page/r/x/review", isVerified: true },
  profile: { description: "South Indian food since 1998." },
  categories: { primaryCategory: { displayName: "South Indian restaurant" } },
  storefrontAddress: { addressLines: ["80 Feet Road", "4th Block"], sublocality: "Koramangala", locality: "Bengaluru", administrativeArea: "Karnataka", postalCode: "560034" },
  phoneNumbers: { primaryPhone: "+91 80 1234 5678" },
  websiteUri: "https://saffrontable.in/",
  regularHours: {
    periods: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"].map((day) => ({ openDay: day, openTime: "11:00", closeDay: day, closeTime: "23:00" }))
      .concat([{ openDay: "SATURDAY", openTime: { hours: 8 }, closeTime: { hours: 23, minutes: 30 } }]),
  },
};

test("Google's hours read as one short line", () => {
  assert.equal(hoursLine(DETAILS.regularHours), "Mon–Fri 11:00–23:00, Sat 8:00–23:30, Sun Closed");
  const everyDay = { periods: ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map((day) => ({ openDay: day, openTime: "09:00", closeTime: "21:00" })) };
  assert.equal(hoursLine(everyDay), "Every day 9:00–21:00");
  assert.equal(hoursLine({ periods: [{ openDay: "MONDAY", openTime: "00:00", closeTime: "24:00" }] }), "Mon Open 24 hours, Tue–Sun Closed");
  assert.equal(hoursLine({}), "");
});

test("Google's details become profile fields", () => {
  const fields = profileFromGoogle(DETAILS);
  assert.equal(fields.address, "80 Feet Road, 4th Block, Koramangala, Bengaluru, Karnataka, 560034");
  assert.equal(fields.city, "Koramangala, Bengaluru");
  assert.equal(fields.phone, "+91 80 1234 5678");
  assert.equal(fields.mapsUrl, "https://maps.google.com/?cid=1");
  assert.equal(fields.category, "South Indian restaurant");
  assert.deepEqual(profileFromGoogle({}), {});
});

test("only fields that differ are suggested, and only chosen ones are taken", () => {
  const fromGoogle = profileFromGoogle(DETAILS);
  const suggestions = googleSuggestions({ phone: "+91 80 1234 5678", website: "https://saffrontable.in", city: "" }, fromGoogle);
  const fields = suggestions.map((item) => item.field);
  assert.ok(!fields.includes("phone"));
  assert.ok(!fields.includes("website"), "a trailing slash isn't a difference");
  assert.ok(fields.includes("city") && fields.includes("hours"));
  assert.deepEqual(profileChangesFromGoogle(fromGoogle, ["hours", "name", "nonsense"]), { hours: fromGoogle.hours });
});

test("the map uses the address, or nothing", () => {
  assert.match(mapEmbedUrl("Saffron Table", { city: "Pune" }), /maps\?q=Pune&z=12&output=embed$/);
  assert.match(mapEmbedUrl("Saffron Table", { address: "80 Feet Road, Bengaluru", city: "Pune" }), /q=80%20Feet%20Road%2C%20Bengaluru&/);
  assert.equal(mapEmbedUrl("Saffron Table", {}), "");
  assert.equal(directionsUrl("X", { mapsUrl: "https://maps.app.goo.gl/a" }), "https://maps.app.goo.gl/a");
});

test("reviews are read safely and the reply prompt keeps to the voice", () => {
  const view = reviewView({ name: "accounts/1/locations/2/reviews/AIe9_abc", reviewer: { displayName: "Priya", isAnonymous: false }, rating: 9, comment: "Great dosa", reviewReply: null });
  assert.equal(view.id, "AIe9_abc");
  assert.equal(view.rating, 5);
  assert.equal(reviewView({ reviewer: { isAnonymous: true } }).author, "A Google user");
  const prompt = reviewReplyPrompt({ businessName: "Saffron Table", skill: "# Saffron Table\nWarm.", review: view });
  assert.match(prompt, /Never offer refunds/);
  assert.match(prompt, /"Great dosa"/);
  assert.equal(readReviewReply({ reply: "  Thank you!  " }), "Thank you!");
  assert.equal(readReviewReply(null), "");
});

test("an update is checked before it goes to Google", () => {
  const now = Date.parse("2026-12-05T10:00:00Z");
  const body = googlePostBody({ text: "Filter coffee is back", action: "ORDER", url: "saffrontable.in/order", accountId: "z1", now });
  assert.equal(body.publishNow, true);
  assert.deepEqual(body.platforms[0].platformSpecificData, { topicType: "STANDARD", callToAction: { type: "ORDER", url: "https://saffrontable.in/order" } });
  const later = googlePostBody({ text: "Diwali thali", scheduledFor: "2026-12-06T12:00:00Z", timeZone: "Asia/Kolkata", accountId: "z1", now });
  assert.equal(later.scheduledFor, "2026-12-06T12:00:00.000Z");
  assert.equal(later.timezone, "Asia/Kolkata");
  assert.equal(later.publishNow, undefined);
  assert.throws(() => googlePostBody({ text: " ", accountId: "z1", now }), /Write the update/);
  assert.throws(() => googlePostBody({ text: "x".repeat(1501), accountId: "z1", now }), /at most 1500/);
  assert.throws(() => googlePostBody({ text: "x", action: "CALL", accountId: "z1", now }), /Choose a button/);
  assert.throws(() => googlePostBody({ text: "x", action: "BOOK", url: "", accountId: "z1", now }), /web address/);
  assert.throws(() => googlePostBody({ text: "x", scheduledFor: "2026-12-05T09:00:00Z", accountId: "z1", now }), /in the future/);
});
