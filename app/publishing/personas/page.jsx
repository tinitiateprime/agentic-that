import ProductShell from "@platform/ProductShell";
import PublishingMenu from "../../../services/publishing/queue-runner/src/PublishingMenu.tsx";
import PersonasWorkspace from "@platform/personas/PersonasWorkspace";
import { requireOpenServicePrincipal, requirePrincipalCapability } from "@platform/server/access-control";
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

  return (
    <ProductShell user={principal} active="publishing" embedded>
      <div className={styles.app}>
        <PublishingMenu active="personas" />
        <main className={styles.content}>
          <PersonasWorkspace canEdit={canEdit} />
        </main>
      </div>
    </ProductShell>
  );
}
