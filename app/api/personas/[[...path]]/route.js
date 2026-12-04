import { accessErrorResponse, assertPrincipalCapability, getCurrentPrincipal, principalHasAccess, principalHasCapability } from "@platform/server/access-control";
import { PERSONA_ROLE_ID, PERSONA_SELF_CAPABILITY } from "@platform/access-catalog";
import { after } from "next/server";
import { publishingMediaResponse } from "@platform/server/publishing-media-response";
import { checkSheetIfDue } from "@platform/server/publishing-sheet-store";
import { cancelWorkspaceInvitation, inviteWorkspaceMember, resendWorkspaceInvitation } from "@platform/server/workspace-team-store";
import {
  addPersonaMedia,
  addPersonaRows,
  applyCompanionPersonaChanges,
  authenticatePersonaCompanion,
  changeRowPicture,
  clearPersonaMember,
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
  memberPersonaIds,
  moveCompanyPost,
  personaAccountChoices,
  personaCalendar,
  personaMember,
  personaProfileFileId,
  releasePersonaHolds,
  requestPersonaFill,
  setCompanyPostPillar,
  setPersonaMember,
  setPersonaRowPillar,
  updatePersona,
  updatePersonaInvitation,
} from "@platform/server/personas-store";
import { withInvitationEmail } from "../../workspace-team/invitation-email";
import { personaPostOwnership } from "@platform/server/businesses-store";
import { ownsPost } from "@platform/personas/business-model";
import {
  chooseFace,
  discardDraft,
  draftImage,
  editDraft,
  newFaces,
  profileDraft,
  profileOverview,
  profilePhoto,
  redoPhotos,
  saveDraft,
  startProfile,
} from "@platform/server/persona-profile-store";

// Personas. The website manages personas and their schedules; the paired
// Companion (signed with its pairing token) reads them to write each
// persona's Excel sheet and sends back edits and AI-written posts.
//
// Two kinds of people use it:
//   the company   — Publishing access: every persona, the brand, settings
//   the person    — the "Persona (own posts only)" role: only the personas
//                   they're linked to, and only their posts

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

const forbidden = (message = "You can only change your own posts.") => Object.assign(new Error(message), { status: 403 });

async function parts(context) {
  const params = await context.params;
  return (params?.path || []).map((value) => decodeURIComponent(String(value)));
}

async function body(request) {
  return request.json().catch(() => ({}));
}

/**
 * Who's asking: the company (Publishing access) or a person (their own
 * personas only). `own` is null for the company, else the persona ids.
 */
async function caller() {
  const principal = await getCurrentPrincipal();
  const company = principalHasCapability(principal, "publishing.view");
  const checked = await assertPrincipalCapability(principal, company ? "publishing.view" : PERSONA_SELF_CAPABILITY);
  return { principal: checked, own: company ? null : await memberPersonaIds(checked) };
}

/** Changing personas schedules posts, so the company needs both writing and scheduling rights. */
function canEditAll(principal) {
  return principalHasCapability(principal, "publishing.content.create") && principalHasCapability(principal, "publishing.schedule.manage");
}

/** The company with editing rights; a person can't do this. */
async function companyEditor() {
  const { principal, own } = await caller();
  if (own) throw forbidden("Only the company can do this.");
  return assertPrincipalCapability(await assertPrincipalCapability(principal, "publishing.content.create"), "publishing.schedule.manage");
}

/** The company with editing rights, or the person this persona belongs to. */
async function editorOf(personaId) {
  const { principal, own } = await caller();
  if (own) {
    if (!own.includes(personaId)) throw forbidden();
    return principal;
  }
  if (!canEditAll(principal)) return assertPrincipalCapability(principal, "publishing.content.create").then((value) => assertPrincipalCapability(value, "publishing.schedule.manage"));
  return principal;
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

/** Inviting a person to log in needs the company's team rights too. */
async function inviter() {
  const principal = await companyEditor();
  return assertPrincipalCapability(principal, "workspace.team.manage");
}

/** Invites the person to log in as this persona, or links them if they're already in the company. */
async function invitePerson(principal, personaId, email) {
  try {
    const invitation = await withInvitationEmail(principal, await inviteWorkspaceMember(principal, { email, roleIds: [PERSONA_ROLE_ID], personaId }));
    const persona = await setPersonaMember(principal, personaId, { email: invitation.email, invitationId: invitation.id });
    return { persona, invitation: { email: invitation.email, emailSent: invitation.emailSent, emailError: invitation.emailError || "", acceptUrl: invitation.emailSent ? "" : invitation.acceptUrl } };
  } catch (error) {
    // Someone already in the company: link them; their roles stay as they are.
    if (/already a workspace member/i.test(error?.message || "")) {
      const persona = await setPersonaMember(principal, personaId, { email });
      return { persona, linked: true };
    }
    throw error;
  }
}

export async function GET(request, context) {
  try {
    const [first, second, third, fourth] = await parts(context);
    if (first === "companion") {
      const device = await companion(request);
      // A stored photo or video, for the AI to look at when it rewrites a caption.
      if (second && third === "media" && fourth) return publishingMediaResponse(request, await personaMediaRecord(device.workspaceId, second, fourth));
      // The desktop helper calls this every minute: the Google Sheet gets checked every few minutes from it.
      after(() => checkSheetIfDue(device.workspaceId));
      return Response.json(await companionPersonaState(device.workspaceId));
    }
    // Making a persona from a role: the drafts, and how one is doing.
    if (first === "profiles") {
      const principal = await companyEditor();
      // A picture Gemini made for a draft.
      if (second && third === "image" && fourth) {
        const bytes = await draftImage(principal.workspaceId, second, fourth);
        return new Response(bytes, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
      }
      return Response.json(second ? { draft: await profileDraft(principal.workspaceId, second) } : await profileOverview(principal.workspaceId));
    }
    const { principal, own } = await caller();
    const canSee = (app) => !app || principalHasAccess(principal, `publishing.${app}`, "view");
    // Personas → Content calendar: only the apps this person's role can see, and a person only their own posts.
    if (first === "calendar" && !second) {
      const calendar = await personaCalendar(principal.workspaceId, { canSee, personaIds: own });
      // Inside a business persona: only its people and its own brand posts.
      const businessId = new URL(request.url).searchParams.get("business");
      if (businessId && !own) {
        const ownership = await personaPostOwnership(principal.workspaceId, businessId);
        return Response.json({
          ...calendar,
          people: calendar.people.filter((person) => ownership.personaIds.has(person.id)),
          posts: calendar.posts.filter((post) => ownsPost(ownership, post)),
          self: false,
        });
      }
      return Response.json({ ...calendar, self: Boolean(own) });
    }
    if (first && own && !own.includes(first)) throw forbidden("This isn't your persona.");
    if (first && second === "media" && third) return publishingMediaResponse(request, await personaMediaRecord(principal.workspaceId, first, third));
    // The persona's profile photo (0) or photo 1–4, from the company's Google Drive.
    if (first && second === "photo" && third) {
      const photo = await profilePhoto(principal.workspaceId, await personaProfileFileId(principal.workspaceId, first, third));
      return new Response(photo.bytes, {
        headers: { "content-type": /^image\//.test(photo.mimeType) ? photo.mimeType : "image/jpeg", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" },
      });
    }
    if (!first) {
      if (own) {
        const personas = (await listPersonaViews(principal.workspaceId)).filter((persona) => own.includes(persona.id));
        return Response.json({ personas, accounts: [], self: true });
      }
      const [personas, accounts] = await Promise.all([listPersonaViews(principal.workspaceId), personaAccountChoices(principal.workspaceId)]);
      return Response.json({ personas, accounts, self: false });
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
    const input = await body(request);
    if (first === "profiles") {
      const principal = await companyEditor();
      if (!second) return Response.json({ draft: await startProfile(principal, input) }, { status: 201 });
      if (third === "face") return Response.json({ draft: await chooseFace(principal, second, input.index) });
      if (third === "faces") return Response.json({ draft: await newFaces(principal, second) });
      if (third === "photos") return Response.json({ draft: await redoPhotos(principal, second) });
      if (third === "save") return Response.json(await saveDraft(principal, second, input), { status: 201 });
      return Response.json({ message: "Not found." }, { status: 404 });
    }
    if (!first) {
      const principal = await companyEditor();
      assertAccountAccess(principal, input.accounts);
      return Response.json({ persona: await createPersona(principal, input) }, { status: 201 });
    }

    // The person's own login: invite, send again.
    if (second === "invite") {
      const principal = await inviter();
      if (third === "resend") {
        const member = await personaMember(principal.workspaceId, first);
        if (!member?.invitationId || member.userId) throw Object.assign(new Error("There's no waiting invitation to send again."), { status: 400 });
        const invitation = await withInvitationEmail(principal, await resendWorkspaceInvitation(principal, member.invitationId));
        const persona = await updatePersonaInvitation(principal, first, invitation.id);
        return Response.json({ persona, invitation: { email: invitation.email, emailSent: invitation.emailSent, emailError: invitation.emailError || "", acceptUrl: invitation.emailSent ? "" : invitation.acceptUrl } });
      }
      await getPersonaView(principal.workspaceId, first);
      return Response.json(await invitePerson(principal, first, input.email), { status: 201 });
    }

    if (second === "fill") {
      const principal = await companyEditor();
      return Response.json({ persona: await requestPersonaFill(principal, first) });
    }

    const principal = await editorOf(first);
    // Uploading a photo or video for this persona, straight to storage: start, parts, then media or picture.
    if (second === "uploads" && third === "start") return Response.json(await companionStartMedia(principal.workspaceId, first, input), { status: 201 });
    if (second === "uploads" && third && fourth === "parts" && fifth === "authorize") return Response.json(await companionAuthorizeMediaParts(principal.workspaceId, first, third, input));
    if (second === "uploads" && third && fourth === "parts" && fifth === "complete") return Response.json(await companionCompleteMediaParts(principal.workspaceId, first, third, input));
    if (second === "media") return Response.json({ persona: await addPersonaMedia(principal, first, input) });
    if (second === "rows" && third && fourth === "picture") return Response.json({ persona: await changeRowPicture(principal, first, third, input) });
    if (second === "rows") return Response.json({ persona: await addPersonaRows(principal, first, input.rows || input) });
    if (second === "release") return Response.json({ persona: await releasePersonaHolds(principal, first) });
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(request, context) {
  try {
    const [personaId, section, rowId, fourth] = await parts(context);
    const input = await body(request);
    if (personaId === "profiles" && section) {
      const principal = await companyEditor();
      return Response.json({ draft: await editDraft(principal, section, input) });
    }
    // The calendar: label a post made in Publishing, or move it to another day.
    if (personaId === "calendar" && section === "posts" && rowId) {
      const principal = await companyEditor();
      const platform = await companyPostPlatform(principal.workspaceId, rowId);
      if (platform && !principalHasAccess(principal, `publishing.${platform}`, "operate")) {
        throw Object.assign(new Error(`Your role can't post on ${platform}, so it can't change this post.`), { status: 403 });
      }
      if (input.pillar !== undefined) return Response.json(await setCompanyPostPillar(principal, rowId, input.pillar));
      return Response.json(await moveCompanyPost(principal, rowId, input.scheduledAt));
    }
    if (personaId && section === "rows" && rowId && fourth === "label") {
      const principal = await editorOf(personaId);
      return Response.json(await setPersonaRowPillar(principal, personaId, rowId, input.pillar));
    }
    if (personaId && !section) {
      const principal = await companyEditor();
      assertAccountAccess(principal, input.accounts);
      return Response.json({ persona: await updatePersona(principal, personaId, input) });
    }
    if (personaId && section === "rows" && rowId) {
      const principal = await editorOf(personaId);
      return Response.json({ persona: await editPersonaRow(principal, personaId, rowId, input) });
    }
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request, context) {
  try {
    const [personaId, section, rowId] = await parts(context);
    if (personaId === "profiles" && section) {
      const principal = await companyEditor();
      return Response.json(await discardDraft(principal, section));
    }
    if (personaId && section === "invite") {
      // Stops the person's login being this persona: a waiting invitation is cancelled.
      const principal = await inviter();
      const before = await clearPersonaMember(principal, personaId);
      if (before?.invitationId && !before.userId) await cancelWorkspaceInvitation(principal, before.invitationId).catch(() => undefined);
      return Response.json({ persona: await getPersonaView(principal.workspaceId, personaId), joined: Boolean(before?.userId) });
    }
    if (personaId && !section) {
      const principal = await companyEditor();
      return Response.json(await deletePersona(principal, personaId));
    }
    if (personaId && section === "rows" && rowId) {
      const principal = await editorOf(personaId);
      return Response.json({ persona: await deletePersonaRow(principal, personaId, rowId) });
    }
    return Response.json({ message: "Not found." }, { status: 404 });
  } catch (error) {
    return fail(error);
  }
}
