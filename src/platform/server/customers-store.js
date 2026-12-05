import { commentItem, commentsForBusiness, customerSuggestions, fallbackReply, replyPrompt, reviewItem, sortWaiting } from "../personas/customers-model.js";
import { countBusinesses, geminiJson, getBusiness, readBusinessRecord } from "./businesses-store.js";
import { googleOverview, replyToReview } from "./google-business-store.js";
import { inboxOverview, inboxTableMissing, updateInboxItem } from "./social-inbox-store.js";
import { sendInboxReply } from "./social-inbox-replies.js";

// The customers tab of a business persona: everything waiting for an answer
// (Google reviews and comments on its own accounts) in one list, replies
// drafted in its voice for the owner to check and send, and suggestions
// from its own data. Sending goes through the existing Google and inbox code.

let deps = {
  ai: geminiJson,
  google: googleOverview,
  inbox: inboxOverview,
  replyToReview,
  sendComment: sendInboxReply,
  markDone: updateInboxItem,
};

export const customersTestHooks = {
  use(fakes) {
    deps = { ...deps, ...fakes };
  },
};

function customersError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

/** The inbox's open comments on this business's own accounts (null when the inbox isn't set up). */
async function businessComments(principal, business) {
  let overview;
  try {
    overview = await deps.inbox(principal);
  } catch (error) {
    if (inboxTableMissing(error) || error?.code === "42703" || /DATABASE_URL|database/i.test(String(error?.message))) return null;
    throw error;
  }
  const open = (overview.items || []).filter((item) => item.status === "open" && ["open", "mine"].includes(item.view));
  return commentsForBusiness(open, business, await countBusinesses(principal.workspaceId));
}

export async function customersOverview(principal, businessId) {
  const workspaceId = principal.workspaceId;
  const [{ business }, record] = await Promise.all([getBusiness(workspaceId, businessId), readBusinessRecord(workspaceId, businessId)]);
  const [google, comments] = await Promise.all([
    business.google ? deps.google(workspaceId, businessId).catch(() => null) : Promise.resolve(null),
    businessComments(principal, record).catch(() => null),
  ]);
  const reviews = google?.reviews?.items || [];
  const waiting = sortWaiting([
    ...reviews.filter((review) => !review.reply).map(reviewItem),
    ...(comments || []).map(commentItem),
  ]);
  const answered = reviews.filter((review) => review.reply).slice(0, 5).map((review) => ({ ...reviewItem(review), reply: review.reply.comment }));
  return {
    summary: {
      waiting: waiting.length,
      rating: google?.reviews?.rating ?? null,
      reviewCount: google?.reviews?.count || 0,
    },
    waiting,
    answered,
    google: { connected: Boolean(business.google), reviewUrl: google?.location?.reviewUrl || "", notes: google?.notes || [] },
    inboxAvailable: comments !== null,
    suggestions: customerSuggestions(business, {
      google,
      waiting,
      connectedApps: Object.keys(business.accounts || {}),
      inboxAvailable: comments !== null,
    }),
  };
}

/** A reply in the business's voice, for the owner to check. Without the AI, a plain one. */
export async function draftCustomerReply(workspaceId, businessId, item = {}) {
  const business = await readBusinessRecord(workspaceId, businessId);
  const clean = {
    kind: item.kind === "review" ? "review" : "comment",
    app: String(item.app || "").slice(0, 20),
    author: String(item.author || "").slice(0, 80),
    text: String(item.text || "").slice(0, 2000),
    context: String(item.context || "").slice(0, 400),
    rating: Number.isFinite(Number(item.rating)) && item.rating !== null ? Math.max(0, Math.min(5, Number(item.rating))) : null,
  };
  try {
    const reply = String((await deps.ai(replyPrompt({ business, item: clean })))?.reply || "").trim();
    if (reply) return { reply: reply.slice(0, 2000), fromAi: true };
  } catch {
    // The plain reply below.
  }
  return { reply: fallbackReply(business, clean), fromAi: false };
}

/** Sends the owner's reply: on Google for a review, on the app for a comment (only this business's). */
export async function sendCustomerReply(principal, businessId, { id = "", text = "" } = {}) {
  const reply = String(text || "").trim();
  if (!reply) throw customersError("Write the reply first.");
  const [kind, itemId] = String(id).split(/:(.+)/);
  if (kind === "review") {
    await deps.replyToReview(principal, businessId, itemId, reply);
    return { ok: true };
  }
  if (kind === "comment") {
    const business = await readBusinessRecord(principal.workspaceId, businessId);
    const comments = await businessComments(principal, business);
    if (!comments?.some((item) => item.id === itemId)) throw customersError("This comment isn't waiting for this business any more.", 404);
    await deps.sendComment(principal, { id: itemId, text: reply });
    return { ok: true };
  }
  throw customersError("This isn't something you can reply to here.", 404);
}

/** Marks a comment as dealt with, without replying. */
export async function markCustomerDone(principal, businessId, { id = "" } = {}) {
  const [kind, itemId] = String(id).split(/:(.+)/);
  if (kind !== "comment") throw customersError("Only comments can be marked done; answer a review instead.");
  const business = await readBusinessRecord(principal.workspaceId, businessId);
  const comments = await businessComments(principal, business);
  if (!comments?.some((item) => item.id === itemId)) throw customersError("This comment isn't waiting for this business any more.", 404);
  await deps.markDone(principal, { id: itemId, action: "done" });
  return { ok: true };
}
