import ProductShell from "@platform/ProductShell";
import PersonaCalendar from "@platform/personas/PersonaCalendar";
import { requireOpenServicePrincipal, requirePrincipalCapability } from "@platform/server/access-control";

export const metadata = {
  title: "Content calendar - Personas - AgenticThat",
  description: "Your personas' niche and personal posts beside your company's brand posts, on one calendar.",
};

export const dynamic = "force-dynamic";

// Personas → Content calendar. Organising only: it shows posts, labels them
// and moves them to another day. Writing and posting stay in Publishing.
export default async function PersonaCalendarPage() {
  const principal = await requirePrincipalCapability(await requireOpenServicePrincipal("/personas"), "publishing.view", "/personas");
  const capabilities = Array.isArray(principal.capabilities) ? principal.capabilities : [];
  const canEdit = capabilities.includes("publishing.content.create") && capabilities.includes("publishing.schedule.manage");

  return (
    <ProductShell user={principal} active="personas-calendar" embedded>
      <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
        <PersonaCalendar canEdit={canEdit} companyName={principal.businessName || ""} />
      </div>
    </ProductShell>
  );
}
