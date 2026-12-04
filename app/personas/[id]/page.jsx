import { redirect } from "next/navigation";
import ProductShell from "@platform/ProductShell";
import PersonaHome from "@platform/personas/PersonaHome";
import { requirePersonasPrincipal } from "@platform/server/persona-page-access";

export const metadata = { title: "Persona - AgenticThat" };
export const dynamic = "force-dynamic";

// One business persona: Home, Calendar, People, Accounts, Profile (?tab=).
export default async function PersonaPage({ params, searchParams }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { principal, self, canEdit, canInvite } = await requirePersonasPrincipal(`/personas/${encodeURIComponent(id)}`);
  if (self) redirect("/personas");
  return (
    <ProductShell user={principal} active="personas" embedded>
      <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
        <PersonaHome businessId={id} initialTab={String(query?.tab || "home")} canEdit={canEdit} canInvite={canInvite} />
      </div>
    </ProductShell>
  );
}
