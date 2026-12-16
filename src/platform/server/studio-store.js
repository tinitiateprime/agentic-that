// Create: brand kits, styles, making posts (the AI writes the words and art
// directs four designs, our templates draw them; or the AI paints a whole
// poster that we check for spelling and give the real logo) and saving them
// to the company's Google Drive.
// Rules and words: studio/brand-model.js, studio/studio-model.js. Pictures:
// studio-render.js. Records: studio-records.js.

import { lookup } from "node:dns/promises";
import net from "node:net";
import {
  brandForDrawing, builtInStyles, cleanBrand, cleanHex, cleanStyle, coloursFromPalette, DECORS, emptyBrand, FONT_PAIRS, fontPair,
  houseStyle, KINDS, LAYOUTS, LOGO_SPOTS, paletteFromPixels, styleForPerson, THEMES,
} from "../studio/brand-model.js";
import {
  cleanCaptions, cleanContent, contentPrompt, describeReference, designChoices, designSpec, directDesigns, fallbackContent, fallbackIdeas,
  fileBase, ideasPrompt, parseReference, postText, readContent, readIdeas, STUDIO_VERSION,
} from "../studio/studio-model.js";
import { accountLabels, SHEET_HEADERS } from "../sheets/sheet-model.js";
import { businessSkill } from "../personas/business-model.js";
import { businessType } from "../personas/business-types.js";
import { geminiJson, readBusinessRecord } from "./businesses-store.js";
import { generateImage } from "./gemini-images.js";
import { listPersonaViews, personaAccountChoices } from "./personas-store.js";
import { companyDriveFileInfo, companyDriveFolder, companyDriveStatus, expectSheetEdits, importRowsToSheet, saveToCompanyDrive } from "./publishing-sheet-store.js";
import { renderLettersLogo, renderLogoOverlay, renderPost, renderProfilePicture } from "./studio-render.js";
import { logoStore, rememberSaved, studioStore } from "./studio-records.js";

export class StudioError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

let deps = {
  ai: geminiJson,
  askWithMedia: askGeminiWithMedia,
  makeImage: generateImage,
  personas: listPersonaViews,
  accounts: personaAccountChoices,
  driveStatus: companyDriveStatus,
  saveToDrive: saveToCompanyDrive,
  driveFolder: companyDriveFolder,
  driveFile: companyDriveFileInfo,
  addSheetRows: importRowsToSheet,
  expectSheetEdits,
  render: renderPost,
  renderOverlay: renderLogoOverlay,
  fetchPage: fetchPageText,
  now: () => Date.now(),
};

export const studioTestHooks = {
  use(fakes) {
    deps = { ...deps, ...fakes };
  },
};

const SQUARE = 1080;
const PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_FRAMES = 4;

function sharpModule() {
  return import("sharp").then((module) => module.default);
}

/** A picture sent from the browser as a data URL. */
export function imageFromDataUrl(dataUrl, label = "picture") {
  const match = /^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ""));
  if (!match || !PHOTO_TYPES[match[1]]) throw new StudioError(`The ${label} must be a JPG, PNG or WebP picture.`);
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length) throw new StudioError(`The ${label} is empty.`);
  if (bytes.length > MAX_IMAGE_BYTES) throw new StudioError(`The ${label} is too large. Choose one under 6 MB.`);
  return { mimeType: match[1], bytes };
}

const toDataUrl = ({ mimeType, bytes }) => `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;

// ---------------------------------------------------------------------------
// Who a post is for

async function peopleOf(workspaceId, business) {
  const personas = await deps.personas(workspaceId);
  const byId = new Map(personas.map((persona) => [persona.id, persona]));
  return business.staffPersonaIds.map((id) => byId.get(id)).filter(Boolean).map((persona) => ({
    id: persona.id,
    name: persona.name,
    role: business.staffRoles?.[persona.id]?.role || "",
    skill: persona.skill || "",
    accounts: persona.accounts || {},
    cadence: persona.cadence || {},
    apps: persona.linkedApps || [],
  }));
}

function whoOf(business, people, who) {
  if (!who || who === "business") return null;
  const person = people.find((item) => item.id === who);
  if (!person) throw new StudioError("That person isn't one of this business's people any more. Reload the page.", 404);
  return person;
}

// ---------------------------------------------------------------------------
// The brand kit

async function brandOf(workspaceId, business) {
  const document = await studioStore(workspaceId).read();
  return cleanBrand({}, document.brands[business.id] || emptyBrand(business));
}

async function logoDataUrl(workspaceId, businessId) {
  const logo = await logoStore(workspaceId, businessId).read();
  return logo.data ? `data:${logo.mimeType || "image/png"};base64,${logo.data}` : "";
}

/** Everything the Create tab needs to open. */
export async function studioOverview(workspaceId, businessId) {
  const business = await readBusinessRecord(workspaceId, businessId);
  const [document, people, drive] = await Promise.all([
    studioStore(workspaceId).read(),
    peopleOf(workspaceId, business),
    deps.driveStatus(workspaceId).catch(() => ({ ready: false, reason: "Google Drive isn't reachable right now." })),
  ]);
  let brand = cleanBrand({}, document.brands[business.id] || emptyBrand(business));
  if (brand.logo && !brand.logo.palette.length) brand = await rememberLogoPalette(workspaceId, business, brand);
  return {
    brand,
    drawing: brandForDrawing(brand, business),
    styles: [...builtInStyles(), ...(document.styles[business.id] || [])],
    people: people.map(({ id, name, role, apps }) => ({ id, name, role, apps })),
    businessApps: Object.keys(business.accounts || {}),
    drive: { ready: Boolean(drive.ready), reason: drive.ready ? "" : drive.reason || "", folderUrl: drive.folderUrl || "" },
    recent: document.recent[business.id] || [],
    fonts: FONT_PAIRS,
    ai: Boolean(String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim()),
    city: business.profile?.city || "",
    version: STUDIO_VERSION,
  };
}

/** A logo saved before its colours were kept: read them once, so "Use my logo's colours" can be offered. */
async function rememberLogoPalette(workspaceId, business, brand) {
  try {
    const logo = await logoStore(workspaceId, business.id).read();
    if (!logo.data) return brand;
    const sharp = await sharpModule();
    const { data } = await sharp(Buffer.from(logo.data, "base64")).resize(96, 96, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const palette = paletteFromPixels(data);
    await studioStore(workspaceId).mutate((document) => {
      if (document.brands[business.id]?.logo) document.brands[business.id].logo.palette = palette;
    });
    return { ...brand, logo: { ...brand.logo, palette } };
  } catch {
    return brand;
  }
}

/** Saves the brand kit's colours, fonts, handle and tagline. */
export async function saveBrand(principal, businessId, input = {}) {
  const business = await readBusinessRecord(principal.workspaceId, businessId);
  await studioStore(principal.workspaceId).mutate((document) => {
    const current = document.brands[business.id] || emptyBrand(business);
    document.brands[business.id] = { ...cleanBrand(input, current), updatedAt: new Date(deps.now()).toISOString() };
  });
  return studioOverview(principal.workspaceId, businessId);
}

/** Near-white pixels become see-through (an AI logo comes on a white page). */
async function clearWhite(bytes) {
  const sharp = await sharpModule();
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let at = 0; at < data.length; at += 4) {
    const lightest = Math.min(data[at], data[at + 1], data[at + 2]);
    if (lightest > 244) data[at + 3] = 0;
    else if (lightest > 228) data[at + 3] = Math.round(data[at + 3] * ((244 - lightest) / 16));
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

/** A logo made ready: trimmed, at most 800 px, PNG; its size and its main colours. */
async function prepareLogo(bytes, { transparent = false } = {}) {
  const sharp = await sharpModule();
  let png = await sharp(bytes).rotate().png().toBuffer();
  if (transparent) png = await clearWhite(png);
  // Trim the empty border (a picture that is all one colour can't be trimmed: keep it as it is).
  png = await sharp(png).trim({ threshold: 12 }).png().toBuffer().catch(() => png);
  png = await sharp(png).resize(800, 800, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
  const meta = await sharp(png).metadata();
  const { data } = await sharp(png).resize(96, 96, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { png, width: meta.width || 1, height: meta.height || 1, palette: paletteFromPixels(data) };
}

/**
 * Sets the business's logo (uploaded, made by the AI, or plain letters). The
 * brand's colours come from it while the kit is being set up; after that they're only suggested.
 */
export async function setLogo(principal, businessId, { dataUrl, source = "upload", showsName } = {}) {
  const business = await readBusinessRecord(principal.workspaceId, businessId);
  const picture = imageFromDataUrl(dataUrl, "logo");
  const prepared = await prepareLogo(picture.bytes, { transparent: source === "made" });
  const version = deps.now().toString(36);
  await logoStore(principal.workspaceId, business.id).mutate((logo) => {
    Object.assign(logo, { version, mimeType: "image/png", data: prepared.png.toString("base64"), width: prepared.width, height: prepared.height });
  });
  const suggested = coloursFromPalette(prepared.palette, emptyBrand(business).colours);
  let applied = false;
  await studioStore(principal.workspaceId).mutate((document) => {
    const current = cleanBrand({}, document.brands[business.id] || emptyBrand(business));
    applied = !current.ready && prepared.palette.length > 0;
    const wide = prepared.width / prepared.height > 1.6;
    document.brands[business.id] = {
      ...current,
      colours: applied ? suggested : current.colours,
      logo: { source: ["upload", "made", "letters"].includes(source) ? source : "upload", version, width: prepared.width, height: prepared.height, palette: prepared.palette, showsName: showsName === undefined ? wide : Boolean(showsName) },
      updatedAt: new Date(deps.now()).toISOString(),
    };
  });
  // The brand files in Drive too (logo, profile pictures), when Drive is set up.
  const saved = await saveBrandFiles(principal.workspaceId, business, prepared).catch((error) => ({ problem: error?.message || "" }));
  return { ...(await studioOverview(principal.workspaceId, businessId)), suggestedColours: suggested, driveSaved: !saved?.problem, coloursApplied: applied };
}

async function saveBrandFiles(workspaceId, business, prepared) {
  const status = await deps.driveStatus(workspaceId);
  if (!status.ready) return { problem: status.reason };
  const brand = await brandOf(workspaceId, business);
  const logoSrc = `data:image/png;base64,${prepared.png.toString("base64")}`;
  const [profile, small] = await Promise.all([
    renderProfilePicture({ logoSrc, width: prepared.width, height: prepared.height, background: "#FFFFFF" }, 1080),
    renderProfilePicture({ logoSrc, width: prepared.width, height: prepared.height, background: "#FFFFFF" }, 400),
  ]);
  const sharp = await sharpModule();
  const tile = await sharp(profile).resize(800, 800).png().toBuffer();
  await deps.saveToDrive(workspaceId, ["Brand", business.name], [
    { name: `${business.name} logo.png`, mimeType: "image/png", bytes: prepared.png },
    { name: `${business.name} profile picture 1080.png`, mimeType: "image/png", bytes: profile },
    { name: `${business.name} profile picture 400.png`, mimeType: "image/png", bytes: small },
    { name: `${business.name} YouTube 800.png`, mimeType: "image/png", bytes: tile },
    { name: `${business.name} brand colours.txt`, mimeType: "text/plain", bytes: Buffer.from(`${business.name}\n\nPrimary  ${brand.colours.primary}\nAccent   ${brand.colours.accent}\nText     ${brand.colours.ink}\nPaper    ${brand.colours.paper}\nFonts    ${fontPair(brand.fonts).label} (${fontPair(brand.fonts).heading})\n`) },
  ]);
  return {};
}

export async function logoFile(workspaceId, businessId) {
  const logo = await logoStore(workspaceId, businessId).read();
  if (!logo.data) throw new StudioError("No logo yet.", 404);
  return { bytes: Buffer.from(logo.data, "base64"), mimeType: logo.mimeType || "image/png", version: logo.version };
}

/** Removes the logo (posts then show the business's initials). */
export async function removeLogo(principal, businessId) {
  const business = await readBusinessRecord(principal.workspaceId, businessId);
  await logoStore(principal.workspaceId, business.id).mutate((logo) => { Object.assign(logo, { version: "", data: "", mimeType: "", width: 0, height: 0 }); });
  await studioStore(principal.workspaceId).mutate((document) => {
    if (document.brands[business.id]) document.brands[business.id].logo = null;
  });
  return studioOverview(principal.workspaceId, businessId);
}

const LOGO_DIRECTIONS = [
  "a simple, bold geometric symbol",
  "a friendly, rounded symbol",
  "an elegant, minimal line symbol",
];

/** Three logo ideas from the AI (a symbol only: the name is typed by us, so it's never misspelled), and the letters logo. */
export async function makeLogos(workspaceId, businessId, { idea = "", lettersOnly = false } = {}) {
  const business = await readBusinessRecord(workspaceId, businessId);
  const brand = await brandOf(workspaceId, business);
  const type = businessType(business.type);
  const about = [business.oneLine, business.profile?.about].filter(Boolean).join(" ").slice(0, 400);
  const made = await Promise.allSettled((lettersOnly ? [] : LOGO_DIRECTIONS).map(async (direction) => {
    const prompt = [
      `Design ${direction} for a logo of "${business.name}", a ${type.label.toLowerCase()}. ${about}`,
      idea ? `The owner would like: ${String(idea).slice(0, 200)}.` : "",
      `Use these colours: ${brand.colours.primary} and ${brand.colours.accent}${brand.colours.ink ? `, with ${brand.colours.ink} for dark details` : ""}.`,
      "ABSOLUTELY NO letters, words, numbers or text of any kind. Only the symbol.",
      "Flat vector style, solid colours, no gradients, no shadows, no 3D, no mockup. Centred, filling about 70% of the square, on a plain pure white background. Works small, as an app icon.",
    ].filter(Boolean).join(" ");
    const picture = await deps.makeImage({ prompt, aspectRatio: "1:1" });
    const prepared = await prepareLogo(picture.bytes, { transparent: true });
    return { id: `made-${direction.split(",")[0].replace(/\W+/g, "-")}`, source: "made", dataUrl: `data:image/png;base64,${prepared.png.toString("base64")}`, colours: coloursFromPalette(prepared.palette, brand.colours) };
  }));
  const options = made.filter((item) => item.status === "fulfilled").map((item) => item.value);
  const letters = await renderLettersLogo(brandForDrawing(brand, business)).then((png) => ({ id: "letters", source: "letters", dataUrl: `data:image/png;base64,${png.toString("base64")}`, colours: brand.colours }));
  const failed = made.find((item) => item.status === "rejected");
  return {
    options: [...options, letters],
    note: options.length || lettersOnly ? "" : `The AI couldn't make logos right now${failed?.reason?.message ? ` (${failed.reason.message})` : ""}. The letters logo always works, or try again in a minute.`,
  };
}

// ---------------------------------------------------------------------------
// Styles

export async function saveStyle(principal, businessId, input = {}) {
  const business = await readBusinessRecord(principal.workspaceId, businessId);
  const people = await peopleOf(principal.workspaceId, business);
  const owner = input.owner && input.owner !== "business" ? whoOf(business, people, input.owner)?.id : "business";
  await studioStore(principal.workspaceId).mutate((document) => {
    const list = document.styles[business.id] || [];
    const existing = list.find((style) => style.id === input.id);
    const style = cleanStyle({ ...existing, ...input }, { id: existing?.id, owner, now: deps.now() });
    if (style.kinds.includes("personal") && style.layout !== "auto" && !LAYOUTS[style.layout]?.kinds.includes("personal")) style.layout = "auto";
    document.styles[business.id] = existing ? list.map((item) => (item.id === existing.id ? style : item)) : [...list, style].slice(-30);
  });
  return studioOverview(principal.workspaceId, businessId);
}

export async function deleteStyle(principal, businessId, styleId) {
  const business = await readBusinessRecord(principal.workspaceId, businessId);
  await studioStore(principal.workspaceId).mutate((document) => {
    document.styles[business.id] = (document.styles[business.id] || []).filter((style) => style.id !== styleId);
  });
  return studioOverview(principal.workspaceId, businessId);
}

/** A style from the owner's words or a screenshot of a post they like (the AI reads it), to check before saving. */
export async function describeStyle(workspaceId, businessId, { description = "", image = "", kind = "brand" } = {}) {
  await readBusinessRecord(workspaceId, businessId);
  const layouts = Object.entries(LAYOUTS).filter(([, layout]) => layout.kinds.includes(KINDS.includes(kind) ? kind : "brand")).map(([id, layout]) => `${id} (${layout.label})`);
  const prompt = [
    "Turn this into a post style for square social media pictures.",
    description ? `The owner describes it: ${String(description).slice(0, 400)}` : "",
    image ? "The attached picture is a post whose look the owner likes. Read its layout, mood and light or dark colours (not its words)." : "",
    `Pick the closest layout from: ${layouts.join(", ")}; or "auto" when several fit.`,
    'Answer as JSON: {"name":"2-3 words","layout":"","theme":"light|dark|brand","series":"a short series name if it suits a recurring post, else empty","signature":true,"note":"one sentence on the look"}',
  ].filter(Boolean).join("\n");
  let raw = null;
  try {
    raw = image ? await deps.askWithMedia([{ text: prompt }, inlinePart(imageFromDataUrl(image, "screenshot"))]) : await deps.ai(prompt);
  } catch {
    raw = null;
  }
  const lower = String(description).toLowerCase();
  const guess = { name: "My style", layout: "auto", theme: /dark|black|night/.test(lower) ? "dark" : /colou?r|bright|bold/.test(lower) ? "brand" : "light", series: "", signature: kind !== "brand", note: "" };
  const style = cleanStyle({ ...guess, ...(raw && typeof raw === "object" ? raw : {}), kinds: [KINDS.includes(kind) ? kind : "brand"] }, { id: "draft" });
  return { style, plain: !raw };
}

// ---------------------------------------------------------------------------
// The AI, with pictures and videos

function inlinePart({ mimeType, bytes }) {
  return { inlineData: { mimeType, data: Buffer.from(bytes).toString("base64") } };
}

/** Gemini with pictures, video frames or a YouTube link (and its part to watch); JSON back. */
export async function askGeminiWithMedia(parts, { timeoutMs = 50_000, video = false } = {}) {
  const apiKey = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (!apiKey) throw new StudioError("Add GEMINI_API_KEY to the server so the AI can write posts.", 503);
  const model = String(process.env.GEMINI_MODEL || "gemini-3.6-flash").trim();
  let response;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.8,
          ...(video ? { mediaResolution: "MEDIA_RESOLUTION_LOW" } : {}),
          ...(/^gemini-3/.test(model) ? { thinkingConfig: { thinkingLevel: "low" } } : {}),
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new StudioError("The AI took too long. Try again.", 503);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const reason = String(payload?.error?.message || "").slice(0, 200);
    if (response.status === 429) throw new StudioError("The AI is busy (Gemini's limit was reached). Try again in a minute.", 429);
    if (video && response.status === 400) throw new StudioError(`The AI couldn't watch that YouTube video. It must be public (not private or unlisted)${reason ? `: ${reason}` : "."}`, 400);
    throw new StudioError(`The AI couldn't write the post${reason ? `: ${reason}` : "."}`, 502);
  }
  const reply = (payload?.candidates?.[0]?.content?.parts || []).filter((part) => !part.thought).map((part) => part?.text || "").join("").trim();
  try {
    return JSON.parse(reply.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Reading a web page given as a reference (public pages only)

function privateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const lower = address.toLowerCase();
  if (lower.startsWith("::ffff:")) return privateAddress(lower.slice(7));
  return lower === "::1" || lower === "::" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80");
}

async function publicUrl(raw) {
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol) || (url.port && !["80", "443"].includes(url.port)) || url.username || url.password) {
    throw new StudioError("Only public web pages (https://…) can be a reference.");
  }
  const addresses = net.isIP(url.hostname) ? [{ address: url.hostname }] : await lookup(url.hostname, { all: true }).catch(() => []);
  if (!addresses.length) throw new StudioError("That web page couldn't be found. Check the link.");
  if (addresses.some((item) => privateAddress(item.address))) throw new StudioError("Only public web pages can be a reference.");
  return url;
}

function pageWords(html) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || "";
  const description = /<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1] || "";
  const body = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  return [title.trim(), description.trim(), body].filter(Boolean).join("\n").slice(0, 8000);
}

export async function fetchPageText(raw) {
  let url = await publicUrl(raw);
  for (let hop = 0; hop < 4; hop += 1) {
    let response;
    try {
      response = await fetch(url, { redirect: "manual", headers: { "user-agent": "Mozilla/5.0 (compatible; AgenticThat reference reader)", accept: "text/html,text/plain" }, signal: AbortSignal.timeout(9000) });
    } catch {
      throw new StudioError("That web page didn't open in time. Try a screenshot of it instead.");
    }
    if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.get("location")) {
      url = await publicUrl(new URL(response.headers.get("location"), url).toString());
      continue;
    }
    if (!response.ok) throw new StudioError(`That web page didn't open (${response.status}). Try a screenshot of it instead.`);
    const type = String(response.headers.get("content-type") || "");
    if (!/text\/html|text\/plain|application\/xhtml/.test(type)) throw new StudioError("That link isn't a web page. Add a screenshot instead.");
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (size < 1_500_000) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
    reader.cancel().catch(() => {});
    const words = pageWords(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8"));
    if (words.length < 80) throw new StudioError("That page has almost no words we can read (it may need a login). Add a screenshot instead.");
    return words;
  }
  throw new StudioError("That link redirects too many times.");
}

// ---------------------------------------------------------------------------
// Making a post

function todayIn(timeZone, now = Date.now(), plusDays = 0) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now + plusDays * 86_400_000));
}

function seriesKey(businessId, who, name) {
  return `${businessId}|${who}|${String(name).toLowerCase()}`;
}

function resolveStyle(styles, styleId, kind) {
  const all = [...builtInStyles(), ...styles];
  const chosen = all.find((style) => style.id === styleId && style.kinds.includes(kind));
  return chosen || all.find((style) => style.builtIn && style.kinds.includes(kind));
}

/**
 * Writes one post (the words on the picture and every app's text) and offers
 * three designs of it. `photo` and `frames` (a video's) and `reference.image`
 * are data URLs from the browser.
 */
export async function createPost(principal, businessId, input = {}) {
  const workspaceId = principal.workspaceId;
  const business = await readBusinessRecord(workspaceId, businessId);
  const [document, people] = await Promise.all([studioStore(workspaceId).read(), peopleOf(workspaceId, business)]);
  const kind = KINDS.includes(input.kind) ? input.kind : "brand";
  const person = kind === "brand" ? null : whoOf(business, people, input.who);
  if (kind !== "brand" && !person) throw new StudioError("Choose whose post this is.");
  const brand = cleanBrand({}, document.brands[business.id] || emptyBrand(business));
  const idea = String(input.idea || "").trim().slice(0, 600);
  const photo = input.photo ? imageFromDataUrl(input.photo, "photo") : null;
  const frames = (Array.isArray(input.frames) ? input.frames : []).slice(0, MAX_FRAMES).map((frame) => imageFromDataUrl(frame, "video frame"));
  const referenceImage = input.reference?.image ? imageFromDataUrl(input.reference.image, "screenshot") : null;
  const reference = parseReference({ ...(input.reference || {}), hasImage: Boolean(referenceImage) });
  if (reference?.type === "invalid" || (reference?.type === "social" && reference.problem)) throw new StudioError(reference.problem);
  if (!idea && !photo && !frames.length && !reference) throw new StudioError("Add a photo or video, write your idea, or pick one of the ideas.");

  const style = resolveStyle(document.styles[business.id] || [], input.styleId, kind);
  const owner = style && !style.builtIn && style.owner !== "business" ? people.find((item) => item.id === style.owner) : null;
  const used = styleForPerson(style, { who: person?.id || "business", ownerName: owner?.name || "", name: person?.name || "" });
  const seriesName = kind === "niche" && used?.series ? (used.builtIn ? `${person.name.split(/\s+/)[0]}'s ${used.series}` : used.series) : "";

  let pageText = "";
  const notes = [];
  if (reference?.type === "web") {
    try {
      pageText = await deps.fetchPage(reference.url);
    } catch (error) {
      if (!idea && !photo && !frames.length && !referenceImage) throw error;
      notes.push(`${error.message} The post was made from your other details.`);
    }
  }
  const skill = businessSkill(business);
  // This business's own look (its touches, corners and sticker), so its posts never look like another's.
  const house = houseStyle({ type: business.type, id: business.id });
  const prompt = contentPrompt({
    business, skill, who: person, kind, idea, hasPhoto: Boolean(photo), hasVideo: frames.length > 0, reference, pageText,
    series: seriesName, layouts: Object.keys(LAYOUTS).filter((layout) => LAYOUTS[layout].kinds.includes(kind)), house,
  });
  const parts = [{ text: prompt }];
  if (photo) parts.push(inlinePart(photo));
  for (const frame of frames) parts.push(inlinePart(frame));
  if (referenceImage) parts.push(inlinePart(referenceImage));
  if (reference?.type === "youtube") {
    parts.push({ fileData: { fileUri: reference.url, mimeType: "video/*" }, videoMetadata: { startOffset: `${reference.window.start}s`, endOffset: `${reference.window.end}s` } });
  }

  let words = null;
  try {
    const media = parts.length > 1;
    const raw = media ? await deps.askWithMedia(parts, { video: reference?.type === "youtube" }) : await deps.ai(prompt);
    words = readContent(raw, { kind });
    if (!words) notes.push("The AI's answer couldn't be used, so plain words were written. Change them, or press Make again.");
  } catch (error) {
    // A YouTube reference that couldn't be watched is the owner's to fix; anything else gets plain words.
    if (reference?.type === "youtube" && !idea && !photo && !frames.length) throw error;
    notes.push(`${error?.message || "The AI is busy."} Plain words were written instead; change them, or press Make again.`);
  }
  words ||= fallbackContent({ business: { ...business, typeLabel: businessType(business.type).label }, kind, idea: idea || reference?.note || "", who: person });

  const hasPhoto = Boolean(photo || frames.length);
  // No photo, but the post is about things people can see (dishes, products): an AI picture of them can be made next.
  const picture = !hasPhoto && input.aiPicture !== false && words.picture && !words.plain ? words.picture : "";
  const look = reference?.use !== "idea" ? words.look : "";
  const preferred = [...words.art.map((item) => item.layout), ...words.layouts];
  const direct = (withPhoto) => directDesigns({ content: words.content, kind, style: used, hasPhoto: withPhoto, art: words.art, look, house });
  // The AI's four picks for this post; with an AI picture coming, the picks that show it.
  const photoPlan = picture ? direct(true) : [];
  const photoChoices = picture ? designChoices({ content: words.content, kind, style: used, hasPhoto: true, preferred, look, house }) : [];
  const choices = designChoices({ content: words.content, kind, style: used, hasPhoto, preferred, look, house });
  const series = seriesName ? { name: seriesName, number: (document.series[seriesKey(business.id, person.id, seriesName)] || 0) + 1 } : null;
  const drawing = brandForDrawing(brand, business);
  const designs = direct(hasPhoto).map((choice) => designSpec({
    choice, kind, content: words.content, brand: drawing, person, series, signature: Boolean(used?.signature) || kind !== "brand", accentShift: used?.accentShift || 0, hasPhoto, house,
  }));
  return {
    post: {
      kind,
      who: person?.id || "business",
      by: person?.name || business.name,
      styleId: style?.id || "",
      content: words.content,
      captions: words.captions,
      alt: words.alt,
      name: words.name,
      plain: Boolean(words.plain),
      choices,
      designs,
      picture,
      photoPlan,
      photoChoices,
      hasPhoto,
      house,
      art: Boolean(words.art.length),
      series,
      reference: reference ? describeReference(reference) : "",
    },
    notes,
  };
}

// Four ways to photograph the same things, so the owner can choose.
const PICTURE_ANGLES = [
  "Shot from directly above, everything neatly arranged.",
  "A close 45-degree angle, the main thing sharp and the background softly blurred.",
  "In its real setting, on a table or counter, with warm natural side light.",
  "On a clean, bright, simple background with soft shadows, like a menu or catalogue photo.",
];

/**
 * Up to four photo-like pictures of what the post is about (the AI's
 * description of it), each from another angle, as JPEG data URLs for the
 * designs. Never people's faces, words or logos: those come from the owner
 * and from our templates.
 */
export async function makePostPicture(workspaceId, businessId, { picture = "", kind = "brand", count = 4 } = {}) {
  const business = await readBusinessRecord(workspaceId, businessId);
  const scene = String(picture || "").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!scene) throw new StudioError("Say what the picture should show.");
  const city = business.profile?.city ? ` in ${business.profile.city}` : "";
  const food = business.type === "restaurant";
  const how = Math.max(1, Math.min(PICTURE_ANGLES.length, Number(count) || PICTURE_ANGLES.length));
  const sharp = await sharpModule();
  const made = await Promise.allSettled(PICTURE_ANGLES.slice(0, how).map(async (angle) => {
    const prompt = [
      `A professional${food ? ", appetising" : ""} social media photo for ${kind === "personal" ? "a personal post" : `${business.name}, a ${businessType(business.type).label.toLowerCase()}${city}`}.`,
      `It shows: ${scene}`,
      angle,
      "Realistic photo, rich true colours, sharp focus on the main things, uncluttered, square.",
      "No people's faces. No text, letters, numbers, labels, logos or watermarks anywhere in the picture.",
    ].join(" ");
    const image = await deps.makeImage({ prompt, aspectRatio: "1:1" });
    const bytes = await sharp(image.bytes).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
    return toDataUrl({ mimeType: "image/jpeg", bytes });
  }));
  const photos = made.filter((item) => item.status === "fulfilled").map((item) => item.value);
  if (!photos.length) {
    const error = made.find((item) => item.status === "rejected")?.reason;
    throw new StudioError(`The picture couldn't be made (${error?.message || "the AI is busy"}). Try again, or add your own photo.`, error?.status === 503 ? 503 : 502);
  }
  return { photos, photo: photos[0] };
}

// ---------------------------------------------------------------------------
// "AI painted": the whole poster drawn by the image AI, for a look no template
// has. Image AIs can misspell, so every word on it is read back and checked,
// and the AI leaves the top-left corner plain for our real logo (it never draws one).

const PAINT_DIRECTIONS = [
  "Rich and bold: the things shown big and close with appetising, dramatic light; a deep background in the main brand colour; the headline huge.",
  "Bright and modern: a light background in the paper colour, the things shown neatly with soft shadows, playful shapes in the brand colours, lots of air.",
];
const LETTERING = {
  modern: "bold geometric sans-serif lettering",
  clean: "clean modern sans-serif lettering",
  bold: "heavy, wide sans-serif lettering",
  friendly: "bold, rounded, friendly sans-serif lettering",
  elegant: "an elegant high-contrast serif headline with clean sans-serif small words",
};
const wordsOf = (value) => String(value || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s']/gu, " ").replace(/'/g, "").split(/\s+/).filter((word) => word.length > 1);

/** What the painted poster should say, and how it is checked: the words we asked for against the words we read. */
export function spellingCheck(expected = [], found = "") {
  const want = new Set(expected.flatMap(wordsOf));
  const seen = new Set(wordsOf(found));
  const missing = [...want].filter((word) => !seen.has(word));
  const extra = [...seen].filter((word) => !want.has(word));
  return { ok: !missing.length && !extra.length, missing: missing.slice(0, 8), extra: extra.slice(0, 8) };
}

export function paintPrompt({ business, typeLabel = "", kind = "brand", person = null, content, brand, picture = "", hasPhoto = false, direction = PAINT_DIRECTIONS[0] }) {
  const branded = kind !== "personal";
  const city = business.profile?.city ? ` in ${business.profile.city}` : "";
  const said = [
    content.eyebrow ? `- Small line at the top: "${content.eyebrow}"` : "",
    `- Big headline: "${content.headline}"`,
    content.subline ? `- Second line, smaller: "${content.subline}"` : "",
    content.sticker ? `- On a round sticker: "${content.sticker}"` : "",
    content.cta ? `- On a button: "${content.cta}"` : "",
  ].filter(Boolean);
  return [
    branded
      ? `Design a finished, scroll-stopping square social media post (a poster) for ${business.name}, a ${typeLabel.toLowerCase() || "business"}${city}${kind === "niche" && person ? `, posted by ${person.name} who works there` : ""}.`
      : "Design a finished, warm square social media post for a personal page. No business, no brand, no selling.",
    hasPhoto ? "The attached photo shows the real things: make them the hero of the design and keep them looking exactly the same." : picture ? `Show: ${picture}` : "",
    direction,
    "Put exactly these words on it, spelled exactly like this, and no other words at all:",
    ...said,
    branded ? `Colours: main ${brand.colours.primary}, second ${brand.colours.accent}, text ${brand.colours.ink}, light background ${brand.colours.paper}.` : "Colours: soft, warm and natural.",
    `Lettering: ${LETTERING[brand.fonts] || LETTERING.modern}, large, high contrast and perfectly legible on a phone.`,
    branded ? "Leave the top-left corner (the top fifth, left half) plain and empty, with no words or objects: the real logo goes there later." : "",
    "No logos, no watermarks, no prices, phone numbers, addresses, hashtags, people's faces or any other words. Professional graphic design, balanced and uncluttered.",
  ].filter(Boolean).join("\n");
}

/**
 * Two posters painted by the AI from the post's words (and its photo, when it
 * has one), each given the real logo and read back for spelling.
 */
export async function paintPost(principal, businessId, { content = {}, kind = "brand", who = "business", photo = "", picture = "" } = {}) {
  const workspaceId = principal.workspaceId;
  const business = await readBusinessRecord(workspaceId, businessId);
  const safeKind = KINDS.includes(kind) ? kind : "brand";
  const people = safeKind === "brand" ? [] : await peopleOf(workspaceId, business);
  const person = safeKind === "brand" ? null : whoOf(business, people, who);
  const words = cleanContent(content);
  if (!words.headline) throw new StudioError("Write a headline first.");
  const document = await studioStore(workspaceId).read();
  const brand = cleanBrand({}, document.brands[business.id] || emptyBrand(business));
  const reference = photo ? imageFromDataUrl(photo, "photo") : null;
  const branded = safeKind !== "personal";
  const drawing = brandForDrawing(brand, business);
  const logo = branded ? await logoDataUrl(workspaceId, business.id) : "";
  if (!logo) drawing.logo = null;
  const overlaySpec = { branding: safeKind === "brand" ? "full" : safeKind === "niche" ? "person" : "none", brand: drawing, person: person ? { name: person.name, role: person.role } : null, content: words };
  const expected = [words.eyebrow, words.headline, words.subline, words.sticker, words.cta];
  const sharp = await sharpModule();
  const made = await Promise.allSettled(PAINT_DIRECTIONS.map(async (direction, index) => {
    const prompt = paintPrompt({ business, typeLabel: businessType(business.type).label, kind: safeKind, person, content: words, brand, picture: String(picture || "").slice(0, 600), hasPhoto: Boolean(reference), direction });
    const image = await deps.makeImage({ prompt, aspectRatio: "1:1", reference });
    let png = await sharp(image.bytes).rotate().resize(SQUARE, SQUARE, { fit: "cover" }).png().toBuffer();
    if (branded) png = await sharp(png).composite([{ input: await deps.renderOverlay(overlaySpec, { logo }) }]).png().toBuffer();
    const jpeg = await sharp(png).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
    let check = { ok: null, missing: [], extra: [] };
    try {
      const read = await deps.askWithMedia([
        { text: 'Read every word printed on this picture exactly as it is spelled (keep any mistakes), in reading order. Answer as JSON: {"words":""}' },
        inlinePart({ mimeType: "image/jpeg", bytes: jpeg }),
      ], { timeoutMs: 30_000 });
      // The name on our logo pill is ours, not the AI's: it doesn't count.
      const ours = branded ? [drawing.name, drawing.handle, drawing.tagline, person?.name || ""] : [];
      const found = wordsOf(read?.words).filter((word) => !ours.flatMap(wordsOf).includes(word)).join(" ");
      check = spellingCheck(expected, found);
    } catch {
      // Not checked: the owner reads it.
    }
    return { id: `painted-${deps.now().toString(36)}-${index}`, image: toDataUrl({ mimeType: "image/jpeg", bytes: jpeg }), check };
  }));
  const posters = made.filter((item) => item.status === "fulfilled").map((item) => item.value);
  if (!posters.length) {
    const reason = made.find((item) => item.status === "rejected")?.reason?.message || "the AI is busy";
    throw new StudioError(`The AI couldn't paint a poster (${reason}). Try again in a minute.`, 502);
  }
  return { posters };
}

/** A design as the server will draw it: only known values, the brand's own logo. */
export function cleanSpec(raw = {}) {
  const kind = KINDS.includes(raw.kind) ? raw.kind : "brand";
  const families = new Set(FONT_PAIRS.flatMap((pair) => [pair.heading, pair.body]));
  const brand = raw.brand || {};
  const colours = Object.fromEntries(["primary", "accent", "ink", "paper"].map((key) => [key, cleanHex(brand.colours?.[key], "#222222")]));
  const pair = FONT_PAIRS.find((item) => item.heading === brand.heading) || FONT_PAIRS[0];
  const layout = LAYOUTS[raw.layout] ? raw.layout : "poster";
  const chosen = LAYOUTS[layout].kinds.includes(kind) ? layout : kind === "personal" ? "personal" : kind === "niche" ? "notes" : "poster";
  return {
    v: 2,
    layout: chosen,
    theme: THEMES.includes(raw.theme) ? raw.theme : "light",
    logoAt: LOGO_SPOTS.includes(raw.logoAt) ? raw.logoAt : LAYOUTS[chosen].logo[0] || "",
    decor: DECORS.includes(raw.decor) ? raw.decor : "rings",
    variant: [0, 1, 2, 3].includes(Number(raw.variant)) ? Number(raw.variant) : 0,
    radius: ["round", "soft", "sharp"].includes(raw.radius) ? raw.radius : "soft",
    stickerShape: ["circle", "burst", "tag"].includes(raw.stickerShape) ? raw.stickerShape : "circle",
    kind,
    branding: kind === "personal" ? "none" : kind === "niche" ? "person" : "full",
    content: cleanContent(raw.content || {}),
    brand: {
      name: String(brand.name || "").replace(/\s+/g, " ").trim().slice(0, 60) || "Your business",
      handle: String(brand.handle || "").replace(/\s+/g, "").slice(0, 41),
      tagline: String(brand.tagline || "").slice(0, 60),
      colours,
      heading: pair.heading,
      headingWeight: pair.headingWeight,
      body: families.has(brand.body) ? brand.body : pair.body,
      showName: brand.showName !== false,
      logo: brand.logo ? { version: String(brand.logo.version || "").slice(0, 20), width: Number(brand.logo.width) || 1, height: Number(brand.logo.height) || 1, showsName: Boolean(brand.logo.showsName) } : null,
    },
    person: raw.person?.name ? { name: String(raw.person.name).slice(0, 40), role: String(raw.person.role || "").slice(0, 40) } : null,
    series: raw.series?.name ? { name: String(raw.series.name).slice(0, 28), number: Math.max(1, Math.min(999, Number(raw.series.number) || 1)) } : null,
    signature: Boolean(raw.signature),
    accentShift: Math.max(-60, Math.min(60, Number(raw.accentShift) || 0)),
    photo: Boolean(raw.photo),
  };
}

/** One design as a PNG (for the preview and for saving). */
export async function renderDesign(workspaceId, businessId, { spec, photo = "" } = {}) {
  await readBusinessRecord(workspaceId, businessId);
  const clean = cleanSpec(spec);
  const logo = clean.branding === "none" ? "" : await logoDataUrl(workspaceId, businessId);
  if (!logo) clean.brand.logo = null;
  const picture = photo && clean.photo ? toDataUrl(imageFromDataUrl(photo, "photo")) : "";
  return deps.render(clean, { logo, photo: picture });
}

// ---------------------------------------------------------------------------
// Saving to Google Drive, and the posting sheet

const SHEET_KINDS = { brand: "Brand", niche: "Niche", personal: "Personal" };
const SHEET_APP_NAMES = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X", youtube: "YouTube" };

function uniqueName(base, extension, taken) {
  let name = `${base}.${extension}`;
  for (let copy = 2; taken.has(name.toLowerCase()); copy += 1) name = `${base} (${copy}).${extension}`;
  taken.add(name.toLowerCase());
  return name;
}

async function takenNames(workspaceId) {
  const document = await studioStore(workspaceId).read();
  return new Set(Object.values(document.saved).map((record) => String(record.name || "").toLowerCase()));
}

const postsFolder = (business) => `${business.name} posts`.replace(/[\\/]+/g, " ").slice(0, 80);

/** Where a video goes in Drive (the browser uploads it there straight), and its file name. */
export async function videoTarget(principal, businessId, { by = "", name = "", extension = "mp4" } = {}) {
  const business = await readBusinessRecord(principal.workspaceId, businessId);
  const ext = ["mp4", "mov", "webm"].includes(String(extension).toLowerCase()) ? String(extension).toLowerCase() : "mp4";
  const fileName = uniqueName(fileBase({ date: todayIn(business.timeZone, deps.now()), by: by || business.name, name }), ext, await takenNames(principal.workspaceId));
  const folder = await deps.driveFolder(principal.workspaceId, [postsFolder(business)], { base: "media" });
  return { token: folder.token, folderId: folder.folderId, fileName };
}

/**
 * Saves the chosen posts to Drive: each picture (or the uploaded video) with
 * a .txt of the same name holding every app's text. With `plan`, rows are
 * also added to the posting sheet (Ready unticked) on the next free days.
 */
export async function savePosts(principal, businessId, { items = [], plan = false } = {}) {
  const workspaceId = principal.workspaceId;
  const business = await readBusinessRecord(workspaceId, businessId);
  if (!Array.isArray(items) || !items.length) throw new StudioError("Pick at least one post to save.");
  if (items.length > 12) throw new StudioError("Save up to 12 posts at a time.");
  const status = await deps.driveStatus(workspaceId);
  if (!status.ready) throw new StudioError(status.reason || "Set up Google Drive on Publishing → Google Sheet first.", 409);
  const people = await peopleOf(workspaceId, business);
  const taken = await takenNames(workspaceId);
  const date = todayIn(business.timeZone, deps.now());
  const records = [];
  const saved = [];
  let folderUrl = "";
  const seriesUsed = [];

  for (const item of items) {
    const spec = cleanSpec(item.spec || {});
    const kind = spec.kind;
    const person = kind === "brand" ? null : people.find((entry) => entry.id === item.who) || null;
    const by = person?.name || business.name;
    const captions = cleanCaptions(item.captions || {}, kind);
    const alt = String(item.alt || spec.content.headline).slice(0, 240);
    const base = fileBase({ date, by, name: item.name || spec.content.headline });
    let media;
    let video = false;
    if (item.videoFileId) {
      const file = await deps.driveFile(workspaceId, item.videoFileId);
      const folder = await deps.driveFolder(workspaceId, [postsFolder(business)], { base: "media" });
      if (!file?.id || !file.parents?.includes(folder.folderId) || !/\.(mp4|mov|webm)$/i.test(file.name)) throw new StudioError("The video didn't arrive in Drive. Try saving again.");
      media = { name: file.name, id: file.id };
      taken.add(file.name.toLowerCase());
      video = true;
    }
    const files = [];
    let pngName = "";
    if (!video && item.painted) {
      // A poster the AI painted (the owner saw it and picked it): saved as it is, as a PNG.
      const sharp = await sharpModule();
      const png = await sharp(imageFromDataUrl(item.painted, "poster").bytes).resize(SQUARE, SQUARE, { fit: "cover" }).png().toBuffer();
      pngName = uniqueName(base, "png", taken);
      files.push({ name: pngName, mimeType: "image/png", bytes: png });
    } else if (!video) {
      const png = await renderDesign(workspaceId, businessId, { spec, photo: item.photo || "" });
      pngName = uniqueName(base, "png", taken);
      files.push({ name: pngName, mimeType: "image/png", bytes: png });
    } else if (item.cover) {
      // The video's cover (thumbnail), drawn in the brand's style.
      const png = await renderDesign(workspaceId, businessId, { spec, photo: item.photo || "" });
      files.push({ name: uniqueName(`${media.name.replace(/\.[^.]+$/, "")} cover`, "png", taken), mimeType: "image/png", bytes: png });
    }
    const mediaName = video ? media.name : pngName;
    const txtName = `${mediaName.replace(/\.[^.]+$/, "")}.txt`;
    files.push({ name: txtName, mimeType: "text/plain", bytes: Buffer.from(postText({ captions, alt, title: spec.content.headline, by, kind, media: mediaName }), "utf8") });
    const result = await deps.saveToDrive(workspaceId, [postsFolder(business)], files, { base: "media", versions: true });
    folderUrl = result.folderUrl || folderUrl;
    const picture = video ? media : result.files.find((file) => file.name === pngName);
    const txt = result.files.find((file) => file.name === txtName);
    const record = {
      fileId: picture.id, name: mediaName, video, businessId: business.id, txtFileId: txt?.id || "", txtVersion: txt?.version || "",
      captions, alt, kind, who: person?.id || "business", by, url: picture.url || "", createdAt: new Date(deps.now()).toISOString(),
    };
    records.push(record);
    saved.push({ name: mediaName, txtName, url: picture.url || "", video, kind, by, captions, title: spec.content.headline, apps: Object.keys(person ? person.accounts : business.accounts || {}) });
    if (spec.series && person) seriesUsed.push({ key: seriesKey(business.id, person.id, spec.series.name), number: spec.series.number });
  }

  await rememberSaved(workspaceId, business.id, records);
  if (seriesUsed.length) {
    await studioStore(workspaceId).mutate((document) => {
      for (const { key, number } of seriesUsed) document.series[key] = Math.max(document.series[key] || 0, number);
    });
  }

  let planned = { rows: 0, skipped: [] };
  if (plan) planned = await planInSheet(principal, business, people, saved, records);
  // The sheet is checked every minute for a while, so a post picked in Media gets its text quickly.
  const sheet = await deps.expectSheetEdits(workspaceId).catch(() => false);
  return { sheet, saved: saved.map(({ name, txtName, url, video }) => ({ name, txtName, url, video })), folderUrl, planned };
}

/** Rows in the posting sheet for the saved posts: one per account, a day apart from tomorrow, Ready unticked. */
async function planInSheet(principal, business, people, saved, records) {
  const choices = await deps.accounts(principal.workspaceId);
  const labels = accountLabels(choices.map((account) => ({ id: account.id, platform: account.platform, displayName: account.name, handle: account.handle })));
  const rows = [];
  const skipped = [];
  saved.forEach((post, index) => {
    const record = records[index];
    const person = record.who === "business" ? null : people.find((entry) => entry.id === record.who);
    const accounts = person ? person.accounts : business.accounts || {};
    const cadence = person ? person.cadence : business.cadence || {};
    const day = todayIn(business.timeZone, deps.now(), index + 1);
    const apps = ["instagram", "facebook", "linkedin", "x", ...(post.video ? ["youtube"] : [])];
    let added = 0;
    for (const app of apps) {
      const accountId = accounts[app]?.accountId;
      const label = accountId ? labels.get(accountId) : "";
      if (!label) continue;
      const text = app === "youtube" ? post.captions.youtube.description : post.captions[app];
      rows.push([day, cadence[app]?.times?.[0] || "10:00", SHEET_APP_NAMES[app], label, "", text, post.name, app === "youtube" ? post.captions.youtube.title : "", SHEET_KINDS[post.kind], false]);
      added += 1;
    }
    if (!added) skipped.push(post.by);
  });
  if (rows.length) {
    const headers = SHEET_HEADERS.slice(0, 10);
    await deps.addSheetRows(principal, [headers, ...rows]);
  }
  return { rows: rows.length, skipped: [...new Set(skipped)] };
}

// ---------------------------------------------------------------------------
// Ideas

export async function studioIdeas(workspaceId, businessId, { who = "business", kind = "brand", skip = [] } = {}) {
  const business = await readBusinessRecord(workspaceId, businessId);
  const people = await peopleOf(workspaceId, business);
  const safeKind = KINDS.includes(kind) ? kind : "brand";
  const person = safeKind === "brand" ? null : whoOf(business, people, who);
  const skipped = (Array.isArray(skip) ? skip : []).map((item) => String(item).slice(0, 120)).slice(0, 20);
  try {
    const ideas = readIdeas(await deps.ai(ideasPrompt({ business, skill: businessSkill(business), who: person, kind: safeKind, skip: skipped })));
    if (ideas.length) return { ideas };
  } catch {
    // Plain ideas below.
  }
  const type = businessType(business.type);
  const role = person ? type.team.find((item) => item.role === person.role) : null;
  return { ideas: fallbackIdeas({ business, kind: safeKind, topics: role?.topics || [], skip: skipped }), plain: true };
}

