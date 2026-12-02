import ProductShell from "@platform/ProductShell";
import PublishingMenu from "../../../services/publishing/queue-runner/src/PublishingMenu.tsx";
import PersonasWorkspace from "@platform/personas/PersonasWorkspace";
import { requireOpenServicePrincipal, requirePrincipalCapability } from "@platform/server/access-control";
import { createPublishingIdentityToken } from "@platform/server/auth-store";
import styles from "../ai/publishing-ai.module.css";

export const metadata = {
  title: "Personas - Publishing - AgenticThat",
  description: "Post as your personas: each one has its own voice, accounts and schedule. Change a post's date, time or app; everything else is filled in.",
};

export const dynamic = "force-dynamic";

// Publishing → Personas: each persona's skill, accounts, how often it posts,
// and its schedule (also kept as an Excel sheet by the Companion).
export default async function PublishingPersonasPage() {
  const principal = await requirePrincipalCapability(await requireOpenServicePrincipal("/publishing/personas"), "publishing.view", "/publishing/personas");
  const capabilities = Array.isArray(principal.capabilities) ? principal.capabilities : [];
  const canEdit = capabilities.includes("publishing.content.create") && capabilities.includes("publishing.schedule.manage");
  // Lets the page upload photos and videos to Publishing's private media storage.
  const publishingToken = canEdit ? await createPublishingIdentityToken(principal).catch(() => "") : "";

  return (
    <ProductShell user={principal} active="publishing" embedded>
      <div className={styles.app}>
        <PublishingMenu active="personas" />
        <main className={styles.content}>
          <PersonasWorkspace canEdit={canEdit} publishingToken={publishingToken} />
        </main>
      </div>
    </ProductShell>
  );
}
