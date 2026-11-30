import { accessErrorResponse, authorizeOpenServiceApi } from "@platform/server/access-control";
import { companionUpdateStatus, queueAccountCheck } from "@platform/server/companion-updates";

export const runtime = "nodejs";

// The company's Companions that are behind the newest release, and accounts
// whose daily check found a problem, for the banners on every page.
export async function GET() {
  try {
    const principal = await authorizeOpenServiceApi();
    if (!principal.workspaceId) return Response.json({ latestVersion: "", outdated: [], accountProblems: [] });
    return Response.json(await companionUpdateStatus(principal.workspaceId), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    try { return accessErrorResponse(error); } catch {
      return Response.json({ latestVersion: "", outdated: [], accountProblems: [] });
    }
  }
}

// "Check again": run an account's check now.
export async function POST(request) {
  try {
    const principal = await authorizeOpenServiceApi();
    if (!principal.workspaceId) throw Object.assign(new Error("Join a company workspace first."), { status: 403 });
    const body = await request.json().catch(() => ({}));
    return Response.json(await queueAccountCheck(principal.workspaceId, body.accountId));
  } catch (error) {
    try { return accessErrorResponse(error); } catch {
      return Response.json({ error: error instanceof Error ? error.message : "That didn't work. Try again." }, { status: error?.status || 400 });
    }
  }
}
