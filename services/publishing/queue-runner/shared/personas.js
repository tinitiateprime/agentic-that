// Personas: one person or brand the workspace posts as. Each persona has a
// "skill" (who they are and how they write), the accounts it posts from, how
// often it posts on each app, and a schedule of posts. People only change a
// post's date, time and app; everything else is filled in.
//
// This file is shared by the website (which keeps personas and turns their rows
// into scheduled posts) and the Companion (which keeps each persona's Excel
// sheet and writes posts with the person's own ChatGPT, Claude or Gemini).

import { videoFit } from "./video-limits.js";

export const PERSONA_APPS = ["linkedin", "x", "facebook", "instagram", "youtube", "reddit"];
/** Apps a post made of text alone can go to. The others need a photo or video. */
export const TEXT_APPS = ["linkedin", "x", "facebook"];
/** Apps the AI plans and writes posts for. Instagram and YouTube posts get a picture made for them. */
export const PLANNABLE_APPS = ["linkedin", "x", "facebook", "instagram", "youtube"];
/** Apps that can't post text alone (a YouTube picture becomes a Community post). */
export const NEEDS_PICTURE_APPS = ["instagram", "youtube"];
/** Apps whose planned posts get a picture unless the person turns it off (X reads well as text). */
export const DEFAULT_PICTURE_APPS = ["instagram", "youtube", "facebook", "linkedin"];
/** The issue a row has while its picture is being made. */
export const PICTURE_WAITING = "Making its picture";
export const APP_LABELS = { linkedin: "LinkedIn", x: "X", facebook: "Facebook", instagram: "Instagram", youtube: "YouTube", reddit: "Reddit" };
export const APP_TEXT_LIMITS = { instagram: 2200, x: 280, linkedin: 3000, facebook: 63206, youtube: 5000, reddit: 40000 };

/** A post due within this long after its time still goes out; later it is "Missed". */
export const MISSED_AFTER_MS = 2 * 60 * 60 * 1000;
/** At most this many posts per app per day for one persona. */
export const DAILY_LIMIT_PER_APP = 2;
/** Two posts on the same app closer than this are double-booked. */
export const MIN_GAP_MINUTES = 60;
/** Planned times move by up to this many minutes either way, so posts don't land on the same minute every day. */
export const JITTER_MINUTES = 7;
/** New personas hold their posts this long, so the first week can be checked. */
export const FIRST_WEEK_HOLD_MS = 7 * 24 * 60 * 60 * 1000;
/** The schedule is kept filled this many days ahead. */
export const FILL_DAYS = 7;
export const MAX_ROWS_PER_PERSONA = 400;
export const MAX_SKILL_CHARS = 12_000;

const APP_ALIASES = {
  linkedin: "linkedin", "linked in": "linkedin", li: "linkedin",
  x: "x", twitter: "x", "x (twitter)": "x", tweet: "x", "x/twitter": "x",
  facebook: "facebook", fb: "facebook",
  instagram: "instagram", insta: "instagram", ig: "instagram",
  youtube: "youtube", yt: "youtube",
  reddit: "reddit",
};

/** The app a person typed or picked, or "" when it isn't one. */
export function parseApp(value) {
  const key = String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return APP_ALIASES[key] || "";
}

export function appLabel(app) {
  return APP_LABELS[app] || app;
}

// ---------------------------------------------------------------------------
// Names and files

/** A name that is safe as a Windows, macOS and Linux file or folder name. */
export function safeFileName(value) {
  const cleaned = String(value ?? "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 80);
  if (!cleaned || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned)) return "Persona";
  return cleaned;
}

/** The folder and files a persona gets on the computer, all named after it. */
export function personaFileNames(name) {
  const base = safeFileName(name);
  return {
    folder: base,
    skill: `${base}.skill.md`,
    sheet: `${base} - Schedule.xlsx`,
    readme: "How this works.txt",
  };
}

// ---------------------------------------------------------------------------
// Dates, times and time zones. A row's date and time are in the persona's time
// zone ("2026-12-05", "09:30"); posts are scheduled at the matching UTC moment.

export function validTimeZone(value) {
  const zone = String(value ?? "").trim();
  if (!zone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return "UTC";
  }
}

const zoneFormatters = new Map();
function zoneFormatter(timeZone) {
  if (!zoneFormatters.has(timeZone)) {
    zoneFormatters.set(timeZone, new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short",
    }));
  }
  return zoneFormatters.get(timeZone);
}

function zoneParts(timestamp, timeZone) {
  const parts = Object.fromEntries(zoneFormatter(timeZone).formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second),
    weekday: parts.weekday,
  };
}

function zoneOffsetMs(timestamp, timeZone) {
  const parts = zoneParts(timestamp, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(timestamp / 1000) * 1000;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

export function isDate(value) {
  const match = DATE_PATTERN.exec(String(value ?? ""));
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isTime(value) {
  const match = TIME_PATTERN.exec(String(value ?? ""));
  return Boolean(match) && Number(match[1]) < 24 && Number(match[2]) < 60;
}

/** The UTC moment of a date and time in a time zone, as an ISO string. */
export function zonedToUtcIso(date, time, timeZone) {
  if (!isDate(date) || !isTime(time)) throw new Error("A date (YYYY-MM-DD) and time (HH:MM) are needed.");
  const zone = validTimeZone(timeZone);
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const first = wall - zoneOffsetMs(wall, zone);
  const second = wall - zoneOffsetMs(first, zone);
  return new Date(second).toISOString();
}

/** The date and time a UTC moment shows in a time zone. */
export function utcToZoned(value, timeZone) {
  const timestamp = typeof value === "number" ? value : Date.parse(value);
  const parts = zoneParts(timestamp, validTimeZone(timeZone));
  const pad = (number) => String(number).padStart(2, "0");
  return {
    date: `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`,
    time: `${pad(parts.hour)}:${pad(parts.minute)}`,
    weekday: parts.weekday,
  };
}

export function addDays(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday, for a YYYY-MM-DD date. */
export function weekdayOf(date) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function minutesOf(time) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

function timeOf(minutes) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(minutes)));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthNumber = (name) => MONTH_NAMES.findIndex((month) => name.startsWith(month.toLowerCase())) + 1;

/**
 * A date someone typed or Excel stored, as YYYY-MM-DD, or "" when it can't be
 * read. Numbers are Excel's day serials. Typed dates are day first
 * (05-12-2026 is 5 December), apart from a year first (2026-12-05).
 */
export function parseSheetDate(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value < 1 || value > 2_958_465) return "";
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000).toISOString().slice(0, 10);
  }
  const text = String(value ?? "").trim().toLowerCase().replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*[,.]?\s+/, "");
  if (!text) return "";
  const pad = (number) => String(number).padStart(2, "0");
  const build = (year, month, day) => {
    const fullYear = year < 100 ? 2000 + year : year;
    const date = `${fullYear}-${pad(month)}-${pad(day)}`;
    return isDate(date) ? date : "";
  };
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (match) return build(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(text);
  if (match) return build(Number(match[3]), Number(match[2]), Number(match[1]));
  match = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})[,\s-]+(\d{2}|\d{4})$/.exec(text);
  if (match && monthNumber(match[2])) return build(Number(match[3]), monthNumber(match[2]), Number(match[1]));
  match = /^([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{2}|\d{4})$/.exec(text);
  if (match && monthNumber(match[1])) return build(Number(match[3]), monthNumber(match[1]), Number(match[2]));
  return "";
}

/** A time someone typed or Excel stored, as HH:MM (24-hour), or "" when it can't be read. */
export function parseSheetTime(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value < 0) return "";
    const minutes = Math.round((value - Math.floor(value)) * 1440) % 1440;
    return timeOf(minutes);
  }
  const text = String(value ?? "").trim().toLowerCase().replace(/\s+/g, "").replace(/\./g, ":");
  if (!text) return "";
  const match = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?(am|pm|a|p)?$/.exec(text);
  if (!match) return "";
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const half = match[3];
  if (minute > 59) return "";
  if (half) {
    if (hour < 1 || hour > 12) return "";
    if (half.startsWith("p") && hour !== 12) hour += 12;
    if (half.startsWith("a") && hour === 12) hour = 0;
  } else if (match[2] === undefined) {
    return "";
  }
  if (hour > 23) return "";
  return timeOf(hour * 60 + minute);
}

/** Excel's day serial for a YYYY-MM-DD date. */
export function excelDateSerial(date) {
  const [year, month, day] = date.split("-").map(Number);
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

/** Excel's fraction of a day for an HH:MM time. */
export function excelTimeFraction(time) {
  return minutesOf(time) / 1440;
}

export function displayDate(date) {
  if (!isDate(date)) return "";
  const [year, month, day] = date.split("-").map(Number);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekdayOf(date)];
  return `${weekday} ${String(day).padStart(2, "0")} ${MONTH_NAMES[month - 1]} ${year}`;
}

export function displayTime(time) {
  if (!isTime(time)) return "";
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

// ---------------------------------------------------------------------------
// How often a persona posts

/** Which weekdays (0 = Sunday) to post on, for a number of posts a week. */
const WEEK_PATTERNS = {
  1: [3],
  2: [2, 4],
  3: [1, 3, 5],
  4: [1, 2, 4, 5],
  5: [1, 2, 3, 4, 5],
  6: [1, 2, 3, 4, 5, 6],
  7: [0, 1, 2, 3, 4, 5, 6],
};

export const DEFAULT_CADENCE = {
  linkedin: { perWeek: 5, times: ["09:30"] },
  x: { perWeek: 5, times: ["18:30"] },
  facebook: { perWeek: 3, times: ["13:00"] },
};

/** A cadence with only known apps, sensible counts (0–14 a week) and valid times. */
export function normalizeCadence(value) {
  const cadence = {};
  for (const app of PERSONA_APPS) {
    const entry = value?.[app];
    if (!entry) continue;
    const perWeek = Math.max(0, Math.min(14, Math.round(Number(entry.perWeek) || 0)));
    const times = (Array.isArray(entry.times) ? entry.times : [entry.times])
      .map((time) => (isTime(time) ? time : parseSheetTime(time)))
      .filter(Boolean)
      .slice(0, 2);
    if (!perWeek) continue;
    cadence[app] = { perWeek, times: times.length ? times : ["10:00"] };
  }
  return cadence;
}

/** The weekdays and times (in order) one app posts on, for its posts a week. */
function weeklySlots(entry) {
  const first = WEEK_PATTERNS[Math.min(7, entry.perWeek)] || [];
  const second = entry.perWeek > 7 ? WEEK_PATTERNS[entry.perWeek - 7] || [] : [];
  const times = entry.times.length > 1 ? entry.times : [entry.times[0], timeOf(minutesOf(entry.times[0]) + 8 * 60)];
  return [
    ...first.map((weekday) => ({ weekday, time: times[0] })),
    ...second.map((weekday) => ({ weekday, time: times[1] })),
  ];
}

/**
 * The posting slots missing from the next `days` days: each app's planned
 * days and times, minus days that already have a post on that app. Times move
 * by up to JITTER_MINUTES so posts don't land on the same minute every day.
 * Slots less than 30 minutes away are skipped.
 */
/**
 * @param {{ cadence: Record<string, { perWeek: number, times: string[] }>, timeZone: string,
 *   rows?: Array<{ app: string, date: string, deleted?: boolean }>, now?: number, days?: number, random?: () => number }} options
 * @returns {Array<{ app: string, date: string, time: string }>}
 */
export function planSlots({ cadence, timeZone, rows = [], now = Date.now(), days = FILL_DAYS, random = Math.random }) {
  const zone = validTimeZone(timeZone);
  const today = utcToZoned(now, zone).date;
  const taken = new Set(rows.filter((row) => !row.deleted).map((row) => `${row.app}|${row.date}`));
  const slots = [];
  for (const [app, entry] of Object.entries(normalizeCadence(cadence))) {
    const weekly = weeklySlots(entry);
    for (let offset = 0; offset < days; offset += 1) {
      const date = addDays(today, offset);
      const weekday = weekdayOf(date);
      const planned = weekly.filter((slot) => slot.weekday === weekday);
      if (!planned.length || taken.has(`${app}|${date}`)) continue;
      for (const slot of planned) {
        const jitter = Math.round((random() * 2 - 1) * JITTER_MINUTES);
        const time = timeOf(minutesOf(slot.time) + jitter);
        if (Date.parse(zonedToUtcIso(date, time, zone)) < now + 30 * 60_000) continue;
        slots.push({ app, date, time });
      }
    }
  }
  return slots.sort((left, right) => `${left.date} ${left.time} ${left.app}`.localeCompare(`${right.date} ${right.time} ${right.app}`));
}

// ---------------------------------------------------------------------------
// Checking rows before they are scheduled

/**
 * Problems that stop a row being scheduled, by row id: a time that has passed,
 * an app the persona has no account on, a double-booked time, too many posts on
 * one day, text that's too long, or an app that needs a photo or video.
 * `rows` are the persona's rows; `linkedApps` the apps it has accounts on.
 */
/**
 * @param {Array<{ id: string, date: string, time: string, app: string, text?: string, hold?: boolean, deleted?: boolean,
 *   media?: { kind?: string, durationSeconds?: number, size?: number } | null, pictureMode?: string | null }>} rows
 * @param {{ linkedApps?: string[], timeZone?: string, now?: number, scheduledRowIds?: Set<string> }} [options]
 * @returns {Map<string, string>}
 */
export function checkRows(rows, { linkedApps = [], timeZone, now = Date.now(), scheduledRowIds = new Set() } = {}) {
  const zone = validTimeZone(timeZone);
  const linked = new Set(linkedApps);
  const issues = new Map();
  const live = rows.filter((row) => !row.deleted && isDate(row.date) && isTime(row.time) && PERSONA_APPS.includes(row.app));
  const sorted = [...live].sort((left, right) => `${left.date} ${left.time}`.localeCompare(`${right.date} ${right.time}`));
  const lastOnApp = new Map();
  const perDay = new Map();
  for (const row of rows) {
    if (row.deleted) continue;
    if (!isDate(row.date)) issues.set(row.id, "Date not readable");
    else if (!isTime(row.time)) issues.set(row.id, "Time not readable");
    else if (!PERSONA_APPS.includes(row.app)) issues.set(row.id, "Pick an app");
  }
  for (const row of sorted) {
    if (issues.has(row.id)) continue;
    const at = Date.parse(zonedToUtcIso(row.date, row.time, zone));
    // Held rows don't use up the day's posts or block other times.
    const counts = !row.hold;
    if (!scheduledRowIds.has(row.id) && at <= now + 2 * 60_000) {
      issues.set(row.id, "Time has passed");
      continue;
    }
    if (!linked.has(row.app)) {
      issues.set(row.id, `No ${appLabel(row.app)} account yet`);
      continue;
    }
    // A picture is on its way (a card or an AI picture): the post waits for it.
    if ((row.pictureMode === "card" || row.pictureMode === "ai") && !row.media) {
      issues.set(row.id, PICTURE_WAITING);
      continue;
    }
    if (NEEDS_PICTURE_APPS.includes(row.app) && !row.media) {
      issues.set(row.id, `${appLabel(row.app)} needs a picture or video`);
      continue;
    }
    if (row.media?.kind === "video") {
      const fit = videoFit(row.app, { durationSeconds: row.media.durationSeconds || 0, sizeBytes: row.media.size || 0 });
      if (fit.status === "blocked") {
        issues.set(row.id, fit.message.replace(/\.$/, ""));
        continue;
      }
    }
    if (row.text && row.text.length > APP_TEXT_LIMITS[row.app]) {
      issues.set(row.id, `Too long for ${appLabel(row.app)} (${row.text.length}/${APP_TEXT_LIMITS[row.app]})`);
      continue;
    }
    if (!counts) continue;
    const dayKey = `${row.app}|${row.date}`;
    const dayCount = (perDay.get(dayKey) || 0) + 1;
    if (dayCount > DAILY_LIMIT_PER_APP) {
      issues.set(row.id, `More than ${DAILY_LIMIT_PER_APP} ${appLabel(row.app)} posts this day`);
      continue;
    }
    const last = lastOnApp.get(row.app);
    if (last !== undefined && at - last < MIN_GAP_MINUTES * 60_000) {
      issues.set(row.id, `Within ${MIN_GAP_MINUTES} min of another ${appLabel(row.app)} post`);
      continue;
    }
    perDay.set(dayKey, dayCount);
    lastOnApp.set(row.app, at);
  }
  return issues;
}

// ---------------------------------------------------------------------------
// The persona's skill (its "brain"), written from a few answers

export const SKILL_QUESTIONS = [
  { key: "about", label: "Who is this persona?", placeholder: "A placement coach who has helped 500+ freshers get their first job" },
  { key: "audience", label: "Who are the posts for?", placeholder: "College students, freshers and people switching careers in India" },
  { key: "topics", label: "What do the posts talk about?", placeholder: "Resumes; interviews; job openings; LinkedIn tips; salary talks (one per line, or separated by ;)" },
  { key: "voice", label: "How does the persona sound?", placeholder: "Friendly elder brother: simple English, practical, encouraging" },
  { key: "avoid", label: "What must it never say or do?", placeholder: "Never promise jobs, never ask for money, no fake salary numbers" },
];

const clean = (value, limit) => String(value ?? "").replace(/\r/g, "").trim().slice(0, limit);

/** The persona's skill.md, from its name and the answers to SKILL_QUESTIONS. */
export function skillFromAnswers(name, answers = {}) {
  const line = (key, fallback) => clean(answers[key], 2000) || fallback;
  // Topics given as "a; b; c" or one per line read best as a list.
  const list = (key, fallback) => {
    const items = clean(answers[key], 2000).split(/\s*(?:;|\n)\s*/).map((item) => item.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);
    return items.length > 1 ? items.map((item) => `- ${item}`).join("\n") : line(key, fallback);
  };
  return [
    `# ${clean(name, 80) || "Persona"}`,
    "",
    "This file is the persona's brain. The AI reads it before writing every post.",
    "Edit it any time; the next posts follow it.",
    "",
    "## Who I am",
    line("about", "Describe who this persona is."),
    "",
    "## Who I write for",
    line("audience", "Describe the people who read these posts."),
    "",
    "## What I post about",
    list("topics", "List the topics, one per line."),
    "",
    "## How I sound",
    line("voice", "Describe the tone: simple, friendly, professional…"),
    "",
    "## Never",
    line("avoid", "List what the persona must never say or do."),
    "- Never invent facts, numbers, company names, dates, links or phone numbers.",
    "- Never repeat a post that was already published.",
    "",
    "## Post mix",
    "- Mostly useful tips people can act on today.",
    "- Sometimes a short story, a question to the readers, or a myth vs fact.",
    "- End most posts with a question or a simple next step.",
    "",
  ].join("\n");
}

export const PERSONA_PRESETS = [
  {
    id: "jobs-placements",
    label: "Jobs & placements coach",
    name: "Placement Coach",
    answers: {
      about: "A placement and career coach who helps students and job seekers in India get hired: from the first resume to the offer letter. Has seen how recruiters and campus placements really work.",
      audience: "College students, final-year students, freshers looking for their first job, and people with 1–5 years of experience who want a better job or a career switch. Mostly in India.",
      topics: [
        "Resume and CV tips (one-page resumes, ATS keywords, projects that impress)",
        "Interview preparation (HR rounds, technical rounds, \"tell me about yourself\", common mistakes)",
        "Campus placements and off-campus hiring (how drives work, what companies look for)",
        "Using LinkedIn and Naukri to get noticed by recruiters, and cold messages that get replies",
        "Aptitude, group discussions, coding rounds and how to practise for them",
        "Salary negotiation, offer letters, notice periods and switching jobs",
        "Skills in demand and how to learn them for free",
        "Confidence, rejection and staying consistent during the job search",
      ].join("\n"),
      voice: "Friendly, practical and encouraging, like a senior who has been there. Simple English that a fresher understands; short sentences; real steps, not motivation quotes. Hinglish words are fine on X when natural.",
      avoid: "Never promise or guarantee a job or a placement. Never ask for money, fees or personal documents. Never share fake job openings, fake salary numbers or company names that aren't real. No negativity about colleges or companies. No politics or religion.",
    },
    cadence: {
      linkedin: { perWeek: 5, times: ["09:30"] },
      x: { perWeek: 7, times: ["18:30"] },
      facebook: { perWeek: 3, times: ["13:00"] },
    },
  },
];

// ---------------------------------------------------------------------------
// Asking the AI for a week of posts: one idea per day, written for each app.

const APP_WRITING = {
  linkedin: "LinkedIn: 120–220 words, a strong first line, short paragraphs, professional but warm, 3–5 hashtags at the end.",
  x: "X: under 260 characters including hashtags, punchy, at most 2 hashtags.",
  facebook: "Facebook: 60–150 words, conversational, ask a question at the end, at most 3 hashtags.",
  instagram: "Instagram: a caption of 80–150 words with 8–12 hashtags at the end.",
  youtube: "YouTube: the video's title on the first line (under 90 characters), then a blank line, then a description of 80–150 words with 3–5 hashtags at the end.",
  reddit: "Reddit: a title line, then a helpful post with no hashtags.",
};
/** A planned YouTube post has a picture, not a video: it's a Community post. */
const COMMUNITY_WRITING = "YouTube: a Community post (it goes with a picture) of 40–100 words for the channel's followers, ending with a question, 2–3 hashtags.";
const CARD_WRITING = "CARD: the words printed on the post's picture: a short, punchy headline (at most 8 words) on the first line, then 2 or 3 very short points (at most 7 words each), one per line. No hashtags, no emojis, no full sentences.";
/** What makes posts read like a real person wrote them. */
const HUMAN_RULES = [
  "- Sound like a real person who does this every day, not a brand or an AI: specific everyday details, plain words, short and long sentences mixed, a little personality.",
  "- Vary how posts start: a small story, a blunt opinion, a mistake people make, a quick tip. Don't open every post with a question or with \"Are you…\".",
  "- Never use AI-sounding phrases such as \"in today's fast-paced world\", \"game-changer\", \"unlock\", \"elevate\", \"delve\", \"journey\", \"let's dive in\", \"here's the thing\", \"it's not about X, it's about Y\".",
  "- No em dashes. Emojis only where a person would use one (at most 2, none on LinkedIn unless it fits).",
];

/**
 * The prompt for a batch of posts. `ideas` is a list of { key, apps } — one
 * idea each, written once per app it goes to. `recent` are the persona's
 * latest posts, so nothing is repeated.
 *
 * @param {{ name: string, skill: string, ideas: Array<{ apps: string[] }>, recent?: string[], today?: string }} input
 * @returns {string}
 */
export function personaPostsPrompt({ name, skill, ideas, recent = [], today }) {
  const apps = [...new Set(ideas.flatMap((idea) => idea.apps))];
  const writing = { ...APP_WRITING, youtube: COMMUNITY_WRITING };
  const lines = [
    `You write social media posts as "${clean(name, 80)}". Follow this persona exactly:`,
    "",
    "<persona>",
    clean(skill, MAX_SKILL_CHARS),
    "</persona>",
    "",
    today ? `Today is ${today}.` : "",
    `Write ${ideas.length} different post ideas. Each idea is written once for each app listed with it, adapted to that app:`,
    ...apps.map((app) => `- ${writing[app] || appLabel(app)}`),
    ...(ideas.some((idea) => idea.card) ? [`- ${CARD_WRITING}`] : []),
    "",
    "Rules:",
    "- Each idea must be clearly different from the others and from the recent posts below.",
    ...HUMAN_RULES,
    "- Plain text only: no markdown, no bold, no headings, no links, no placeholders like [Company].",
    "- Never invent facts, numbers, company names, dates or job openings.",
  ];
  const recentPosts = recent.map((post) => clean(post, 280).replace(/\s+/g, " ")).filter(Boolean).slice(0, 30);
  if (recentPosts.length) lines.push("", "Recent posts (don't repeat these ideas):", ...recentPosts.map((post) => `• ${post}`));
  lines.push("", "Answer in exactly this format and nothing else:", "");
  ideas.forEach((idea, index) => {
    lines.push(`[IDEA ${index + 1}]`);
    for (const app of idea.apps) lines.push(`[${app.toUpperCase()}]`, `<the ${appLabel(app)} post>`);
    if (idea.card) lines.push("[CARD]", "<the words for the picture>");
    lines.push("");
  });
  lines.push("[END]");
  return lines.filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n");
}

function tidyPost(text) {
  return String(text ?? "")
    .replace(/\r/g, "")
    .replace(/^\s*["“]|["”]\s*$/g, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The posts in the AI's answer: for each idea (in order), its text per app.
 * Ideas missing from the answer are left out; apps not asked for are ignored.
 */
/**
 * @param {string} answer
 * @param {Array<{ apps: string[], card?: boolean }>} ideas
 * @returns {Array<Record<string, string>>}
 */
export function parsePersonaPosts(answer, ideas) {
  const text = String(answer ?? "").replace(/\r/g, "");
  const markers = [...text.matchAll(/^[ \t>*_`]*\[\s*(IDEA\s*(\d+)|LINKEDIN|X|TWITTER|FACEBOOK|INSTAGRAM|YOUTUBE|REDDIT|CARD|END)\s*\][ \t*_`]*$/gim)];
  const results = ideas.map(() => ({}));
  let ideaIndex = -1;
  markers.forEach((marker, position) => {
    const label = marker[1].toUpperCase().replace(/\s+/g, " ");
    if (label.startsWith("IDEA")) {
      ideaIndex = Number(marker[2]) - 1;
      return;
    }
    if (label === "END" || ideaIndex < 0 || ideaIndex >= ideas.length) return;
    const app = label === "TWITTER" ? "x" : label.toLowerCase();
    if (app === "card" ? !ideas[ideaIndex].card : !ideas[ideaIndex].apps.includes(app)) return;
    const start = marker.index + marker[0].length;
    const end = markers[position + 1]?.index ?? text.length;
    const post = tidyPost(text.slice(start, end));
    if (!post || /^<the .*>$/i.test(post)) return;
    results[ideaIndex][app] = app === "card"
      ? post.split("\n").map((line) => line.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, "").trim()).filter(Boolean).slice(0, 4).join("\n").slice(0, 240)
      : post.slice(0, APP_TEXT_LIMITS[app]);
  });
  return results;
}

/** Slots grouped into ideas: posts on the same day share one idea across apps. */
/**
 * @param {Array<{ app: string, date: string, time: string }>} slots
 * @param {string[]} [pictureApps] apps whose posts get a picture card: those ideas also get the card's words
 * @returns {Array<{ key: string, date: string, apps: string[], card: boolean, slots: Array<{ app: string, date: string, time: string }> }>}
 */
export function ideasForSlots(slots, pictureApps = DEFAULT_PICTURE_APPS) {
  const byDate = new Map();
  for (const slot of slots) {
    if (!byDate.has(slot.date)) byDate.set(slot.date, []);
    byDate.get(slot.date).push(slot);
  }
  const ideas = [];
  for (const [date, daySlots] of byDate) {
    // Two posts on one app the same day need two ideas.
    const rounds = [];
    for (const slot of daySlots) {
      let round = rounds.find((item) => !item.apps.includes(slot.app));
      if (!round) rounds.push(round = { key: `${date}#${rounds.length + 1}`, date, apps: [], card: false, slots: [] });
      round.apps.push(slot.app);
      if (pictureApps.includes(slot.app)) round.card = true;
      round.slots.push(slot);
    }
    ideas.push(...rounds);
  }
  return ideas;
}

// ---------------------------------------------------------------------------
// Row status, as people see it in the sheet and the app

/**
 * The words in a row's Status cell. `upload` is the scheduled post, when one
 * exists; `issue` is what stops the row being scheduled.
 */
/**
 * @param {{ hold?: boolean, text?: string }} row
 * @param {{ upload?: { status?: string, failureReason?: string | null, statusDetail?: string } | null, issue?: string, writing?: boolean }} [options]
 */
export function rowStatus(row, { upload = null, issue = "", writing = false } = {}) {
  if (upload) {
    if (upload.status === "posted") return "Posted";
    if (upload.status === "processing") return "Posting now";
    if (upload.status === "failed") {
      const reason = String(upload.failureReason || "").trim();
      if (/^missed/i.test(reason)) return "Missed: computer was off";
      return `Failed: ${reason || "see Publishing"}`.slice(0, 200);
    }
    if (row.hold) return "Hold";
    return upload.statusDetail === "waiting_for_companion" ? "Scheduled (Companion offline)" : "Scheduled";
  }
  if (row.hold) return "Hold";
  if (issue === PICTURE_WAITING) return `${PICTURE_WAITING}…`;
  if (issue) return `⚠ ${issue}`;
  if (!row.text) return writing ? "Writing…" : "Waiting for AI";
  return "Scheduling…";
}

/** True when the Status cell asks to hold the post. */
export function statusAsksHold(value) {
  return /\bhold\b/i.test(String(value ?? ""));
}

// ---------------------------------------------------------------------------
// Photos and videos dropped into a persona's media folder

export const PHOTO_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
export const VIDEO_EXTENSIONS = [".mp4", ".mov", ".m4v", ".webm"];
const MIME_TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".mp4": "video/mp4", ".mov": "video/quicktime", ".m4v": "video/x-m4v", ".webm": "video/webm" };
/** Where a dropped or uploaded file is posted: a photo on Instagram and Facebook, a video also on YouTube (a Reel on Instagram). */
export const MEDIA_APPS = { photo: ["instagram", "facebook"], video: ["instagram", "youtube", "facebook"] };
/** Apps a media post's text is also written for, so its app can be changed later. */
export const MEDIA_VERSION_APPS = { photo: ["instagram", "facebook", "linkedin", "x"], video: ["instagram", "youtube", "facebook", "linkedin", "x"] };
const MEDIA_TIMES = { instagram: "19:00", youtube: "17:00", facebook: "13:00", linkedin: "09:30", x: "18:30" };
/** A dropped file is planned within this many days. */
const MEDIA_PLAN_DAYS = 30;

function extensionOf(fileName) {
  const match = /\.[^./\\]+$/.exec(String(fileName ?? "").toLowerCase());
  return match ? match[0] : "";
}

/** "photo", "video", or "" for a file that isn't one the apps take. */
export function mediaKindOf(fileName) {
  const extension = extensionOf(fileName);
  if (PHOTO_EXTENSIONS.includes(extension)) return "photo";
  if (VIDEO_EXTENSIONS.includes(extension)) return "video";
  return "";
}

export function mediaMimeType(fileName) {
  return MIME_TYPES[extensionOf(fileName)] || "";
}

/**
 * The next free time on each app for a dropped photo or video: the app's
 * planned time (or a good default), on the first day from today that has no
 * post on that app and wasn't cleared, at least an hour away.
 *
 * @param {{ apps: string[], cadence?: Record<string, { perWeek: number, times: string[] }>, timeZone: string,
 *   rows?: Array<{ app: string, date: string, deleted?: boolean }>, skips?: string[], now?: number, random?: () => number }} options
 * @returns {Array<{ app: string, date: string, time: string }>}
 */
export function planMediaSlots({ apps, cadence = {}, timeZone, rows = [], skips = [], now = Date.now(), random = Math.random }) {
  const zone = validTimeZone(timeZone);
  const today = utcToZoned(now, zone).date;
  const taken = new Set([...rows.filter((row) => !row.deleted).map((row) => `${row.app}|${row.date}`), ...skips]);
  const slots = [];
  for (const app of apps) {
    const planned = normalizeCadence(cadence)[app]?.times?.[0] || MEDIA_TIMES[app] || "12:00";
    for (let offset = 0; offset < MEDIA_PLAN_DAYS; offset += 1) {
      const date = addDays(today, offset);
      if (taken.has(`${app}|${date}`)) continue;
      const time = timeOf(minutesOf(planned) + Math.round((random() * 2 - 1) * JITTER_MINUTES));
      if (Date.parse(zonedToUtcIso(date, time, zone)) < now + 60 * 60_000) continue;
      slots.push({ app, date, time });
      taken.add(`${app}|${date}`);
      break;
    }
  }
  return slots;
}

/** A YouTube post's text is its title on the first line, then the description. */
export function youtubeParts(text) {
  const lines = String(text ?? "").replace(/\r/g, "").trim().split("\n");
  const title = (lines.shift() || "").replace(/^title\s*:\s*/i, "").trim().slice(0, 100);
  const description = lines.join("\n").trim().replace(/^description\s*:\s*/i, "").trim();
  return { title, description: description || title };
}

/**
 * The prompt for one dropped photo or video: its post written for each app.
 *
 * @param {{ name: string, skill: string, kind: "photo" | "video", fileName: string, apps: string[], attached: boolean, recent?: string[] }} input
 */
export function mediaPostsPrompt({ name, skill, kind, fileName, apps, attached, recent = [] }) {
  const what = kind === "video" ? "video" : "photo";
  const lines = [
    `You write social media posts as "${clean(name, 80)}". Follow this persona exactly:`,
    "",
    "<persona>",
    clean(skill, MAX_SKILL_CHARS),
    "</persona>",
    "",
    attached
      ? `The ${what} is attached (file name: "${clean(fileName, 120)}"). Write about what it actually shows${kind === "video" ? " and says" : ""}.`
      : `The ${what} itself isn't attached; its file name is "${clean(fileName, 120)}". Write a post that fits that name without describing details you can't know.`,
    `Write one post for this ${what}, adapted to each app:`,
    ...apps.map((app) => `- ${APP_WRITING[app] || appLabel(app)}`),
    "",
    "Rules:",
    ...HUMAN_RULES,
    "- Plain text only: no markdown, no bold, no headings, no links, no placeholders.",
    "- Never invent facts, numbers, company names, dates or job openings.",
  ];
  const recentPosts = recent.map((post) => clean(post, 200).replace(/\s+/g, " ")).filter(Boolean).slice(0, 15);
  if (recentPosts.length) lines.push("", "Recent posts (don't repeat them):", ...recentPosts.map((post) => `• ${post}`));
  lines.push("", "Answer in exactly this format and nothing else:", "", "[IDEA 1]");
  for (const app of apps) lines.push(`[${app.toUpperCase()}]`, `<the ${appLabel(app)} post>`);
  lines.push("", "[END]");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// A new persona from one line: the AI drafts the answers and the plan

/** @param {string} description */
export function personaDraftPrompt(description) {
  return [
    "Create a social media persona from this description:",
    `"${clean(description, 400)}"`,
    "",
    "It will post on LinkedIn, X, Facebook, and Instagram and YouTube when it has a photo or video.",
    "Be specific and practical. Plain text only, no markdown.",
    "",
    "Answer in exactly this format and nothing else:",
    "",
    "[NAME]",
    "<a short name for the persona, 2–4 words>",
    "[WHO]",
    "<who this persona is, 2–3 sentences, written about the persona>",
    "[AUDIENCE]",
    "<who the posts are for, 1–2 sentences>",
    "[TOPICS]",
    "<6–8 topics, one per line>",
    "[VOICE]",
    "<how the persona sounds, 1–2 sentences>",
    "[NEVER]",
    "<what it must never say or do, 2–4 short sentences, including never inventing facts or making promises it can't keep>",
    "[PLAN]",
    "LinkedIn: <0–7> a week at <HH:MM>",
    "X: <0–7> a week at <HH:MM>",
    "Facebook: <0–7> a week at <HH:MM>",
    "[END]",
  ].join("\n");
}

/**
 * The draft in the AI's answer, or null when it has no name and no answers.
 *
 * @param {string} answer
 * @returns {{ name: string, answers: Record<string, string>, cadence: Record<string, { perWeek: number, times: string[] }> } | null}
 */
export function parsePersonaDraft(answer) {
  const text = String(answer ?? "").replace(/\r/g, "");
  const markers = [...text.matchAll(/^[ \t>*_`]*\[\s*(NAME|WHO|AUDIENCE|TOPICS|VOICE|NEVER|PLAN|END)\s*\][ \t*_`]*$/gim)];
  const sections = {};
  markers.forEach((marker, index) => {
    const key = marker[1].toUpperCase();
    if (key === "END") return;
    const start = marker.index + marker[0].length;
    const end = markers[index + 1]?.index ?? text.length;
    sections[key] = text.slice(start, end).replace(/\*\*(.+?)\*\*/g, "$1").trim();
  });
  const name = clean((sections.NAME || "").split("\n")[0].replace(/^["“]|["”]$/g, ""), 80);
  const topics = (sections.TOPICS || "").split("\n").map((line) => line.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, "").trim()).filter(Boolean);
  const answers = {
    about: clean(sections.WHO, 2000),
    audience: clean(sections.AUDIENCE, 2000),
    topics: topics.join("\n").slice(0, 2000),
    voice: clean(sections.VOICE, 2000),
    avoid: clean(sections.NEVER, 2000),
  };
  if (!name && !Object.values(answers).some(Boolean)) return null;
  const cadence = {};
  for (const line of (sections.PLAN || "").split("\n")) {
    const match = /^\s*[-•*]?\s*(linkedin|x|twitter|facebook)\b[^:\d]*:?\s*(\d{1,2})\b[^\n]*?(?:\bat\s+([0-9:.]+\s*(?:am|pm)?))?\s*$/i.exec(line);
    if (!match) continue;
    const app = parseApp(match[1]);
    const perWeek = Math.min(14, Number(match[2]));
    const time = parseSheetTime(match[3] || "") || DEFAULT_CADENCE[app]?.times[0] || "10:00";
    if (app && perWeek > 0) cadence[app] = { perWeek, times: [time] };
  }
  return { name, answers, cadence: Object.keys(cadence).length ? normalizeCadence(cadence) : DEFAULT_CADENCE };
}

/**
 * The words printed on a post's picture card: the AI's card words, or the
 * post's opening line when there are none.
 *
 * @param {{ text?: string, versions?: Record<string, string> }} row
 * @returns {{ headline: string, points: string[] }}
 */
export function cardWords(row) {
  const lines = String(row.versions?.card || "").split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length) return { headline: lines[0].slice(0, 90), points: lines.slice(1, 4).map((line) => line.slice(0, 70)) };
  const plain = String(row.text || "").replace(/#[\w-]+/g, "").replace(/\s+/g, " ").trim();
  const first = (/^(.{12,90}?[.!?])(\s|$)/.exec(plain)?.[1] || plain.slice(0, 80)).trim();
  return { headline: first, points: [] };
}
