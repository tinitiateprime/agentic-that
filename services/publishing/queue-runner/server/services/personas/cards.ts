// Picture cards: a clean, designed picture for a post, with its headline and a
// few short points, in the persona's own colours. Drawn as a web page and
// photographed by the Companion's browser, so the type looks right on every
// computer. 1080×1350 (4:5) suits Instagram, Facebook and LinkedIn feeds.

import { chromium, type Browser } from "playwright-core";
import { detectedExternalBrowserExecutablePath } from "../../engines/external-browser/index.js";

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

export type CardTheme = { background: string; glow: string; ink: string; muted: string; accent: string; accentInk: string };

/** Calm, high-contrast palettes. A persona always gets the same one. */
export const CARD_THEMES: CardTheme[] = [
  { background: "#0f1b2d", glow: "#1d3557", ink: "#f8fafc", muted: "#a9b8cc", accent: "#f4b942", accentInk: "#1b1300" },
  { background: "#102a22", glow: "#1d4d3c", ink: "#f4fbf7", muted: "#a7c9b9", accent: "#9be15d", accentInk: "#0f2408" },
  { background: "#1c1917", glow: "#3b2f28", ink: "#fafaf9", muted: "#c7bdb4", accent: "#fb923c", accentInk: "#2a1203" },
  { background: "#1e1b4b", glow: "#3730a3", ink: "#f5f3ff", muted: "#c4b5fd", accent: "#f472b6", accentInk: "#2b0618" },
  { background: "#f7f3ea", glow: "#ece3d0", ink: "#1f2937", muted: "#6b7280", accent: "#d9480f", accentInk: "#ffffff" },
  { background: "#0b1f33", glow: "#12416b", ink: "#f0f9ff", muted: "#9cc7e6", accent: "#38bdf8", accentInk: "#032536" },
];

export function themeFor(seed: string) {
  let hash = 0;
  for (const character of seed) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return CARD_THEMES[hash % CARD_THEMES.length];
}

export type CardSpec = { personaName: string; headline: string; points: string[]; theme: CardTheme };

const escape = (value: string) => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] as string);

/** The card as a web page. Its headline shrinks until everything fits. */
export function cardHtml({ personaName, headline, points, theme }: CardSpec) {
  const items = points.filter(Boolean).slice(0, 3);
  return `<!doctype html><html><head><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${CARD_WIDTH}px; height: ${CARD_HEIGHT}px; }
body {
  font-family: "Inter", "Segoe UI", "SF Pro Display", "Helvetica Neue", Arial, sans-serif;
  background: radial-gradient(circle at 85% 12%, ${theme.glow} 0, transparent 46%), radial-gradient(circle at 8% 92%, ${theme.glow} 0, transparent 40%), ${theme.background};
  color: ${theme.ink}; overflow: hidden; position: relative;
}
.frame { position: absolute; inset: 72px 80px 96px; display: flex; flex-direction: column; }
.tag { display: inline-flex; align-self: flex-start; align-items: center; gap: 14px; font-size: 26px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: ${theme.muted}; }
.tag::before { content: ""; width: 44px; height: 6px; border-radius: 3px; background: ${theme.accent}; }
.body { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 56px; min-height: 0; }
h1 { font-size: 104px; line-height: 1.04; font-weight: 800; letter-spacing: -.03em; text-wrap: balance; overflow-wrap: anywhere; }
ol { list-style: none; display: grid; gap: 26px; }
li { display: grid; grid-template-columns: 64px 1fr; align-items: center; gap: 24px; font-size: 42px; line-height: 1.25; font-weight: 600; color: ${theme.ink}; }
li span { display: grid; width: 64px; height: 64px; place-items: center; border-radius: 18px; background: ${theme.accent}; color: ${theme.accentInk}; font-size: 32px; font-weight: 800; }
.foot { display: flex; align-items: center; justify-content: space-between; padding-top: 36px; border-top: 2px solid ${theme.muted}33; font-size: 30px; font-weight: 700; color: ${theme.muted}; }
.foot b { color: ${theme.ink}; font-weight: 800; }
.save { display: inline-flex; align-items: center; gap: 12px; padding: 14px 26px; border-radius: 999px; background: ${theme.accent}; color: ${theme.accentInk}; font-size: 26px; font-weight: 800; }
</style></head><body><div class="frame">
<div class="tag">${escape(personaName)}</div>
<div class="body" id="body"><h1 id="headline">${escape(headline)}</h1>${items.length ? `<ol>${items.map((item, index) => `<li><span>${index + 1}</span>${escape(item)}</li>`).join("")}</ol>` : ""}</div>
<div class="foot"><b>Follow for more</b><span class="save">Save this ↓</span></div>
</div><script>(() => {
const body = document.getElementById("body");
const headline = document.getElementById("headline");
let size = ${items.length ? 104 : 128};
headline.style.fontSize = size + "px";
while (body.scrollHeight > body.clientHeight && size > 44) { size -= 4; headline.style.fontSize = size + "px"; }
document.body.dataset.ready = "1";
})();</script></body></html>`;
}

/** Draws the cards as PNG pictures with one browser, then closes it. */
export async function renderCards(specs: CardSpec[], executablePath = detectedExternalBrowserExecutablePath()): Promise<Buffer[]> {
  if (!specs.length) return [];
  if (!executablePath) throw new Error("Install Google Chrome or Microsoft Edge so the Companion can make picture cards.");
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({ executablePath, headless: true, args: ["--hide-scrollbars", "--force-color-profile=srgb"] });
    const page = await browser.newPage({ viewport: { width: CARD_WIDTH, height: CARD_HEIGHT }, deviceScaleFactor: 1 });
    const pictures: Buffer[] = [];
    for (const spec of specs) {
      await page.setContent(cardHtml(spec), { waitUntil: "load" });
      await page.waitForFunction(() => document.body.dataset.ready === "1", undefined, { timeout: 10_000 });
      await page.evaluate(() => document.fonts.ready);
      pictures.push(await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: CARD_WIDTH, height: CARD_HEIGHT } }));
    }
    return pictures;
  } finally {
    await browser?.close().catch(() => undefined);
  }
}
