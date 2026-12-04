import { redirect } from "next/navigation";
import ProductShell from "@platform/ProductShell";
import PersonaHome from "@platform/personas/PersonaHome";
import { requirePersonasPrincipal } from "@platform/server/persona-page-access";

export const metadata = { title: "Persona - AgenticThat" };
export const dynamic = "force-dynamic";

// One business persona: Today, Posts, its customers, Your business (?tab=, ?part=).
export default async function PersonaPage({ params, searchParams }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { principal, self, canEdit, canInvite } = await requirePersonasPrincipal(`/personas/${encodeURIComponent(id)}`);
  if (self) redirect("/personas");
  return (
    <ProductShell user={principal} active="apps" embedded>
      <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
        <PersonaHome
          businessId={id}
          initialTab={String(query?.tab || "today")}
          initialPart={String(query?.part || "")}
          firstName={String(principal.name || "").trim().split(/\s+/)[0] || ""}
          canEdit={canEdit}
          canInvite={canInvite}
          // Connecting Google Business is setting up an account.
          canConnect={canEdit && Array.isArray(principal.capabilities) && principal.capabilities.includes("publishing.accounts.configure")}
          googleOutcome={String(query?.google || "")}
        />
      </div>
    </ProductShell>
  );
}
