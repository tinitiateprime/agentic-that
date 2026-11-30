import type { Page } from "playwright-core";
import type { PlatformUpload } from "../../shared/schema.js";
import type { AccountLogin } from "./publishers/manual-login.js";
import { clickWhatsOnYourMind, createPostComposerIsVisible, loginToFacebook, waitForCreatePostComposerReady } from "./publishers/facebook.js";
import { clickCreateButton, loginToInstagram } from "./publishers/instagram.js";
import { clickStartPost, loginToLinkedIn } from "./publishers/linkedin.js";
import { loginToReddit } from "./publishers/reddit.js";
import { loginToX, openPostComposer } from "./publishers/x.js";
import { loginToYouTube, openYouTubeCreateMenu } from "./publishers/youtube.js";

// The daily account check: in the account's own signed-in browser, sign in
// with the saved session and open the post window the same way publishing
// does, then close it. Nothing is typed, attached or posted. It finds a
// signed-out account or a changed app screen before a real post fails.

export type AccountCheckStep = "signed_in" | "post_window";

export class AccountCheckError extends Error {
  constructor(message: string, readonly step: AccountCheckStep, readonly code: string) {
    super(message);
  }
}

const SAVED_SESSION: AccountLogin = { useSavedSessionOnly: true };

async function closeWindow(page: Page) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.waitForTimeout(600);
  }
}

async function step<T>(name: AccountCheckStep, platform: string, work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const message = name === "signed_in"
      ? `${platform} isn't signed in with the saved session: ${detail}`
      : `${platform}'s post window didn't open: ${detail}`;
    throw new AccountCheckError(message.slice(0, 480), name, name === "signed_in" ? "login_required" : "post_window_failed");
  }
}

/** Returns the steps that passed; throws AccountCheckError naming the step that didn't. */
export async function checkAccountReady(page: Page, platform: PlatformUpload["platform"]): Promise<AccountCheckStep[]> {
  if (platform === "facebook") {
    await step("signed_in", "Facebook", () => loginToFacebook(page, undefined, false, SAVED_SESSION));
    await step("post_window", "Facebook", async () => {
      await clickWhatsOnYourMind(page);
      await waitForCreatePostComposerReady(page);
    });
    await closeWindow(page);
    if (await createPostComposerIsVisible(page)) await page.locator('[role="dialog"] [aria-label="Close"]').last().click({ timeout: 3000 }).catch(() => undefined);
    return ["signed_in", "post_window"];
  }
  if (platform === "instagram") {
    await step("signed_in", "Instagram", () => loginToInstagram(page, undefined, false, SAVED_SESSION));
    await step("post_window", "Instagram", () => clickCreateButton(page));
    await closeWindow(page);
    return ["signed_in", "post_window"];
  }
  if (platform === "linkedin") {
    await step("signed_in", "LinkedIn", () => loginToLinkedIn(page, undefined, SAVED_SESSION));
    await step("post_window", "LinkedIn", () => clickStartPost(page));
    await closeWindow(page);
    return ["signed_in", "post_window"];
  }
  if (platform === "x") {
    await step("signed_in", "X", () => loginToX(page, undefined, false, SAVED_SESSION));
    await step("post_window", "X", () => openPostComposer(page));
    await closeWindow(page);
    return ["signed_in", "post_window"];
  }
  if (platform === "youtube") {
    await step("signed_in", "YouTube", () => loginToYouTube(page, SAVED_SESSION));
    // Publishing starts from youtube.com's Create button, so the check does
    // too: the Create menu must offer "Create post" or "Upload video". The
    // menu is closed again without choosing anything.
    await step("post_window", "YouTube", async () => {
      await openYouTubeCreateMenu(page);
      const choice = page.locator('[role="menuitem"], ytd-compact-link-renderer, tp-yt-paper-item')
        .filter({ hasText: /Create post|Upload video/i }).first();
      await choice.waitFor({ state: "visible", timeout: 20_000 }).catch(async () => {
        const items = await page.locator('[role="menuitem"], ytd-compact-link-renderer').allInnerTexts().catch(() => []);
        const shown = items.map((item) => item.trim()).filter(Boolean).slice(0, 6).join(", ") || "nothing";
        throw new Error(`YouTube's Create menu showed ${shown} on ${new URL(page.url()).pathname}, not Create post or Upload video.`);
      });
    });
    await closeWindow(page);
    return ["signed_in", "post_window"];
  }
  if (platform === "reddit") {
    await step("signed_in", "Reddit", () => loginToReddit(page, SAVED_SESSION));
    return ["signed_in"];
  }
  throw new AccountCheckError(`${platform} accounts aren't checked yet.`, "signed_in", "unsupported");
}
