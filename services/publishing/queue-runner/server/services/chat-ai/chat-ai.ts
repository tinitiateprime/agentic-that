// ChatGPT, Claude and Gemini through the user's own logins. Each app gets its
// own dedicated Chrome or Edge profile (the same real-browser engine the
// Companion uses for publishing), so Google sign-in works and the login is
// remembered. The user logs in and handles any "verify you are human" check
// themselves in a visible window; everything else runs in the background.

import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type CDPSession, type Locator, type Page } from "playwright-core";
import {
  detectedExternalBrowserExecutablePath,
  externalBrowserExecutablePath,
  getFreePort,
  prepareExternalBrowserProfile,
  waitForDebugEndpoint,
  waitForProcessExit,
} from "../../engines/external-browser/index.js";
import { publishingBrowserDataDirectory } from "../../runtime-paths.js";
import { publishingDesktopHost } from "../desktop-host.js";
import { setLocalFileChooserFile, setLocalInputFile } from "../publishers/local-file-input.js";
import { mediaUploadTimeoutMs } from "../publishers/media-upload-tracker.js";
import { cannotWatchVideo, markerCount, splitPrompt } from "./master-prompt.js";
import { setWindowPresence } from "./native-window.js";
import { AI_PROVIDERS, PROVIDERS, looksLikeHumanCheck, onAppPage, type AiProviderId, type ProviderSpec, appErrorReply, uploadLimitNotice, usageLimitNotice, videoRefusalNotice } from "./providers.js";

const LOGIN_TIMEOUT_MS = 15 * 60 * 1000;
const NEEDS_YOU_TIMEOUT_MS = 10 * 60 * 1000;
const ANSWER_TIMEOUT_MS = 8 * 60 * 1000;
// An AI that can really watch the video starts writing within minutes. One that is
// still struggling by then moves on to the speech and pictures.
const VIDEO_ANSWER_TIMEOUT_MS = 10 * 60 * 1000;
const VIDEO_WATCH_TIMEOUT_MS = 5 * 60 * 1000;
const REAL_ANSWER_CHARS = 500;
const VISIBLE_BOUNDS = { left: 80, top: 50, width: 1200, height: 860 };
const HIDDEN_BOUNDS = { left: -10_000, top: -10_000, width: 1280, height: 900 };

const accountsRoot = () => path.join(publishingBrowserDataDirectory(), "ai-accounts");
const profileDir = (provider: AiProviderId) => path.join(accountsRoot(), provider);
const accountsFile = () => path.join(accountsRoot(), "accounts.json");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A short step log (ai-accounts/ai.log) so a failure says exactly where it
 * stopped. It never contains prompts, answers or images.
 */
function log(provider: AiProviderId, message: string) {
  try {
    fs.mkdirSync(accountsRoot(), { recursive: true });
    const file = path.join(accountsRoot(), "ai.log");
    if (fs.existsSync(file) && fs.statSync(file).size > 256_000) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, `${new Date().toISOString()} ${provider} ${message}\n`);
  } catch {
    // Logging must never break the work.
  }
}

type AccountRecord = { connected: boolean; connectedAt?: string };

function readAccounts(): Partial<Record<AiProviderId, AccountRecord>> {
  try {
    return JSON.parse(fs.readFileSync(accountsFile(), "utf8"));
  } catch {
    return {};
  }
}

function writeAccount(provider: AiProviderId, record: AccountRecord | null) {
  const accounts = readAccounts();
  if (record) accounts[provider] = record;
  else delete accounts[provider];
  fs.mkdirSync(accountsRoot(), { recursive: true });
  fs.writeFileSync(accountsFile(), JSON.stringify(accounts, null, 2));
}

// ---- One real browser window per AI app -------------------------------------------

type AiWindow = {
  provider: AiProviderId;
  process: ChildProcess;
  browser: Browser;
  page: Page;
  cdp: CDPSession;
  windowId?: number;
  closed: boolean;
  busy: number;
};

const windows = new Map<AiProviderId, AiWindow>();
const opening = new Map<AiProviderId, Promise<AiWindow>>();

// ---- What each AI is doing, for the website and the Companion's Social SEO view ----

export type AiStep = "opening" | "uploading" | "sending" | "writing";
type Activity = { state: "connecting" | "needs-you" | "working"; detail: string; step?: AiStep; startedAt: number };
type RecentRun = { provider: AiProviderId; label: string; ok: boolean; seconds: number; at: string; message?: string; limit?: boolean };

const activity = new Map<AiProviderId, Activity>();
const recentRuns: RecentRun[] = [];

/** Everything the Companion shows in its Social SEO view. */
export function aiActivitySnapshot() {
  const accounts = readAccounts();
  return {
    providers: AI_PROVIDERS.map((id) => {
      const now = activity.get(id);
      const connected = Boolean(accounts[id]?.connected);
      return { id, label: PROVIDERS[id].label, connected, state: now?.state || (connected ? "connected" : "not-connected"), step: now?.step || null, detail: now?.detail || "", startedAt: now?.startedAt || null };
    }),
    recent: recentRuns,
  };
}

function publishActivity() {
  try {
    publishingDesktopHost()?.updateAiActivity?.(aiActivitySnapshot());
  } catch {
    // The Companion window may be closed; the work goes on.
  }
}

function setActivity(provider: AiProviderId, next: Omit<Activity, "startedAt"> | null) {
  if (next) {
    const current = activity.get(provider);
    // A new kind of work starts its own clock; steps within it keep the clock.
    activity.set(provider, { ...next, startedAt: current && current.state === next.state ? current.startedAt : Date.now() });
  } else {
    activity.delete(provider);
  }
  publishActivity();
}

function rememberRun(run: RecentRun) {
  recentRuns.unshift(run);
  recentRuns.splice(12);
  publishActivity();
}

async function setBounds(window: AiWindow, bounds: typeof VISIBLE_BOUNDS) {
  if (typeof window.windowId !== "number") return;
  await window.cdp.send("Browser.setWindowBounds", { windowId: window.windowId, bounds: { windowState: "normal" } }).catch(() => undefined);
  await window.cdp.send("Browser.setWindowBounds", { windowId: window.windowId, bounds }).catch(() => undefined);
}

/** Brings the window on screen, back in the taskbar and to the front: the user is needed. */
async function showWindow(window: AiWindow) {
  await setBounds(window, VISIBLE_BOUNDS);
  await setWindowPresence(window.process.pid, "foreground");
  await window.page.bringToFront().catch(() => undefined);
}

/** Off screen and out of the taskbar and Alt+Tab, still working at full speed. */
async function hideWindow(window: AiWindow) {
  await setBounds(window, HIDDEN_BOUNDS);
  await setWindowPresence(window.process.pid, "background");
}

/** AI windows only live while they work: closed after each answer or login. */
async function closeWindow(provider: AiProviderId) {
  const window = windows.get(provider);
  if (!window) return;
  windows.delete(provider);
  window.closed = true;
  // Ask Chrome itself to quit, so it writes the login to disk first.
  await Promise.race([window.cdp.send("Browser.close").catch(() => undefined), sleep(3000)]);
  if (!(await waitForProcessExit(window.process, 15_000))) window.process.kill();
  await window.browser.close().catch(() => undefined);
}

async function launchWindow(provider: AiProviderId, url: string, visible: boolean): Promise<AiWindow> {
  const directory = profileDir(provider);
  fs.mkdirSync(directory, { recursive: true });
  prepareExternalBrowserProfile(directory);
  const port = await getFreePort();
  const bounds = visible ? VISIBLE_BOUNDS : HIDDEN_BOUNDS;
  const child = spawn(externalBrowserExecutablePath(), [
    `--user-data-dir=${directory}`,
    "--profile-directory=Default",
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${port}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-mode",
    // Keep working at full speed while the window is off screen.
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    `--window-position=${bounds.left},${bounds.top}`,
    `--window-size=${bounds.width},${bounds.height}`,
    "--new-window",
    url,
  ], { stdio: "ignore", windowsHide: false });
  try {
    const browser = await chromium.connectOverCDP(await waitForDebugEndpoint(port, child));
    const context = browser.contexts()[0];
    if (!context) throw new Error("The browser did not open its profile.");
    const host = new URL(url).hostname;
    const page = context.pages().find((candidate) => candidate.url().includes(host)) ?? context.pages()[0] ?? await context.newPage();
    const cdp = await context.newCDPSession(page);
    const target = await cdp.send("Browser.getWindowForTarget").catch(() => ({})) as { windowId?: number };
    const window: AiWindow = { provider, process: child, browser, page, cdp, windowId: target.windowId, closed: false, busy: 0 };
    browser.on("disconnected", () => {
      window.closed = true;
      if (windows.get(provider) === window) windows.delete(provider);
    });
    child.once("exit", () => {
      window.closed = true;
      if (windows.get(provider) === window) windows.delete(provider);
    });
    if (visible) {
      await showWindow(window);
    } else {
      // The window title appears a moment after launch; apply again to be sure.
      void setWindowPresence(child.pid, "background").then(() => sleep(2500)).then(() => (window.closed ? 0 : setWindowPresence(child.pid, "background")));
    }
    windows.set(provider, window);
    return window;
  } catch (error) {
    child.kill();
    throw error;
  }
}

/** The app's window, opened at the address (or reused and sent there). */
async function aiWindow(provider: AiProviderId, url: string, visible: boolean) {
  const existing = windows.get(provider);
  if (existing && !existing.closed && !existing.page.isClosed()) {
    await existing.page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => undefined);
    if (visible) await showWindow(existing);
    return existing;
  }
  const pending = opening.get(provider);
  if (pending) return pending;
  const launch = launchWindow(provider, url, visible).finally(() => opening.delete(provider));
  opening.set(provider, launch);
  return launch;
}

// ---- Reading the page --------------------------------------------------------------

async function firstVisible(page: Page, selectors: string[]): Promise<Locator | null> {
  for (const selector of selectors) {
    const locator = page.locator(selector);
    const count = await locator.count().catch(() => 0);
    for (let index = count - 1; index >= 0; index -= 1) {
      const candidate = locator.nth(index);
      if (await candidate.isVisible().catch(() => false)) return candidate;
    }
  }
  return null;
}

async function waitVisible(page: Page, selectors: string[], timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await firstVisible(page, selectors);
    if (found) return found;
    await sleep(500);
  }
  return null;
}

async function signedIn(spec: ProviderSpec, page: Page) {
  if (page.isClosed() || !onAppPage(spec, page.url())) return false;
  if (await firstVisible(page, spec.signedOut)) return false;
  return Boolean(await firstVisible(page, spec.prompt));
}

/**
 * A "verify you are human" page or a visible check box. Sites also embed
 * invisible check widgets on normal pages, so a widget only counts when it is
 * actually shown to the user.
 */
async function humanCheck(page: Page) {
  if (page.isClosed()) return false;
  if (looksLikeHumanCheck(await page.title().catch(() => ""), page.url())) return true;
  const widgets = page.locator("iframe[src*='challenges.cloudflare.com'], iframe[src*='recaptcha'], iframe[src*='hcaptcha']");
  const count = await widgets.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const box = await widgets.nth(index).boundingBox().catch(() => null);
    if (box && box.width >= 40 && box.height >= 40 && await widgets.nth(index).isVisible().catch(() => false)) return true;
  }
  return false;
}

// ---- Connecting ----------------------------------------------------------------------

export function aiStatus() {
  const accounts = readAccounts();
  const browser = detectedExternalBrowserExecutablePath();
  return {
    browserAvailable: Boolean(browser),
    browserName: browser ? (/edge|msedge/i.test(browser) ? "Microsoft Edge" : /chromium/i.test(browser) ? "Chromium" : "Google Chrome") : "",
    providers: AI_PROVIDERS.map((id) => {
      const connected = Boolean(accounts[id]?.connected);
      const now = activity.get(id);
      return { id, label: PROVIDERS[id].label, connected, state: now?.state || (connected ? "connected" : "not-connected"), detail: now?.detail || "" };
    }),
  };
}

/** Opens the app's own login page in a visible window and waits for the user to finish. */
export async function connectAi(provider: AiProviderId) {
  const spec = PROVIDERS[provider];
  const current = activity.get(provider);
  if (current?.state === "connecting" || current?.state === "needs-you") {
    const window = windows.get(provider);
    if (window) await showWindow(window);
    return;
  }
  setActivity(provider, { state: "connecting", detail: `Log in to ${spec.label} in the window that opened (Google, Microsoft, Apple or email). It is saved for next time.` });
  let window: AiWindow;
  try {
    window = await aiWindow(provider, spec.loginUrl, true);
  } catch (error) {
    setActivity(provider, null);
    throw error;
  }
  window.busy += 1;
  void (async () => {
    const deadline = Date.now() + LOGIN_TIMEOUT_MS;
    try {
      while (Date.now() < deadline && !window.closed) {
        if (await signedIn(spec, window.page)) {
          writeAccount(provider, { connected: true, connectedAt: new Date().toISOString() });
          log(provider, "connected");
          // Let the app finish saving the login, then close its window.
          await sleep(2500);
          return;
        }
        await sleep(1500);
      }
    } catch (error) {
      log(provider, `login failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      window.busy -= 1;
      if (activity.get(provider)?.state === "connecting") setActivity(provider, null);
      if (window.busy === 0) await closeWindow(provider);
    }
  })();
}

export async function disconnectAi(provider: AiProviderId) {
  setActivity(provider, null);
  await closeWindow(provider);
  writeAccount(provider, null);
  await fsp.rm(profileDir(provider), { recursive: true, force: true }).catch(() => undefined);
}

export async function showAiWindow(provider: AiProviderId) {
  const window = windows.get(provider);
  if (window) await showWindow(window);
}

// ---- Asking ----------------------------------------------------------------------------

export type AskEvent =
  | { state: "working"; detail: string; step?: AiStep }
  | { state: "needs-you"; detail: string }
  | { state: "writing"; live: string };

/**
 * Waits until the app is signed in and not behind a human check. If the user is
 * needed (signed out, or a "verify you are human" page), the window is shown
 * and the work continues by itself once they are done.
 */
async function readyToChat(window: AiWindow, spec: ProviderSpec, onEvent: (event: AskEvent) => void) {
  const started = Date.now();
  let shown = false;
  while (true) {
    if (window.closed) throw new Error(`The ${spec.label} window was closed.`);
    const check = await humanCheck(window.page);
    if (!check && await signedIn(spec, window.page)) {
      if (shown) {
        await hideWindow(window);
        setActivity(spec.id, { state: "working", step: "opening", detail: `${spec.label} is back to work on your post.` });
        if (!onAppPage(spec, window.page.url()) || !window.page.url().startsWith(spec.newChatUrl)) {
          await window.page.goto(spec.newChatUrl, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => undefined);
        }
        writeAccount(spec.id, { connected: true, connectedAt: new Date().toISOString() });
      }
      return;
    }
    // Pages often need a few seconds to settle before deciding the user is needed.
    if (!shown && Date.now() - started > 8000) {
      shown = true;
      await showWindow(window);
      // On a sign-in page any check is part of logging in, so ask for the login.
      const loginNeeded = !onAppPage(spec, window.page.url()) || Boolean(await firstVisible(window.page, spec.signedOut));
      const detail = check && !loginNeeded
        ? `${spec.label} wants to check you are human. Complete it in the ${spec.label} window and it continues by itself.`
        : `Log in to ${spec.label} again in the window that opened, and it continues by itself.`;
      setActivity(spec.id, { state: "needs-you", detail });
      onEvent({ state: "needs-you", detail });
    }
    if (Date.now() - started > NEEDS_YOU_TIMEOUT_MS) throw new Error(`${spec.label} is still waiting for you in its window. Open it, finish there, and try again.`);
    await sleep(1500);
  }
}

async function pasteText(page: Page, box: Locator, text: string) {
  await focusBox(box);
  await page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    (document.activeElement || document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

async function typePrompt(page: Page, box: Locator, text: string) {
  const isTextarea = await box.evaluate((element) => element.tagName === "TEXTAREA", undefined, { timeout: 3000 }).catch(() => false);
  if (isTextarea) {
    await box.fill(text);
    return;
  }
  // Apps restore an unsent draft (ChatGPT does): start from an empty box so
  // nothing from an earlier post mixes into this one.
  await focusBox(box);
  await page.keyboard.press("ControlOrMeta+A").catch(() => undefined);
  await page.keyboard.press("Backspace").catch(() => undefined);
  await pasteText(page, box, text);
  await sleep(400);
  const probe = text.slice(0, 40).replace(/\s+/g, " ");
  const typed = (await box.innerText({ timeout: 3000 }).catch(() => "")).replace(/\s+/g, " ");
  // Some editors ignore synthetic paste: type it instead.
  if (!typed.includes(probe.slice(0, 20))) {
    await focusBox(box);
    await page.keyboard.insertText(text);
  }
}

async function pasteImages(page: Page, box: Locator, files: string[]) {
  const items = await Promise.all(files.map(async (file) => ({
    name: path.basename(file),
    type: file.endsWith(".png") ? "image/png" : "image/jpeg",
    data: (await fsp.readFile(file)).toString("base64"),
  })));
  await focusBox(box);
  await page.evaluate((entries) => {
    const data = new DataTransfer();
    for (const entry of entries) {
      const binary = atob(entry.data);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      data.items.add(new File([bytes], entry.name, { type: entry.type }));
    }
    (document.activeElement || document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, items);
}

/**
 * Clicks a button even when a cookie banner or tip covers it: the click goes to
 * the button itself. Banners are left for the user to answer.
 */
async function press(target: Locator) {
  try {
    await target.click({ timeout: 4000 });
  } catch {
    await target.evaluate((element) => (element as HTMLElement).click(), undefined, { timeout: 3000 });
  }
}

/**
 * The message box once the page has settled. Apps can show a placeholder first
 * and swap in the real editor seconds later (ChatGPT does, ~4 s after loading):
 * the box is used only after it has been the same element for 1.5 seconds.
 */
async function settledPromptBox(page: Page, spec: ProviderSpec, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  let stableChecks = 0;
  let box: Locator | null = null;
  while (Date.now() < deadline) {
    box = await firstVisible(page, spec.prompt);
    const signature = box
      ? await box.evaluate((element) => `${element.tagName}|${element.id}|${element.getAttribute("aria-label") || ""}|${element.className}`, undefined, { timeout: 2000 }).catch(() => "")
      : "";
    if (signature && signature === last) {
      stableChecks += 1;
      if (stableChecks >= 3) return box;
    } else {
      stableChecks = 0;
      last = signature;
    }
    await sleep(500);
  }
  return box;
}

/**
 * Picks the app's best answer setting (Gemini: thinking level "High"). It is
 * remembered by the app, so later posts usually find it already chosen. If the
 * menu has changed, the post is still written with the app's default.
 */
async function chooseBestQuality(page: Page, spec: ProviderSpec) {
  const menu = spec.qualityMenu;
  if (!menu) return;
  // The menu button is drawn a few seconds after the chat box.
  const button = await waitVisible(page, menu.button, 10_000);
  if (!button) {
    log(spec.id, "answer setting: menu button not found, using the app's default");
    return;
  }
  try {
    await button.click({ timeout: 5000 }).catch(() => press(button));
    await sleep(1000);
    if (menu.submenu) {
      const submenu = page.getByText(menu.submenu, { exact: true }).first();
      await submenu.waitFor({ state: "visible", timeout: 4000 });
      await submenu.click({ timeout: 4000 });
      await sleep(1000);
    }
    const option = page.getByText(menu.option, { exact: true }).first();
    await option.waitFor({ state: "visible", timeout: 4000 });
    await option.click({ timeout: 4000 });
    log(spec.id, `answer setting: ${menu.option}`);
  } catch (error) {
    log(spec.id, `answer setting not changed: ${error instanceof Error ? error.message.split("\n")[0].slice(0, 100) : error}`);
  } finally {
    await sleep(500);
    await page.keyboard.press("Escape").catch(() => undefined);
    await sleep(200);
    await page.keyboard.press("Escape").catch(() => undefined);
  }
}

/** The message box as it is now (pages re-render it), or the last one found. */
async function freshBox(page: Page, spec: ProviderSpec, fallback: Locator) {
  return (await firstVisible(page, spec.prompt)) || fallback;
}

/** Puts the cursor in the message box, even under a banner. */
async function focusBox(box: Locator) {
  try {
    await box.click({ timeout: 4000 });
  } catch {
    await box.evaluate((element) => (element as HTMLElement).focus(), undefined, { timeout: 3000 }).catch(() => undefined);
  }
}

/** With no send button to be found, Enter is tried after this long instead of waiting for uploads. */
const MISSING_SEND_BUTTON_MS = 10_000;

/** An app's own plan limit (uploads or messages): not something a retry now can fix. */
export class AiLimitError extends Error {
  readonly limit = true;
}

/** Throws a clear limit error when the app shows that its plan's messages are used up. */
async function throwIfUsageLimit(page: Page, spec: ProviderSpec) {
  const notice = usageLimitNotice(await page.locator("body").innerText({ timeout: 3000 }).catch(() => ""));
  if (!notice) return;
  log(spec.id, `usage limit: ${notice}`);
  throw new AiLimitError(`${spec.label} has used up your plan's messages for now. It says: "${notice}" Try ${spec.label} again then, or upgrade your ${spec.label} plan.`);
}

async function uploadLimitReached(page: Page) {
  // The notice sits beside ChatGPT's menu items, not inside them: read the page
  // (a new, empty chat at this point).
  return uploadLimitNotice(await page.locator("body").innerText({ timeout: 3000 }).catch(() => ""));
}

// Signs that a picture is attached, counted in the page. Apps show the
// attachment differently: an <img> thumbnail, a tile painted with the picture as
// its background (ChatGPT, 2026-11), or a "Remove file" button beside it.
const ATTACHMENT_SIGNS_SCRIPT = `(() => {
  const sized = (element) => { const box = element.getBoundingClientRect(); return box.width >= 24 && box.width <= 600 && box.height >= 24; };
  const picture = /^(blob:|data:image|https?:)/;
  const decoration = /avatar|profile|logo|icon|emoji/i;
  const images = [...document.querySelectorAll("img")].filter((image) => sized(image) && picture.test(image.currentSrc || image.src) && !decoration.test(image.className + " " + image.alt + " " + image.src)).length;
  const tiles = [...document.querySelectorAll("[style*='background-image']")].filter((element) => {
    const match = /url\\(["']?([^"')]+)/.exec(element.style.backgroundImage || "");
    return Boolean(match) && sized(element) && picture.test(match[1]) && !decoration.test(String(element.className));
  }).length;
  const removers = [...document.querySelectorAll("button[aria-label]")].filter((button) => /^remove( (file|image|attachment|photo|upload))?/i.test(button.getAttribute("aria-label") || "")).length;
  return { images, tiles, removers };
})()`;

type AttachmentSigns = { images: number; tiles: number; removers: number };

async function attachmentSigns(page: Page): Promise<AttachmentSigns> {
  return page.evaluate(ATTACHMENT_SIGNS_SCRIPT).then((value) => value as AttachmentSigns).catch(() => ({ images: 0, tiles: 0, removers: 0 }));
}

/** How many attachment signs the page shows: more than before proves an attachment worked. */
export async function thumbnails(page: Page): Promise<number> {
  const signs = await attachmentSigns(page);
  return Math.max(signs.images, signs.tiles, signs.removers);
}

async function attached(page: Page, before: number) {
  for (let waited = 0; waited < 6000; waited += 500) {
    if (await thumbnails(page) > before) return true;
    await sleep(500);
  }
  return false;
}

/**
 * Attaches the post images, proving each way worked (a thumbnail appears)
 * before moving on: the app's file inputs, then its upload menu, then a paste.
 */
async function attachImages(page: Page, spec: ProviderSpec, box: Locator, files: string[]) {
  if (!files.length) return;
  const before = await thumbnails(page);
  // Some apps add their upload inputs a few seconds after the chat box appears.
  const inputsReady = Date.now() + 10_000;
  let inputCount = 0;
  while (Date.now() < inputsReady) {
    inputCount = (await Promise.all(spec.fileInput.map((selector) => page.locator(selector).count().catch(() => 0)))).reduce((sum, count) => sum + count, 0);
    if (inputCount > 0) break;
    await sleep(500);
  }
  log(spec.id, `attaching: ${before} thumbnail(s) before, ${inputCount} upload input match(es)`);
  const tried = new Set<string>();
  for (const selector of spec.fileInput) {
    const inputs = page.locator(selector);
    const count = await inputs.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      // The same input can match several selectors: try each only once.
      const key = await inputs.nth(index).evaluate((element) => element.id || element.outerHTML.slice(0, 120), undefined, { timeout: 3000 }).catch(() => `${selector}-${index}`);
      if (tried.has(key)) continue;
      tried.add(key);
      try {
        await inputs.nth(index).setInputFiles(files);
        if (await attached(page, before)) {
          log(spec.id, `attached with file input ${selector} #${index}`);
          return;
        }
        log(spec.id, `file input ${key.slice(0, 40)}: no thumbnail (now ${JSON.stringify(await attachmentSigns(page))})`);
      } catch (error) {
        log(spec.id, `file input ${key.slice(0, 40)} failed: ${error instanceof Error ? error.message.slice(0, 120) : error}`);
      }
    }
  }
  // The app's "+" button: it may open the file picker itself, add the upload
  // inputs, or open a menu whose "Upload files" item opens the picker (Gemini).
  const attach = await firstVisible(page, spec.attachButtons);
  if (attach) {
    const opensPicker = async (target: Locator, timeout = 5000) => {
      const chooser = page.waitForEvent("filechooser", { timeout }).catch(() => null);
      await press(target).catch(() => undefined);
      return chooser;
    };
    let picker = await opensPicker(attach, spec.attachMenuItems.length ? 2500 : 5000);
    const limit = picker ? null : await uploadLimitReached(page);
    if (limit) {
      await page.keyboard.press("Escape").catch(() => undefined);
      log(spec.id, `upload limit: ${limit}`);
      throw new AiLimitError(`${spec.label} won't take more images on your free plan right now. It says: "${limit[0].toUpperCase()}${limit.slice(1)}." Try ${spec.label} again then, or upgrade your ${spec.label} plan.`);
    }
    if (!picker) {
      // Inputs that appeared after the click.
      for (const selector of spec.fileInput) {
        const inputs = page.locator(selector);
        const count = await inputs.count().catch(() => 0);
        for (let index = 0; index < count; index += 1) {
          try {
            await inputs.nth(index).setInputFiles(files);
            if (await attached(page, before)) {
              await page.keyboard.press("Escape").catch(() => undefined);
              log(spec.id, `attached with file input ${selector} #${index} after opening the upload menu`);
              return;
            }
          } catch {
            // Try the next way.
          }
        }
      }
      const item = await waitVisible(page, spec.attachMenuItems, 4000);
      if (item) picker = await opensPicker(item);
      // A one-time "before you upload" notice: accept it, and the picker follows.
      if (!picker) {
        const agree = await firstVisible(page, ["button:has-text('Agree')", "button:has-text('Accept')", "button:has-text('Got it')", "button:has-text('Continue')"]);
        if (agree) picker = await opensPicker(agree);
      }
    }
    if (picker) {
      await picker.setFiles(files);
      if (await attached(page, before)) {
        log(spec.id, "attached with the upload menu");
        return;
      }
    } else {
      log(spec.id, "upload menu: no file picker opened");
      await page.keyboard.press("Escape").catch(() => undefined);
    }
  }
  await pasteImages(page, box, files);
  if (await attached(page, before)) log(spec.id, "attached by pasting");
  else {
    throw new Error(`Couldn't attach your post image in ${spec.label}. Its page may have changed; please try again.`);
  }
}

/** This AI app can't take or watch the video, so it should use the speech and pictures instead. */
export class VideoNotAcceptedError extends Error {}

const pageText = (page: Page) => page.locator("body").innerText({ timeout: 3000 }).catch(() => "");

/** Signs on the page that the video is attached: its name, a player or a new thumbnail. */
function videoMarks(page: Page, name: string): Promise<{ named: boolean; players: number; pictures: number }> {
  const label = JSON.stringify(name);
  return page.evaluate(`({
    named: document.body.innerText.includes(${label}) || [...document.querySelectorAll("[aria-label],[title]")].some((element) => ((element.getAttribute("aria-label") || "") + " " + (element.getAttribute("title") || "")).includes(${label})),
    players: document.querySelectorAll("video").length,
    pictures: [...document.querySelectorAll("img")].filter((image) => image.getBoundingClientRect().width >= 24 && /^(blob:|data:image)/.test(image.currentSrc || image.src)).length,
  })`) as Promise<{ named: boolean; players: number; pictures: number }>;
}

export type VideoAttachment = { baseline: string; name: string; named: boolean };

/** Offers the video file to the app, and stops at the app's own refusal. */
export async function attachVideo(page: Page, spec: ProviderSpec, file: string, waitMs = 15_000): Promise<VideoAttachment> {
  const name = path.parse(file).name;
  const baseline = await pageText(page);
  const before = await videoMarks(page, name);
  const landed = async () => {
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      const text = await pageText(page);
      const uploadsUsedUp = uploadLimitNotice(baseline) ? null : uploadLimitNotice(text);
      if (uploadsUsedUp) throw new AiLimitError(`${spec.label} won't take more uploads on your plan right now. It says: "${uploadsUsedUp[0].toUpperCase()}${uploadsUsedUp.slice(1)}."`);
      const refusal = videoRefusalNotice(text, baseline);
      if (refusal) throw new VideoNotAcceptedError(`${spec.label} refused the video: "${refusal}"`);
      const now = await videoMarks(page, name);
      if (now.named || now.players > before.players || now.pictures > before.pictures) return { baseline, name, named: now.named };
      await sleep(500);
    }
    return null;
  };

  const inputsReady = Date.now() + (spec.fileInput.length ? 10_000 : 0);
  const tried = new Set<string>();
  do {
    for (const selector of spec.fileInput) {
      const inputs = page.locator(selector);
      for (let index = 0; index < await inputs.count().catch(() => 0); index += 1) {
        const input = inputs.nth(index);
        const accept = (await input.getAttribute("accept", { timeout: 2000 }).catch(() => "")) || "";
        const key = await input.evaluate((element) => element.id || element.outerHTML.slice(0, 120), undefined, { timeout: 2000 }).catch(() => `${selector}-${index}`);
        if (tried.has(key) || (accept && !/video|\*\/\*|\.mp4/i.test(accept))) continue;
        tried.add(key);
        await setLocalInputFile(page, input, file).catch((error: unknown) => log(spec.id, `video input failed: ${error instanceof Error ? error.message.slice(0, 120) : error}`));
        const attachment = await landed();
        if (attachment) return attachment;
      }
    }
    if (!tried.size) await sleep(500);
  } while (!tried.size && Date.now() < inputsReady);

  const attach = await firstVisible(page, spec.attachButtons);
  if (attach) {
    const opensPicker = async (target: Locator, timeout = 5000) => {
      const chooser = page.waitForEvent("filechooser", { timeout }).catch(() => null);
      await press(target).catch(() => undefined);
      return chooser;
    };
    let picker = await opensPicker(attach, spec.attachMenuItems.length ? 2500 : 5000);
    const limit = picker ? null : await uploadLimitReached(page);
    if (limit) throw new AiLimitError(`${spec.label} won't take more uploads on your plan right now. It says: "${limit[0].toUpperCase()}${limit.slice(1)}."`);
    if (!picker) {
      const item = await waitVisible(page, spec.attachMenuItems, 4000);
      if (item) picker = await opensPicker(item);
    }
    if (!picker) {
      const agree = await firstVisible(page, ["button:has-text('Agree')", "button:has-text('Accept')", "button:has-text('Got it')", "button:has-text('Continue')"]);
      if (agree) picker = await opensPicker(agree);
    }
    if (picker) {
      await setLocalFileChooserFile(picker, file);
      const attachment = await landed();
      if (attachment) return attachment;
    }
    await page.keyboard.press("Escape").catch(() => undefined);
  }
  throw new VideoNotAcceptedError(`${spec.label} didn't take the video file.`);
}

/** Waits for the whole file to reach the app: its Send button turns on and stays on. */
export async function waitForVideoUpload(page: Page, spec: ProviderSpec, attachment: VideoAttachment, sizeBytes: number, whileWaiting?: () => Promise<void>, timeoutMs = Math.min(30 * 60_000, mediaUploadTimeoutMs(sizeBytes))) {
  const deadline = Date.now() + timeoutMs;
  let readyChecks = 0;
  let missingChecks = 0;
  while (Date.now() < deadline) {
    await whileWaiting?.();
    const refusal = videoRefusalNotice(await pageText(page), attachment.baseline);
    if (refusal) throw new VideoNotAcceptedError(`${spec.label} refused the video: "${refusal}"`);
    missingChecks = attachment.named && !(await videoMarks(page, attachment.name)).named ? missingChecks + 1 : 0;
    if (missingChecks >= 3) throw new VideoNotAcceptedError(`${spec.label} removed the video after it was attached.`);
    const uploading = await firstVisible(page, ["[role='progressbar']"]);
    readyChecks = !uploading && await sendButtonReady(page, spec) ? readyChecks + 1 : 0;
    if (readyChecks >= 4) return;
    await sleep(1000);
  }
  throw new VideoNotAcceptedError(`${spec.label} didn't finish receiving the video in time.`);
}

async function sendButtonReady(page: Page, spec: ProviderSpec) {
  return (await sendButtonState(page, spec)).button;
}

/** The send button and whether it can be pressed: missing, disabled (an upload is finishing) or ready. */
async function sendButtonState(page: Page, spec: ProviderSpec): Promise<{ state: "missing" | "disabled" | "ready"; button: Locator | null }> {
  const button = await firstVisible(page, spec.send);
  if (!button) return { state: "missing", button: null };
  const disabled = await button.evaluate((element) => (element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true", undefined, { timeout: 3000 }).catch(() => true);
  return disabled ? { state: "disabled", button: null } : { state: "ready", button };
}

async function lastAnswer(page: Page, spec: ProviderSpec) {
  for (const selector of spec.answer) {
    const locator = page.locator(selector);
    const count = await locator.count().catch(() => 0);
    if (count > 0) return { count, text: (await locator.nth(count - 1).innerText().catch(() => "")).trim() };
  }
  return { count: 0, text: "" };
}

const queues = new Map<AiProviderId, Promise<unknown>>();
/** Requests waiting or running per app: the window closes when the last one ends. */
const pendingAsks = new Map<AiProviderId, number>();

/** Sends the prompt and images to one app and returns its full answer. One request per app at a time. */
export function askAi(provider: AiProviderId, prompt: string, images: string[], onEvent: (event: AskEvent) => void, video?: { file: string; sizeBytes: number }): Promise<string> {
  pendingAsks.set(provider, (pendingAsks.get(provider) || 0) + 1);
  const job = (queues.get(provider) || Promise.resolve()).then(() => ask(provider, prompt, images, onEvent, video));
  queues.set(provider, job.catch(() => undefined));
  return job.finally(() => pendingAsks.set(provider, Math.max(0, (pendingAsks.get(provider) || 1) - 1)));
}

async function ask(provider: AiProviderId, prompt: string, images: string[], onEvent: (event: AskEvent) => void, video?: { file: string; sizeBytes: number }) {
  const spec = PROVIDERS[provider];
  const startedAt = Date.now();
  const step = (name: AiStep, detail: string) => {
    setActivity(provider, { state: "working", step: name, detail });
    onEvent({ state: "working", detail, step: name });
  };
  activity.delete(provider);
  step("opening", `Opening ${spec.label}…`);
  let window: AiWindow | null = null;
  try {
    window = await aiWindow(provider, spec.newChatUrl, false);
    window.busy += 1;
    const { page } = window;
    await readyToChat(window, spec, onEvent);
    if (activity.get(provider)?.state !== "working") step("opening", `Opening ${spec.label}…`);
    await chooseBestQuality(page, spec);
    const box = await settledPromptBox(page, spec);
    if (!box) throw new Error(`Couldn't find the message box in ${spec.label}. Its page may have changed; please try again.`);

    log(provider, `ready at ${new URL(page.url()).pathname}`);
    step(images.length || video ? "uploading" : "sending", video ? `Uploading your whole video to ${spec.label}…` : images.length ? `Uploading your post to ${spec.label}…` : `Sending to ${spec.label}…`);
    const plainly = spec.askPlainlyFirst ? splitPrompt(prompt) : null;
    await typePrompt(page, await freshBox(page, spec, box), plainly ? plainly.ask : prompt);
    log(provider, plainly ? "prompt typed (asked plainly first)" : "prompt typed");
    await attachImages(page, spec, await freshBox(page, spec, box), images);
    log(provider, `${images.length} image(s) attached`);
    if (video) {
      const attachment = await attachVideo(page, spec, video.file);
      log(provider, "video attached, waiting for the upload");
      const open = window;
      await waitForVideoUpload(page, spec, attachment, video.sizeBytes, async () => {
        if (await humanCheck(page)) await readyToChat(open, spec, onEvent);
      });
      log(provider, "video uploaded");
    }

    // Let the upload finish: the send button turns on when it is ready, and
    // uploads take a moment more on slow connections.
    // A greyed-out button means an upload is still going: wait for it. No send
    // button at all (the app changed it) is not worth waiting on: after a short
    // moment Enter sends instead.
    const uploadDeadline = Date.now() + 120_000;
    const waitStarted = Date.now();
    await sleep(images.length ? 2500 + images.length * 1000 : 300);
    let missingSince = 0;
    let sendState = await sendButtonState(page, spec);
    while (Date.now() < uploadDeadline && sendState.state !== "ready") {
      if (sendState.state === "missing") {
        missingSince ||= Date.now();
        if (Date.now() - missingSince > MISSING_SEND_BUTTON_MS) break;
      } else {
        missingSince = 0;
      }
      if (await humanCheck(page)) await readyToChat(window, spec, onEvent);
      await sleep(700);
      sendState = await sendButtonState(page, spec);
    }
    log(provider, `send button ${sendState.state} after ${Math.round((Date.now() - waitStarted) / 1000)}s`);
    const live = window;
    // Sends what is in the box and reads the reply until it stops changing. With
    // sections, a finished answer has the sections the prompt asks for.
    const sendAndRead = async (writing: string, sections = true) => {
      const wanted = sections ? markerCount(prompt) : 0;
      const before = (await lastAnswer(page, spec)).count;
      step("sending", `Sending to ${spec.label}…`);

      // Send, and make sure it really left the box: an app can ignore a click
      // while an upload is still finishing, so press again until it goes.
      const promptText = async () => (await (await freshBox(page, spec, box)).evaluate((element) => ("value" in element ? String((element as HTMLTextAreaElement).value) : element.textContent || ""), undefined, { timeout: 3000 }).catch(() => "")).trim();
      const sendDeadline = Date.now() + 90_000;
      let sent = false;
      for (let attempt = 1; !sent && Date.now() < sendDeadline; attempt += 1) {
        const send = await sendButtonReady(page, spec);
        if (send) await press(send);
        else await (await freshBox(page, spec, box)).press("Enter", { timeout: 3000 }).catch(() => undefined);
        for (let waited = 0; waited < 6000 && !sent; waited += 500) {
          await sleep(500);
          sent = (await lastAnswer(page, spec)).count > before || (await promptText()).length < 20;
        }
        log(provider, `send attempt ${attempt}: ${sent ? "sent" : "still in the box"}`);
      }
      if (!sent) await throwIfUsageLimit(page, spec);
      if (!sent) throw new Error(`${spec.label} didn't take the message. Check its window: it may need you, or your plan's limit may be reached.`);
      step("writing", writing);

      // Read the answer while it is written, until it stops changing.
      const started = Date.now();
      let text = "";
      let stableFor = 0;
      let answering = false;
      let limitCheckedAt = 0;
      while (Date.now() - started < (video ? VIDEO_ANSWER_TIMEOUT_MS : ANSWER_TIMEOUT_MS)) {
        await sleep(1000);
        if (live.closed) throw new Error(`The ${spec.label} window was closed.`);
        if (await humanCheck(page)) await readyToChat(live, spec, onEvent);
        const now = await lastAnswer(page, spec);
        if (now.count > before) answering = true;
        if (!answering) {
          // An app out of messages says so instead of answering: stop waiting.
          if (Date.now() - limitCheckedAt > 10_000) {
            limitCheckedAt = Date.now();
            await throwIfUsageLimit(page, spec);
          }
          // Thinking ("Extra thorough") can take minutes before the answer shows:
          // keep waiting while the app's stop button says it is working.
          const waited = Date.now() - started;
          if (waited > 120_000 && (waited > (video ? VIDEO_WATCH_TIMEOUT_MS : 360_000) || !(await firstVisible(page, spec.stop)))) throw new Error(`${spec.label} didn't start answering. Check its window (it may need you, or your plan's limit may be reached).`);
          continue;
        }
        if (now.text !== text) {
          text = now.text;
          stableFor = 0;
          if (text) {
            onEvent({ state: "writing", live: text });
            const current = activity.get(provider);
            if (current) activity.set(provider, { ...current, detail: `${writing} ${text.length.toLocaleString("en")} characters so far` });
            publishActivity();
          }
        } else {
          stableFor += 1;
        }
        if (video && Date.now() - started > VIDEO_WATCH_TIMEOUT_MS && text.length < REAL_ANSWER_CHARS) throw new VideoNotAcceptedError(`${spec.label} was taking too long to watch the video.`);
        // Done only when the real answer is there. While an app thinks (Gemini on
        // "Extra thorough") it shows a short status line that stays still for a
        // while, so the answer must have the sections the prompt asks for. Gemini's
        // stop button can also stay on screen after it finishes.
        const streaming = Boolean(await firstVisible(page, spec.stop));
        const found = markerCount(text);
        if (text && found >= wanted && stableFor >= 3 && (!streaming || stableFor >= 15)) break;
        if (text && found >= wanted / 2 && stableFor >= 20 && (!streaming || stableFor >= 40)) break;
        if (text && stableFor >= 90 && (!streaming || stableFor >= 150)) break;
        // The app's own error reply ("Could you try again?"): no need to wait.
        if (stableFor >= 4 && appErrorReply(text)) break;
        if (video && stableFor >= 4 && cannotWatchVideo(text)) break;
      }
      if (!text) throw new Error(`${spec.label} took too long to answer.`);
      if (video && markerCount(text) * 2 < wanted) throw new VideoNotAcceptedError(`${spec.label} didn't finish writing from the video.`);
      log(provider, `answer read (${text.length} characters) in ${Math.round((Date.now() - started) / 1000)}s`);
      return text;
    };

    // Apps sometimes fail a request ("I encountered an error… Could you try
    // again?"): ask again in the same chat, which still has the post.
    const answer = async (writing: string, sections: boolean) => {
      let reply = await sendAndRead(writing, sections);
      for (let retry = 1; retry <= 2 && appErrorReply(reply); retry += 1) {
        log(provider, `the app replied with an error, asking again (${retry}): ${reply.slice(0, 80)}`);
        await sleep(3000);
        await typePrompt(page, await freshBox(page, spec, box), "That didn't work. Please try again: the same request, in full.");
        reply = await sendAndRead(`${spec.label} had a hiccup, asking again…`, sections);
      }
      if (appErrorReply(reply)) throw new Error(`${spec.label} couldn't answer right now. It said: "${reply.replace(/\s+/g, " ").trim()}" Please try ${spec.label} again in a few minutes.`);
      return reply;
    };

    let text = await answer(`${spec.label} is writing your posts…`, !plainly);
    if (video && cannotWatchVideo(text)) throw new VideoNotAcceptedError(`${spec.label} took the file but can't watch the video.`);
    if (plainly) {
      // Its full answer, then the same posts arranged into the sections.
      await typePrompt(page, await freshBox(page, spec, box), plainly.arrange);
      const arranged = await answer(`${spec.label} is putting your posts in place…`, true);
      if (markerCount(arranged) * 2 >= markerCount(prompt)) text = arranged;
      else log(provider, `arranging gave ${markerCount(arranged)} sections: showing the full answer`);
    }
    rememberRun({ provider, label: spec.label, ok: true, seconds: Math.round((Date.now() - startedAt) / 1000), at: new Date().toISOString() });
    return text;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(provider, `FAILED: ${message}`);
    rememberRun({ provider, label: spec.label, ok: false, seconds: Math.round((Date.now() - startedAt) / 1000), at: new Date().toISOString(), message, limit: error instanceof AiLimitError });
    throw error;
  } finally {
    if (window) window.busy -= 1;
    if (activity.get(provider)?.state !== "connecting") setActivity(provider, null);
    // The window only lives while it works: close it unless another post is waiting for this AI.
    if (window && window.busy === 0 && (pendingAsks.get(provider) || 0) <= 1) await closeWindow(provider);
  }
}

// The Companion's Social SEO view can bring an AI's window forward when it needs the user.
(globalThis as { __AGENTICTHAT_SOCIAL_SEO_CONTROL__?: unknown }).__AGENTICTHAT_SOCIAL_SEO_CONTROL__ = {
  showWindow: (provider: AiProviderId) => showAiWindow(provider),
};

publishActivity();

// Never leave AI windows running after the Companion exits.
process.once("exit", () => {
  for (const window of windows.values()) window.process.kill();
});

// ---- Making a picture -------------------------------------------------------------------

const IMAGE_TIMEOUT_MS = 5 * 60_000;
const MIN_IMAGE_SIDE = 512;
const MIN_IMAGE_BYTES = 10_000;

type PageImage = { src: string; width: number; height: number; complete: boolean };

/** Large pictures on the page (not icons or avatars), newest last. */
async function largeImages(page: Page): Promise<PageImage[]> {
  return page.evaluate((minSide) => [...document.querySelectorAll("img")]
    .filter((image) => image.naturalWidth >= minSide && image.naturalHeight >= minSide && image.src)
    .map((image) => ({ src: image.currentSrc || image.src, width: image.naturalWidth, height: image.naturalHeight, complete: image.complete })), MIN_IMAGE_SIDE).catch(() => []);
}

/** The picture's bytes: read inside the page (its own login works there), or fetched with the page's cookies. */
async function imageBytes(page: Page, src: string) {
  const inPage = await page.evaluate(async (source) => {
    try {
      const response = await fetch(source, { credentials: "include" });
      if (!response.ok) return null;
      const blob = await response.blob();
      const buffer = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let index = 0; index < buffer.length; index += 0x8000) binary += String.fromCharCode(...buffer.subarray(index, index + 0x8000));
      return { base64: btoa(binary), type: blob.type };
    } catch {
      return null;
    }
  }, src).catch(() => null);
  if (inPage?.base64) return { bytes: Buffer.from(inPage.base64, "base64"), mimeType: inPage.type || "image/png" };
  if (!src.startsWith("blob:") && !src.startsWith("data:")) {
    const response = await page.context().request.get(src, { timeout: 60_000 }).catch(() => null);
    if (response?.ok()) return { bytes: Buffer.from(await response.body()), mimeType: response.headers()["content-type"]?.split(";")[0] || "image/png" };
  }
  // Some apps (Gemini) show pictures that can't be fetched: draw the shown
  // picture onto a canvas at its full size, or as a last resort photograph it.
  const drawn = await page.evaluate((source) => {
    const image = [...document.querySelectorAll("img")].find((item) => (item.currentSrc || item.src) === source);
    if (!image || !image.naturalWidth) return null;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d")!.drawImage(image, 0, 0);
      return canvas.toDataURL("image/png").split(",")[1] || null;
    } catch {
      return null;
    }
  }, src).catch(() => null);
  if (drawn) return { bytes: Buffer.from(drawn, "base64"), mimeType: "image/png" };
  const index = await page.evaluate((source) => [...document.querySelectorAll("img")].findIndex((item) => (item.currentSrc || item.src) === source), src).catch(() => -1);
  if (index < 0) throw new Error("The picture couldn't be read from the page.");
  const element = page.locator("img").nth(index);
  await element.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
  const screenshot = await element.screenshot({ type: "png", timeout: 15_000 }).catch(() => null);
  if (screenshot && screenshot.length >= MIN_IMAGE_BYTES) return { bytes: screenshot, mimeType: "image/png" };
  throw new Error("The picture couldn't be read from the page.");
}

async function makeImage(provider: AiProviderId, prompt: string) {
  const spec = PROVIDERS[provider];
  const startedAt = Date.now();
  let window: AiWindow | null = null;
  setActivity(provider, { state: "working", step: "sending", detail: `Asking ${spec.label} for a picture…` });
  try {
    window = await aiWindow(provider, spec.newChatUrl, false);
    window.busy += 1;
    const { page } = window;
    await readyToChat(window, spec, () => undefined);
    const box = await settledPromptBox(page, spec);
    if (!box) throw new Error(`Couldn't find the message box in ${spec.label}.`);
    const before = new Set((await largeImages(page)).map((image) => image.src));
    const sendText = async (text: string) => {
      await typePrompt(page, await freshBox(page, spec, box), text);
      const send = await sendButtonReady(page, spec);
      if (send) await press(send);
      else await (await freshBox(page, spec, box)).press("Enter", { timeout: 3000 }).catch(() => undefined);
    };
    const answersBefore = (await lastAnswer(page, spec)).count;
    await sendText(prompt);
    log(provider, "picture asked for");
    setActivity(provider, { state: "working", step: "writing", detail: `${spec.label} is making a picture…` });

    // Wait for a new large picture that has finished: the same, complete, and the app no longer working.
    const deadline = Date.now() + IMAGE_TIMEOUT_MS;
    let last = "";
    let steady = 0;
    let limitCheckedAt = Date.now();
    // A text reply with no picture (a question, or "upload the image to edit"):
    // asked once more plainly, then given up with what the app said.
    let replyText = "";
    let replySteady = 0;
    let nudged = false;
    while (Date.now() < deadline) {
      await sleep(2000);
      if (window.closed) throw new Error(`The ${spec.label} window was closed.`);
      if (await humanCheck(page)) await readyToChat(window, spec, () => undefined);
      if (Date.now() - limitCheckedAt > 15_000) {
        limitCheckedAt = Date.now();
        await throwIfUsageLimit(page, spec);
      }
      const fresh = (await largeImages(page)).filter((image) => !before.has(image.src) && image.complete);
      const newest = fresh.sort((left, right) => right.width * right.height - left.width * left.height)[0];
      if (!newest) {
        const reply = await lastAnswer(page, spec);
        const busy = Boolean(await firstVisible(page, spec.stop));
        if (reply.count <= answersBefore || busy || !reply.text) continue;
        replySteady = reply.text === replyText ? replySteady + 1 : 0;
        replyText = reply.text;
        if (replySteady < 5) continue;
        if (!nudged) {
          nudged = true;
          replySteady = 0;
          log(provider, `answered with text instead of a picture, asking again: ${replyText.slice(0, 100)}`);
          await sendText("Please generate the image now: a brand-new picture from the description above. There is nothing to upload or edit.");
          continue;
        }
        throw new Error(`${spec.label} answered instead of making a picture: "${replyText.replace(/\s+/g, " ").slice(0, 160)}"`);
      }
      steady = newest.src === last ? steady + 1 : 0;
      last = newest.src;
      const working = Boolean(await firstVisible(page, spec.stop));
      if (steady >= 2 && !working) {
        const picture = await imageBytes(page, newest.src);
        if (picture.bytes.length < MIN_IMAGE_BYTES) throw new Error(`${spec.label}'s picture was empty.`);
        log(provider, `picture read (${Math.round(picture.bytes.length / 1024)} KB, ${newest.width}×${newest.height})`);
        rememberRun({ provider, label: spec.label, ok: true, seconds: Math.round((Date.now() - startedAt) / 1000), at: new Date().toISOString() });
        return picture;
      }
    }
    await throwIfUsageLimit(page, spec);
    throw new Error(`${spec.label} didn't make a picture in time. Its free plan may only allow a few pictures a day.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(provider, `PICTURE FAILED: ${message}`);
    rememberRun({ provider, label: spec.label, ok: false, seconds: Math.round((Date.now() - startedAt) / 1000), at: new Date().toISOString(), message, limit: error instanceof AiLimitError });
    throw error;
  } finally {
    if (window) window.busy -= 1;
    if (activity.get(provider)?.state !== "connecting") setActivity(provider, null);
    if (window && window.busy === 0 && (pendingAsks.get(provider) || 0) <= 1) await closeWindow(provider);
  }
}

/** Asks the app (ChatGPT or Gemini) to make a picture, and returns it. One request per app at a time. */
export function askAiForImage(provider: AiProviderId, prompt: string): Promise<{ bytes: Buffer; mimeType: string }> {
  pendingAsks.set(provider, (pendingAsks.get(provider) || 0) + 1);
  const job = (queues.get(provider) || Promise.resolve()).then(() => makeImage(provider, prompt));
  queues.set(provider, job.catch(() => undefined));
  return job.finally(() => pendingAsks.set(provider, Math.max(0, (pendingAsks.get(provider) || 1) - 1)));
}
/** Reads a picture shown on a page (exported for tests). */
export { imageBytes as readPageImage };
