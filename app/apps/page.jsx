import { redirect } from "next/navigation";
import AppsExplorer from "@platform/AppsExplorer";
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
