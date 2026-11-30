import type { Locator, Page } from "playwright-core";
import type { LinkedInManagedPage, PlatformUpload } from "../../../shared/schema.js";
import { waitForLoginWithManualFallback, waitForSavedSessionVerification, type AccountLogin } from "./manual-login.js";
import fs from "fs";
import { publishingUploadFilePath } from "../../runtime-paths.js";
import { setLocalFileChooserFile, setLocalInputFile } from "./local-file-input.js";
import { activateComposerControl } from "./composer-control.js";
import { clickFinalAction } from "./final-click.js";
import { PlatformRefusedError } from "../publishing-errors.js";
import { mediaUploadState, mediaUploadTimeoutMs, trackMediaUpload, type MediaUploadTracker } from "./media-upload-tracker.js";

const LINKEDIN_FEED_URL = "https://www.linkedin.com/feed/";
const LINKEDIN_LOGIN_URL = "https://www.linkedin.com/login/";
export const LINKEDIN_POST_ACCEPTED_TEXT = /Post successful|Your post (?:has been shared|was published)|Post published|View post/i;
export const LINKEDIN_UPLOAD_ACTIVE_TEXT = /^(?:Uploading(?:\.{3}|…)?(?:\s+(?:video|post))?(?:\.{3}|…)?(?:\s*[·:—-]?\s*\d{1,3}(?:\.\d+)?%)?(?:\s+Keep the page open to finish uploading)?|Keep the page open to finish uploading|Processing(?:\.{3}|…)?(?:\s+(?:video|post))?|Posting(?:\.{3}|…)?|Your (?:video|post) is (?:being processed|processing)|Processing will begin shortly)(?:\s*[·:—-]?\s*\d{1,3}(?:\.\d+)?%)?$/i;

export const LINKEDIN_COMPOSER_EDITOR_SELECTORS = [
  '[role="dialog"] [contenteditable="true"]',
  '[role="dialog"] [role="textbox"]',
  '[role="dialog"] textarea',
  '.share-creation-state__text-editor [contenteditable="true"]',
  '.ql-editor[contenteditable="true"]',
  '.tiptap.ProseMirror[contenteditable="true"]',
  '.ProseMirror[contenteditable="true"][role="textbox"]',
] as const;

function getLoginHoldMs() {
  return Number(process.env.LINKEDIN_LOGIN_HOLD_MS ?? 15000);
}

function getPostHoldMs() {
  // Closing waits for LinkedIn's own confirmation and upload messages, not a fixed time.
  return Number(process.env.LINKEDIN_POST_HOLD_MS ?? 0);
}

function getPostConfirmationTimeoutMs() {
  const configured = Number(process.env.LINKEDIN_POST_CONFIRMATION_TIMEOUT_MS);
  return Number.isFinite(configured)
    ? Math.max(30_000, Math.min(300_000, configured))
    : 180_000;
}

/** A video can take minutes to send after Post is clicked, so its wait follows the upload's. */
function postConfirmationTimeoutMs(media: "none" | "image" | "video") {
  return media === "video" ? Math.max(getPostConfirmationTimeoutMs(), Math.min(30 * 60_000, getUploadCompletionTimeoutMs())) : getPostConfirmationTimeoutMs();
}

function getUploadCompletionTimeoutMs() {
  const configured = Number(process.env.LINKEDIN_UPLOAD_COMPLETION_TIMEOUT_MS);
  return Number.isFinite(configured)
    ? Math.max(300_000, Math.min(14_400_000, configured))
    : 7_200_000;
}

/**
 * Extra time kept open after LinkedIn accepts a post, on top of waiting for
 * every "Uploading… / Processing…" message to finish. Photos need none; a
 * video gets a short minimum in case LinkedIn starts its upload message late.
 */
export function linkedinMediaSettleMs(configured = Number(process.env.LINKEDIN_MEDIA_SETTLE_MS), video = true) {
  if (!video) return 0;
  return Number.isFinite(configured)
    ? Math.max(0, Math.min(300_000, configured))
    : 20_000;
}

export function isLinkedInPublishResponse(method: string, url: string, status: number) {
  return method.toUpperCase() === "POST"
    && status >= 200
    && status < 300
    && /linkedin\.com\/voyager\/api\//i.test(url)
    && /contentcreation|dashshares|ugcposts|(?:^|[/?])shares(?:[/?#&=]|$)|(?:^|[/?])posts(?:[/?#&=]|$)/i.test(url);
}

export function linkedInManagedPageFromLink(nameInput: string, hrefInput: string): LinkedInManagedPage | null {
  try {
    const url = new URL(hrefInput, LINKEDIN_FEED_URL);
    if (!/(?:^|\.)linkedin\.com$/i.test(url.hostname)) return null;
    const match = /^\/company\/([^/]+)(?:\/|$)/i.exec(url.pathname);
    const id = match?.[1] ? decodeURIComponent(match[1]).trim() : "";
    const name = nameInput.replace(/\s+/g, " ").trim();
    if (!id || !name || !/^[A-Za-z0-9._~-]+$/.test(id) || /^Manage$/i.test(name)) return null;
    const encodedId = encodeURIComponent(id);
    return {
      id,
      name: name.slice(0, 200),
      pageUrl: `https://www.linkedin.com/company/${encodedId}/admin/`,
      pagePostsUrl: `https://www.linkedin.com/company/${encodedId}/admin/page-posts/published/`,
    };
  } catch {
    return null;
  }
}

export function isLinkedInManagedPagePostsUrl(urlInput: string, expectedId?: string) {
  try {
    const url = new URL(urlInput);
    if (!/(?:^|\.)linkedin\.com$/i.test(url.hostname)) return false;
    const match = /^\/company\/([^/]+)\/admin\/page-posts(?:\/|$)/i.exec(url.pathname);
    if (!match) return false;
    return !expectedId || decodeURIComponent(match[1]).toLowerCase() === expectedId.toLowerCase();
  } catch {
    return false;
  }
}

export function shouldOpenLinkedInManagedPageFromManage(targetId: string) {
  // LinkedIn's admin URLs are stable for numeric organization IDs. Public
  // slugs can instead redirect to the first Page the member administers, so
  // those Pages must be selected through the exact link in the Manage card.
  return !/^\d+$/.test(targetId.trim());
}

export async function discoverLinkedInManagedPages(page: Page): Promise<LinkedInManagedPage[]> {
  if (!/linkedin\.com\/feed\/?/i.test(page.url())) {
    await page.goto(LINKEDIN_FEED_URL, { timeout: 60000 });
    await page.waitForLoadState("domcontentloaded");
  }

  // Authentication is confirmed as soon as LinkedIn reaches /feed, while the
  // left rail (including Manage) is rendered later. Wait specifically for the
  // card instead of treating that short loading window as an empty Page list.
  await page.getByText(/^Manage$/i).first().waitFor({ state: "visible", timeout: 12000 }).catch(() => undefined);
  const adminLinks = page.locator('a[href*="/company/"][href*="/admin"]');
  const manageHeading = await firstVisible([
    page.getByText(/^Manage$/i),
    page.locator("h2, h3, [role='heading']").filter({ hasText: /^Manage$/i }),
  ]);
  if (manageHeading) {
    await manageHeading.evaluate((element: HTMLElement) => element.scrollIntoView({ block: "center" })).catch(() => undefined);
    const toggle = manageHeading.locator("xpath=ancestor-or-self::*[self::button or @role='button'][1]");
    const toggleCount = await toggle.count().catch(() => 0);
    if (toggleCount) {
      const expanded = await toggle.first().getAttribute("aria-expanded").catch(() => null);
      if (expanded === "false") await clickIfVisible(toggle.first(), 2000);
    } else if (await adminLinks.count().catch(() => 0) === 0) {
      // LinkedIn sometimes binds the collapse action to a non-button card
      // heading. Clicking it is safe when no managed Page links are present.
      await clickIfVisible(manageHeading, 2000);
    }
    await page.waitForTimeout(750);

    const manageRegion = manageHeading.locator("xpath=ancestor::*[.//a[contains(@href, '/company/')]][1]");
    if (await manageRegion.count().catch(() => 0)) {
      // Some accounts initially render only a subset of their administered
      // Pages. Expand the in-card list without touching unrelated feed panels.
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const showMore = await firstVisible([
          manageRegion.first().getByRole("button", { name: /^(?:Show more|See all)$/i }),
        ]);
        if (!showMore) break;
        const before = await adminLinks.count().catch(() => 0);
        if (!await clickIfVisible(showMore, 2000)) break;
        await page.waitForTimeout(400);
        const after = await adminLinks.count().catch(() => 0);
        if (after <= before) break;
      }
    }
    await adminLinks.first().waitFor({ state: "attached", timeout: 3000 }).catch(() => undefined);
  }

  const adminPageLinks = await adminLinks.evaluateAll((anchors) => anchors.map(anchor => {
    const element = anchor as HTMLAnchorElement;
    const labelled = element.getAttribute("aria-label") || element.getAttribute("title") || "";
    const lines = (element.innerText || element.textContent || "").split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    const imageAlt = element.querySelector("img")?.getAttribute("alt") || "";
    return { href: element.href, name: labelled || lines[0] || imageAlt };
  })).catch(() => [] as Array<{ href: string; name: string }>);

  // Some LinkedIn layouts use the public company URL in the Manage card and
  // switch to admin view through client-side state. Scope this fallback to the
  // nearest Manage card so company mentions in the feed are never collected.
  const managedCardLinks = manageHeading
    ? await manageHeading.evaluate((heading) => {
      let region: Element | null = heading;
      for (let depth = 0; region && depth < 10; depth += 1, region = region.parentElement) {
        const anchors = [...region.querySelectorAll<HTMLAnchorElement>('a[href*="/company/"]')];
        if (!anchors.length) continue;
        return anchors.map(element => {
          const labelled = element.getAttribute("aria-label") || element.getAttribute("title") || "";
          const lines = (element.innerText || element.textContent || "").split(/\r?\n/).map(value => value.trim()).filter(Boolean);
          const imageAlt = element.querySelector("img")?.getAttribute("alt") || "";
          return { href: element.href, name: labelled || lines[0] || imageAlt };
        });
      }
      return [] as Array<{ href: string; name: string }>;
    }).catch(() => [] as Array<{ href: string; name: string }>)
    : [];

  const pages = [...adminPageLinks, ...managedCardLinks]
    .map(link => linkedInManagedPageFromLink(link.name, link.href))
    .filter((candidate): candidate is LinkedInManagedPage => Boolean(candidate));
  return [...new Map(pages.map(candidate => [candidate.id, candidate])).values()]
    .sort((left, right) => left.name.localeCompare(right.name))
    .slice(0, 100);
}

async function clickIfVisible(locator: Locator, timeout = 1500) {
  try {
    const candidate = locator.first();
    if (!await candidate.isVisible()) return false;
    await candidate.evaluate((element: HTMLElement) => {
      element.scrollIntoView({ block: "center", inline: "center" });
      element.focus();
      element.click();
    }).catch(() => candidate.click({ force: true, timeout }));
    return true;
  } catch {
    return false;
  }
}

async function firstVisible(locators: Locator[]) {
  for (const locator of locators) {
    const count = await locator.count().catch(() => 0);

    for (let index = 0; index < Math.min(count, 8); index += 1) {
      const candidate = locator.nth(index);

      try {
        if (await candidate.isVisible()) {
          return candidate;
        }
      } catch {
        // Try the next candidate.
      }
    }
  }

  return null;
}

type ViewportTarget = {
  locator: Locator;
  point: { x: number; y: number };
};

export function visibleIntersectionPoint(
  box: { x: number; y: number; width: number; height: number },
  viewport: { width: number; height: number },
) {
  if (box.width <= 0 || box.height <= 0) return null;
  const left = Math.max(0, box.x);
  const top = Math.max(0, box.y);
  const right = Math.min(viewport.width, box.x + box.width);
  const bottom = Math.min(viewport.height, box.y + box.height);
  if (right - left < 4 || bottom - top < 4) return null;
  return { x: left + (right - left) / 2, y: top + (bottom - top) / 2 };
}

async function firstInViewport(page: Page, locators: Locator[]): Promise<ViewportTarget | null> {
  const viewport = page.viewportSize() ?? await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));

  for (const locator of locators) {
    const count = await locator.count().catch(() => 0);
    for (let index = 0; index < Math.min(count, 12); index += 1) {
      const candidate = locator.nth(index);
      if (!await candidate.isVisible().catch(() => false)) continue;
      const box = await candidate.boundingBox().catch(() => null);
      const point = box ? visibleIntersectionPoint(box, viewport) : null;
      if (point) return { locator: candidate, point };
    }
  }
  return null;
}

function linkedInComposerEditorLocators(page: Page) {
  return LINKEDIN_COMPOSER_EDITOR_SELECTORS.map(selector => page.locator(selector));
}

async function waitForLinkedInComposer(page: Page, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // Publishing browser views can be positioned outside the desktop while
    // still having a valid rendered editor. LinkedIn's current TipTap editor
    // may also be page-level instead of nested below role=dialog.
    const editor = await firstVisible(linkedInComposerEditorLocators(page));
    if (editor) return editor;
    await page.waitForTimeout(250);
  }
  return null;
}

async function dismissCookiePrompt(page: Page) {
  const cookieButtons = [
    page.getByRole("button", { name: /Accept cookies/i }),
    page.getByRole("button", { name: /Accept/i }),
    page.getByRole("button", { name: /Agree/i }),
    page.getByRole("button", { name: /Reject optional cookies/i }),
  ];

  for (const button of cookieButtons) {
    if (await clickIfVisible(button)) {
      await page.waitForTimeout(500);
      return;
    }
  }
}

async function isLoggedIn(page: Page) {
  if (/linkedin\.com\/feed\/?/i.test(page.url())) return true;

  const loggedInSignals = [
    page.locator("#global-nav"),
    page.locator(".global-nav"),
    page.locator("[data-test-global-nav-link='feed']"),
    page.getByRole("navigation", { name: /Primary|Global/i }),
  ];

  return Boolean(await firstVisible(loggedInSignals));
}

async function getLoginError(page: Page) {
  const errorLocator = await firstVisible([
    page.locator("#error-for-username"),
    page.locator("#error-for-password"),
    page.locator(".form__label--error"),
    page.locator(".alert-content"),
    page.locator('[role="alert"]'),
  ]);

  const text = (await errorLocator?.textContent())?.replace(/\s+/g, " ").trim();
  return text || null;
}

function linkedInStartPostControls(page: Page, managedPage = false) {
  return [
    page.getByRole("button", { name: /Start a post/i }),
    page.locator('button[class*="share-box-feed-entry__trigger"]'),
    page.locator('[data-view-name*="start-post" i]'),
    page.locator('[data-control-name*="sharebox" i]'),
    page.locator("button").filter({ hasText: /Start a post/i }),
    page.locator('[role="button"]').filter({ hasText: /Start a post/i }),
    page.locator('[aria-label*="Start a post" i]'),
    ...(managedPage ? [
      page.getByRole("button", { name: /^(?:Create (?:a )?post|Write a post)$/i }),
      page.getByRole("link", { name: /^(?:Create (?:a )?post|Write a post)$/i }),
      page.getByRole("menuitem", { name: /^(?:Create (?:a )?post|Post)$/i }),
      page.getByText(/^Create (?:a )?post$/i),
    ] : []),
  ];
}

export async function clickStartPost(page: Page, managedPage = false) {
  console.log("Opening LinkedIn post composer...");

  // LinkedIn's current UI navigates to /sharing/compose and renders a TipTap
  // editor without placing it below the legacy role=dialog container.
  if (/linkedin\.com\/sharing\/compose/i.test(page.url()) && await waitForLinkedInComposer(page, 1000)) {
    console.log("LinkedIn post composer already open.");
    return;
  }

  const controls = () => linkedInStartPostControls(page, managedPage);

  const openingDeadline = Date.now() + 45000;
  for (let attempt = 1; attempt <= 3 && Date.now() < openingDeadline; attempt += 1) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "auto" })).catch(() => undefined);
    await page.waitForTimeout(attempt === 1 ? 750 : 1500);

    const onScreen = await firstInViewport(page, controls());
    if (onScreen) {
      await activateComposerControl(onScreen.locator).catch(() => undefined);
      if (await waitForLinkedInComposer(page, 5000)) {
        await page.waitForTimeout(750);
        console.log("LinkedIn post composer opened.");
        return;
      }
    }

    // LinkedIn can retain a functional share control in a rendered duplicate
    // that sits outside the browser viewport. A DOM click avoids Playwright's
    // viewport actionability failure while still targeting the exact control.
    for (const locator of controls()) {
      if (Date.now() >= openingDeadline) break;
      const count = await locator.count().catch(() => 0);
      for (let index = 0; index < Math.min(count, 12); index += 1) {
        if (Date.now() >= openingDeadline) break;
        const candidate = locator.nth(index);
        if (!await candidate.isVisible().catch(() => false)) continue;
        await activateComposerControl(candidate).catch(() => undefined);
        if (await waitForLinkedInComposer(page, 3000)) {
          await page.waitForTimeout(750);
          console.log("LinkedIn post composer opened.");
          return;
        }
      }
    }

    if (managedPage) {
      const create = await firstVisible([
        page.getByRole("button", { name: /^(?:\+\s*)?Create$/i }),
        page.getByRole("link", { name: /^(?:\+\s*)?Create$/i }),
        page.getByText(/^(?:\+\s*)?Create$/i),
      ]);
      if (create) {
        await activateComposerControl(create);
        const menuDeadline = Math.min(openingDeadline, Date.now() + 5000);
        while (Date.now() < menuDeadline) {
          if (await firstVisible(linkedInComposerEditorLocators(page))) return;
          const createPost = await firstVisible(controls());
          if (createPost) {
            await activateComposerControl(createPost);
            if (await waitForLinkedInComposer(page, 5000)) {
              console.log("LinkedIn Page post composer opened from Create.");
              return;
            }
            break;
          }
          await page.waitForTimeout(250);
        }
      }
    }
  }

  // The button didn't open it: LinkedIn's own share link opens the post window directly.
  if (!managedPage) {
    console.log("Opening LinkedIn's post window from its share link...");
    await page.goto("https://www.linkedin.com/feed/?shareActive=true", { timeout: 60000, waitUntil: "domcontentloaded" }).catch(() => undefined);
    if (await waitForLinkedInComposer(page, 15000)) {
      await page.waitForTimeout(750);
      console.log("LinkedIn post composer opened from the share link.");
      return;
    }
  }

  // What was on screen, so the next fix isn't a guess (no post text or personal data).
  const seen = await page.evaluate(() => ({
    path: location.pathname + location.search,
    dialogs: document.querySelectorAll('[role="dialog"]').length,
    editors: document.querySelectorAll('[contenteditable="true"]').length,
    startButtons: [...document.querySelectorAll("button, [role=button]")].filter((element) => /start a post/i.test(element.textContent || element.getAttribute("aria-label") || "")).length,
  })).catch(() => null);
  throw new Error(`LinkedIn Start a post control did not open the post editor after three verified attempts.${seen ? ` Page ${seen.path}: ${seen.startButtons} Start a post control(s), ${seen.dialogs} dialog(s), ${seen.editors} editable area(s).` : ""}`);
}

function linkedInAdminPageId(urlInput: string) {
  try {
    const url = new URL(urlInput);
    if (url.protocol !== "https:" || !/(?:^|\.)linkedin\.com$/i.test(url.hostname)) return null;
    const match = /^\/company\/([^/]+)\/admin(?:\/|$)/i.exec(url.pathname);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

export async function openLinkedInManagedPagePosts(page: Page, target: LinkedInManagedPage) {
  let expectedPageId = target.id;
  const onExpectedPage = () => isLinkedInManagedPagePostsUrl(page.url(), expectedPageId);
  const waitForSelectedPage = async () => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const currentId = linkedInAdminPageId(page.url());
      if (currentId?.toLowerCase() === target.id.toLowerCase()) {
        expectedPageId = currentId;
        return true;
      }
      // A public slug may become a numeric organization ID. Verify the Page's
      // visible identity before using that ID for any subsequent navigation.
      if (currentId && /^\d+$/.test(currentId) && shouldOpenLinkedInManagedPageFromManage(target.id)) {
        const identity = await firstVisible([
          page.getByRole("heading", { name: target.name, exact: true }),
          page.getByText(target.name, { exact: true }),
        ]);
        if (identity) {
          expectedPageId = currentId;
          return true;
        }
      }
      await page.waitForTimeout(250);
    }
    return false;
  };

  const waitForPagePostsControl = async (timeout = 15000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const control = await firstVisible([
        page.getByRole("link", { name: /^Page posts$/i }),
        page.getByRole("button", { name: /^Page posts$/i }),
        page.getByRole("tab", { name: /^Page posts$/i }),
        page.getByRole("menuitem", { name: /^Page posts$/i }),
        page.locator('a[href*="/admin/page-posts"]'),
        page.getByText(/^Page posts$/i),
      ]);
      if (control) return control;
      await page.waitForTimeout(250);
    }
    return null;
  };

  const openFromManageCard = async () => {
    if (!/linkedin\.com\/feed\/?/i.test(page.url())) {
      await page.goto(LINKEDIN_FEED_URL, { timeout: 60000, waitUntil: "domcontentloaded" });
      await page.waitForLoadState("domcontentloaded");
    }
    const manageHeading = page.getByText(/^Manage$/i).first();
    await manageHeading.waitFor({ state: "visible", timeout: 15000 }).catch(() => undefined);
    if (!await manageHeading.isVisible().catch(() => false)) return false;
    await manageHeading.evaluate((element: HTMLElement) => element.scrollIntoView({ block: "center" })).catch(() => undefined);

    const toggle = manageHeading.locator("xpath=ancestor-or-self::*[self::button or @role='button'][1]");
    if (await toggle.count().catch(() => 0)) {
      const expanded = await toggle.first().getAttribute("aria-expanded").catch(() => null);
      if (expanded === "false") {
        await clickIfVisible(toggle.first(), 2000);
        await page.waitForTimeout(500);
      }
    }

    const manageRegion = manageHeading.locator("xpath=ancestor::*[.//a[contains(@href, '/company/')]][1]");
    if (!await manageRegion.count().catch(() => 0)) return false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const showMore = await firstVisible([
        manageRegion.first().getByRole("button", { name: /^(?:Show more|See all)$/i }),
      ]);
      if (!showMore) break;
      const before = await manageRegion.locator('a[href*="/company/"]').count().catch(() => 0);
      if (!await clickIfVisible(showMore, 2000)) break;
      await page.waitForTimeout(400);
      const after = await manageRegion.locator('a[href*="/company/"]').count().catch(() => 0);
      if (after <= before) break;
    }
    const links = manageRegion.locator('a[href*="/company/"]');
    const linkCount = await links.count().catch(() => 0);
    for (let index = 0; index < Math.min(linkCount, 100); index += 1) {
      const link = links.nth(index);
      const candidate = await link.evaluate((element: HTMLAnchorElement) => ({
        href: element.href,
        name: element.getAttribute("aria-label") || element.getAttribute("title")
          || (element.innerText || element.textContent || "").split(/\r?\n/).map(value => value.trim()).filter(Boolean)[0]
          || element.querySelector("img")?.getAttribute("alt") || "",
      })).catch(() => null);
      const managedPage = candidate ? linkedInManagedPageFromLink(candidate.name, candidate.href) : null;
      if (!managedPage || (managedPage.id !== target.id
        && !(shouldOpenLinkedInManagedPageFromManage(target.id) && managedPage.name === target.name))) continue;
      const previousUrl = page.url();
      const clicked = await link.scrollIntoViewIfNeeded({ timeout: 5000 })
        .then(() => link.click({ force: true, timeout: 10000 }))
        .then(() => true)
        .catch(() => false);
      if (clicked) {
        await page.waitForTimeout(750);
      }
      if (page.url() === previousUrl) {
        // Some LinkedIn Manage cards suppress HTMLElement.click() and even a
        // trusted pointer click on their first Page. The href came from the
        // exact, validated Manage item above, so opening it directly preserves
        // destination identity without trying another administered Page.
        console.log(`LinkedIn kept the selected Manage link on ${previousUrl}; opening its verified destination directly.`);
        await page.goto(candidate!.href, { timeout: 60000, waitUntil: "domcontentloaded" });
      }
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
      console.log(`LinkedIn opened ${target.name} from Manage at ${page.url()}.`);
      return waitForSelectedPage();
    }
    return false;
  };

  console.log(`Opening managed LinkedIn Page posts for ${target.name}...`);
  const openPagePostsControl = async (pagePostsControl: Locator | null) => {
    if (pagePostsControl) {
      console.log(`Clicking Page posts for ${target.name}...`);
      // Current sidebars can render the label inside a div, a tab, or a
      // clickable ancestor rather than expose a link/button role.
      const href = await pagePostsControl.evaluate(element => (
        element.closest<HTMLAnchorElement>("a[href]")?.href || null
      )).catch(() => null);
      if (href && linkedInAdminPageId(href)?.toLowerCase() !== expectedPageId.toLowerCase()) {
        throw new Error(`LinkedIn Page posts points to a different Page than ${target.name}. Nothing was published.`);
      }
      await activateComposerControl(pagePostsControl).catch(() => undefined);
      await page.waitForURL(url => isLinkedInManagedPagePostsUrl(url.href, expectedPageId), {
        timeout: 5000, waitUntil: "domcontentloaded",
      }).catch(() => undefined);
      if (!onExpectedPage() && linkedInAdminPageId(page.url())?.toLowerCase() !== expectedPageId.toLowerCase()) {
        throw new Error(`LinkedIn left the selected managed Page ${target.name}. Nothing was published.`);
      }
      if (onExpectedPage()) return;
    }
    // Use the verified admin ID when the sidebar click is ignored or missing.
    // Reusing a saved public slug here can select another administered Page.
    await page.goto(`https://www.linkedin.com/company/${encodeURIComponent(expectedPageId)}/admin/page-posts/published/`, {
      timeout: 60000, waitUntil: "domcontentloaded",
    });
  };

  if (shouldOpenLinkedInManagedPageFromManage(target.id)) {
    if (!await openFromManageCard()) {
      throw new Error(`LinkedIn could not verify the selected Page ${target.name} from Manage. Nothing was published.`);
    }
  } else {
    await page.goto(target.pagePostsUrl, { timeout: 60000, waitUntil: "domcontentloaded" });
    await dismissCookiePrompt(page);
    if (!await waitForSelectedPage() && !await openFromManageCard()) {
      throw new Error(`LinkedIn did not open the selected managed Page ${target.name}. Nothing was published.`);
    }
  }

  if (!onExpectedPage()) {
    await openPagePostsControl(await waitForPagePostsControl());
  }

  if (!onExpectedPage()) {
    throw new Error(`LinkedIn did not open the selected managed Page ${target.name}. Nothing was published.`);
  }
  const readyDeadline = Date.now() + 15000;
  let pagePostsReady = false;
  while (Date.now() < readyDeadline && onExpectedPage()) {
    // The sidebar label can be visible while the main content is still loading.
    pagePostsReady = Boolean(await firstVisible([
      ...linkedInStartPostControls(page, true),
      page.getByRole("button", { name: /^(?:\+\s*)?Create$/i }),
      page.getByRole("link", { name: /^(?:\+\s*)?Create$/i }),
      page.getByText(/^(?:\+\s*)?Create$/i),
    ]));
    if (pagePostsReady) break;
    await page.waitForTimeout(250);
  }
  if (!pagePostsReady) {
    throw new Error(`LinkedIn Page posts did not finish loading for ${target.name}. Nothing was published.`);
  }
  console.log(`Managed LinkedIn Page ${target.name} is ready.`);
}

export const LINKEDIN_MEDIA_REFUSED_TEXT = /too long|longer than|exceeds?|maximum (?:length|duration|size)|couldn(?:'|\u2019)t (?:upload|process)|upload failed|unsupported (?:file|video|format)/i;

/** LinkedIn's own message when it won't take the attached video or file. */
async function linkedInMediaRefusal(page: Page) {
  const notice = await firstVisible([
    page.locator('[role="alert"], .artdeco-toast-item, [data-test-artdeco-toast-item]').filter({ hasText: LINKEDIN_MEDIA_REFUSED_TEXT }),
    page.locator('[role="alertdialog"], [role="dialog"] [role="status"], .artdeco-inline-feedback--error').filter({ hasText: LINKEDIN_MEDIA_REFUSED_TEXT }),
  ]);
  return (await notice?.textContent().catch(() => ""))?.replace(/\s+/g, " ").trim() || null;
}

async function typeLinkedInPostText(page: Page, text: string) {
  console.log("Entering LinkedIn post text...");
  const expectedText = text.replace(/\s+/g, " ").trim();

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const editor = await waitForLinkedInComposer(page, 15000);
    if (!editor) throw new Error("Could not find LinkedIn's empty post text area.");

    console.log("Clicking LinkedIn empty post text area...");
    await editor.evaluate((element: HTMLElement) => {
      element.scrollIntoView({ block: "center", inline: "center" });
      element.click();
      element.focus();
    });
    await page.waitForTimeout(300);

    const focused = await editor.evaluate(element => (
      document.activeElement === element || Boolean(element.contains(document.activeElement))
    )).catch(() => false);
    if (!focused) {
      await editor.focus();
      await page.waitForTimeout(200);
    }

    // Set the requested caption exactly so a retained LinkedIn draft cannot
    // duplicate text during a safe retry.
    await editor.fill(text, { timeout: 10000 }).catch(async () => {
      await editor.focus();
      await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
      await page.keyboard.press("Backspace");
      await page.keyboard.insertText(text);
    });
    await page.waitForTimeout(750);

    const enteredText = await editor.evaluate((element: HTMLElement | HTMLTextAreaElement) => (
      "value" in element ? element.value : element.innerText || element.textContent || ""
    )).catch(() => "");
    const normalizedEnteredText = enteredText.replace(/\s+/g, " ").trim();
    if (normalizedEnteredText === expectedText || normalizedEnteredText.includes(expectedText)) {
      console.log("LinkedIn post text entered.");
      return;
    }
  }

  const refusal = await linkedInMediaRefusal(page);
  if (refusal) throw new PlatformRefusedError(`LinkedIn refused this video: ${refusal} Nothing was published.`);
  throw new Error("LinkedIn post text was not entered into the composer.");
}

async function attachLinkedInMedia(page: Page, filePath: string) {
  console.log("Attaching LinkedIn media...");
  const editor = await waitForLinkedInComposer(page, 15000);
  if (!editor) throw new Error("LinkedIn post editor closed before media could be attached.");
  const editorDialog = page.locator('[role="dialog"]').filter({ has: editor });
  const dialog = await firstVisible([editorDialog]);
  const root = dialog ?? page;

  const existingFileInputs = root.locator('input[type="file"]');
  if ((await existingFileInputs.count()) > 0) {
    await setLocalInputFile(page, existingFileInputs.last(), filePath);
  } else {
    const mediaButton = await firstVisible([
      root.getByRole("button", { name: /Add media/i }),
      root.getByRole("button", { name: /Media/i }),
      root.getByRole("button", { name: /Photo/i }),
      root.getByRole("button", { name: /Video/i }),
      root.locator('button[aria-label*="Add media" i]'),
      root.locator('button[aria-label*="Media" i]'),
      page.locator('[role="dialog"] button[aria-label*="Add media" i]'),
      page.locator('[role="dialog"] button[aria-label*="Photo" i]'),
      page.locator('[role="dialog"] button[aria-label*="Video" i]'),
      page.getByRole("button", { name: /Add media|Photo|Video/i }),
    ]);

    if (!mediaButton) {
      throw new Error("Could not find LinkedIn media upload button.");
    }

    const fileChooserPromise = page.waitForEvent("filechooser", { timeout: 10000 }).catch(() => null);
    await mediaButton.click({ force: true, timeout: 10000 });

    const fileChooser = await fileChooserPromise;
    if (fileChooser) {
      await setLocalFileChooserFile(fileChooser, filePath);
    } else {
      await page.keyboard.press("Escape").catch(() => undefined);
      await page.waitForTimeout(500);
      const fallbackInputs = page.locator('input[type="file"]');
      if (!await fallbackInputs.count()) {
        throw new Error("LinkedIn media picker opened without exposing a file input.");
      }
      await setLocalInputFile(page, fallbackInputs.last(), filePath);
    }
  }

  await page.waitForTimeout(3000);

  const doneButtons = [
    page.getByRole("button", { name: /^Done$/i }),
    page.getByRole("button", { name: /^Next$/i }),
  ];

  for (const doneButton of doneButtons) {
    if (await clickIfVisible(doneButton, 2500)) {
      await page.waitForTimeout(1500);
      break;
    }
  }

  const refusal = await linkedInMediaRefusal(page);
  if (refusal) throw new PlatformRefusedError(`LinkedIn refused this video: ${refusal} Nothing was published.`);
  console.log("LinkedIn media attached.");
}

type LinkedInSubmissionEvidence = {
  acceptedResponse: Promise<boolean>;
};

async function clickPostWhenReady(page: Page, onSubmitted?: () => Promise<void> | void, confirmationTimeoutMs = getPostConfirmationTimeoutMs()): Promise<LinkedInSubmissionEvidence> {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const postButton = await firstVisible([
      page.locator('[role="dialog"] button').filter({ hasText: /^Post$/i }),
      page.locator('[role="dialog"] [role="button"]').filter({ hasText: /^Post$/i }),
      page.getByRole("button", { name: /^Post$/i }),
    ]);
    if (postButton && await postButton.isEnabled().catch(() => false)) {
      const acceptedResponse = page.waitForResponse(response => isLinkedInPublishResponse(
        response.request().method(),
        response.url(),
        response.status(),
      ), { timeout: confirmationTimeoutMs }).then(() => true).catch(() => false);
      console.log("Clicking LinkedIn Post button...");
      await postButton.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
      await clickFinalAction(page, postButton, "LinkedIn Post");
      await onSubmitted?.();
      return { acceptedResponse };
    }

    await page.waitForTimeout(1000);
  }

  throw new Error("LinkedIn Post button did not become enabled.");
}

/** LinkedIn sends a video's bytes through its /dms-uploads/ service. */
export function isLinkedInMediaUpload(method: string, url: string) {
  return /^(?:POST|PUT)$/i.test(method) && /^https:\/\/[a-z0-9.-]*linkedin\.com\/dms-uploads\//i.test(url);
}

export function isLinkedInUploadFinalized(method: string, url: string, status: number) {
  return /^POST$/i.test(method) && status >= 200 && status < 300 && /^https:\/\/[a-z0-9.-]*linkedin\.com\/dms-uploads\/finalize/i.test(url);
}

/** Post goes out only after LinkedIn has the whole video, as when a person waits for the upload bar. */
async function waitForLinkedInVideoUploaded(page: Page, transfer: MediaUploadTracker, finalized: () => boolean, sizeBytes: number) {
  const startedAt = Date.now();
  const deadline = startedAt + mediaUploadTimeoutMs(sizeBytes);
  console.log("Waiting for LinkedIn to receive the whole video before posting...");
  while (Date.now() < deadline) {
    const refusal = await linkedInMediaRefusal(page) || await linkedInPublishError(page);
    if (refusal) throw new PlatformRefusedError(`LinkedIn couldn't take this video: ${refusal} Nothing was published.`);
    const state = mediaUploadState(transfer.snapshot(), Date.now(), 10_000);
    if (finalized() && state !== "sending") {
      await page.waitForTimeout(3000);
      console.log("LinkedIn received the whole video.");
      return;
    }
    if (state === "finished") {
      console.log("LinkedIn received the whole video.");
      return;
    }
    if (state === "failed") throw new Error("LinkedIn's video upload stopped before the whole file was sent. Nothing was published.");
    if (state === "not_seen" && Date.now() - startedAt >= 20_000) {
      console.warn("The LinkedIn video transfer could not be observed; continuing.");
      return;
    }
    await page.waitForTimeout(500);
  }
  throw new Error("LinkedIn did not finish receiving the video in time. Nothing was published.");
}

async function linkedInPublishError(page: Page) {
  const error = await firstVisible([
    page.locator('[role="alert"]').filter({ hasText: /encountered a problem|problem sharing|couldn(?:'|\u2019)t post|post failed|something went wrong|try again/i }),
    page.getByText(/We couldn(?:'|\u2019)t publish|We couldn(?:'|\u2019)t post|Your post failed|Post failed/i),
  ]);
  return (await error?.textContent().catch(() => ""))?.replace(/\s+/g, " ").trim() || null;
}

async function linkedInBackgroundWork(page: Page) {
  return firstVisible([
    page.getByText(LINKEDIN_UPLOAD_ACTIVE_TEXT),
    page.locator('[role="status"], [role="alert"]').filter({ hasText: LINKEDIN_UPLOAD_ACTIVE_TEXT }),
    page.locator('[aria-live="polite"], [aria-live="assertive"]').filter({ hasText: LINKEDIN_UPLOAD_ACTIVE_TEXT }),
    page.locator('.artdeco-toast-item, [data-test-artdeco-toast-item]').filter({ hasText: LINKEDIN_UPLOAD_ACTIVE_TEXT }),
  ]);
}

async function waitForLinkedInSettle(page: Page, initialQuietMs = 5000, minimumSettleMs = 0) {
  const startedAt = Date.now();
  const deadline = Date.now() + getUploadCompletionTimeoutMs();
  let quietSince: number | null = Date.now();
  let backgroundWorkSeen = false;
  while (Date.now() < deadline) {
    const error = await linkedInPublishError(page);
    if (error) throw new PlatformRefusedError(`LinkedIn couldn't share this post. It said: "${error}" Nothing was published, so you can post it again.`);

    const backgroundWork = await linkedInBackgroundWork(page);
    if (backgroundWork) {
      if (!backgroundWorkSeen) {
        console.log("LinkedIn is still uploading or processing the post. Keeping the browser open until it finishes...");
      }
      backgroundWorkSeen = true;
      quietSince = null;
    } else {
      quietSince ??= Date.now();
      const requiredQuietMs = backgroundWorkSeen ? Math.max(5_000, initialQuietMs) : initialQuietMs;
      if (Date.now() - quietSince >= requiredQuietMs && Date.now() - startedAt >= minimumSettleMs) return;
    }

    await page.waitForTimeout(500);
  }

  throw new Error(`LinkedIn upload or processing did not finish within ${Math.round(getUploadCompletionTimeoutMs() / 60_000)} minutes.`);
}

async function waitForPostComplete(page: Page, evidence: LinkedInSubmissionEvidence, media: "none" | "image" | "video" = "none") {
  console.log("Waiting for LinkedIn post to finish...");
  const confirmationTimeoutMs = postConfirmationTimeoutMs(media);
  const deadline = Date.now() + confirmationTimeoutMs;
  let networkAccepted = false;
  void evidence.acceptedResponse.then(accepted => { networkAccepted = accepted; });

  while (Date.now() < deadline) {
    const error = await linkedInPublishError(page);
    if (error) throw new PlatformRefusedError(`LinkedIn couldn't share this post. It said: "${error}" Nothing was published, so you can post it again.`);

    const success = await firstVisible([
      page.locator('[role="status"], [role="alert"]').filter({ hasText: LINKEDIN_POST_ACCEPTED_TEXT }),
      page.locator('[aria-live="polite"], [aria-live="assertive"]').filter({ hasText: LINKEDIN_POST_ACCEPTED_TEXT }),
      page.locator('.artdeco-toast-item, [data-test-artdeco-toast-item]').filter({ hasText: LINKEDIN_POST_ACCEPTED_TEXT }),
    ]);
    if (success || networkAccepted) {
      const minimumSettleMs = media === "none" ? 0 : linkedinMediaSettleMs(undefined, media === "video");
      if (minimumSettleMs > 0) {
        console.log(`LinkedIn accepted the post. Keeping the browser open at least ${minimumSettleMs / 1000} seconds while the video finishes.`);
      }
      // Done once LinkedIn has confirmed and shows no upload or processing message for a short moment.
      await waitForLinkedInSettle(page, media === "video" ? 8_000 : 2_000, minimumSettleMs);
      console.log("LinkedIn confirmed the post was accepted.");
      return;
    }

    await page.waitForTimeout(250);
  }

  throw new Error(`LinkedIn did not confirm the post within ${Math.round(confirmationTimeoutMs / 1000)} seconds.`);
}

async function loginFormIsVisible(page: Page) {
  const emailField = await firstVisible([
    page.getByLabel(/Email or phone/i),
    page.getByRole("textbox", { name: /Email or phone/i }),
    page.locator("input#username"),
    page.locator('input[name="session_key"]'),
    page.locator('input[autocomplete="username"]'),
    page.locator('input[type="email"]'),
    page.locator('input[type="text"]'),
  ]);
  const passwordField = await firstVisible([
    page.getByLabel(/^Password$/i),
    page.locator("input#password"),
    page.locator('input[name="session_password"]'),
    page.locator('input[autocomplete="current-password"]'),
    page.locator('input[type="password"]'),
  ]);
  return Boolean(emailField && passwordField);
}

async function isManualVerificationVisible(page: Page, url: string) {
  if (/checkpoint|challenge|captcha|verification/i.test(url)) return true;

  const signal = await firstVisible([
    page.getByText(/security verification/i),
    page.getByText(/verify your identity/i),
    page.getByText(/verification code/i),
    page.getByText(/two-step verification/i),
    page.locator('iframe[title*="captcha" i]'),
    page.locator('iframe[src*="captcha" i]'),
  ]);

  return Boolean(signal);
}

async function waitForLoginResult(page: Page, allowManualLoginFromStart = false, ignoreLoginErrors = false, embeddedLogin = false) {
  await waitForLoginWithManualFallback({
    page,
    platform: "LinkedIn",
    normalTimeoutMs: 90000,
    pollMs: 500,
    isLoggedIn: () => isLoggedIn(page),
    isManualVerificationVisible: (url) => isManualVerificationVisible(page, url),
    isLoginFormVisible: () => loginFormIsVisible(page),
    getLoginError: () => getLoginError(page),
    beforeCheck: () => dismissCookiePrompt(page),
    allowManualLoginFromStart,
    ignoreLoginErrors,
    embeddedLogin,
  });
}

export async function loginToLinkedIn(page: Page, _upload?: PlatformUpload, accountLogin?: AccountLogin) {
  const savedSessionOnly = Boolean(accountLogin?.useSavedSessionOnly);
  const manualLoginOnly = !savedSessionOnly;

  console.log(`Navigating to LinkedIn ${savedSessionOnly ? "feed" : "login"} page...`);
  await page.goto(savedSessionOnly ? LINKEDIN_FEED_URL : LINKEDIN_LOGIN_URL, { timeout: 60000 });
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(2000);
  await dismissCookiePrompt(page);

  if (await isLoggedIn(page)) {
    console.log("LinkedIn session already active.");
  } else if (savedSessionOnly) {
    await waitForSavedSessionVerification({
      page,
      platform: "LinkedIn",
      isLoggedIn: () => isLoggedIn(page),
      beforeCheck: () => dismissCookiePrompt(page),
    });
  } else {
    console.log("Complete the full LinkedIn login manually in the visible browser; Companion will save the session after the account opens.");
    await waitForLoginResult(page, true, Boolean(accountLogin?.ignoreLoginErrors), Boolean(accountLogin?.embeddedLogin));
  }

  if (!/linkedin\.com\/feed\/?/i.test(page.url())) {
    await page.goto(LINKEDIN_FEED_URL, { timeout: 60000 });
  }
  await waitForLoginResult(page, manualLoginOnly, manualLoginOnly && Boolean(accountLogin?.ignoreLoginErrors), Boolean(accountLogin?.embeddedLogin));

  console.log("LinkedIn ready.");
  return { success: true };
}

export async function postToLinkedIn(page: Page, upload: PlatformUpload, accountLogin?: AccountLogin) {
  const isTextOnly = upload.postFormat === "text" || upload.mimeType === "text/plain" || !upload.fileName;
  const filePath = isTextOnly ? "" : publishingUploadFilePath(upload.fileName);
  if (!isTextOnly && !fs.existsSync(filePath)) throw new Error(`LinkedIn upload file not found: ${filePath}`);

  if (!upload.caption?.trim()) {
    throw new Error("LinkedIn post text is required.");
  }

  await loginToLinkedIn(page, upload, accountLogin);
  if (upload.linkedinTarget) await openLinkedInManagedPagePosts(page, upload.linkedinTarget);
  await clickStartPost(page, Boolean(upload.linkedinTarget));
  const media = isTextOnly ? "none" : upload.postFormat === "video" || /^video\//i.test(upload.mimeType || "") ? "video" : "image";
  const transfer = trackMediaUpload(page, isLinkedInMediaUpload);
  let uploadFinalized = false;
  const onResponse = (response: { request(): { method(): string }; url(): string; status(): number }) => {
    if (isLinkedInUploadFinalized(response.request().method(), response.url(), response.status())) uploadFinalized = true;
  };
  page.on("response", onResponse);
  try {
    if (!isTextOnly) await attachLinkedInMedia(page, filePath);
    await typeLinkedInPostText(page, upload.caption.trim());
    if (media === "video") await waitForLinkedInVideoUploaded(page, transfer, () => uploadFinalized, upload.size);
  } finally {
    transfer.dispose();
    page.off("response", onResponse);
  }
  const submissionEvidence = await clickPostWhenReady(page, accountLogin?.onFinalActionSubmitted, postConfirmationTimeoutMs(media));
  await waitForPostComplete(page, submissionEvidence, media);

  const holdTime = getPostHoldMs();
  if (holdTime > 0) {
    console.log(`LinkedIn post complete. Holding for ${holdTime / 1000} seconds...`);
    await page.waitForTimeout(holdTime);
  }

  return { success: true };
}
