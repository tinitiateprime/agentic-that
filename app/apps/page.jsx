import { redirect } from "next/navigation";
import AppsExplorer from "@platform/AppsExplorer";
import ProductShell from "@platform/ProductShell";
import PersonaStart from "@platform/personas/PersonaStart";
import { getCurrentPrincipal } from "@platform/server/access-control";
import { isPersonaOnly } from "@platform/access-catalog";

export const metadata = {
  title: "Home — AgenticThat",
  description: "Omnichannel publishing and messaging apps for Instagram, YouTube, Facebook, X, LinkedIn, WhatsApp, and Telegram, plus AI-written posts, public-data research, and engagement tools.",
};

export default async function AppsPage() {
  const user = await getCurrentPrincipal();
  if (!user) redirect("/?auth=login&next=/apps");
  if (user.status === "pending") redirect("/pending-approval");
  if (user.status !== "active") redirect("/pending-approval");
  // A person who only posts as their persona has nothing else here: open their posts.
  if (isPersonaOnly(user.capabilities)) redirect("/personas");

  // Home starts with the business: its persona, or the one question that makes it.
  // People without Publishing (messaging only) keep the list of tools.
  const capabilities = Array.isArray(user.capabilities) ? user.capabilities : [];
  if (capabilities.includes("publishing.view")) {
    const canCreate = capabilities.includes("publishing.content.create") && capabilities.includes("publishing.schedule.manage");
    return (
      <ProductShell user={user} active="apps" embedded>
        <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
          <PersonaStart home firstName={String(user.name || "").trim().split(/\s+/)[0] || ""} canCreate={canCreate} />
        </div>
      </ProductShell>
    );
  }

  return (
    <AppsExplorer
      user={{
        id: user.userId,
        name: user.name,
        email: user.email,
        businessName: user.businessName,
        workspaceId: user.workspaceId,
        isGlobalAdmin: user.isGlobalAdmin,
        billingStatus: user.billingStatus,
        trialStartsAt: user.trialStartsAt,
        trialEndsAt: user.trialEndsAt,
        capabilities: user.capabilities,
      }}
      access={user.access}
    />
  );
}
