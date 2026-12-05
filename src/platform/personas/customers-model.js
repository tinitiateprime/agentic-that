// A business persona's customers tab ("Diners", "Shoppers"…), made simple:
// one list of what's waiting for an answer (Google reviews and comments on
// its own accounts), replies drafted in its voice for the owner to check,
// and a few suggestions from its own data. Pure: customers-store.js reads
// Google and the social inbox, and sends.

import { businessType } from "./business-types.js";
import { businessSkill } from "./business-model.js";

const text = (value, limit) => String(value ?? "").replace(/\r\n?/g, "\n").trim().slice(0, limit);
const APP_LABELS = { google: "Google", instagram: "Instagram", facebook: "Facebook", youtube: "YouTube", linkedin: "LinkedIn", x: "X" };

/** The first name of someone who wrote, when it looks like a real name. */
export function firstNameOf(author) {
  const name = String(author || "").trim();
  if (!name || /^(a google user|anonymous|@)/i.test(name)) return "";
  // A handle ("tintiatekaushik", "foodie_92") isn't a name to greet someone by.
  if (!/\s/.test(name) && (/^\p{Ll}/u.test(name) || /[\d_.]/.test(name))) return "";
  const first = name.split(/\s+/)[0].replace(/^@/, "");
  return /^\p{L}[\p{L}'-]{1,20}$/u.test(first) ? first.charAt(0).toUpperCase() + first.slice(1) : "";
}

/** A Google review waiting for an answer, as one item of the list. */
export function reviewItem(review) {
  return {
    id: `review:${review.id}`,
    kind: "review",
    app: "google",
    appLabel: "Google review",
    author: review.author,
    text: review.comment,
    rating: review.rating,
    at: review.at,
    link: "",
    canReply: true,
    reason: "",
  };
}

/** A comment from the social inbox, as one item of the list. */
export function commentItem(item) {
  return {
    id: `comment:${item.id}`,
    kind: "comment",
    app: item.platform,
    appLabel: `${APP_LABELS[item.platform] || item.platformLabel || item.platform} ${item.kind === "message" ? "message" : "comment"}`,
    author: item.authorName || "Someone",
    text: item.body,
    context: item.contextText || "",
    rating: null,
    at: item.receivedAt,
    link: item.permalink || "",
    canReply: Boolean(item.reply?.ready),
    reason: item.reply?.ready ? "" : item.reply?.reason || "Replying to this isn't available from here.",
  };
}

/** Which inbox comments belong to this business: those on its own accounts (with a single business, all of them). */
export function commentsForBusiness(rows, business, businessCount) {
  const own = new Set(Object.values(business.accounts || {}).map((link) => link.accountId));
  return rows.filter((row) => {
    if (businessCount <= 1) return true;
    const [, accountId] = /^[a-z]+:(account_[\w-]+)$/.exec(String(row.source || "")) || [];
    return Boolean(accountId) && own.has(accountId);
  });
}

/** Oldest-waiting first is fairest, but a low rating jumps the queue. */
export function sortWaiting(items) {
  return [...items].sort((left, right) => {
    const urgent = (item) => (item.rating !== null && item.rating <= 2 ? 0 : 1);
    return urgent(left) - urgent(right) || String(left.at || "").localeCompare(String(right.at || ""));
  });
}

// ---------------------------------------------------------------------------
// Replies, in the business's voice

export function replyPrompt({ business, item }) {
  const type = businessType(business.type);
  return [
    `You reply, as ${business.name}, to one of its ${type.words.people}. This is the business, how it sounds and what it must never say:`,
    "",
    businessSkill(business),
    "",
    `${item.kind === "review" ? `A Google review (${item.rating} of 5 stars)` : `A comment on ${APP_LABELS[item.app] || item.app}`} by ${item.author || "someone"}:`,
    item.text ? `"${text(item.text, 2000)}"` : "(no words, just a rating)",
    item.context ? `It was on this post: "${text(item.context, 400)}"` : "",
    "",
    "Write the reply:",
    "- 1 to 3 short sentences, warm and specific to what they wrote. Use their first name once if it looks like a real name.",
    "- A complaint or low rating: thank them, say sorry for the specific problem, and invite them to get in touch to put it right. Never argue or blame.",
    "- A question: answer only with facts from the business details; otherwise invite them to message the business.",
    "- Never offer refunds, discounts or anything free, and never invent facts, prices, names or promises. No hashtags.",
    'Answer as JSON: {"reply": "…"}',
  ].filter(Boolean).join("\n");
}

/** A plain reply from the business's details, for when the AI is busy. */
export function fallbackReply(business, item) {
  const name = firstNameOf(item.author);
  const hi = name ? `${name}, t` : "T";
  const reach = business.profile?.whatsapp ? ` Please message us on WhatsApp at ${business.profile.whatsapp}` : business.profile?.phone ? ` Please call us on ${business.profile.phone}` : " Please send us a message";
  if (item.rating !== null && item.rating <= 2) {
    return `${name ? `${name}, w` : "W"}e're sorry your visit wasn't what it should have been.${reach} so we can put it right.`;
  }
  if (/\?\s*$/.test(String(item.text || "").trim())) {
    return `${hi}hanks for asking!${reach} and we'll help you right away.`;
  }
  if (item.kind === "review") return `${hi}hank you so much! We're so glad you enjoyed it. See you again soon at ${business.name}.`;
  return `${hi}hank you so much! That means a lot to all of us at ${business.name}.`;
}

// ---------------------------------------------------------------------------
// Suggestions from the business's own data (no AI needed)

/**
 * @param {any} business the business view
 * @param {{ google: any, waiting: any[], connectedApps: string[], inboxAvailable: boolean }} state
 */
export function customerSuggestions(business, { google, waiting, connectedApps, inboxAvailable }) {
  const type = businessType(business.type);
  const people = type.words.people;
  const suggestions = [];
  const lowRated = waiting.filter((item) => item.rating !== null && item.rating <= 2).length;
  if (lowRated) {
    suggestions.push({ id: "low", title: `Answer the unhappy ${lowRated === 1 ? "review" : "reviews"} first`, why: "A kind, quick reply often turns a bad review around, and others reading it see you care.", action: "reply" });
  }
  if (type.local && !business.google) {
    suggestions.push({ id: "google", title: "Put your business on Google", why: `Most ${people} check Google reviews before they visit. Connect it to see and answer them here.`, action: "google" });
  }
  if (google?.location?.reviewUrl) {
    const count = google.reviews?.count || 0;
    suggestions.push({
      id: "ask",
      title: count < 20 ? `Ask happy ${people} for a review` : "Keep the reviews coming",
      why: count < 20 ? `You have ${count} Google review${count === 1 ? "" : "s"}. A few more make new ${people} far more likely to choose you.` : "Fresh reviews keep you near the top on Google Maps.",
      action: "share",
      message: `Hi! Thank you for choosing ${business.name}. If you enjoyed it, a quick Google review would mean a lot to us: ${google.location.reviewUrl}`,
    });
  }
  if (!connectedApps.length) {
    suggestions.push({ id: "accounts", title: "Connect your accounts", why: `Comments from ${people} on Instagram and Facebook show up here, so you can answer them all in one place.`, action: "accounts" });
  } else if (!inboxAvailable) {
    suggestions.push({ id: "inbox", title: "Turn on comment checks", why: "Comments on your posts appear here once Social Manager is checking your accounts.", action: "inbox" });
  }
  suggestions.push({ id: "thanks", title: `Thank your regular ${people}`, why: "A thank-you post gets warm replies and reminds people to come back.", action: "post", idea: `a thank-you to our regular ${people}` });
  return suggestions.slice(0, 3);
}
