// The post pictures: one square 1080 × 1080 picture per post that works on
// every app. Each layout is a tree of boxes for the server's picture maker
// (Next's ImageResponse / satori: flexbox only, every box with more than one
// child is display:flex). Pure: the server passes the logo, the photo and an
// icon maker in `assets`.
//
// Branding follows the kind of post (brand-model.js brandingFor):
//   full    logo, brand colours, name, handle, call to action
//   person  brand colours, a small logo, "Name · Business", their signature
//   none    a personal post: no logo, no brand colours, no business name
//
// A design also says where the logo goes (spec.logoAt: a footer bar, a header,
// a big badge, a centred stamp), the business's background touch (spec.decor),
// its corner shape (spec.radius) and sticker shape (spec.stickerShape), so two
// businesses never get the same-looking posts.

import { createElement as h } from "react";
import { contrast, luminance, mix, shiftHue, textOn } from "./brand-model.js";

export const SIZE = 1080;
const PAD = 76;

// ---------------------------------------------------------------------------
// Colours

const PERSONAL = {
  light: { bg: "#FAF6F0", ink: "#2A2420", soft: "#EFE5D8", accent: "#B85C38", muted: "#6F635A", card: "#FFFFFF" },
  dark: { bg: "#1E1A17", ink: "#F7F0E7", soft: "#2E2824", accent: "#E8A660", muted: "#BDB1A4", card: "#2A2420" },
};

function readable(colour, background, minimum = 3) {
  if (contrast(colour, background) >= minimum) return colour;
  const toward = luminance(background) > 0.4 ? "#000000" : "#FFFFFF";
  for (let step = 0.1; step <= 1; step += 0.1) {
    const next = mix(colour, toward, step);
    if (contrast(next, background) >= minimum) return next;
  }
  return toward;
}

/** The colours one picture uses, from the brand and the theme (light, dark, brand colour). */
export function paletteOf(spec) {
  if (spec.branding === "none") {
    const base = PERSONAL[spec.theme === "dark" ? "dark" : "light"];
    return { ...base, onAccent: textOn(base.accent, base.ink), highlight: base.accent, eyebrow: base.accent, line: mix(base.bg, base.ink, 0.15), footerBg: base.bg, footerInk: base.ink, stickerBg: base.accent, stickerInk: textOn(base.accent, base.ink) };
  }
  const c = spec.brand.colours;
  const primary = c.primary;
  const accent = spec.accentShift ? shiftHue(c.accent, spec.accentShift) : c.accent;
  let ink = c.ink;
  let paper = c.paper;
  if (contrast(ink, paper) < 7) ink = readable(ink, paper, 7);
  if (spec.theme === "dark") {
    let bg = luminance(primary) < 0.06 ? primary : mix(primary, "#000000", 0.55);
    if (contrast("#FFFFFF", bg) < 8) bg = mix(bg, "#000000", 0.4);
    return {
      bg, ink: "#FFFFFF", muted: mix("#FFFFFF", bg, 0.3), soft: mix(bg, "#FFFFFF", 0.08), card: mix(bg, "#FFFFFF", 0.1),
      accent: readable(accent, bg, 3), onAccent: textOn(readable(accent, bg, 3), bg), eyebrow: readable(accent, bg, 4.5),
      highlight: readable(accent, bg, 3), primary: readable(primary, bg, 2), line: mix(bg, "#FFFFFF", 0.18),
      footerBg: mix(bg, "#FFFFFF", 0.06), footerInk: "#FFFFFF", second: readable(primary, bg, 2),
      stickerBg: readable(accent, bg, 3), stickerInk: textOn(readable(accent, bg, 3), ink),
    };
  }
  if (spec.theme === "accent") {
    const bg = accent;
    const fg = textOn(bg, ink);
    const lead = contrast(primary, bg) >= 3 ? primary : fg;
    const card = fg === "#FFFFFF" ? mix(bg, "#000000", 0.16) : mix(bg, "#FFFFFF", 0.6);
    return {
      bg, ink: fg, muted: mix(fg, bg, 0.3), soft: mix(bg, fg === "#FFFFFF" ? "#000000" : "#FFFFFF", 0.14), card,
      accent: lead, onAccent: textOn(lead, ink), highlight: lead, primary: lead, eyebrow: fg === "#FFFFFF" ? fg : lead, line: mix(bg, fg, 0.22),
      footerBg: "#FFFFFF", footerInk: ink, marker: lead === fg ? mix(bg, fg, 0.3) : "", second: lead,
      stickerBg: contrast(primary, bg) >= 1.6 ? primary : ink, stickerInk: textOn(contrast(primary, bg) >= 1.6 ? primary : ink, ink),
    };
  }
  if (spec.theme === "brand") {
    const bg = primary;
    const fg = textOn(bg, ink);
    const highlight = contrast(accent, bg) >= 3 ? accent : fg;
    return {
      bg, ink: fg, muted: mix(fg, bg, 0.28), soft: mix(bg, fg, 0.1), card: mix(bg, fg, 0.12),
      accent: highlight, onAccent: textOn(highlight, ink), highlight, primary: fg, eyebrow: fg, line: mix(bg, fg, 0.25),
      footerBg: "#FFFFFF", footerInk: ink, marker: highlight === fg ? mix(bg, fg, 0.3) : "",
      stickerBg: contrast(accent, bg) >= 1.6 ? accent : "#FFFFFF", stickerInk: textOn(contrast(accent, bg) >= 1.6 ? accent : "#FFFFFF", ink),
    };
  }
  return {
    bg: paper, ink, muted: mix(ink, paper, 0.35), soft: mix(paper, primary, 0.08), card: "#FFFFFF",
    accent: readable(primary, paper, 3), onAccent: textOn(readable(primary, paper, 3), ink),
    highlight: readable(primary, paper, 3), primary: readable(primary, paper, 3), second: accent, eyebrow: readable(primary, paper, 4.5),
    line: mix(paper, ink, 0.14), footerBg: "#FFFFFF", footerInk: ink, marker: mix(accent, paper, 0.35),
    stickerBg: contrast(accent, paper) >= 1.5 ? accent : primary, stickerInk: textOn(contrast(accent, paper) >= 1.5 ? accent : primary, ink),
  };
}

// ---------------------------------------------------------------------------
// Text that fits: the biggest size at which the words wrap into the lines allowed.

// The server measures words with the real fonts (studio-render.js sets this);
// without it (tests), an average letter width is used.
const WIDTH_FACTOR = { Poppins: 0.56, Montserrat: 0.6, Inter: 0.53, Nunito: 0.5, "DM Serif Display": 0.45, Caveat: 0.38 };
let measurer = null;

/** measure(text, font, weight) → width at font size 1. */
export function useMeasurer(measure) {
  measurer = measure;
}

function widthOf(value, font, weight) {
  if (measurer) {
    const measured = measurer(value, font, weight);
    if (Number.isFinite(measured)) return measured;
  }
  return value.length * (WIDTH_FACTOR[font] || 0.55);
}

/** How words wrap at a size: the number of lines, and whether the last line is one short word. */
export function wrap(textValue, { size, width, font = "Poppins", weight = 400, spacing = 0, gap = null }) {
  const all = String(textValue || "").split(/\s+/).filter(Boolean);
  const space = gap === null ? widthOf(" ", font, weight) * size : gap * size;
  const lines = [];
  let current = [];
  let used = 0;
  for (const word of all) {
    const wordWidth = (widthOf(word, font, weight) + spacing * word.length) * size;
    if (current.length && used + space + wordWidth > width) {
      lines.push(current);
      current = [word];
      used = wordWidth;
    } else {
      used += (current.length ? space : 0) + wordWidth;
      current.push(word);
    }
    if (wordWidth > width) return { lines: 99, orphan: false };
  }
  if (current.length) lines.push(current);
  const last = lines[lines.length - 1] || [];
  return { lines: lines.length, orphan: lines.length > 1 && last.length === 1 && last[0].length < 9 };
}

/**
 * A headline split into lines: every way of breaking its words into 1 to
 * `lines` lines is tried, and the one with the biggest, most even text wins
 * (a lone short word like "No" on its own line loses). Headlines are short,
 * so this is a few dozen tries.
 */
export function layoutHeadline(textValue, { width, lines: maxLines, max, min = 28, font = "Poppins", weight = 700, spacing = 0, gap = 0.24 }) {
  const all = String(textValue || "").split(/\s+/).filter(Boolean);
  if (!all.length) return { size: max, lines: [] };
  const wordWidth = all.map((word) => widthOf(word, font, weight) + spacing * word.length);
  const lineWidth = (from, to) => wordWidth.slice(from, to).reduce((total, value) => total + value, 0) + gap * (to - from - 1);
  let best = null;
  const consider = (breaks) => {
    const edges = [0, ...breaks, all.length];
    const widths = edges.slice(1).map((end, index) => lineWidth(edges[index], end));
    const size = Math.min(max, Math.floor(width / Math.max(...widths)));
    if (size < min && best) return;
    const evenness = widths.length > 1 ? Math.min(...widths) / Math.max(...widths) : 1;
    let score = Math.max(size, 1) * (0.7 + 0.3 * evenness);
    edges.slice(1).forEach((end, index) => {
      const count = end - edges[index];
      if (widths.length > 1 && count === 1 && all[edges[index]].length <= 4) score *= 0.78;
    });
    if (!best || score > best.score) best = { score, size: Math.max(min, size), breaks: edges };
  };
  const choose = (from, left, picked) => {
    if (left === 0) { consider(picked); return; }
    for (let at = from; at <= all.length - left; at += 1) choose(at + 1, left - 1, [...picked, at]);
  };
  for (let count = 1; count <= Math.min(maxLines, all.length); count += 1) choose(1, count - 1, []);
  const rows = best.breaks.slice(1).map((end, index) => all.slice(best.breaks[index], end));
  return { size: best.size, lines: rows };
}

/**
 * The biggest size at which the words fit the lines allowed. Fewer lines win
 * when the text stays almost as big, and a lone short word on the last line is avoided.
 */
export function fitSize(textValue, { width, lines, max, min = 28, font = "Poppins", weight = 400, spacing = 0 }) {
  for (let target = 1; target <= lines; target += 1) {
    for (let size = max; size >= min; size -= 2) {
      const laid = wrap(textValue, { size, width, font, weight, spacing });
      if (laid.lines <= target && !laid.orphan) {
        if (target === lines || size >= max * 0.8) return size;
        break;
      }
    }
  }
  for (let size = max; size >= min; size -= 2) {
    if (wrap(textValue, { size, width, font, weight, spacing }).lines <= lines) return size;
  }
  return min;
}

// ---------------------------------------------------------------------------
// Pieces

const box = (style, ...children) => h("div", { style: { display: "flex", ...style } }, ...children.flat().filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
const words = (value) => String(value || "").split(/\s+/).filter(Boolean);
const W = SIZE - PAD * 2;

/** Corner roundness in the business's own shape (round, soft or sharp). */
function R(spec, size) {
  if (spec.radius === "sharp") return Math.round(size * 0.18);
  if (spec.radius === "round") return Math.round(size * 1.35);
  return size;
}

const headingWeight = (spec, bold = 800) => (spec.brand.headingWeight === 400 ? 400 : bold);
/** Whether the business's name is typed beside its logo (the owner can turn it off when the logo is enough). */
const named = (spec) => spec.brand.showName !== false;

/** A headline in its chosen lines, the highlighted words coloured (or marked underneath). */
function Headline({ value, highlight = "", size, rows = null, color, accent, font, weight, marker = "", lineHeight = 1.06, align = "flex-start" }) {
  const all = words(value);
  const lines = rows || [all];
  const mark = words(highlight).map((word) => word.toLowerCase());
  let start = -1;
  if (mark.length) {
    for (let at = 0; at + mark.length <= all.length; at += 1) {
      if (mark.every((word, index) => all[at + index].toLowerCase() === word)) { start = at; break; }
    }
  }
  let index = -1;
  return box(
    { flexDirection: "column", alignItems: align, fontFamily: font, fontWeight: weight, fontSize: size, lineHeight, color, letterSpacing: font === "DM Serif Display" ? "-0.01em" : "-0.035em" },
    lines.map((row, rowIndex) => box({ key: rowIndex, flexWrap: rows ? "nowrap" : "wrap", justifyContent: align },
      row.map((word, wordIndex) => {
        index += 1;
        const lit = start >= 0 && index >= start && index < start + mark.length;
        return h("span", {
          key: wordIndex,
          style: {
            marginRight: wordIndex === row.length - 1 ? 0 : size * 0.24,
            color: lit && !marker ? accent : color,
            ...(lit && marker ? { backgroundImage: `linear-gradient(180deg, transparent 58%, ${marker} 58%, ${marker} 92%, transparent 92%)` } : {}),
          },
        }, word);
      }))),
  );
}

function Eyebrow({ value, color, font, size = 26, align = "flex-start" }) {
  if (!value) return null;
  return box({ fontFamily: font, fontWeight: 600, fontSize: size, letterSpacing: "0.16em", color, textTransform: "uppercase", justifyContent: align }, value);
}

function Pill({ value, bg, color, font, size = 26, border = "", self = "flex-start", weight = 600 }) {
  if (!value) return null;
  return box({ alignSelf: self, alignItems: "center", padding: `${size * 0.5}px ${size * 1.05}px`, borderRadius: 999, background: bg, color, fontFamily: font, fontWeight: weight, fontSize: size, ...(border ? { border: `3px solid ${border}` } : {}) }, value);
}

function Icon({ assets, name, color, size }) {
  const src = assets.icon?.(name, color, size);
  return src ? h("img", { src, width: size, height: size }) : null;
}

/** A photo filling its box (cropped, never stretched). Drawn without clipping: clipping a photo is slow. */
function Photo({ assets, width, height, radius = 0, style = {} }) {
  const corners = typeof radius === "number" ? (radius ? { borderRadius: radius } : {}) : { borderRadius: radius };
  if (!assets.photo) return box({ width, height, background: "#2A2A2A", flexShrink: 0, ...corners, ...style });
  return h("img", { src: assets.photo, width, height, style: { width, height, objectFit: "cover", flexShrink: 0, ...corners, ...style } });
}

/** The logo in a round white badge (or the business's initials in its colour). */
function LogoBadge({ spec, assets, size = 96, ring = "" }) {
  const logo = spec.brand.logo;
  const inner = size * 0.78;
  if (assets.logo && logo) {
    const ratio = (logo.width || 1) / (logo.height || 1);
    const width = ratio >= 1 ? inner : inner * ratio;
    const height = ratio >= 1 ? inner / ratio : inner;
    return box({ width: size, height: size, borderRadius: size, background: "#FFFFFF", alignItems: "center", justifyContent: "center", flexShrink: 0, ...(ring ? { border: `${Math.max(3, Math.round(size / 26))}px solid ${ring}` } : {}) },
      h("img", { src: assets.logo, width, height }));
  }
  const initials = (spec.brand.name.match(/\p{L}+/gu) || ["A"]).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  return box({ width: size, height: size, borderRadius: size, background: spec.brand.colours.primary, color: textOn(spec.brand.colours.primary), alignItems: "center", justifyContent: "center", flexShrink: 0, fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight, fontSize: size * 0.4, ...(ring ? { border: `${Math.max(3, Math.round(size / 26))}px solid ${ring}` } : {}) }, initials);
}

/** The business's footer: logo, name, handle, call to action. */
function BrandBar({ spec, assets, p, cta = true }) {
  const logo = spec.brand.logo;
  // A wide logo that already shows the name stands alone, without the name typed again.
  // A round or square one (an emblem) always gets the name beside it: its own small words can't be read in a post.
  const ratio = (logo?.width || 1) / (logo?.height || 1);
  const wide = Boolean(assets.logo && logo?.showsName && ratio >= 1.6);
  const typed = !wide && named(spec);
  return box(
    { position: "absolute", left: 0, right: 0, bottom: 0, height: 150, padding: `0 ${PAD}px`, alignItems: "center", justifyContent: "space-between", background: p.footerBg, borderTop: `4px solid ${p.ink === p.footerInk ? p.ink : p.line}` },
    box({ alignItems: "center" },
      wide
        ? h("img", { src: assets.logo, height: Math.min(90, 420 / ratio), width: Math.min(90, 420 / ratio) * ratio })
        : LogoBadge({ spec, assets, size: 118, ring: p.footerBg === "#FFFFFF" ? "#EEEEEE" : "" }),
      typed ? box({ flexDirection: "column", marginLeft: 24 },
        box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec), fontSize: 36, color: p.footerInk, letterSpacing: "-0.02em" }, spec.brand.name),
        spec.brand.handle ? box({ fontFamily: spec.brand.body, fontSize: 25, color: mix(p.footerInk, p.footerBg, 0.4), marginTop: 2 }, spec.brand.handle) : null,
      ) : null,
    ),
    cta && spec.content.cta ? Pill({ value: spec.content.cta, bg: p.footerBg === "#FFFFFF" ? spec.brand.colours.primary : "transparent", color: p.footerBg === "#FFFFFF" ? textOn(spec.brand.colours.primary) : p.footerInk, border: p.footerBg === "#FFFFFF" ? "" : p.footerInk, font: spec.brand.body, size: 27, self: "center" }) : null,
  );
}

/** A person's footer: signature, "Name · Business", small logo, call to action. */
function PersonBar({ spec, assets, p }) {
  const person = spec.person || { name: spec.brand.name, role: "" };
  const first = person.name.split(/\s+/)[0];
  return box(
    { position: "absolute", left: PAD, right: PAD, bottom: 58, alignItems: "flex-end", justifyContent: "space-between", paddingTop: 26, borderTop: `2px solid ${p.line}` },
    box({ flexDirection: "column" },
      spec.signature ? box({ fontFamily: "Caveat", fontWeight: 700, fontSize: 66, color: p.highlight, lineHeight: 1 }, first) : null,
      box({ fontFamily: spec.brand.body, fontSize: 24, color: p.muted, marginTop: 6 }, spec.branding === "none" ? person.name : `${person.name} · ${spec.brand.name}`),
    ),
    spec.content.cta ? Pill({ value: spec.content.cta, bg: p.card, color: p.ink, font: spec.brand.body, size: 25, self: "flex-end" }) : null,
  );
}

function SeriesPill({ spec, p }) {
  if (!spec.series?.name) return null;
  return Pill({ value: `${spec.series.name} · ${String(spec.series.number).padStart(2, "0")}`, bg: p.accent, color: p.onAccent, font: spec.brand.body, size: 22, self: "center" });
}

/** The small logo and name at the top right of a person's post. */
function CornerBrand({ spec, assets, p }) {
  return box({ alignItems: "center" },
    LogoBadge({ spec, assets, size: 78, ring: p.line }),
    named(spec) ? box({ marginLeft: 14, fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: 26, color: p.ink }, spec.brand.name) : null);
}

/** The logo and name on a white pill, for pictures over a photo. */
function PhotoPill({ spec, assets, left = PAD - 16, top = PAD - 16 }) {
  const ink = spec.brand.colours.ink;
  const person = spec.branding === "person" && spec.person;
  // The logo alone, big, when the owner turned the name off (a person's post still says whose it is).
  if (!named(spec) && !person) return box({ position: "absolute", left, top, padding: 8, borderRadius: 999, background: "rgba(255,255,255,0.95)" }, LogoBadge({ spec, assets, size: 124 }));
  return box({ position: "absolute", left, top, alignItems: "center", padding: "10px 30px 10px 10px", borderRadius: 999, background: "rgba(255,255,255,0.95)" },
    LogoBadge({ spec, assets, size: 96 }),
    box({ marginLeft: 18, flexDirection: "column" },
      box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec), fontSize: 33, color: ink, letterSpacing: "-0.01em" }, person ? spec.person.name : spec.brand.name),
      box({ fontSize: 22, color: mix(ink, "#FFFFFF", 0.4) }, person ? (named(spec) ? spec.brand.name : "") : spec.brand.handle || spec.brand.tagline || "")));
}

/** The logo big and round, with a ring in the brand's colour. */
function BigBadge({ spec, assets, p, size = 168, style = {} }) {
  return box({ position: "absolute", width: size, height: size, borderRadius: size, ...style },
    LogoBadge({ spec, assets, size, ring: p.stickerBg || spec.brand.colours.accent }));
}

/**
 * The brand around a picture, where the design puts the logo:
 *   bar    a footer: logo, name, handle, call to action
 *   top    logo and name at the top; handle and call to action at the bottom
 *   badge  a big round logo at the top right; name and call to action at the bottom
 *   stamp  the logo centred on top with the name under it; call to action centred at the bottom
 * A person's work posts keep their own footer; personal posts carry no brand.
 * Returns the space it takes at the top and bottom, and how much narrower the top lines must be.
 */
function chrome(spec, assets, p) {
  if (spec.branding === "person") return { top: 0, bottom: footerSpace(spec), narrow: 0, nodes: [PersonBar({ spec, assets, p })] };
  if (spec.branding === "none") return { top: 0, bottom: 0, narrow: 0, nodes: [] };
  const { brand, content } = spec;
  const second = brand.tagline || brand.handle;
  const cta = content.cta ? Pill({ value: content.cta, bg: p.accent, color: p.onAccent, font: brand.body, size: 27, self: "center" }) : null;
  if (spec.logoAt === "top") {
    const handleBelow = brand.tagline && brand.handle;
    return {
      top: 146, bottom: cta || handleBelow ? 118 : 40, narrow: 0,
      nodes: [
        box({ position: "absolute", left: PAD, top: PAD - 24, alignItems: "center" },
          LogoBadge({ spec, assets, size: 126, ring: p.line }),
          named(spec) ? box({ flexDirection: "column", marginLeft: 22 },
            box({ fontFamily: brand.heading, fontWeight: headingWeight(spec), fontSize: 34, color: p.ink, letterSpacing: "-0.02em", lineHeight: 1.1 }, brand.name),
            second ? box({ fontFamily: brand.body, fontSize: 23, color: p.muted, marginTop: 4 }, second) : null) : null),
        cta || handleBelow ? box({ position: "absolute", left: PAD, right: PAD, bottom: PAD - 24, alignItems: "center", justifyContent: "space-between" },
          box({ fontFamily: brand.body, fontSize: 25, color: p.muted }, handleBelow ? brand.handle : ""), cta) : null,
      ],
    };
  }
  if (spec.logoAt === "badge") {
    return {
      top: 0, bottom: 132, narrow: 220,
      nodes: [
        BigBadge({ spec, assets, p, size: 200, style: { right: PAD - 26, top: PAD - 26 } }),
        box({ position: "absolute", left: PAD, right: PAD, bottom: PAD - 26, paddingTop: 24, alignItems: "center", justifyContent: "space-between", borderTop: `3px solid ${p.line}` },
          box({ flexDirection: "column" },
            named(spec) ? box({ fontFamily: brand.heading, fontWeight: headingWeight(spec), fontSize: 32, color: p.ink, letterSpacing: "-0.02em" }, brand.name) : null,
            brand.handle ? box({ fontFamily: brand.body, fontSize: named(spec) ? 22 : 26, color: p.muted }, brand.handle) : null),
          cta),
      ],
    };
  }
  if (spec.logoAt === "stamp") {
    return {
      top: named(spec) ? 206 : 168, bottom: cta ? 124 : 40, narrow: 0,
      nodes: [
        box({ position: "absolute", left: 0, right: 0, top: PAD - 30, flexDirection: "column", alignItems: "center" },
          LogoBadge({ spec, assets, size: 140, ring: p.line }),
          named(spec) ? box({ marginTop: 12, fontFamily: brand.body, fontWeight: 600, fontSize: 22, letterSpacing: "0.2em", textTransform: "uppercase", color: p.muted }, brand.name) : null),
        cta ? box({ position: "absolute", left: 0, right: 0, bottom: PAD - 18, justifyContent: "center" }, cta) : null,
      ],
    };
  }
  return { top: 0, bottom: 150, narrow: 0, nodes: [BrandBar({ spec, assets, p })] };
}

const footerSpace = (spec) => (spec.branding === "full" ? 150 : 190);

// ---------------------------------------------------------------------------
// Stickers and background touches

/** Words in a sticker: a few short lines, as big as fit. */
function stickerText(value, inner, font, weight) {
  const upper = String(value).toUpperCase();
  const fitted = layoutHeadline(upper, { width: inner, lines: 3, max: inner * 0.34, min: 18, font, weight, spacing: 0.02, gap: 0.3 });
  return fitted;
}

/** A round, star or tag sticker ("Ready now", "Fresh today") that grabs the eye. */
function Sticker({ spec, p, size = 200, rotate = -10, style = {} }) {
  const value = spec.content.sticker;
  if (!value) return null;
  const shape = spec.stickerShape || "circle";
  const bg = p.stickerBg || p.accent;
  const fg = p.stickerInk || textOn(bg);
  const font = spec.branding === "none" ? "Inter" : spec.brand.heading;
  const weight = spec.branding === "none" ? 800 : headingWeight(spec, 800);
  if (shape === "tag") {
    const width = size * 1.45;
    const height = size * 0.62;
    const fitted = stickerText(value, width - 90, font, weight);
    return box({ position: "absolute", width, height, borderRadius: height * 0.3, background: bg, alignItems: "center", paddingLeft: 58, paddingRight: 24, transform: `rotate(${rotate}deg)`, ...style },
      box({ position: "absolute", left: 22, top: height / 2 - 11, width: 22, height: 22, borderRadius: 22, background: mix(bg, fg, 0.35) }),
      Headline({ value: fitted.lines.map((row) => row.join(" ")).join(" ").toUpperCase(), rows: fitted.lines.map((row) => row.map((word) => word.toUpperCase())), size: fitted.size, color: fg, accent: fg, font, weight, lineHeight: 1 }));
  }
  const inner = size * (shape === "burst" ? 0.64 : 0.7);
  const fitted = stickerText(value, inner, font, weight);
  const text = box({ position: "absolute", left: 0, top: 0, width: size, height: size, alignItems: "center", justifyContent: "center" },
    Headline({ value: String(value).toUpperCase(), rows: fitted.lines.map((row) => row.map((word) => word.toUpperCase())), size: fitted.size, color: fg, accent: fg, font, weight, lineHeight: 1, align: "center" }));
  if (shape === "burst") {
    const square = size * 0.74;
    const offset = (size - square) / 2;
    return box({ position: "absolute", width: size, height: size, transform: `rotate(${rotate}deg)`, ...style },
      [0, 30, 60].map((turn) => box({ key: turn, position: "absolute", left: offset, top: offset, width: square, height: square, background: bg, borderRadius: square * 0.08, transform: `rotate(${turn}deg)` })),
      text);
  }
  return box({ position: "absolute", width: size, height: size, borderRadius: size, background: bg, transform: `rotate(${rotate}deg)`, ...style },
    box({ position: "absolute", left: size * 0.06, top: size * 0.06, width: size * 0.88, height: size * 0.88, borderRadius: size, border: `3px dashed ${mix(fg, bg, 0.45)}` }),
    text);
}

function Rings({ color, right = -160, top = -160, size = 620 }) {
  return box({ position: "absolute", right, top, width: size, height: size, borderRadius: size, border: `3px solid ${color}` },
    box({ position: "absolute", left: 90, top: 90, width: size - 180, height: size - 180, borderRadius: size, border: `3px solid ${color}` }));
}

// Where the confetti falls (along the right and bottom edges, away from the words).
const CONFETTI = [
  [930, 60, 26, 0, "c"], [1010, 170, 18, 20, "s"], [860, 150, 14, 0, "c"], [980, 300, 30, 35, "b"], [1030, 430, 16, 0, "c"],
  [890, 260, 12, 45, "s"], [1000, 560, 22, 15, "s"], [760, 70, 16, 30, "b"], [1040, 680, 14, 0, "c"], [700, 160, 10, 0, "c"],
];

/** The business's background touch (faint, behind everything). */
function Decor({ spec, p, assets }) {
  const faint = p.line;
  const avoidTop = spec.logoAt === "badge";
  switch (spec.decor) {
    case "dots": {
      const rows = Array.from({ length: 5 }, (_, row) => box({ key: row, marginTop: row ? 24 : 0 },
        Array.from({ length: 7 }, (__, col) => box({ key: col, width: 11, height: 11, borderRadius: 11, marginLeft: col ? 24 : 0, background: p.highlight, opacity: 0.32 }))));
      return box({ position: "absolute", right: PAD - 20, ...(avoidTop ? { bottom: 330 } : { top: PAD - 16 }), flexDirection: "column" }, rows);
    }
    case "blob":
      return box({ position: "absolute", left: 0, top: 0, width: SIZE, height: SIZE },
        box({ position: "absolute", right: -190, top: -210, width: 640, height: 640, borderRadius: 640, background: p.soft }),
        box({ position: "absolute", left: -170, bottom: -230, width: 520, height: 520, borderRadius: 520, background: p.soft }));
    case "stripes":
      return box({ position: "absolute", right: -260, top: -260, width: 620, height: 620, transform: "rotate(45deg)", flexDirection: "column", overflow: "hidden" },
        Array.from({ length: 14 }, (_, index) => box({ key: index, height: 16, marginTop: index ? 22 : 0, background: faint })));
    case "arch":
      return box({ position: "absolute", right: 56, bottom: 0, width: 400, height: 640, borderRadius: "200px 200px 0 0", background: p.soft });
    case "confetti":
      return box({ position: "absolute", left: 0, top: 0, width: SIZE, height: SIZE },
        CONFETTI.map(([x, y, size, turn, shape], index) => box({
          key: index, position: "absolute", left: x, top: avoidTop ? y + 260 : y, width: shape === "b" ? size * 2.2 : size, height: size,
          borderRadius: shape === "c" ? size : shape === "b" ? size : 3, transform: `rotate(${turn}deg)`,
          background: [p.highlight, p.second || p.accent, faint][index % 3], opacity: 0.75,
        })));
    case "icons": {
      const names = [spec.content.icon || "sparkles", "sparkles", spec.content.icon || "star", "star"];
      const spots = [[880, 80, 96, -12], [990, 260, 60, 14], [800, 250, 54, 8], [1000, 470, 80, -18]];
      return box({ position: "absolute", left: 0, top: 0, width: SIZE, height: SIZE },
        spots.map(([x, y, size, turn], index) => box({ key: index, position: "absolute", left: x, top: avoidTop ? y + 260 : y, transform: `rotate(${turn}deg)`, opacity: 0.5 },
          Icon({ assets, name: names[index], color: faint, size }))));
    }
    case "lines":
      return box({ position: "absolute", left: 26, top: 26, right: 26, bottom: 26, border: `2px solid ${faint}`, borderRadius: R(spec, 26) },
        box({ position: "absolute", left: 8, top: 8, right: 8, bottom: 8, border: `1px solid ${faint}`, borderRadius: R(spec, 20) }));
    case "grid": {
      const lines = Array.from({ length: 7 }, (_, index) => index);
      return box({ position: "absolute", right: 0, ...(avoidTop ? { bottom: 160 } : { top: 0 }), width: 420, height: 420 },
        lines.map((index) => box({ key: `v${index}`, position: "absolute", left: index * 64, top: 0, width: 2, height: 420, background: faint, opacity: 1 - index * 0.04 })),
        lines.map((index) => box({ key: `h${index}`, position: "absolute", left: 0, top: index * 64, width: 420, height: 2, background: faint })));
    }
    case "none":
      return null;
    default:
      return Rings({ color: faint });
  }
}

function frame(p, font, ...children) {
  return box({ width: SIZE, height: SIZE, position: "relative", flexDirection: "column", background: p.bg, fontFamily: font, color: p.ink, overflow: "hidden" }, ...children);
}

function headlineFont(spec) {
  return spec.branding === "none" ? { font: "DM Serif Display", weight: 400 } : { font: spec.brand.heading, weight: spec.brand.headingWeight };
}

function headlineBlock(spec, p, { width = W, lines = 3, max = 112, min = 54, align = "flex-start", height = 0, color = p.ink } = {}) {
  const { font, weight } = headlineFont(spec);
  const fitted = layoutHeadline(spec.content.headline, { width, lines, max, min, font, weight, spacing: font === "DM Serif Display" ? -0.01 : -0.035 });
  const size = height ? Math.max(min, Math.min(fitted.size, Math.floor(height / (fitted.lines.length * 1.04)))) : fitted.size;
  return Headline({ value: spec.content.headline, highlight: spec.content.highlight, size, rows: fitted.lines, color, accent: p.highlight, font, weight, marker: p.marker || "", align });
}

/** How tall a headline will be (so a photo or list can start below it). */
function headlineHeight(spec, { width = W, lines = 3, max = 112, min = 54 } = {}) {
  const { font, weight } = headlineFont(spec);
  const fitted = layoutHeadline(spec.content.headline, { width, lines, max, min, font, weight, spacing: font === "DM Serif Display" ? -0.01 : -0.035 });
  return Math.ceil(fitted.lines.length * fitted.size * 1.06);
}

function subline(spec, p, { size = 34, width = W, maxLines = 2, align = "left", color = p.muted, marginTop = 22 } = {}) {
  if (!spec.content.subline) return null;
  const font = spec.branding === "none" ? "Inter" : spec.brand.body;
  const fitted = fitSize(spec.content.subline, { width, lines: maxLines, max: size, min: 28, font, weight: 400 });
  return box({ fontFamily: font, fontSize: fitted, lineHeight: 1.35, color, marginTop, maxWidth: width, textAlign: align, justifyContent: align === "center" ? "center" : "flex-start" }, spec.content.subline);
}

/** How tall the subline will be, with its gap above (0 without one). */
function sublineHeight(spec, { size = 34, width = W, maxLines = 2, marginTop = 22 } = {}) {
  if (!spec.content.subline) return 0;
  const font = spec.branding === "none" ? "Inter" : spec.brand.body;
  const fitted = fitSize(spec.content.subline, { width, lines: maxLines, max: size, min: 28, font, weight: 400 });
  const lines = Math.min(maxLines + 1, wrap(spec.content.subline, { size: fitted, width, font, weight: 400 }).lines);
  return Math.ceil(lines * fitted * 1.35) + marginTop;
}

// ---------------------------------------------------------------------------
// Layouts: words only

function poster(spec, assets, p) {
  const font = spec.brand.body;
  const c = chrome(spec, assets, p);
  const points = spec.content.points.slice(0, 3);
  const withPhoto = Boolean(assets.photo && spec.photo);
  const tile = withPhoto ? 380 : 300;
  const tileBottom = c.bottom + (withPhoto ? 46 : 64);
  return frame(p, font,
    Decor({ spec, p, assets }),
    box({ flexDirection: "column", padding: `${PAD + c.top}px ${PAD}px 0`, width: SIZE },
      Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
      box({ marginTop: 18 }, headlineBlock(spec, p, { width: 860 - c.narrow, lines: 3, max: points.length ? 100 : 118, height: 360 - c.top / 2 })),
      subline(spec, p, { width: points.length || withPhoto ? 520 : 820, maxLines: 2 }),
      // The points follow the words (never on top of them), beside the photo or icon.
      points.length ? box({ flexDirection: "column", width: 500, marginTop: 34 },
        points.map((point, index) => box({ key: index, alignItems: "center", marginTop: index ? 16 : 0 },
          box({ width: 46, height: 46, flexShrink: 0, borderRadius: 46, background: p.soft, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: "check", color: p.primary, size: 27 })),
          box({ marginLeft: 18, fontSize: 31, fontWeight: 600, color: p.ink, lineHeight: 1.2 }, point.text)))) : null,
    ),
    withPhoto
      ? box({ position: "absolute", right: PAD - 16, bottom: tileBottom, padding: 12, background: "#FFFFFF", borderRadius: R(spec, 40), transform: "rotate(-5deg)" },
        Photo({ assets, width: tile, height: tile, radius: R(spec, 30) }))
      : box({ position: "absolute", right: PAD, bottom: tileBottom, width: tile, height: tile, borderRadius: R(spec, 72), background: p.accent, alignItems: "center", justifyContent: "center", transform: "rotate(-6deg)" },
        Icon({ assets, name: spec.content.icon, color: p.onAccent, size: 150 })),
    spec.content.sticker
      ? Sticker({ spec, p, size: 190, rotate: 12, style: { right: PAD - 50, bottom: tileBottom + tile - 110 } })
      : box({ position: "absolute", right: PAD + tile - 50, bottom: tileBottom + tile, width: 54, height: 54, borderRadius: 54, background: p.second || p.highlight, opacity: 0.9 }),
    ...c.nodes,
  );
}

function announce(spec, assets, p) {
  const font = spec.brand.body;
  const c = chrome(spec, assets, p);
  const person = spec.branding === "person";
  const rule = box({ width: 54, height: 3, background: p.eyebrow, opacity: 0.6 });
  return frame(p, font,
    Decor({ spec, p, assets }),
    person ? box({ position: "absolute", left: PAD, right: PAD, top: PAD - 6, justifyContent: "space-between", alignItems: "center" }, SeriesPill({ spec, p }) || box({}), CornerBrand({ spec, assets, p })) : null,
    box({ position: "absolute", left: PAD, right: PAD, top: PAD + c.top + (person ? 90 : 0), bottom: c.bottom + 30, flexDirection: "column", alignItems: "center", justifyContent: "center" },
      spec.content.eyebrow ? box({ alignItems: "center" }, rule, box({ margin: "0 20px" }, Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font, size: 27 })), rule) : null,
      box({ marginTop: 26 }, headlineBlock(spec, p, { width: W - 40, lines: 3, max: 132, min: 60, align: "center", height: 470 - c.top / 2 })),
      subline(spec, p, { width: 780, maxLines: 2, align: "center", size: 36, marginTop: 28 }),
    ),
    Sticker({ spec, p, size: 196, rotate: 12, style: { right: PAD - 30, top: PAD - 30 } }),
    ...c.nodes,
  );
}

function bigtype(spec, assets, p) {
  const font = spec.brand.body;
  const c = chrome(spec, assets, p);
  const person = spec.branding === "person";
  const top = PAD + c.top + (person ? 90 : 10);
  const room = SIZE - top - c.bottom - 60 - (spec.content.eyebrow ? 50 : 0) - (spec.content.subline ? 70 : 0);
  return frame(p, font,
    Decor({ spec, p, assets }),
    person ? box({ position: "absolute", left: PAD, right: PAD, top: PAD - 6, justifyContent: "space-between", alignItems: "center" }, SeriesPill({ spec, p }) || box({}), CornerBrand({ spec, assets, p })) : null,
    box({ position: "absolute", left: PAD, right: PAD, top, bottom: c.bottom + 40, flexDirection: "column", justifyContent: "center" },
      Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
      box({ marginTop: 14 }, headlineBlock(spec, p, { width: W - c.narrow / 2, lines: 4, max: 200, min: 70, height: room })),
      box({ marginTop: 26, width: 150, height: 14, borderRadius: R(spec, 14), background: p.second && spec.theme !== "accent" ? p.second : p.highlight }),
      subline(spec, p, { width: 860, maxLines: 1, size: 34, marginTop: 26 }),
    ),
    ...c.nodes,
  );
}

function steps(spec, assets, p) {
  const font = spec.brand.body;
  const c = chrome(spec, assets, p);
  const points = spec.content.points.slice(0, 4);
  const count = points.length;
  const gap = 20;
  const width = (W - gap * (count - 1)) / count;
  const bottom = c.bottom + (spec.branding === "full" ? 0 : 20);
  const person = spec.branding === "person";
  const tallest = Math.min(person ? 390 : spec.content.subline ? 440 : 480, SIZE - bottom - PAD - c.top - 320);
  return frame(p, font,
    Decor({ spec, p, assets }),
    box({ flexDirection: "column", padding: `${PAD + c.top}px ${PAD}px 0` },
      person ? box({ justifyContent: "space-between", alignItems: "center", marginBottom: 26 }, SeriesPill({ spec, p }) || box({}), CornerBrand({ spec, assets, p })) : null,
      person ? null : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
      box({ marginTop: 14 }, headlineBlock(spec, p, { width: 900 - c.narrow, lines: 2, max: person ? 92 : 104 })),
      person ? null : subline(spec, p, { size: 32, maxLines: 1 }),
    ),
    box({ position: "absolute", left: PAD, right: PAD, bottom, height: tallest, alignItems: "flex-end" },
      points.map((point, index) => {
        const height = tallest * (0.46 + (0.54 * (index + 1)) / count);
        const tint = count === 1 ? 1 : index / (count - 1);
        const bg = mix(mix(p.bg, p.primary, 0.18), p.primary, tint);
        const fg = textOn(bg, p.ink === "#FFFFFF" ? "#111111" : p.ink);
        return box({ key: index, width, height, marginLeft: index ? gap : 0, borderRadius: `${R(spec, 28)}px ${R(spec, 28)}px 0 0`, background: bg, flexDirection: "column", padding: "26px 24px" },
          box({ fontSize: 21, fontWeight: 600, letterSpacing: "0.14em", color: mix(fg, bg, 0.25), textTransform: "uppercase" }, point.label || String(index + 1).padStart(2, "0")),
          box({ marginTop: 10, fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: fitSize(point.text, { width: width - 48, lines: 3, max: 38, min: 24, font: spec.brand.heading, weight: 700 }), lineHeight: 1.15, color: fg }, point.text));
      })),
    ...c.nodes,
  );
}

function list(spec, assets, p) {
  const font = spec.brand.body;
  const c = chrome(spec, assets, p);
  const points = spec.content.points.slice(0, 4);
  const tight = points.length > 3 || c.top > 0;
  const person = spec.branding === "person";
  return frame(p, font,
    spec.decor === "lines" || spec.decor === "blob" ? Decor({ spec, p, assets }) : null,
    box({ flexDirection: "column", padding: `${PAD + c.top}px ${PAD}px 0` },
      box({ justifyContent: "space-between", alignItems: "center" },
        person ? SeriesPill({ spec, p }) || Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }) : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
        person ? CornerBrand({ spec, assets, p }) : c.narrow ? null : box({ width: 84, height: 84, borderRadius: R(spec, 24), background: p.accent, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: spec.content.icon, color: p.onAccent, size: 46 })),
      ),
      box({ marginTop: 26 }, headlineBlock(spec, p, { width: W - c.narrow, lines: 2, max: tight ? 84 : 96 })),
      box({ flexDirection: "column", marginTop: tight ? 28 : 40, padding: "16px 34px", borderRadius: R(spec, 32), background: p.card, border: `2px solid ${p.line}` },
        points.map((point, index) => box({ key: index, alignItems: "center", padding: tight ? "14px 0" : "22px 0", borderTop: index ? `2px solid ${p.line}` : "none" },
          box({ width: 58, height: 58, flexShrink: 0, borderRadius: 58, background: p.accent, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: "check", color: p.onAccent, size: 32 })),
          box({ flexDirection: "column", marginLeft: 26 },
            point.label ? box({ fontSize: 20, fontWeight: 600, letterSpacing: "0.12em", color: p.muted, textTransform: "uppercase" }, point.label) : null,
            box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: tight ? 33 : 38, color: p.ink, letterSpacing: "-0.02em" }, point.text))))),
    ),
    ...c.nodes,
  );
}

function compare(spec, assets, p) {
  const font = spec.brand.body;
  const c = chrome(spec, assets, p);
  const { left, right } = spec.content.compare;
  const cardWidth = (W - 28) / 2;
  const person = spec.branding === "person";
  const cardHeight = c.top || c.narrow ? 290 : 330;
  const sideTitle = (value, width) => fitSize(value, { width: width - 64, lines: 2, max: 46, min: 28, font: spec.brand.heading, weight: 700, spacing: -0.02 });
  return frame(p, font,
    box({ flexDirection: "column", padding: `${PAD - 8 + c.top}px ${PAD}px 0` },
      box({ justifyContent: "space-between", alignItems: "center", marginBottom: 30 },
        person ? (SeriesPill({ spec, p }) || box({})) : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
        person ? CornerBrand({ spec, assets, p }) : box({})),
      headlineBlock(spec, p, { width: W - c.narrow, lines: 2, max: person ? 88 : 96 }),
      box({ marginTop: person ? 32 : 36, justifyContent: "space-between" },
        box({ width: cardWidth, height: cardHeight, flexDirection: "column", justifyContent: "flex-end", padding: 32, borderRadius: R(spec, 32), border: `3px dashed ${p.line}`, background: p.soft, position: "relative" },
          box({ position: "absolute", right: 26, top: 26, width: 70, height: 70, borderRadius: 70, background: p.second || p.highlight, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: "x", color: textOn(p.second || p.highlight), size: 36 })),
          box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: sideTitle(left.title, cardWidth), color: p.muted, textDecoration: "line-through", lineHeight: 1.1 }, left.title),
          left.note ? box({ marginTop: 10, fontSize: 26, color: p.muted, lineHeight: 1.3 }, left.note) : null),
        box({ width: cardWidth, height: cardHeight, flexDirection: "column", justifyContent: "flex-end", padding: 32, borderRadius: R(spec, 32), background: p.accent, position: "relative" },
          box({ position: "absolute", right: 26, top: 26, width: 70, height: 70, borderRadius: 70, background: p.bg, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: "check", color: p.highlight === p.accent ? p.ink : p.highlight, size: 38 })),
          box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec), fontSize: sideTitle(right.title, cardWidth), color: p.onAccent, lineHeight: 1.1 }, right.title),
          right.note ? box({ marginTop: 10, fontSize: 26, color: mix(p.onAccent, p.accent, 0.15), lineHeight: 1.3 }, right.note) : null),
      ),
      (spec.content.quote || spec.content.subline) && !c.top ? box({ marginTop: 32, alignItems: "center", justifyContent: "center" },
        Icon({ assets, name: "lightbulb", color: p.highlight, size: 34 }),
        box({ marginLeft: 14, fontSize: 29, color: p.ink, maxWidth: 860 }, spec.content.quote || spec.content.subline)) : null,
    ),
    ...c.nodes,
  );
}

function stat(spec, assets, p) {
  const font = spec.brand.body;
  const c = chrome(spec, assets, p);
  const value = spec.content.stat?.value || "1";
  const person = spec.branding === "person";
  const size = fitSize(value, { width: W - c.narrow, lines: 1, max: c.top ? 270 : 330, min: 140, font: spec.brand.heading, weight: spec.brand.headingWeight, spacing: -0.05 });
  return frame(p, font,
    Decor({ spec, p, assets }),
    box({ flexDirection: "column", padding: `${PAD + c.top}px ${PAD}px 0` },
      box({ justifyContent: "space-between", alignItems: "center" },
        person ? (SeriesPill({ spec, p }) || Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font })) : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
        person ? CornerBrand({ spec, assets, p }) : null),
      box({ marginTop: 20, fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight, fontSize: size, lineHeight: 1, color: p.highlight, letterSpacing: "-0.05em" }, value),
      box({ marginTop: 6, fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: fitSize(spec.content.stat?.label || "", { width: 860, lines: 2, max: 58, min: 34, font: spec.brand.heading, weight: 700, spacing: -0.02 }), lineHeight: 1.12, color: p.ink, maxWidth: 880, letterSpacing: "-0.02em" }, spec.content.stat?.label || ""),
      box({ marginTop: 26, width: 120, height: 10, borderRadius: 10, background: p.accent }),
      box({ marginTop: 26 }, headlineBlock({ ...spec, content: { ...spec.content, highlight: "" } }, { ...p, ink: p.muted, marker: "" }, { width: 860, lines: 2, max: 44, min: 28 })),
    ),
    ...c.nodes,
  );
}

function quote(spec, assets, p) {
  const font = spec.brand.body;
  const c = chrome(spec, assets, p);
  const said = spec.content.quote || spec.content.headline;
  const size = fitSize(said, { width: W, lines: 5, max: c.top ? 68 : 76, min: 40, font: spec.brand.heading, weight: 700, spacing: -0.02 });
  return frame(p, font,
    spec.decor === "lines" ? Decor({ spec, p, assets }) : null,
    box({ flexDirection: "column", justifyContent: "center", padding: `${c.top}px ${PAD}px 0`, height: SIZE - c.bottom },
      box({ justifyContent: "space-between", alignItems: "flex-start" },
        box({ fontFamily: "DM Serif Display", fontSize: 260, lineHeight: 0.8, color: p.accent, height: 150 }, "“"),
        spec.branding === "person" ? CornerBrand({ spec, assets, p }) : c.narrow ? null : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font })),
      box({ marginTop: 10, fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: size, lineHeight: 1.18, color: p.ink, letterSpacing: "-0.02em", maxWidth: W }, said),
      spec.content.quote && spec.content.headline !== said ? box({ marginTop: 30, fontSize: 30, color: p.muted }, spec.content.headline) : null,
    ),
    ...c.nodes,
  );
}

function notes(spec, assets, p) {
  const font = spec.brand.body;
  const body = spec.content.points.length >= 2
    ? box({ flexDirection: "column", marginTop: 40 },
      spec.content.points.slice(0, 3).map((point, index) => box({ key: index, alignItems: "center", marginTop: index ? 20 : 0, padding: "22px 28px", borderRadius: R(spec, 26), background: p.card },
        box({ width: 50, height: 50, flexShrink: 0, borderRadius: 50, background: p.accent, alignItems: "center", justifyContent: "center", fontSize: 24, fontWeight: 600, color: p.onAccent }, String(index + 1)),
        box({ marginLeft: 22, fontSize: 33, fontWeight: 600, color: p.ink }, point.text))))
    : box({ flexDirection: "column", marginTop: 40, padding: "34px 36px", borderRadius: R(spec, 30), background: p.card },
      box({ fontSize: 34, lineHeight: 1.35, color: p.ink }, spec.content.subline || spec.content.quote || ""));
  return frame(p, font,
    box({ position: "absolute", left: -200, bottom: -260, width: 640, height: 640, borderRadius: 640, background: p.soft }),
    box({ flexDirection: "column", padding: `${PAD - 6}px ${PAD}px 0` },
      box({ justifyContent: "space-between", alignItems: "center" }, SeriesPill({ spec, p }) || Eyebrow({ value: spec.content.eyebrow, color: p.highlight, font }), CornerBrand({ spec, assets, p })),
      box({ marginTop: 44 }, headlineBlock(spec, p, { width: W, lines: 3, max: 104, min: 52 })),
      body,
      spec.content.quote && spec.content.points.length >= 2 ? box({ marginTop: 30, alignItems: "center" },
        Icon({ assets, name: "lightbulb", color: p.highlight, size: 34 }),
        box({ marginLeft: 14, fontSize: 28, color: p.muted }, spec.content.quote)) : null,
    ),
    PersonBar({ spec, assets, p }),
  );
}

// ---------------------------------------------------------------------------
// Layouts: with a photo

/** Dark shades over a photo so white words read on any picture. */
function shade({ top = 0, bottom = 0, strength = 0.92 }) {
  return [
    bottom ? box({ position: "absolute", left: 0, right: 0, bottom: 0, height: bottom, backgroundImage: `linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,${strength * 0.6}) 45%, rgba(0,0,0,${strength}) 100%)` }) : null,
    top ? box({ position: "absolute", left: 0, right: 0, top: 0, height: top, backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0.55), rgba(0,0,0,0))" }) : null,
  ];
}

/** Colours for words and bands over a photo, from the brand and the design's colours. */
function overPhoto(spec, p) {
  const c = spec.brand.colours;
  const accent = readable(spec.accentShift ? shiftHue(c.accent, spec.accentShift) : c.accent, "#111111", 3);
  if (spec.theme === "light") return { band: "#FFFFFF", bandInk: c.ink, bandAccent: readable(c.primary, "#FFFFFF", 3), accent, second: c.primary };
  if (spec.theme === "accent") return { band: c.accent, bandInk: textOn(c.accent, c.ink), bandAccent: contrast(c.primary, c.accent) >= 3 ? c.primary : textOn(c.accent, c.ink), accent, second: c.primary };
  if (spec.theme === "dark") return { band: mix(c.primary, "#000000", 0.7), bandInk: "#FFFFFF", bandAccent: accent, accent, second: c.accent };
  return { band: c.primary, bandInk: textOn(c.primary, c.ink), bandAccent: contrast(c.accent, c.primary) >= 3 ? c.accent : textOn(c.primary, c.ink), accent, second: c.accent };
}

function photoFrame(font, ...children) {
  return box({ width: SIZE, height: SIZE, position: "relative", flexDirection: "column", background: "#111111", fontFamily: font, overflow: "hidden" }, ...children);
}

function photo(spec, assets, p) {
  const font = spec.brand.body;
  const o = overPhoto(spec, p);
  const badge = spec.logoAt === "badge" && spec.branding === "full";
  return photoFrame(font,
    Photo({ assets, width: SIZE, height: SIZE, style: { position: "absolute", left: 0, top: 0 } }),
    ...shade({ top: 240, bottom: 720 }),
    badge ? BigBadge({ spec, assets, p: { ...p, stickerBg: o.accent }, size: 176, style: { left: PAD - 16, top: PAD - 16 } }) : PhotoPill({ spec, assets }),
    Sticker({ spec, p: { ...p, stickerBg: o.accent, stickerInk: textOn(o.accent, spec.brand.colours.ink) }, size: 200, rotate: 10, style: { right: PAD - 20, top: PAD - 20 } }),
    box({ position: "absolute", left: PAD, right: PAD, bottom: PAD, flexDirection: "column" },
      spec.content.eyebrow ? Pill({ value: spec.content.eyebrow, bg: o.accent, color: textOn(o.accent, spec.brand.colours.ink), font, size: 23 }) : null,
      box({ marginTop: 22 }, Headline({ value: spec.content.headline, highlight: spec.content.highlight, ...(({ size, lines }) => ({ size, rows: lines }))(layoutHeadline(spec.content.headline, { width: W, lines: 3, max: 104, min: 50, font: spec.brand.heading, weight: spec.brand.headingWeight, spacing: -0.035 })), color: "#FFFFFF", accent: o.accent, font: spec.brand.heading, weight: spec.brand.headingWeight })),
      box({ marginTop: 24, justifyContent: "space-between", alignItems: "center" },
        box({ fontSize: 31, color: "rgba(255,255,255,0.86)", maxWidth: 640, lineHeight: 1.3 }, badge ? [named(spec) ? spec.brand.name : "", spec.brand.handle].filter(Boolean).join(" · ") : spec.content.subline || ""),
        spec.content.cta ? Pill({ value: spec.content.cta, bg: "#FFFFFF", color: spec.brand.colours.ink, font, size: 27, self: "center" }) : null)),
  );
}

function framed(spec, assets, p) {
  const font = spec.brand.body;
  const c = chrome(spec, assets, p);
  const person = spec.branding === "person";
  const v = variantOf(spec);
  const flip = v % 2 === 1;
  const tilt = v >= 2 ? (flip ? 2 : -2) : 0;
  const start = PAD - 6 + c.top;
  const turn = tilt ? { transform: `rotate(${tilt}deg)` } : {};
  const card = (top, height) => box({ position: "absolute", left: PAD, right: PAD, top, height, borderRadius: R(spec, 36), background: p.card, padding: 8, ...turn },
    Photo({ assets, width: W - 16, height: height - 16, radius: Math.max(0, R(spec, 36) - 8) }));
  const mark = (top) => (spec.content.sticker
    ? Sticker({ spec, p, size: 180, rotate: 10, style: { right: PAD - 30, top: top - 70 } })
    : box({ position: "absolute", right: PAD - 20, top: top - 36, width: 96, height: 96, borderRadius: 96, background: p.accent, alignItems: "center", justifyContent: "center", border: `6px solid ${p.bg}` }, Icon({ assets, name: spec.content.icon, color: p.onAccent, size: 46 })));
  if (flip) {
    // The photo first, the headline under it.
    const head = headlineHeight(spec, { width: W, lines: 2, max: 84, min: 46 });
    const below = (!person && spec.content.eyebrow ? 50 : 0) + head;
    const top = start + (person ? 80 : 0);
    const height = SIZE - c.bottom - 40 - below - 44 - top;
    return frame(p, font,
      person ? box({ position: "absolute", left: PAD, right: PAD, top: start, justifyContent: "space-between", alignItems: "center" },
        SeriesPill({ spec, p }) || Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }), CornerBrand({ spec, assets, p })) : null,
      card(top, height),
      box({ position: "absolute", left: PAD, right: PAD, top: top + height + 44, flexDirection: "column" },
        person ? null : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
        box({ marginTop: !person && spec.content.eyebrow ? 16 : 0 }, headlineBlock(spec, p, { width: W, lines: 2, max: 84, min: 46 }))),
      mark(top + height - 60),
      ...c.nodes,
    );
  }
  // The photo starts below the headline, however many lines it took.
  const head = headlineHeight(spec, { width: W - c.narrow, lines: 2, max: 84, min: 46 });
  const top = start + (person ? 64 : spec.content.eyebrow ? 34 : 0) + 16 + head + 40;
  const height = SIZE - top - c.bottom - 40;
  return frame(p, font,
    box({ flexDirection: "column", padding: `${start}px ${PAD}px 0` },
      box({ justifyContent: "space-between", alignItems: "center" },
        person ? (SeriesPill({ spec, p }) || Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font })) : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
        person ? CornerBrand({ spec, assets, p }) : null),
      box({ marginTop: 16 }, headlineBlock(spec, p, { width: W - c.narrow, lines: 2, max: 84, min: 46 }))),
    card(top, height),
    mark(top),
    ...c.nodes,
  );
}

/** Words on the colour at the top, the photo filling the rest with a big round edge. */
function hero(spec, assets, p) {
  const font = spec.brand.body;
  const person = spec.branding === "person";
  const full = spec.branding === "full";
  const at = full ? spec.logoAt : "";
  const headerTop = at === "top" ? 146 : person ? 96 : 0;
  const narrow = at === "badge" ? 214 : 0;
  const sub = { width: W - (spec.content.sticker ? 240 : narrow), maxLines: 2, size: 32, marginTop: 14 };
  const head = headlineHeight(spec, { width: W - narrow, lines: 2, max: 92, min: 50 });
  const top = PAD + headerTop + (spec.content.eyebrow ? 44 : 0) + head + sublineHeight(spec, sub) + 44;
  const bar = at === "bar";
  const bottom = bar ? 150 : 0;
  const radius = R(spec, 70);
  return frame(p, font,
    spec.decor === "dots" || spec.decor === "confetti" ? Decor({ spec, p, assets }) : null,
    at === "top" ? box({ position: "absolute", left: PAD, top: PAD - 24, alignItems: "center" },
      LogoBadge({ spec, assets, size: 126, ring: p.line }),
      named(spec) ? box({ flexDirection: "column", marginLeft: 22 },
        box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec), fontSize: 34, color: p.ink, letterSpacing: "-0.02em" }, spec.brand.name),
        spec.brand.handle || spec.brand.tagline ? box({ fontSize: 23, color: p.muted }, spec.brand.tagline || spec.brand.handle) : null) : null) : null,
    person ? box({ position: "absolute", left: PAD, right: PAD, top: PAD - 10, justifyContent: "space-between", alignItems: "center" }, SeriesPill({ spec, p }) || box({}), CornerBrand({ spec, assets, p })) : null,
    box({ position: "absolute", left: PAD, right: PAD, top: PAD + headerTop, flexDirection: "column" },
      Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
      box({ marginTop: spec.content.eyebrow ? 14 : 0 }, headlineBlock(spec, p, { width: W - narrow, lines: 2, max: 92, min: 50 })),
      subline(spec, p, sub),
    ),
    Photo({ assets, width: SIZE, height: SIZE - top - bottom, radius: `${radius}px ${radius}px 0 0`, style: { position: "absolute", left: 0, top } }),
    at === "badge" ? BigBadge({ spec, assets, p, size: 196, style: { right: PAD - 22, top: PAD - 22 } }) : null,
    Sticker({ spec, p, size: 200, rotate: -10, style: { right: PAD - 10, top: top - 70 } }),
    !bar && spec.content.cta && !person ? box({ position: "absolute", right: PAD, bottom: PAD - 10 }, Pill({ value: spec.content.cta, bg: "#FFFFFF", color: spec.brand.colours.ink, font, size: 28 })) : null,
    at === "badge" && !bar && named(spec) ? box({ position: "absolute", left: PAD, bottom: PAD - 6, padding: "10px 24px", borderRadius: 999, background: "rgba(255,255,255,0.94)", fontFamily: spec.brand.heading, fontWeight: headingWeight(spec), fontSize: 28, color: spec.brand.colours.ink }, spec.brand.name) : null,
    bar ? BrandBar({ spec, assets, p }) : null,
    person ? box({ position: "absolute", left: PAD, bottom: PAD - 10, padding: "12px 26px", borderRadius: 999, background: "rgba(255,255,255,0.94)", flexDirection: "column" },
      spec.signature ? box({ fontFamily: "Caveat", fontWeight: 700, fontSize: 46, lineHeight: 1, color: spec.brand.colours.primary }, (spec.person?.name || "").split(/\s+/)[0]) : null,
      box({ fontSize: 22, color: spec.brand.colours.ink }, `${spec.person?.name || ""} · ${spec.brand.name}`)) : null,
  );
}

/** One star thing in a round spotlight, the words beside it. */
function plate(spec, assets, p) {
  const font = spec.brand.body;
  const c = chrome(spec, assets, p);
  const D = 700;
  const mirror = variantOf(spec) % 2 === 1;
  const left = mirror ? -270 : SIZE - D + 170;
  const top = Math.max(PAD + c.top + 160, SIZE - c.bottom - D + 150);
  const push = mirror && c.narrow ? 190 : 0;
  const wordsWidth = (mirror ? 500 : 560) - c.narrow / 2;
  const points = spec.content.points.slice(0, c.top ? 2 : 3);
  const sub = { width: 440, maxLines: 2, size: 32 };
  const room = SIZE - c.bottom - 40 - (PAD + c.top) - (spec.content.eyebrow ? 50 : 0) - sublineHeight(spec, sub) - (points.length ? 28 + points.length * 52 : 0) - push;
  return frame(p, font,
    spec.decor === "dots" || spec.decor === "confetti" || spec.decor === "icons" ? null : Decor({ spec, p, assets }),
    box({ position: "absolute", left: left - 34, top: top - 34, width: D + 68, height: D + 68, borderRadius: D, border: `3px solid ${p.line}` }),
    box({ position: "absolute", left, top, width: D, height: D, borderRadius: D, background: p.card, padding: 14 },
      Photo({ assets, width: D - 28, height: D - 28, radius: D })),
    box({ position: "absolute", left: mirror ? SIZE - PAD - wordsWidth : PAD, top: PAD + c.top + push, width: wordsWidth, flexDirection: "column" },
      Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
      box({ marginTop: 16 }, headlineBlock(spec, p, { width: 560, lines: 4, max: 96, min: 44, height: Math.min(400, room) })),
      subline(spec, p, sub),
      points.length ? box({ flexDirection: "column", marginTop: 28 },
        points.map((point, index) => box({ key: index, alignItems: "center", marginTop: index ? 14 : 0 },
          box({ width: 16, height: 16, borderRadius: 16, background: p.highlight, flexShrink: 0 }),
          box({ marginLeft: 16, fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: 32, color: p.ink }, point.text)))) : null,
    ),
    Sticker({ spec, p, size: 200, rotate: -12, style: mirror ? { left: left + D - 240, top: top - 90 } : { left: left - 70, top: top - 20 } }),
    ...c.nodes,
  );
}

/** The photo on one half, the words on the other. */
function split(spec, assets, p) {
  const font = spec.brand.body;
  const half = 520;
  const full = spec.branding === "full";
  const person = spec.branding === "person";
  const badge = full && spec.logoAt === "badge";
  const colWidth = SIZE - half - 120;
  const points = spec.content.points.slice(0, 3);
  const v = variantOf(spec);
  const mirror = v % 2 === 1;
  const curve = v >= 2 ? R(spec, 220) : 0;
  const seam = mirror ? SIZE - half : half;
  return frame(p, font,
    Photo({ assets, width: half, height: SIZE, radius: curve ? (mirror ? `${curve}px 0 0 ${curve}px` : `0 ${curve}px ${curve}px 0`) : 0, style: { position: "absolute", left: mirror ? SIZE - half : 0, top: 0 } }),
    box({ position: "absolute", left: mirror ? 0 : half, top: 0, width: SIZE - half, height: SIZE, flexDirection: "column", padding: `${PAD - 10 + (badge ? 170 : 0)}px 60px ${PAD - 10}px 60px` },
      full && !badge ? box({ alignItems: "center", marginBottom: 40 },
        LogoBadge({ spec, assets, size: 110, ring: p.line }),
        !named(spec) ? null : box({ marginLeft: 16, flexDirection: "column" },
          box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec), fontSize: 28, color: p.ink, letterSpacing: "-0.02em" }, spec.brand.name),
          spec.brand.handle ? box({ fontSize: 21, color: p.muted }, spec.brand.handle) : null)) : null,
      person ? box({ marginBottom: 36 }, SeriesPill({ spec, p }) || Eyebrow({ value: spec.brand.name, color: p.eyebrow, font, size: 22 })) : null,
      Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font, size: 24 }),
      box({ marginTop: 14 }, headlineBlock(spec, p, { width: colWidth, lines: 5, max: 84, min: 44, height: (points.length ? 330 : 440) - (badge ? 120 : 0) })),
      subline(spec, p, { width: colWidth, maxLines: 3, size: 30 }),
      points.length ? box({ flexDirection: "column", marginTop: 30 },
        points.map((point, index) => box({ key: index, alignItems: "center", marginTop: index ? 14 : 0 },
          box({ width: 40, height: 40, borderRadius: 40, flexShrink: 0, background: p.accent, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: "check", color: p.onAccent, size: 24 })),
          box({ marginLeft: 14, fontSize: 29, fontWeight: 600, color: p.ink, lineHeight: 1.2, maxWidth: colWidth - 60 }, point.text)))) : null,
      box({ flexGrow: 1 }),
      person
        ? box({ flexDirection: "column" },
          spec.signature ? box({ fontFamily: "Caveat", fontWeight: 700, fontSize: 60, lineHeight: 1, color: p.highlight }, (spec.person?.name || "").split(/\s+/)[0]) : null,
          box({ fontSize: 22, color: p.muted, marginTop: 4 }, `${spec.person?.name || ""} · ${spec.brand.name}`))
        : badge
          ? box({ flexDirection: "column" },
            named(spec) ? box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec), fontSize: 30, color: p.ink }, spec.brand.name) : null,
            spec.brand.handle ? box({ fontSize: 22, color: p.muted }, spec.brand.handle) : null,
            spec.content.cta ? box({ marginTop: 18 }, Pill({ value: spec.content.cta, bg: p.accent, color: p.onAccent, font, size: 27 })) : null)
          : spec.content.cta ? Pill({ value: spec.content.cta, bg: p.accent, color: p.onAccent, font, size: 27 }) : null,
    ),
    badge ? BigBadge({ spec, assets, p, size: 184, style: { left: seam - 92, top: PAD - 24 } }) : null,
    Sticker({ spec, p, size: 190, rotate: -10, style: mirror ? { left: seam + 40, bottom: PAD } : { left: half - 230, bottom: PAD } }),
  );
}

/** A photo on top and the items below like a menu (names, a dotted line, a short note). */
function menu(spec, assets, p) {
  const font = spec.brand.body;
  const full = spec.branding === "full";
  const bar = full && spec.logoAt === "bar";
  const bottom = bar ? 150 : spec.branding === "person" ? 150 : 0;
  const items = spec.content.points.slice(0, 4);
  const photoHeight = items.length > 3 ? 380 : 430;
  const flip = variantOf(spec) % 2 === 1;
  // Turned over, the photo stops above a person's footer (it is taller than the brand bar).
  const above = spec.branding === "person" ? footerSpace(spec) + 10 : bottom;
  const photoTop = flip ? SIZE - above - photoHeight - 40 : 0;
  const panelTop = flip ? 46 : photoHeight - 60;
  const panelBottom = flip ? SIZE - photoTop - 100 : bottom + (bar ? 30 : PAD - 40);
  const rowSize = items.length > 3 ? 36 : 40;
  return frame(p, font,
    Photo({ assets, width: SIZE, height: photoHeight + 40, style: { position: "absolute", left: 0, top: photoTop } }),
    ...(flip ? (full && !bar ? shade({ bottom: 260, strength: 0.6 }) : []) : shade({ top: 200 })),
    full && !bar ? PhotoPill({ spec, assets, top: flip ? SIZE - PAD + 16 - photoLogoHeight(spec) : PAD - 16 }) : null,
    spec.branding === "person" ? box({ position: "absolute", right: PAD - 16, top: flip ? SIZE - above - 130 : PAD - 16, padding: 8, borderRadius: 999, background: "rgba(255,255,255,0.94)" }, CornerBrand({ spec, assets, p: { ...p, ink: spec.brand.colours.ink, line: "#EEEEEE" } })) : null,
    box({ position: "absolute", left: PAD - 30, right: PAD - 30, top: panelTop, bottom: panelBottom, borderRadius: R(spec, 40), background: p.bg, flexDirection: "column", padding: "40px 48px 34px" },
      Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font, size: 24 }),
      box({ marginTop: 10 }, headlineBlock(spec, p, { width: W - 40, lines: 2, max: 72, min: 44 })),
      box({ flexDirection: "column", marginTop: 22 },
        items.map((item, index) => box({ key: index, alignItems: "flex-end", marginTop: index ? 14 : 0 },
          box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: rowSize, color: p.ink, letterSpacing: "-0.02em", flexShrink: 0 }, item.text),
          box({ flexGrow: 1, marginLeft: 16, marginRight: 16, marginBottom: rowSize * 0.28, borderBottom: `3px dashed ${p.line}` }),
          box({ fontSize: 25, color: p.highlight, fontWeight: 600, marginBottom: 4, flexShrink: 0 }, item.label || "")))),
      box({ flexGrow: 1 }),
      !bar && (spec.content.cta || spec.brand.handle) && full ? box({ justifyContent: "space-between", alignItems: "center", marginTop: 16 },
        box({ fontSize: 24, color: p.muted }, spec.brand.handle || ""),
        spec.content.cta ? Pill({ value: spec.content.cta, bg: p.accent, color: p.onAccent, font, size: 26 }) : null) : null,
    ),
    Sticker({ spec, p, size: 190, rotate: 10, style: { right: PAD - 20, top: flip ? photoTop + 70 : panelTop - 150 } }),
    bar ? BrandBar({ spec, assets, p }) : null,
    spec.branding === "person" ? PersonBar({ spec, assets, p }) : null,
  );
}

/** A magazine cover: the business's name big at the top, the headline at the bottom. */
function magazine(spec, assets, p) {
  const font = spec.brand.body;
  const o = overPhoto(spec, p);
  const name = named(spec) ? spec.brand.name : "";
  const logoSize = name ? 120 : 150;
  const nameSize = name ? fitSize(name, { width: W - logoSize - 24, lines: 1, max: 120, min: 48, font: spec.brand.heading, weight: spec.brand.headingWeight, spacing: -0.03 }) : 0;
  return photoFrame(font,
    Photo({ assets, width: SIZE, height: SIZE, style: { position: "absolute", left: 0, top: 0 } }),
    ...shade({ top: 380, bottom: 640 }),
    box({ position: "absolute", left: PAD, right: PAD, top: PAD - 24, flexDirection: "column" },
      box({ alignItems: "center" },
        LogoBadge({ spec, assets, size: logoSize }),
        name ? box({ marginLeft: 24, fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight, fontSize: nameSize, color: "#FFFFFF", letterSpacing: "-0.03em", lineHeight: 1 }, name) : null),
      box({ marginTop: 18, paddingTop: 14, borderTop: "2px solid rgba(255,255,255,0.6)", justifyContent: "space-between", fontSize: 22, letterSpacing: "0.16em", textTransform: "uppercase", color: "rgba(255,255,255,0.9)" },
        box({}, spec.content.eyebrow || spec.brand.tagline || ""), box({}, spec.brand.handle || ""))),
    Sticker({ spec, p: { ...p, stickerBg: o.accent, stickerInk: textOn(o.accent, spec.brand.colours.ink) }, size: 210, rotate: 12, style: { right: PAD - 20, top: 380 } }),
    box({ position: "absolute", left: PAD, right: PAD, bottom: PAD, flexDirection: "column" },
      Headline({ value: spec.content.headline, highlight: spec.content.highlight, ...(({ size, lines }) => ({ size, rows: lines }))(layoutHeadline(spec.content.headline, { width: W, lines: 3, max: 100, min: 50, font: spec.brand.heading, weight: spec.brand.headingWeight, spacing: -0.035 })), color: "#FFFFFF", accent: o.accent, font: spec.brand.heading, weight: spec.brand.headingWeight }),
      box({ marginTop: 22, justifyContent: "space-between", alignItems: "center" },
        box({ fontSize: 31, color: "rgba(255,255,255,0.86)", maxWidth: 640, lineHeight: 1.3 }, spec.content.subline || ""),
        spec.content.cta ? Pill({ value: spec.content.cta, bg: o.accent, color: textOn(o.accent, spec.brand.colours.ink), font, size: 27, self: "center" }) : null)),
  );
}

/**
 * A bold band across the photo carrying the headline. Four arrangements:
 * 0 tilted low, 1 tilted high (logo at the bottom), 2 straight across the
 * middle between two thin stripes, 3 each line on its own tape.
 */
function banner(spec, assets, p) {
  const v = variantOf(spec);
  if (v === 3) return ribbonTapes(spec, assets, p);
  const font = spec.brand.body;
  const ink = spec.brand.colours.ink;
  const o = overPhoto(spec, p);
  const badge = isBadge(spec);
  const middle = v === 2;
  const high = v === 1;
  const angle = middle ? 0 : high ? 4 : -4;
  const { font: hFont, weight } = headlineFont(spec);
  const fitted = layoutHeadline(spec.content.headline, { width: W - 40, lines: 2, max: 92, min: 48, font: hFont, weight, spacing: -0.035 });
  const bandHeight = Math.ceil(fitted.lines.length * fitted.size * 1.06) + (spec.content.eyebrow ? 44 : 0) + 76;
  const bandTop = middle ? Math.round((SIZE - bandHeight) / 2) + 10 : high ? 170 : SIZE - bandHeight - 230;
  const tag = spec.content.cta || spec.content.subline;
  const tagStyle = { padding: "16px 34px", background: o.second, color: textOn(o.second, ink), fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: 32, borderRadius: R(spec, 12), maxWidth: W };
  const lh = photoLogoHeight(spec);
  return photoFrame(font,
    Photo({ assets, width: SIZE, height: SIZE, style: { position: "absolute", left: 0, top: 0 } }),
    ...(high ? shade({ bottom: 380, strength: 0.7 }) : middle ? shade({ top: 260, bottom: 300, strength: 0.6 }) : shade({ top: 230, bottom: 420, strength: 0.55 })),
    high
      ? PhotoLogo({ spec, assets, o, left: PAD - 16, top: SIZE - PAD + 16 - lh })
      : v === 0
        ? badge ? BigBadge({ spec, assets, p: { ...p, stickerBg: o.accent }, size: 176, style: { left: PAD - 16, top: PAD - 16 } }) : PhotoPill({ spec, assets })
        : PhotoLogo({ spec, assets, o, left: PAD - 16, top: PAD - 16 }),
    Sticker({ spec, p: onPhotoSticker(spec, p, o), size: 196, rotate: 10, style: high ? { right: PAD - 20, bottom: PAD - 10 } : { right: PAD - 20, top: PAD - 20 } }),
    middle ? box({ position: "absolute", left: 0, right: 0, top: bandTop - 30, height: 14, background: o.second }) : null,
    middle ? box({ position: "absolute", left: 0, right: 0, top: bandTop + bandHeight + 16, height: 14, background: o.second }) : null,
    box({ position: "absolute", left: -60, right: -60, top: bandTop, height: bandHeight, background: o.band, transform: `rotate(${angle}deg)`, flexDirection: "column", justifyContent: "center", alignItems: middle ? "center" : "flex-start", padding: `0 ${PAD + 80}px` },
      spec.content.eyebrow ? box({ fontSize: 24, fontWeight: 600, letterSpacing: "0.16em", textTransform: "uppercase", color: o.bandAccent, marginBottom: 12 }, spec.content.eyebrow) : null,
      Headline({ value: spec.content.headline, highlight: spec.content.highlight, size: fitted.size, rows: fitted.lines, color: o.bandInk, accent: o.bandAccent, font: hFont, weight, align: middle ? "center" : "flex-start" })),
    tag
      ? middle
        ? box({ position: "absolute", left: 0, right: 0, bottom: PAD, justifyContent: "center" }, box(tagStyle, tag))
        : box({ position: "absolute", left: PAD + 30, top: bandTop + bandHeight + 36, transform: `rotate(${angle}deg)`, ...tagStyle }, tag)
      : null,
    v === 0 && badge && named(spec) ? box({ position: "absolute", right: PAD, bottom: PAD - 10, fontFamily: spec.brand.heading, fontWeight: headingWeight(spec), fontSize: 30, color: "#FFFFFF" }, spec.brand.name) : null,
  );
}

/** The highlighted words that fall in one line of the headline. */
function litInRow(spec, rows, rowIndex) {
  const all = rows.flat();
  const mark = words(spec.content.highlight).map((word) => word.toLowerCase());
  if (!mark.length) return "";
  let start = -1;
  for (let at = 0; at + mark.length <= all.length; at += 1) {
    if (mark.every((word, index) => all[at + index].toLowerCase() === word)) { start = at; break; }
  }
  if (start < 0) return "";
  const from = rows.slice(0, rowIndex).flat().length;
  const to = from + rows[rowIndex].length;
  return all.slice(Math.max(start, from), Math.min(start + mark.length, to)).join(" ");
}

/** Each line of the headline on its own tape, stacked and slightly tilted. */
function ribbonTapes(spec, assets, p) {
  const font = spec.brand.body;
  const ink = spec.brand.colours.ink;
  const o = overPhoto(spec, p);
  const fitted = fitHeadline(spec, { width: W - 120, lines: 3, max: 96, min: 50 });
  const tag = spec.content.cta || spec.content.subline;
  const pad = Math.round(fitted.size * 0.28);
  return photoFrame(font,
    Photo({ assets, width: SIZE, height: SIZE, style: { position: "absolute", left: 0, top: 0 } }),
    ...shade({ top: 250, bottom: 320, strength: 0.5 }),
    PhotoLogo({ spec, assets, o, left: PAD - 16, top: PAD - 16 }),
    Sticker({ spec, p: onPhotoSticker(spec, p, o), size: 196, rotate: 10, style: { right: PAD - 20, top: PAD - 20 } }),
    box({ position: "absolute", left: PAD - 24, bottom: tag ? PAD + 112 : PAD, flexDirection: "column", alignItems: "flex-start" },
      spec.content.eyebrow ? box({ padding: "10px 22px", background: o.second, color: textOn(o.second, ink), fontSize: 24, fontWeight: 700, letterSpacing: "0.14em", textTransform: "uppercase", transform: "rotate(-3deg)", marginBottom: 18 }, spec.content.eyebrow) : null,
      fitted.lines.map((row, index) => box({ key: index, marginTop: index ? 10 : 0, padding: `${Math.round(pad * 0.45)}px ${pad}px`, background: o.band, transform: `rotate(${index % 2 ? 1.5 : -1.5}deg)` },
        Headline({ value: row.join(" "), highlight: litInRow(spec, fitted.lines, index), size: fitted.size, rows: [row], color: o.bandInk, accent: o.bandAccent, font: fitted.font, weight: fitted.weight })))),
    tag ? box({ position: "absolute", left: PAD - 24, bottom: PAD, padding: "16px 32px", borderRadius: 999, background: "#FFFFFF", color: ink, fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: 30, maxWidth: W }, tag) : null,
  );
}

// ---------------------------------------------------------------------------
// More arrangements of the photo layouts (spec.variant 0–3): one layout's four
// looks differ in where things sit, not only in colour.

function variantOf(spec) {
  return Math.max(0, Math.min(3, Math.floor(Number(spec.variant) || 0)));
}

const onPhotoSticker = (spec, p, o) => ({ ...p, stickerBg: o.accent, stickerInk: textOn(o.accent, spec.brand.colours.ink) });

function fitHeadline(spec, { width, lines, max, min }) {
  const { font, weight } = headlineFont(spec);
  return { font, weight, ...layoutHeadline(spec.content.headline, { width, lines, max, min, font, weight, spacing: -0.035 }) };
}

function PhotoHeadline({ spec, fitted, accent, color = "#FFFFFF", align = "flex-start", size = 0 }) {
  return Headline({ value: spec.content.headline, highlight: spec.content.highlight, size: size || fitted.size, rows: fitted.lines, color, accent, font: fitted.font, weight: fitted.weight, align });
}

const isBadge = (spec) => spec.logoAt === "badge" && spec.branding === "full";
/** How tall the logo on a photo is: the pill, the logo-only pill, or the big badge. */
const photoLogoHeight = (spec) => (isBadge(spec) ? 176 : !named(spec) && spec.branding !== "person" ? 140 : 116);

/** The logo on a photo: the white pill, or a big badge with the name in white beside it. */
function PhotoLogo({ spec, assets, o, left, top }) {
  if (!isBadge(spec)) return PhotoPill({ spec, assets, left, top });
  return box({ position: "absolute", left, top, alignItems: "center" },
    LogoBadge({ spec, assets, size: 176, ring: o.accent }),
    named(spec) ? box({ marginLeft: 22, flexDirection: "column" },
      box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec), fontSize: 34, color: "#FFFFFF", letterSpacing: "-0.02em" }, spec.brand.name),
      spec.brand.handle ? box({ fontSize: 23, color: "rgba(255,255,255,0.85)" }, spec.brand.handle) : null) : null);
}

/** Full photo, the words centred at the top, the logo and button at the bottom. */
function photoTop(spec, assets, p) {
  const font = spec.brand.body;
  const o = overPhoto(spec, p);
  const fitted = fitHeadline(spec, { width: W, lines: 3, max: 100, min: 50 });
  const lh = photoLogoHeight(spec);
  const logoTop = SIZE - PAD + 16 - lh;
  return photoFrame(font,
    Photo({ assets, width: SIZE, height: SIZE, style: { position: "absolute", left: 0, top: 0 } }),
    box({ position: "absolute", left: 0, right: 0, top: 0, height: 720, backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.6) 50%, rgba(0,0,0,0) 100%)" }),
    ...shade({ bottom: 320, strength: 0.75 }),
    box({ position: "absolute", left: PAD, right: PAD, top: PAD, flexDirection: "column", alignItems: "center" },
      spec.content.eyebrow ? Pill({ value: spec.content.eyebrow, bg: o.accent, color: textOn(o.accent, spec.brand.colours.ink), font, size: 23, self: "center" }) : null,
      box({ marginTop: spec.content.eyebrow ? 24 : 0 }, PhotoHeadline({ spec, fitted, accent: o.accent, align: "center" })),
      subline(spec, p, { width: W - 60, size: 31, align: "center", color: "rgba(255,255,255,0.88)" })),
    PhotoLogo({ spec, assets, o, left: PAD - 16, top: logoTop }),
    spec.content.cta ? box({ position: "absolute", right: PAD, top: logoTop, height: lh, alignItems: "center" }, Pill({ value: spec.content.cta, bg: "#FFFFFF", color: spec.brand.colours.ink, font, size: 27 })) : null,
    Sticker({ spec, p: onPhotoSticker(spec, p, o), size: 186, rotate: -8, style: { right: PAD - 10, top: logoTop - 226 } }),
  );
}

/** The photo in a thick frame of the brand's colour, the logo and button on the frame's bottom edge. */
function photoFramed(spec, assets, p) {
  const font = spec.brand.body;
  const o = overPhoto(spec, p);
  const B = 36;
  const strip = 176;
  const H = SIZE - B - strip;
  const r = R(spec, 30);
  const ink = o.bandInk;
  const person = spec.branding === "person";
  const fitted = fitHeadline(spec, { width: W - 40, lines: 2, max: 90, min: 48 });
  return photoFrame(font,
    box({ position: "absolute", left: 0, top: 0, width: SIZE, height: SIZE, background: o.band }),
    Photo({ assets, width: SIZE - B * 2, height: H, radius: r, style: { position: "absolute", left: B, top: B } }),
    box({ position: "absolute", left: B, top: B + H - 520, width: SIZE - B * 2, height: 520, borderRadius: `0 0 ${r}px ${r}px`, backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.55) 45%, rgba(0,0,0,0.9) 100%)" }),
    Sticker({ spec, p: onPhotoSticker(spec, p, o), size: 190, rotate: 10, style: { right: B + 24, top: B + 24 } }),
    box({ position: "absolute", left: B + 50, right: B + 50, top: B, height: H - 44, flexDirection: "column", justifyContent: "flex-end" },
      spec.content.eyebrow ? box({ fontSize: 24, fontWeight: 600, letterSpacing: "0.16em", textTransform: "uppercase", color: o.accent, marginBottom: 14 }, spec.content.eyebrow) : null,
      PhotoHeadline({ spec, fitted, accent: o.accent })),
    box({ position: "absolute", left: B + 14, right: B + 14, top: B + H, height: strip, alignItems: "center", justifyContent: "space-between" },
      person
        ? box({ flexDirection: "column" },
          spec.signature ? box({ fontFamily: "Caveat", fontWeight: 700, fontSize: 52, lineHeight: 1, color: ink }, (spec.person?.name || "").split(/\s+/)[0]) : null,
          box({ fontSize: 24, color: ink, marginTop: 4 }, [spec.person?.name, named(spec) ? spec.brand.name : ""].filter(Boolean).join(" · ")))
        : box({ alignItems: "center" },
          LogoBadge({ spec, assets, size: 112, ring: o.band === "#FFFFFF" ? "#E5E7EB" : "" }),
          named(spec) ? box({ marginLeft: 20, flexDirection: "column" },
            box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec), fontSize: 34, color: ink, letterSpacing: "-0.02em" }, spec.brand.name),
            spec.brand.handle ? box({ fontSize: 23, color: mix(ink, o.band, 0.35) }, spec.brand.handle) : null) : null),
      spec.content.cta ? Pill({ value: spec.content.cta, bg: ink, color: o.band, font, size: 27, self: "center" }) : null),
  );
}

/** Full photo with the words on a solid card at the bottom left. */
function photoCard(spec, assets, p) {
  const font = spec.brand.body;
  const o = overPhoto(spec, p);
  const width = 790;
  const inner = width - 96;
  const fitted = fitHeadline(spec, { width: inner, lines: 3, max: 84, min: 44 });
  return photoFrame(font,
    Photo({ assets, width: SIZE, height: SIZE, style: { position: "absolute", left: 0, top: 0 } }),
    ...shade({ top: 280 }),
    PhotoLogo({ spec, assets, o, left: PAD - 16, top: PAD - 16 }),
    Sticker({ spec, p: onPhotoSticker(spec, p, o), size: 190, rotate: 10, style: { right: PAD - 20, top: PAD - 20 } }),
    box({ position: "absolute", left: PAD - 30, bottom: PAD - 30, width, flexDirection: "column", padding: "44px 48px", borderRadius: R(spec, 36), background: o.band },
      spec.content.eyebrow ? box({ fontSize: 23, fontWeight: 600, letterSpacing: "0.16em", textTransform: "uppercase", color: o.bandAccent, marginBottom: 14 }, spec.content.eyebrow) : null,
      PhotoHeadline({ spec, fitted, color: o.bandInk, accent: o.bandAccent }),
      subline(spec, p, { width: inner, size: 29, color: mix(o.bandInk, o.band, 0.3), marginTop: 16 }),
      spec.content.cta ? box({ marginTop: 26 }, Pill({ value: spec.content.cta, bg: o.bandInk, color: o.band, font, size: 26 })) : null),
  );
}

/** A cover with everything centred: the logo and name on top, the headline at the bottom. */
function coverCentred(spec, assets, p) {
  const font = spec.brand.body;
  const o = overPhoto(spec, p);
  const name = named(spec) ? spec.brand.name : "";
  const nameSize = name ? fitSize(name, { width: W, lines: 1, max: 110, min: 44, font: spec.brand.heading, weight: spec.brand.headingWeight, spacing: -0.03 }) : 0;
  const fitted = fitHeadline(spec, { width: W, lines: 3, max: 96, min: 48 });
  const strap = spec.content.eyebrow || spec.brand.tagline || spec.brand.handle || "";
  return photoFrame(font,
    Photo({ assets, width: SIZE, height: SIZE, style: { position: "absolute", left: 0, top: 0 } }),
    ...shade({ top: 420, bottom: 620 }),
    box({ position: "absolute", left: PAD, right: PAD, top: PAD - 30, flexDirection: "column", alignItems: "center" },
      LogoBadge({ spec, assets, size: name ? 118 : 150 }),
      name ? box({ marginTop: 14, fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight, fontSize: nameSize, color: "#FFFFFF", letterSpacing: "-0.03em", lineHeight: 1 }, name) : null,
      strap ? box({ marginTop: 16, alignItems: "center", fontSize: 21, letterSpacing: "0.2em", textTransform: "uppercase", color: "rgba(255,255,255,0.9)" },
        box({ width: 56, height: 3, background: o.accent, marginRight: 18 }), box({}, strap), box({ width: 56, height: 3, background: o.accent, marginLeft: 18 })) : null),
    Sticker({ spec, p: onPhotoSticker(spec, p, o), size: 180, rotate: 12, style: { right: PAD - 20, top: 420 } }),
    box({ position: "absolute", left: PAD, right: PAD, bottom: PAD, flexDirection: "column", alignItems: "center" },
      PhotoHeadline({ spec, fitted, accent: o.accent, align: "center" }),
      subline(spec, p, { width: W - 80, size: 30, align: "center", color: "rgba(255,255,255,0.88)", marginTop: 16 }),
      spec.content.cta ? box({ marginTop: 24 }, Pill({ value: spec.content.cta, bg: o.accent, color: textOn(o.accent, spec.brand.colours.ink), font, size: 27 })) : null),
  );
}

/** A cover with a solid masthead of the brand's colour above the photo. */
function coverStrip(spec, assets, p) {
  const font = spec.brand.body;
  const o = overPhoto(spec, p);
  const ink = o.bandInk;
  const name = named(spec) ? spec.brand.name : "";
  const strip = 236;
  const logoSize = 144;
  const nameSize = name ? fitSize(name, { width: W - logoSize - 30, lines: 1, max: 92, min: 40, font: spec.brand.heading, weight: spec.brand.headingWeight, spacing: -0.03 }) : 0;
  const fitted = fitHeadline(spec, { width: W, lines: 3, max: 96, min: 48 });
  const strap = spec.content.eyebrow || spec.brand.tagline || spec.brand.handle || "";
  return photoFrame(font,
    Photo({ assets, width: SIZE, height: SIZE - strip, style: { position: "absolute", left: 0, top: strip } }),
    box({ position: "absolute", left: 0, right: 0, bottom: 0, height: 600, backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.55) 45%, rgba(0,0,0,0.92) 100%)" }),
    box({ position: "absolute", left: 0, right: 0, top: 0, height: strip, background: o.band, alignItems: "center", padding: `0 ${PAD}px` },
      LogoBadge({ spec, assets, size: logoSize, ring: o.band === "#FFFFFF" ? "#E5E7EB" : "" }),
      box({ marginLeft: 28, flexDirection: "column" },
        name ? box({ fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight, fontSize: nameSize, color: ink, lineHeight: 1, letterSpacing: "-0.03em" }, name) : null,
        strap ? box({ marginTop: name ? 14 : 0, fontSize: 22, fontWeight: 600, letterSpacing: "0.16em", textTransform: "uppercase", color: o.bandAccent }, strap) : null)),
    box({ position: "absolute", left: 0, right: 0, top: strip, height: 10, background: o.second }),
    Sticker({ spec, p: onPhotoSticker(spec, p, o), size: 190, rotate: 10, style: { right: PAD - 20, top: strip + 40 } }),
    box({ position: "absolute", left: PAD, right: PAD, bottom: PAD, flexDirection: "column" },
      PhotoHeadline({ spec, fitted, accent: o.accent }),
      box({ marginTop: 22, justifyContent: "space-between", alignItems: "center" },
        box({ fontSize: 30, color: "rgba(255,255,255,0.86)", maxWidth: 620, lineHeight: 1.3 }, spec.content.subline || ""),
        spec.content.cta ? Pill({ value: spec.content.cta, bg: o.accent, color: textOn(o.accent, spec.brand.colours.ink), font, size: 27, self: "center" }) : null)),
  );
}

/** A cover with the headline on the left and the points as cover lines below it. */
function coverLines(spec, assets, p) {
  const font = spec.brand.body;
  const o = overPhoto(spec, p);
  const name = named(spec) ? spec.brand.name : "";
  const logoSize = name ? 110 : 140;
  const nameSize = name ? fitSize(name, { width: W - logoSize - 24, lines: 1, max: 110, min: 44, font: spec.brand.heading, weight: spec.brand.headingWeight, spacing: -0.03 }) : 0;
  const points = spec.content.points.slice(0, 3);
  const top = 310;
  const width = 620;
  const sub = points.length < 3 ? { width: 600, size: 29, color: "rgba(255,255,255,0.86)", marginTop: 18 } : null;
  const pointsHeight = points.reduce((total, point, index) => total + (index ? 18 : 0) + (point.label ? 26 : 0) + 40, 0);
  const room = SIZE - PAD - pointsHeight - (points.length ? 44 : 0) - top - 30 - (sub ? sublineHeight(spec, sub) : 0);
  const fitted = fitHeadline(spec, { width, lines: 4, max: 92, min: 44 });
  const size = Math.max(40, Math.min(fitted.size, Math.floor(room / (fitted.lines.length * 1.06))));
  return photoFrame(font,
    Photo({ assets, width: SIZE, height: SIZE, style: { position: "absolute", left: 0, top: 0 } }),
    box({ position: "absolute", left: 0, top: 0, bottom: 0, width: 840, backgroundImage: "linear-gradient(90deg, rgba(0,0,0,0.86) 0%, rgba(0,0,0,0.62) 55%, rgba(0,0,0,0) 100%)" }),
    ...shade({ top: 300 }),
    box({ position: "absolute", left: PAD, right: PAD, top: PAD - 24, flexDirection: "column" },
      box({ alignItems: "center" },
        LogoBadge({ spec, assets, size: logoSize }),
        name ? box({ marginLeft: 24, fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight, fontSize: nameSize, color: "#FFFFFF", letterSpacing: "-0.03em", lineHeight: 1 }, name) : null),
      box({ marginTop: 16, paddingTop: 12, borderTop: "2px solid rgba(255,255,255,0.6)", justifyContent: "space-between", fontSize: 21, letterSpacing: "0.16em", textTransform: "uppercase", color: "rgba(255,255,255,0.9)" },
        box({}, spec.content.eyebrow || spec.brand.tagline || ""), box({}, spec.brand.handle || ""))),
    box({ position: "absolute", left: PAD, top, width, flexDirection: "column" },
      box({ width: 90, height: 8, background: o.accent, marginBottom: 22 }),
      PhotoHeadline({ spec, fitted, accent: o.accent, size }),
      sub ? subline(spec, p, sub) : null),
    points.length ? box({ position: "absolute", left: PAD, bottom: PAD, width, flexDirection: "column" },
      points.map((point, index) => box({ key: index, flexDirection: "column", marginTop: index ? 18 : 0, paddingLeft: 20, borderLeft: `5px solid ${o.accent}` },
        point.label ? box({ fontSize: 19, fontWeight: 700, letterSpacing: "0.16em", textTransform: "uppercase", color: o.accent }, point.label) : null,
        box({ fontFamily: spec.brand.heading, fontWeight: headingWeight(spec, 700), fontSize: 32, color: "#FFFFFF", lineHeight: 1.15 }, point.text)))) : null,
    spec.content.cta ? box({ position: "absolute", right: PAD, bottom: PAD }, Pill({ value: spec.content.cta, bg: o.accent, color: textOn(o.accent, spec.brand.colours.ink), font, size: 27 })) : null,
    Sticker({ spec, p: onPhotoSticker(spec, p, o), size: 190, rotate: 12, style: { right: PAD - 20, top: 340 } }),
  );
}

/** Photo poster turned over: the photo on top with a round bottom edge, the words below. */
function heroFlip(spec, assets, p) {
  const font = spec.brand.body;
  const person = spec.branding === "person";
  const full = spec.branding === "full";
  const at = full ? spec.logoAt : "";
  const bar = at === "bar";
  const reserve = bar ? 186 : person ? footerSpace(spec) + 20 : full ? 120 : 50;
  const sub = { width: W, maxLines: 2, size: 31, marginTop: 14 };
  const head = headlineHeight(spec, { width: W, lines: 2, max: 88, min: 48 });
  const text = (spec.content.eyebrow ? 44 : 0) + head + sublineHeight(spec, sub);
  const photoHeight = Math.max(380, SIZE - reserve - text - 60);
  const r = R(spec, 70);
  return frame(p, font,
    Photo({ assets, width: SIZE, height: photoHeight, radius: `0 0 ${r}px ${r}px`, style: { position: "absolute", left: 0, top: 0 } }),
    at === "top" || person ? box({ position: "absolute", left: 0, right: 0, top: 0, height: 220, backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0.45), rgba(0,0,0,0))" }) : null,
    at === "top" ? PhotoPill({ spec, assets }) : null,
    at === "badge" ? BigBadge({ spec, assets, p, size: 196, style: { left: PAD - 22, top: PAD - 22 } }) : null,
    person ? box({ position: "absolute", left: PAD - 16, top: PAD - 16, padding: 8, borderRadius: 999, background: "rgba(255,255,255,0.94)" }, CornerBrand({ spec, assets, p: { ...p, ink: spec.brand.colours.ink, line: "#EEEEEE" } })) : null,
    Sticker({ spec, p, size: 190, rotate: 10, style: { right: PAD - 10, top: photoHeight - 140 } }),
    box({ position: "absolute", left: PAD, right: PAD, top: photoHeight + 40, flexDirection: "column" },
      Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
      box({ marginTop: spec.content.eyebrow ? 14 : 0 }, headlineBlock(spec, p, { width: W, lines: 2, max: 88, min: 48 })),
      subline(spec, p, sub)),
    full && !bar ? box({ position: "absolute", left: PAD, right: PAD, bottom: PAD - 20, alignItems: "center", justifyContent: "space-between" },
      box({ fontSize: 25, color: p.muted }, at === "badge" && named(spec) ? spec.brand.name : spec.brand.handle || ""),
      spec.content.cta ? Pill({ value: spec.content.cta, bg: p.accent, color: p.onAccent, font, size: 27 }) : null) : null,
    bar ? BrandBar({ spec, assets, p }) : null,
    person ? PersonBar({ spec, assets, p }) : null,
  );
}

/** The arrangements of the layouts that have more than one; the others draw the same tree in their four colours. */
const ARRANGEMENTS = {
  photo: [photo, photoTop, photoFramed, photoCard],
  magazine: [magazine, coverCentred, coverStrip, coverLines],
  hero: [hero, heroFlip, hero, heroFlip],
};

// ---------------------------------------------------------------------------
// Personal posts: no brand

function personal(spec, assets, p) {
  const name = spec.person?.name || "";
  const said = spec.content.quote || spec.content.subline;
  return frame(p, "Inter",
    box({ position: "absolute", right: -140, top: -140, width: 520, height: 520, borderRadius: 520, background: p.soft }),
    box({ position: "absolute", left: -90, bottom: 120, width: 260, height: 260, borderRadius: 260, background: p.soft }),
    box({ flexDirection: "column", padding: `${PAD + 30}px ${PAD + 10}px 0` },
      box({ fontFamily: "Inter", fontWeight: 600, fontSize: 24, letterSpacing: "0.18em", color: p.accent, textTransform: "uppercase" }, spec.content.eyebrow || "A note"),
      box({ marginTop: 34 }, headlineBlock(spec, p, { width: W - 20, lines: 4, max: 104, min: 56 })),
      box({ marginTop: 34, width: 140, height: 6, borderRadius: 6, background: p.accent }),
      said ? box({ marginTop: 34, fontFamily: "Inter", fontSize: fitSize(said, { width: 860, lines: 4, max: 36, min: 28, font: "Inter", weight: 400 }), lineHeight: 1.45, color: p.muted, maxWidth: 860 }, said) : null,
    ),
    box({ position: "absolute", left: PAD + 10, bottom: PAD, flexDirection: "column" },
      box({ fontFamily: "Caveat", fontWeight: 700, fontSize: 76, color: p.ink, lineHeight: 1 }, name.split(/\s+/)[0] || ""),
      box({ fontFamily: "Inter", fontSize: 22, color: p.muted, marginTop: 6 }, name)),
  );
}

function personalPhoto(spec, assets, p) {
  const name = spec.person?.name || "";
  const width = 760;
  return frame(p, "Inter",
    box({ position: "absolute", left: (SIZE - width) / 2 + 10, top: 80, width, height: 700, background: "rgba(0,0,0,0.10)", borderRadius: 18, transform: "rotate(-2deg)" }),
    box({ position: "absolute", left: (SIZE - width) / 2, top: 64, width, height: 700, flexDirection: "column", padding: 22, background: "#FFFFFF", borderRadius: 18, transform: "rotate(-2deg)" },
      Photo({ assets, width: width - 44, height: 560, radius: 8 }),
      box({ marginTop: 22, justifyContent: "center", fontFamily: "Caveat", fontWeight: 700, fontSize: 52, color: "#2A2420" }, spec.content.eyebrow || name.split(/\s+/)[0] || "")),
    box({ position: "absolute", left: PAD, right: PAD, bottom: 76, flexDirection: "column", alignItems: "center" },
      headlineBlock(spec, p, { width: W, lines: 2, max: 64, min: 40, align: "center" }),
      box({ marginTop: 14, fontSize: 24, color: p.muted }, name)),
  );
}

const LAYOUT_DRAW = { poster, announce, bigtype, hero, plate, split, menu, photo, magazine, banner, frame: framed, steps, list, compare, stat, quote, notes, personal, personalPhoto };

/** One picture's tree, ready for ImageResponse. */
export function drawPost(spec, assets = {}) {
  const fixed = spec.branding === "none" && !["personal", "personalPhoto"].includes(spec.layout) ? { ...spec, layout: "personal" } : spec;
  const draw = ARRANGEMENTS[fixed.layout]?.[variantOf(fixed)] || LAYOUT_DRAW[fixed.layout] || poster;
  return draw(fixed, assets, paletteOf(fixed));
}

/**
 * For a poster the AI painted: the real logo and name on a white pill at the
 * top left (the AI was told to leave that corner plain), over a see-through square.
 */
export function drawLogoOverlay(spec, assets = {}) {
  if (spec.branding === "none") return box({ width: SIZE, height: SIZE });
  return box({ width: SIZE, height: SIZE, position: "relative" }, PhotoPill({ spec, assets, left: 40, top: 40 }));
}

// ---------------------------------------------------------------------------
// Brand pictures: the letters logo, and the logo on a square for profile pictures.

/** A plain logo from the business's initials, in its colours (no AI needed). */
export function drawLettersLogo({ name, colours, heading, headingWeight }, size = 1024) {
  const initials = (String(name).match(/\p{L}+/gu) || ["A"]).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  const fg = textOn(colours.primary, colours.ink);
  return box({ width: size, height: size, alignItems: "center", justifyContent: "center", background: "transparent" },
    box({ width: size * 0.92, height: size * 0.92, borderRadius: size, background: colours.primary, alignItems: "center", justifyContent: "center", border: `${size * 0.035}px solid ${colours.accent}` },
      box({ fontFamily: heading, fontWeight: headingWeight, fontSize: size * (initials.length > 1 ? 0.36 : 0.46), color: fg, letterSpacing: "-0.04em" }, initials)));
}

/** The logo centred on a square, for profile pictures (safe inside a circle crop). */
export function drawProfilePicture({ logoSrc, width, height, background }, size = 1080) {
  const inner = size * 0.62;
  const ratio = (width || 1) / (height || 1);
  return box({ width: size, height: size, alignItems: "center", justifyContent: "center", background },
    h("img", { src: logoSrc, width: ratio >= 1 ? inner : inner * ratio, height: ratio >= 1 ? inner / ratio : inner }));
}
