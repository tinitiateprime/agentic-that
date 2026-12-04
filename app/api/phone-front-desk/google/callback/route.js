import crypto from "node:crypto";
import { accessErrorResponse, assertPrincipalCapability, authorizeApiAccess, getCurrentPrincipal } from "@platform/server/access-control";
import { phoneFrontDeskIntegrationsEnabled } from "@platform/server/phone-front-desk-store";
import { exchangeGoogleCode, publicSiteOrigin, saveGoogleConnection, trustedSiteOrigin } from "@platform/server/phone-front-desk-google";
import { saveSheetsConnection } from "@platform/server/publishing-sheet-store";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function cookieValue(request, key) {
  const value = request.headers.get("cookie") || "";
  const pair = value.split(";").map((item) => item.trim()).find((item) => item.startsWith(`${key}=`));
  return pair ? pair.slice(key.length + 1) : "";
}

function sameSecret(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

function finish(request, outcome) {
  const url = new URL("/phone-front-desk", siteOrigin(request));
  url.searchParams.set("google", outcome);
  return new Response(null, {
    status: 302,
    headers: {
      location: url.toString(),
      "set-cookie": `pfd_google_oauth=; Path=/api/phone-front-desk/google/callback; HttpOnly; SameSite=Lax; Max-Age=0${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`,
      "cache-control": "no-store",
    },
  });
}

const SHEETS_COOKIE = "sheets_google_oauth";

/** Back on the public site (on Amplify the request URL is the internal server). */
function siteOrigin(request) {
  try { return publicSiteOrigin(request.url); } catch { return request.url; }
}

/** Back to Publishing → Google Sheet after connecting Google there. */
function finishSheets(request, outcome, site = "") {
  let origin;
  try { origin = trustedSiteOrigin(site, request.url); } catch { origin = siteOrigin(request); }
  const url = new URL("/publishing/sheet", origin);
  url.searchParams.set("google", outcome);
  return new Response(null, {
    status: 302,
    headers: {
      location: url.toString(),
      "set-cookie": `${SHEETS_COOKIE}=; Path=/api/phone-front-desk/google/callback; HttpOnly; SameSite=Lax; Max-Age=0${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`,
      "cache-control": "no-store",
    },
  });
}

/** Publishing → Google Sheet shares this Google callback address; its own cookie marks it. */
async function sheetsCallback(request, raw) {
  let site = "";
  try { site = String(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")).site || ""); } catch { site = ""; }
  try {
    const actor = await assertPrincipalCapability(
      await assertPrincipalCapability(await assertPrincipalCapability(await getCurrentPrincipal(), "publishing.view"), "publishing.content.create"),
      "publishing.schedule.manage",
    );
    let pending;
    try { pending = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")); }
    catch { return finishSheets(request, "expired", site); }
    const query = new URL(request.url).searchParams;
    if (!sameSecret(pending.state, query.get("state")) || pending.workspaceId !== actor.workspaceId || pending.userId !== actor.userId) {
      return finishSheets(request, "expired", site);
    }
    if (query.get("error")) return finishSheets(request, "denied", site);
    const grant = await exchangeGoogleCode("sheets", query.get("code"), pending.verifier, request.url, site);
    await saveSheetsConnection(actor, grant);
    return finishSheets(request, "connected", site);
  } catch (error) {
    try { return accessErrorResponse(error); } catch {
      console.error("Google Sheet connection failed", { status: Number(error?.status) || 500, message: error instanceof Error ? error.message : "Unknown error" });
      return finishSheets(request, "failed", site);
    }
  }
}

export async function GET(request) {
  // Only when this sign-in was started from the Sheet page (its state matches).
  const sheets = cookieValue(request, SHEETS_COOKIE);
  let sheetsState = "";
  try { sheetsState = JSON.parse(Buffer.from(sheets, "base64url").toString("utf8")).state; } catch { sheetsState = ""; }
  if (sheets && sameSecret(sheetsState, new URL(request.url).searchParams.get("state"))) return sheetsCallback(request, sheets);
  try {
    const actor = await assertPrincipalCapability(await authorizeApiAccess("messaging.ai-phone-front-desk", "configure"), "messaging.configure");
    if (!phoneFrontDeskIntegrationsEnabled()) return finish(request, "disabled");
    let pending;
    try { pending = JSON.parse(Buffer.from(cookieValue(request, "pfd_google_oauth"), "base64url").toString("utf8")); }
    catch { return finish(request, "expired"); }
    const query = new URL(request.url).searchParams;
    if (!sameSecret(pending.state, query.get("state")) || pending.workspaceId !== actor.workspaceId || pending.userId !== actor.userId) {
      return finish(request, "expired");
    }
    if (query.get("error")) return finish(request, "denied");
    const grant = await exchangeGoogleCode(pending.kind, query.get("code"), pending.verifier, request.url);
    await saveGoogleConnection(actor.workspaceId, pending.kind, grant);
    return finish(request, pending.kind === "calendar" ? "calendar-connected" : "mail-connected");
  } catch (error) {
    try { return accessErrorResponse(error); } catch {
      console.error("AI Phone Front Desk Google connection failed", { status: Number(error?.status) || 500, message: error instanceof Error ? error.message : "Unknown error" });
      return finish(request, "failed");
    }
  }
}
