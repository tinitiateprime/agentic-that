import { accessErrorResponse, assertPrincipalCapability, authorizeApiCapability, principalHasAccess } from "@platform/server/access-control";
import {
  addPersonaRows,
  applyCompanionPersonaChanges,
  authenticatePersonaCompanion,
  companionPersonaState,
  createPersona,
  deletePersona,
  deletePersonaRow,
  editPersonaRow,
  getPersonaView,
  listPersonaViews,
  personaAccountChoices,
  releasePersonaHolds,
  requestPersonaFill,
  updatePersona,
} from "@platform/server/personas-store";

// Publishing → Personas. The website manages personas and their schedules;
// the paired Companion (signed with its pairing token) reads them to write
// each persona's Excel sheet and sends back edits and AI-written posts.

export const runtime = "nodejs";
export const maxDuration = 60;

function fail(error) {
  try {
    return accessErrorResponse(error);
  } catch {
    const status = Number(error?.status) || 400;
    if (status >= 500 || !error?.status) console.error("Personas request failed", error);
    return Response.json({ message: error instanceof Error ? error.message : "The persona request failed." }, { status: status >= 500 ? 500 : status });
  }
}

async function parts(context) {
  const params = await context.params;
  return (params?.path || []).map((value) => decodeURIComponent(String(value)));
}

async function body(request) {
  return request.json().catch(() => ({}));
}

async function viewer() {
  return authorizeApiCapability("publishing.view");
}

/** Changing personas schedules posts, so it needs both writing and scheduling rights. */
async function editor() {
  const principal = await authorizeApiCapability("publishing.content.create");
  return assertPrincipalCapability(principal, "publishing.schedule.manage");
}

/** Linking a persona to an app's account needs posting access to that app. */
function assertAccountAccess(principal, accounts) {
  for (const [app, link] of Object.entries(accounts || {})) {
    if (!link) continue;
    if (!principalHasAccess(principal, `publishing.${app}`, "operate")) {
      throw Object.assign(new Error(`Your role can't post on ${app}, so it can't link a ${app} account to a persona.`), { status: 403 });
    }
  }
}

async function companion(request) {
  const header = request.headers.get("authorization") || "";
  return authenticatePersonaCompanion(header.startsWith("Bearer ") ? header.slice(7) : "");
}

export async function GET(request, context) {
  try {
    const [first, second] = await parts(context);
    if (first === "companion") {
      const device = await companion(request);
      return Response.json(await companionPersonaState(device.workspaceId));
    }
    const principal = await viewer();
    if (!first) {
      const [personas, accounts] = await Promise.all([listPersonaViews(principal.workspaceId), personaAccountChoices(principal.workspaceId)]);
      return Response.json({ personas, accounts });
    }
    if (!second) return Response.json({ persona: await getPersonaView(principal.workspaceId, first) });
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request, context) {
  try {
    const [first, second] = await parts(context);
    if (first === "companion") {
      const device = await companion(request);
      if (!second) return Response.json({ message: "Choose a persona." }, { status: 400 });
      return Response.json(await applyCompanionPersonaChanges(device.workspaceId, second, await body(request)));
    }
    const principal = await editor();
    const input = await body(request);
    if (!first) {
      assertAccountAccess(principal, input.accounts);
      return Response.json({ persona: await createPersona(principal, input) }, { status: 201 });
    }
    if (second === "rows") return Response.json({ persona: await addPersonaRows(principal, first, input.rows || input) });
    if (second === "release") return Response.json({ persona: await releasePersonaHolds(principal, first) });
    if (second === "fill") return Response.json({ persona: await requestPersonaFill(principal, first) });
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(request, context) {
  try {
    const [personaId, section, rowId] = await parts(context);
    const principal = await editor();
    const input = await body(request);
    if (personaId && !section) {
      assertAccountAccess(principal, input.accounts);
      return Response.json({ persona: await updatePersona(principal, personaId, input) });
    }
    if (personaId && section === "rows" && rowId) return Response.json({ persona: await editPersonaRow(principal, personaId, rowId, input) });
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request, context) {
  try {
    const [personaId, section, rowId] = await parts(context);
    const principal = await editor();
    if (personaId && !section) return Response.json(await deletePersona(principal, personaId));
    if (personaId && section === "rows" && rowId) return Response.json({ persona: await deletePersonaRow(principal, personaId, rowId) });
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}
