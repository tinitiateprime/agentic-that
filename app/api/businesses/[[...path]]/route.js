import { accessErrorResponse, assertPrincipalCapability, getCurrentPrincipal, principalHasAccess } from "@platform/server/access-control";
import {
  changeBusiness,
  createBusiness,
  deleteBusiness,
  draftBusiness,
  getBusiness,
  listBusinesses,
  setStaffVoices,
} from "@platform/server/businesses-store";

// Business personas: the restaurants, shops and salons a workspace builds a
// solution around. Only the company uses it (Publishing access); a person with
// the "Persona (own posts only)" role doesn't see businesses.
//
//   GET    /api/businesses                 every business, the people, accounts and types
//   GET    /api/businesses/<id>            one business and its coming week of posts
//   POST   /api/businesses                 make one
//   POST   /api/businesses/draft           one line → a profile to check (AI)
//   PATCH  /api/businesses/<id>            change it
//   PUT    /api/businesses/<id>/staff      who posts for it
//   DELETE /api/businesses/<id>            remove it (its people and posts stay)

export const runtime = "nodejs";
export const maxDuration = 60;

function fail(error) {
  try {
    return accessErrorResponse(error);
  } catch {
    const status = Number(error?.status) || 400;
    if (status >= 500 || !error?.status) console.error("Business request failed", error);
    return Response.json({ message: error instanceof Error ? error.message : "The business request failed." }, { status: status >= 500 ? 500 : status });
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
  return assertPrincipalCapability(await getCurrentPrincipal(), "publishing.view");
}

/** Changing a business changes what gets posted, so it needs writing and scheduling rights. */
async function editor() {
  const principal = await viewer();
  return assertPrincipalCapability(await assertPrincipalCapability(principal, "publishing.content.create"), "publishing.schedule.manage");
}

const seer = (principal) => (app) => !app || principalHasAccess(principal, `publishing.${app}`, "view");

/** Linking a brand account needs posting access to that app. */
function assertAccountAccess(principal, accounts) {
  for (const [app, link] of Object.entries(accounts || {})) {
    if (!link) continue;
    if (!principalHasAccess(principal, `publishing.${app}`, "operate")) {
      throw Object.assign(new Error(`Your role can't post on ${app}, so it can't link a ${app} account to a business.`), { status: 403 });
    }
  }
}

export async function GET(_request, context) {
  try {
    const [id, extra] = await parts(context);
    const principal = await viewer();
    if (!id) return Response.json(await listBusinesses(principal.workspaceId, { canSee: seer(principal) }));
    if (!extra) return Response.json(await getBusiness(principal.workspaceId, id, { canSee: seer(principal) }));
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request, context) {
  try {
    const [id] = await parts(context);
    const principal = await editor();
    const input = await body(request);
    if (id === "draft") return Response.json({ draft: await draftBusiness(input) });
    if (id) return Response.json({ message: "Not found." }, { status: 404 });
    assertAccountAccess(principal, input.accounts);
    return Response.json(await createBusiness(principal, input), { status: 201 });
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(request, context) {
  try {
    const [id, extra] = await parts(context);
    if (!id || extra) return Response.json({ message: "Not found." }, { status: 404 });
    const principal = await editor();
    const input = await body(request);
    assertAccountAccess(principal, input.accounts);
    return Response.json(await changeBusiness(principal, id, input));
  } catch (error) {
    return fail(error);
  }
}

export async function PUT(request, context) {
  try {
    const [id, extra] = await parts(context);
    if (!id || extra !== "staff") return Response.json({ message: "Not found." }, { status: 404 });
    const principal = await editor();
    const input = await body(request);
    return Response.json(await setStaffVoices(principal, id, input.personaIds));
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(_request, context) {
  try {
    const [id, extra] = await parts(context);
    if (!id || extra) return Response.json({ message: "Not found." }, { status: 404 });
    const principal = await editor();
    return Response.json(await deleteBusiness(principal, id));
  } catch (error) {
    return fail(error);
  }
}
