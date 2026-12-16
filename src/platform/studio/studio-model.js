// Create: the post maker, pure (the website and the server share it).
//
// A post is made from a start (the owner's photo or video, their idea, or an
// idea we suggest), an optional reference (a YouTube link at a time, a web
// page, a screenshot, a note), who it's for (the business, or one of its
// people about their work or their own life) and a style. The AI writes the
// words once (the few words on the picture and the text for every app) and,
// as art director, picks four clearly different designs for this post from
// the layouts. Our templates (templates.js) draw them, so the logo, colours and
// spelling are always right. (An "AI painted" poster is the one exception:
// studio-store.js paintPost, checked for spelling and given the real logo.)

import { brandingFor, DECORS, houseStyle, LAYOUTS, LOGO_SPOTS, THEMES } from "./brand-model.js";

/**
 * Create's version. The page and the server each carry it; when they differ
 * (the site was updated while the page was open), the page asks for a refresh.
 * Raise it whenever Create's screens and server change together.
 */
export const STUDIO_VERSION = 6;

const text = (value, limit) => String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, limit);
const line = (value, limit) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);

export const CAPTION_APPS = ["instagram", "facebook", "linkedin", "x", "youtube", "google"];
export const APP_LABELS = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X", youtube: "YouTube", google: "Google" };
/** Longest text each app takes (X a little under 280: links and emoji count double). */
export const CAPTION_LIMITS = { instagram: 2200, facebook: 5000, linkedin: 3000, x: 275, youtube: 5000, google: 1500 };
const HASHTAG_LIMITS = { instagram: 5, facebook: 3, linkedin: 3, x: 2, youtube: 3, google: 0 };

/** The icons a picture can show (the AI picks one; templates.js draws them). */
export const ICON_NAMES = [
  "sparkles", "star", "heart", "lightbulb", "target", "rocket", "trophy", "gift", "calendar", "clock", "map-pin",
  "users", "smile", "check", "trending-up", "zap", "sun", "leaf", "coffee", "utensils", "chef-hat", "cake",
  "shirt", "scissors", "flower", "dumbbell", "heart-pulse", "stethoscope", "graduation-cap", "book", "briefcase",
  "laptop", "code", "pen", "camera", "music", "home", "building", "car", "wrench", "calculator", "shopping-bag",
  "tag", "megaphone", "message", "badge-check", "party", "baby", "paw",
];

// ---------------------------------------------------------------------------
// References

const SOCIAL_HOSTS = [
  [/(^|\.)instagram\.com$/, "Instagram"], [/(^|\.)facebook\.com$|(^|\.)fb\.watch$/, "Facebook"],
  [/(^|\.)x\.com$|(^|\.)twitter\.com$/, "X"], [/(^|\.)tiktok\.com$/, "TikTok"], [/(^|\.)threads\.net$/, "Threads"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
];
const MAX_WINDOW = 5 * 60;
const WHOLE_VIDEO = 10 * 60;

/** Seconds from "2:15", "1:02:03", "135", "135s", "2m15s", "1h2m". */
export function parseSeconds(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return null;
  if (/^\d+(\.\d+)?s?$/.test(raw)) return Math.round(Number(raw.replace("s", "")));
  const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw);
  if (units && (units[1] || units[2] || units[3])) return Number(units[1] || 0) * 3600 + Number(units[2] || 0) * 60 + Number(units[3] || 0);
  const clock = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(raw);
  if (clock) return clock[3] !== undefined ? Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) : Number(clock[1]) * 60 + Number(clock[2]);
  return null;
}

export function formatSeconds(total) {
  const seconds = Math.max(0, Math.round(total));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** "2:15", "1:20 to 2:05", "from 1:20 - 2:05", "at 135s": a start and maybe an end. */
export function parseTimeRange(value) {
  const raw = String(value ?? "").toLowerCase().replace(/\b(from|at|around|starting)\b/g, " ").trim();
  if (!raw) return null;
  const parts = raw.split(/\s*(?:to|till|until|–|—|-)\s*/).map((part) => part.trim()).filter(Boolean);
  const start = parseSeconds(parts[0]);
  if (start === null) return null;
  const end = parts[1] !== undefined ? parseSeconds(parts[1]) : null;
  return { start, end: end !== null && end > start ? end : null };
}

function youtubeId(url) {
  const host = url.hostname.replace(/^www\.|^m\./, "");
  if (host === "youtu.be") return url.pathname.split("/")[1] || "";
  if (!/(^|\.)youtube\.com$/.test(host)) return "";
  if (url.pathname === "/watch") return url.searchParams.get("v") || "";
  const match = /^\/(?:shorts|live|embed)\/([^/?#]+)/.exec(url.pathname);
  return match ? match[1] : "";
}

/**
 * What a reference is, from what the owner gave: a YouTube part (with the
 * window Gemini watches), a web page, a social post (asks for a screenshot),
 * or only a note and/or a picture.
 */
export function parseReference({ link = "", time = "", note = "", use = "both", hasImage = false } = {}) {
  const how = ["idea", "look", "both"].includes(use) ? use : "both";
  const base = { use: how, note: text(note, 400), hasImage: Boolean(hasImage) };
  const raw = String(link || "").trim();
  if (!raw) return base.note || base.hasImage ? { ...base, type: "none" } : null;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { ...base, type: "invalid", problem: "That link doesn't look right. Copy it again from the address bar." };
  }
  if (!/^https?:$/.test(url.protocol)) return { ...base, type: "invalid", problem: "Use a link that starts with https://." };
  const id = youtubeId(url);
  if (id) {
    if (!/^[\w-]{6,20}$/.test(id)) return { ...base, type: "invalid", problem: "That YouTube link is missing the video. Copy it again." };
    const fromLink = parseSeconds(url.searchParams.get("t") || url.searchParams.get("start") || "");
    const typed = parseTimeRange(time);
    const start = typed ? typed.start : fromLink;
    let window;
    if (start === null || start === undefined) window = { start: 0, end: WHOLE_VIDEO, whole: true };
    else if (typed?.end) window = { start, end: Math.min(typed.end, start + MAX_WINDOW) };
    else window = { start: Math.max(0, start - 10), end: start + 50, at: start };
    return { ...base, type: "youtube", videoId: id, url: `https://www.youtube.com/watch?v=${id}`, window };
  }
  const host = url.hostname.toLowerCase();
  const social = SOCIAL_HOSTS.find(([pattern]) => pattern.test(host));
  if (social) {
    return { ...base, type: "social", app: social[1], url: url.toString(), problem: base.hasImage ? "" : `${social[1]} doesn't let us read its posts. Add a screenshot of it instead.` };
  }
  return { ...base, type: "web", url: url.toString() };
}

/** One line saying what the reference is, for the owner ("YouTube, 2:05 to 2:55"). */
export function describeReference(reference) {
  if (!reference) return "";
  if (reference.type === "youtube") {
    const { window } = reference;
    return window.whole ? "YouTube video (the first 10 minutes)" : `YouTube video, ${formatSeconds(window.start)} to ${formatSeconds(window.end)}`;
  }
  if (reference.type === "web") return `Web page: ${reference.url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}`;
  if (reference.type === "social") return `${reference.app} post${reference.hasImage ? " (from your screenshot)" : ""}`;
  return reference.hasImage ? "Your screenshot" : "Your note";
}

// ---------------------------------------------------------------------------
// The AI's words

const KIND_RULES = {
  brand: "This is the business's own post, from its own accounts. Speak as the business (\"we\").",
  niche: "This is the person's own post about their work and expertise, on their own accounts. Speak as them (\"I\"), naturally connected to the business they work with (they can name it once). Useful, specific, human: never an advert.",
  personal: "This is the person's own personal post about their life (a moment, a lesson, a feeling). Speak as them (\"I\"). Do NOT mention, tag or promote the business, its products or offers anywhere: no brand, no selling.",
};

/**
 * The prompt for one post's words.
 * @param {{ business: any, skill: string, who: { name: string, role?: string, skill?: string } | null, kind: string,
 *   idea?: string, hasPhoto?: boolean, hasVideo?: boolean, reference?: any, pageText?: string, series?: string, layouts?: string[] }} input
 */
export function contentPrompt({ business, skill, who = null, kind = "brand", idea = "", hasPhoto = false, hasVideo = false, reference = null, pageText = "", series = "", layouts = [], house = null }) {
  const person = who && kind !== "brand" ? who : null;
  const lines = [
    `You write one social media post for ${person ? `${person.name}${person.role ? `, ${person.role}` : ""}` : business.name}.`,
    KIND_RULES[kind] || KIND_RULES.brand,
    "",
    "## The business",
    skill,
  ];
  if (person?.skill) lines.push("", `## ${person.name}`, text(person.skill, 1500));
  lines.push("", "## What the post is about");
  if (idea) {
    lines.push(
      `The owner's idea: """${text(idea, 600)}"""`,
      "The owner's idea IS the topic. Follow it exactly, even when it's different from the business details above (those may be old or incomplete).",
      "Name the things the owner names (dishes, products, services, places) in the picture's words and in every app's text, spelled correctly (fix typos like \"jucie\" → \"juice\").",
      "The idea may also say how the picture should look (\"with the items' images\", \"make it attractive\"): follow that, but never write those instructions as words on the picture.",
    );
  }
  if (hasPhoto) lines.push("The owner's photo is attached. Write about what is really in it; never describe things you can't see.");
  if (hasVideo) lines.push("Frames from the owner's video are attached. Write about what really happens in it; never describe things you can't see.");
  if (!idea && !hasPhoto && !hasVideo && !reference) lines.push("Pick one useful, specific topic from the business details.");
  if (reference) {
    lines.push("", "## Reference");
    if (reference.type === "youtube") {
      lines.push(reference.window.whole
        ? "The attached YouTube video is a reference. Watch it and take its main point."
        : `The attached YouTube video is a reference: only the part from ${formatSeconds(reference.window.start)} to ${formatSeconds(reference.window.end)} matters. Take the main point made there.`);
    }
    if (reference.type === "web" && pageText) lines.push(`A web page is a reference. Its words:\n"""\n${text(pageText, 6000)}\n"""`);
    if (reference.hasImage) lines.push("The last attached picture is a reference post the owner likes.");
    if (reference.note) lines.push(`The owner says about it: ${reference.note}`);
    if (reference.use === "look") lines.push("Use the reference only for its look (layout, mood, light or dark); the topic comes from the idea above.");
    else lines.push("Use the reference for the idea: explain its point in this business's own words and for its own audience. Never copy its sentences, and don't name the creator or channel.");
  }
  lines.push(
    "",
    "## Rules",
    "- Never invent prices, offers, dates, results, numbers, reviews, awards or years of experience. If a fact isn't given above, don't state it.",
    "- Words on the picture are always in English and very short. The post text is in the language of the owner's idea (English if unclear).",
    `- The picture's text: an eyebrow (2-3 words), a headline (at most 7 words, a strong hook), the words of the headline to colour (highlight), a subline (at most 12 words), 2-4 short points (each a label of 1-2 words and text of at most 5 words; when the post names items like dishes or products, one point per item: the item's name as text and a 1-3 word note as label), an optional "compare" (two sides: what doesn't work vs what does, each a 1-4 word title and a 3-6 word note), an optional "stat" (a number that's really true from the details, with a short label), an optional quote (at most 16 words), a call to action (2-4 words, like "Save for later" or "Book a table").`,
    "- \"sticker\": 1-3 words for a round sticker that grabs the eye (\"Ready now\", \"Fresh today\", \"New\", \"Back again\") only when it's true from the idea or details; else empty. Never a price or an offer that wasn't given.",
    `- Pick one icon from: ${ICON_NAMES.join(", ")}.`,
    `- Search-friendly: use the words people would search for (the kind of business, what it offers${business.profile?.city ? `, ${business.profile.city}` : ""}) naturally, in the first line and the alt text.`,
    "- Instagram: a hook first line, 3-6 short lines, a question or call to action, then exactly 5 relevant hashtags at the end.",
    "- Facebook: friendly, 2-4 short paragraphs, at most 2 hashtags.",
    "- LinkedIn: a strong first line, short paragraphs with one real insight, end with a question, 3 hashtags.",
    "- X: one punchy post under 250 characters including at most 2 hashtags.",
    "- YouTube: a title under 70 characters and a 2-4 line description with 3 hashtags.",
    kind === "brand" ? "- Google (Business Profile update): 1-3 sentences, a clear next step, no hashtags, no emojis." : "- Google: leave it empty (this isn't the business's own post).",
    "- Plain words, no clichés (\"Elevate\", \"Unlock\", \"game-changer\"), at most 2 emojis per text.",
  );
  if (series) lines.push(`- This post is part of the series "${series}".`);
  if (layouts.length) {
    lines.push(
      "",
      "## Designs (you are the art director)",
      "Pick 4 designs for this post that look clearly different from each other: 4 different layouts, and different colours. The post must look like a top brand's, made for this business, never generic.",
      "Layouts:",
      ...layouts.map((id) => `- ${id}: ${LAYOUTS[id]?.best || ""}${LAYOUTS[id]?.photo ? " (needs a photo)" : ""}`),
      "Colours: light (the brand's light paper), dark (deep brand colour), brand (the main brand colour as background), accent (the second brand colour as background).",
      `Logo: bar (a footer with logo and name), top (logo and name at the top), badge (a big round logo), stamp (logo centred on top). Touches: ${DECORS.join(", ")}${house?.decors ? ` (this business's own: ${house.decors.slice(0, 3).join(", ")})` : ""}.`,
      "For things people can see (food, products, places), lead with photo layouts. For news (ready, new, open), use an announcement or a photo poster with a sticker.",
    );
  }
  if (!hasPhoto && !hasVideo) {
    lines.push(kind === "personal"
      ? "- \"picture\": if the post is about a thing or a place people can see (a dish, a book, a view), describe one photo of it in English for an image maker; never a person. Else leave it empty."
      : "- \"picture\": if the post is about things people can see (dishes, products, a place, a result of the work), describe one photo that shows exactly those things, in English, for an image maker: what's in it, how it's arranged, the setting and light. Never people's faces, words or logos. Leave it empty only for advice or ideas with nothing to show.");
  }
  lines.push(
    "",
    "Answer as JSON only:",
    '{"eyebrow":"","headline":"","highlight":"","subline":"","points":[{"label":"","text":""}],"compare":{"left":{"title":"","note":""},"right":{"title":"","note":""}},"stat":{"value":"","label":""},"quote":"","cta":"","sticker":"","icon":"","designs":[{"layout":"","colours":"light|dark|brand|accent","logo":"bar|top|badge|stamp","decor":""}],"look":{"theme":"light|dark|brand"},"captions":{"instagram":"","facebook":"","linkedin":"","x":"","youtube":{"title":"","description":""},"google":""},"alt":"one sentence describing the picture","name":"3-6 word file name","picture":""}',
    "Leave out compare, stat or quote when they don't fit; never fill them with made-up facts.",
  );
  return lines.join("\n");
}

const HASHTAG = /(^|\s)#[\p{L}\p{N}_]+/gu;

function hashtagsOf(value) {
  return [...String(value || "").matchAll(HASHTAG)].map((match) => match[0].trim());
}

/** An app's text with at most its number of hashtags, and within its length. */
export function fitCaption(app, value) {
  let body = text(value, 8000);
  const limit = CAPTION_LIMITS[app] || 2200;
  const allowed = HASHTAG_LIMITS[app] ?? 5;
  const tags = hashtagsOf(body);
  if (tags.length > allowed) {
    let kept = 0;
    body = body.replace(HASHTAG, (match) => {
      kept += 1;
      return kept <= allowed ? match : "";
    }).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  if (body.length > limit) {
    const cut = body.slice(0, limit - 1);
    const at = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
    body = `${cut.slice(0, at > limit * 0.6 ? at + 1 : cut.length).trim()}…`;
  }
  return body;
}

function cleanPoints(points) {
  return (Array.isArray(points) ? points : [])
    .map((point) => (typeof point === "string" ? { label: "", text: line(point, 48) } : { label: line(point?.label, 18), text: line(point?.text, 48) }))
    .filter((point) => point.text)
    .slice(0, 4);
}

function cleanSide(side) {
  return { title: line(side?.title, 32), note: line(side?.note, 56) };
}

/** The words on the picture, made safe (also used for the owner's own edits). */
export function cleanContent(raw = {}) {
  const headline = line(raw.headline, 70);
  const compare = raw.compare && cleanSide(raw.compare.left).title && cleanSide(raw.compare.right).title
    ? { left: cleanSide(raw.compare.left), right: cleanSide(raw.compare.right) } : null;
  const stat = raw.stat && line(raw.stat.value, 8) && line(raw.stat.label, 60) ? { value: line(raw.stat.value, 8), label: line(raw.stat.label, 60) } : null;
  const highlight = line(raw.highlight, 40);
  return {
    eyebrow: line(raw.eyebrow, 28),
    headline,
    highlight: highlight && headline.toLowerCase().includes(highlight.toLowerCase()) ? highlight : "",
    subline: line(raw.subline, 100),
    points: cleanPoints(raw.points),
    compare,
    stat,
    quote: line(raw.quote, 130),
    cta: line(raw.cta, 24),
    sticker: line(raw.sticker, 22),
    icon: ICON_NAMES.includes(String(raw.icon)) ? String(raw.icon) : "sparkles",
  };
}

/** Every app's text, within its rules. Google only for the business's own posts. */
export function cleanCaptions(raw = {}, kind = "brand") {
  const youtube = raw.youtube && typeof raw.youtube === "object" ? raw.youtube : { title: "", description: raw.youtube };
  return {
    instagram: fitCaption("instagram", raw.instagram),
    facebook: fitCaption("facebook", raw.facebook),
    linkedin: fitCaption("linkedin", raw.linkedin),
    x: fitCaption("x", raw.x),
    youtube: { title: line(youtube.title, 100), description: fitCaption("youtube", youtube.description) },
    google: kind === "brand" ? fitCaption("google", raw.google).replace(HASHTAG, "").trim() : "",
  };
}

/** The AI's answer, made safe. Null when it gave nothing usable. */
export function readContent(answer, { kind = "brand" } = {}) {
  if (!answer || typeof answer !== "object") return null;
  // The words may come at the top or (sometimes) inside "content".
  const raw = answer.content && typeof answer.content === "object" && !answer.headline ? { ...answer, ...answer.content } : answer;
  const content = cleanContent(raw);
  if (!content.headline) return null;
  const captions = cleanCaptions(raw.captions || {}, kind);
  if (!captions.instagram && !captions.facebook) return null;
  // Every app gets something: an empty one borrows a neighbour's words.
  const fallback = captions.facebook || captions.instagram;
  for (const app of ["instagram", "facebook", "linkedin", "x"]) if (!captions[app]) captions[app] = fitCaption(app, fallback);
  if (!captions.youtube.title) captions.youtube.title = content.headline;
  if (!captions.youtube.description) captions.youtube.description = fitCaption("youtube", fallback);
  return {
    content,
    captions,
    alt: line(raw.alt, 240) || content.headline,
    name: fileWords(raw.name) || fileWords(content.headline),
    layouts: (Array.isArray(raw.layouts) ? raw.layouts : []).filter((layout) => LAYOUTS[layout]),
    art: readArt(raw.designs),
    look: THEMES.includes(raw.look?.theme) ? raw.look.theme : "",
    picture: text(raw.picture, 600),
  };
}

/** The AI's design picks, made safe: known layouts, colours, logo spots and touches only. */
export function readArt(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter((item) => item && LAYOUTS[item.layout])
    .map((item) => ({
      layout: item.layout,
      theme: THEMES.includes(item.colours) ? item.colours : THEMES.includes(item.theme) ? item.theme : "",
      logoAt: LOGO_SPOTS.includes(item.logo) ? item.logo : "",
      decor: DECORS.includes(item.decor) ? item.decor : "",
    }))
    .slice(0, 6);
}

/** Plain words when the AI is busy: the post still gets made, from the idea itself. */
export function fallbackContent({ business, kind = "brand", idea = "", who = null }) {
  const topic = line(idea, 70) || line(business.profile?.themes?.[0], 70) || `Inside ${business.name}`;
  const headline = line(topic.charAt(0).toUpperCase() + topic.slice(1), 60);
  const city = business.profile?.city ? ` in ${business.profile.city}` : "";
  const tag = (value) => `#${String(value).replace(/[^\p{L}\p{N}]+/gu, "")}`;
  const tags = [tag(business.name), tag(business.typeLabel || "local"), ...(business.profile?.city ? [tag(business.profile.city)] : [])].filter((value) => value.length > 1);
  const by = kind !== "brand" && who ? who.name : business.name;
  const body = kind === "personal" ? `${headline}.\n\nA small moment from my week.` : `${headline}.\n\nFrom ${by}${kind === "brand" ? city : ""}.`;
  return {
    content: cleanContent({ eyebrow: kind === "personal" ? "" : business.typeLabel || "", headline, subline: kind === "brand" ? `${business.name}${city}` : "", cta: kind === "brand" ? "Save for later" : "", icon: "sparkles" }),
    captions: cleanCaptions({
      instagram: `${body}\n\n${tags.slice(0, 5).join(" ")}`,
      facebook: body,
      linkedin: body,
      x: `${headline} ${tags.slice(0, 1).join(" ")}`,
      youtube: { title: headline, description: body },
      google: kind === "brand" ? `${headline}. Visit ${business.name}${city}.` : "",
    }, kind),
    alt: headline,
    name: fileWords(headline),
    layouts: [],
    art: [],
    look: "",
    plain: true,
  };
}

// ---------------------------------------------------------------------------
// The file in Drive: the picture and, beside it, a .txt with the same name.

export function fileWords(value) {
  // No commas: the sheet's Media column splits names on them.
  return line(String(value ?? "").replace(/[\\/:*?"<>|#%{}$`=,;\n]+/g, " "), 60).replace(/\s+/g, " ").replace(/[.\s]+$/, "");
}

/** "2026-12-16 Ritika - 1 project beats 10 certificates" */
export function fileBase({ date, by, name }) {
  return `${date} ${fileWords(by) || "Post"} - ${fileWords(name) || "post"}`.slice(0, 120);
}

const TXT_SECTIONS = [
  ["instagram", "INSTAGRAM"], ["facebook", "FACEBOOK"], ["linkedin", "LINKEDIN"], ["x", "X"],
  ["youtubeTitle", "YOUTUBE TITLE"], ["youtube", "YOUTUBE DESCRIPTION"], ["google", "GOOGLE"], ["alt", "ALT TEXT"],
];

/** The .txt saved beside the picture: every app's text under a heading, easy to read and to edit. */
export function postText({ captions, alt = "", title = "", by = "", kind = "brand", media = "" }) {
  const values = { ...captions, youtubeTitle: captions.youtube?.title || "", youtube: captions.youtube?.description || "", alt };
  const head = [
    title,
    `${by}${kind ? ` · ${kind === "brand" ? "Brand" : kind === "niche" ? "Niche" : "Personal"}` : ""}`,
    media ? `Picture: ${media}` : "",
    "Pick the picture in the posting sheet's Media column and the text for that row's app fills in by itself. Edit the words below and the sheet uses the new ones.",
  ].filter(Boolean);
  const body = TXT_SECTIONS
    .filter(([key]) => values[key])
    .map(([key, heading]) => `===== ${heading} =====\n${values[key]}`);
  return `${head.join("\n")}\n\n${body.join("\n\n")}\n`;
}

/** Back from the .txt (after someone edited it in Drive). */
export function readPostText(value) {
  const found = {};
  const pattern = /^=====\s*([A-Z ]+?)\s*=====\s*$/gm;
  const marks = [...String(value || "").replace(/\r\n?/g, "\n").matchAll(pattern)];
  marks.forEach((mark, index) => {
    const start = mark.index + mark[0].length;
    const end = index + 1 < marks.length ? marks[index + 1].index : String(value).length;
    const section = TXT_SECTIONS.find(([, heading]) => heading === mark[1].trim());
    if (section) found[section[0]] = String(value).replace(/\r\n?/g, "\n").slice(start, end).trim();
  });
  if (!Object.keys(found).length) return null;
  return {
    captions: {
      instagram: found.instagram || "",
      facebook: found.facebook || "",
      linkedin: found.linkedin || "",
      x: found.x || "",
      youtube: { title: found.youtubeTitle || "", description: found.youtube || "" },
      google: found.google || "",
    },
    alt: found.alt || "",
  };
}

/** The text a sheet row on this app uses. */
export function captionForApp(captions, app) {
  if (!captions) return "";
  if (app === "youtube") return captions.youtube?.description || "";
  return captions[app] || captions.facebook || captions.instagram || "";
}

// ---------------------------------------------------------------------------
// Designs: the AI's four picks (all different), and every other design these
// words can have, for "Another", "More designs" and the layout gallery.

const KIND_ORDER = {
  brand: {
    photo: ["hero", "plate", "photo", "split", "menu", "banner", "magazine", "frame", "poster", "announce", "bigtype", "compare", "steps", "list", "stat", "quote"],
    text: ["poster", "announce", "bigtype", "compare", "steps", "list", "stat", "quote"],
  },
  niche: {
    photo: ["split", "hero", "frame", "photo", "banner", "menu", "notes", "announce", "bigtype", "compare", "list", "steps", "quote", "stat"],
    text: ["notes", "bigtype", "compare", "list", "steps", "announce", "quote", "stat"],
  },
  personal: { photo: ["personalPhoto", "personal"], text: ["personal"] },
};

// Points read as steps only when they're labelled like steps (a list of dishes never is).
const STEP_LABEL = /^(step|week|day|month|phase|part|stage|level)\b|^\d+$/i;

/** Whether a layout suits these words, this kind of post and the photo (or its lack). */
export function layoutFits(layout, { content, kind, hasPhoto = false, preferred = [] }) {
  const info = LAYOUTS[layout];
  if (!info || !info.kinds.includes(kind)) return false;
  if (info.photo && !hasPhoto) return false;
  const items = content.points.length;
  if (layout === "compare") return Boolean(content.compare);
  if (layout === "steps") return items >= 2 && items <= 4 && (preferred.includes("steps") || content.points.some((point) => STEP_LABEL.test(point.label)));
  if (layout === "list" || layout === "menu") return items >= 2;
  if (layout === "stat") return Boolean(content.stat);
  if (layout === "quote") return Boolean(content.quote);
  return true;
}

/** Which layouts fit these words and this kind of post, best first. */
export function layoutsFor({ content, kind, hasPhoto = false, preferred = [] }) {
  const order = KIND_ORDER[kind]?.[hasPhoto ? "photo" : "text"] || ["poster"];
  const allowed = order.filter((layout) => layoutFits(layout, { content, kind, hasPhoto, preferred }));
  const first = preferred.filter((layout) => allowed.includes(layout));
  return [...new Set([...first, ...allowed])];
}

/** Every layout of this kind for the gallery: whether it fits, and why not ("needs a photo"). */
export function galleryFor({ content, kind, hasPhoto = false }) {
  const order = KIND_ORDER[kind]?.photo || [];
  return order.map((layout) => {
    const fits = layoutFits(layout, { content, kind, hasPhoto, preferred: [layout] });
    let why = "";
    if (!fits) {
      if (LAYOUTS[layout].photo && !hasPhoto) why = "Needs a photo";
      else if (layout === "compare") why = "Needs two sides";
      else if (layout === "stat") why = "Needs a true number";
      else if (layout === "quote") why = "Needs a quote";
      else why = "Needs 2 or more points";
    }
    return { layout, label: LAYOUTS[layout].label, fits, why };
  });
}

function themesFor(kind, styleTheme, look) {
  if (kind === "personal") return ["light", "dark"];
  return [...new Set([styleTheme, look, "light", "brand", "dark", "accent"].filter((theme) => THEMES.includes(theme)))];
}

/** Where the logo goes and the background touch, for one design (varied by its place in the row). */
function lookFor(layout, index, house, wanted = {}) {
  const spots = LAYOUTS[layout]?.logo || [];
  const decors = house?.decors?.length ? house.decors : DECORS;
  return {
    logoAt: spots.includes(wanted.logoAt) ? wanted.logoAt : spots[index % Math.max(1, spots.length)] || "",
    decor: DECORS.includes(wanted.decor) ? wanted.decor : decors[index % decors.length],
    // The arrangement (which side the photo is on, where the words sit): each of four looks differs.
    variant: Number.isInteger(wanted.variant) && wanted.variant >= 0 && wanted.variant < 4 ? wanted.variant : index % 4,
  };
}

/**
 * The designs shown first: the AI art director's picks that fit (one per
 * layout), filled up from the layouts that fit best, each in other colours.
 * A saved style with its own layout or colours leads.
 */
export function directDesigns({ content, kind, style = null, hasPhoto = false, art = [], look = "", house = null, count = 4 }) {
  const fixed = style?.layout && style.layout !== "auto" ? style.layout : "";
  const wishes = [...(fixed ? [{ layout: fixed, theme: style.builtIn ? "" : style.theme }] : []), ...art];
  const layouts = layoutsFor({ content, kind, hasPhoto, preferred: wishes.map((item) => item.layout) });
  const themes = themesFor(kind, style?.theme, look);
  const picks = [];
  for (const wish of wishes) {
    if (picks.length >= count) break;
    if (layouts.includes(wish.layout) && !picks.some((item) => item.layout === wish.layout)) picks.push(wish);
  }
  for (const layout of layouts) {
    if (picks.length >= count) break;
    if (!picks.some((item) => item.layout === layout)) picks.push({ layout });
  }
  const used = [];
  return picks.map((wish, index) => {
    const free = themes.filter((theme) => !used.includes(theme));
    const theme = themes.includes(wish.theme) && (!used.includes(wish.theme) || !free.length) ? wish.theme : free[0] || themes[index % themes.length];
    used.push(theme);
    return { layout: wish.layout, theme, ...lookFor(wish.layout, index, house, wish) };
  });
}

/** Every design these words can have, in the order "Another" offers them. */
export function designChoices({ content, kind, style, hasPhoto = false, preferred = [], look = "", house = null }) {
  const fixed = style?.layout && style.layout !== "auto" ? [style.layout] : [];
  const layouts = layoutsFor({ content, kind, hasPhoto, preferred: [...fixed, ...preferred] });
  const themes = themesFor(kind, style?.theme, look);
  const choices = [];
  themes.forEach((theme, round) => layouts.forEach((layout, index) => choices.push({ layout, theme, ...lookFor(layout, index + round, house) })));
  return choices;
}

/** One layout in several looks (colours, logo place, touches) for the gallery. */
export function variationsOf({ layout, kind, style = null, look = "", house = null, count = 4 }) {
  const themes = themesFor(kind, style?.theme, look);
  const total = Math.min(count, kind === "personal" ? themes.length : count);
  // Four arrangements in four colours, then the same arrangements in other colours.
  return Array.from({ length: total }, (_, index) => ({ layout, theme: themes[(index + Math.floor(index / 4)) % themes.length], ...lookFor(layout, index, house) }));
}

/** The first choices, preferring different layouts. */
export function firstDesigns(choices, count = 3) {
  const picked = [];
  for (const choice of choices) {
    if (picked.length >= count) break;
    if (!picked.some((item) => item.layout === choice.layout)) picked.push(choice);
  }
  for (const choice of choices) {
    if (picked.length >= count) break;
    if (!picked.some((item) => item.layout === choice.layout && item.theme === choice.theme)) picked.push(choice);
  }
  return picked;
}

/** "Another design": the next choice not on screen. */
export function nextDesign(choices, shown = []) {
  const key = (choice) => `${choice.layout}/${choice.theme}/${choice.logoAt || ""}/${choice.variant || 0}`;
  const seen = new Set(shown.map(key));
  return choices.find((choice) => !seen.has(key(choice))) || null;
}

/**
 * What the server needs to draw one picture. Everything is checked on the
 * server again (cleanSpec): only the words, colours and choices, never markup.
 */
export function designSpec({ choice, kind, content, brand, person = null, series = null, signature = false, accentShift = 0, hasPhoto = false, house = null }) {
  return {
    v: 2,
    layout: choice.layout,
    theme: choice.theme,
    logoAt: choice.logoAt || LAYOUTS[choice.layout]?.logo?.[0] || "",
    decor: choice.decor || house?.decors?.[0] || "rings",
    variant: Number(choice.variant) || 0,
    radius: house?.radius || "soft",
    stickerShape: house?.sticker || "circle",
    kind,
    branding: brandingFor(kind),
    content,
    brand,
    person: person ? { name: line(person.name, 40), role: line(person.role, 40) } : null,
    series: series?.name ? { name: line(series.name, 28), number: Number(series.number) || 1 } : null,
    signature: Boolean(signature),
    accentShift: Number(accentShift) || 0,
    photo: Boolean(hasPhoto),
  };
}

/** A design's spec in another look (layout, colours, logo place, touch), the words kept. */
export function restyle(spec, choice) {
  return {
    ...spec,
    layout: choice.layout,
    theme: choice.theme,
    logoAt: choice.logoAt || LAYOUTS[choice.layout]?.logo?.[0] || "",
    decor: choice.decor || spec.decor,
    variant: Number(choice.variant) || 0,
    photo: Boolean(spec.photo || LAYOUTS[choice.layout]?.photo),
  };
}

export { houseStyle };

// ---------------------------------------------------------------------------
// Ideas for a person or the business

export function ideasPrompt({ business, skill, who = null, kind = "brand", skip = [] }) {
  const person = who && kind !== "brand" ? who : null;
  return [
    `Suggest 3 post ideas for ${person ? `${person.name}${person.role ? ` (${person.role})` : ""}` : business.name}.`,
    KIND_RULES[kind] || KIND_RULES.brand,
    "",
    skill,
    person?.skill ? `\n## ${person.name}\n${text(person.skill, 1200)}` : "",
    skip.length ? `\nDon't suggest these again:\n${skip.slice(0, 12).map((item) => `- ${item}`).join("\n")}` : "",
    "",
    "Each idea is specific and easy to make today (a tip, a moment, a before/after, a common mistake, a question people ask). Never invent prices, offers, results or experience.",
    'Answer as JSON: {"ideas":[{"title":"5-8 words","why":"one short sentence on why people will like it"}]}',
  ].filter((item) => item !== "").join("\n");
}

export function readIdeas(raw) {
  return (Array.isArray(raw?.ideas) ? raw.ideas : [])
    .map((idea, index) => ({ id: `idea-${index}-${Date.now().toString(36)}`, title: line(idea?.title, 80), why: line(idea?.why, 160) }))
    .filter((idea) => idea.title)
    .slice(0, 3);
}

export function fallbackIdeas({ business, kind = "brand", topics = [], skip = [] }) {
  const pool = kind === "personal"
    ? ["A small win from this week", "Something I learned the hard way", "What a normal day looks like", "A thank-you to someone who helped me"]
    : [...topics, ...(business.profile?.themes || []), ...(business.profile?.offerings || []).map((item) => `Spotlight: ${item}`)];
  const seen = new Set(skip.map((item) => item.toLowerCase()));
  return pool.filter((item) => item && !seen.has(item.toLowerCase())).slice(0, 3)
    .map((title, index) => ({ id: `plain-${index}`, title: line(title, 80), why: kind === "personal" ? "Real moments build trust." : "It's what your audience comes to you for." }));
}
