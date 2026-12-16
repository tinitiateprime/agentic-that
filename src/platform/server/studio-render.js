// Draws the post pictures on the server: the templates (studio/templates.js)
// with the brand's fonts (public/studio-fonts, open licences; the brand kit's
// font cards use them too) and Lucide icons, through Next's ImageResponse
// (satori + resvg). About a second a picture.

import { readFile } from "node:fs/promises";
import path from "node:path";
import opentype from "opentype.js";
import { createElement } from "react";
import {
  BadgeCheck, Baby, BookOpen, Briefcase, Building2, Cake, Calculator, CalendarDays, Camera, Car, Check, ChefHat, Clock, Code, Coffee,
  Dumbbell, Flower2, Gift, GraduationCap, Heart, HeartPulse, House, Laptop, Leaf, Lightbulb, MapPin, Megaphone, MessageCircle, Music,
  PartyPopper, PawPrint, PenLine, Rocket, Scissors, Shirt, ShoppingBag, Smile, Sparkles, Star, Stethoscope, Sun, Tag, Target,
  TrendingUp, Trophy, Users, Utensils, Wrench, X, Zap,
} from "lucide-react";
import { drawLettersLogo, drawLogoOverlay, drawPost, drawProfilePicture, SIZE, useMeasurer } from "../studio/templates.js";

const ICONS = {
  sparkles: Sparkles, star: Star, heart: Heart, lightbulb: Lightbulb, target: Target, rocket: Rocket, trophy: Trophy, gift: Gift,
  calendar: CalendarDays, clock: Clock, "map-pin": MapPin, users: Users, smile: Smile, check: Check, "trending-up": TrendingUp,
  zap: Zap, sun: Sun, leaf: Leaf, coffee: Coffee, utensils: Utensils, "chef-hat": ChefHat, cake: Cake, shirt: Shirt, scissors: Scissors,
  flower: Flower2, dumbbell: Dumbbell, "heart-pulse": HeartPulse, stethoscope: Stethoscope, "graduation-cap": GraduationCap,
  book: BookOpen, briefcase: Briefcase, laptop: Laptop, code: Code, pen: PenLine, camera: Camera, music: Music, home: House,
  building: Building2, car: Car, wrench: Wrench, calculator: Calculator, "shopping-bag": ShoppingBag, tag: Tag, megaphone: Megaphone,
  message: MessageCircle, "badge-check": BadgeCheck, party: PartyPopper, baby: Baby, paw: PawPrint, x: X,
};

const FONT_FILES = [
  ["Poppins", 400, "poppins-400"], ["Poppins", 600, "poppins-600"], ["Poppins", 800, "poppins-800"],
  ["Inter", 400, "inter-400"], ["Inter", 600, "inter-600"], ["Inter", 800, "inter-800"],
  ["Montserrat", 400, "montserrat-400"], ["Montserrat", 600, "montserrat-600"], ["Montserrat", 800, "montserrat-800"],
  ["Nunito", 400, "nunito-400"], ["Nunito", 700, "nunito-700"], ["Nunito", 900, "nunito-900"],
  ["DM Serif Display", 400, "dm-serif-display-400"],
  ["Caveat", 700, "caveat-700"],
];

let fontsLoading = null;

function fontDirectory() {
  return path.join(process.cwd(), "public", "studio-fonts");
}

async function fonts() {
  fontsLoading ||= Promise.all(FONT_FILES.map(async ([name, weight, file]) => ({
    name, weight, style: "normal", data: await readFile(path.join(fontDirectory(), `${file}.woff`)),
  }))).then((loaded) => {
    useMeasurer(measurerFor(loaded));
    return loaded;
  }).catch((error) => {
    fontsLoading = null;
    throw error;
  });
  return fontsLoading;
}

/** Word widths from the real fonts, so the text on a picture is sized to fit exactly. */
function measurerFor(loaded) {
  const parsed = loaded.map((font) => {
    try {
      const bytes = font.data.buffer.slice(font.data.byteOffset, font.data.byteOffset + font.data.byteLength);
      return { name: font.name, weight: font.weight, font: opentype.parse(bytes) };
    } catch {
      return null;
    }
  }).filter(Boolean);
  const widths = new Map();
  return (value, family, weight = 400) => {
    const choices = parsed.filter((item) => item.name === family);
    if (!choices.length) return NaN;
    const chosen = choices.reduce((best, item) => (Math.abs(item.weight - weight) < Math.abs(best.weight - weight) ? item : best));
    const key = `${family}|${chosen.weight}|${value}`;
    if (!widths.has(key)) {
      widths.set(key, chosen.font.getAdvanceWidth(value, 1, { kerning: true }));
      if (widths.size > 5000) widths.delete(widths.keys().next().value);
    }
    return widths.get(key);
  };
}

const iconCache = new Map();
const ATTRIBUTE_NAMES = { className: "class", viewBox: "viewBox" };
const escapeAttribute = (value) => String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * An icon element as SVG text. (Next doesn't allow react-dom/server in API
 * routes, and Lucide icons are only plain shapes: this walks the element.)
 */
function svgMarkup(element) {
  if (element === null || element === undefined || element === false) return "";
  if (Array.isArray(element)) return element.map(svgMarkup).join("");
  if (typeof element !== "object") return escapeAttribute(element);
  const { type, props = {} } = element;
  if (typeof type === "object" && typeof type?.render === "function") return svgMarkup(type.render(props, null));
  if (typeof type === "function") return svgMarkup(type(props));
  const attributes = Object.entries(props)
    .filter(([name, value]) => name !== "children" && value !== undefined && value !== null && value !== false && typeof value !== "function" && typeof value !== "object")
    .map(([name, value]) => `${ATTRIBUTE_NAMES[name] || name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}="${escapeAttribute(value)}"`)
    .join(" ");
  return `<${type}${attributes ? ` ${attributes}` : ""}>${svgMarkup(props.children)}</${type}>`;
}

/** An icon as a picture (SVG data URL), in one colour. */
export function iconSource(name, color, size) {
  const Icon = ICONS[name] || Sparkles;
  const key = `${name}|${color}|${size}`;
  if (!iconCache.has(key)) {
    const svg = svgMarkup(createElement(Icon, { color, size, strokeWidth: 2.2, xmlns: "http://www.w3.org/2000/svg" }));
    iconCache.set(key, `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
    if (iconCache.size > 500) iconCache.delete(iconCache.keys().next().value);
  }
  return iconCache.get(key);
}

let ImageResponseImpl = null;
export const renderTestHooks = {
  use(Impl) {
    ImageResponseImpl = Impl;
  },
};

async function imageResponse() {
  if (!ImageResponseImpl) ImageResponseImpl = (await import("next/og")).ImageResponse;
  return ImageResponseImpl;
}

async function toPng(tree, width, height) {
  const ImageResponse = await imageResponse();
  const response = new ImageResponse(tree, { width, height, fonts: await fonts() });
  return Buffer.from(await response.arrayBuffer());
}

/**
 * One post picture as PNG bytes.
 * @param {any} spec  a checked design (studio-model designSpec, cleaned by the server)
 * @param {{ logo?: string, photo?: string }} assets  data URLs
 */
export async function renderPost(spec, { logo = "", photo = "" } = {}) {
  await fonts();
  const tree = drawPost(spec, { logo, photo, icon: iconSource });
  return toPng(tree, SIZE, SIZE);
}

/** The real logo and name on a see-through square, laid over a poster the AI painted. */
export async function renderLogoOverlay(spec, { logo = "" } = {}) {
  await fonts();
  return toPng(drawLogoOverlay(spec, { logo, icon: iconSource }), SIZE, SIZE);
}

/** The letters logo (transparent background), 1024 px. */
export async function renderLettersLogo(brand) {
  return toPng(drawLettersLogo(brand, 1024), 1024, 1024);
}

/** The logo centred on a square, for profile pictures. */
export async function renderProfilePicture({ logoSrc, width, height, background }, size = 1080) {
  return toPng(drawProfilePicture({ logoSrc, width, height, background }, size), size, size);
}
