"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Loader2, Store } from "lucide-react";
import PersonaCreate from "./PersonaCreate";
import { businessApi, lastPersona, personaHref } from "./persona-api";
import personaStyles from "./personas.module.css";

// Home (and Personas) for the company: straight to the business last worked
// on (or the first one). With none yet, the one question that starts it all.
// `canCreate`: this person can make one; otherwise they're told who can.
export default function PersonaStart({ home = false, firstName = "", canCreate = true }) {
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

  if (state === "create" && canCreate) return <PersonaCreate first firstName={firstName} home={home} />;
  return (
    <div className={personaStyles.shell}>
      {state === "error" ? (
        <p className={`${personaStyles.notice} ${personaStyles.bad}`} role="alert">{error}</p>
      ) : state === "create" ? (
        <div className={personaStyles.panel}>
          <div className={personaStyles.empty}>
            <Store size={28} />
            <h3>Your business isn&apos;t set up yet</h3>
            <p>Someone who can write and schedule posts sets it up here. Meanwhile, every tool is in All tools.</p>
            <Link className={personaStyles.secondary} href="/apps/all">See all tools</Link>
          </div>
        </div>
      ) : (
        <div className={personaStyles.panel}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={22} />Opening your business…</div></div>
      )}
    </div>
  );
}
