import { redirect } from "next/navigation";
import ProductShell from "@platform/ProductShell";
import PersonasWorkspace from "@platform/personas/PersonasWorkspace";
import { requirePersonasPrincipal } from "@platform/server/persona-page-access";

export const metadata = {
  title: "Manage personas - Personas - AgenticThat",
  description: "The people who post for your company: each one's accounts and posts.",
};

export const dynamic = "force-dynamic";

// Personas → Manage personas: the company's people, their accounts, logins
// and posts. A person with their own login sees only their own posts here.
export default async function ManagePersonasPage() {
  const { principal, self, canEdit, canInvite } = await requirePersonasPrincipal("/personas/manage");
  // The company manages its people inside each persona (its People tab).
  if (!self) redirect("/personas");
  return (
    <ProductShell user={principal} active="personas-manage" embedded>
      <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
        <PersonasWorkspace canEdit={canEdit} canInvite={canInvite} self={self} />
      </div>
    </ProductShell>
  );
}
