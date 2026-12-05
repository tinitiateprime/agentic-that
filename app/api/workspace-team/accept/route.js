import { platformSessionCookieHeader } from "@platform/server/auth-store";
import { linkPersonaMemberOnAccept } from "@platform/server/personas-store";
import { syncCompanyDriveSharing } from "@platform/server/publishing-sheet-store";
import { acceptWorkspaceInvitation, previewWorkspaceInvitation } from "@platform/server/workspace-team-store";

export async function GET(request) {
  try {
    const token = new URL(request.url).searchParams.get("token") || "";
    return Response.json(await previewWorkspaceInvitation(token));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "This invitation is invalid." }, { status: 400 });
  }
}

export async function POST(request) {
  try {
    const { token, name, password } = await request.json();
    const accepted = await acceptWorkspaceInvitation({ token, name, password });
    // An invitation for a persona: this login is now that persona's person.
    // (If this fails, they're linked the first time they open Personas.)
    let next = "/apps";
    if (accepted.invitation?.personaId) {
      next = "/personas";
      await linkPersonaMemberOnAccept(accepted.invitation.workspaceId, accepted.invitation.personaId, {
        userId: String(accepted.user.id),
        email: accepted.invitation.email,
      }).catch((error) => console.error("Linking the persona's login failed", error instanceof Error ? error.message : error));
    }
    // The company's AgenticThat folder in Google Drive opens for them too.
    await syncCompanyDriveSharing(accepted.invitation.workspaceId);
    const response = Response.json({ ok: true, user: accepted.user, next });
    response.headers.append("Set-Cookie", platformSessionCookieHeader(accepted.token));
    return response;
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to accept this invitation." }, { status: 400 });
  }
}
