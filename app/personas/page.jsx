import ProductShell from "@platform/ProductShell";
import PersonaCalendar from "@platform/personas/PersonaCalendar";
import PersonaStart from "@platform/personas/PersonaStart";
import { requirePersonasPrincipal } from "@platform/server/persona-page-access";

export const metadata = {
  title: "Personas - AgenticThat",
  description: "Your business personas: their posts, people, accounts and profile.",
};

export const dynamic = "force-dynamic";

// Personas. The company lands on the persona it last worked on (or is asked
// "What's your business?" when it has none). A person with their own login
// sees only their own calendar, as before.
export default async function PersonasPage() {
  const { principal, self, canEdit } = await requirePersonasPrincipal("/personas");
  return (
    <ProductShell user={principal} active={self ? "personas-calendar" : "personas"} embedded>
      <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
        {self
          ? <PersonaCalendar canEdit={canEdit} self companyName={principal.businessName || ""} />
          : <PersonaStart />}
      </div>
    </ProductShell>
  );
}
