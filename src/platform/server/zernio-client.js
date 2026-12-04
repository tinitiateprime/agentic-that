import { Zernio } from "@zernio/node";
import { getDatabaseSql } from "../../../lib/database-document-store.js";

// Zernio (https://zernio.com), the hosted social API AgenticThat uses for
// Reddit publishing and Google Business Profile. Zernio owns the app
// registrations, OAuth and token refresh; AgenticThat keeps only Zernio ids.
// Each workspace has one Zernio profile, which its connected accounts belong to.

function zernioError(message, status = 503) {
  return Object.assign(new Error(message), { status });
}

export function zernioConfigured() {
  return Boolean(String(process.env.ZERNIO_API_KEY || "").trim());
}

let client = null;
/** The Zernio client. `what` names the feature in the error when the key is missing. */
export function zernio(what = "This") {
  if (!zernioConfigured()) throw zernioError(`${what} is not configured. Add ZERNIO_API_KEY.`);
  client ||= new Zernio({ apiKey: process.env.ZERNIO_API_KEY.trim(), timeout: 120_000 });
  return client;
}

/** The workspace's Zernio profile id, made the first time it's needed. */
export async function workspaceZernioProfileId(workspaceId, what = "This") {
  const sql = await getDatabaseSql();
  const [existing] = await sql`SELECT profile_id FROM public.publishing_zernio_profiles WHERE workspace_id = ${String(workspaceId)}`;
  if (existing) return existing.profile_id;
  // The idempotency key makes concurrent first connections share one profile.
  const { data } = await zernio(what).profiles.createProfile({
    body: { name: `AgenticThat ${workspaceId}`.slice(0, 100), description: "Managed by AgenticThat publishing" },
    headers: { "Idempotency-Key": `agenticthat-profile-${workspaceId}` },
  });
  const profileId = data?.profile?._id;
  if (!profileId) throw zernioError("Zernio did not create a profile for this workspace.", 502);
  await sql`
    INSERT INTO public.publishing_zernio_profiles (workspace_id, profile_id)
    VALUES (${String(workspaceId)}, ${profileId})
    ON CONFLICT (workspace_id) DO NOTHING`;
  const [stored] = await sql`SELECT profile_id FROM public.publishing_zernio_profiles WHERE workspace_id = ${String(workspaceId)}`;
  return stored.profile_id;
}
