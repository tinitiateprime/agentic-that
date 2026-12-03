import ProductShell from "@platform/ProductShell";
import PersonasWorkspace from "@platform/personas/PersonasWorkspace";
import { requireOpenServicePrincipal, requirePrincipalCapability } from "@platform/server/access-control";
import { createPublishingIdentityToken } from "@platform/server/auth-store";

export const metadata = {
  title: "Manage personas - Personas - AgenticThat",
  description: "The people who post for your company: each one's voice, accounts and schedule.",
};

export const dynamic = "force-dynamic";

// Personas → Manage personas: each persona's skill, accounts, how often it
// posts, and its schedule (also kept as an Excel sheet by the Companion).
export default async function ManagePersonasPage() {
  const principal = await requirePrincipalCapability(await requireOpenServicePrincipal("/personas/manage"), "publishing.view", "/personas/manage");
  const capabilities = Array.isArray(principal.capabilities) ? principal.capabilities : [];
  const canEdit = capabilities.includes("publishing.content.create") && capabilities.includes("publishing.schedule.manage");
  // Lets the page upload photos and videos to Publishing's private media storage.
  const publishingToken = canEdit ? await createPublishingIdentityToken(principal).catch(() => "") : "";

  return (
    <ProductShell user={principal} active="personas-manage" embedded>
      <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
        <PersonasWorkspace canEdit={canEdit} publishingToken={publishingToken} />
      </div>
    </ProductShell>
  );
}
