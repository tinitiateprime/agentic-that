import { accessErrorResponse, assertPrincipalCapability, authorizeApiCapability, principalHasAccess } from "@platform/server/access-control";
import { publishingMediaResponse } from "@platform/server/publishing-media-response";
import {
  addPersonaMedia,
  addPersonaRows,
  applyCompanionPersonaChanges,
  authenticatePersonaCompanion,
  changeRowPicture,
  companionAuthorizeMediaParts,
  companionCompleteMediaParts,
  companionFinishMedia,
  companionPersonaState,
  companionPictureFailed,
  companionStartMedia,
  personaMediaRecord,
  createPersona,
  deletePersona,
  deletePersonaRow,
  editPersonaRow,
  getPersonaView,
  listPersonaViews,
  companyPostPlatform,
  moveCompanyPost,
  personaAccountChoices,
  personaCalendar,
  releasePersonaHolds,
  requestPersonaFill,
  setCompanyPostPillar,
  setPersonaRowPillar,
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
    const [first, second, third, fourth] = await parts(context);
    if (first === "companion") {
      const device = await companion(request);
      // A stored photo or video, for the AI to look at when it rewrites a caption.
      if (second && third === "media" && fourth) return publishingMediaResponse(request, await personaMediaRecord(device.workspaceId, second, fourth));
      return Response.json(await companionPersonaState(device.workspaceId));
    }
    const principal = await viewer();
    // Personas → Content calendar: only the apps this person's role can see.
    if (first === "calendar" && !second) {
      return Response.json(await personaCalendar(principal.workspaceId, { canSee: (app) => !app || principalHasAccess(principal, `publishing.${app}`, "view") }));
    }
    if (first && second === "media" && third) return publishingMediaResponse(request, await personaMediaRecord(principal.workspaceId, first, third));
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
    const [first, second, third, fourth, fifth, sixth] = await parts(context);
    if (first === "companion") {
      const device = await companion(request);
      if (!second) return Response.json({ message: "Choose a persona." }, { status: 400 });
      const input = await body(request);
      // Storing a picture card, an AI picture or a dropped file: start, parts, finish.
      if (third === "media" && fourth === "start") return Response.json(await companionStartMedia(device.workspaceId, second, input), { status: 201 });
      if (third === "media" && fourth && fifth === "parts" && sixth === "authorize") return Response.json(await companionAuthorizeMediaParts(device.workspaceId, second, fourth, input));
      if (third === "media" && fourth && fifth === "parts" && sixth === "complete") return Response.json(await companionCompleteMediaParts(device.workspaceId, second, fourth, input));
      if (third === "media" && fourth && fifth === "finish") return Response.json(await companionFinishMedia(device.workspaceId, second, fourth, input));
      if (third === "rows" && fourth && fifth === "picture-failed") return Response.json({ persona: await companionPictureFailed(device.workspaceId, second, fourth, input.reason) });
      return Response.json(await applyCompanionPersonaChanges(device.workspaceId, second, input));
    }
    const principal = await editor();
    const input = await body(request);
    if (first && second === "media") return Response.json({ persona: await addPersonaMedia(principal, first, input) });
    if (first && second === "rows" && third && fourth === "picture") return Response.json({ persona: await changeRowPicture(principal, first, third, input) });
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
    const [personaId, section, rowId, fourth] = await parts(context);
    const principal = await editor();
    const input = await body(request);
    // The calendar: label a post made in Publishing, or move it to another day.
    if (personaId === "calendar" && section === "posts" && rowId) {
      const platform = await companyPostPlatform(principal.workspaceId, rowId);
      if (platform && !principalHasAccess(principal, `publishing.${platform}`, "operate")) {
        throw Object.assign(new Error(`Your role can't post on ${platform}, so it can't change this post.`), { status: 403 });
      }
      if (input.pillar !== undefined) return Response.json(await setCompanyPostPillar(principal, rowId, input.pillar));
      return Response.json(await moveCompanyPost(principal, rowId, input.scheduledAt));
    }
    if (personaId && section === "rows" && rowId && fourth === "label") {
      return Response.json(await setPersonaRowPillar(principal, personaId, rowId, input.pillar));
    }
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
