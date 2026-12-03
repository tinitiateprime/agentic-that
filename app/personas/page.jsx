import ProductShell from "@platform/ProductShell";
import PersonaCalendar from "@platform/personas/PersonaCalendar";
import { requirePersonasPrincipal } from "@platform/server/persona-page-access";

export const metadata = {
  title: "Content calendar - Personas - AgenticThat",
  description: "Your personas' niche and personal posts beside your company's brand posts, on one calendar.",
};

export const dynamic = "force-dynamic";

// Personas → Content calendar. Organising only: it shows posts, labels them
// and moves them to another day. Writing and posting stay in Publishing.
// A person with their own login sees only their own posts.
export default async function PersonaCalendarPage() {
  const { principal, self, canEdit } = await requirePersonasPrincipal("/personas");
  return (
    <ProductShell user={principal} active="personas-calendar" embedded>
      <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
        <PersonaCalendar canEdit={canEdit} self={self} companyName={principal.businessName || ""} />
      </div>
    </ProductShell>
  );
}
