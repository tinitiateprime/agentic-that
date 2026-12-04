"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Loader2, PencilLine, Store } from "lucide-react";
import { browserTimeZone, businessApi, personaHref, rememberPersona } from "./persona-api";
import personaStyles from "./personas.module.css";
import styles from "./business.module.css";

// Making a persona: one line about the business, then a short summary to
// check. Everything else (hours, phone, links) comes later, from its home.

const cx = (...names) => names.filter(Boolean).join(" ");
const EXAMPLE = "Saffron Table, a South Indian restaurant in Koramangala, Bengaluru, known for ghee roast dosa";

export function Monogram({ name, large = false }) {
  const letters = String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  return <span className={cx(styles.monogram, large && styles.large)} aria-hidden="true">{letters || "?"}</span>;
}

const lines = (value) => (Array.isArray(value) ? value.join("\n") : String(value || ""));

/** @param {{ first?: boolean }} props `first`: the workspace has no persona yet. */
export default function PersonaCreate({ first = false }) {
  const router = useRouter();
  const [meta, setMeta] = useState(null);
  const [step, setStep] = useState("describe");
  const [oneLine, setOneLine] = useState("");
  const [draft, setDraft] = useState(null);
  const [bringPeople, setBringPeople] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    businessApi().then(setMeta).catch((reason) => setError(reason.message));
  }, []);

  const types = meta?.types || [];
  // People who don't post for a persona yet: they come along with this one.
  const freePeople = (meta?.personas || []).filter((person) => !person.businessId);

  const startDraft = (fields) => {
    setDraft({ name: "", type: "other", city: "", about: "", offerings: "", voice: "", themes: "", ...fields });
    setStep("check");
  };

  const fillWithAi = async () => {
    setBusy("draft");
    setError("");
    try {
      const { draft: made } = await businessApi("/draft", { method: "POST", body: { oneLine } });
      startDraft({ ...made, offerings: lines(made.offerings), themes: lines(made.themes) });
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  };

  const create = async () => {
    setBusy("create");
    setError("");
    try {
      const { business } = await businessApi("", {
        method: "POST",
        body: {
          name: draft.name,
          type: draft.type,
          oneLine,
          timeZone: browserTimeZone(),
          // Who it's for and what to avoid come from the AI's draft (or the kind of business), unseen here.
          profile: { city: draft.city, about: draft.about, offerings: draft.offerings, voice: draft.voice, themes: draft.themes, audience: draft.audience || "", avoid: draft.avoid || "" },
          staffPersonaIds: bringPeople ? freePeople.map((person) => person.id) : [],
        },
      });
      rememberPersona(business.id);
      router.push(personaHref(business.id));
    } catch (reason) {
      setError(reason.message);
      setBusy("");
    }
  };

  const set = (field) => (event) => setDraft({ ...draft, [field]: event.target.value });
  const type = types.find((item) => item.id === draft?.type);
  const peopleNames = freePeople.map((person) => person.name);
  const peopleLine = peopleNames.length <= 2 ? peopleNames.join(" and ") : `${peopleNames.slice(0, 2).join(", ")} and ${peopleNames.length - 2} more`;

  return (
    <div className={personaStyles.shell}>
      <div className={styles.createWrap}>
        {step === "describe" ? (
          <>
            {!first && <button type="button" className={styles.back} onClick={() => router.back()}><ArrowLeft size={14} />Back</button>}
            <p className={styles.kicker}>{first ? "Personas" : "New persona"}</p>
            <h1 className={styles.bigTitle}>What&apos;s your business?</h1>
            <p className={styles.lead}>
              Describe it in one line. AgenticThat sets up its voice and posts from it, and builds the rest around it.
              {first && freePeople.length > 0 && <> {peopleLine} will post for it.</>}
            </p>
            <form
              className={styles.oneLine}
              onSubmit={(event) => {
                event.preventDefault();
                if (oneLine.trim().length >= 4 && !busy) void fillWithAi();
              }}
            >
              <input value={oneLine} onChange={(event) => setOneLine(event.target.value)} placeholder={EXAMPLE} maxLength={300} autoFocus aria-label="Your business in one line" />
              <button type="submit" className={personaStyles.primary} disabled={oneLine.trim().length < 4 || Boolean(busy) || !meta}>
                {busy === "draft" ? <><Loader2 className={personaStyles.spin} size={16} />Setting it up…</> : <>Continue<ArrowRight size={16} /></>}
              </button>
            </form>
            <p className={styles.hint}>Include the name and the city if you can.</p>
            {error && (
              <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">
                <span className={personaStyles.grow}>{error}</span>
                <button type="button" className={personaStyles.secondary} onClick={() => startDraft({ about: oneLine })}><PencilLine size={15} />Fill it in myself</button>
              </p>
            )}
            {!error && (
              <button type="button" className={styles.linkButton} disabled={!meta} onClick={() => startDraft({ about: oneLine })}>Or fill it in myself</button>
            )}
          </>
        ) : (
          <>
            <button type="button" className={styles.back} onClick={() => setStep("describe")}><ArrowLeft size={14} />Back</button>
            <p className={styles.kicker}>Check and create</p>
            <section className={personaStyles.panel}>
              <div className={styles.summaryHead}>
                <Monogram name={draft.name} large />
                <div className={styles.summaryName}>
                  <input value={draft.name} onChange={set("name")} placeholder="Business name" maxLength={80} aria-label="Business name" />
                  <span>
                    <select value={draft.type} onChange={set("type")} aria-label="Kind of business">
                      {types.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                    <input value={draft.city} onChange={set("city")} placeholder="City or area" maxLength={80} aria-label="City or area" />
                  </span>
                </div>
              </div>
              <div className={personaStyles.panelBody}>
                <div className={personaStyles.form}>
                  <label className={personaStyles.field}>
                    <span>About</span>
                    <textarea value={draft.about} onChange={set("about")} maxLength={1200} placeholder={type?.example} />
                  </label>
                  <div className={styles.twoCols}>
                    <label className={personaStyles.field}>
                      <span>{type?.offeringsLabel || "What you offer"}</span>
                      <textarea value={draft.offerings} onChange={set("offerings")} placeholder="One per line" />
                    </label>
                    <label className={personaStyles.field}>
                      <span>What posts are about</span>
                      <textarea value={draft.themes} onChange={set("themes")} placeholder={(type?.themes || []).join("\n")} />
                      <small>Leave empty to use the usual ones for this kind of business.</small>
                    </label>
                  </div>
                  <label className={personaStyles.field}>
                    <span>How it sounds</span>
                    <input value={draft.voice} onChange={set("voice")} maxLength={400} placeholder="Leave empty to use the usual voice for this kind of business" />
                  </label>
                  {freePeople.length > 0 && (
                    <label className={styles.person}>
                      <input type="checkbox" checked={bringPeople} onChange={(event) => setBringPeople(event.target.checked)} />
                      {peopleLine} will post for {draft.name || "it"}
                    </label>
                  )}
                  <p className={styles.hint}>Hours, phone, address and links come next, on its home.</p>
                </div>
              </div>
            </section>
            {error && <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert" style={{ marginTop: 14 }}>{error}</p>}
            <p className={personaStyles.actions} style={{ marginTop: 16 }}>
              <button type="button" className={personaStyles.primary} disabled={!draft.name.trim() || Boolean(busy)} onClick={() => void create()}>
                {busy === "create" ? <Loader2 className={personaStyles.spin} size={16} /> : <Store size={16} />}Create persona
              </button>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
