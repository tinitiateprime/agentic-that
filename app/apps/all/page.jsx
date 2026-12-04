import { redirect } from "next/navigation";
import AppsExplorer from "@platform/AppsExplorer";
import { getCurrentPrincipal } from "@platform/server/access-control";
import { isPersonaOnly } from "@platform/access-catalog";

export const metadata = {
  title: "All tools — AgenticThat",
  description: "Every AgenticThat tool: messaging, publishing, AI posts, public-data research and engagement.",
};

// Every tool in one place (Home itself starts with the business persona).
export default async function AllToolsPage() {
  const user = await getCurrentPrincipal();
  if (!user) redirect("/?auth=login&next=/apps/all");
  if (user.status !== "active") redirect("/pending-approval");
  if (isPersonaOnly(user.capabilities)) redirect("/personas");
  return (
    <AppsExplorer
      active="all-tools"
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
