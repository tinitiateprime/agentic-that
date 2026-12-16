// A business's brand kit and post styles, pure (no server, no browser APIs),
// so the website and the server use the same rules.
//
// Brand kit: the logo (uploaded, made by the AI, or plain letters), four
// colours (primary, accent, ink for text, paper for light backgrounds), a
// font pair, the handle and a short tagline.
//
// Styles: saved looks for posts (layout, light or dark, series name,
// signature). They belong to the business, so any of its people can use one.
//
// Branding by kind of post:
//   brand     the business's own post: logo, colours, name, handle
//   niche     a person's post about their work or the brand: branded too
//             (brand colours, small logo, "Name · Business")
//   personal  a person's own life: no logo, no brand colours, no business name

export const KINDS = ["brand", "niche", "personal"];
export const KIND_LABELS = { brand: "Business", niche: "Work", personal: "Personal" };

/** How much of the brand a kind of post shows. */
export function brandingFor(kind) {
  if (kind === "personal") return "none";
  if (kind === "niche") return "person";
  return "full";
}

// ---------------------------------------------------------------------------
// Fonts: pairs the post pictures can use (files in public/studio-fonts, open licences: SIL OFL).

export const FONT_PAIRS = [
  { id: "modern", label: "Modern", heading: "Poppins", headingWeight: 800, body: "Poppins", sample: "Poppins" },
  { id: "clean", label: "Clean", heading: "Inter", headingWeight: 800, body: "Inter", sample: "Inter" },
  { id: "bold", label: "Bold", heading: "Montserrat", headingWeight: 800, body: "Montserrat", sample: "Montserrat" },
  { id: "friendly", label: "Friendly", heading: "Nunito", headingWeight: 900, body: "Nunito", sample: "Nunito" },
  { id: "elegant", label: "Elegant", heading: "DM Serif Display", headingWeight: 400, body: "Inter", sample: "DM Serif Display" },
];
export const SIGNATURE_FONT = "Caveat";

export function fontPair(id) {
  return FONT_PAIRS.find((pair) => pair.id === id) || FONT_PAIRS[0];
}

/** A font pair that suits the kind of business, before the owner picks one. */
export function suggestedFontPair(type = "") {
  if (["salon", "clothing"].includes(type)) return "elegant";
  if (["gym"].includes(type)) return "bold";
  if (["restaurant", "creator"].includes(type)) return "friendly";
  if (["services", "online"].includes(type)) return "clean";
  return "modern";
}

// ---------------------------------------------------------------------------
// Colours

const HEX = /^#[0-9a-f]{6}$/i;

export function cleanHex(value, fallback = "") {
  let hex = String(value || "").trim().toLowerCase();
  if (/^#?[0-9a-f]{3}$/i.test(hex)) hex = `#${hex.replace("#", "").split("").map((c) => c + c).join("")}`;
  if (/^[0-9a-f]{6}$/i.test(hex)) hex = `#${hex}`;
  return HEX.test(hex) ? hex.toUpperCase() : fallback;
}

export function hexToRgb(hex) {
  const value = cleanHex(hex, "#000000").slice(1);
  return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16));
}

export function rgbToHex([r, g, b]) {
  return `#${[r, g, b].map((part) => Math.max(0, Math.min(255, Math.round(part))).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((part) => {
    const c = part / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Mixes two colours: amount 0 is a, 1 is b. */
export function mix(a, b, amount) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex(x.map((part, index) => part + (y[index] - part) * amount));
}

/** White or the ink colour, whichever reads better on the background. */
export function textOn(background, ink = "#111111") {
  return contrast(background, "#FFFFFF") >= contrast(background, ink) ? "#FFFFFF" : ink;
}

function hsl(hex) {
  const [r, g, b] = hexToRgb(hex).map((part) => part / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}

function fromHsl({ h, s, l }) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return rgbToHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

/** The same colour with its hue turned (degrees): a person's own accent from a shared style. */
export function shiftHue(hex, degrees) {
  const colour = hsl(hex);
  return fromHsl({ ...colour, h: (colour.h + degrees + 360) % 360 });
}

/**
 * The main colours of a logo, from its pixels (RGBA bytes, any size): the
 * most used colourful shades first, ignoring see-through, near-white and grey.
 */
export function paletteFromPixels(pixels, { max = 4 } = {}) {
  // Grouped by hue (shades of one green are one colour), bright colours
  // counting more than dull ones, so a small gold star still shows up.
  const buckets = new Map();
  for (let at = 0; at + 3 < pixels.length; at += 4) {
    if (pixels[at + 3] < 128) continue;
    const rgb = [pixels[at], pixels[at + 1], pixels[at + 2]];
    const { h, s, l } = hsl(rgbToHex(rgb));
    if (l > 0.92 || (s < 0.14 && l > 0.22)) continue; // white and greys (dark greys stay: they can be the ink)
    // Near-black is one "dark"; a deep but clearly coloured shade (a dark green, a navy) keeps its hue.
    const key = l <= 0.16 && s < 0.35 ? "dark" : `${Math.round(h / 20) % 18}:${l < 0.4 ? 0 : l < 0.7 ? 1 : 2}`;
    const bucket = buckets.get(key) || { weight: 0, best: null, bestScore: -1 };
    bucket.weight += 1 + s * 3;
    const score = s * (1 - Math.abs(l - 0.5));
    if (score > bucket.bestScore) { bucket.best = rgb; bucket.bestScore = score; }
    buckets.set(key, bucket);
  }
  const ranked = [...buckets.values()].sort((a, b) => b.weight - a.weight).map((bucket) => rgbToHex(bucket.best));
  const chosen = [];
  for (const hex of ranked) {
    if (chosen.every((other) => colourDistance(other, hex) > 70)) chosen.push(hex);
    if (chosen.length >= max) break;
  }
  return chosen;
}

function colourDistance(a, b) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return Math.sqrt(x.reduce((total, part, index) => total + (part - y[index]) ** 2, 0));
}

const primaryOf = (colourful) => colourful[0] || "";

/** Brand colours from a logo's palette: the most colourful main shade, a second one, ink and paper. */
export function coloursFromPalette(palette = [], fallback = DEFAULT_COLOURS) {
  // The logo's most used colour leads, even a deep one (a dark green logo is a green brand, not a brown one).
  const colourful = palette.filter((hex) => hsl(hex).s >= 0.25 && hsl(hex).l > 0.07 && hsl(hex).l < 0.85);
  const darks = palette.filter((hex) => hsl(hex).l <= 0.22 && hex !== primaryOf(colourful));
  const primary = colourful[0] || darks[0] || fallback.primary;
  // The accent: another colour of the logo, else a warm gold that suits most colours.
  const hueGap = (a, b) => {
    const gap = Math.abs(hsl(a).h - hsl(b).h) % 360;
    return Math.min(gap, 360 - gap);
  };
  const accent = colourful.find((hex) => hueGap(hex, primary) > 40 && colourDistance(hex, primary) > 90)
    || colourful.find((hex) => colourDistance(hex, primary) > 90)
    || (colourDistance(primary, "#F2B52C") > 90 ? "#F2B52C" : "#2E7D6B");
  const ink = darks[0] && darks[0] !== primary && hsl(darks[0]).s < 0.35 ? darks[0] : mix(primary, "#000000", 0.78);
  const paper = mix(primary, "#FFFFFF", 0.95);
  return { primary, accent, ink, paper };
}

export const DEFAULT_COLOURS = { primary: "#2E1F66", accent: "#F2B52C", ink: "#16123A", paper: "#F8F5EF" };

/** Starting colours for a kind of business, before there's a logo. */
const TYPE_COLOURS = {
  restaurant: { primary: "#B4441C", accent: "#F2B52C", ink: "#2B1A10", paper: "#FBF5EC" },
  clothing: { primary: "#7A2E4F", accent: "#E8B4A0", ink: "#24141C", paper: "#FBF6F3" },
  salon: { primary: "#8E3D6B", accent: "#E9B949", ink: "#26121F", paper: "#FCF6F8" },
  gym: { primary: "#111827", accent: "#E5FF3D", ink: "#0B0F19", paper: "#F4F5F7" },
  shop: { primary: "#0F6E5C", accent: "#F4A62A", ink: "#0C231E", paper: "#F3F8F6" },
  services: { primary: "#1D4ED8", accent: "#F59E0B", ink: "#0F172A", paper: "#F5F7FB" },
  creator: { primary: "#6D28D9", accent: "#F472B6", ink: "#1E1033", paper: "#F8F5FF" },
  online: { primary: "#0E7490", accent: "#FB923C", ink: "#0B2530", paper: "#F2F9FB" },
};

export function startingColours(type = "") {
  return TYPE_COLOURS[type] || DEFAULT_COLOURS;
}

// ---------------------------------------------------------------------------
// The brand kit

const text = (value, limit) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);

/** The empty brand kit for a business. */
export function emptyBrand(business = {}) {
  return {
    ready: false,
    colours: { ...startingColours(business.type) },
    fonts: suggestedFontPair(business.type),
    handle: "",
    tagline: "",
    website: text(business.profile?.website, 120),
    showName: true,
    logo: null,
    updatedAt: null,
  };
}

/**
 * A brand kit as saved: only known fields, safe values. `logo` is kept as the
 * server set it (source, size, whether it already shows the name, version).
 */
export function cleanBrand(input = {}, current = {}) {
  const base = { ...emptyBrand(), ...current };
  const colours = { ...base.colours };
  for (const key of ["primary", "accent", "ink", "paper"]) {
    if (input.colours?.[key] !== undefined) colours[key] = cleanHex(input.colours[key], colours[key]);
  }
  const handle = input.handle !== undefined ? text(input.handle, 40).replace(/\s+/g, "").replace(/^@*/, "") : base.handle;
  const logo = base.logo ? { ...base.logo, palette: (Array.isArray(base.logo.palette) ? base.logo.palette : []).map((hex) => cleanHex(hex)).filter(Boolean).slice(0, 4) } : null;
  if (logo && input.logoShowsName !== undefined) logo.showsName = Boolean(input.logoShowsName);
  return {
    ready: input.ready !== undefined ? Boolean(input.ready) : Boolean(base.ready),
    colours,
    fonts: input.fonts !== undefined ? fontPair(input.fonts).id : fontPair(base.fonts).id,
    handle,
    tagline: input.tagline !== undefined ? text(input.tagline, 60) : base.tagline,
    website: input.website !== undefined ? text(input.website, 120) : base.website,
    // Whether posts type the business's name beside the logo (off when the logo is enough).
    showName: input.showName !== undefined ? Boolean(input.showName) : base.showName !== false,
    logo,
    updatedAt: base.updatedAt || null,
  };
}

/** What a picture needs to draw the brand. */
export function brandForDrawing(brand, business = {}) {
  const pair = fontPair(brand?.fonts);
  return {
    name: text(business.name, 60) || "Your business",
    handle: brand?.handle ? `@${brand.handle}` : "",
    tagline: brand?.tagline || "",
    colours: { ...DEFAULT_COLOURS, ...(brand?.colours || {}) },
    heading: pair.heading,
    headingWeight: pair.headingWeight,
    body: pair.body,
    showName: brand?.showName !== false,
    logo: brand?.logo ? { version: brand.logo.version || "", width: brand.logo.width || 1, height: brand.logo.height || 1, showsName: Boolean(brand.logo.showsName) } : null,
  };
}

// ---------------------------------------------------------------------------
// Styles: saved looks. Every business has three built in; owners add their own.

// Every layout a post picture can have. `photo`: needs a photo (the owner's or
// the AI's). `best`: what it suits (the AI art director reads this). `logo`:
// where the business's logo can go on it, the first the usual place.
export const LAYOUTS = {
  poster: { label: "Bold poster", kinds: ["brand"], best: "a short, strong message; with a photo, the photo sits in a tilted card", logo: ["bar", "top", "badge"] },
  announce: { label: "Announcement", kinds: ["brand", "niche"], best: "news: something is ready, new, open, back, on today", logo: ["stamp", "top"] },
  bigtype: { label: "Big words", kinds: ["brand", "niche"], best: "a punchy line of 2 to 6 words, said loud", logo: ["top", "badge"] },
  hero: { label: "Photo poster", kinds: ["brand", "niche"], photo: true, best: "showing things people can see (dishes, products, a place) with a clear message", logo: ["top", "badge", "bar"] },
  plate: { label: "Spotlight", kinds: ["brand"], photo: true, best: "one star thing (a dish, a product) in a round spotlight", logo: ["top", "bar", "badge"] },
  split: { label: "Side by side", kinds: ["brand", "niche"], photo: true, best: "a photo with a few words or points beside it", logo: ["top", "badge"] },
  menu: { label: "Menu card", kinds: ["brand", "niche"], photo: true, best: "a list of items (dishes, products, services) with a photo", logo: ["top", "bar"] },
  photo: { label: "Full photo", kinds: ["brand", "niche"], photo: true, best: "a beautiful photo that speaks for itself", logo: ["pill", "badge"] },
  magazine: { label: "Cover", kinds: ["brand"], photo: true, best: "a premium, magazine-cover feel; the business's name big at the top", logo: ["masthead"] },
  banner: { label: "Ribbon", kinds: ["brand", "niche"], photo: true, best: "a photo with a bold, eye-catching message across it", logo: ["pill", "badge"] },
  frame: { label: "Framed photo", kinds: ["brand", "niche"], photo: true, best: "a photo with a headline above it", logo: ["bar", "top"] },
  steps: { label: "Steps", kinds: ["brand", "niche"], best: "a how-to in 2 to 4 steps", logo: ["bar", "top"] },
  list: { label: "Checklist", kinds: ["brand", "niche"], best: "tips or reasons, 2 to 4 short points", logo: ["bar", "top"] },
  compare: { label: "This vs that", kinds: ["brand", "niche"], best: "a mistake against the right way", logo: ["bar", "top"] },
  stat: { label: "Big number", kinds: ["brand", "niche"], best: "a true number from the details", logo: ["bar", "top"] },
  quote: { label: "Quote", kinds: ["brand", "niche"], best: "a saying, a tip or a customer's words given by the owner", logo: ["bar", "top"] },
  notes: { label: "Notes card", kinds: ["niche"], best: "a person's tip or lesson, in their own series", logo: ["corner"] },
  personal: { label: "Personal note", kinds: ["personal"], best: "a personal thought", logo: [] },
  personalPhoto: { label: "Personal photo", kinds: ["personal"], photo: true, best: "a personal moment in a photo", logo: [] },
};
export const THEMES = ["light", "dark", "brand", "accent"];
export const THEME_LABELS = { light: "Light", dark: "Dark", brand: "Brand colour", accent: "Second colour" };

/** The names of a layout's four arrangements (spec.variant 0–3), shown under each design. */
const ARRANGEMENT_NAMES = {
  photo: ["Words below", "Words on top", "Colour frame", "Colour card"],
  banner: ["Tilted low", "Tilted high", "Straight band", "Tapes"],
  magazine: ["Classic cover", "Centred cover", "Colour masthead", "Cover lines"],
  hero: ["Photo below", "Photo on top", "Photo below", "Photo on top"],
  menu: ["Photo on top", "Photo below", "Photo on top", "Photo below"],
  split: ["Photo left", "Photo right", "Curved left", "Curved right"],
  frame: ["Photo below", "Photo on top", "Tilted below", "Tilted on top"],
  plate: ["Circle right", "Circle left", "Circle right", "Circle left"],
};

/** What a design is called: its layout, then its arrangement (or its colours when the layout has one arrangement). */
export function designName(spec) {
  const layout = LAYOUTS[spec?.layout]?.label || "Design";
  const arrangement = ARRANGEMENT_NAMES[spec?.layout]?.[Number(spec?.variant) || 0];
  return `${layout} · ${arrangement || THEME_LABELS[spec?.theme] || ""}`;
}

/** Where the logo can sit: a footer bar, a header, a big round badge, centred on top, on the photo, or as a masthead. */
export const LOGO_SPOTS = ["bar", "top", "badge", "stamp", "pill", "masthead", "corner"];
/** Background touches. */
export const DECORS = ["rings", "dots", "blob", "stripes", "arch", "confetti", "icons", "lines", "grid", "none"];

// Each kind of business gets its own feel, and two of the same kind still
// differ: their id picks the order of touches, the corners and the sticker.
const HOUSE = {
  restaurant: { decors: ["icons", "dots", "blob", "arch"], radius: ["round", "soft"], stickers: ["burst", "circle"] },
  clothing: { decors: ["lines", "arch", "blob", "none"], radius: ["sharp", "soft"], stickers: ["tag", "circle"] },
  salon: { decors: ["lines", "arch", "blob", "dots"], radius: ["round", "soft"], stickers: ["circle", "tag"] },
  gym: { decors: ["stripes", "grid", "none", "rings"], radius: ["sharp", "soft"], stickers: ["tag", "burst"] },
  shop: { decors: ["confetti", "dots", "blob", "rings"], radius: ["round", "soft"], stickers: ["burst", "tag"] },
  services: { decors: ["grid", "rings", "lines", "dots"], radius: ["soft", "sharp"], stickers: ["tag", "circle"] },
  creator: { decors: ["confetti", "blob", "rings", "stripes"], radius: ["round", "soft"], stickers: ["burst", "circle"] },
  online: { decors: ["grid", "dots", "blob", "rings"], radius: ["soft", "round"], stickers: ["tag", "circle"] },
};
const HOUSE_DEFAULT = { decors: ["rings", "dots", "blob", "grid"], radius: ["soft", "round"], stickers: ["circle", "tag"] };

function seedOf(value) {
  let hash = 2166136261;
  for (const char of String(value || "")) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash;
}

/** A business's own look: its touches (best first), corner shape and sticker shape. */
export function houseStyle({ type = "", id = "" } = {}) {
  const base = HOUSE[type] || HOUSE_DEFAULT;
  const seed = seedOf(id);
  const turn = seed % base.decors.length;
  return {
    decors: [...base.decors.slice(turn), ...base.decors.slice(0, turn)],
    radius: base.radius[(seed >> 3) % base.radius.length],
    sticker: base.stickers[(seed >> 5) % base.stickers.length],
  };
}

const BUILT_IN = [
  { id: "builtin-brand", name: "Bold & clean", owner: "business", kinds: ["brand"], layout: "auto", theme: "light", series: "", signature: false, builtIn: true },
  { id: "builtin-notes", name: "Notes card", owner: "any", kinds: ["niche"], layout: "notes", theme: "dark", series: "Notes", signature: true, builtIn: true },
  { id: "builtin-personal", name: "Personal", owner: "any", kinds: ["personal"], layout: "personal", theme: "light", series: "", signature: true, builtIn: true },
];

export function builtInStyles() {
  return BUILT_IN.map((style) => ({ ...style, kinds: [...style.kinds] }));
}

/** A style as saved. */
export function cleanStyle(input = {}, { id, owner = "business", now = Date.now() } = {}) {
  const kinds = (Array.isArray(input.kinds) ? input.kinds : [input.kind || "brand"]).filter((kind) => KINDS.includes(kind));
  const layout = input.layout === "auto" || LAYOUTS[input.layout] ? input.layout : "auto";
  return {
    id: id || text(input.id, 40) || `style-${now.toString(36)}`,
    name: text(input.name, 40) || "My style",
    owner: text(input.owner || owner, 60) || "business",
    kinds: kinds.length ? [...new Set(kinds)] : ["brand"],
    layout,
    theme: THEMES.includes(input.theme) ? input.theme : "light",
    series: text(input.series, 28),
    signature: Boolean(input.signature),
    accent: cleanHex(input.accent, ""),
    note: text(input.note, 200),
    builtIn: false,
    createdAt: input.createdAt || new Date(now).toISOString(),
  };
}

/** The styles a post of this kind can use, with whose they are ("Ritika's"). */
export function stylesFor(kind, styles = [], { people = [], who = "business" } = {}) {
  const names = new Map(people.map((person) => [person.id, person.name]));
  return [...builtInStyles(), ...styles]
    .filter((style) => style.kinds.includes(kind))
    .map((style) => ({
      ...style,
      ownerName: style.owner === "business" || style.owner === "any" ? "" : names.get(style.owner) || "",
      mine: style.owner === who,
    }))
    .sort((a, b) => Number(b.mine) - Number(a.mine) || Number(a.builtIn) - Number(b.builtIn));
}

/**
 * A style used by someone else than its owner: the same look with their own
 * name and signature, and a slightly different accent so feeds don't look copied.
 */
export function styleForPerson(style, { who, ownerName = "", name = "" } = {}) {
  if (!style || style.builtIn || style.owner === "business" || style.owner === who) return style;
  const series = ownerName && style.series.toLowerCase().includes(ownerName.toLowerCase())
    ? style.series.replace(new RegExp(ownerName, "i"), name).slice(0, 28)
    : style.series;
  return { ...style, series, accentShift: 28 };
}
