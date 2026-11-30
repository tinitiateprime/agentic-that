import type { Page, Response } from "playwright-core";
import type { PlatformUpload } from "../../shared/schema.js";

// Instagram, Facebook and YouTube community posts show no link to the new post
// on screen. The app's own reply to "create this post" carries the new post's
// id, so the Companion listens for that reply while publishing. Read-only: it
// only reads responses the page already receives and never sends anything.

type Platform = PlatformUpload["platform"];

const friendlyName = (body: string) => {
  const match = /fb_api_req_friendly_name=([^&]+)/.exec(body);
  return match ? decodeURIComponent(match[1]) : "";
};

const unescapeUrl = (value: string) => value.replace(/\\\//g, "/").replace(/\\u0025/g, "%").replace(/\\u0026/g, "&");

/** Whether this request is the one that creates the post on the platform. */
export function isCreatePostRequest(platform: Platform, url: string, method: string, body: string): boolean {
  if (method !== "POST") return false;
  if (platform === "youtube") return /\/youtubei\/v1\/backstage\/create_post/i.test(url);
  if (platform === "instagram") {
    if (/\/api\/v1\/media\/configure/i.test(url)) return true;
    return /instagram\.com\/(api\/)?graphql/i.test(url) && /configure|creation.*(share|publish|create)/i.test(friendlyName(body)) && !/subscription/i.test(friendlyName(body));
  }
  if (platform === "facebook") {
    const name = friendlyName(body);
    return /facebook\.com\/api\/graphql/i.test(url) && /mutation/i.test(name) && /composer|storycreate|publish/i.test(name);
  }
  return false;
}

/** The new post's address from the create reply, or "". */
export function postLinkFromCreateReply(platform: Platform, text: string): string {
  if (platform === "youtube") {
    const id = /"postId"\s*:\s*"(Ug[\w-]{10,})"/.exec(text)?.[1];
    return id ? `https://www.youtube.com/post/${id}` : "";
  }
  if (platform === "instagram") {
    const code = /"code"\s*:\s*"([A-Za-z0-9_-]{6,})"/.exec(text)?.[1];
    return code ? `https://www.instagram.com/p/${code}/` : "";
  }
  if (platform === "facebook") {
    const urls = [...text.matchAll(/"(?:url|permalink_url|wwwURL)"\s*:\s*"(https:\\?\/\\?\/(?:www|m|web)\.facebook\.com\\?\/[^"]+)"/g)].map((match) => unescapeUrl(match[1]));
    const post = urls.find((url) => /\/(posts|reel|videos|photos?)\/|permalink\.php|story\.php|story_fbid=|\/photo\/?\?fbid=/i.test(url));
    if (post) return post.replace(/^https:\/\/(m|web)\./, "https://www.");
    const id = /"(?:post_id|story_fbid)"\s*:\s*"(\d{6,})"/.exec(text)?.[1];
    return id ? `https://www.facebook.com/${id}` : "";
  }
  return "";
}

/**
 * Starts listening before publishing. `link()` gives the address once the
 * create reply came in; `seen()` names the post requests that were checked,
 * for the log when no address was found. Call `stop()` when done.
 */
export function watchPostLink(page: Page, platform: Platform) {
  let found = "";
  const seen: string[] = [];
  const pending = new Set<Promise<void>>();
  const supported = platform === "youtube" || platform === "instagram" || platform === "facebook";

  const onResponse = (response: Response) => {
    if (found) return;
    const url = response.url();
    // Only the app's own data endpoints; uploads and everything else are left alone.
    if (!/\/youtubei\/v1\/backstage\/|\/api\/v1\/media\/configure|\/(api\/)?graphql/i.test(url)) return;
    const request = response.request();
    const method = request.method();
    if (method !== "POST") return;
    const body = request.postData() || "";
    if (!isCreatePostRequest(platform, url, method, body)) {
      const name = friendlyName(body);
      if (/mutation/i.test(name) && seen.length < 40) seen.push(name);
      return;
    }
    seen.push(friendlyName(body) || new URL(url).pathname);
    const task = Promise.race([
      response.text(),
      new Promise<string>((resolve) => setTimeout(() => resolve(""), 8000)),
    ]).then((text) => {
      const link = postLinkFromCreateReply(platform, text || "");
      if (link && !found) found = link;
    }).catch(() => undefined);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  };

  if (supported) page.on("response", onResponse);
  return {
    async link() {
      if (!found && pending.size) await Promise.race([Promise.all([...pending]), new Promise((resolve) => setTimeout(resolve, 8000))]);
      return found;
    },
    seen: () => [...seen],
    stop() { if (supported) page.off("response", onResponse); },
  };
}
