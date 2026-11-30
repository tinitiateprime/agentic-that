import type { Locator, Page, Response } from "playwright-core";
import type { PlatformUpload } from "../../../shared/schema.js";
import { waitForLoginWithManualFallback, waitForSavedSessionVerification, type AccountLogin } from "./manual-login.js";
import fs from "fs";
import { publishingUploadFilePath } from "../../runtime-paths.js";
import { setLocalInputFile } from "./local-file-input.js";
import { PlatformRefusedError } from "../publishing-errors.js";
import { mediaUploadTimeoutMs } from "./media-upload-tracker.js";

const X_HOME_URL = "https://x.com/home";
const X_LOGIN_URL = "https://x.com/i/flow/login";

function getLoginHoldMs() {
  return Number(process.env.X_LOGIN_HOLD_MS ?? 15000);
}

function getPostHoldMs() {
  return Number(process.env.X_POST_HOLD_MS ?? 1000);
}

async function firstVisible(locators: Locator[]) {
  for (const locator of locators) {
    const count = await locator.count().catch(() => 0);

    for (let index = 0; index < Math.min(count, 8); index += 1) {
      const candidate = locator.nth(index);

      try {
        if (await candidate.isVisible()) return candidate;
      } catch {
        // Try the next candidate.
      }
    }
  }

  return null;
}

async function waitForVisible(locators: Locator[], timeout = 30000) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    const visible = await firstVisible(locators);
    if (visible) return visible;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return null;
}

async function clickIfVisible(locator: Locator, timeout = 1500) {
  try {
    await locator.first().click({ timeout });
    return true;
  } catch {
    return false;
  }
}

async function dismissCookiePrompt(page: Page) {
  const buttons = [
    page.getByRole("button", { name: /Accept all cookies/i }),
    page.getByRole("button", { name: /Refuse non-essential cookies/i }),
    page.getByRole("button", { name: /^Accept$/i }),
  ];

  for (const button of buttons) {
    if (await clickIfVisible(button)) {
      await page.waitForTimeout(500);
      return;
    }
  }
}

export async function dismissXInterruptions(page: Page) {
  // X can stack its terms notice on top of a Premium offer. Dismiss the
  // acknowledgement first, then the offer, without closing the post editor.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const acknowledgement = await firstVisible([
      page.getByRole("button", { name: /^Got it$/i }),
    ]);
    if (acknowledgement && await clickIfVisible(acknowledgement)) {
      console.log("Dismissed X informational notice.");
      await page.waitForTimeout(250);
      continue;
    }

    const offers = page.locator('[role="dialog"]')
      .filter({ hasText: /premium|subscription|updates to our terms of service|first 2 months/i })
      .filter({ hasNot: page.locator('[data-testid="tweetTextarea_0"], input[type="password"]') });
    const close = await firstVisible([
      offers.getByRole("button", { name: /^(Close|Dismiss|Not now|Maybe later)$/i }),
      offers.locator('[data-testid="app-bar-close"]'),
      ...(/\/i\/(?:premium_sign_up|verified-choose|verified-get-verified)/i.test(page.url())
        ? [page.getByRole("button", { name: /^(Close|Dismiss)$/i }), page.locator('[data-testid="app-bar-close"]')]
        : []),
    ]);
    if (!close || !await clickIfVisible(close)) return;
    console.log("Dismissed X Premium offer.");
    await page.waitForTimeout(250);
  }
}

async function isLoggedIn(page: Page) {
  if (/\/i\/flow\/login|\/login(?:\?|$)|account\/access/i.test(page.url())) return false;

  // X's public shell can expose Home/Post navigation even while signed out.
  // Require the protected login cookie as well as authenticated UI so a
  // scheduled post cannot inherit a false-positive manual login.
  const cookies = await page.context().cookies(["https://x.com", "https://twitter.com"]).catch(() => []);
  if (!cookies.some(cookie => cookie.name === "auth_token")) return false;

  const signals = [
    page.locator('[data-testid="SideNav_AccountSwitcher_Button"]'),
    page.locator('[data-testid="AppTabBar_Home_Link"]'),
    page.locator('[data-testid="SideNav_NewTweet_Button"]'),
    page.locator('a[href="/compose/post"]'),
    page.locator('a[href="/home"][role="link"]'),
  ];

  return Boolean(await firstVisible(signals));
}

function identifierFields(page: Page) {
  return [
    page.locator('input[name="username_or_email"]'),
    page.locator('input[autocomplete^="username"]'),
    page.locator('input[name="text"]'),
    page.locator('[data-testid="ocfEnterTextTextInput"]'),
  ];
}

function passwordFields(page: Page) {
  return [
    page.locator('input[name="password"]'),
    page.locator('input[autocomplete="current-password"]'),
    page.locator('input[type="password"]'),
  ];
}

async function loginFormIsVisible(page: Page) {
  return Boolean(await firstVisible([...identifierFields(page), ...passwordFields(page)]));
}

async function isManualVerificationVisible(page: Page, url: string) {
  if (/account\/access|challenge|captcha|verification|two_factor|arkose/i.test(url)) return true;

  const signal = await firstVisible([
    page.getByText(/Authenticate your account/i),
    page.getByText(/Verify your identity/i),
    page.getByText(/Enter your verification code/i),
    page.getByText(/Check your email/i),
    page.getByText(/two-factor authentication/i),
    page.getByText(/unusual login activity/i),
    page.locator('iframe[src*="arkoselabs" i]'),
    page.locator('iframe[title*="captcha" i]'),
  ]);

  return Boolean(signal);
}

async function getLoginError(page: Page) {
  const candidates = [
    page.locator('[data-testid="toast"]'),
    page.locator('[role="alert"]'),
    page.getByText(/Wrong password/i),
    page.getByText(/Could not log you in/i),
    page.getByText(/temporarily limited your login/i),
    page.getByText(/We cannot currently register this phone number/i),
    page.getByText(/Try again later/i),
  ];

  for (const locator of candidates) {
    const visible = await firstVisible([locator]);
    const text = (await visible?.textContent())?.replace(/\s+/g, " ").trim();

    if (
      text &&
      /wrong|incorrect|could not log|temporarily limited|try again later|cannot currently|suspended|locked/i.test(text)
    ) {
      return text;
    }
  }

  return null;
}

export async function openPostComposer(page: Page) {
  console.log("Opening X post composer...");
  await dismissXInterruptions(page);
  const composeButton = await waitForVisible([
    page.locator('[data-testid="SideNav_NewTweet_Button"]'),
    page.locator('a[href="/compose/post"]'),
    page.getByRole("link", { name: /^Post$/i }),
    page.getByRole("button", { name: /^Post$/i }),
  ], 15000);

  if (!composeButton) throw new Error("Could not find the X Post button.");

  await composeButton.scrollIntoViewIfNeeded().catch(() => undefined);
  await composeButton.click({ timeout: 10000 });

  const editor = await waitForVisible([
    page.locator('[role="dialog"] [data-testid="tweetTextarea_0"]'),
    page.locator('[data-testid="tweetTextarea_0"]'),
    page.getByRole("textbox", { name: /Post text|What's happening/i }),
  ], 15000);

  if (!editor) throw new Error("X post composer did not open.");
  console.log("X post composer opened.");
}

async function getPostComposer(page: Page) {
  const dialog = await waitForVisible([
    page.locator('[role="dialog"]').filter({ has: page.locator('[data-testid="tweetTextarea_0"]') }),
    page.locator('[role="dialog"]').filter({ has: page.getByRole("textbox", { name: /Post text|What's happening/i }) }),
  ], 4000);
  if (dialog) return dialog;

  const editor = await waitForVisible([
    page.locator('[data-testid="tweetTextarea_0"]'),
    page.getByRole("textbox", { name: /Post text|What's happening/i }),
    page.locator('[contenteditable="true"][role="textbox"]'),
  ], 11000);
  if (!editor) return null;

  const editorDialog = editor.locator("xpath=ancestor::*[@role='dialog'][1]");
  if (await editorDialog.isVisible().catch(() => false)) return editorDialog;
  return page.locator("body");
}

function xMediaPreviewLocators(page: Page, composer: Locator) {
  // X can render the textarea in a nested dialog while mounting the media
  // preview in a wider modal container. Search both scopes, prioritizing the
  // page-level, composer-specific controls that are present in the current UI.
  return [
    page.locator('[role="dialog"] [data-testid="attachments"]'),
    page.locator('[role="dialog"] [data-testid="media"]'),
    page.locator('[role="dialog"] [data-testid^="removeMedia"]'),
    page.locator('[role="dialog"] button[aria-label*="Remove media" i]'),
    page.locator('[role="dialog"] img[src^="blob:"], [role="dialog"] video[src^="blob:"]'),
    page.locator('[data-testid="attachments"]'),
    page.locator('[data-testid="media"]'),
    page.locator('[data-testid^="removeMedia"]'),
    page.locator('button[aria-label*="Remove media" i]'),
    page.locator('img[src^="blob:"], video[src^="blob:"]'),
    composer.locator('[data-testid="attachments"]'),
    composer.locator('[data-testid="media"]'),
    composer.locator('[data-testid^="removeMedia"]'),
    composer.locator('button[aria-label*="Remove media" i]'),
    composer.locator('img[src^="blob:"], video[src^="blob:"]'),
  ];
}

/** A bigger file gets longer to upload; the wait still ends the moment X is ready. */
function xUploadTimeoutMs(sizeBytes: number) {
  const configured = Number(process.env.X_UPLOAD_TIMEOUT_MS);
  return configured > 0 ? configured : mediaUploadTimeoutMs(sizeBytes);
}

async function attachXMedia(page: Page, filePath: string, sizeBytes = 0) {
  console.log("Uploading X media...");
  const composer = await getPostComposer(page);
  if (!composer) throw new Error("Could not find the X post composer for media upload.");

  const inputs = composer.locator('input[type="file"]');
  let fileInput = inputs.last();

  if ((await inputs.count()) === 0) {
    const pageInputs = page.locator('input[type="file"][data-testid="fileInput"], input[type="file"]');
    if ((await pageInputs.count()) === 0) throw new Error("Could not find the X media upload input.");
    fileInput = pageInputs.last();
  }

  await setLocalInputFile(page, fileInput, filePath);
  console.log("X media selected; waiting for it to become ready...");

  await waitForXMediaReady(page, composer, sizeBytes);
}

async function xMediaIsReady(page: Page, composer: Locator) {
  const preview = await firstVisible(xMediaPreviewLocators(page, composer));
  if (!preview) return false;
  const attachments = await firstVisible([
    page.locator('[role="dialog"] [data-testid="attachments"]'),
    composer.locator('[data-testid="attachments"]'),
    page.locator('[data-testid="attachments"]'),
  ]);
  const text = (await attachments?.textContent()) || "";
  const uploading = /\buploading\b|\bprocessing\b/i.test(text)
    || await attachments?.getAttribute("aria-busy") === "true";
  return hasReadyXMedia(true, true, uploading);
}

export async function waitForXMediaReady(page: Page, composer: Locator, sizeBytes = 0) {
  const deadline = Date.now() + xUploadTimeoutMs(sizeBytes);
  let stablePreviewChecks = 0;
  while (Date.now() < deadline) {
    await dismissXInterruptions(page);
    const uploadError = await firstVisible([
      page.locator('[data-testid="toast"]').filter({ hasText: /failed|error|unsupported|could not upload/i }),
      page.locator('[role="alert"]').filter({ hasText: /failed|error|unsupported|could not upload/i }),
    ]);
    const uploadErrorText = (await uploadError?.textContent())?.replace(/\s+/g, " ").trim();
    if (uploadErrorText) throw new Error(`X media upload error: ${uploadErrorText}`);

    // A video preview appears while the bytes are still uploading. Wait for
    // the attachment's Uploading/Processing status to clear before posting.
    // Global progress bars also exist after completion, so do not use them.
    if (await xMediaIsReady(page, composer)) {
      stablePreviewChecks += 1;
      if (stablePreviewChecks >= 2) {
        console.log("X media preview is attached and ready.");
        return;
      }
    } else {
      stablePreviewChecks = 0;
    }
    await page.waitForTimeout(750);
  }

  throw new Error("X media did not finish uploading and processing; Companion did not submit the post.");
}

export function hasReadyXMedia(fileSelectionCompleted: boolean, previewVisible: boolean, uploading = false) {
  return fileSelectionCompleted && previewVisible && !uploading;
}

async function fillXCaption(page: Page, caption: string) {
  console.log("Entering X caption...");
  await dismissXInterruptions(page);
  const composer = await getPostComposer(page);
  if (!composer) throw new Error("Could not find the X post composer for caption entry.");

  const editor = await firstVisible([
    composer.locator('[data-testid="tweetTextarea_0"]'),
    composer.getByRole("textbox", { name: /Post text|What's happening/i }),
    composer.locator('[contenteditable="true"][role="textbox"]'),
  ]);

  if (!editor) throw new Error("Could not find the X What's happening field.");

  await editor.scrollIntoViewIfNeeded().catch(() => undefined);
  await editor.click({ timeout: 10000 });
  await editor.fill(caption);

  const enteredText = (await editor.innerText().catch(() => "")).trim();
  if (!enteredText) throw new Error("The X caption was not entered into the composer.");
  console.log("X caption entered.");
}

/** X's #hashtag / @mention suggestions: their invisible backdrop covers the Post button. */
async function closeXSuggestions(page: Page) {
  const suggestions = await firstVisible([
    page.locator('[data-testid="typeaheadDropdown"]'),
    page.locator('[role="dialog"] [role="listbox"]'),
    page.locator('[role="listbox"][id^="typeaheadDropdown"]'),
  ]);
  // Escape closes only the suggestions; without them it would offer to discard the post.
  if (!suggestions) return false;
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  return true;
}

/** True once the composer has gone (X closes it as soon as the post is submitted). */
async function xComposerClosed(page: Page, composer: Locator, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await composer.isVisible().catch(() => false))) return true;
    await page.waitForTimeout(250);
  }
  return false;
}

/**
 * Submits the post once: a normal click; if something on the page still
 * covers the button, X's own shortcut (Ctrl+Enter in the composer); and only
 * if the composer is still open after that, a direct click on the button.
 */
export async function submitXPost(page: Page, composer: Locator, postButton: Locator) {
  await closeXSuggestions(page);
  try {
    await postButton.click({ timeout: 4000 });
    return "click";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/intercepts pointer events|Timeout/i.test(message)) throw error;
    console.log("Something covered the X Post button; using X's Ctrl+Enter shortcut.");
  }
  await closeXSuggestions(page);
  const editor = await firstVisible([composer.locator('[data-testid="tweetTextarea_0"]'), composer.locator('[contenteditable="true"][role="textbox"]')]);
  if (editor) {
    await editor.focus().catch(() => undefined);
    await page.keyboard.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
    if (await xComposerClosed(page, composer, 4000)) return "shortcut";
  }
  if (await postButton.isVisible().catch(() => false) && await postButton.isEnabled().catch(() => false)) {
    console.log("Clicking the X Post button directly.");
    await postButton.evaluate((button) => (button as HTMLElement).click());
    return "direct";
  }
  return "shortcut";
}

export async function clickXPostWhenReady(page: Page, requireMedia: boolean, onSubmitted?: () => Promise<void> | void, sizeBytes = 0) {
  const composer = await getPostComposer(page);
  if (!composer) throw new Error("Could not find the X post composer before publishing.");

  const deadline = Date.now() + xUploadTimeoutMs(sizeBytes);

  while (Date.now() < deadline) {
    await dismissXInterruptions(page);
    const postButton = await firstVisible([
      page.locator('[role="dialog"] [data-testid="tweetButton"]'),
      page.locator('[role="dialog"] [data-testid="tweetButtonInline"]'),
      composer.locator('[data-testid="tweetButton"]'),
      composer.locator('[data-testid="tweetButtonInline"]'),
      composer.getByRole("button", { name: /^Post$/i }),
      page.locator('[data-testid="tweetButton"]'),
      page.locator('[data-testid="tweetButtonInline"]'),
    ]);
    const mediaReady = !requireMedia || await xMediaIsReady(page, composer);

    if (postButton && mediaReady && await postButton.isEnabled().catch(() => false)) {
      console.log("Clicking X Post button...");
      await submitXPost(page, composer, postButton);
      await onSubmitted?.();
      return composer;
    }

    const error = await firstVisible([
      page.locator('[data-testid="toast"]').filter({ hasText: /failed|error|try again|unsupported/i }),
      page.locator('[role="alert"]').filter({ hasText: /failed|error|try again|unsupported/i }),
    ]);
    const errorText = (await error?.textContent())?.replace(/\s+/g, " ").trim();
    if (errorText) throw new Error(`X media upload error: ${errorText}`);

    await page.waitForTimeout(1000);
  }

  throw new Error("X Post button did not become enabled while the media was uploading.");
}

export function xAcceptedPostId(body: unknown) {
  const value = body as { errors?: unknown[]; data?: { create_tweet?: { tweet_results?: { result?: { rest_id?: string; tweet?: { rest_id?: string } } } } } } | null;
  if (!value || value.errors?.length) return null;
  const result = value.data?.create_tweet?.tweet_results?.result;
  const postId = result?.rest_id || result?.tweet?.rest_id;
  return typeof postId === "string" && /^\d+$/.test(postId) ? postId : null;
}

/** X's own reason for refusing a post, unless it is an account limit that must pause the account. */
export function xRefusalMessage(body: unknown) {
  const errors = (body as { errors?: Array<{ message?: unknown }> } | null)?.errors;
  const message = String(errors?.[0]?.message || "").replace(/^[A-Za-z]+:\s*/, "").trim();
  if (!message || /rate limit|too many|automated|spam|suspend|locked|restricted/i.test(message)) return null;
  return message;
}

export function observeXPostAcceptance(page: Page) {
  const evidence = { postId: null as string | null, refusal: null as string | null };
  let active = true;
  const responseReceived = async (response: Response) => {
    if (response.request().method() !== "POST" || !/\/CreateTweet(?:\?|$)/.test(response.url()) || !response.ok()) return;
    const body = await response.json().catch(() => null);
    const postId = xAcceptedPostId(body);
    if (active && postId) evidence.postId = postId;
    if (active && !postId) evidence.refusal = xRefusalMessage(body);
  };
  page.on("response", responseReceived);
  return { evidence, dispose: () => { active = false; page.off("response", responseReceived); } };
}

async function waitForXPostComplete(page: Page, evidence: { postId: string | null; refusal?: string | null }) {
  console.log("Waiting for X to confirm the post...");
  const deadline = Date.now() + 90000;

  while (Date.now() < deadline) {
    await dismissXInterruptions(page);
    const success = await firstVisible([
      page.locator('[data-testid="toast"]').filter({ hasText: /post was sent|post sent|successfully posted/i }),
      page.getByText(/Your post was sent/i),
    ]);

    // Closing the composer can also open a provider notice. Only a returned
    // post ID or X's explicit sent message confirms delivery.
    if (evidence.postId || success) {
      console.log("X post published.");
      return;
    }
    if (evidence.refusal) throw new PlatformRefusedError(`X refused this post: ${evidence.refusal} Nothing was published.`);

    const error = await firstVisible([
      page.locator('[data-testid="toast"]').filter({ hasText: /failed|error|try again|not sent/i }),
      page.locator('[role="alert"]').filter({ hasText: /failed|error|try again|not sent/i }),
    ]);
    const errorText = (await error?.textContent())?.replace(/\s+/g, " ").trim();
    if (errorText) throw new Error(`X post error: ${errorText}`);

    await page.waitForTimeout(500);
  }

  throw new Error("X did not confirm the post within 90 seconds.");
}

async function waitForLoginResult(page: Page, allowManualLoginFromStart: boolean, ignoreLoginErrors = false, embeddedLogin = false) {
  await waitForLoginWithManualFallback({
    page,
    platform: "X",
    normalTimeoutMs: 90000,
    pollMs: 500,
    isLoggedIn: () => isLoggedIn(page),
    isManualVerificationVisible: (url) => isManualVerificationVisible(page, url),
    isLoginFormVisible: () => loginFormIsVisible(page),
    getLoginError: () => getLoginError(page),
    beforeCheck: async () => { await dismissXInterruptions(page); await dismissCookiePrompt(page); },
    allowManualLoginFromStart,
    ignoreLoginErrors,
    embeddedLogin,
  });
}

export async function loginToX(page: Page, _upload?: PlatformUpload, holdAfterLogin = true, accountLogin?: AccountLogin) {
  const savedSessionOnly = Boolean(accountLogin?.useSavedSessionOnly);
  const manualLoginOnly = !savedSessionOnly;

  console.log("Navigating to X...");
  await page.goto(X_HOME_URL, { timeout: 60000, waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  await dismissXInterruptions(page);
  await dismissCookiePrompt(page);

  if (await isLoggedIn(page)) {
    console.log("X session already active.");
  } else if (savedSessionOnly) {
    await waitForSavedSessionVerification({
      page,
      platform: "X",
      isLoggedIn: () => isLoggedIn(page),
      beforeCheck: async () => { await dismissXInterruptions(page); await dismissCookiePrompt(page); },
    });
  } else {
    await page.goto(X_LOGIN_URL, { timeout: 60000, waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
    await dismissCookiePrompt(page);

    console.log("Complete the full X login manually in the visible browser; Companion will save the session after the account opens.");
    await waitForLoginResult(page, true, Boolean(accountLogin?.ignoreLoginErrors), Boolean(accountLogin?.embeddedLogin));
  }

  if (!/x\.com\/home/i.test(page.url())) {
    await page.goto(X_HOME_URL, { timeout: 60000, waitUntil: "domcontentloaded" });
    await waitForLoginResult(page, manualLoginOnly, Boolean(accountLogin?.ignoreLoginErrors), Boolean(accountLogin?.embeddedLogin));
  }

  if (holdAfterLogin) {
    const holdTime = getLoginHoldMs();
    console.log(`X login ready. Holding for ${holdTime / 1000} seconds...`);
    await page.waitForTimeout(holdTime);
  } else {
    console.log("X login ready.");
  }

  return { success: true };
}

export async function postToX(page: Page, upload: PlatformUpload, accountLogin?: AccountLogin) {
  const isTextOnly = upload.postFormat === "text" || upload.mimeType === "text/plain" || !upload.fileName;
  const filePath = isTextOnly ? "" : publishingUploadFilePath(upload.fileName);
  if (!isTextOnly && !fs.existsSync(filePath)) throw new Error(`X upload file not found: ${filePath}`);

  const caption = upload.caption?.trim();
  if (!caption) throw new Error("X caption is required.");

  await loginToX(page, upload, false, accountLogin);
  await openPostComposer(page);
  if (!isTextOnly) await attachXMedia(page, filePath, upload.size);
  await fillXCaption(page, caption);
  const acceptance = observeXPostAcceptance(page);
  try {
    await clickXPostWhenReady(page, !isTextOnly, accountLogin?.onFinalActionSubmitted, upload.size);
    await waitForXPostComplete(page, acceptance.evidence);
  } finally { acceptance.dispose(); }

  const holdTime = getPostHoldMs();
  console.log(`X post complete. Holding for ${holdTime / 1000} seconds...`);
  await page.waitForTimeout(holdTime);

  return { success: true };
}
