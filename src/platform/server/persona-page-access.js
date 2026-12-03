import { PERSONA_SELF_CAPABILITY } from "../access-catalog.js";
import { principalHasCapability, requireOpenServicePrincipal, requirePrincipalCapability } from "./access-control.js";

/**
 * Who opens a Personas page: the company (Publishing access) or a person with
 * the "Persona (own posts only)" role (`self`: they see only their own posts).
 */
export async function requirePersonasPrincipal(returnTo) {
  const principal = await requireOpenServicePrincipal(returnTo);
  const self = !principalHasCapability(principal, "publishing.view");
  const checked = await requirePrincipalCapability(principal, self ? PERSONA_SELF_CAPABILITY : "publishing.view", returnTo);
  const capabilities = Array.isArray(checked.capabilities) ? checked.capabilities : [];
  const canEditAll = !self && capabilities.includes("publishing.content.create") && capabilities.includes("publishing.schedule.manage");
  return {
    principal: checked,
    self,
    // A person can always change their own posts; the company needs writing and scheduling rights.
    canEdit: self || canEditAll,
    canInvite: canEditAll && capabilities.includes("workspace.team.manage"),
  };
}
