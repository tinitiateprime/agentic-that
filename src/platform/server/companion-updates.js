// Which of a company's Companions are behind the newest release. QA builds
// can't update themselves, so the website tells the company, naming the
// computer and both versions.

const RECENT_MS = 14 * 86400000;

function parts(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(value || "").trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

/** -1, 0 or 1; unreadable versions count as equal (never warned about). */
export function compareVersions(left, right) {
  const a = parts(left);
  const b = parts(right);
  if (!a || !b) return 0;
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

/**
 * The company's Companions, seen in the last 14 days, that are older than
 * `latestVersion`. "behind" is "major" when a whole feature release or more
 * behind (2.14 → 2.16), otherwise "patch".
 */
export function outdatedCompanions(devices, latestVersion, now = Date.now()) {
  if (!parts(latestVersion)) return [];
  const [latestMajor, latestMinor] = parts(latestVersion);
  return devices
    .filter((device) => !device.revoked_at && Date.parse(device.last_seen_at || "") > now - RECENT_MS)
    .filter((device) => compareVersions(device.version, latestVersion) < 0)
    .map((device) => {
      const [major, minor] = parts(device.version);
      return {
        id: device.id,
        label: String(device.label || "Workspace Companion"),
        version: device.version,
        platform: device.platform || "",
        lastSeenAt: device.last_seen_at,
        behind: major < latestMajor || minor < latestMinor ? "major" : "patch",
      };
    })
    .sort((left, right) => compareVersions(left.version, right.version));
}

const PLATFORM_LABELS = { facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", x: "X", youtube: "YouTube", reddit: "Reddit" };

/**
 * Accounts whose latest daily check (within 36 hours) failed. A check that
 * couldn't run because the account was busy posting isn't a problem.
 */
export function accountProblems(rows) {
  return rows
    .filter((row) => row.status === "failed")
    .filter((row) => !["account_busy", "unsupported"].includes(row.error?.code))
    .map((row) => ({
      accountId: row.account_id,
      platform: row.platform,
      platformLabel: PLATFORM_LABELS[row.platform] || row.platform,
      account: String(row.display_name || row.handle || "").slice(0, 80),
      step: row.error?.step === "signed_in" ? "signed_in" : "post_window",
      message: String(row.error?.message || row.message || "").slice(0, 300),
      checkedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    }));
}

export async function companionUpdateStatus(workspaceId) {
  const [{ getDatabaseSql }, { getCompanionRelease }] = await Promise.all([
    import("../../../lib/database-document-store.js"),
    import("./companion-releases.js"),
  ]);
  const sql = await getDatabaseSql();
  const [devices, release, checks] = await Promise.all([
    sql`SELECT id, label, version, platform, last_seen_at, revoked_at FROM public.companion_devices
         WHERE workspace_id = ${workspaceId} AND revoked_at IS NULL`,
    getCompanionRelease().catch(() => null),
    sql`SELECT DISTINCT ON (j.account_id) j.account_id, j.platform, j.status, j.message, j.completed_at, r.error, a.display_name, a.handle
          FROM public.jobs j
          JOIN public.social_accounts a ON a.id = j.account_id AND a.workspace_id = j.workspace_id AND a.enabled
          LEFT JOIN public.job_results r ON r.job_id = j.id
         WHERE j.workspace_id = ${workspaceId} AND j.job_type = 'check.account'
           AND j.created_at > now() - interval '36 hours'
         ORDER BY j.account_id, j.created_at DESC`.catch(() => []),
  ]);
  const latestVersion = release?.version || "";
  return {
    latestVersion,
    downloadUrl: "/companion/download",
    outdated: outdatedCompanions(devices, latestVersion),
    accountProblems: accountProblems(checks),
  };
}

/** Runs an account's check again now (after the person fixed what it found). */
export async function queueAccountCheck(workspaceId, accountId) {
  const { getDatabaseSql } = await import("../../../lib/database-document-store.js");
  const sql = await getDatabaseSql();
  const [account] = await sql`SELECT id, platform FROM public.social_accounts
    WHERE id = ${String(accountId || "")} AND workspace_id = ${workspaceId} AND enabled`;
  if (!account) throw Object.assign(new Error("That account isn't in this company."), { status: 404 });
  const [active] = await sql`SELECT id FROM public.jobs WHERE workspace_id = ${workspaceId} AND account_id = ${account.id}
    AND job_type = 'check.account' AND status IN ('queued', 'waiting_for_companion', 'claimed', 'running')`;
  if (active) return { queued: false };
  const id = `checkjob_${crypto.randomUUID().replaceAll("-", "")}`;
  await sql`INSERT INTO public.jobs(id, workspace_id, job_type, platform, account_id, idempotency_key, priority, payload, max_attempts)
    VALUES (${id}, ${workspaceId}, 'check.account', ${account.platform}, ${account.id},
            ${`account-check:${account.id}:${Date.now()}`}, 50, ${sql.json({ source: "account-check", requested: true })}, 1)`;
  return { queued: true };
}
