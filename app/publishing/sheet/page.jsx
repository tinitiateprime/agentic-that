import ProductShell from "@platform/ProductShell";
import SheetWorkspace from "@platform/sheets/SheetWorkspace";
import { requireOpenServicePrincipal, requirePrincipalCapability } from "@platform/server/access-control";

export const metadata = {
  title: "Google Sheet - Publishing - AgenticThat",
  description: "Plan posts in a Google Sheet; AgenticThat schedules each ready row and writes back its status.",
};

export const dynamic = "force-dynamic";

// Publishing → Google Sheet: connect Google, make the posting sheet, and see
// what the last check scheduled, posted or needs fixing.
export default async function PublishingSheetPage() {
  const principal = await requirePrincipalCapability(await requireOpenServicePrincipal("/publishing/sheet"), "publishing.view", "/publishing/sheet");
  const capabilities = Array.isArray(principal.capabilities) ? principal.capabilities : [];
  const canEdit = capabilities.includes("publishing.content.create") && capabilities.includes("publishing.schedule.manage");
  return (
    <ProductShell user={principal} active="publishing-sheet" embedded>
      <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
        <SheetWorkspace canEdit={canEdit} />
      </div>
    </ProductShell>
  );
}
