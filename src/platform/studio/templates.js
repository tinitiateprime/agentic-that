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
    return { ...base, onAccent: textOn(base.accent, base.ink), highlight: base.accent, eyebrow: base.accent, line: mix(base.bg, base.ink, 0.15), footerBg: base.bg, footerInk: base.ink };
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
      footerBg: mix(bg, "#FFFFFF", 0.06), footerInk: "#FFFFFF",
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
    };
  }
  return {
    bg: paper, ink, muted: mix(ink, paper, 0.35), soft: mix(paper, primary, 0.08), card: "#FFFFFF",
    accent: readable(primary, paper, 3), onAccent: textOn(readable(primary, paper, 3), ink),
    highlight: readable(primary, paper, 3), primary: readable(primary, paper, 3), second: accent, eyebrow: readable(primary, paper, 4.5),
    line: mix(paper, ink, 0.14), footerBg: "#FFFFFF", footerInk: ink, marker: mix(accent, paper, 0.35),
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

function Eyebrow({ value, color, font, size = 26 }) {
  if (!value) return null;
  return box({ fontFamily: font, fontWeight: 600, fontSize: size, letterSpacing: "0.16em", color, textTransform: "uppercase" }, value);
}

function Pill({ value, bg, color, font, size = 26, border = "", self = "flex-start" }) {
  if (!value) return null;
  return box({ alignSelf: self, alignItems: "center", padding: `${size * 0.5}px ${size * 1.05}px`, borderRadius: 999, background: bg, color, fontFamily: font, fontWeight: 600, fontSize: size, ...(border ? { border: `3px solid ${border}` } : {}) }, value);
}

function Icon({ assets, name, color, size }) {
  const src = assets.icon?.(name, color, size);
  return src ? h("img", { src, width: size, height: size }) : null;
}

/** The logo in a round white badge (or the business's initials in its colour). */
function LogoBadge({ spec, assets, size = 96, ring = "" }) {
  const logo = spec.brand.logo;
  const inner = size * 0.78;
  if (assets.logo && logo) {
    const ratio = (logo.width || 1) / (logo.height || 1);
    const width = ratio >= 1 ? inner : inner * ratio;
    const height = ratio >= 1 ? inner / ratio : inner;
    return box({ width: size, height: size, borderRadius: size, background: "#FFFFFF", alignItems: "center", justifyContent: "center", ...(ring ? { border: `4px solid ${ring}` } : {}) },
      h("img", { src: assets.logo, width, height }));
  }
  const initials = (spec.brand.name.match(/\p{L}+/gu) || ["A"]).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  return box({ width: size, height: size, borderRadius: size, background: spec.brand.colours.primary, color: textOn(spec.brand.colours.primary), alignItems: "center", justifyContent: "center", fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight, fontSize: size * 0.4, ...(ring ? { border: `4px solid ${ring}` } : {}) }, initials);
}

/** The business's footer: logo, name, handle, call to action. */
function BrandBar({ spec, assets, p, cta = true }) {
  const logo = spec.brand.logo;
  // A wide logo that already shows the name stands alone, without the name typed again.
  // A round or square one (an emblem) always gets the name beside it: its own small words can't be read in a post.
  const ratio = (logo?.width || 1) / (logo?.height || 1);
  const wide = Boolean(assets.logo && logo?.showsName && ratio >= 1.6);
  return box(
    { position: "absolute", left: 0, right: 0, bottom: 0, height: 150, padding: `0 ${PAD}px`, alignItems: "center", justifyContent: "space-between", background: p.footerBg, borderTop: `4px solid ${p.ink === p.footerInk ? p.ink : p.line}` },
    box({ alignItems: "center" },
      wide
        ? h("img", { src: assets.logo, height: Math.min(90, 420 / ratio), width: Math.min(90, 420 / ratio) * ratio })
        : LogoBadge({ spec, assets, size: 92, ring: p.footerBg === "#FFFFFF" ? "#EEEEEE" : "" }),
      !wide ? box({ flexDirection: "column", marginLeft: 24 },
        box({ fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight === 400 ? 400 : 800, fontSize: 34, color: p.footerInk, letterSpacing: "-0.02em" }, spec.brand.name),
        spec.brand.handle ? box({ fontFamily: spec.brand.body, fontSize: 25, color: mix(p.footerInk, p.footerBg, 0.4), marginTop: 2 }, spec.brand.handle) : null,
      ) : null,
    ),
    cta && spec.content.cta ? Pill({ value: spec.content.cta, bg: "transparent", color: p.footerInk, border: p.footerInk, font: spec.brand.body, size: 26, self: "center" }) : null,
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
    LogoBadge({ spec, assets, size: 64, ring: p.line }),
    box({ marginLeft: 14, fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight === 400 ? 400 : 700, fontSize: 26, color: p.ink }, spec.brand.name));
}

function Footer({ spec, assets, p }) {
  if (spec.branding === "full") return BrandBar({ spec, assets, p });
  return PersonBar({ spec, assets, p });
}

const footerSpace = (spec) => (spec.branding === "full" ? 150 : 190);

function Rings({ color, right = -160, top = -160, size = 620 }) {
  return box({ position: "absolute", right, top, width: size, height: size, borderRadius: size, border: `3px solid ${color}` },
    box({ position: "absolute", left: 90, top: 90, width: size - 180, height: size - 180, borderRadius: size, border: `3px solid ${color}` }));
}

function frame(p, font, ...children) {
  return box({ width: SIZE, height: SIZE, position: "relative", flexDirection: "column", background: p.bg, fontFamily: font, color: p.ink, overflow: "hidden" }, ...children);
}

function headlineBlock(spec, p, { width = SIZE - PAD * 2, lines = 3, max = 112, min = 54, align = "flex-start" } = {}) {
  const font = spec.branding === "none" ? "DM Serif Display" : spec.brand.heading;
  const weight = spec.branding === "none" ? 400 : spec.brand.headingWeight;
  const fitted = layoutHeadline(spec.content.headline, { width, lines, max, min, font, weight, spacing: font === "DM Serif Display" ? -0.01 : -0.035 });
  return Headline({ value: spec.content.headline, highlight: spec.content.highlight, size: fitted.size, rows: fitted.lines, color: p.ink, accent: p.highlight, font, weight, marker: spec.theme === "light" ? p.marker : spec.theme === "brand" ? p.marker : "", align });
}

function subline(spec, p, { size = 34, width = SIZE - PAD * 2, maxLines = 2 } = {}) {
  if (!spec.content.subline) return null;
  const fitted = fitSize(spec.content.subline, { width, lines: maxLines, max: size, min: 24, font: spec.branding === "none" ? "Inter" : spec.brand.body, weight: 400 });
  return box({ fontFamily: spec.branding === "none" ? "Inter" : spec.brand.body, fontSize: fitted, lineHeight: 1.35, color: p.muted, marginTop: 22, maxWidth: width }, spec.content.subline);
}

// ---------------------------------------------------------------------------
// Layouts

function poster(spec, assets, p) {
  const font = spec.brand.body;
  const points = spec.content.points.slice(0, 3);
  return frame(p, font,
    Rings({ color: p.line }),
    box({ flexDirection: "column", padding: `${PAD}px ${PAD}px 0`, width: SIZE },
      Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
      box({ marginTop: 18 }, headlineBlock(spec, p, { width: 860, lines: 3, max: points.length ? 104 : 120 })),
      subline(spec, p, { width: 820, maxLines: points.length ? 1 : 2 }),
      // The points follow the words (never on top of them), beside the icon tile.
      points.length ? box({ flexDirection: "column", width: 540, marginTop: 40 },
        points.map((point, index) => box({ key: index, alignItems: "center", marginTop: index ? 16 : 0 },
          box({ width: 44, height: 44, flexShrink: 0, borderRadius: 44, background: p.soft, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: "check", color: p.primary, size: 26 })),
          box({ marginLeft: 18, fontSize: 30, fontWeight: 600, color: p.ink, lineHeight: 1.2 }, point.text)))) : null,
    ),
    box({ position: "absolute", right: PAD, bottom: 150 + 64, width: 300, height: 300, borderRadius: 72, background: p.accent, alignItems: "center", justifyContent: "center", transform: "rotate(-6deg)" },
      Icon({ assets, name: spec.content.icon, color: p.onAccent, size: 150 })),
    box({ position: "absolute", right: PAD + 250, bottom: 150 + 300, width: 54, height: 54, borderRadius: 54, background: p.second || p.highlight, opacity: 0.9 }),
    Footer({ spec, assets, p }),
  );
}

function steps(spec, assets, p) {
  const font = spec.brand.body;
  const points = spec.content.points.slice(0, 4);
  const count = points.length;
  const gap = 20;
  const width = (SIZE - PAD * 2 - gap * (count - 1)) / count;
  const bottom = footerSpace(spec) + (spec.branding === "full" ? 0 : 20);
  const person = spec.branding === "person";
  const tallest = person ? 390 : spec.content.subline ? 440 : 480;
  return frame(p, font,
    Rings({ color: p.line, right: -220, top: -220 }),
    box({ flexDirection: "column", padding: `${PAD}px ${PAD}px 0` },
      spec.branding === "person" ? box({ justifyContent: "space-between", alignItems: "center", marginBottom: 26 }, SeriesPill({ spec, p }) || box({}), CornerBrand({ spec, assets, p })) : null,
      person ? null : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
      box({ marginTop: 14 }, headlineBlock(spec, p, { width: 900, lines: 2, max: person ? 92 : 104 })),
      person ? null : subline(spec, p, { size: 32, maxLines: 1 }),
    ),
    box({ position: "absolute", left: PAD, right: PAD, bottom, height: tallest, alignItems: "flex-end" },
      points.map((point, index) => {
        const height = tallest * (0.46 + (0.54 * (index + 1)) / count);
        const tint = count === 1 ? 1 : index / (count - 1);
        const bg = mix(mix(p.bg, p.primary, 0.18), p.primary, tint);
        const fg = textOn(bg, p.ink === "#FFFFFF" ? "#111111" : p.ink);
        return box({ key: index, width, height, marginLeft: index ? gap : 0, borderRadius: "28px 28px 0 0", background: bg, flexDirection: "column", padding: "26px 24px" },
          box({ fontSize: 21, fontWeight: 600, letterSpacing: "0.14em", color: mix(fg, bg, 0.25), textTransform: "uppercase" }, point.label || String(index + 1).padStart(2, "0")),
          box({ marginTop: 10, fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight === 400 ? 400 : 700, fontSize: fitSize(point.text, { width: width - 48, lines: 3, max: 38, min: 24, font: spec.brand.heading, weight: 700 }), lineHeight: 1.15, color: fg }, point.text));
      })),
    Footer({ spec, assets, p }),
  );
}

function list(spec, assets, p) {
  const font = spec.brand.body;
  const points = spec.content.points.slice(0, 4);
  const tight = points.length > 3;
  return frame(p, font,
    box({ flexDirection: "column", padding: `${PAD}px ${PAD}px 0` },
      box({ justifyContent: "space-between", alignItems: "center" },
        spec.branding === "person" ? SeriesPill({ spec, p }) || Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }) : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
        spec.branding === "person" ? CornerBrand({ spec, assets, p }) : box({ width: 84, height: 84, borderRadius: 24, background: p.accent, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: spec.content.icon, color: p.onAccent, size: 46 })),
      ),
      box({ marginTop: 26 }, headlineBlock(spec, p, { width: SIZE - PAD * 2, lines: 2, max: tight ? 84 : 96 })),
      box({ flexDirection: "column", marginTop: tight ? 30 : 40, padding: "18px 34px", borderRadius: 32, background: p.card, border: `2px solid ${p.line}` },
        points.map((point, index) => box({ key: index, alignItems: "center", padding: tight ? "15px 0" : "22px 0", borderTop: index ? `2px solid ${p.line}` : "none" },
          box({ width: 58, height: 58, borderRadius: 58, background: p.accent, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: "check", color: p.onAccent, size: 32 })),
          box({ flexDirection: "column", marginLeft: 26 },
            point.label ? box({ fontSize: 20, fontWeight: 600, letterSpacing: "0.12em", color: p.muted, textTransform: "uppercase" }, point.label) : null,
            box({ fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight === 400 ? 400 : 700, fontSize: tight ? 33 : 38, color: p.ink, letterSpacing: "-0.02em" }, point.text))))),
    ),
    Footer({ spec, assets, p }),
  );
}

function compare(spec, assets, p) {
  const font = spec.brand.body;
  const { left, right } = spec.content.compare;
  const cardWidth = (SIZE - PAD * 2 - 28) / 2;
  const sideTitle = (value, width) => fitSize(value, { width: width - 64, lines: 2, max: 46, min: 28, font: spec.brand.heading, weight: 700, spacing: -0.02 });
  return frame(p, font,
    box({ flexDirection: "column", padding: `${PAD - 8}px ${PAD}px 0` },
      box({ justifyContent: "space-between", alignItems: "center", marginBottom: 30 },
        spec.branding === "person" ? (SeriesPill({ spec, p }) || box({})) : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
        spec.branding === "person" ? CornerBrand({ spec, assets, p }) : box({})),
      headlineBlock(spec, p, { width: SIZE - PAD * 2, lines: 2, max: spec.branding === "person" ? 88 : 100 }),
      box({ marginTop: spec.branding === "person" ? 32 : 40, justifyContent: "space-between" },
        box({ width: cardWidth, height: 330, flexDirection: "column", justifyContent: "flex-end", padding: 32, borderRadius: 32, border: `3px dashed ${p.line}`, background: p.soft, position: "relative" },
          box({ position: "absolute", right: 26, top: 26, width: 70, height: 70, borderRadius: 70, background: p.second || p.highlight, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: "x", color: textOn(p.second || p.highlight), size: 36 })),
          box({ fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight === 400 ? 400 : 700, fontSize: sideTitle(left.title, cardWidth), color: p.muted, textDecoration: "line-through", lineHeight: 1.1 }, left.title),
          left.note ? box({ marginTop: 10, fontSize: 25, color: p.muted, lineHeight: 1.3 }, left.note) : null),
        box({ width: cardWidth, height: 330, flexDirection: "column", justifyContent: "flex-end", padding: 32, borderRadius: 32, background: p.accent, position: "relative" },
          box({ position: "absolute", right: 26, top: 26, width: 70, height: 70, borderRadius: 70, background: p.bg, alignItems: "center", justifyContent: "center" }, Icon({ assets, name: "check", color: p.highlight === p.accent ? p.ink : p.highlight, size: 38 })),
          box({ fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight === 400 ? 400 : 800, fontSize: sideTitle(right.title, cardWidth), color: p.onAccent, lineHeight: 1.1 }, right.title),
          right.note ? box({ marginTop: 10, fontSize: 25, color: mix(p.onAccent, p.accent, 0.15), lineHeight: 1.3 }, right.note) : null),
      ),
      spec.content.quote || spec.content.subline ? box({ marginTop: 34, alignItems: "center", justifyContent: "center" },
        Icon({ assets, name: "lightbulb", color: p.highlight, size: 34 }),
        box({ marginLeft: 14, fontSize: 29, color: p.ink, maxWidth: 860 }, spec.content.quote || spec.content.subline)) : null,
    ),
    Footer({ spec, assets, p }),
  );
}

function stat(spec, assets, p) {
  const font = spec.brand.body;
  const value = spec.content.stat?.value || "1";
  const size = fitSize(value, { width: SIZE - PAD * 2, lines: 1, max: 330, min: 140, font: spec.brand.heading, weight: spec.brand.headingWeight, spacing: -0.05 });
  return frame(p, font,
    Rings({ color: p.line, right: -260, top: 120, size: 760 }),
    box({ flexDirection: "column", padding: `${PAD}px ${PAD}px 0` },
      box({ justifyContent: "space-between", alignItems: "center" },
        spec.branding === "person" ? (SeriesPill({ spec, p }) || Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font })) : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
        spec.branding === "person" ? CornerBrand({ spec, assets, p }) : null),
      box({ marginTop: 20, fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight, fontSize: size, lineHeight: 1, color: p.highlight, letterSpacing: "-0.05em" }, value),
      box({ marginTop: 6, fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight === 400 ? 400 : 700, fontSize: fitSize(spec.content.stat?.label || "", { width: 860, lines: 2, max: 58, min: 34, font: spec.brand.heading, weight: 700, spacing: -0.02 }), lineHeight: 1.12, color: p.ink, maxWidth: 880, letterSpacing: "-0.02em" }, spec.content.stat?.label || ""),
      box({ marginTop: 26, width: 120, height: 10, borderRadius: 10, background: p.accent }),
      box({ marginTop: 26 }, headlineBlock({ ...spec, content: { ...spec.content, highlight: "" } }, { ...p, ink: p.muted }, { width: 860, lines: 2, max: 44, min: 28 })),
    ),
    Footer({ spec, assets, p }),
  );
}

function quote(spec, assets, p) {
  const font = spec.brand.body;
  const said = spec.content.quote || spec.content.headline;
  const size = fitSize(said, { width: SIZE - PAD * 2, lines: 5, max: 76, min: 40, font: spec.brand.heading, weight: 700, spacing: -0.02 });
  return frame(p, font,
    box({ flexDirection: "column", justifyContent: "center", padding: `0 ${PAD}px`, height: SIZE - footerSpace(spec) },
      box({ justifyContent: "space-between", alignItems: "flex-start" },
        box({ fontFamily: "DM Serif Display", fontSize: 260, lineHeight: 0.8, color: p.accent, height: 150 }, "“"),
        spec.branding === "person" ? CornerBrand({ spec, assets, p }) : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font })),
      box({ marginTop: 10, fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight === 400 ? 400 : 700, fontSize: size, lineHeight: 1.18, color: p.ink, letterSpacing: "-0.02em", maxWidth: SIZE - PAD * 2 }, said),
      spec.content.quote && spec.content.headline !== said ? box({ marginTop: 30, fontSize: 30, color: p.muted }, spec.content.headline) : null,
    ),
    Footer({ spec, assets, p }),
  );
}

function photo(spec, assets, p) {
  const font = spec.brand.body;
  const shade = "#000000";
  return box({ width: SIZE, height: SIZE, position: "relative", flexDirection: "column", background: "#111111", fontFamily: font, overflow: "hidden" },
    assets.photo ? h("img", { src: assets.photo, width: SIZE, height: SIZE, style: { position: "absolute", left: 0, top: 0, objectFit: "cover" } }) : null,
    box({ position: "absolute", left: 0, right: 0, bottom: 0, height: 700, backgroundImage: `linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.55) 45%, ${shade} 100%)` }),
    box({ position: "absolute", left: 0, right: 0, top: 0, height: 220, backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0.45), rgba(0,0,0,0))" }),
    box({ position: "absolute", left: PAD - 16, top: PAD - 16, alignItems: "center", padding: "10px 26px 10px 10px", borderRadius: 999, background: "rgba(255,255,255,0.94)" },
      LogoBadge({ spec, assets, size: 70 }),
      box({ marginLeft: 16, flexDirection: "column" },
        box({ fontFamily: spec.brand.heading, fontWeight: spec.brand.headingWeight === 400 ? 400 : 800, fontSize: 28, color: spec.brand.colours.ink }, spec.branding === "person" && spec.person ? spec.person.name : spec.brand.name),
        box({ fontSize: 20, color: mix(spec.brand.colours.ink, "#FFFFFF", 0.4) }, spec.branding === "person" ? spec.brand.name : spec.brand.handle || spec.brand.tagline || ""))),
    box({ position: "absolute", left: PAD, right: PAD, bottom: PAD, flexDirection: "column" },
      spec.content.eyebrow ? Pill({ value: spec.content.eyebrow, bg: spec.brand.colours.accent, color: textOn(spec.brand.colours.accent, spec.brand.colours.ink), font, size: 22 }) : null,
      box({ marginTop: 22 }, Headline({ value: spec.content.headline, highlight: spec.content.highlight, ...(({ size, lines }) => ({ size, rows: lines }))(layoutHeadline(spec.content.headline, { width: SIZE - PAD * 2, lines: 3, max: 100, min: 50, font: spec.brand.heading, weight: spec.brand.headingWeight, spacing: -0.035 })), color: "#FFFFFF", accent: readable(spec.brand.colours.accent, "#111111", 3), font: spec.brand.heading, weight: spec.brand.headingWeight })),
      box({ marginTop: 24, justifyContent: "space-between", alignItems: "center" },
        box({ fontSize: 30, color: "rgba(255,255,255,0.82)", maxWidth: 640 }, spec.content.subline || ""),
        spec.content.cta ? Pill({ value: spec.content.cta, bg: "#FFFFFF", color: spec.brand.colours.ink, font, size: 26, self: "center" }) : null)),
  );
}

function framed(spec, assets, p) {
  const font = spec.brand.body;
  const bottom = footerSpace(spec);
  // The photo starts below the headline, however many lines it took.
  const heading = layoutHeadline(spec.content.headline, { width: SIZE - PAD * 2, lines: 2, max: 84, min: 46, font: spec.brand.heading, weight: spec.brand.headingWeight, spacing: -0.035 });
  const top = PAD - 6 + (spec.branding === "person" ? 64 : 34) + 16 + Math.ceil(heading.lines.length * heading.size * 1.06) + 40;
  const height = SIZE - top - bottom - 40;
  return frame(p, font,
    box({ flexDirection: "column", padding: `${PAD - 6}px ${PAD}px 0` },
      box({ justifyContent: "space-between", alignItems: "center" },
        spec.branding === "person" ? (SeriesPill({ spec, p }) || Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font })) : Eyebrow({ value: spec.content.eyebrow, color: p.eyebrow, font }),
        spec.branding === "person" ? CornerBrand({ spec, assets, p }) : null),
      box({ marginTop: 16 }, headlineBlock(spec, p, { width: SIZE - PAD * 2, lines: 2, max: 84, min: 46 }))),
    box({ position: "absolute", left: PAD, right: PAD, top, height, borderRadius: 36, overflow: "hidden", background: p.soft, border: `8px solid ${p.card}` },
      assets.photo ? h("img", { src: assets.photo, width: SIZE - PAD * 2, height, style: { objectFit: "cover" } }) : null),
    box({ position: "absolute", right: PAD - 20, top: top - 36, width: 96, height: 96, borderRadius: 96, background: p.accent, alignItems: "center", justifyContent: "center", border: `6px solid ${p.bg}` }, Icon({ assets, name: spec.content.icon, color: p.onAccent, size: 46 })),
    Footer({ spec, assets, p }),
  );
}

function notes(spec, assets, p) {
  const font = spec.brand.body;
  const body = spec.content.points.length >= 2
    ? box({ flexDirection: "column", marginTop: 40 },
      spec.content.points.slice(0, 3).map((point, index) => box({ key: index, alignItems: "center", marginTop: index ? 20 : 0, padding: "22px 28px", borderRadius: 26, background: p.card },
        box({ width: 50, height: 50, borderRadius: 50, background: p.accent, alignItems: "center", justifyContent: "center", fontSize: 24, fontWeight: 600, color: p.onAccent }, String(index + 1)),
        box({ marginLeft: 22, fontSize: 33, fontWeight: 600, color: p.ink }, point.text))))
    : box({ flexDirection: "column", marginTop: 40, padding: "34px 36px", borderRadius: 30, background: p.card },
      box({ fontSize: 34, lineHeight: 1.35, color: p.ink }, spec.content.subline || spec.content.quote || ""));
  return frame(p, font,
    box({ position: "absolute", left: -200, bottom: -260, width: 640, height: 640, borderRadius: 640, background: p.soft }),
    box({ flexDirection: "column", padding: `${PAD - 6}px ${PAD}px 0` },
      box({ justifyContent: "space-between", alignItems: "center" }, SeriesPill({ spec, p }) || Eyebrow({ value: spec.content.eyebrow, color: p.highlight, font }), CornerBrand({ spec, assets, p })),
      box({ marginTop: 44 }, headlineBlock(spec, p, { width: SIZE - PAD * 2, lines: 3, max: 104, min: 52 })),
      body,
      spec.content.quote && spec.content.points.length >= 2 ? box({ marginTop: 30, alignItems: "center" },
        Icon({ assets, name: "lightbulb", color: p.highlight, size: 34 }),
        box({ marginLeft: 14, fontSize: 28, color: p.muted }, spec.content.quote)) : null,
    ),
    PersonBar({ spec, assets, p }),
  );
}

function personal(spec, assets, p) {
  const name = spec.person?.name || "";
  const said = spec.content.quote || spec.content.subline;
  return frame(p, "Inter",
    box({ position: "absolute", right: -140, top: -140, width: 520, height: 520, borderRadius: 520, background: p.soft }),
    box({ position: "absolute", left: -90, bottom: 120, width: 260, height: 260, borderRadius: 260, background: p.soft }),
    box({ flexDirection: "column", padding: `${PAD + 30}px ${PAD + 10}px 0` },
      box({ fontFamily: "Inter", fontWeight: 600, fontSize: 24, letterSpacing: "0.18em", color: p.accent, textTransform: "uppercase" }, spec.content.eyebrow || "A note"),
      box({ marginTop: 34 }, headlineBlock(spec, p, { width: SIZE - PAD * 2 - 20, lines: 4, max: 104, min: 56 })),
      box({ marginTop: 34, width: 140, height: 6, borderRadius: 6, background: p.accent }),
      said ? box({ marginTop: 34, fontFamily: "Inter", fontSize: fitSize(said, { width: 860, lines: 4, max: 36, min: 26, font: "Inter", weight: 400 }), lineHeight: 1.45, color: p.muted, maxWidth: 860 }, said) : null,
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
    box({ position: "absolute", left: (SIZE - width) / 2, top: 64, width, height: 700, flexDirection: "column", padding: 22, background: "#FFFFFF", borderRadius: 18, transform: "rotate(-2deg)", boxShadow: "0 30px 60px rgba(0,0,0,0.18)" },
      box({ width: width - 44, height: 560, borderRadius: 8, overflow: "hidden", background: p.soft },
        assets.photo ? h("img", { src: assets.photo, width: width - 44, height: 560, style: { objectFit: "cover" } }) : null),
      box({ marginTop: 22, justifyContent: "center", fontFamily: "Caveat", fontWeight: 700, fontSize: 52, color: "#2A2420" }, spec.content.eyebrow || name.split(/\s+/)[0] || "")),
    box({ position: "absolute", left: PAD, right: PAD, bottom: 76, flexDirection: "column", alignItems: "center" },
      headlineBlock(spec, p, { width: SIZE - PAD * 2, lines: 2, max: 64, min: 40, align: "center" }),
      box({ marginTop: 14, fontSize: 24, color: p.muted }, name)),
  );
}

const LAYOUT_DRAW = { poster, steps, list, compare, stat, quote, photo, frame: framed, notes, personal, personalPhoto };

/** One picture's tree, ready for ImageResponse. */
export function drawPost(spec, assets = {}) {
  const draw = LAYOUT_DRAW[spec.layout] || poster;
  const fixed = spec.branding === "none" && !["personal", "personalPhoto"].includes(spec.layout) ? { ...spec, layout: "personal" } : spec;
  return (LAYOUT_DRAW[fixed.layout] || draw)(fixed, assets, paletteOf(fixed));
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
