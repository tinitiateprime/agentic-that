import ProductShell from "@platform/ProductShell";
import { requireOpenServicePrincipal, requirePrincipalCapability } from "@platform/server/access-control";
import { ScanSearch } from "lucide-react";
import styles from "@platform/personas/personas.module.css";

export const metadata = { title: "Competitor analysis - Personas - AgenticThat" };
export const dynamic = "force-dynamic";

// Personas → Competitor analysis. A placeholder until it's built.
export default async function CompetitorAnalysisPage() {
  const principal = await requirePrincipalCapability(await requireOpenServicePrincipal("/personas/competitors"), "publishing.view", "/personas/competitors");
  return (
    <ProductShell user={principal} active="personas-competitors" embedded>
      <div style={{ minHeight: "100vh", background: "#f4f6f8" }}>
        <div className={styles.shell}>
          <header className={styles.header}>
            <div>
              <p>Personas</p>
              <h1>Competitor analysis</h1>
            </div>
          </header>
          <div className={styles.panel}>
            <div className={styles.empty}>
              <ScanSearch size={30} />
              <h3>Coming soon</h3>
              <p>See what similar businesses near you post, how often, and what gets the most likes and comments, so you can plan better posts.</p>
            </div>
          </div>
        </div>
      </div>
    </ProductShell>
  );
}
