import type { Locator, Page } from "playwright-core";
import type { PlatformUpload } from "../../../shared/schema.js";
import { waitForLoginWithManualFallback, waitForSavedSessionVerification, type AccountLogin } from "./manual-login.js";
import path from "path";
import fs from "fs";
import { publishingUploadFilePath } from "../../runtime-paths.js";
import { requireYouTubeOptions } from "../../../shared/youtube-options.js";
import { selectYouTubeOption, youtubeFinalAction } from "./youtube-options.js";
import type { YouTubeOptions } from "../../../shared/schema.js";
import { setLocalFileChooserFile, setLocalInputFile } from "./local-file-input.js";
import { PlatformRefusedError } from "../publishing-errors.js";
import { isYouTubeMediaUpload, trackMediaUpload, waitForMediaUploadFinished } from "./media-upload-tracker.js";
import { mp4DurationSeconds } from "../video-duration.js";
import {
  prepareYouTubeCommunityMedia,
  youtubeCommunityImagePreviewTimeout,
} from "./youtube-community-media.js";

const YOUTUBE_HOME_URL = "https://www.youtube.com/";
const YOUTUBE_UPLOAD_URL = "https://www.youtube.com/upload";

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function imageMimeType(filePath: string) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".webp") return "image/webp";
  if (extension === ".gif") return "image/gif";
  return "image/png";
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
        if (await candidate.isVisible()) return candidate;
      } catch {
        // Try the next matching element.
      }
    }
  }

  return null;
}

async function waitForVisible(locators: Locator[], timeout = 30000) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    const locator = await firstVisible(locators);
    if (locator) return locator;
    await new Promise(resolve => setTimeout(resolve, 250));
  }

  return null;
}

async function dismissChromeSignInPrompt(page: Page) {
  console.log("Checking for Chrome sign-in popup...");

  const dismissers = [
    page.getByText("Use Chrome without an account", { exact: true }),
    page.getByRole("button", { name: /Use Chrome without an account/i }),
    page.getByRole("button", { name: /Continue as/i }),
    page.getByText(/Continue as/i),
    page.getByRole("button", { name: /Not now/i }),
  ];

  for (const dismisser of dismissers) {
    if (await clickIfVisible(dismisser)) {
      await page.waitForTimeout(750);
      console.log("Closed Chrome sign-in popup.");
      return;
    }
  }

  // The Chrome "Make Chrome your own" prompt is browser UI, not normal page
  // DOM. Escape closes it when Chrome gives that bubble focus.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
    } catch {
      // Ignore; this is only a best-effort cleanup.
    }
  }
}

async function fillEditable(page: Page, locator: Locator, text: string) {
  await locator.click({ force: true });
  await page.waitForTimeout(300);
  await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await page.keyboard.press("Backspace");
  await page.keyboard.insertText(text);
}

async function scrollUploadDialogDown(page: Page) {
  await page.evaluate(() => {
    const isElementVisible = (element: HTMLElement) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
    };

    const collectScrollableElements = (root: Document | ShadowRoot | Element): HTMLElement[] => {
      const elements: HTMLElement[] = [];
      const rootElement = root instanceof HTMLElement ? root : null;
      const candidates = [
        ...(rootElement ? [rootElement] : []),
        ...Array.from(root.querySelectorAll<HTMLElement>("*")),
      ];

      for (const element of candidates) {
        if (element.shadowRoot) {
          elements.push(...collectScrollableElements(element.shadowRoot));
        }

        const style = window.getComputedStyle(element);
        const canScroll = element.scrollHeight > element.clientHeight + 40;
        const overflowAllowsScroll = /auto|scroll|overlay/i.test(style.overflowY);

        if (canScroll && (overflowAllowsScroll || element.id === "scrollable-content") && isElementVisible(element)) {
          elements.push(element);
        }
      }

      return elements;
    };

    const dialog =
      document.querySelector("ytcp-uploads-dialog") ??
      document.querySelector("tp-yt-paper-dialog") ??
      document.body;
    const scrollable = collectScrollableElements(dialog)
      .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0];

    if (scrollable) {
      scrollable.scrollTop = Math.min(scrollable.scrollTop + 900, scrollable.scrollHeight);
      return;
    }

    window.scrollBy(0, 900);
  });

  await page.waitForTimeout(700);
}

async function scrollUploadDialogToTop(page: Page) {
  const dialog = page.locator("ytcp-uploads-dialog").first();
  const box = await dialog.boundingBox();

  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -2000);
  }

  try {
    await page.keyboard.press("Home");
  } catch {
    // The mouse wheel above is enough when the dialog does not have keyboard focus.
  }

  await page.waitForTimeout(700);
}


async function waitForVideoPreview(page: Page) {
  console.log("Waiting for uploaded video preview/link...");

  try {
    await page.getByText(/Video link/i).first().waitFor({ state: "visible", timeout: 120000 });
    console.log("Video link label is visible.");
    return;
  } catch {
    // Fall back to the actual YouTube link if the label text changes.
  }

  try {
    await page.locator('a[href*="youtu.be"], a[href*="youtube.com/watch"]').first().waitFor({
      state: "visible",
      timeout: 30000,
    });
    console.log("Video link is visible.");
    return;
  } catch {
    throw new Error("Uploaded video preview/link did not appear.");
  }
}

async function waitForUploadDialogText(page: Page, text: RegExp, screenName: string) {
  await page.locator("ytcp-uploads-dialog").getByText(text).first().waitFor({
    state: "visible",
    timeout: 60000,
  });
  console.log(`${screenName} page is visible.`);
}

async function clickDialogButtonWhenReady(
  page: Page,
  labels: string[],
  actionName: string,
  onClicked?: () => Promise<void> | void,
) {
  const labelMatcher = new RegExp(`^\\s*(?:${labels.map(escapeRegExp).join("|")})\\s*$`, "i");
  const button = page.locator("ytcp-uploads-dialog ytcp-button").filter({ hasText: labelMatcher }).last();

  await button.waitFor({ state: "visible", timeout: 60000 });
  await page.waitForFunction((buttonLabels: string[]) => {
    const normalizedLabels = buttonLabels.map((label) => label.toLowerCase());
    const buttons = Array.from(document.querySelectorAll<HTMLElement>("ytcp-uploads-dialog ytcp-button, ytcp-button"));

    return buttons.some((candidate) => {
      const label = candidate.textContent?.trim().toLowerCase();
      if (!label || !normalizedLabels.includes(label)) return false;

      const rect = candidate.getBoundingClientRect();
      const style = window.getComputedStyle(candidate);
      const ariaDisabled = candidate.getAttribute("aria-disabled") === "true";
      const disabled = candidate.hasAttribute("disabled");

      return (
        !ariaDisabled &&
        !disabled &&
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden"
      );
    });
  }, labels, { timeout: 60000 });

  console.log(`Clicking ${actionName}...`);
  await button.click({ timeout: 30000 });
  await onClicked?.();
  await page.waitForTimeout(1800);
}

async function clickNextWhenReady(page: Page) {
  await clickDialogButtonWhenReady(page, ["Next"], "Next");
}


export const YOUTUBE_PUBLISH_CONFIRMATION_TEXT = /Video (?:published|saved|processing)|Your video has been published|Processing will begin shortly/i;
export const YOUTUBE_VIDEO_PROCESSING_DIALOG_TEXT = /\bVideo processing\b/i;
export const YOUTUBE_VIDEO_REJECTION_TEXT = /Upload failed|Checks failed|Daily upload limit|Processing abandoned|Could not save video/i;
export const YOUTUBE_VIDEO_UPLOAD_ACTIVE_TEXT = /Video uploading|still uploading|Uploading\s+(?:\d{1,3}(?:\.\d+)?%|video)|Upload in progress|Keep this browser tab open until uploading completes/i;
export const YOUTUBE_VIDEO_UPLOAD_COMPLETE_TEXT = /Uploading\s+100(?:\.0+)?\s*%|Upload complete(?:d)?|Finished uploading|Video uploaded/i;
const YOUTUBE_UPLOAD_COMPLETE_STABLE_MS = 2_000;

export function youtubeVideoUploadPercent(text: string) {
  const match = text.match(/Uploading\s+(\d{1,3}(?:\.\d+)?)\s*%/i);
  if (!match) return null;
  const percent = Number(match[1]);
  return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : null;
}

export function youtubeVideoDialogState(text: string) {
  if (YOUTUBE_VIDEO_REJECTION_TEXT.test(text)) return "rejected" as const;
  if (YOUTUBE_VIDEO_UPLOAD_COMPLETE_TEXT.test(text)) return "uploaded" as const;
  // The active-upload dialog can also mention that processing will happen
  // later. Uploading must therefore win over any broader confirmation copy.
  if (YOUTUBE_VIDEO_UPLOAD_ACTIVE_TEXT.test(text)) return "uploading" as const;
  if (YOUTUBE_PUBLISH_CONFIRMATION_TEXT.test(text)) return "confirmed" as const;
  return "unknown" as const;
}

export function youtubeVideoUploadCanFinish(
  state: ReturnType<typeof youtubeVideoDialogState>,
  completionStateStableMs: number,
) {
  // Both states are post-upload evidence on the active Studio surface. The
  // classifier checks active uploading text first, so a dialog that still
  // says to keep the tab open can never finish through this path.
  return (state === "uploaded" || state === "confirmed")
    && completionStateStableMs >= YOUTUBE_UPLOAD_COMPLETE_STABLE_MS;
}

export function youtubeVideoCompletionTimeout(sizeBytes: number) {
  const configured = Number(process.env.YOUTUBE_VIDEO_UPLOAD_TIMEOUT_MS);
  if (Number.isFinite(configured) && configured >= 60_000) return configured;

  // Keep Studio alive long enough to send the file even on a slow upstream
  // connection. Server-side processing may continue after the bytes finish.
  const estimatedAtHalfMegabit = (Math.max(0, sizeBytes) * 8 * 1000) / 500_000;
  return Math.max(15 * 60_000, Math.min(2 * 60 * 60_000, estimatedAtHalfMegabit + 5 * 60_000));
}

async function currentYouTubeVideoRow(page: Page, title: string) {
  const normalizedTitle = title.trim().slice(0, 160);
  if (!normalizedTitle) return null;
  const titleMatcher = new RegExp(escapeRegExp(normalizedTitle), "i");
  return firstVisible([
    page.locator("ytcp-video-row").filter({ hasText: titleMatcher }),
    page.locator("#row-container").filter({ hasText: titleMatcher }),
  ]);
}

async function waitForPublishComplete(page: Page, videoTitle: string, sizeBytes: number) {
  console.log("Waiting for YouTube video upload to complete...");
  const timeout = youtubeVideoCompletionTimeout(sizeBytes);
  const deadline = Date.now() + timeout;
  let sawCurrentUploadProgress = false;
  let uploadCompleted = false;
  let completionStateStableAt: number | null = null;
  let lastProgress = "";
  let loggedProcessingHandoff = false;
  let confirmed: Locator | null = null;
  while (Date.now() < deadline) {
    const currentDialog = await firstVisible([
      page.locator('tp-yt-paper-dialog[aria-labelledby="uploads-still-processing-dialog-title"]'),
      page.locator("ytcp-video-share-dialog"),
      page.locator("ytcp-uploads-dialog"),
    ]);
    if (currentDialog) {
      const dialogText = (await currentDialog.textContent().catch(() => "")) || "";
      const dialogState = youtubeVideoDialogState(dialogText);
      if (dialogState === "rejected") {
        const detail = dialogText.match(YOUTUBE_VIDEO_REJECTION_TEXT)?.[0] || "YouTube did not finish the video upload.";
        throw new Error(`YouTube Studio needs review: ${detail} Check YouTube Studio before retrying.`);
      }
      if (YOUTUBE_VIDEO_PROCESSING_DIALOG_TEXT.test(dialogText)) {
        console.log("YouTube Video processing dialog is visible. Checking the upload and YouTube's result next.");
        return;
      }
      if (dialogState === "uploaded") {
        sawCurrentUploadProgress = true;
        if (!uploadCompleted) console.log("YouTube confirmed that the video upload is complete.");
        uploadCompleted = true;
        completionStateStableAt ??= Date.now();
        if (youtubeVideoUploadCanFinish(
          dialogState,
          Date.now() - completionStateStableAt,
        )) {
          confirmed = currentDialog;
          break;
        }
        await page.waitForTimeout(250);
        continue;
      }
      if (dialogState === "confirmed") {
        if (!loggedProcessingHandoff) {
          loggedProcessingHandoff = true;
          console.log("YouTube confirmed the video is processing. The upload has safely handed off to Studio.");
        }
        completionStateStableAt ??= Date.now();
        if (youtubeVideoUploadCanFinish(
          dialogState,
          Date.now() - completionStateStableAt,
        )) {
          confirmed = currentDialog;
          break;
        }
        await page.waitForTimeout(250);
        continue;
      }
      if (dialogState === "uploading") {
        completionStateStableAt = null;
        const uploadPercent = youtubeVideoUploadPercent(dialogText);
        const progress = uploadPercent === null ? "the video" : `Uploading ${uploadPercent}%`;
        sawCurrentUploadProgress = true;
        if (progress !== lastProgress) {
          lastProgress = progress;
          console.log(`YouTube video is still ${progress.toLowerCase()}. Keeping Studio open.`);
        }
      } else {
        completionStateStableAt = null;
      }
      await page.waitForTimeout(500);
      continue;
    }

    const rejectedToast = await waitForVisible([
      page.locator("ytcp-toast, tp-yt-paper-toast").filter({ hasText: YOUTUBE_VIDEO_REJECTION_TEXT }),
    ], 100);
    if (rejectedToast) {
      const detail = (await rejectedToast.textContent())?.trim() || "YouTube did not finish the video upload.";
      throw new Error(`YouTube Studio needs review: ${detail} Check YouTube Studio before retrying.`);
    }

    const confirmationToast = await waitForVisible([
      page.locator("ytcp-toast, tp-yt-paper-toast").filter({ hasText: YOUTUBE_PUBLISH_CONFIRMATION_TEXT }),
    ], 100);
    if (confirmationToast) {
      completionStateStableAt ??= Date.now();
      if (youtubeVideoUploadCanFinish(
        "confirmed",
        Date.now() - completionStateStableAt,
      )) {
        confirmed = confirmationToast;
        break;
      }
    }

    const currentRow = await currentYouTubeVideoRow(page, videoTitle);
    if (currentRow) {
      const rowText = (await currentRow.textContent().catch(() => "")) || "";
      const rowState = youtubeVideoDialogState(rowText);
      if (rowState === "rejected") {
        const detail = rowText.match(YOUTUBE_VIDEO_REJECTION_TEXT)?.[0] || "YouTube did not finish the video upload.";
        throw new Error(`YouTube Studio needs review: ${detail} Check YouTube Studio before retrying.`);
      }
      const uploadPercent = youtubeVideoUploadPercent(rowText);
      const progress = uploadPercent === null ? "" : `Uploading ${uploadPercent}%`;
      if (rowState === "uploading") {
        completionStateStableAt = null;
        sawCurrentUploadProgress = true;
        if (progress && progress !== lastProgress) {
          lastProgress = progress;
          console.log(`YouTube video is still ${progress.toLowerCase()}. Keeping Studio open.`);
        }
        await page.waitForTimeout(750);
        continue;
      }
      if (rowState === "uploaded") {
        sawCurrentUploadProgress = true;
        if (!uploadCompleted) console.log("YouTube confirmed that the video upload is complete.");
        uploadCompleted = true;
        completionStateStableAt ??= Date.now();
        if (youtubeVideoUploadCanFinish(
          rowState,
          Date.now() - completionStateStableAt,
        )) {
          console.log("YouTube upload is complete. Server-side processing can continue after the browser closes.");
          return;
        }
        await page.waitForTimeout(250);
        continue;
      }
      if (rowState === "confirmed") {
        if (!loggedProcessingHandoff) {
          loggedProcessingHandoff = true;
          console.log("YouTube confirmed the video is processing. The upload has safely handed off to Studio.");
        }
        completionStateStableAt ??= Date.now();
        if (youtubeVideoUploadCanFinish(
          rowState,
          Date.now() - completionStateStableAt,
        )) {
          console.log(uploadCompleted
            ? "YouTube upload is complete. Server-side processing can continue after the browser closes."
            : "YouTube processing is confirmed. Server-side processing can continue after the browser closes.");
          return;
        }
        await page.waitForTimeout(500);
        continue;
      }
      completionStateStableAt = null;
    }

    await page.waitForTimeout(500);
  }
  if (!confirmed) {
    const stage = uploadCompleted
      ? "the completed-upload confirmation did not remain stable"
      : sawCurrentUploadProgress
        ? "the video upload did not reach a stable completion or processing handoff"
        : "the current video upload could not be verified";
    throw new Error(`YouTube accepted Publish, but ${stage} within ${Math.round(timeout / 60_000)} minutes. Check YouTube Studio before retrying.`);
  }

  console.log("YouTube upload completion is visible. Closing the completed upload dialog...");

  const confirmationDialog = confirmed && await confirmed.isVisible().catch(() => false) ? confirmed : await firstVisible([
    page.locator("ytcp-video-share-dialog").filter({ hasText: YOUTUBE_PUBLISH_CONFIRMATION_TEXT }),
    page.locator("ytcp-uploads-dialog").filter({ hasText: YOUTUBE_PUBLISH_CONFIRMATION_TEXT }),
  ]);
  const closeButtons = confirmationDialog ? [
    confirmationDialog.getByRole("button", { name: /^Close$/i }).last(),
    confirmationDialog.locator('button:has-text("Close")').last(),
    confirmationDialog.locator('ytcp-button:has-text("Close")').last(),
    confirmationDialog.locator("#close-button").last(),
  ] : [];

  for (const closeButton of closeButtons) {
    if (await clickIfVisible(closeButton, 3000)) {
      await page.waitForTimeout(1500);
      console.log("Closed YouTube publish confirmation dialog.");
      console.log("Publish flow completed.");
      return;
    }
  }

  if (confirmationDialog) console.warn("YouTube publish was confirmed, but the confirmation dialog could not be closed automatically.");
  else console.log("YouTube publish was confirmed without an open dialog. Publish flow completed.");
}

/** "https://youtu.be/abc" or ".../watch?v=abc" -> "abc". */
export function youtubeVideoIdFromUrl(url: string) {
  return url.match(/(?:youtu\.be\/|[?&]v=|\/video\/|\/shorts\/)([A-Za-z0-9_-]{6,})/)?.[1] || "";
}

/** YouTube's verdict on one video in Studio's content list, in plain words (null when it isn't refused). */
export function youtubeVideoRefusal(rowText: string) {
  const text = rowText.replace(/\s+/g, " ");
  if (/video is too long/i.test(text)) {
    return "YouTube rejected this video because it is longer than 15 minutes and this channel isn't phone-verified. Nothing was published. Verify the channel at youtube.com/verify, delete the failed video in YouTube Studio, then post again.";
  }
  const reason = text.match(/Processing abandoned\.?\s*([^.]{0,80})/i);
  if (reason) return `YouTube stopped processing this video${reason[1].trim() ? `: ${reason[1].trim()}` : ""}. Nothing was published. Check the video in YouTube Studio.`;
  return null;
}

async function currentYouTubeVideoId(page: Page) {
  const link = await firstVisible([page.locator('ytcp-uploads-dialog a[href*="youtu.be"], ytcp-uploads-dialog a[href*="youtube.com/watch"], a[href*="youtu.be"]')]);
  return youtubeVideoIdFromUrl((await link?.getAttribute("href").catch(() => "")) || "");
}

/**
 * Publish only means YouTube took the request. Studio's content list then shows
 * whether YouTube kept the video, as with "Processing abandoned: Video is too long".
 */
async function assertYouTubeKeptVideo(page: Page, videoId: string, overFifteenMinutes: boolean) {
  const channelId = page.url().match(/\/channel\/(UC[\w-]+)/)?.[1];
  if (!videoId || !channelId) {
    console.warn("Couldn't identify the new video in YouTube Studio, so its final result wasn't checked.");
    return;
  }
  // Only long videos can be refused for their length, so only they get the longer watch.
  const checkMs = Number(process.env.YOUTUBE_RESULT_CHECK_MS ?? (overFifteenMinutes ? 120_000 : 10_000));
  const deadline = Date.now() + checkMs;
  console.log("Checking YouTube Studio's result for the new video...");
  while (Date.now() < deadline) {
    await page.goto(`https://studio.youtube.com/channel/${channelId}/videos/upload`, { waitUntil: "domcontentloaded" }).catch(() => undefined);
    const row = page.locator("ytcp-video-row").filter({ has: page.locator(`a[href*="/video/${videoId}/"]`) }).first();
    await row.waitFor({ state: "visible", timeout: 20_000 }).catch(() => undefined);
    const refusal = youtubeVideoRefusal((await row.textContent({ timeout: 2000 }).catch(() => "")) || "");
    if (refusal) throw new PlatformRefusedError(refusal);
    const visibility = ((await row.locator(".tablecell-visibility").first().textContent({ timeout: 1000 }).catch(() => "")) || "").trim();
    if (/\b(?:Public|Unlisted|Private|Scheduled)\b/i.test(visibility)) {
      console.log("YouTube Studio shows the video as published.");
      return;
    }
    await page.waitForTimeout(Math.min(15_000, Math.max(0, deadline - Date.now())));
  }
  console.log("YouTube hasn't reported a problem with the video.");
}

export async function openYouTubeCreateMenu(page: Page) {
  console.log("Opening YouTube Create menu...");
  await page.goto(YOUTUBE_HOME_URL, { timeout: 60000 });
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(2000);
  await dismissChromeSignInPrompt(page);

  const createButton = await waitForVisible([
    page.locator('button[aria-label*="Create"], button[title*="Create"]').first(),
    page.locator("yt-button-shape button").filter({ hasText: /^Create$/i }).first(),
    page.getByRole("button", { name: /^Create$/i }).first(),
    page.getByText(/^Create$/i).first(),
  ], 30000);

  if (!createButton) throw new Error("Could not find the YouTube Create button.");
  await createButton.click({ timeout: 10000 });
  await page.waitForTimeout(700);
}

async function clickCreateCommunityPost(page: Page) {
  console.log("Choosing Create post...");

  const createPost = await waitForVisible([
    page.getByRole("menuitem", { name: /Create post/i }).first(),
    page.locator("ytd-compact-link-renderer").filter({ hasText: /Create post/i }).first(),
    page.locator('[role="menuitem"]').filter({ hasText: /Create post/i }).first(),
    page.getByText(/^Create post$/i).first(),
  ], 20000);

  if (!createPost) throw new Error("Could not find Create post in the YouTube Create menu. Make sure Community posts are enabled for this channel.");
  await createPost.click({ timeout: 10000 });
  await page.waitForTimeout(1500);

  const composerReady = await waitForVisible([
    page.getByText(/Visibility:\s*Public/i).first(),
    page.getByText(/^Image$/i).first(),
    page.locator('[role="dialog"]').filter({ hasText: /Image poll|Text poll|Quiz|Video/i }).first(),
    page.locator("ytd-backstage-post-dialog-renderer").first(),
  ], 30000);

  if (!composerReady) throw new Error("YouTube Community post composer did not open.");
}

async function getCommunityComposer(page: Page) {
  const composer = await waitForVisible([
    page.locator("ytd-backstage-post-dialog-renderer").filter({ hasText: /Image poll|Text poll|Quiz|Video|Visibility|Post/i }).last(),
    page.locator('[role="dialog"]').filter({ hasText: /Image poll|Text poll|Quiz|Video|Visibility|Post/i }).last(),
    page.locator("tp-yt-paper-dialog").filter({ hasText: /Image poll|Text poll|Quiz|Video|Visibility|Post/i }).last(),
    page.locator("ytd-backstage-post-dialog-renderer").filter({ hasText: /^Image$/i }).last(),
  ], 30000);

  if (!composer) throw new Error("YouTube Community post composer is not visible.");
  return composer;
}

async function completeCommunityImageEditor(page: Page) {
  const editor = await firstVisible([
    page.locator("ytd-backstage-image-editor-renderer, ytd-backstage-image-dialog-renderer").last(),
    page.locator("[role='dialog']").filter({ hasText: /Crop|Edit (?:image|photo)|Adjust (?:image|photo)/i }).last(),
    page.locator("tp-yt-paper-dialog").filter({ hasText: /Crop|Edit (?:image|photo)|Adjust (?:image|photo)/i }).last(),
  ]);
  if (!editor) return false;

  const confirmation = await firstVisible([
    editor.getByRole("button", { name: /^(?:Done|Save|Apply)$/i }).last(),
    editor.locator("button, yt-button-shape button, tp-yt-paper-button, [role='button']")
      .filter({ hasText: /^\s*(?:Done|Save|Apply)\s*$/i }).last(),
  ]);
  if (!confirmation) return false;

  const disabled = await confirmation.evaluate((element) => Boolean(
    element.closest("[disabled], [aria-disabled='true']"),
  )).catch(() => true);
  if (disabled) return false;

  console.log("Confirming the YouTube Community image editor...");
  await confirmation.click({ timeout: 5000 });
  await page.waitForTimeout(1000);
  return true;
}

async function communityImagePreviewState(page: Page) {
  return page.evaluate(() => {
    const isVisible = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return rect.width > 0
        && rect.height > 0
        && style.display !== "none"
        && style.visibility !== "hidden";
    };
    const roots = Array.from(document.querySelectorAll<HTMLElement>(
      "ytd-backstage-post-dialog-renderer, [role='dialog'], tp-yt-paper-dialog",
    )).filter((root) => {
      const text = root.textContent ?? "";
      return isVisible(root) && (
        root.matches("ytd-backstage-post-dialog-renderer")
        || (/Visibility/i.test(text) && /Post/i.test(text))
        || Boolean(root.querySelector("#contenteditable-root, [contenteditable='true'], textarea"))
      );
    });

    for (const root of roots) {
      const rejection = Array.from(root.querySelectorAll<HTMLElement>(
        "[role='alert'], yt-formatted-string#message, #message, .message, [class*='error']",
      ))
        .filter(isVisible)
        .map((element) => element.textContent?.replace(/\s+/g, " ").trim() || "")
        .find((text) => /could(?:n't| not) upload|upload failed|file.{0,30}too (?:large|big)|unsupported.{0,30}(?:image|file)|invalid.{0,30}file|something went wrong/i.test(text));
      if (rejection) return { ready: false, rejection };

      const previewAction = Array.from(root.querySelectorAll<HTMLElement>(
        "button, yt-button-shape button, ytd-button-renderer, tp-yt-paper-button, [role='button']",
      )).some((element) => {
        const text = element.textContent?.replace(/\s+/g, " ").trim() || "";
        const label = element.getAttribute("aria-label") || "";
        const isPreviewAction = /^(?:Edit preview|Edit image|Edit photo|Remove image|Remove photo|Delete)$/i;
        return isVisible(element) && (isPreviewAction.test(text) || isPreviewAction.test(label));
      });
      if (previewAction) return { ready: true, rejection: "" };

      const renderedAttachment = Array.from(root.querySelectorAll<HTMLElement>(
        "ytd-backstage-image-renderer, ytd-backstage-image-preview-renderer, ytd-backstage-attachment-renderer, [class*='image-preview'], [id*='image-preview'], [aria-label*='Remove image' i], [aria-label*='Edit image' i]",
      )).some((element) => {
        const rect = element.getBoundingClientRect();
        return isVisible(element) && rect.width >= 90 && rect.height >= 90;
      });
      if (renderedAttachment) return { ready: true, rejection: "" };

      const renderedImage = Array.from(root.querySelectorAll<HTMLImageElement>("img")).some((image) => {
        const rect = image.getBoundingClientRect();
        const src = image.currentSrc || image.src || "";
        const looksLikePostImage = rect.width >= 90
          && rect.height >= 90
          && image.naturalWidth >= 40
          && image.naturalHeight >= 40;
        const looksLikeAvatar = /avatar|profile|yt3\.ggpht|s32-|s48-|s88-/i.test(src);
        return isVisible(image) && looksLikePostImage && !looksLikeAvatar;
      });
      if (renderedImage) return { ready: true, rejection: "" };

      const renderedBackground = Array.from(root.querySelectorAll<HTMLElement>("*"))
        .filter(isVisible)
        .some((element) => {
          const rect = element.getBoundingClientRect();
          const background = window.getComputedStyle(element).backgroundImage;
          return rect.width >= 90
            && rect.height >= 90
            && background !== "none"
            && /(?:blob:|data:image|googleusercontent|ggpht)/i.test(background);
        });
      if (renderedBackground) return { ready: true, rejection: "" };
    }
    return { ready: false, rejection: "" };
  });
}

async function waitForCommunityImagePreview(page: Page, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    await completeCommunityImageEditor(page);
    const state = await communityImagePreviewState(page);
    if (state.rejection) throw new Error(`YouTube rejected the Community image: ${state.rejection}`);
    if (state.ready) {
      console.log("YouTube Community image preview is visible.");
      return;
    }
    await page.waitForTimeout(500);
  }
  throw new Error("YouTube Community image preview did not appear after upload.");
}

async function clickCommunityBlankTextSpace(page: Page) {
  const composer = await getCommunityComposer(page);
  const box = await composer.boundingBox();
  if (!box) throw new Error("YouTube Community composer position was not available.");

  console.log("Clicking blank YouTube Community text area...");
  const textX = box.x + Math.min(120, box.width * 0.16);
  const textY = box.y + Math.max(78, Math.min(110, box.height * 0.38));
  await page.mouse.click(textX, textY);
  await page.waitForTimeout(600);
}

async function fillCommunityPostDescription(page: Page, description: string) {
  console.log("Filling YouTube Community post description...");

  await clickCommunityBlankTextSpace(page);
  const composer = await getCommunityComposer(page);
  const editor = await waitForVisible([
    composer.locator('[contenteditable="true"]').first(),
    composer.locator("#contenteditable-root").first(),
    composer.locator("[id*='contenteditable']").first(),
    composer.getByRole("textbox").first(),
    composer.locator("textarea").first(),
  ], 5000);

  if (editor) {
    await fillEditable(page, editor, description);
  } else {
    console.log("Typing description into active Community caret.");
    await page.keyboard.insertText(description);
  }
  await page.waitForTimeout(800);
}

async function clickVisibleCommunityImageControl(page: Page) {
  const composer = await getCommunityComposer(page);
  const controls = [
    composer.locator('button[aria-label="Add an image"]').filter({ visible: true }).last(),
    composer.locator("ytd-button-renderer#image-button button").filter({ visible: true }).last(),
    composer.locator("#image-button button").filter({ visible: true }).last(),
    composer.getByRole("button", { name: /^Image$/i }).filter({ visible: true }).last(),
  ];

  for (const control of controls) {
    if ((await control.count().catch(() => 0)) === 0) continue;
    try {
      // A long description pushes the attachment controls below the browser
      // viewport. Locator.click scrolls the composer before clicking, whereas
      // a raw mouse coordinate silently misses an off-screen Image button.
      await control.scrollIntoViewIfNeeded({ timeout: 5000 });
      console.log("Clicking YouTube Community Image control...");
      await control.click({ timeout: 5000 });
      await page.waitForTimeout(700);
      return true;
    } catch {
      // YouTube keeps hidden duplicate controls in the composer; try the next
      // concrete button before using the position fallback.
    }
  }

  return false;
}

async function setCommunityImageInputFiles(page: Page, composer: Locator, imagePath: string, previousInputCount: number) {
  const imageInputSelector = [
    'input[type="file"][accept*="image" i]',
    'input[type="file"][accept*=".png" i]',
    'input[type="file"][accept*=".jpg" i]',
    'input[type="file"][accept*=".jpeg" i]',
    'input[type="file"][accept*=".gif" i]',
    'input[type="file"][accept*=".webp" i]',
  ].join(", ");
  await page.waitForFunction(({ count, selector }) => (
    document.querySelectorAll('input[type="file"]').length > count
    || document.querySelectorAll(selector).length > 0
  ), { count: previousInputCount, selector: imageInputSelector }, { timeout: 5000 }).catch(() => undefined);

  const composerInputs = composer.locator(imageInputSelector);
  const pageInputs = page.locator(imageInputSelector);
  const composerCount = await composerInputs.count().catch(() => 0);
  const pageCount = await pageInputs.count().catch(() => 0);
  console.log(`YouTube Community image inputs available: composer=${composerCount}, page=${pageCount}`);

  if (composerCount > 0) {
    await setLocalInputFile(page, composerInputs.last(), imagePath);
    return true;
  }

  if (pageCount > 0) {
    await setLocalInputFile(page, pageInputs.last(), imagePath);
    return true;
  }

  return false;
}

async function dropCommunityImageOnComposer(page: Page, imagePath: string, previewTimeout: number) {
  console.log("Dropping image file directly onto YouTube Community composer...");
  const payload = {
    base64: fs.readFileSync(imagePath).toString("base64"),
    mime: imageMimeType(imagePath),
    name: path.basename(imagePath),
  };

  const dispatched = await page.evaluate(({ base64, mime, name }) => {
    const binary = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const file = new File([binary], name, { type: mime });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);

    const roots = Array.from(document.querySelectorAll<HTMLElement>(
      "ytd-backstage-post-dialog-renderer, [role='dialog'], tp-yt-paper-dialog",
    )).filter((root) => {
      const rect = root.getBoundingClientRect();
      const style = window.getComputedStyle(root);
      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
    });

    const target =
      roots[0]?.querySelector<HTMLElement>('[contenteditable="true"], [role="textbox"], textarea')
      ?? roots[0]
      ?? document.activeElement;

    if (!(target instanceof HTMLElement)) return false;

    for (const eventName of ["dragenter", "dragover", "drop"]) {
      const event = new DragEvent(eventName, {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });
      target.dispatchEvent(event);
    }

    return true;
  }, payload).catch(() => false);

  if (!dispatched) return false;

  await page.waitForTimeout(3000);
  try {
    await waitForCommunityImagePreview(page, previewTimeout);
    return true;
  } catch {
    return false;
  }
}

async function attachCommunityPostImage(page: Page, imagePath: string, previewTimeout: number) {
  console.log(`Adding image to YouTube Community post: ${imagePath} (${imageMimeType(imagePath)})`);

  const composer = await getCommunityComposer(page);

  const fileInputCountBefore = await page.locator('input[type="file"]').count().catch(() => 0);
  const fileChooserPromise = page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null);
  const box = await composer.boundingBox();
  if (!box) throw new Error("YouTube Community composer position was not available.");

  console.log("Opening YouTube Community image uploader, then setting uploaded file path...");
  const clickedImageControl = await clickVisibleCommunityImageControl(page);
  if (!clickedImageControl) {
    const imageSlotX = box.x + 74;
    const imageSlotY = box.y + Math.max(96, Math.min(166, box.height - 92));
    await page.mouse.click(imageSlotX, imageSlotY);
  }
  await page.waitForTimeout(700);

  const fileChooser = await fileChooserPromise;
  let attached = false;
  if (fileChooser) {
    console.log("Uploading YouTube Community image through native file chooser handle...");
    await setLocalFileChooserFile(fileChooser, imagePath);
    attached = true;
  } else {
    attached = await setCommunityImageInputFiles(page, composer, imagePath, fileInputCountBefore);
    if (!attached) {
      const retryChooserPromise = page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null);
      await clickVisibleCommunityImageControl(page);
      const retryChooser = await retryChooserPromise;

      if (retryChooser) {
        console.log("Uploading YouTube Community image through retry file chooser handle...");
        await setLocalFileChooserFile(retryChooser, imagePath);
        attached = true;
      } else {
        attached = await setCommunityImageInputFiles(page, composer, imagePath, fileInputCountBefore);
      }
    }
  }

  if (!attached) {
    if (!await dropCommunityImageOnComposer(page, imagePath, previewTimeout)) {
      throw new Error("YouTube Community image could not be attached by file input, file chooser, or drag/drop.");
    }
    return;
  }

  await page.waitForTimeout(2500);
  // A successful file assignment can take time to decode and upload. Do not
  // dispatch the same image again while YouTube is still processing it.
  await waitForCommunityImagePreview(page, previewTimeout);
}

async function clickCommunityPostWhenReady(
  page: Page,
  requireImagePreview = true,
  onSubmitted?: () => Promise<void> | void,
) {
  console.log("Clicking YouTube Community Post button...");
  if (requireImagePreview) await waitForCommunityImagePreview(page, 30000);
  const composer = await getCommunityComposer(page);

  await page.waitForFunction(() => {
    const roots = Array.from(document.querySelectorAll<HTMLElement>(
      "ytd-backstage-post-dialog-renderer, [role='dialog'], tp-yt-paper-dialog",
    )).filter((root) => {
      const text = root.textContent ?? "";
      const rect = root.getBoundingClientRect();
      const style = window.getComputedStyle(root);
      return /Image poll|Text poll|Quiz|Video|Visibility|Post/i.test(text)
        && rect.width > 0
        && rect.height > 0
        && style.display !== "none"
        && style.visibility !== "hidden";
    });

    return roots.some((root) => Array.from(root.querySelectorAll<HTMLElement>(
      "button, yt-button-shape button, ytd-button-renderer, tp-yt-paper-button, [role='button']",
    )).some((candidate) => {
        const text = candidate.textContent?.replace(/\s+/g, " ").trim();
        if (text !== "Post") return false;
        const rect = candidate.getBoundingClientRect();
        const style = window.getComputedStyle(candidate);
        const disabledAncestor = candidate.closest("[disabled], [aria-disabled='true']");
        return (
          !candidate.hasAttribute("disabled") &&
          candidate.getAttribute("aria-disabled") !== "true" &&
          !disabledAncestor &&
          rect.width > 0 &&
          rect.height > 0 &&
          style.display !== "none" &&
          style.visibility !== "hidden"
        );
      }));
  }, undefined, { timeout: 60000 });

  const postButtons = [
    composer.getByRole("button", { name: /^Post$/i }).last(),
    composer.locator("button").filter({ hasText: /^Post$/i }).last(),
    composer.locator("yt-button-shape button").filter({ hasText: /^Post$/i }).last(),
    composer.locator("ytd-button-renderer").filter({ hasText: /^Post$/i }).last(),
    composer.getByText(/^Post$/i).last(),
  ];

  for (const postButton of postButtons) {
    if (await clickIfVisible(postButton, 4000)) {
      await onSubmitted?.();
      return;
    }
  }

  const box = await composer.boundingBox();
  if (!box) throw new Error("YouTube Community Post button was ready but could not be clicked.");

  console.log("Clicking black Community Post button by mouse fallback...");
  await page.mouse.click(box.x + box.width - 86, box.y + box.height - 28);
  await onSubmitted?.();
}

/** YouTube answers a created Community post with a successful backstage/create_post request. */
export function isYouTubeCommunityPostResponse(method: string, url: string, status: number) {
  return method.toUpperCase() === "POST" && status >= 200 && status < 300 && /\/youtubei\/v1\/backstage\/create_post/i.test(url);
}

function watchYouTubeCommunityPost(page: Page) {
  return page.waitForResponse((response) => isYouTubeCommunityPostResponse(response.request().method(), response.url(), response.status()), { timeout: 60_000 })
    .then(() => true)
    .catch(() => false);
}

async function waitForCommunityPostComplete(page: Page, accepted: Promise<boolean>) {
  // Close as soon as YouTube confirms the post; without its answer, wait up to 20 seconds as before.
  console.log("Post clicked. Waiting for YouTube to confirm the Community post...");
  const confirmed = await Promise.race([accepted, page.waitForTimeout(20_000).then(() => false)]);
  console.log(confirmed ? "YouTube confirmed the Community post." : "YouTube did not send its confirmation; continuing.");

  const closeButtons = [
    page.getByRole("button", { name: /^Close$/i }).last(),
    page.getByRole("button", { name: /Dismiss/i }).last(),
    page.locator('button:has-text("Close")').last(),
    page.locator('yt-button-shape button:has-text("Close")').last(),
  ];

  for (const closeButton of closeButtons) {
    if (await clickIfVisible(closeButton, 1000)) {
      await page.waitForTimeout(500);
      console.log("Closed YouTube Community confirmation.");
      return;
    }
  }

  console.log("YouTube Community post wait completed.");
}

function isGoogleSignInUrl(url: string) {
  return /accounts\.google\.com|signin/i.test(url);
}

async function isYouTubeLoggedIn(page: Page) {
  if (isGoogleSignInUrl(page.url())) return false;

  const loggedInSignals = [
    page.locator('input[type="file"]'),
    page.locator("ytcp-uploads-dialog"),
    page.getByText(/Upload videos/i),
    page.locator("button#avatar-btn"),
    page.locator("ytd-topbar-menu-button-renderer button#avatar-btn"),
    page.locator('a[href*="/feed/you"]'),
    page.locator("ytcp-button#create-icon"),
    page.getByRole("button", { name: /Create/i }),
  ];

  return Boolean(await firstVisible(loggedInSignals));
}

async function googleLoginFormIsVisible(page: Page) {
  return Boolean(await firstVisible([
    page.locator("#identifierId"),
    page.locator('input[type="email"]'),
    page.locator('input[type="password"]'),
  ]));
}

async function isGoogleManualVerificationVisible(page: Page, url: string) {
  if (/challenge|captcha|verification|two.?step|2fa|signin\/v2\/challenge/i.test(url)) return true;

  const signal = await firstVisible([
    page.getByText(/verify it's you/i),
    page.getByText(/2-Step Verification/i),
    page.getByText(/Enter a verification code/i),
    page.getByText(/Check your phone/i),
    page.getByText(/Confirm it's you/i),
    page.locator('iframe[title*="captcha" i]'),
    page.locator('iframe[src*="captcha" i]'),
  ])

  return Boolean(signal);
}

async function getGoogleLoginError(page: Page) {
  if (!isGoogleSignInUrl(page.url())) return null;

  const errorPattern =
    /wrong password|couldn['’]t sign you in|couldn['’]t find your google account|enter a valid email|that password is incorrect|try again later|too many failed attempts|suspicious activity|account has been disabled/i;
  const locators = [
    page.locator('[aria-live="assertive"]'),
    page.locator('[role="alert"]'),
    page.getByText(errorPattern),
  ];

  for (const locator of locators) {
    const count = await locator.count().catch(() => 0);

    for (let index = 0; index < Math.min(count, 8); index += 1) {
      const candidate = locator.nth(index);

      try {
        if (!await candidate.isVisible()) continue;
        const text = (await candidate.textContent())?.replace(/\s+/g, " ").trim();
        if (text && errorPattern.test(text)) return text;
      } catch {
        // Try the next matching element.
      }
    }
  }

  return null;
}

async function waitForYouTubeLoginResult(page: Page, allowManualLoginFromStart = false, ignoreLoginErrors = false, embeddedLogin = false) {
  await waitForLoginWithManualFallback({
    page,
    platform: "YouTube",
    normalTimeoutMs: 120000,
    pollMs: 500,
    isLoggedIn: () => isYouTubeLoggedIn(page),
    isManualVerificationVisible: (url) => isGoogleManualVerificationVisible(page, url),
    isLoginFormVisible: () => googleLoginFormIsVisible(page),
    getLoginError: () => getGoogleLoginError(page),
    beforeCheck: () => dismissChromeSignInPrompt(page),
    allowManualLoginFromStart,
    ignoreLoginErrors,
    embeddedLogin,
  });
}

export async function loginToYouTube(page: Page, accountLogin?: AccountLogin) {
  const savedSessionOnly = Boolean(accountLogin?.useSavedSessionOnly);
  const manualLoginOnly = !savedSessionOnly;

  console.log("Navigating to YouTube upload page...");
  await page.goto(YOUTUBE_UPLOAD_URL, { timeout: 60000, waitUntil: "domcontentloaded" });
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(3000);
  await dismissChromeSignInPrompt(page);

  if (await isYouTubeLoggedIn(page)) {
    console.log("YouTube session already active.");
  } else if (savedSessionOnly) {
    await waitForSavedSessionVerification({
      page,
      platform: "YouTube",
      isLoggedIn: () => isYouTubeLoggedIn(page),
      beforeCheck: () => dismissChromeSignInPrompt(page),
    });
  } else {
    console.log("Complete the full YouTube login manually in the visible browser; Companion will save the session after the account opens.");
    await waitForYouTubeLoginResult(page, true, Boolean(accountLogin?.ignoreLoginErrors), Boolean(accountLogin?.embeddedLogin));
  }

  if (!await isYouTubeLoggedIn(page)) {
    await page.goto(YOUTUBE_UPLOAD_URL, { timeout: 60000 });
    await waitForYouTubeLoginResult(page, true, manualLoginOnly && Boolean(accountLogin?.ignoreLoginErrors), Boolean(accountLogin?.embeddedLogin));
  }

  await dismissChromeSignInPrompt(page);
  console.log("YouTube ready.");
  return { success: true };
}

async function postCommunityImageToYouTube(page: Page, upload: PlatformUpload, imagePath: string, accountLogin?: AccountLogin) {
  await loginToYouTube(page, accountLogin);
  await openYouTubeCreateMenu(page);
  await clickCreateCommunityPost(page);
  await fillCommunityPostDescription(page, upload.caption ?? "");
  const prepared = await prepareYouTubeCommunityMedia(imagePath, upload.mimeType || imageMimeType(imagePath));
  const previewTimeout = youtubeCommunityImagePreviewTimeout(prepared.sourceByteSize);
  try {
    if (prepared.normalized) {
      console.log(
        `Prepared a YouTube Community image without cropping: ${prepared.width}x${prepared.height}, ${prepared.byteSize} bytes.`,
      );
    }
    await attachCommunityPostImage(page, prepared.filePath, previewTimeout);
    const accepted = watchYouTubeCommunityPost(page);
    await clickCommunityPostWhenReady(page, true, accountLogin?.onFinalActionSubmitted);
    await waitForCommunityPostComplete(page, accepted);
    console.log("Step completed: YouTube Community image post published.");
    return { success: true };
  } finally {
    await prepared.cleanup();
  }
}

async function postCommunityTextToYouTube(page: Page, upload: PlatformUpload, accountLogin?: AccountLogin) {
  await loginToYouTube(page, accountLogin);
  await openYouTubeCreateMenu(page);
  await clickCreateCommunityPost(page);
  await fillCommunityPostDescription(page, upload.caption ?? "");
  const accepted = watchYouTubeCommunityPost(page);
  await clickCommunityPostWhenReady(page, false, accountLogin?.onFinalActionSubmitted);
  await waitForCommunityPostComplete(page, accepted);
  console.log("Step completed: YouTube Community text post published.");
  return { success: true };
}

async function attachYouTubeVideoFile(page: Page, videoPath: string) {
  const inputSelector = 'ytcp-uploads-dialog input[type="file"], input[type="file"][accept*="video"], input[type="file"]';

  const useExistingInput = async () => {
    const inputs = page.locator(inputSelector);
    if ((await inputs.count().catch(() => 0)) === 0) return false;
    await setLocalInputFile(page, inputs.last(), videoPath);
    return true;
  };

  const clickUploadControl = async (control: Locator) => {
    const chooserPromise = page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null);
    await control.click({ force: true, timeout: 10000 });
    const chooser = await chooserPromise;
    if (chooser) {
      await setLocalFileChooserFile(chooser, videoPath);
      return true;
    }
    await page.waitForTimeout(700);
    return useExistingInput();
  };

  if (await useExistingInput()) return;

  const selectFiles = await waitForVisible([
    page.getByRole("button", { name: /Select files/i }),
    page.getByText(/^Select files$/i),
    page.locator("ytcp-button").filter({ hasText: /Select files/i }),
  ], 5000);
  if (selectFiles && await clickUploadControl(selectFiles)) return;

  console.log("Opening the YouTube Studio upload dialog...");
  const directUpload = await waitForVisible([
    page.getByRole("button", { name: /^Upload videos$/i }),
    page.getByText(/^Upload videos$/i),
    page.locator("ytcp-button").filter({ hasText: /^Upload videos$/i }),
  ], 8000);
  if (directUpload && await clickUploadControl(directUpload)) return;

  const createButton = await waitForVisible([
    page.getByRole("button", { name: /^Create$/i }),
    page.locator("ytcp-button#create-icon"),
    page.locator("#create-icon").filter({ hasText: /Create/i }),
    page.getByText(/^Create$/i),
  ], 12000);
  if (createButton) {
    await createButton.click({ force: true, timeout: 10000 });
    await page.waitForTimeout(500);
    const uploadVideos = await waitForVisible([
      page.getByRole("menuitem", { name: /Upload videos/i }),
      page.locator('[role="menuitem"]').filter({ hasText: /Upload videos/i }),
      page.getByText(/^Upload videos$/i),
    ], 10000);
    if (uploadVideos && await clickUploadControl(uploadVideos)) return;
  }

  const finalSelectFiles = await waitForVisible([
    page.getByRole("button", { name: /Select files/i }),
    page.getByText(/^Select files$/i),
    page.locator("ytcp-button").filter({ hasText: /Select files/i }),
  ], 10000);
  if (finalSelectFiles && await clickUploadControl(finalSelectFiles)) return;
  if (await useExistingInput()) return;

  throw new Error("YouTube Studio did not expose an Upload videos or Select files control.");
}

async function postVideoToYouTube(page: Page, upload: PlatformUpload, videoPath: string, accountLogin?: AccountLogin) {
  const options = requireYouTubeOptions("youtube", "video", upload.platformOptions)!.youtube as YouTubeOptions;
  await loginToYouTube(page, accountLogin);

  console.log("Uploading file...");
  const transfer = trackMediaUpload(page, isYouTubeMediaUpload);
  try {
    await attachYouTubeVideoFile(page, videoPath);

    console.log("Waiting for title field...");
    await page.waitForSelector("#title-textarea", { timeout: 60000 });
    await page.waitForTimeout(2000);

    console.log("Filling metadata...");
    const videoTitle = upload.title || upload.caption || upload.originalName;

    await fillEditable(page, page.locator("#title-textarea"), videoTitle);
    await fillEditable(page, page.locator("#description-textarea"), upload.caption ?? "");
    await page.waitForTimeout(1000);

    await selectYouTubeOption(page, "audience", options);
    await waitForVideoPreview(page);
    const videoId = await currentYouTubeVideoId(page);

    console.log("Moving to Video elements...");
    await clickNextWhenReady(page);

    await waitForUploadDialogText(page, /Use cards and an end screen/i, "Video elements");
    await clickNextWhenReady(page);

    await waitForUploadDialogText(page, /check your video for issues/i, "Checks");
    await clickNextWhenReady(page);

    await waitForUploadDialogText(page, /Choose when to publish|Save or publish|Visibility/i, "Visibility");
    await selectYouTubeOption(page, "visibility", options);
    const action = youtubeFinalAction(options.visibility);
    await clickDialogButtonWhenReady(page, [action], action, accountLogin?.onFinalActionSubmitted);
    await waitForPublishComplete(page, videoTitle, upload.size);
    // Studio must stay open until the last byte is sent; only then is it safe to leave the page.
    await waitForMediaUploadFinished(page, transfer, { app: "YouTube", sizeBytes: upload.size });
    await assertYouTubeKeptVideo(page, videoId, mp4DurationSeconds(videoPath) > 15 * 60);

    console.log("Step completed: video published.");
    return { success: true, postUrl: videoId ? `https://youtu.be/${videoId}` : undefined };
  } finally { transfer.dispose(); }
}

export async function postToYouTube(page: Page, upload: PlatformUpload, accountLogin?: AccountLogin) {
  const isTextOnly = upload.postFormat === "text" || upload.mimeType === "text/plain" || !upload.fileName;
  if (isTextOnly) return postCommunityTextToYouTube(page, upload, accountLogin);

  const filePath = publishingUploadFilePath(upload.fileName);
  if (!fs.existsSync(filePath)) throw new Error(`YouTube upload file not found: ${filePath}`);

  if (upload.mimeType.startsWith("image/")) {
    return postCommunityImageToYouTube(page, upload, filePath, accountLogin);
  }

  return postVideoToYouTube(page, upload, filePath, accountLogin);
}
