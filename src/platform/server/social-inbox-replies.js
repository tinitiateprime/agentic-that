// Social Manager inbox → "Send": the reply is sent by the Companion holding
// the account that received the comment (job reply.comment, migration
// 202612010004). It is sent at most once; the item remembers the reply and
// how it went.
import crypto from "node:crypto";
// Loaded when needed, so the rules below can be tested without the website.
const platformSql = async () => (await import("./auth-store.js")).getPlatformSql();
import { versionAtLeast } from "../social-inbox/collected.js";

export const REPLY_VERSION = "2.17.0";
export const REPLY_PLATFORMS = ["youtube", "instagram", "facebook", "linkedin", "x"];
const LABELS = { youtube: "YouTube", instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X" };
const MAX_REPLY = { x: 280, instagram: 2200, facebook: 8000, youtube: 10000, linkedin: 1250 };
const ONLINE_MS = 5 * 60 * 1000;

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/** The account the comment came in on: from where it was collected, or the company's only account on that app. */
export function replyAccountFor(item, accounts) {
  const onApp = accounts.filter((account) => account.platform === item.platform && account.enabled);
  const [, fromSource] = /^[a-z]+:(account_[\w-]+)$/.exec(String(item.source || "")) || [];
  if (fromSource) return onApp.find((account) => account.id === fromSource) || null;
  return onApp.length === 1 ? onApp[0] : null;
}

/**
 * When the comment's account isn't known (the nightly update only knows the
 * profile link) and the company has several accounts on that app, the person
 * chooses which one replies: each with whether it can send now. Else null.
 */
export function replyChoices(item, accounts, now = Date.now()) {
  if (/^[a-z]+:account_/.test(String(item.source || ""))) return null;
  const onApp = accounts.filter((account) => account.platform === item.platform && account.enabled);
  if (onApp.length < 2) return null;
  return onApp.map((account) => ({ accountId: account.id, ...replyReadiness(item, account, now), name: account.display_name || account.handle || account.id }));
}

/** The account to reply from: the comment's own, or the one the person chose when it isn't known. */
export function chosenReplyAccount(item, accounts, accountId) {
  const own = replyAccountFor(item, accounts);
  if (own || !accountId) return own;
  return replyChoices(item, accounts) ? accounts.find((account) => account.id === accountId && account.platform === item.platform && account.enabled) || null : null;
}

/** Whether a reply can be sent for this item now, and if not, why (in plain words). */
export function replyReadiness(item, account, now = Date.now()) {
  const app = LABELS[item.platform] || item.platform;
  if (!REPLY_PLATFORMS.includes(item.platform)) return { ready: false, reason: `Replying on ${app} isn't available.` };
  if (!item.permalink) return { ready: false, reason: "This comment has no link, so it can't be answered from here." };
  if (!account) return { ready: false, reason: `Couldn't tell which ${app} account this came in on.` };
  const name = account.display_name || account.handle || app;
  if (!account.credential_configured) return { ready: false, reason: `${name} is signed out. Sign in again in the Companion.` };
  if (!account.device_id) return { ready: false, reason: `${name} isn't on a Companion yet.` };
  if (!versionAtLeast(account.device_version, REPLY_VERSION)) {
    return { ready: false, reason: `Update the Companion holding ${name} to ${REPLY_VERSION} or later to reply from here.` };
  }
  const online = account.device_seen_at && now - Date.parse(account.device_seen_at) < ONLINE_MS;
  return { ready: true, accountName: name, online: Boolean(online) };
}

export async function companyReplyAccounts(sql, workspaceId) {
  return sql`
    SELECT a.id, a.platform, a.handle, a.display_name, a.enabled, a.credential_configured,
           d.id AS device_id, d.version AS device_version, d.last_seen_at AS device_seen_at
      FROM public.social_accounts a
      LEFT JOIN public.companion_devices d ON d.id = a.companion_device_id AND d.revoked_at IS NULL
     WHERE a.workspace_id = ${workspaceId} AND a.platform IN ('youtube', 'instagram', 'facebook', 'linkedin', 'x')`;
}

/** Queues the reply for the Companion. Returns nothing; the inbox shows "Sending…". */
export async function sendInboxReply(principal, { id, text, confirmAgain = false, accountId = "" }) {
  const sql = await platformSql();
  const workspaceId = principal.workspaceId;
  const [item] = await sql`SELECT * FROM public.social_inbox_items WHERE id = ${String(id || "")} AND workspace_id = ${workspaceId}`;
  if (!item) throw fail("That conversation was not found.", 404);
  const reply = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!reply) throw fail("Write a reply first.");
  const limit = MAX_REPLY[item.platform] || 2000;
  if (reply.length > limit) throw fail(`${LABELS[item.platform]} replies can be at most ${limit} characters.`);
  if (item.reply_status === "sending") throw fail("A reply to this is already being sent.");
  // A reply that may already be on the platform is only sent again on purpose.
  if (item.reply_status === "uncertain" && !confirmAgain) throw fail("The last reply may already be posted. Check the comment on the app first.", 409);

  const accounts = await companyReplyAccounts(sql, workspaceId);
  const account = chosenReplyAccount(item, accounts, String(accountId || ""));
  if (!account && replyChoices(item, accounts)) throw fail(`Choose which ${LABELS[item.platform]} account to reply as.`);
  const readiness = replyReadiness(item, account);
  if (!readiness.ready) throw fail(readiness.reason, 409);

  const jobId = `replyjob_${crypto.randomUUID().replaceAll("-", "")}`;
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO public.jobs (id, workspace_id, job_type, platform, account_id, requested_by_user_id, idempotency_key, priority, payload, max_attempts, created_by_username)
      VALUES (${jobId}, ${workspaceId}, 'reply.comment', ${item.platform}, ${account.id}, ${principal.userId || null},
              ${`inbox-reply:${item.id}:${Date.now()}`}, 60,
              ${tx.json({ itemId: item.id, permalink: item.permalink, authorName: item.author_name, commentText: item.body, replyText: reply })},
              1, ${principal.email || principal.userId || null})`;
    await tx`
      UPDATE public.social_inbox_items SET
        reply_status = 'sending', reply_text = ${reply}, reply_job_id = ${jobId},
        reply_message = ${readiness.online ? "Sending…" : "Waiting for the Companion to come online…"},
        reply_url = '', replied_by = ${principal.userId || null}, replied_at = NULL, updated_at = now()
      WHERE id = ${item.id}`;
  });
}

const FINISHED = new Set(["success", "failed", "uncertain", "cancelled", "reconnect_required"]);

/** Brings replies being sent up to date from their jobs. A sent reply closes the item. */
export async function refreshInboxReplies(workspaceId) {
  const sql = await platformSql();
  const rows = await sql`
    SELECT i.id, i.reply_job_id, i.replied_by, i.reply_message, j.status, j.message, j.error, r.result, r.error AS result_error
      FROM public.social_inbox_items i
      LEFT JOIN public.jobs j ON j.id = i.reply_job_id AND j.workspace_id = i.workspace_id
      LEFT JOIN public.job_results r ON r.job_id = j.id
     WHERE i.workspace_id = ${workspaceId} AND i.reply_status = 'sending'`;
  for (const row of rows) {
    if (!row.status) {
      await sql`UPDATE public.social_inbox_items SET reply_status = 'failed', reply_message = 'The reply went missing. Send it again.', updated_at = now() WHERE id = ${row.id} AND reply_status = 'sending'`;
      continue;
    }
    if (!FINISHED.has(row.status)) {
      const message = ["claimed", "running"].includes(row.status) ? "Sending…" : "Waiting for the Companion…";
      if (message !== row.reply_message) await sql`UPDATE public.social_inbox_items SET reply_message = ${message}, updated_at = now() WHERE id = ${row.id} AND reply_status = 'sending'`;
      continue;
    }
    if (row.status === "success") {
      await sql`
        UPDATE public.social_inbox_items SET
          reply_status = 'sent', reply_message = '', reply_url = ${String(row.result?.replyUrl || "").slice(0, 1000)}, replied_at = now(),
          status = 'done', done_by = replied_by, done_at = now(), snoozed_until = NULL, updated_at = now()
        WHERE id = ${row.id} AND reply_status = 'sending'`;
      continue;
    }
    const error = row.result_error || row.error || {};
    const reason = String(error.message || row.message || "The reply wasn't sent.").slice(0, 500);
    const status = row.status === "uncertain" ? "uncertain" : "failed";
    const message = row.status === "reconnect_required" ? "The account is signed out. Sign in again in the Companion, then send it again."
      : error.code === "account_busy" ? "The account was busy posting. Send it again in a minute."
        : reason;
    await sql`UPDATE public.social_inbox_items SET reply_status = ${status}, reply_message = ${message}, updated_at = now() WHERE id = ${row.id} AND reply_status = 'sending'`;
  }
}
