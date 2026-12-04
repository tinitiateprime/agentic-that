"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import PersonaCreate from "./PersonaCreate";
import { businessApi, lastPersona, personaHref } from "./persona-api";
import personaStyles from "./personas.module.css";

// Personas, for the company: straight to the persona last worked on (or the
// first one). With none yet, the one question that starts everything.
export default function PersonaStart() {
  const router = useRouter();
  const [state, setState] = useState("loading");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    businessApi()
      .then(({ businesses }) => {
        if (cancelled) return;
        if (!businesses.length) {
          setState("create");
          return;
        }
        const last = lastPersona();
        const target = businesses.find((item) => item.id === last) || businesses[0];
        router.replace(personaHref(target.id));
      })
      .catch((reason) => {
        if (!cancelled) {
          setError(reason.message);
          setState("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (state === "create") return <PersonaCreate first />;
  return (
    <div className={personaStyles.shell}>
      {state === "error"
        ? <p className={`${personaStyles.notice} ${personaStyles.bad}`} role="alert">{error}</p>
        : <div className={personaStyles.panel}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={22} />Opening your persona…</div></div>}
    </div>
  );
}
