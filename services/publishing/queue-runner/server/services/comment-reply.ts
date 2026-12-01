import type { Page, Response } from "playwright-core";
import type { PlatformUpload } from "../../shared/schema.js";
import type { AccountLogin } from "./publishers/manual-login.js";
import { loginToFacebook } from "./publishers/facebook.js";
import { loginToInstagram } from "./publishers/instagram.js";
import { loginToLinkedIn } from "./publishers/linkedin.js";
import { loginToX } from "./publishers/x.js";
import { loginToYouTube } from "./publishers/youtube.js";

// Social Manager inbox → "Send": answer one comment from the account's own
// signed-in browser. Open the comment's link, find the comment by its words,
// press its Reply, type the reply and send it, then confirm it went out from
// the app's own answer (or the reply showing under the comment).
// A reply is sent at most once: once Send is pressed, anything unclear is
// "uncertain", never tried again.

type Platform = PlatformUpload["platform"];

export type ReplyRequest = {
  permalink: string;
  authorName?: string;
  /** The comment's words, to find it on the page. */
  commentText: string;
  /** What to send. */
  replyText: string;
  /** Practice run: do everything except press Send. */
  dryRun?: boolean;
};

export type ReplyStep = "signed_in" | "find_comment" | "write_reply" | "send";

export class ReplyError extends Error {
  constructor(message: string, readonly step: ReplyStep, readonly code: string, readonly sent = false) {
    super(message);
  }
}

const SAVED_SESSION: AccountLogin = { useSavedSessionOnly: true };
const LABELS: Record<string, string> = { youtube: "YouTube", instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X" };

const friendlyName = (body: string) => {
  const match = /fb_api_req_friendly_name=([^&]+)/.exec(body);
  return match ? decodeURIComponent(match[1]) : "";
};

/** Whether this request is the app creating a comment or reply. */
export function isReplyCreateRequest(platform: Platform, url: string, method: string, body: string): boolean {
  if (method !== "POST") return false;
  if (platform === "youtube") return /\/youtubei\/v1\/comment\/create_comment(_reply)?/i.test(url);
  if (platform === "instagram") {
    if (/\/api\/v1\/web\/comments\/[^/]+\/add\/?/i.test(url) || /\/api\/v1\/media\/[^/]+\/comment\/?/i.test(url)) return true;
    return /instagram\.com\/(api\/)?graphql/i.test(url) && /comment/i.test(friendlyName(body)) && /create|add|post/i.test(friendlyName(body));
  }
  if (platform === "facebook") {
    const name = friendlyName(body);
    return /facebook\.com\/api\/graphql/i.test(url) && /mutation/i.test(name) && /comment/i.test(name) && /create|add/i.test(name);
  }
  if (platform === "x") return /\/i\/api\/graphql\/[^/]+\/Create(Note)?Tweet(\?|$)/i.test(url);
  if (platform === "linkedin") return /linkedin\.com\/voyager\/api\/.*(normComments|NormComments|socialDashComments|voyagerSocialDashNormComments|dash.*comments)/i.test(url);
  return false;
}

/** The reply's own address, where the app's answer gives one (X), or "". */
export function replyLinkFromResponse(platform: Platform, text: string): string {
  if (platform === "x") {
    const id = /"tweet_results"\s*:\s*\{\s*"result"\s*:\s*\{(?:\s*"__typename"\s*:\s*"Tweet"\s*,)?\s*"rest_id"\s*:\s*"(\d{5,})"/.exec(text)?.[1]
      // Wrapped ({"__typename":"TweetWithVisibilityResults","tweet":{"rest_id":…}}): the first rest_id after create_tweet.
      || /"create_(?:note_)?tweet"[\s\S]*?"rest_id"\s*:\s*"(\d{10,})"/.exec(text)?.[1];
    return id ? `https://x.com/i/status/${id}` : "";
  }
  return "";
}

/** Whether the app's answer says the comment was refused (not just "ok"). */
export function replyRefusal(platform: Platform, status: number, text: string): string {
  if (status >= 400) return `${LABELS[platform] || platform} refused the reply (error ${status}).`;
  if (/"errors"\s*:\s*\[\s*\{/.test(text) && !/"data"\s*:\s*\{\s*"(create_tweet|comment_create|xdt_)/.test(text)) {
    const message = /"message"\s*:\s*"([^"]{3,200})"/.exec(text)?.[1];
    return `${LABELS[platform] || platform} refused the reply${message ? `: ${message}` : "."}`;
  }
  if (platform === "instagram" && /"status"\s*:\s*"fail"/.test(text)) {
    const message = /"message"\s*:\s*"([^"]{3,200})"/.exec(text)?.[1];
    return `Instagram refused the reply${message ? `: ${message}` : "."}`;
  }
  return "";
}

/** A short, distinctive piece of the comment to find it on the page. */
export function commentSnippet(text: string) {
  const line = String(text || "").split(/\r?\n/).map((part) => part.trim()).find((part) => part.length >= 3) || String(text || "").trim();
  // Emoji and unusual characters can render differently; stop before them.
  const plain = line.split(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u)[0].trim();
  return (plain.length >= 6 ? plain : line).slice(0, 60).trim();
}

function watchReply(page: Page, platform: Platform) {
  let state: { ok: boolean; status: number; link: string; refusal: string } | null = null;
  const pending = new Set<Promise<void>>();
  const onResponse = (response: Response) => {
    const url = response.url();
    if (!/\/youtubei\/v1\/comment\/|\/api\/v1\/(web\/comments|media)\/|\/(api\/)?graphql|\/voyager\/api\//i.test(url)) return;
    const request = response.request();
    if (!isReplyCreateRequest(platform, url, request.method(), request.postData() || "")) return;
    const task = Promise.race([response.text(), new Promise<string>((resolve) => setTimeout(() => resolve(""), 8000))])
      .then((text) => {
        const refusal = replyRefusal(platform, response.status(), text || "");
        state = { ok: !refusal, status: response.status(), link: replyLinkFromResponse(platform, text || ""), refusal };
      }).catch(() => undefined);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  };
  page.on("response", onResponse);
  return {
    async result(waitMs: number) {
      const until = Date.now() + waitMs;
      while (!state && Date.now() < until) {
        if (pending.size) await Promise.race([Promise.all([...pending]), page.waitForTimeout(500)]);
        else await page.waitForTimeout(500);
      }
      return state;
    },
    stop() { page.off("response", onResponse); },
  };
}

async function signIn(page: Page, platform: Platform) {
  if (platform === "facebook") return loginToFacebook(page, undefined, false, SAVED_SESSION);
  if (platform === "instagram") return loginToInstagram(page, undefined, false, SAVED_SESSION);
  if (platform === "linkedin") return loginToLinkedIn(page, undefined, SAVED_SESSION);
  if (platform === "x") return loginToX(page, undefined, false, SAVED_SESSION);
  if (platform === "youtube") return loginToYouTube(page, SAVED_SESSION);
  throw new ReplyError(`Replying on ${platform} isn't supported yet.`, "signed_in", "unsupported");
}

const MARK = "data-agenticthat-reply";

/**
 * Lowercase pieces of the commenter's name to recognise their comment:
 * "Kaushik (@seernu293)" gives "kaushik" and "seernu293", "@Name" gives "name".
 */
export function authorTokens(name: string | undefined) {
  const text = String(name || "").trim();
  if (!text) return [];
  const handles = [...text.matchAll(/@([\w.]{2,})/g)].map((match) => match[1]);
  const display = text.replace(/\(?@[\w.]+\)?/g, " ").replace(/@/g, "").replace(/\s+/g, " ").trim();
  return [...new Set([...handles, display].map((part) => part.toLowerCase()).filter((part) => part.length >= 3))];
}

/**
 * Finds the comment by its words and marks its Reply control, the comment's
 * box and how many times the reply text already shows. Runs in the page.
 */
function markComment(page: Page, snippet: string, replyText: string, platform: Platform, author: string[]) {
  return page.evaluate(({ snippet, replyText, mark, platform, author }) => {
    document.querySelectorAll(`[${mark}]`).forEach((el) => el.removeAttribute(mark));
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const label = (el: Element) => ((el as HTMLElement).innerText || el.getAttribute("aria-label") || "").trim();
    const squash = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
    const wanted = squash(snippet);
    // A short comment ("Database") must be the whole text, not part of a caption or a longer comment.
    const short = wanted.length < 20;
    const byAuthor = (box: Element) => !author.length || author.some((part) => squash(box.textContent || "").includes(part));
    let wordsOnly = false;
    // Every place the words appear gives at most one candidate: the smallest
    // box around them with exactly one Reply button of its own. A box with
    // several Reply buttons holds several comments, so climbing stops there.
    const candidates: { box: Element; control: Element | undefined; size: number }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const holder = node.parentElement;
      if (!holder || !visible(holder) || holder.closest("[contenteditable=true], textarea")) continue;
      const own = squash(holder.textContent || "");
      if (short ? own !== wanted && squash(node.textContent || "") !== wanted : !own.includes(wanted)) continue;
      let box: Element | null = holder;
      for (let level = 0; level < 14 && box && box !== document.body; level += 1) {
        const controls = [...box.querySelectorAll("button, [role=button], a, span, div[tabindex]")]
          .filter((el) => visible(el) && /^reply$/i.test(label(el)) && !el.closest("form, [contenteditable=true]"));
        // The clickable ones, without a button's own inner text counted again.
        const buttons = controls.filter((el) => el.matches("button, [role=button]") && !controls.some((other) => other !== el && other.matches("button, [role=button]") && other.contains(el)));
        // X: the reply box sits under the post itself; there is no Reply link to press.
        const xBox = platform === "x" && box.querySelector("[data-testid=tweetTextarea_0]");
        if (xBox) {
          if (byAuthor(box)) candidates.push({ box, control: undefined, size: (box.textContent || "").length });
          else wordsOnly = true;
          break;
        }
        if (buttons.length > 1) break;
        if (buttons.length === 1 || controls.length) {
          // Only the commenter's own comment: their name must be in it.
          if (!byAuthor(box)) { wordsOnly = true; break; }
          candidates.push({ box, control: buttons[0] || controls[0], size: (box.textContent || "").length });
          break;
        }
        box = box.parentElement;
      }
    }
    const best = candidates.sort((left, right) => left.size - right.size)[0];
    if (best) {
      best.control?.setAttribute(mark, "control");
      best.box.setAttribute(mark, "comment");
      const already = squash(replyText).slice(0, 80);
      const shown = already ? [...document.querySelectorAll("span, div, p")]
        .filter((el) => visible(el) && !el.closest("[contenteditable=true], textarea") && el.children.length === 0 && squash(el.textContent || "").includes(already)).length : 0;
      return { found: true, control: Boolean(best.control), shown, wordsOnly: false };
    }
    return { found: false, control: false, shown: 0, wordsOnly };
  }, { snippet, replyText, mark: MARK, platform, author });
}

async function countShown(page: Page, replyText: string) {
  return page.evaluate((text) => {
    const squash = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
    const wanted = squash(text).slice(0, 80);
    if (!wanted) return 0;
    return [...document.querySelectorAll("span, div, p")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && !el.closest("[contenteditable=true], textarea") && el.children.length === 0 && squash(el.textContent || "").includes(wanted);
    }).length;
  }, replyText).catch(() => 0);
}

/** Marks the reply box that opened (the focused one, or the app's own box). */
function markEditor(page: Page, platform: Platform) {
  return page.evaluate(({ mark, platform }) => {
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const editable = (el: Element | null) => Boolean(el && (el.matches("textarea, [contenteditable=true]") || el.closest("[contenteditable=true]")));
    let editor: Element | null = null;
    const active = document.activeElement;
    if (editable(active) && visible(active!)) editor = active!.closest("[contenteditable=true]") || active;
    if (!editor) {
      const selectors: Record<string, string> = {
        youtube: "#contenteditable-root[contenteditable=true]",
        instagram: "textarea[aria-label^='Add a comment']",
        facebook: "div[role=textbox][contenteditable=true][aria-label^='Reply to']",
        x: "[data-testid=tweetTextarea_0]",
        linkedin: "[contenteditable=true], [role=textbox], textarea",
      };
      const comment = document.querySelector(`[${mark}=comment]`);
      const control = document.querySelector(`[${mark}=control]`);
      const inside = comment ? [...comment.querySelectorAll(selectors[platform] || "[contenteditable=true]")].filter(visible) : [];
      const anywhere = [...document.querySelectorAll(selectors[platform] || "[contenteditable=true]")].filter(visible);
      // LinkedIn opens the reply box just below the comment, outside its block:
      // the first box after that comment's Reply button (the page's own
      // "Add a comment" box comes before the comments).
      const after = control ? anywhere.filter((el) => Boolean(control.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) : [];
      editor = inside[inside.length - 1] || (platform === "linkedin" ? after[0] || null : anywhere[anywhere.length - 1]) || null;
    }
    if (!editor) return false;
    editor.setAttribute(mark, "editor");
    return true;
  }, { mark: MARK, platform });
}

/** What's around the Reply button when no reply box showed: for the error, so the next fix isn't a guess. */
function describeReplyArea(page: Page) {
  return page.evaluate((mark) => {
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const control = document.querySelector(`[${mark}=control]`);
    const active = document.activeElement;
    const boxes = [...document.querySelectorAll("[contenteditable], [role=textbox], textarea")].filter(visible);
    const after = control ? boxes.filter((el) => Boolean(control.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) : [];
    const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.getAttribute("contenteditable") ? `[ce=${el.getAttribute("contenteditable")}]` : ""}${el.getAttribute("role") ? `[${el.getAttribute("role")}]` : ""}${el.getAttribute("aria-label") ? ` "${el.getAttribute("aria-label")!.slice(0, 40)}"` : ""}`;
    return [
      `page ${location.pathname.slice(0, 60)}`,
      `Reply button ${control ? (control.isConnected ? `"${(control.getAttribute("aria-label") || (control as HTMLElement).innerText || "").trim().slice(0, 50)}" expanded=${control.getAttribute("aria-expanded")}` : "gone after the press") : "not marked"}`,
      `focus on ${active ? describe(active) : "nothing"}`,
      `${boxes.length} text boxes on the page, ${after.length} after the button${after[0] ? ` (first: ${describe(after[0])})` : boxes[0] ? ` (first on page: ${describe(boxes[0])})` : ""}`,
    ].join("; ");
  }, MARK).catch(() => "page couldn't be read");
}

/** Marks the button that sends the reply: the nearest Reply / Post / Comment next to the box. */
function markSubmit(page: Page, platform: Platform) {
  return page.evaluate(({ mark, platform }) => {
    const editor = document.querySelector(`[${mark}=editor]`);
    if (!editor) return false;
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    // X's inline reply box has its own Send button.
    if (platform === "x") {
      const inline = [...document.querySelectorAll("[data-testid=tweetButtonInline]")].find(visible);
      if (inline) { inline.setAttribute(mark, "submit"); return true; }
    }
    const label = (el: Element) => ((el as HTMLElement).innerText || el.getAttribute("aria-label") || "").trim();
    let box: Element | null = editor.parentElement;
    for (let level = 0; level < 16 && box; level += 1) {
      // The box's own Send comes after it; earlier buttons belong to other comments.
      const button = [...box.querySelectorAll("button, [role=button]")].find((el) =>
        visible(el) && el.getAttribute(mark) !== "control" && Boolean(editor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
        && /^(reply|post|comment|send|respond)$/i.test(label(el)));
      if (button) { button.setAttribute(mark, "submit"); return true; }
      box = box.parentElement;
    }
    return false;
  }, { mark: MARK, platform });
}

async function submitEnabled(page: Page) {
  return page.locator(`[${MARK}=submit]`).evaluate((el) => !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true").catch(() => false);
}

/**
 * Sends `request.replyText` as a reply to the comment. `onSending` runs just
 * before Send is pressed (the point after which it's never retried).
 * Returns the reply's address when the app gives one.
 */
export async function replyToComment(page: Page, platform: Platform, request: ReplyRequest, onSending: () => Promise<void>): Promise<{ replyUrl: string; confirmedBy: string }> {
  const app = LABELS[platform] || platform;
  const replyText = request.replyText.trim();
  if (!replyText) throw new ReplyError("There's no reply to send.", "write_reply", "empty_reply");

  try {
    await signIn(page, platform);
  } catch (error) {
    if (error instanceof ReplyError) throw error;
    throw new ReplyError(`${app} isn't signed in with the saved session: ${error instanceof Error ? error.message : String(error)}`.slice(0, 480), "signed_in", "login_required");
  }

  const snippet = commentSnippet(request.commentText);
  const author = authorTokens(request.authorName);
  console.log(`Reply: opening the ${app} comment "${snippet}".`);
  await page.goto(request.permalink, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(6000);
  if (platform === "youtube") {
    // The watch page loads comments only once they're scrolled to; the linked one comes first.
    await page.evaluate(() => document.querySelector("ytd-comments#comments, #comments")?.scrollIntoView({ block: "start" })).catch(() => undefined);
    await page.locator("ytd-comment-thread-renderer, ytd-comment-view-model").first().waitFor({ state: "attached", timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
  }
  let target = await markComment(page, snippet, replyText, platform, author);
  for (let attempt = 0; attempt < 8 && !target.found; attempt += 1) {
    await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.8))).catch(() => undefined);
    await page.waitForTimeout(2500);
    target = await markComment(page, snippet, replyText, platform, author);
  }
  if (!target.found) {
    if (target.wordsOnly) {
      throw new ReplyError(`Found "${snippet}" on ${app}, but not as a comment from ${request.authorName || "that person"}, so nothing was sent. Reply on ${app} instead.`, "find_comment", "comment_author_mismatch");
    }
    throw new ReplyError(`Couldn't find the comment "${snippet}" on ${app}. It may have been deleted or hidden.`, "find_comment", "comment_not_found");
  }
  const shownBefore = target.shown;

  // Open the reply box (X already shows it under the post).
  if (target.control) {
    const control = page.locator(`[${MARK}=control]`).first();
    await control.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
    await control.click({ timeout: 5000 }).catch(async () => {
      console.log(`Reply: ${app}'s Reply button didn't take a normal click; pressing it directly.`);
      await control.evaluate((el) => (el as HTMLElement).click());
    });
    await page.waitForTimeout(1500);
  }
  // A slow app may take a moment to show the box; if it still isn't there, press Reply once more.
  for (let wait = 0; wait < 6 && !await markEditor(page, platform); wait += 1) await page.waitForTimeout(1000);
  if (!await markEditor(page, platform) && target.control) {
    console.log(`Reply: no reply box on ${app} yet (${await describeReplyArea(page)}); pressing Reply again.`);
    const control = page.locator(`[${MARK}=control]`).first();
    await control.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
    await control.evaluate((el) => (el as HTMLElement).click()).catch(() => undefined);
    for (let wait = 0; wait < 6 && !await markEditor(page, platform); wait += 1) await page.waitForTimeout(1000);
  }
  if (!await markEditor(page, platform)) {
    throw new ReplyError(`${app}'s reply box didn't open under the comment. Nothing was sent. (${await describeReplyArea(page)})`.slice(0, 480), "write_reply", "reply_box_missing");
  }
  const editor = page.locator(`[${MARK}=editor]`).first();
  await editor.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
  await editor.click({ timeout: 5000 }).catch(() => editor.focus());
  // Keep what the app filled in (Instagram and Facebook tag the person) and add after it.
  await page.keyboard.press("End").catch(() => undefined);
  await page.keyboard.press("Control+End").catch(() => undefined);
  const prefilled = (await editor.evaluate((el) => ((el as HTMLTextAreaElement).value ?? (el as HTMLElement).innerText ?? "")).catch(() => "")).trim();
  await page.keyboard.insertText(`${prefilled && !/\s$/.test(prefilled) ? " " : ""}${replyText}`);
  await page.waitForTimeout(800);
  const typed = (await editor.evaluate((el) => ((el as HTMLTextAreaElement).value ?? (el as HTMLElement).innerText ?? "")).catch(() => "")).replace(/\s+/g, " ");
  if (!typed.toLowerCase().includes(replyText.replace(/\s+/g, " ").slice(0, 40).toLowerCase())) {
    throw new ReplyError(`The reply wasn't typed into ${app}'s reply box.`, "write_reply", "reply_not_typed");
  }

  const useEnter = platform === "facebook";
  if (!useEnter) {
    if (!await markSubmit(page, platform)) throw new ReplyError(`${app}'s Send button wasn't found next to the reply box.`, "write_reply", "send_missing");
    for (let wait = 0; wait < 10 && !await submitEnabled(page); wait += 1) await page.waitForTimeout(500);
    if (!await submitEnabled(page)) throw new ReplyError(`${app}'s Send button stayed off.`, "write_reply", "send_disabled");
  }

  if (request.dryRun) {
    console.log(`Reply: practice run on ${app} stopped before Send.`);
    return { replyUrl: "", confirmedBy: "practice" };
  }
  console.log(`Reply: sending on ${app}.`);
  const watcher = watchReply(page, platform);
  try {
    await onSending();
    if (useEnter) await editor.press("Enter");
    else await page.locator(`[${MARK}=submit]`).first().click({ timeout: 10_000 });

    const answer = await watcher.result(20_000);
    if (answer && !answer.ok) throw new ReplyError(answer.refusal, "send", "reply_refused", true);
    if (answer?.ok) return { replyUrl: answer.link, confirmedBy: "app" };
    // No answer seen: the reply showing under the comment proves it too.
    for (let wait = 0; wait < 10; wait += 1) {
      if (await countShown(page, replyText) > shownBefore) return { replyUrl: "", confirmedBy: "page" };
      await page.waitForTimeout(1000);
    }
    throw new ReplyError(`${app} didn't confirm the reply. Check the comment on ${app} before sending it again.`, "send", "reply_uncertain", true);
  } finally {
    watcher.stop();
  }
}
