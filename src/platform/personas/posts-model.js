// The Posts tab, made simple: ideas for this week suggested from what the
// business told us, and short video scripts for its AI avatar. Pure:
// business-posts-store.js asks the AI. Without the AI, plain ideas come
// from the business's own themes and what it sells.

import { businessType } from "./business-types.js";
import { businessSkill, listOf } from "./business-model.js";

const text = (value, limit) => String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, limit);
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const IDEA_APPS = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X", google: "Google", youtube: "YouTube" };

/** The weekdays left this week, from today (in the business's time zone), Mon–Sun. */
export function daysLeft(now = Date.now(), timeZone = "UTC") {
  const today = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone }).format(new Date(now));
  const index = DAYS.indexOf(today);
  return index < 0 ? DAYS : DAYS.slice(index);
}

/**
 * What the AI is asked for this week's ideas.
 * @param {{ business: any, apps: string[], planned: string[], skip?: string[], now?: number }} input
 */
export function ideasPrompt({ business, apps, planned, skip = [], now = Date.now() }) {
  const type = businessType(business.type);
  const days = daysLeft(now, business.timeZone);
  return [
    `Suggest 3 social media post ideas for ${business.name} for the rest of this week (${days.join(", ")}). Today is ${new Date(now).toDateString()}.`,
    "The business:",
    "",
    businessSkill(business),
    "",
    planned.length ? `Already planned this week (don't repeat these):\n${planned.slice(0, 12).map((item) => `- ${item}`).join("\n")}` : "Nothing is planned yet this week.",
    skip.length ? `The owner didn't want these, so suggest something different:\n${skip.slice(0, 12).map((item) => `- ${item}`).join("\n")}` : "",
    "",
    "Each idea: something simple the owner could post, specific to this business (a dish, a product, a moment, a tip), not generic marketing.",
    `Use days that suit it (a weekend offer before the weekend). Apps: ${apps.length ? apps.join(", ") : "facebook, instagram"}.`,
    `Never invent prices, offers, dates or events that aren't in the business details; ask the owner to add them instead ("add your offer").`,
    `Words: plain and friendly, for a busy owner. Their customers are ${type.words.people}.`,
    'Answer as JSON: {"ideas": [{"title": "5-8 words", "why": "one short sentence on why it works", "day": "Mon-Sun", "app": "one of the apps", "brief": "one sentence for the writer"}]}',
  ].filter(Boolean).join("\n");
}

/** The AI's ideas, made safe. */
export function readIdeas(raw, { apps = [], now = Date.now(), timeZone = "UTC" } = {}) {
  const days = daysLeft(now, timeZone);
  const items = Array.isArray(raw?.ideas) ? raw.ideas : [];
  return items
    .map((item, index) => {
      const app = String(item?.app || "").toLowerCase().replace(/[^a-z]/g, "");
      const day = days.find((name) => String(item?.day || "").toLowerCase().startsWith(name.toLowerCase())) || days[Math.min(index, days.length - 1)];
      return {
        id: `idea-${index}-${text(item?.title, 40).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        title: text(item?.title, 80),
        why: text(item?.why, 200),
        day,
        app: IDEA_APPS[app] && (!apps.length || apps.includes(app)) ? app : apps[0] || "facebook",
        brief: text(item?.brief, 300) || text(item?.title, 80),
      };
    })
    .filter((idea) => idea.title)
    .slice(0, 3);
}

/** Plain ideas from the business's own themes and what it sells, for when the AI is busy. */
export function fallbackIdeas(business, { apps = [], skip = [], now = Date.now() } = {}) {
  const type = businessType(business.type);
  const themes = business.profile?.themes?.length ? business.profile.themes : type.themes;
  const offerings = business.profile?.offerings || [];
  const days = daysLeft(now, business.timeZone);
  const pool = [
    // Briefs read naturally, as a post's topic or a line in a video ("our ghee roast dosa").
    ...offerings.slice(0, 4).map((item) => ({ title: `Show off your ${item}`, why: `A close-up of ${item} makes ${type.words.people} want it.`, brief: `our ${item.charAt(0).toLowerCase()}${item.slice(1)}` })),
    ...themes.map((theme) => ({ title: theme, why: `${theme} posts keep ${type.words.people} coming back.`, brief: `${theme.charAt(0).toLowerCase()}${theme.slice(1)} at ${business.name}` })),
    { title: "Say thank you to your regulars", why: "Thank-you posts get warm replies and shares.", brief: `a thank-you to our ${type.words.people}` },
  ].filter((idea) => !skip.includes(idea.title));
  return pool.slice(0, 3).map((idea, index) => ({
    id: `plain-${index}-${idea.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30)}`,
    ...idea,
    day: days[Math.min(index * 2, days.length - 1)],
    app: apps[index % Math.max(apps.length, 1)] || "facebook",
  }));
}

// ---------------------------------------------------------------------------
// Video scripts for the business's AI avatar (HeyGen or Higgsfield make the video).

/** What the AI is asked: a short spoken script the avatar presents. */
export function videoScriptPrompt({ business, avatarName, idea }) {
  return [
    `Write a short marketing video script for ${business.name}. It's presented by ${avatarName}, the business's AI presenter, speaking to camera.`,
    "The business:",
    "",
    businessSkill(business),
    "",
    `The video is about: ${text(idea, 400) || "what makes the business special"}.`,
    "Rules: 60 to 90 spoken words (about 30 seconds); a hook in the first sentence; plain, warm spoken English; end with one simple next step (visit, order on WhatsApp, follow).",
    "Never invent prices, offers, dates, awards or reviews that aren't in the business details.",
    'Answer as JSON: {"title": "4-8 words", "script": "what the presenter says", "caption": "a one-line caption for the post, with at most 2 hashtags"}',
  ].join("\n");
}

export function readVideoScript(raw) {
  const script = text(raw?.script, 1200);
  if (!script) return null;
  return { title: text(raw?.title, 80) || "Video", script, caption: text(raw?.caption, 300), words: script.split(/\s+/).length };
}

/** A plain script from the business's details, for when the AI is busy. */
export function fallbackVideoScript(business, avatarName, idea = "") {
  const type = businessType(business.type);
  const offerings = listOf(business.profile?.offerings || [], 3).join(", ");
  const where = business.profile?.city ? ` in ${business.profile.city}` : "";
  const reach = business.profile?.whatsapp ? "Message us on WhatsApp" : "Come and see us";
  const script = [
    `Hi, I'm ${avatarName} from ${business.name}${where}.`,
    idea ? `Today it's all about ${String(idea).replace(/^(a|one) (short )?post (about|for|on)\s*/i, "").replace(/\.$/, "")}.` : business.profile?.about || "",
    offerings ? `${type.words.people.charAt(0).toUpperCase() + type.words.people.slice(1)} love our ${offerings}.` : "",
    `${reach}, we'd love to have you.`,
  ].filter(Boolean).join(" ");
  const topic = String(idea || "").replace(/^(a|one) (short )?post (about|for|on)\s*/i, "").replace(/\.$/, "");
  return { title: topic ? text(topic.charAt(0).toUpperCase() + topic.slice(1), 60) : `Meet ${business.name}`, script, caption: `${business.name}${where}`, words: script.split(/\s+/).length };
}
