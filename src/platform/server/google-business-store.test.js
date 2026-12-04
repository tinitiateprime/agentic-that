import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_STORE = "json";
process.env.BUSINESSES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "google-business-"));

const { businessesTestHooks, createBusiness, getBusiness } = await import("./businesses-store.js");
const {
  completeGoogleConnect,
  disconnectGoogle,
  googleCallbackUrl,
  googleBusinessTestHooks,
  googleOverview,
  postGoogleUpdate,
  replyToReview,
  startGoogleConnect,
  suggestReviewReply,
  takeFromGoogle,
} = await import("./google-business-store.js");

const calls = [];
const zernio = {
  connect: {
    getConnectUrl: async (options) => { calls.push(["connect", options]); return { data: { authUrl: "https://zernio.example/auth" } }; },
  },
  accounts: {
    listAccounts: async () => ({ data: { accounts: [{ _id: "z_gbp", platform: "googlebusiness", displayName: "Saffron Table" }] } }),
    deleteAccount: async (options) => { calls.push(["delete", options]); return { data: {} }; },
    getGoogleBusinessReviews: async () => ({
      data: {
        averageRating: 4.6,
        totalReviewCount: 2,
        reviews: [
          { id: "AIe9_one", reviewer: { displayName: "Priya" }, rating: 5, comment: "Best dosa", reviewReply: { comment: "Thank you Priya!" } },
          { id: "AIe9_two", reviewer: { displayName: "Ravi" }, rating: 2, comment: "Slow service" },
        ],
      },
    }),
    replyToGoogleBusinessReview: async (options) => { calls.push(["reply", options]); return { data: { success: true } }; },
  },
  gmblocationdetails: {
    getGoogleBusinessLocationDetails: async () => ({
      data: {
        title: "Saffron Table",
        location: { name: "Saffron Table", mapsUri: "https://maps.google.com/?cid=1", reviewUrl: "https://g.page/r/x/review", isVerified: true },
        storefrontAddress: { addressLines: ["80 Feet Road"], locality: "Bengaluru" },
        phoneNumbers: { primaryPhone: "+91 80 1234 5678" },
        regularHours: { periods: [{ openDay: "MONDAY", openTime: "11:00", closeTime: "23:00" }] },
      },
    }),
  },
  posts: {
    createPost: async (options) => {
      calls.push(["post", options]);
      return { data: { post: { _id: `post_${calls.length}`, status: options.body.publishNow ? "published" : "scheduled", platforms: [{ platform: "googlebusiness", status: options.body.publishNow ? "published" : "pending" }] } } };
    },
  },
};

businessesTestHooks.use({ personas: async () => [], accounts: async () => [], calendar: async () => ({ people: [], posts: [] }) });
googleBusinessTestHooks.use({
  client: () => zernio,
  profileId: async () => "profile_1",
  configured: () => true,
  ai: async (prompt) => ({ reply: prompt.includes("Slow service") ? "Sorry Ravi, we'll do better." : "Thanks!" }),
});

const owner = { workspaceId: "ws_g", userId: "u_1" };
let businessId;

test("connecting: Zernio's sign-in, then only an account under this workspace's profile is accepted", async () => {
  const { business } = await createBusiness(owner, { name: "Saffron Table", type: "restaurant", profile: { phone: "+91 98450 00000" } });
  businessId = business.id;
  const url = await startGoogleConnect({ workspaceId: "ws_g", businessId, state: "s1", requestUrl: "http://127.0.0.1:5181/api/x" });
  assert.equal(url, "https://zernio.example/auth");
  const [, options] = calls.find(([kind]) => kind === "connect");
  assert.equal(options.path.platform, "googlebusiness");
  assert.equal(options.query.redirect_url, "http://127.0.0.1:5181/api/businesses/google/callback?state=s1");
  await assert.rejects(completeGoogleConnect("ws_g", businessId, "someone_else"), /didn't confirm/);
  await completeGoogleConnect("ws_g", businessId, "z_gbp");
  const { business: after } = await getBusiness("ws_g", businessId);
  assert.equal(after.google.name, "Saffron Table");
  // Empty fields filled from Google; the phone the owner typed stays.
  assert.equal(after.profile.address, "80 Feet Road, Bengaluru");
  assert.equal(after.profile.hours, "Mon 11:00–23:00, Tue–Sun Closed");
  assert.equal(after.profile.phone, "+91 98450 00000");
  assert.equal(after.steps.find((step) => step.id === "google").done, true);
});

test("the Google tab: rating, reviews, map and what Google has different", async () => {
  const overview = await googleOverview("ws_g", businessId);
  assert.equal(overview.connected, true);
  assert.equal(overview.reviews.rating, 4.6);
  assert.equal(overview.reviews.items.length, 2);
  assert.equal(overview.location.isVerified, true);
  assert.match(overview.map.embed, /output=embed/);
  assert.equal(overview.map.directions, "https://maps.google.com/?cid=1");
  assert.deepEqual(overview.suggestions.map((item) => item.field), ["phone"]);
  const { business } = await takeFromGoogle(owner, businessId, ["phone"]);
  assert.equal(business.profile.phone, "+91 80 1234 5678");
  await assert.rejects(takeFromGoogle(owner, businessId, ["phone"]), /nothing new/);
});

test("reviews: a drafted reply in the voice, then the owner's reply goes to Google", async () => {
  const { reply } = await suggestReviewReply("ws_g", businessId, { author: "Ravi", rating: 2, comment: "Slow service" });
  assert.equal(reply, "Sorry Ravi, we'll do better.");
  await replyToReview(owner, businessId, "AIe9_two", reply);
  const [, options] = calls.find(([kind]) => kind === "reply");
  assert.deepEqual(options, { path: { accountId: "z_gbp", reviewId: "AIe9_two" }, body: { comment: reply } });
  await assert.rejects(replyToReview(owner, businessId, "../x", "hi"), /can't be found/);
  await assert.rejects(replyToReview(owner, businessId, "AIe9_two", "  "), /Write the reply/);
});

test("updates: posted now or scheduled, kept on the persona and shown this week", async () => {
  const now = await postGoogleUpdate(owner, businessId, { text: "Filter coffee is back", action: "ORDER", url: "https://saffrontable.in/order" });
  assert.equal(now.post.status, "published");
  const at = new Date(Date.now() + 2 * 86_400_000).toISOString();
  const later = await postGoogleUpdate(owner, businessId, { text: "Weekend thali", scheduledFor: at });
  assert.equal(later.post.status, "scheduled");
  const overview = await googleOverview("ws_g", businessId);
  assert.deepEqual(overview.posts.map((post) => post.status), ["scheduled", "published"]);
  const home = await getBusiness("ws_g", businessId);
  assert.deepEqual(home.upcoming.map((post) => post.appLabel), ["Google"]);
});

test("disconnecting removes it from the persona and at Zernio", async () => {
  await disconnectGoogle(owner, businessId);
  assert.ok(calls.some(([kind, options]) => kind === "delete" && options.path.accountId === "z_gbp"));
  const overview = await googleOverview("ws_g", businessId);
  assert.equal(overview.connected, false);
  await assert.rejects(postGoogleUpdate(owner, businessId, { text: "x" }), /Connect Google Business first/);
});

test("the callback address is this site's, over https when hosted", () => {
  process.env.PLATFORM_PUBLIC_URL = "https://www.agenticthat.com";
  assert.equal(googleCallbackUrl("https://localhost:3000/api/x"), "http://localhost:3000/api/businesses/google/callback".replace("http:", "https:"));
  assert.equal(googleCallbackUrl("https://internal.example/api/x"), "https://www.agenticthat.com/api/businesses/google/callback");
  process.env.PLATFORM_PUBLIC_URL = "http://insecure.example";
  assert.throws(() => googleCallbackUrl("https://internal.example/api/x"), /HTTPS/);
  delete process.env.PLATFORM_PUBLIC_URL;
});
