import { randomUUID } from "node:crypto";
import { businessSkill } from "../personas/business-model.js";
import { businessType } from "../personas/business-types.js";
import { fallbackIdeas, fallbackVideoScript, ideasPrompt, readIdeas, readVideoScript, videoScriptPrompt } from "../personas/posts-model.js";
import { geminiJson, getBusiness, readBusinessRecord } from "./businesses-store.js";
import { postGoogleUpdate } from "./google-business-store.js";
import { createCentralUploads, publishingWorkspaceSnapshot } from "./publishing-central-store.js";
import { finishStagedMedia } from "./publishing-staged-media.js";

// Writing a post from inside a persona: the AI drafts it in the persona's
// voice, and it goes to the persona's own accounts (as a normal Publishing
// post) and, if connected, to its Google Business Profile.

/** Apps a post of words alone can go to. */
export const TEXT_POST_APPS = ["facebook", "linkedin", "x"];
/** Apps that only take a post with a photo or video ("media"), or only a video. */
export const MEDIA_POST_APPS = { instagram: "media", youtube: "video" };
const LIMITS = { facebook: 2000, linkedin: 3000, x: 280, google: 1500, instagram: 2200, youtube: 5000 };

let deps = {
  ai: geminiJson,
  snapshot: publishingWorkspaceSnapshot,
  createUploads: createCentralUploads,
  google: postGoogleUpdate,
  finishMedia: finishStagedMedia,
};

export const businessPostsTestHooks = {
  use(fakes) {
    deps = { ...deps, ...fakes };
  },
};

function postError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

/**
 * Where this persona can post right now: its own accounts and Google.
 * Instagram (`needs: "media"`) and YouTube (`needs: "video"`) only take a post
 * with a photo or video attached.
 */
export async function postChannels(workspaceId, businessId) {
  const business = await readBusinessRecord(workspaceId, businessId);
  const snapshot = await deps.snapshot(workspaceId);
  const byId = new Map(snapshot.accounts.map((account) => [account.id, account]));
  const channels = Object.entries(business.accounts || {})
    .filter(([app, link]) => (TEXT_POST_APPS.includes(app) || MEDIA_POST_APPS[app]) && byId.get(link.accountId)?.enabled !== false && byId.has(link.accountId))
    .map(([app, link]) => ({
      id: link.accountId,
      app,
      name: byId.get(link.accountId).displayName || byId.get(link.accountId).handle || app,
      ...(MEDIA_POST_APPS[app] ? { needs: MEDIA_POST_APPS[app] } : {}),
    }));
  if (business.google?.accountId) channels.push({ id: "google", app: "google", name: business.google.name || "Google Business" });
  return channels;
}

export function draftPostPrompt({ business, idea = "", apps = [] }) {
  const type = businessType(business.type);
  const shortest = Math.min(...apps.map((app) => LIMITS[app] || 1500), 1500);
  return [
    `Write one social media post for ${business.name}, in its own voice. This is the business:`,
    "",
    businessSkill(business),
    "",
    idea ? `The post is about: ${String(idea).slice(0, 400)}` : `Pick one of its themes, about ${type.words.thing}.`,
    `It goes on ${apps.length ? apps.join(", ") : "Facebook"}, so keep it under ${Math.min(shortest, 600)} characters.`,
    "Plain words, one clear idea, a friendly last line (a question or what to do next). At most 2 hashtags. Never invent prices, offers, dates or phone numbers that aren't in the business details.",
    'Answer as JSON: {"text": "…"}',
  ].join("\n");
}

/** A post the owner can change before sending. */
export async function draftBusinessPost(workspaceId, businessId, { idea = "", apps = [] } = {}) {
  const business = await readBusinessRecord(workspaceId, businessId);
  const wanted = (Array.isArray(apps) ? apps : []).filter((app) => LIMITS[app]);
  let answer;
  try {
    answer = await deps.ai(draftPostPrompt({ business, idea, apps: wanted }));
  } catch (error) {
    throw postError(error?.status === 503 ? String(error.message).replace(/, or fill it in yourself\.?$/, ".") : "The AI couldn't write the post. Try again, or write it yourself.", Number(error?.status) || 502);
  }
  const text = String(answer?.text || "").trim().slice(0, 1500);
  if (!text) throw postError("The AI couldn't write the post. Try again, or write it yourself.", 502);
  return { text };
}

/**
 * Sends the post to the chosen channels (account ids, or "google"), now or at
 * `scheduledAt`. Each account's post is a normal Publishing post.
 * @returns {Promise<{ results: Array<{ channel: string, ok: boolean, message?: string }> }>}
 */
/**
 * `media`: a photo or video uploaded for this post ({ stagedUploadId, kind:
 * "photo"|"video", rightsConfirmed }). It goes with the post to its own
 * accounts; Google gets the words.
 */
export async function publishBusinessPost(principal, businessId, { text = "", channels = [], scheduledAt = null, google = {}, media = null } = {}) {
  const body = String(text || "").trim();
  if (!body) throw postError("Write the post first.");
  const available = await postChannels(principal.workspaceId, businessId);
  const chosen = [...new Set(Array.isArray(channels) ? channels : [])];
  if (!chosen.length) throw postError("Choose where to post it.");
  const unknown = chosen.filter((id) => !available.some((channel) => channel.id === id));
  if (unknown.length) throw postError("One of those accounts isn't this persona's any more. Reload and try again.");
  let when = null;
  if (scheduledAt) {
    const time = Date.parse(scheduledAt);
    if (!Number.isFinite(time) || time <= Date.now() + 60_000) throw postError("Choose a time in the future, or post it now.");
    when = new Date(time).toISOString();
  }
  const attached = media?.stagedUploadId ? { id: String(media.stagedUploadId), kind: media.kind === "video" ? "video" : "photo" } : null;
  for (const id of chosen) {
    const channel = available.find((item) => item.id === id);
    if (body.length > LIMITS[channel.app]) throw postError(`This post is too long for ${channel.app === "x" ? "X" : channel.name} (at most ${LIMITS[channel.app]} characters).`);
    if (channel.needs === "media" && !attached) throw postError(`Add a photo or video to post on ${channel.app === "instagram" ? "Instagram" : channel.name}.`);
    if (channel.needs === "video" && attached?.kind !== "video") throw postError("YouTube only takes videos. Add a video, or leave YouTube out.");
  }
  if (attached && media.rightsConfirmed !== true) throw postError("Tick that the photo or video is yours to post (you took it, or have the right to use it).");

  const results = [];
  const accountIds = chosen.filter((id) => id !== "google");
  if (accountIds.length) {
    const [business, snapshot] = await Promise.all([readBusinessRecord(principal.workspaceId, businessId), deps.snapshot(principal.workspaceId)]);
    // The stored photo or video, once for every account it goes to.
    const file = attached ? await deps.finishMedia(principal, attached.id) : null;
    const accountsById = new Map(snapshot.accounts.map((account) => [account.id, account]));
    const send = randomUUID();
    const inputs = accountIds.map((accountId) => {
      const link = Object.values(business.accounts || {}).find((item) => item.accountId === accountId) || {};
      return {
        accountId,
        caption: body,
        ...(when ? { scheduledAt: when } : {}),
        ...(file
          ? { ...file, rightsConfirmed: true, ...(accountsById.get(accountId)?.platform === "youtube" ? { title: body.split("\n")[0].slice(0, 100) } : {}) }
          : { postFormat: "text", originalName: "Text post" }),
        // Posting as a LinkedIn Page: Publishing takes the page itself.
        ...(link.linkedinPageId ? { linkedinTarget: accountsById.get(accountId)?.linkedinManagedPages?.find((page) => page.id === link.linkedinPageId) } : {}),
        sourceSubmissionId: `business:${businessId}:${send}:${accountId}`,
      };
    });
    try {
      await deps.createUploads(principal, inputs);
      for (const id of accountIds) results.push({ channel: id, ok: true });
    } catch (error) {
      for (const id of accountIds) results.push({ channel: id, ok: false, message: error instanceof Error ? error.message : "Publishing refused the post." });
    }
  }
  if (chosen.includes("google")) {
    try {
      await deps.google(principal, businessId, { text: body, action: google.action || "", url: google.url || "", scheduledFor: when });
      results.push({ channel: "google", ok: true });
    } catch (error) {
      results.push({ channel: "google", ok: false, message: error instanceof Error ? error.message : "Google refused the update." });
    }
  }
  return { results, scheduledAt: when };
}

// ---------------------------------------------------------------------------
// Ideas for this week, and video scripts for the business's AI avatar

/**
 * Three ideas for the rest of this week, from what the business told us and
 * what's already planned. Without the AI, plain ideas from its own themes.
 * `skip`: titles the owner passed on.
 */
export async function postIdeas(workspaceId, businessId, { skip = [] } = {}) {
  const [{ business: view, upcoming }, business, channels] = await Promise.all([
    getBusiness(workspaceId, businessId),
    readBusinessRecord(workspaceId, businessId),
    postChannels(workspaceId, businessId),
  ]);
  // Only apps it can post words to right now (Instagram and YouTube need a photo or video).
  const apps = [...new Set(channels.filter((channel) => !channel.needs).map((channel) => channel.app))];
  const skipped = (Array.isArray(skip) ? skip : []).map((item) => String(item).slice(0, 120)).slice(0, 12);
  let ideas = [];
  try {
    ideas = readIdeas(await deps.ai(ideasPrompt({ business, apps, planned: upcoming.map((post) => post.text).filter(Boolean), skip: skipped })), { apps, timeZone: business.timeZone });
  } catch {
    ideas = [];
  }
  return { ideas: ideas.length ? ideas : fallbackIdeas(business, { apps, skip: skipped }), fromAi: ideas.length > 0, avatar: view.avatar };
}

/** A short spoken script for the AI avatar to present (the video itself is made with HeyGen or Higgsfield). */
export async function writeVideoScript(workspaceId, businessId, { idea = "" } = {}) {
  const business = await readBusinessRecord(workspaceId, businessId);
  if (!business.avatar?.personaId) throw postError("Create the AI avatar first.", 409);
  const avatarName = business.avatar.name || "our presenter";
  let script = null;
  try {
    script = readVideoScript(await deps.ai(videoScriptPrompt({ business, avatarName, idea })));
  } catch {
    script = null;
  }
  return { script: script || fallbackVideoScript(business, avatarName, idea), fromAi: Boolean(script) };
}
