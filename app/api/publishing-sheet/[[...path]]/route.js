import { accessErrorResponse, assertPrincipalCapability, getCurrentPrincipal } from "@platform/server/access-control";
import { createGoogleAuthorization, trustedSiteOrigin } from "@platform/server/phone-front-desk-google";
import { after } from "next/server";
import {
  authorizeSheetUploadParts,
  browserGoogleAccess,
  checkSheet,
  completeSheetUploadParts,
  finishSheetUpload,
  sheetHookWorkspace,
  startSheetUpload,
  createPostingSheet,
  disconnectSheets,
  importRowsToSheet,
  sheetOverview,
  syncCompanyDriveSharingIfDue,
  syncCompanyDriveSharing,
  myDriveFolders,
  setDriveEmail,
  driveTeam,
} from "@platform/server/publishing-sheet-store";
import { parseCsv, parseXlsx } from "@platform/social-analytics/parse-export";

// Publishing → Google Sheet. Anyone with Publishing access sees the sheet's
// state and can check it now; connecting Google, making the sheet, adding
// rows from Excel and disconnecting need writing and scheduling rights.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SHEETS_OAUTH_COOKIE = "sheets_google_oauth";
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

function fail(error) {
  try {
    return accessErrorResponse(error);
  } catch {
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error("Sheet request failed", error);
    return Response.json({ message: error instanceof Error ? error.message : "The sheet request failed." }, { status: status >= 500 && status !== 503 ? 500 : status });
  }
}

async function viewer() {
  return assertPrincipalCapability(await getCurrentPrincipal(), "publishing.view");
}

async function editor() {
  const principal = await viewer();
  return assertPrincipalCapability(await assertPrincipalCapability(principal, "publishing.content.create"), "publishing.schedule.manage");
}

function managesTeam(principal) {
  return Array.isArray(principal.capabilities) && principal.capabilities.includes("workspace.team.manage");
}

async function parts(context) {
  const params = await context.params;
  return (params?.path || []).map((value) => decodeURIComponent(String(value)));
}

/** Rows of an uploaded Excel or CSV file. */
async function gridOf(file) {
  if (!file || typeof file.arrayBuffer !== "function") throw Object.assign(new Error("Choose an Excel (.xlsx) or CSV file."), { status: 400 });
  if (file.size > MAX_IMPORT_BYTES) throw Object.assign(new Error("The file is larger than 5 MB."), { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = String(file.name || "").toLowerCase();
  if (name.endsWith(".csv")) return parseCsv(new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, ""));
  if (!name.endsWith(".xlsx") || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw Object.assign(new Error("Choose an Excel (.xlsx) or CSV file. Old .xls files: save as .xlsx first."), { status: 400 });
  const sheets = await parseXlsx(bytes);
  return sheets.find((rows) => rows.length > 1) || [];
}

export async function GET(request, context) {
  try {
    const [first] = await parts(context);
    if (!first) {
      const principal = await viewer();
      await syncCompanyDriveSharingIfDue(principal.workspaceId);
      // This person's own folder and the company's, to open in Google Drive.
      return Response.json({
        ...(await sheetOverview(principal.workspaceId)),
        myDrive: await myDriveFolders(principal),
        // Who manages the team sees each member's Google account for Drive.
        driveTeam: managesTeam(principal) ? await driveTeam(principal.workspaceId).catch(() => []) : null,
      });
    }
    if (first === "connect") {
      // Opened in the whole window (Google's sign-in can't show in a frame).
      const principal = await editor();
      // Back to the address they're on (agenticthat.com or www): the cookie below only lives there.
      const site = trustedSiteOrigin(new URL(request.url).searchParams.get("site"), request.url);
      const authorization = createGoogleAuthorization("sheets", request.url, site);
      const cookie = Buffer.from(JSON.stringify({ state: authorization.state, verifier: authorization.verifier, workspaceId: principal.workspaceId, userId: principal.userId, site })).toString("base64url");
      return new Response(null, {
        status: 302,
        headers: {
          location: authorization.url,
          // The Google callback address is shared with Phone AI; this cookie marks a Sheet connection.
          "set-cookie": `${SHEETS_OAUTH_COOKIE}=${cookie}; Path=/api/phone-front-desk/google/callback; HttpOnly; SameSite=Lax; Max-Age=600${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`,
          "cache-control": "no-store",
        },
      });
    }
    if (first === "access") return Response.json(await browserGoogleAccess((await editor()).workspaceId), { headers: { "cache-control": "no-store" } });
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request, context) {
  try {
    const [first, second, third, fourth] = await parts(context);
    // Google Drive: the sheet changed. Signed per workspace and watch; no login.
    if (first === "hook") {
      const workspaceId = await sheetHookWorkspace({
        channelId: request.headers.get("x-goog-channel-id"),
        token: request.headers.get("x-goog-channel-token"),
        state: request.headers.get("x-goog-resource-state"),
      });
      if (workspaceId) after(() => checkSheet(workspaceId, { force: true, queue: true }).catch((error) => console.warn("Sheet check after a Drive notice failed", error?.message)));
      return new Response(null, { status: 200 });
    }
    // A photo or video uploaded on the Sheet page, straight to private storage (it also goes to Drive).
    if (first === "uploads") {
      const principal = await editor();
      const input = await request.json().catch(() => ({}));
      if (second === "start") return Response.json(await startSheetUpload(principal, input), { status: 201 });
      if (second && third === "parts" && fourth === "authorize") return Response.json(await authorizeSheetUploadParts(principal, second, input));
      if (second && third === "parts" && fourth === "complete") return Response.json(await completeSheetUploadParts(principal, second, input));
      if (second && third === "finish") return Response.json(await finishSheetUpload(principal, second, input));
    }
    if (first === "check") return Response.json(await checkSheet((await viewer()).workspaceId, { force: true }));
    // The Google account someone opens the company's Drive folder with: their
    // own, or (for who manages the team) anyone's.
    if (first === "drive-email") {
      const principal = await viewer();
      const input = await request.json().catch(() => ({}));
      const userId = input.userId && input.userId !== principal.userId ? String(input.userId) : principal.userId;
      if (userId !== principal.userId && !managesTeam(principal)) {
        return Response.json({ message: "Only who manages the team can set someone else's Google account." }, { status: 403 });
      }
      await setDriveEmail(principal.workspaceId, userId, input.email);
      return Response.json({
        ...(await sheetOverview(principal.workspaceId)),
        myDrive: await myDriveFolders(principal),
        driveTeam: managesTeam(principal) ? await driveTeam(principal.workspaceId).catch(() => []) : null,
      });
    }
    if (first === "create") {
      const principal = await editor();
      const input = await request.json().catch(() => ({}));
      const made = await createPostingSheet(principal, { companyName: principal.businessName || principal.name, timeZone: input.timeZone, language: input.language });
      // The team's folders and sharing, after the answer.
      after(() => syncCompanyDriveSharing(principal.workspaceId));
      return Response.json(made, { status: 201 });
    }
    if (first === "import") {
      const principal = await editor();
      const form = await request.formData();
      const result = await importRowsToSheet(principal, await gridOf(form.get("file")));
      return Response.json({ ...result, ...(await checkSheet(principal.workspaceId, { force: true })) });
    }
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE() {
  try {
    return Response.json(await disconnectSheets(await editor()));
  } catch (error) {
    return fail(error);
  }
}
