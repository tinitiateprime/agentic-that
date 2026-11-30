import type { Locator, Page } from "playwright-core";
import type { PlatformUpload } from "../../../shared/schema.js";
import { waitForLoginWithManualFallback, waitForSavedSessionVerification, type AccountLogin } from "./manual-login.js";
import fs from "fs";
import { publishingUploadFilePath } from "../../runtime-paths.js";
import { prepareInstagramMedia } from "./instagram-media.js";
import { setLocalFileChooserFile, setLocalInputFile } from "./local-file-input.js";
import { activateComposerControl } from "./composer-control.js";
import { mediaUploadTimeoutMs } from "./media-upload-tracker.js";
import { clickFinalAction } from "./final-click.js";

const INSTAGRAM_HOME_URL = "https://www.instagram.com/";
const INSTAGRAM_LOGIN_URL = "https://www.instagram.com/accounts/login/";

function getLoginHoldMs() {
  return Number(process.env.INSTAGRAM_LOGIN_HOLD_MS ?? 15000);
}

async function clickIfVisible(locator: Locator, timeout = 1500) {
  try {
    await locator.first().click({ timeout });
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
        // Try the next matching element.
      }
    }
  }

  return null;
}

async function waitForAnyVisible(locators: Locator[], timeout = 30000) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    const locator = await firstVisible(locators);
    if (locator) return locator;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  return null;
}

async function dismissCookiePrompt(page: Page) {
  const cookieButtons = [
    page.getByRole("button", { name: /Allow all cookies/i }),
    page.getByRole("button", { name: /Accept all/i }),
    page.getByRole("button", { name: /^Accept$/i }),
    page.getByRole("button", { name: /Only allow essential cookies/i }),
    page.getByRole("button", { name: /Decline optional cookies/i }),
    page.getByRole("button", { name: /^Decline$/i }),
  ];

  for (const button of cookieButtons) {
    if (await clickIfVisible(button)) {
      await page.waitForTimeout(300);
      return;
    }
  }
}

async function isLoggedIn(page: Page) {
  const url = page.url();
  if (/instagram\.com\/accounts\/login/i.test(url)) return false;
  if (/instagram\.com\/accounts\/(onetap|emailsignup)/i.test(url)) return false;

  const loggedInSignals = [
    page.getByRole("link", { name: /^Home$/i }),
    page.getByRole("link", { name: /Profile/i }),
    page.locator('a[href="/"]'),
    page.locator('svg[aria-label="Home"]'),
    page.locator('svg[aria-label="New post"]'),
  ];

  return Boolean(await firstVisible(loggedInSignals));
}

async function getLoginError(page: Page) {
  const errorLocator = await firstVisible([
    page.locator("#slfErrorAlert"),
    page.locator('[role="alert"]'),
    page.getByText(/incorrect/i),
    page.getByText(/There was a problem logging you in/i),
    page.getByText(/Please wait a few minutes/i),
  ]);

  const text = (await errorLocator?.textContent())?.replace(/\s+/g, " ").trim();
  return text || null;
}

async function clickLoginInterstitialLink(page: Page) {
  const usernameInput = await firstVisible([
    page.locator('input[name="username"]'),
    page.locator('input[autocomplete="username"]'),
    page.locator('input[type="text"]'),
  ]);

  if (usernameInput) return;

  const interstitialTextVisible = await page
    .getByText(/Get the full experience with the tablet app/i)
    .first()
    .isVisible()
    .catch(() => false);

  const loginLink = await firstVisible([
    page.getByRole("link", { name: /^Log in$/i }),
    page.locator('a[href*="/accounts/login"]').filter({ hasText: /^Log in$/i }),
    page.getByText(/^Log in$/i),
  ]);

  if (!loginLink) return;

  console.log("Clicking Instagram blue Log in link...");
  await loginLink.scrollIntoViewIfNeeded();
  await loginLink.click({ force: true, timeout: 10000 });

  if (interstitialTextVisible) {
    await page.waitForTimeout(600);
  }

  const loginField = await firstVisible([
    page.locator('input[name="username"]'),
    page.locator('input[autocomplete="username"]'),
    page.locator('input[type="text"]'),
  ]);

  if (!loginField) {
    await page.locator('input[name="username"], input[autocomplete="username"], input[type="text"]').first().waitFor({
      state: "visible",
      timeout: 15000,
    });
  }
}

async function loginFormIsVisible(page: Page) {
  const usernameField = await firstVisible([
    page.getByLabel(/Phone number, username, or email/i),
    page.locator('input[name="username"]'),
    page.locator('input[autocomplete="username"]'),
    page.locator('input[type="text"]'),
  ]);
  const passwordField = await firstVisible([
    page.getByLabel(/^Password$/i),
    page.locator('input[name="password"]'),
    page.locator('input[autocomplete="current-password"]'),
    page.locator('input[type="password"]'),
  ]);
  return Boolean(usernameField && passwordField);
}

async function isManualVerificationVisible(page: Page, url: string) {
  if (/challenge|two_factor|checkpoint|captcha|suspended|disabled/i.test(url)) return true;

  const signal = await firstVisible([
    page.getByText(/Confirm your account/i),
    page.getByText(/Enter security code/i),
    page.getByText(/Check your email/i),
    page.getByText(/Verify your account/i),
    page.getByText(/two-factor authentication/i),
    page.locator('iframe[title*="captcha" i]'),
    page.locator('iframe[src*="captcha" i]'),
  ]);

  return Boolean(signal);
}

async function dismissPostLoginPrompts(page: Page) {
  const notNowButtons = [
    page.getByRole("button", { name: /^Not now$/i }),
    page.getByRole("button", { name: /^Not Now$/i }),
    page.getByText(/^Not now$/i),
    page.getByText(/^Not Now$/i),
  ];

  for (let attempt = 0; attempt < 3; attempt += 1) {
    for (const button of notNowButtons) {
      if (await clickIfVisible(button, 1200)) {
        await page.waitForTimeout(400);
        break;
      }
    }
  }
}

/** Labels Instagram gives its Create icon, depending on the account and layout. */
const INSTAGRAM_CREATE_LABEL = /^(new post|create|create new|create new post|post)$/i;

/**
 * Instagram's Create entry, as seen live: a sidebar link (not inside <nav>)
 * whose icon is labelled "New post", "Create" or, on some accounts, "Post".
 */
async function findInstagramCreateTrigger(page: Page) {
  const icons = page.locator("svg[aria-label]");
  const count = Math.min(await icons.count().catch(() => 0), 60);
  for (let index = 0; index < count; index += 1) {
    const icon = icons.nth(index);
    const label = ((await icon.getAttribute("aria-label").catch(() => "")) || "").trim();
    if (!INSTAGRAM_CREATE_LABEL.test(label)) continue;
    if (!(await icon.isVisible().catch(() => false))) continue;
    const clickable = icon.locator('xpath=ancestor::*[self::a or self::button or @role="link" or @role="button"][1]');
    // Some layouts wrap the icon in a plain clickable <div>.
    const trigger = (await clickable.count().catch(() => 0)) > 0 ? clickable : icon.locator("xpath=..");
    const href = (await trigger.getAttribute("href").catch(() => null)) || "";
    // Create never leaves the page: its link is "#" (or Instagram's /create/ route).
    if (href && href !== "#" && !/\/create/i.test(href)) continue;
    return trigger;
  }
  // The classic layout names the link itself.
  return firstVisible([
    page.getByRole("link", { name: /^(create|new post)$/i }),
    page.getByRole("button", { name: /^(create|new post)$/i }),
    page.locator('a[href*="/create"]'),
  ]);
}

/** The "Post" choice in the Create new menu: never the sidebar link that opened it. */
async function findCreateMenuPost(page: Page, trigger: Locator | null, timeout: number, menuOnly = false) {
  const triggerHandle = trigger ? await trigger.elementHandle().catch(() => null) : null;
  const items = '[role="menuitem"], [role="button"], [role="link"], a, button, span, div';
  const isPost = { hasText: /^\s*Post\s*$/i };
  const scopes = [
    // Inside the menu titled "Create new" first, then any open menu or dialog.
    page.getByText(/^Create new$/i).locator("xpath=..").locator(items).filter(isPost),
    page.locator('[role="menu"], [role="dialog"]').locator(items).filter(isPost),
    ...(menuOnly ? [] : [page.locator(items).filter(isPost)]),
  ];
  const deadline = Date.now() + timeout;
  do {
    for (const candidates of scopes) {
      const count = Math.min(await candidates.count().catch(() => 0), 30);
      for (let index = count - 1; index >= 0; index -= 1) {
        const candidate = candidates.nth(index);
        if (!(await candidate.isVisible().catch(() => false))) continue;
        const insideTrigger = triggerHandle
          ? await candidate.evaluate((element, triggerElement) => !!triggerElement && (triggerElement.contains(element) || element.contains(triggerElement as Node)), triggerHandle).catch(() => false)
          : false;
        if (!insideTrigger) return candidate;
      }
    }
    if (Date.now() < deadline) await page.waitForTimeout(250);
  } while (Date.now() < deadline);
  return null;
}

export async function clickCreateButton(page: Page) {
  console.log("Clicking Instagram create button...");
  if (await waitForInstagramComposerReady(page, 300)) return;

  const trigger = await findInstagramCreateTrigger(page);
  // A Create new menu may already be open from an earlier click.
  const alreadyOpenPost = await findCreateMenuPost(page, trigger, 0, true);
  if (!trigger && !alreadyOpenPost) throw new Error("Could not find Instagram's Create (New post) button in the sidebar.");

  if (trigger && !alreadyOpenPost) {
    await activateComposerControl(trigger);
    if (await waitForInstagramComposerReady(page, 2500)) {
      console.log("Instagram post composer opened directly.");
      return;
    }
  }

  console.log("Instagram Create menu opened; choosing Post...");
  const postOption = alreadyOpenPost || await findCreateMenuPost(page, trigger, 15_000);
  if (!postOption) throw new Error("Instagram's Create menu opened, but its Post option was not available.");
  await activateComposerControl(postOption);
  if (!await waitForInstagramComposerReady(page, 20_000)) {
    throw new Error("Instagram Post was selected, but the Create new post composer did not open.");
  }
  console.log("Instagram Post selected and composer ready.");
}

async function waitForInstagramComposerReady(page: Page, timeout: number) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    const composerSignal = await firstVisible([
      page.getByText(/^Create new post$/i),
      page.getByRole("button", { name: /Select from computer/i }),
      page.getByText(/Select from computer/i),
    ]);
    if (composerSignal) return true;

    const composerDialog = await firstVisible([page.getByRole("dialog")]);
    if (composerDialog && (await composerDialog.locator('input[type="file"]').count().catch(() => 0)) > 0) return true;

    await page.waitForTimeout(200);
  }

  return false;
}

async function dismissNativeFileDialogFallback(page: Page) {
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(200);
}

async function uploadInstagramMedia(page: Page, filePath: string) {
  console.log("Uploading Instagram media...");

  const dialogFileInput = page.locator('[role="dialog"] input[type="file"]').last();
  const fileInput = (await dialogFileInput.count()) > 0
    ? dialogFileInput
    : page.locator('input[type="file"]').last();
  if ((await fileInput.count()) > 0) {
    await setLocalInputFile(page, fileInput, filePath);
  } else {
    const selectButton = await firstVisible([
      page.getByRole("button", { name: /Select from computer/i }),
      page.getByText(/Select from computer/i),
    ]);

    if (!selectButton) {
      throw new Error("Could not find Instagram Select from computer button.");
    }

    const fileChooserPromise = page.waitForEvent("filechooser", { timeout: 10000 }).catch(() => null);
    await activateComposerControl(selectButton);

    const fileChooser = await fileChooserPromise;
    if (fileChooser) {
      await setLocalFileChooserFile(fileChooser, filePath);
    } else {
      await dismissNativeFileDialogFallback(page);
      await setLocalInputFile(page, page.locator('input[type="file"]').last(), filePath);
    }
  }

  await page.waitForTimeout(500);
}

async function dismissInstagramReelsInfo(page: Page) {
  const okButtons = [
    page.getByRole("button", { name: /^OK$/i }),
    page.getByText(/^OK$/i),
  ];

  for (const okButton of okButtons) {
    if (await clickIfVisible(okButton, 2500)) {
      console.log("Closed Instagram reels info popup.");
      await page.waitForTimeout(400);
      return;
    }
  }
}

async function waitForInstagramCropScreen(page: Page) {
  await page.getByText(/^Crop$/i).first().waitFor({ state: "visible", timeout: 60000 });
  await dismissInstagramReelsInfo(page);
  await page.getByText(/^Crop$/i).first().waitFor({ state: "visible", timeout: 60000 });
}

async function selectOriginalAspectAndClickNext(page: Page) {
  console.log("Selecting Instagram Original crop option...");

  await waitForInstagramCropScreen(page);

  const cropToggle = await firstVisible([
    page.getByRole("button", { name: /Select crop|Crop|Original/i }),
    page.locator('svg[aria-label*="Select crop" i]'),
    page.locator('svg[aria-label*="Crop" i]'),
  ]);

  if (!cropToggle) {
    const cropDialog = page.getByText(/^Crop$/i).locator("xpath=ancestor::*[@role='dialog'][1]");
    const dialogBox = await cropDialog.boundingBox().catch(() => null);
    if (!dialogBox) throw new Error("Could not find Instagram crop button.");

    await page.mouse.click(dialogBox.x + 42, dialogBox.y + dialogBox.height - 42);
  } else {
    await activateComposerControl(cropToggle);
  }

  await page.waitForTimeout(250);

  const originalOption = await firstVisible([
    page.getByText(/^Original$/i),
    page.getByRole("button", { name: /^Original$/i }),
    page.locator('[role="button"]').filter({ hasText: /^Original$/i }),
  ]);

  if (!originalOption) {
    throw new Error("Could not find Instagram Original crop option.");
  }

  await activateComposerControl(originalOption);
  await page.waitForTimeout(250);

  console.log("Clicking Instagram crop Next button...");
  const nextButton = await firstVisible([
    page.getByRole("button", { name: /^Next$/i }),
    page.getByText(/^Next$/i),
  ]);

  if (!nextButton) throw new Error("Could not find Instagram Next button.");

  await activateComposerControl(nextButton);
  await page.waitForTimeout(350);
}

async function clickInstagramEditNext(page: Page) {
  console.log("Clicking Instagram edit Next button...");

  const editReady = await waitForAnyVisible([
    page.getByText(/^Edit$/i),
    page.getByText(/^Edit video$/i),
    page.getByText(/^Filters$/i),
    page.getByText(/^Adjustments$/i),
  ], 60000);

  if (!editReady) throw new Error("Instagram edit screen did not appear.");

  const nextButton = await firstVisible([
    page.getByRole("button", { name: /^Next$/i }),
    page.getByText(/^Next$/i),
  ]);

  if (!nextButton) throw new Error("Could not find Instagram edit Next button.");

  await nextButton.scrollIntoViewIfNeeded();
  await activateComposerControl(nextButton);

  const shareReady = await waitForAnyVisible([
    page.getByRole("button", { name: /^Share$/i }),
    page.getByText(/^Share$/i),
    page.getByPlaceholder(/Write a caption/i),
    page.locator('textarea[aria-label*="caption" i]'),
    page.locator('[contenteditable="true"][aria-label*="caption" i]'),
  ], 60000);

  if (!shareReady) throw new Error("Instagram share screen did not appear.");
}

async function cancelDiscardPromptIfVisible(page: Page) {
  const discardPrompt = await firstVisible([
    page.getByText(/^Discard post\?$/i),
    page.getByText(/If you leave, your edits won't be saved/i),
  ]);

  if (!discardPrompt) return false;

  const cancelButton = await firstVisible([
    page.getByRole("button", { name: /^Cancel$/i }),
    page.getByText(/^Cancel$/i),
  ]);

  if (!cancelButton) return false;

  console.log("Canceling Instagram discard prompt and continuing to wait...");
  await cancelButton.click({ force: true, timeout: 5000 });
  await page.waitForTimeout(400);
  return true;
}

async function clickDoneAfterInstagramShared(page: Page, sizeBytes = 0) {
  // Instagram can take many minutes to send and process a long video.
  const waitMs = Math.max(300_000, Math.min(30 * 60_000, mediaUploadTimeoutMs(sizeBytes)));
  const deadline = Date.now() + waitMs;

  while (Date.now() < deadline) {
    await cancelDiscardPromptIfVisible(page);

    const platformError = await firstVisible([
      page.getByText(/Your post could not be shared/i),
      page.getByText(/Couldn't create (?:post|thread)/i),
      page.getByText(/Something went wrong\. Please try again/i),
      page.getByText(/Try again later/i),
      page.getByText(/Uploaded image isn['’]t in an allowed aspect ratio/i),
    ]);
    if (platformError) {
      const message = (await platformError.textContent().catch(() => null))?.replace(/\s+/g, " ").trim();
      throw new Error((message || "Instagram showed an error after Share was submitted.").slice(0, 700));
    }

    const sharedScreen = await firstVisible([
      page.getByText(/^Reel shared$/i),
      page.getByText(/^Post shared$/i),
      page.getByText(/Your reel has been shared/i),
      page.getByText(/Your post has been shared/i),
    ]);
    const doneButton = await firstVisible([
      page.getByRole("button", { name: /^Done$/i }),
      page.getByText(/^Done$/i),
      page.locator('[role="button"]').filter({ hasText: /^Done$/i }),
    ]);

    if (sharedScreen && doneButton) {
      console.log("Instagram reported the reel as shared. Clicking Done...");
      await activateComposerControl(doneButton);
      await page.waitForTimeout(1000);
      return;
    }

    await page.waitForTimeout(500);
  }

  throw new Error(`Instagram shared confirmation did not appear within ${Math.round(waitMs / 1000)} seconds.`);
}

async function clickInstagramCaptionArea(page: Page) {
  const captionEditor = await firstVisible([
    page.getByRole("textbox", { name: /caption/i }),
    page.locator('textarea[aria-label*="caption" i]'),
    page.locator('textarea[placeholder*="caption" i]'),
    page.locator('[role="textbox"][aria-label*="caption" i]'),
    page.locator('[contenteditable="true"][aria-label*="caption" i]'),
    page.locator('[role="textbox"]').last(),
    page.locator('[contenteditable="true"]').last(),
    page.locator("textarea").last(),
  ]);

  if (captionEditor) {
    await captionEditor.scrollIntoViewIfNeeded();
    await captionEditor.click({ force: true, timeout: 10000 });
    return;
  }

  const characterCounter = await firstVisible([
    page.getByText(/0\s*\/\s*2,?200/i),
    page.getByText(/\d+\s*\/\s*2,?200/i),
  ]);
  const counterBox = await characterCounter?.boundingBox().catch(() => null);

  if (counterBox) {
    await page.mouse.click(Math.max(counterBox.x - 230, 20), Math.max(counterBox.y - 80, 20));
    return;
  }

  const shareButton = await firstVisible([
    page.getByRole("button", { name: /^Share$/i }),
    page.getByText(/^Share$/i),
  ]);
  const shareBox = await shareButton?.boundingBox().catch(() => null);

  if (shareBox) {
    await page.mouse.click(Math.max(shareBox.x - 300, 20), shareBox.y + 160);
    return;
  }

  throw new Error("Could not find Instagram caption area.");
}

const INSTAGRAM_CAPTION_BOX = [
  '[role="dialog"] [contenteditable="true"][aria-label*="caption" i]',
  '[role="dialog"] [role="textbox"][aria-label*="caption" i]',
  '[role="dialog"] textarea[aria-label*="caption" i]',
  '[role="dialog"] [contenteditable="true"]',
  '[role="dialog"] textarea',
].join(", ");

const squash = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

/** Text in the composer's caption box(es); "" when none is found. */
async function instagramCaptionBoxText(page: Page) {
  const texts = await page.locator(INSTAGRAM_CAPTION_BOX).evaluateAll((boxes) => boxes.map((box) => (box as HTMLTextAreaElement).value ?? (box as HTMLElement).innerText ?? "")).catch(() => [] as string[]);
  return texts.join(" ");
}

async function instagramCaptionBoxIsEmpty(page: Page) {
  return !squash(await instagramCaptionBoxText(page));
}

/**
 * Whether the caption is in the composer. The caption box itself is checked
 * first: a short caption such as "profile" also matches Instagram's own
 * labels elsewhere on the page, which are often hidden.
 */
export async function instagramCaptionShows(page: Page, preview: string): Promise<"shown" | "missing"> {
  if (!preview) return "shown";
  if (squash(await instagramCaptionBoxText(page)).includes(squash(preview))) return "shown";
  const matches = page.locator('[role="dialog"]').getByText(preview, { exact: false });
  const count = Math.min(await matches.count().catch(() => 0), 20);
  for (let index = 0; index < count; index += 1) {
    if (await matches.nth(index).isVisible().catch(() => false)) return "shown";
  }
  return "missing";
}

async function fillInstagramCaption(page: Page, caption: string) {
  const text = caption.trim();
  if (!text) return;

  console.log("Entering Instagram caption...");

  const shareScreenReady = await waitForAnyVisible([
    page.getByText(/^New reel$/i),
    page.getByText(/^Create new post$/i),
    page.getByRole("button", { name: /^Share$/i }),
    page.getByText(/^Share$/i),
  ], 60000);

  if (!shareScreenReady) throw new Error("Instagram share screen did not appear before caption entry.");

  await clickInstagramCaptionArea(page);
  await page.waitForTimeout(100);
  await page.keyboard.insertText(text);
  await page.waitForTimeout(250);

  const preview = text.replace(/\s+/g, " ").trim().slice(0, 30);
  const captionAppeared = await instagramCaptionShows(page, preview);

  // Type again only into an empty caption box, so a caption that is there
  // but wasn't recognised is never entered twice.
  if (captionAppeared === "missing" && await instagramCaptionBoxIsEmpty(page)) {
    await clickInstagramCaptionArea(page);
    await page.keyboard.insertText(text);
    await page.waitForTimeout(250);
  }

  if (captionAppeared !== "shown" && await instagramCaptionShows(page, preview) === "missing") {
    throw new Error("Instagram caption was not entered into the composer.");
  }

  console.log("Instagram caption entered.");
}

async function clickInstagramShareAndWait(page: Page, onSubmitted?: () => Promise<void> | void, sizeBytes = 0) {
  console.log("Clicking Instagram Share button...");

  const shareButton = await firstVisible([
    page.getByRole("button", { name: /^Share$/i }),
    page.getByText(/^Share$/i),
  ]);

  if (!shareButton) throw new Error("Could not find Instagram Share button.");

  await shareButton.scrollIntoViewIfNeeded().catch(() => undefined);
  await clickFinalAction(page, shareButton, "Instagram Share");
  await onSubmitted?.();
  await page.waitForTimeout(300);

  await clickDoneAfterInstagramShared(page, sizeBytes);
}

async function waitForLoginResult(page: Page, allowManualLoginFromStart = false, ignoreLoginErrors = false, embeddedLogin = false) {
  await waitForLoginWithManualFallback({
    page,
    platform: "Instagram",
    normalTimeoutMs: 90000,
    pollMs: 500,
    isLoggedIn: () => isLoggedIn(page),
    isManualVerificationVisible: (url) => isManualVerificationVisible(page, url),
    isLoginFormVisible: () => loginFormIsVisible(page),
    getLoginError: () => getLoginError(page),
    beforeCheck: () => dismissPostLoginPrompts(page),
    allowManualLoginFromStart,
    ignoreLoginErrors,
    embeddedLogin,
  });
}

export async function loginToInstagram(page: Page, _upload?: PlatformUpload, holdAfterLogin = true, accountLogin?: AccountLogin) {
  const savedSessionOnly = Boolean(accountLogin?.useSavedSessionOnly);
  const manualLoginOnly = !savedSessionOnly;

  console.log(`Navigating to Instagram ${savedSessionOnly ? "home" : "login"} page...`);
  await page.goto(savedSessionOnly ? INSTAGRAM_HOME_URL : INSTAGRAM_LOGIN_URL, { timeout: 60000 });
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(1000);
  await dismissCookiePrompt(page);

  if (await isLoggedIn(page)) {
    console.log("Instagram session already active.");
  } else if (savedSessionOnly) {
    await waitForSavedSessionVerification({
      page,
      platform: "Instagram",
      isLoggedIn: () => isLoggedIn(page),
      beforeCheck: () => dismissPostLoginPrompts(page),
    });
  } else {
    console.log("Complete the full Instagram login manually in the visible browser; Companion will save the session after the account opens.");
    await clickLoginInterstitialLink(page);
    await waitForLoginResult(page, true, Boolean(accountLogin?.ignoreLoginErrors), Boolean(accountLogin?.embeddedLogin));
  }

  await page.goto(INSTAGRAM_HOME_URL, { timeout: 60000 });
  await waitForLoginResult(page, manualLoginOnly, manualLoginOnly && Boolean(accountLogin?.ignoreLoginErrors), Boolean(accountLogin?.embeddedLogin));

  if (holdAfterLogin) {
    const holdTime = getLoginHoldMs();
    console.log(`Instagram ready. Holding for ${holdTime / 1000} seconds...`);
    await page.waitForTimeout(holdTime);
  } else {
    console.log("Instagram ready.");
  }

  return { success: true };
}

export async function postToInstagram(page: Page, upload: PlatformUpload, accountLogin?: AccountLogin) {
  if (upload.postFormat === "text" || upload.mimeType === "text/plain" || !upload.fileName) {
    throw new Error("Instagram does not support text-only feed posts.");
  }
  const filePath = publishingUploadFilePath(upload.fileName);
  if (!fs.existsSync(filePath)) throw new Error(`Instagram upload file not found: ${filePath}`);
  const preparedMedia = await prepareInstagramMedia(filePath, upload.mimeType);
  try {
    if (preparedMedia.normalized) console.log("Prepared a non-cropping Instagram-compatible image.");
    await loginToInstagram(page, upload, false, accountLogin);
    await clickCreateButton(page);
    await uploadInstagramMedia(page, preparedMedia.filePath);
    await dismissInstagramReelsInfo(page);
    await selectOriginalAspectAndClickNext(page);
    await clickInstagramEditNext(page);
    await fillInstagramCaption(page, upload.caption ?? "");
    await clickInstagramShareAndWait(page, accountLogin?.onFinalActionSubmitted, upload.size);

    const holdTime = Number(process.env.INSTAGRAM_POST_HOLD_MS ?? 1000);
    console.log(`Instagram post completed. Holding for ${holdTime / 1000} seconds...`);
    await page.waitForTimeout(holdTime);
    return { success: true };
  } finally {
    await preparedMedia.cleanup().catch(() => undefined);
  }
}
