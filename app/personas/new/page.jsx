import { redirect } from "next/navigation";
import ProductShell from "@platform/ProductShell";
import PersonaCreate from "@platform/personas/PersonaCreate";
import { requirePersonasPrincipal } from "@platform/server/persona-page-access";

export const metadata = { title: "New persona - Personas - AgenticThat" };
export const dynamic = "force-dynamic";

// Personas → New persona: one line about the business, then a short check.
export default async function NewPersonaPage() {
  const { principal, self, canEdit } = await requirePersonasPrincipal("/personas/new");
  if (self || !canEdit) redirect("/personas");
  return (
    <ProductShell user={principal} active="personas" embedded>
      <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
        <PersonaCreate />
      </div>
    </ProductShell>
  );
}
