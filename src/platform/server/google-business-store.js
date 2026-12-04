import { ZernioApiError } from "@zernio/node";
import {
  directionsUrl,
  GOOGLE_READ_MASK,
  googlePostBody,
  GoogleInputError,
  googleSuggestions,
  mapEmbedUrl,
  profileChangesFromGoogle,
  profileFromGoogle,
  readReviewReply,
  reviewReplyPrompt,
  reviewView,
} from "../personas/google-business-model.js";
import { businessSkill, updateBusiness } from "../personas/business-model.js";
import { changeBusinessRecord, geminiJson, getBusiness, readBusinessRecord } from "./businesses-store.js";
import { workspaceZernioProfileId, zernio, zernioConfigured } from "./zernio-client.js";

// A business persona's Google Business Profile, through Zernio: connecting it,
// reading what Google has (details, rating, reviews), replying to reviews and
// posting Google updates. The persona keeps only the Zernio account id and its
// own record of the updates it sent.

const WHAT = "Google Business";
const REVIEW_PAGE = 20;
const KEEP_POSTS = 30;

let deps = {
  client: () => zernio(WHAT),
  profileId: (workspaceId) => workspaceZernioProfileId(workspaceId, WHAT),
  configured: zernioConfigured,
  ai: geminiJson,
};

export const googleBusinessTestHooks = {
  use(fakes) {
    deps = { ...deps, ...fakes };
  },
};

function googleError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

/** A Zernio failure, in words a business owner can act on. */
function explain(error, doing) {
  if (error instanceof ZernioApiError) {
    if (error.statusCode === 401) return googleError("Zernio refused AgenticThat's API key. Check ZERNIO_API_KEY.", 503);
    if (error.code === "ACCOUNT_DISCONNECTED" || error.statusCode === 403) return googleError("Google Business access has expired or was removed. Connect it again.", 409);
    if (error.statusCode === 402) return googleError(`Zernio's plan doesn't allow this: ${error.body?.error || error.message}`, 402);
    if (error.statusCode === 429) return googleError("Google is busy. Try again in a minute.", 429);
    return googleError(`Google couldn't ${doing}: ${error.body?.error || error.message}`, error.statusCode >= 500 ? 502 : 400);
  }
  if (error?.status) return error;
  return googleError(`Google couldn't ${doing}. Try again.`, 502);
}

async function connected(workspaceId, businessId) {
  const business = await readBusinessRecord(workspaceId, businessId);
  if (!business.google?.accountId) throw googleError("Connect Google Business first.", 409);
  return business;
}

// ---------------------------------------------------------------------------
// Connecting

/** Where Zernio sends the browser back to: this site's own callback. */
export function googleCallbackUrl(requestUrl) {
  const incoming = new URL(requestUrl);
  const local = ["localhost", "127.0.0.1"].includes(incoming.hostname);
  const base = local ? incoming.origin : String(process.env.PLATFORM_PUBLIC_URL || process.env.URL || "").trim();
  if (!base) throw googleError("Set PLATFORM_PUBLIC_URL before connecting Google Business.", 503);
  const parsed = new URL(base);
  if (!local && parsed.protocol !== "https:") throw googleError("Connecting Google Business needs an HTTPS public URL.", 503);
  return new URL("/api/businesses/google/callback", parsed).toString();
}

/** Zernio's hosted Google sign-in (it also lets the owner pick the location). */
export async function startGoogleConnect({ workspaceId, businessId, state, requestUrl }) {
  const business = await readBusinessRecord(workspaceId, businessId);
  const profileId = await deps.profileId(workspaceId);
  const redirect = new URL(googleCallbackUrl(requestUrl));
  redirect.searchParams.set("state", state);
  try {
    const { data } = await deps.client().connect.getConnectUrl({
      path: { platform: "googlebusiness" },
      query: {
        profileId,
        redirect_url: redirect.toString(),
        ...(business.google?.accountId ? { reconnectAccountId: business.google.accountId } : {}),
      },
    });
    if (!data?.authUrl) throw googleError("Zernio didn't return a Google sign-in link.", 502);
    return data.authUrl;
  } catch (error) {
    throw explain(error, "start the connection");
  }
}

/**
 * Links the Google Business account Zernio just connected to the persona.
 * The account id in the redirect is user-controlled: only an account Zernio
 * lists under this workspace's own profile is accepted. Empty profile fields
 * are then filled from Google.
 */
export async function completeGoogleConnect(workspaceId, businessId, zernioAccountId) {
  const profileId = await deps.profileId(workspaceId);
  let account;
  try {
    const { data } = await deps.client().accounts.listAccounts({ query: { profileId, platform: "googlebusiness" } });
    account = (data?.accounts || []).find((item) => item._id === String(zernioAccountId || ""));
  } catch (error) {
    throw explain(error, "confirm the account");
  }
  if (!account) throw googleError("Zernio didn't confirm this Google Business account for the workspace.", 403);
  await changeBusinessRecord(workspaceId, businessId, (business) => {
    business.google = {
      accountId: account._id,
      name: String(account.displayName || account.username || "").slice(0, 120),
      connectedAt: new Date().toISOString(),
    };
  });
  // Best effort: fill what the profile is missing from Google.
  try {
    const fromGoogle = profileFromGoogle(await locationDetails(account._id));
    await changeBusinessRecord(workspaceId, businessId, (business) => {
      const empty = Object.keys(fromGoogle).filter((field) => field in (business.profile || {}) && !business.profile[field]);
      updateBusiness(business, { profile: profileChangesFromGoogle(fromGoogle, empty) });
    });
  } catch {
    // The owner can take Google's details from the Google tab later.
  }
}

/** Stops using Google Business for this persona and removes the connection at Zernio. */
export async function disconnectGoogle(principal, businessId) {
  const business = await readBusinessRecord(principal.workspaceId, businessId);
  const accountId = business.google?.accountId;
  await changeBusinessRecord(principal.workspaceId, businessId, (target) => {
    delete target.google;
  });
  if (accountId) {
    try {
      await deps.client().accounts.deleteAccount({ path: { accountId } });
    } catch {
      // The persona no longer uses it either way.
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Reading

async function locationDetails(accountId) {
  const { data } = await deps.client().gmblocationdetails.getGoogleBusinessLocationDetails({ path: { accountId }, query: { readMask: GOOGLE_READ_MASK } });
  return data || {};
}

/** Everything the Google tab shows. Parts Google can't give (an unverified location has no reviews) come back empty with a note. */
export async function googleOverview(workspaceId, businessId) {
  const business = await readBusinessRecord(workspaceId, businessId);
  const profile = business.profile || {};
  const base = {
    configured: deps.configured(),
    connected: Boolean(business.google?.accountId),
    map: { embed: mapEmbedUrl(business.name, profile), directions: directionsUrl(business.name, profile) },
    posts: (business.googlePosts || []).slice(0, KEEP_POSTS),
  };
  if (!base.connected || !base.configured) return base;
  const accountId = business.google.accountId;
  const [details, reviews] = await Promise.allSettled([
    locationDetails(accountId),
    deps.client().accounts.getGoogleBusinessReviews({ path: { accountId }, query: { pageSize: REVIEW_PAGE } }).then(({ data }) => data || {}),
  ]);
  const notes = [];
  let fromGoogle = {};
  let location = null;
  if (details.status === "fulfilled") {
    fromGoogle = profileFromGoogle(details.value);
    location = {
      name: details.value.location?.name || details.value.title || business.google.name || "",
      category: fromGoogle.category || "",
      mapsUri: details.value.location?.mapsUri || "",
      reviewUrl: details.value.location?.reviewUrl || "",
      isVerified: Boolean(details.value.location?.isVerified),
    };
  } else {
    notes.push(explain(details.reason, "load the business details").message);
  }
  let reviewPart = { rating: null, count: 0, items: [] };
  if (reviews.status === "fulfilled") {
    reviewPart = {
      rating: Number.isFinite(Number(reviews.value.averageRating)) ? Number(reviews.value.averageRating) : null,
      count: Number(reviews.value.totalReviewCount) || 0,
      items: (reviews.value.reviews || []).map(reviewView),
    };
  } else {
    notes.push(explain(reviews.reason, "load the reviews").message);
  }
  const map = fromGoogle.address || fromGoogle.city
    ? { embed: mapEmbedUrl(business.name, { ...profile, ...fromGoogle }), directions: location?.mapsUri || directionsUrl(business.name, { ...profile, ...fromGoogle }) }
    : base.map;
  return {
    ...base,
    map,
    name: business.google.name || location?.name || "",
    connectedAt: business.google.connectedAt || null,
    location,
    suggestions: googleSuggestions(profile, fromGoogle),
    reviews: reviewPart,
    notes,
  };
}

/** Copies the chosen fields from Google into the persona's profile. */
export async function takeFromGoogle(principal, businessId, fields) {
  const business = await connected(principal.workspaceId, businessId);
  let fromGoogle;
  try {
    fromGoogle = profileFromGoogle(await locationDetails(business.google.accountId));
  } catch (error) {
    throw explain(error, "load the business details");
  }
  // Only fields where Google really differs from the profile.
  const differing = new Set(googleSuggestions(business.profile || {}, fromGoogle).map((item) => item.field));
  const changes = profileChangesFromGoogle(fromGoogle, (Array.isArray(fields) ? fields : []).filter((field) => differing.has(field)));
  if (!Object.keys(changes).length) throw googleError("Google has nothing new for those fields.");
  await changeBusinessRecord(principal.workspaceId, businessId, (target) => updateBusiness(target, { profile: changes }));
  return getBusiness(principal.workspaceId, businessId);
}

// ---------------------------------------------------------------------------
// Reviews

/** A reply in the persona's voice for the owner to check before sending. */
export async function suggestReviewReply(workspaceId, businessId, review) {
  const business = await connected(workspaceId, businessId);
  const prompt = reviewReplyPrompt({
    businessName: business.name,
    skill: businessSkill(business),
    review: { author: String(review?.author || "A Google user").slice(0, 80), rating: Math.max(0, Math.min(5, Number(review?.rating) || 0)), comment: String(review?.comment || "").slice(0, 3000) },
  });
  let reply = "";
  try {
    reply = readReviewReply(await deps.ai(prompt));
  } catch (error) {
    throw googleError(error?.status === 503 ? error.message.replace(/, or fill it in yourself\.?$/, ".") : "The AI couldn't draft a reply. Try again, or write one yourself.", Number(error?.status) || 502);
  }
  if (!reply) throw googleError("The AI couldn't draft a reply. Try again, or write one yourself.", 502);
  return { reply };
}

/** Posts the owner's reply on Google (it's public on Maps and Search). */
export async function replyToReview(principal, businessId, reviewId, comment) {
  const business = await connected(principal.workspaceId, businessId);
  const reply = String(comment || "").trim();
  if (!reply) throw googleError("Write the reply first.");
  if (reply.length > 4000) throw googleError("Keep the reply under 4,000 characters.");
  if (!/^[A-Za-z0-9_-]{4,200}$/.test(String(reviewId || ""))) throw googleError("This review can't be found.", 404);
  try {
    await deps.client().accounts.replyToGoogleBusinessReview({ path: { accountId: business.google.accountId, reviewId }, body: { comment: reply } });
  } catch (error) {
    throw explain(error, "post the reply");
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Google updates

/** Posts (or schedules) an update on the Business Profile and keeps a record of it. */
export async function postGoogleUpdate(principal, businessId, input = {}) {
  const business = await connected(principal.workspaceId, businessId);
  const body = googlePostBody({ ...input, accountId: business.google.accountId, timeZone: business.timeZone || "UTC" });
  let post;
  try {
    const { data } = await deps.client().posts.createPost({ body });
    post = data?.post;
  } catch (error) {
    throw explain(error, "post the update");
  }
  if (!post?._id) throw googleError("Zernio didn't confirm the update.", 502);
  const target = post.platforms?.find((item) => item.platform === "googlebusiness");
  const failed = ["failed", "error"].includes(String(target?.status || post.status || ""));
  const record = {
    id: post._id,
    text: body.content,
    action: body.platforms[0].platformSpecificData.callToAction?.type || "",
    scheduledFor: body.scheduledFor || null,
    status: failed ? "failed" : body.scheduledFor ? "scheduled" : "published",
    error: failed ? String(target?.errorMessage || "Google didn't publish it.") : "",
    link: target?.platformPostUrl || "",
    createdAt: new Date().toISOString(),
  };
  await changeBusinessRecord(principal.workspaceId, businessId, (target) => {
    target.googlePosts = [record, ...(target.googlePosts || [])].slice(0, KEEP_POSTS);
  });
  if (failed) throw googleError(`Google didn't publish the update: ${record.error}`, 502);
  return { post: record };
}

export { GoogleInputError };
