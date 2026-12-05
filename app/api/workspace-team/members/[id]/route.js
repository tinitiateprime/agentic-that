import { accessErrorResponse, authorizeApiCapability } from "@platform/server/access-control";
import { syncCompanyDriveSharing } from "@platform/server/publishing-sheet-store";
import { removeWorkspaceMember, updateWorkspaceMember } from "@platform/server/workspace-team-store";

function failure(error) {
  try { return accessErrorResponse(error); } catch {
    return Response.json({ error: error instanceof Error ? error.message : "The member operation failed." }, { status: 400 });
  }
}

export async function PATCH(request, { params }) {
  try {
    const principal = await authorizeApiCapability("workspace.team.manage");
    const { id } = await params;
    const member = await updateWorkspaceMember(principal, id, await request.json());
    // A new role or a suspension changes who can open the company's Drive folder.
    await syncCompanyDriveSharing(principal.workspaceId);
    return Response.json({ member });
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(_request, { params }) {
  try {
    const principal = await authorizeApiCapability("workspace.team.manage");
    const { id } = await params;
    const removed = await removeWorkspaceMember(principal, id);
    await syncCompanyDriveSharing(principal.workspaceId);
    return Response.json(removed);
  } catch (error) {
    return failure(error);
  }
}
