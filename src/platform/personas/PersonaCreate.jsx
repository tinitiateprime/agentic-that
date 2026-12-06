"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, Loader2, PencilLine, Store } from "lucide-react";
import PersonaInterview from "./PersonaInterview";
import { browserTimeZone, businessApi, personaHref, rememberPersona } from "./persona-api";
import personaStyles from "./personas.module.css";
import styles from "./business.module.css";

// Making a business persona, in two short screens:
//   1. Let's set up your business: a few easy questions, one at a time
//      (PersonaInterview), or a form for those who prefer one
//   2. Meet <name>: who the AI thinks it is, and how it could post this week.
//      "Looks right, create it", or change something first.
// Nothing is posted until the owner says so.

const cx = (...names) => names.filter(Boolean).join(" ");
export function Monogram({ name, large = false }) {
  const letters = String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
  return <span className={cx(styles.monogram, large && styles.large)} aria-hidden="true">{letters || "?"}</span>;
}

const lines = (value) => (Array.isArray(value) ? value.join("\n") : String(value || ""));

/**
 * @param {{ first?: boolean, firstName?: string, home?: boolean }} props
 * `first`: the workspace has no business yet. `home`: shown as Home.
 */
export default function PersonaCreate({ first = false, firstName = "", home = false }) {
  const router = useRouter();
  const [meta, setMeta] = useState(null);
  const [step, setStep] = useState("describe");
  const [oneLine, setOneLine] = useState("");
  const [draft, setDraft] = useState(null);
  const [editing, setEditing] = useState(false);
  const [bringPeople, setBringPeople] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    businessApi().then(setMeta).catch((reason) => setError(reason.message));
  }, []);

  // A preview without sample posts (the AI was busy at the end of the interview): write them now, quietly.
  const [samplesState, setSamplesState] = useState("");
  useEffect(() => {
    if (step !== "preview" || editing || !draft?.about || draft.samples?.length || samplesState) return;
    setSamplesState("writing");
    businessApi("/draft", { method: "POST", body: { oneLine: `${draft.name ? `${draft.name}: ` : ""}${draft.about}`, type: draft.type } })
      .then(({ draft: made }) => {
        setDraft((current) => (current ? { ...current, samples: made.samples || [] } : current));
        setSamplesState("done");
      })
      .catch(() => setSamplesState("failed"));
  }, [step, editing, draft, samplesState]);

  const types = meta?.types || [];
  // People who don't post for a business yet: they come along with this one.
  const freePeople = (meta?.personas || []).filter((person) => !person.businessId);

  const startDraft = (fields, edit) => {
    setDraft({ name: "", type: "other", city: "", about: "", offerings: "", voice: "", themes: "", samples: [], ...fields });
    setEditing(edit);
    setStep("preview");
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
          // Who it's for and what to avoid come from the AI's draft (or the kind of business).
          profile: {
            city: draft.city, about: draft.about, offerings: draft.offerings, voice: draft.voice, themes: draft.themes,
            audience: draft.audience || "", avoid: draft.avoid || "",
            // What the interview learned about where, when and how to reach them.
            address: draft.address || "", hours: draft.hours || "", whatsapp: draft.whatsapp || "",
            phone: draft.phone || "", email: draft.email || "", website: draft.website || "",
          },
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
  const name = firstName ? `${firstName.charAt(0).toUpperCase()}${firstName.slice(1)}` : "";
  const type = types.find((item) => item.id === draft?.type);
  const peopleNames = freePeople.map((person) => person.name);
  const peopleLine = peopleNames.length <= 2 ? peopleNames.join(" and ") : `${peopleNames.slice(0, 2).join(", ")} and ${peopleNames.length - 2} more`;
  const offerings = String(draft?.offerings || "").split("\n").map((item) => item.trim()).filter(Boolean);

  // The conversation stays mounted behind the preview, so "Back" returns to it as it was.
  const describe = (
      <div className={personaStyles.shell} hidden={step !== "describe"}>
        <div className={styles.createWide}>
          {!first && <button type="button" className={styles.back} onClick={() => router.back()}><ArrowLeft size={14} />Back</button>}
          <p className={styles.kicker}>{first ? `Welcome${name ? `, ${name}` : ""}` : "Add another business"}</p>
          <h1 className={styles.bigTitle}>Let&apos;s set up your business</h1>
          <p className={styles.lead}>
            A few easy questions, one at a time. Tap an answer, type a few words, or tap the microphone and say it.
            {first && freePeople.length > 0 && <> {peopleLine} will post for it too.</>}
          </p>
          {error && <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{error}</p>}
          {meta ? (
            <PersonaInterview
              types={types}
              firstName={name}
              onDone={(made) => {
                setOneLine(made.oneLine || "");
                startDraft({ ...made, offerings: lines(made.offerings), themes: lines(made.themes) }, false);
              }}
            />
          ) : (
            <div className={personaStyles.panel} style={{ marginTop: 22 }}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={20} />Getting ready…</div></div>
          )}
          <p className={styles.footLinks}>
            <button type="button" className={styles.linkButton} disabled={!meta} onClick={() => startDraft({}, true)}>Prefer a form? Fill it in yourself</button>
            {home && <Link className={styles.linkButton} href="/apps/all">Looking for something else? See all tools</Link>}
          </p>
        </div>
      </div>
  );
  // Same shape in both steps (the conversation first), so React keeps it.
  if (step === "describe") return <>{describe}{null}</>;

  return (
    <>
    {describe}
    <div className={personaStyles.shell}>
      <div className={styles.createWrap}>
        <button type="button" className={styles.back} onClick={() => setStep("describe")}><ArrowLeft size={14} />Back</button>
        <section className={cx(personaStyles.panel, styles.meet)}>
          <div className={styles.summaryHead}>
            <Monogram name={draft.name} large />
            <div className={styles.summaryName}>
              <p className={styles.kicker} style={{ margin: 0 }}>Meet</p>
              {editing
                ? <input value={draft.name} onChange={set("name")} placeholder="Business name" maxLength={80} aria-label="Business name" />
                : <h2 className={styles.meetName}>{draft.name || "Your business"}</h2>}
              <p className={styles.meetLine}>{[draft.kindLabel || type?.label, draft.city].filter(Boolean).join(" · ")}</p>
            </div>
          </div>

          <div className={personaStyles.panelBody}>
            {!editing ? (
              <>
                {draft.about && <p className={styles.meetAbout}>{draft.about}</p>}
                {draft.voice && <p className={styles.meetVoice}><strong>How it sounds:</strong> {draft.voice}</p>}
                {offerings.length > 0 && (
                  <p className={styles.meetVoice}><strong>{type?.offeringsLabel || "What it offers"}:</strong> {offerings.slice(0, 6).join(", ")}</p>
                )}
                {draft.hours && <p className={styles.meetVoice}><strong>Open:</strong> {draft.hours}</p>}
                {(draft.whatsapp || draft.phone) && <p className={styles.meetVoice}><strong>WhatsApp:</strong> {draft.whatsapp || draft.phone}</p>}
                {samplesState === "writing" && !draft.samples?.length && (
                  <p className={styles.hint} style={{ marginTop: 16 }}><Loader2 className={personaStyles.spin} size={13} style={{ verticalAlign: -2 }} /> Writing a few sample posts in its voice…</p>
                )}
                {draft.samples?.length > 0 && (
                  <>
                    <h3 className={styles.sideTitle} style={{ marginTop: 18 }}>How it could post this week</h3>
                    <div className={styles.sampleGrid}>
                      {draft.samples.map((sample) => (
                        <article key={`${sample.app}-${sample.day}-${sample.text.slice(0, 20)}`} className={styles.sample}>
                          <span className={cx(personaStyles.chip)}>{sample.appLabel}{sample.day ? ` · ${sample.day}` : ""}</span>
                          <p>{sample.text}</p>
                        </article>
                      ))}
                    </div>
                    <p className={styles.hint}>Examples only. Nothing is posted until you say so.</p>
                  </>
                )}
              </>
            ) : (
              <div className={personaStyles.form}>
                <div className={styles.twoCols}>
                  <label className={personaStyles.field}>
                    <span>Kind of business</span>
                    <select value={draft.type} onChange={set("type")}>
                      {types.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                  </label>
                  <label className={personaStyles.field}>
                    <span>City or area</span>
                    <input value={draft.city} onChange={set("city")} placeholder="Koramangala, Bengaluru" maxLength={80} />
                  </label>
                </div>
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
                    <small>Leave empty for the usual ones for this kind of business.</small>
                  </label>
                </div>
                <label className={personaStyles.field}>
                  <span>How it sounds</span>
                  <input value={draft.voice} onChange={set("voice")} maxLength={400} placeholder="Leave empty for the usual voice for this kind of business" />
                </label>
              </div>
            )}

            {freePeople.length > 0 && (
              <label className={styles.person} style={{ marginTop: 16 }}>
                <input type="checkbox" checked={bringPeople} onChange={(event) => setBringPeople(event.target.checked)} />
                {peopleLine} will post for {draft.name || "it"}
              </label>
            )}
          </div>
        </section>

        {error && <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert" style={{ marginTop: 14 }}>{error}</p>}
        <p className={personaStyles.actions} style={{ marginTop: 16 }}>
          <button type="button" className={personaStyles.primary} disabled={!draft.name.trim() || Boolean(busy)} onClick={() => void create()}>
            {busy === "create" ? <Loader2 className={personaStyles.spin} size={16} /> : <Store size={16} />}{editing ? `Create ${draft.name || "it"}` : "Looks right, create it"}
          </button>
          {!editing && <button type="button" className={personaStyles.secondary} onClick={() => setEditing(true)}><PencilLine size={15} />Change something</button>}
        </p>
        <p className={styles.hint}>You can add or change anything later, on its home.</p>
      </div>
    </div>
    </>
  );
}
