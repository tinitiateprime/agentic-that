import crypto from "node:crypto";
import { after } from "next/server";
import { accessErrorResponse, assertPrincipalCapability, getCurrentPrincipal, principalHasAccess } from "@platform/server/access-control";
import {
  completeGoogleConnect,
  disconnectGoogle,
  googleOverview,
  postGoogleUpdate,
  replyToReview,
  startGoogleConnect,
  suggestReviewReply,
  takeFromGoogle,
} from "@platform/server/google-business-store";
import { draftBusinessPost, postChannels, postIdeas, publishBusinessPost, writeVideoScript } from "@platform/server/business-posts-store";
import { authorizeSheetUploadParts, checkSheet, completeSheetUploadParts, startSheetUpload } from "@platform/server/publishing-sheet-store";
import { addPerson, draftPerson, makePersonAvatar, peopleOverview, personProfile, updatePersonProfile, uploadPersonPhoto } from "@platform/server/people-store";
import { customersOverview, draftCustomerReply, markCustomerDone, sendCustomerReply } from "@platform/server/customers-store";
import {
  createPost, deleteStyle, describeStyle, logoFile, makeLogos, makePostPicture, paintPost, removeLogo, renderDesign, saveBrand, savePosts, saveStyle, setLogo, studioIdeas,
  studioOverview, videoTarget,
} from "@platform/server/studio-store";
import {
  changeBusiness,
  clearBusinessAvatar,
  createBusiness,
  deleteBusiness,
  draftBusiness,
  getBusiness,
  interviewTurn,
  listBusinesses,
  setBusinessAvatar,
  setStaffVoices,
} from "@platform/server/businesses-store";

// Business personas: the restaurants, shops and salons a workspace builds a
// solution around. Only the company uses it (Publishing access); a person with
// the "Persona (own posts only)" role doesn't see businesses.
//
//   GET    /api/businesses                 every business, the people, accounts and types
//   GET    /api/businesses/<id>            one business and its coming week of posts
//   POST   /api/businesses                 make one
//   POST   /api/businesses/draft           one line → a profile to check (AI)
//   POST   /api/businesses/interview       one question at a time → a profile to check (AI, with plain fallback questions)
//   PATCH  /api/businesses/<id>            change it
//   PUT    /api/businesses/<id>/staff      who posts for it
//   DELETE /api/businesses/<id>            remove it (its people and posts stay)
//
// Google Business Profile (through Zernio):
//   GET    /api/businesses/<id>/google                     details, rating, reviews, updates
//   GET    /api/businesses/<id>/google/connect             → Zernio's Google sign-in (a page navigation)
//   GET    /api/businesses/google/callback                 ← back from it
//   POST   /api/businesses/<id>/google/fields              take these profile fields from Google
//   POST   /api/businesses/<id>/google/reviews/<r>/suggest a reply in the persona's voice
//   POST   /api/businesses/<id>/google/reviews/<r>/reply   post the reply (public)
//   POST   /api/businesses/<id>/google/posts               post or schedule an update
//   DELETE /api/businesses/<id>/google                     disconnect
//
// Its customers (Diners, Shoppers…): what's waiting for an answer, in one list:
//   GET    /api/businesses/<id>/customers                  Google reviews and comments on its accounts, and suggestions
//   POST   /api/businesses/<id>/customers/draft            a reply in its voice, to check
//   POST   /api/businesses/<id>/customers/reply            { id, text } send it (after the owner's review)
//   POST   /api/businesses/<id>/customers/done             { id } a comment needs no reply
//
// The people who post for it, the simple way:
//   GET    /api/businesses/<id>/people                     who to add, and accounts that could be theirs
//   POST   /api/businesses/<id>/people/draft               their voice and a sample post, to check
//   POST   /api/businesses/<id>/people                     add them (only with their OK)
//   POST   /api/businesses/<id>/posts/uploads/start         a photo or video for a post (then …/<upload>/parts/authorize|complete)
//   GET    /api/businesses/<id>/people/<person>            their profile, and whether photos can be saved
//   PATCH  /api/businesses/<id>/people/<person>            change their name, role or who writes
//   POST   /api/businesses/<id>/people/<person>/photo      their photo ({ dataUrl }), saved in Google Drive
//   POST   /api/businesses/<id>/people/<person>/avatar     their photo as the video presenter ({ consent: true })
//
// Writing a post from inside the persona:
//   GET    /api/businesses/<id>/posts/channels             where it can post words now
//   POST   /api/businesses/<id>/posts/draft                the AI drafts one in its voice
//   POST   /api/businesses/<id>/posts                      send it (now or scheduled), after the owner's review
//   POST   /api/businesses/<id>/posts/ideas                three ideas for this week ({ skip: [titles passed on] })
//
// Create: branded posts (the AI writes the words, templates draw the pictures), saved to Google Drive:
//   GET    /api/businesses/<id>/studio                      brand kit, styles, people, Drive, recent saves
//   GET    /api/businesses/<id>/studio/logo                 the logo (PNG)
//   POST   /api/businesses/<id>/studio/brand                { colours, fonts, handle, tagline, ready, logoShowsName }
//   POST   /api/businesses/<id>/studio/logo                 { dataUrl, source: upload|made|letters } set the logo
//   DELETE /api/businesses/<id>/studio/logo                 remove it
//   POST   /api/businesses/<id>/studio/logo/make            { idea } three AI logo ideas and a letters logo, to pick from
//   POST   /api/businesses/<id>/studio/styles               save a style; DELETE …/styles/<style> removes one
//   POST   /api/businesses/<id>/studio/styles/describe      { description | image, kind } a style to check
//   POST   /api/businesses/<id>/studio/ideas                { who, kind, skip } three ideas
//   POST   /api/businesses/<id>/studio/create               { who, kind, idea, photo, frames, reference, styleId } words and three designs
//   POST   /api/businesses/<id>/studio/picture              { picture, kind } an AI photo of what the post shows (JPEG data URL)
//   POST   /api/businesses/<id>/studio/paint                { content, kind, who, photo, picture } two posters painted by the AI, real logo added, spelling read back
//   POST   /api/businesses/<id>/studio/render               { spec, photo } one design as PNG
//   POST   /api/businesses/<id>/studio/video-target         { by, name, extension } where the browser uploads a video in Drive
//   POST   /api/businesses/<id>/studio/save                 { items, plan } pictures (or videos) and their .txt to Drive; rows in the sheet with plan
//
// Its AI avatar (a presenter for marketing videos, made with the avatar maker):
//   PUT    /api/businesses/<id>/avatar                     { personaId } link it (it never posts by itself)
//   DELETE /api/businesses/<id>/avatar                     unlink it
//   POST   /api/businesses/<id>/video-script               a short script for it to present ({ idea })

export const runtime = "nodejs";
export const maxDuration = 60;

function fail(error) {
  try {
    return accessErrorResponse(error);
  } catch {
    const status = Number(error?.status) || 400;
    if (status >= 500 || !error?.status) console.error("Business request failed", error);
    return Response.json({ message: error instanceof Error ? error.message : "The business request failed." }, { status: status >= 500 ? 500 : status });
  }
}

async function parts(context) {
  const params = await context.params;
  return (params?.path || []).map((value) => decodeURIComponent(String(value)));
}

async function body(request) {
  return request.json().catch(() => ({}));
}

async function viewer() {
  return assertPrincipalCapability(await getCurrentPrincipal(), "publishing.view");
}

/** Changing a business changes what gets posted, so it needs writing and scheduling rights. */
async function editor() {
  const principal = await viewer();
  return assertPrincipalCapability(await assertPrincipalCapability(principal, "publishing.content.create"), "publishing.schedule.manage");
}

/** Connecting an outside account needs the right to set up accounts too. */
async function connector() {
  return assertPrincipalCapability(await editor(), "publishing.accounts.configure");
}

const GOOGLE_COOKIE = "business_google_oauth";
const GOOGLE_COOKIE_PATH = "/api/businesses/google/callback";

function cookieValue(request, key) {
  const pair = (request.headers.get("cookie") || "").split(";").map((item) => item.trim()).find((item) => item.startsWith(`${key}=`));
  return pair ? pair.slice(key.length + 1) : "";
}

function sameSecret(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

/** Back to the persona's Google tab, saying how it went. */
function finishGoogle(request, businessId, outcome) {
  const url = new URL(businessId ? `/personas/${encodeURIComponent(businessId)}` : "/personas", request.url);
  if (businessId) url.searchParams.set("tab", "google");
  url.searchParams.set("google", outcome);
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return new Response(null, {
    status: 302,
    headers: { location: url.toString(), "set-cookie": `${GOOGLE_COOKIE}=; Path=${GOOGLE_COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=0${secure}`, "cache-control": "no-store" },
  });
}

async function googleCallback(request) {
  let pending = null;
  try {
    pending = JSON.parse(Buffer.from(cookieValue(request, GOOGLE_COOKIE), "base64url").toString("utf8"));
  } catch {
    return finishGoogle(request, "", "expired");
  }
  try {
    const principal = await connector();
    const query = new URL(request.url).searchParams;
    if (!sameSecret(pending.state, query.get("state")) || pending.workspaceId !== principal.workspaceId || pending.userId !== principal.userId) {
      return finishGoogle(request, pending.businessId, "expired");
    }
    // Zernio adds connected=googlebusiness&accountId=… on success, error=… on failure.
    if (query.get("error")) return finishGoogle(request, pending.businessId, query.get("error") === "oauth_denied" ? "denied" : "failed");
    if (query.get("connected") !== "googlebusiness" || !query.get("accountId")) return finishGoogle(request, pending.businessId, "failed");
    await completeGoogleConnect(principal.workspaceId, pending.businessId, query.get("accountId"));
    return finishGoogle(request, pending.businessId, "connected");
  } catch (error) {
    console.error("Google Business connection failed", { status: Number(error?.status) || 500, message: error instanceof Error ? error.message : "Unknown error" });
    return finishGoogle(request, pending?.businessId || "", "failed");
  }
}

const seer = (principal) => (app) => !app || principalHasAccess(principal, `publishing.${app}`, "view");

/** Linking a brand account needs posting access to that app. */
function assertAccountAccess(principal, accounts) {
  for (const [app, link] of Object.entries(accounts || {})) {
    if (!link) continue;
    if (!principalHasAccess(principal, `publishing.${app}`, "operate")) {
      throw Object.assign(new Error(`Your role can't post on ${app}, so it can't link a ${app} account to a business.`), { status: 403 });
    }
  }
}

/** Create's actions (all need the right to write and schedule posts). */
async function studioPost(principal, id, action, more, input) {
  const workspaceId = principal.workspaceId;
  if (action === "brand") return Response.json(await saveBrand(principal, id, input));
  if (action === "logo" && !more) return Response.json(await setLogo(principal, id, input));
  if (action === "logo" && more === "make") return Response.json(await makeLogos(workspaceId, id, input));
  if (action === "styles" && more === "describe") return Response.json(await describeStyle(workspaceId, id, input));
  if (action === "styles" && !more) return Response.json(await saveStyle(principal, id, input));
  if (action === "ideas") return Response.json(await studioIdeas(workspaceId, id, input));
  if (action === "create") return Response.json(await createPost(principal, id, input));
  if (action === "picture") return Response.json(await makePostPicture(workspaceId, id, input));
  if (action === "paint") return Response.json(await paintPost(principal, id, input));
  if (action === "render") {
    const png = await renderDesign(workspaceId, id, input);
    return new Response(png, { headers: { "content-type": "image/png", "cache-control": "no-store" } });
  }
  if (action === "video-target") return Response.json(await videoTarget(principal, id, input));
  if (action === "save") {
    const result = await savePosts(principal, id, input);
    // The new files reach the sheet's Media list now, not at the next check.
    if (result.sheet) after(() => checkSheet(principal.workspaceId, { force: true }).catch((error) => console.warn("Sheet check after saving posts failed", error?.message)));
    return Response.json({ saved: result.saved, folderUrl: result.folderUrl, planned: result.planned });
  }
  return Response.json({ message: "Not found." }, { status: 404 });
}

export async function GET(request, context) {
  try {
    const [id, extra, more] = await parts(context);
    if (id === "google" && extra === "callback") return googleCallback(request);
    if (extra === "google" && more === "connect") {
      const principal = await connector();
      const state = crypto.randomBytes(32).toString("base64url");
      const url = await startGoogleConnect({ workspaceId: principal.workspaceId, businessId: id, state, requestUrl: request.url });
      const cookie = Buffer.from(JSON.stringify({ state, businessId: id, workspaceId: principal.workspaceId, userId: principal.userId })).toString("base64url");
      const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
      return new Response(null, {
        status: 302,
        headers: { location: url, "set-cookie": `${GOOGLE_COOKIE}=${cookie}; Path=${GOOGLE_COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=600${secure}`, "cache-control": "no-store" },
      });
    }
    const principal = await viewer();
    if (id && extra === "studio" && !more) return Response.json(await studioOverview(principal.workspaceId, id));
    if (id && extra === "studio" && more === "logo") {
      const logo = await logoFile(principal.workspaceId, id);
      return new Response(logo.bytes, { headers: { "content-type": logo.mimeType, "cache-control": "private, max-age=31536000, immutable" } });
    }
    if (id && extra === "google" && !more) return Response.json(await googleOverview(principal.workspaceId, id));
    if (id && extra === "people" && !more) return Response.json(await peopleOverview(principal.workspaceId, id));
    if (id && extra === "people" && more) return Response.json(await personProfile(principal.workspaceId, id, more));
    if (id && extra === "customers" && !more) return Response.json(await customersOverview(principal, id));
    if (id && extra === "posts" && more === "channels") {
      const channels = await postChannels(principal.workspaceId, id);
      // Only apps this person's role can post on.
      return Response.json({ channels: channels.filter((channel) => channel.app === "google" || principalHasAccess(principal, `publishing.${channel.app}`, "operate")) });
    }
    if (!id) return Response.json(await listBusinesses(principal.workspaceId, { canSee: seer(principal) }));
    if (!extra) return Response.json(await getBusiness(principal.workspaceId, id, { canSee: seer(principal) }));
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request, context) {
  try {
    const [id, extra, third, reviewId, action, fifth] = await parts(context);
    const principal = await editor();
    const input = await body(request);
    if (id && extra === "studio") return studioPost(principal, id, third, reviewId, input);
    if (id === "draft") return Response.json({ draft: await draftBusiness(input) });
    if (id === "interview") return Response.json(await interviewTurn(input));
    if (id && extra === "customers" && third === "draft") return Response.json(await draftCustomerReply(principal.workspaceId, id, input));
    if (id && extra === "customers" && third === "reply") return Response.json(await sendCustomerReply(principal, id, input));
    if (id && extra === "customers" && third === "done") return Response.json(await markCustomerDone(principal, id, input));
    if (id && extra === "people" && third === "draft") return Response.json(await draftPerson(principal.workspaceId, id, input));
    if (id && extra === "people" && third && reviewId === "photo") {
      return Response.json(await uploadPersonPhoto(principal, id, third, input, { member: { userId: principal.userId, name: principal.name || "", email: principal.email || "" } }));
    }
    if (id && extra === "people" && third && reviewId === "avatar") return Response.json(await makePersonAvatar(principal, id, third, input));
    if (id && extra === "people" && !third) {
      return Response.json(await addPerson(principal, id, input, { canUseApp: (app) => principalHasAccess(principal, `publishing.${app}`, "operate") }), { status: 201 });
    }
    if (id && extra === "posts" && third === "ideas") return Response.json(await postIdeas(principal.workspaceId, id, input));
    // A photo or video for a post, straight to private storage: start, then parts (authorize, complete).
    if (id && extra === "posts" && third === "uploads") {
      if (reviewId === "start") return Response.json(await startSheetUpload(principal, input), { status: 201 });
      if (reviewId && action === "parts" && fifth === "authorize") return Response.json(await authorizeSheetUploadParts(principal, reviewId, input));
      if (reviewId && action === "parts" && fifth === "complete") return Response.json(await completeSheetUploadParts(principal, reviewId, input));
      return Response.json({ message: "Not found." }, { status: 404 });
    }
    if (id && extra === "video-script") return Response.json(await writeVideoScript(principal.workspaceId, id, input));
    if (id && extra === "posts" && third === "draft") return Response.json(await draftBusinessPost(principal.workspaceId, id, input));
    if (id && extra === "posts" && !third) {
      const channels = await postChannels(principal.workspaceId, id);
      for (const chosen of Array.isArray(input.channels) ? input.channels : []) {
        const channel = channels.find((item) => item.id === chosen);
        if (channel && channel.app !== "google" && !principalHasAccess(principal, `publishing.${channel.app}`, "operate")) {
          throw Object.assign(new Error(`Your role can't post on ${channel.app}.`), { status: 403 });
        }
      }
      return Response.json(await publishBusinessPost(principal, id, input), { status: 201 });
    }
    if (id && extra === "google") {
      if (third === "fields") return Response.json(await takeFromGoogle(principal, id, input.fields));
      if (third === "posts") return Response.json(await postGoogleUpdate(principal, id, input), { status: 201 });
      if (third === "reviews" && reviewId && action === "suggest") return Response.json(await suggestReviewReply(principal.workspaceId, id, input));
      if (third === "reviews" && reviewId && action === "reply") return Response.json(await replyToReview(principal, id, reviewId, input.comment));
      return Response.json({ message: "Not found." }, { status: 404 });
    }
    if (id) return Response.json({ message: "Not found." }, { status: 404 });
    assertAccountAccess(principal, input.accounts);
    return Response.json(await createBusiness(principal, input), { status: 201 });
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(request, context) {
  try {
    const [id, extra, third] = await parts(context);
    if (id && extra === "people" && third) return Response.json(await updatePersonProfile(await editor(), id, third, await body(request)));
    if (!id || extra) return Response.json({ message: "Not found." }, { status: 404 });
    const principal = await editor();
    const input = await body(request);
    assertAccountAccess(principal, input.accounts);
    return Response.json(await changeBusiness(principal, id, input));
  } catch (error) {
    return fail(error);
  }
}

export async function PUT(request, context) {
  try {
    const [id, extra] = await parts(context);
    const principal = await editor();
    const input = await body(request);
    if (id && extra === "avatar") return Response.json(await setBusinessAvatar(principal, id, String(input.personaId || "")));
    if (!id || extra !== "staff") return Response.json({ message: "Not found." }, { status: 404 });
    return Response.json(await setStaffVoices(principal, id, input.personaIds));
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(_request, context) {
  try {
    const [id, extra, third, styleId] = await parts(context);
    if (id && extra === "google") return Response.json(await disconnectGoogle(await connector(), id));
    if (id && extra === "avatar") return Response.json(await clearBusinessAvatar(await editor(), id));
    if (id && extra === "studio") {
      if (third === "logo") return Response.json(await removeLogo(await editor(), id));
      if (third === "styles" && styleId) return Response.json(await deleteStyle(await editor(), id, styleId));
      return Response.json({ message: "Not found." }, { status: 404 });
    }
    if (!id || extra) return Response.json({ message: "Not found." }, { status: 404 });
    const principal = await editor();
    return Response.json(await deleteBusiness(principal, id));
  } catch (error) {
    return fail(error);
  }
}
