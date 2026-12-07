import { redirect } from "next/navigation";
import ProductShell from "@platform/ProductShell";
import PublishingStart from "@platform/publishing/PublishingStart";
import { requireOpenServicePrincipal } from "@platform/server/access-control";

export const metadata = {
  title: "Publishing - AgenticThat",
  description: "Post a photo or video to all your accounts, or plan your posts in a Google Sheet.",
};

export const dynamic = "force-dynamic";

// Publishing starts with one choice: upload and post here, or post from a Google Sheet.
export default async function PublishingStartPage() {
  const principal = await requireOpenServicePrincipal("/publishing");
  const capabilities = Array.isArray(principal.capabilities) ? principal.capabilities : [];
  // Without posting access, Publishing is Create with AI.
  if (!capabilities.includes("publishing.view")) redirect("/publishing/ai");
  return (
    <ProductShell user={principal} active="publish" embedded>
      <PublishingStart canSetUp={capabilities.includes("publishing.accounts.configure")} />
    </ProductShell>
  );
}
