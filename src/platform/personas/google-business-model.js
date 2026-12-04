// A business persona's Google Business Profile: what Google knows about the
// business (read through Zernio), turned into the persona's profile; its
// reviews; and its Google updates. Pure: google-business-store.js talks to Zernio.

const text = (value, limit) => String(value ?? "").replace(/\r\n?/g, "\n").trim().slice(0, limit);

export const GOOGLE_READ_MASK = "title,phoneNumbers,categories,storefrontAddress,websiteUri,regularHours,profile,metadata";

// ---------------------------------------------------------------------------
// Opening hours: Google's periods as one short line ("Mon–Fri 9:00–18:00, Sat 10:00–14:00").

const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
const DAY_SHORT = { MONDAY: "Mon", TUESDAY: "Tue", WEDNESDAY: "Wed", THURSDAY: "Thu", FRIDAY: "Fri", SATURDAY: "Sat", SUNDAY: "Sun" };

function clock(value) {
  if (value && typeof value === "object") {
    const hours = Number(value.hours || 0);
    const minutes = Number(value.minutes || 0);
    return `${hours}:${String(minutes).padStart(2, "0")}`;
  }
  const match = /^(\d{1,2}):?(\d{2})?/.exec(String(value || ""));
  if (!match) return "";
  return `${Number(match[1])}:${match[2] || "00"}`;
}

/** Google's regular hours as one line, or "" when there are none. */
export function hoursLine(regularHours) {
  const periods = Array.isArray(regularHours?.periods) ? regularHours.periods : [];
  if (!periods.length) return "";
  const byDay = new Map(DAYS.map((day) => [day, []]));
  for (const period of periods) {
    const day = String(period.openDay || "").toUpperCase();
    if (!byDay.has(day)) continue;
    const open = clock(period.openTime);
    const close = clock(period.closeTime);
    // Open all day: 0:00 to 24:00 (or no close time).
    byDay.get(day).push(open === "0:00" && (!close || close === "24:00" || close === "0:00") ? "Open 24 hours" : `${open}–${close}`);
  }
  const daily = DAYS.map((day) => ({ day, hours: byDay.get(day).join(", ") || "Closed" }));
  // Group days in a row with the same hours.
  const groups = [];
  for (const entry of daily) {
    const last = groups[groups.length - 1];
    if (last && last.hours === entry.hours) last.to = entry.day;
    else groups.push({ from: entry.day, to: entry.day, hours: entry.hours });
  }
  if (groups.length === 1) return groups[0].hours === "Closed" ? "" : `Every day ${groups[0].hours}`;
  return groups
    .map((group) => `${DAY_SHORT[group.from]}${group.to !== group.from ? `–${DAY_SHORT[group.to]}` : ""} ${group.hours}`)
    .join(", ");
}

// ---------------------------------------------------------------------------
// What Google says, as the persona's profile fields.

function addressOf(address) {
  if (!address || typeof address !== "object") return { address: "", city: "" };
  const lines = Array.isArray(address.addressLines) ? address.addressLines.filter(Boolean) : [];
  const city = [address.sublocality, address.locality].filter(Boolean).join(", ");
  const full = [...lines, address.sublocality, address.locality, address.administrativeArea, address.postalCode].filter(Boolean);
  return { address: text([...new Set(full)].join(", "), 300), city: text(city || address.administrativeArea, 80) };
}

/** The profile fields Google has for the business (empty ones left out). */
export function profileFromGoogle(details = {}) {
  const { address, city } = addressOf(details.storefrontAddress);
  const fields = {
    name: text(details.title || details.location?.name, 80),
    about: text(details.profile?.description, 1200),
    category: text(details.categories?.primaryCategory?.displayName, 80),
    address,
    city,
    phone: text(details.phoneNumbers?.primaryPhone, 40),
    website: text(details.websiteUri, 500),
    hours: text(hoursLine(details.regularHours), 400),
    mapsUrl: text(details.location?.mapsUri || details.metadata?.mapsUri, 500),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value));
}

export const GOOGLE_FIELD_LABELS = {
  about: "About",
  address: "Address",
  city: "City or area",
  phone: "Phone",
  website: "Website",
  hours: "Opening hours",
  mapsUrl: "Google Maps link",
};

const same = (left, right) => String(left || "").replace(/\/+$/, "").replace(/\s+/g, " ").trim().toLowerCase()
  === String(right || "").replace(/\/+$/, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Where Google differs from the persona's profile: { field, label, current, google }.
 * Only fields Google has; the name and category are shown, never copied.
 */
export function googleSuggestions(profile = {}, fromGoogle = {}) {
  return Object.keys(GOOGLE_FIELD_LABELS)
    .filter((field) => fromGoogle[field] && !same(profile[field], fromGoogle[field]))
    .map((field) => ({ field, label: GOOGLE_FIELD_LABELS[field], current: String(profile[field] || ""), google: fromGoogle[field] }));
}

/** The profile changes for the fields the person chose to take from Google. */
export function profileChangesFromGoogle(fromGoogle, fields) {
  const wanted = new Set(Array.isArray(fields) ? fields : []);
  return Object.fromEntries(Object.keys(GOOGLE_FIELD_LABELS).filter((field) => wanted.has(field) && fromGoogle[field]).map((field) => [field, fromGoogle[field]]));
}

// ---------------------------------------------------------------------------
// The map: Google Maps' own embed, from the address (no API key needed).

export function mapEmbedUrl(name, profile = {}) {
  // A full address pins that spot; with only a city, show the city (a name
  // Google doesn't know yet would leave the map in the middle of the sea).
  const place = profile.address || profile.city || "";
  if (!place) return "";
  return `https://www.google.com/maps?q=${encodeURIComponent(place)}&z=${profile.address ? 16 : 12}&output=embed`;
}

export function directionsUrl(name, profile = {}) {
  if (profile.mapsUrl) return profile.mapsUrl;
  const place = [name, profile.address || profile.city].filter(Boolean).join(", ");
  return place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}` : "";
}

// ---------------------------------------------------------------------------
// Reviews

export function reviewView(review = {}) {
  const id = String(review.id || String(review.name || "").split("/").pop() || "");
  return {
    id,
    author: review.reviewer?.isAnonymous ? "A Google user" : text(review.reviewer?.displayName, 80) || "A Google user",
    photo: review.reviewer?.profilePhotoUrl || "",
    rating: Math.max(0, Math.min(5, Number(review.rating) || 0)),
    comment: text(review.comment, 4000),
    at: review.updateTime || review.createTime || null,
    reply: review.reviewReply?.comment ? { comment: text(review.reviewReply.comment, 4000), at: review.reviewReply.updateTime || null } : null,
  };
}

/** What the AI is asked when drafting a reply to a review, in the business's voice. */
export function reviewReplyPrompt({ businessName, skill, review }) {
  return [
    `You reply to a Google review for ${businessName}, as the business owner. This is how the business sounds and what it must never say:`,
    "",
    text(skill, 6000),
    "",
    `The review (${review.rating} of 5 stars) by ${review.author}:`,
    review.comment ? `"${text(review.comment, 3000)}"` : "(a rating with no words)",
    "",
    "Write the reply:",
    "- 1 to 4 short sentences, warm and specific to what they wrote. Use their first name once if it looks like a real name.",
    "- A low rating: thank them, say sorry for the specific problem, and invite them to get in touch to put it right. Never argue or blame.",
    "- Never offer refunds, discounts or anything free, and never invent facts, names or promises.",
    "- No hashtags, no emojis unless the review uses them.",
    'Answer as JSON: {"reply": "…"}',
  ].join("\n");
}

export function readReviewReply(raw) {
  const reply = text(raw?.reply, 4000);
  return reply || "";
}

// ---------------------------------------------------------------------------
// Google updates (posts on the Business Profile)

/** Buttons an update can have; each opens a web address. */
export const CALL_TO_ACTIONS = ["LEARN_MORE", "BOOK", "ORDER", "SHOP", "SIGN_UP"];
export const GOOGLE_POST_LIMIT = 1500;

export class GoogleInputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Checks an update and returns Zernio's createPost body.
 * @param {{ text: string, action?: string, url?: string, scheduledFor?: string | null, timeZone?: string, accountId: string, now?: number }} input
 */
export function googlePostBody({ text: content, action = "", url = "", scheduledFor = null, timeZone = "UTC", accountId, now = Date.now() }) {
  const body = text(content, GOOGLE_POST_LIMIT + 1);
  if (!body) throw new GoogleInputError("Write the update first.");
  if (body.length > GOOGLE_POST_LIMIT) throw new GoogleInputError(`Google updates can be at most ${GOOGLE_POST_LIMIT} characters.`);
  let callToAction;
  if (action) {
    if (!CALL_TO_ACTIONS.includes(action)) throw new GoogleInputError("Choose a button for the update.");
    let link = text(url, 500);
    if (link && !/^https?:\/\//i.test(link)) link = `https://${link}`;
    try {
      if (!link || !["http:", "https:"].includes(new URL(link).protocol)) throw new Error();
    } catch {
      throw new GoogleInputError("The button needs a web address.");
    }
    callToAction = { type: action, url: link };
  }
  let when = null;
  if (scheduledFor) {
    const time = Date.parse(scheduledFor);
    if (!Number.isFinite(time)) throw new GoogleInputError("Choose when to post it.");
    if (time < now + 60_000) throw new GoogleInputError("Choose a time in the future, or post it now.");
    when = new Date(time).toISOString();
  }
  return {
    content: body,
    platforms: [{
      platform: "googlebusiness",
      accountId,
      platformSpecificData: { topicType: "STANDARD", ...(callToAction ? { callToAction } : {}) },
    }],
    ...(when ? { scheduledFor: when, timezone: timeZone } : { publishNow: true }),
  };
}
