"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, Circle, Link2, Loader2, Plus, Save, Sparkles, Trash2 } from "lucide-react";
import BusinessForm, { formInput, formValues } from "./BusinessForm";
import PersonaCalendar from "./PersonaCalendar";
import { Monogram } from "./PersonaCreate";
import PersonasWorkspace from "./PersonasWorkspace";
import { businessApi, personaHref, rememberPersona } from "./persona-api";
import personaStyles from "./personas.module.css";
import styles from "./business.module.css";

// A persona's home. Five tabs in the order people use them: Home (the next
// step, the checklist, this week), Calendar, People, Accounts, Profile.

const TABS = [
  ["home", "Home"],
  ["calendar", "Calendar"],
  ["people", "People"],
  ["accounts", "Accounts"],
  ["profile", "Profile"],
];
const TAB_IDS = TABS.map(([id]) => id);
const STEP_CTA = { accounts: "Connect accounts", contact: "Add contact details", people: "Add people", posts: "Write a post" };
const APP_ORDER = ["instagram", "facebook", "linkedin", "x", "youtube", "reddit"];
const APP_LABELS = { linkedin: "LinkedIn", x: "X", facebook: "Facebook", instagram: "Instagram", youtube: "YouTube", reddit: "Reddit" };
const NEW = "__new__";

const cx = (...names) => names.filter(Boolean).join(" ");
const when = (at) => new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default function PersonaHome({ businessId, initialTab = "home", canEdit, canInvite }) {
  const router = useRouter();
  const [home, setHome] = useState(null);
  const [all, setAll] = useState(null);
  const [tab, setTabState] = useState(TAB_IDS.includes(initialTab) ? initialTab : "home");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [one, list] = await Promise.all([businessApi(`/${encodeURIComponent(businessId)}`), businessApi()]);
      setHome(one);
      setAll(list);
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }, [businessId]);

  useEffect(() => {
    rememberPersona(businessId);
    void load();
  }, [businessId, load]);

  const setTab = (next) => {
    setTabState(next);
    window.history.replaceState(null, "", personaHref(businessId, next));
    if (next === "home") void load();
  };

  /** Goes to where a step is done; the contact step opens the profile at its contact part. */
  const openStep = (step) => {
    // Posts are written in Publishing (the calendar only arranges them).
    if (step.action === "publish") {
      router.push("/publishing");
      return;
    }
    setTab(step.action);
    if (step.id === "contact") {
      window.setTimeout(() => document.getElementById("persona-contact")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    }
  };

  const business = home?.business;
  const staffIds = useMemo(() => (business?.staff || []).map((person) => person.id), [business]);

  if (!business) {
    return (
      <div className={personaStyles.shell}>
        {error ? (
          <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">
            <span className={personaStyles.grow}>{error}</span>
            <Link className={personaStyles.secondary} href="/personas">Open Personas</Link>
          </p>
        ) : <div className={personaStyles.panel}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={22} />Loading…</div></div>}
      </div>
    );
  }

  const changeStaff = async (ids) => {
    try {
      setHome(await businessApi(`/${encodeURIComponent(business.id)}/staff`, { method: "PUT", body: { personaIds: ids } }));
      setAll(await businessApi());
    } catch (reason) {
      setError(reason.message);
    }
  };

  return (
    <div className={personaStyles.shell}>
      <div className={styles.homeHead}>
        <div className={styles.titleRow}>
          <Monogram name={business.name} large />
          <div>
            <h1>{business.name}</h1>
            <p>{business.typeLabel}{business.profile.city ? ` · ${business.profile.city}` : ""}</p>
          </div>
        </div>
        <label className={styles.switcher}>
          <span className={styles.typeLabel}>Persona</span>
          <select
            value={business.id}
            onChange={(event) => router.push(event.target.value === NEW ? "/personas/new" : personaHref(event.target.value))}
          >
            {(all?.businesses || [business]).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            {canEdit && <option value={NEW}>+ New persona</option>}
          </select>
        </label>
      </div>

      {error && <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{error}</p>}

      <nav className={styles.tabBar} role="tablist" aria-label={business.name}>
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
            {id === "people" && business.staff.length > 0 && <span className={styles.count}>{business.staff.length}</span>}
          </button>
        ))}
      </nav>

      {tab === "home" && <HomeTab business={business} upcoming={home.upcoming} canEdit={canEdit} onTab={setTab} onStep={openStep} onChanged={setHome} />}
      {tab === "calendar" && (
        <PersonaCalendar canEdit={canEdit} companyName={business.name} businessId={business.id} onAddPeople={() => setTab("people")} />
      )}
      {tab === "people" && (
        <>
          <PersonasWorkspace
            canEdit={canEdit}
            canInvite={canInvite}
            onlyIds={staffIds}
            inside
            onCreated={(persona) => void changeStaff([...staffIds, persona.id])}
          />
          {canEdit && <PeopleElsewhere business={business} people={all?.personas || []} businesses={all?.businesses || []} onAdd={(id) => void changeStaff([...staffIds, id])} onRemove={(id) => void changeStaff(staffIds.filter((item) => item !== id))} />}
        </>
      )}
      {tab === "accounts" && <AccountsTab business={business} accounts={all?.accounts || []} canEdit={canEdit} onSaved={setHome} />}
      {tab === "profile" && <ProfileTab business={business} types={all?.types || []} canEdit={canEdit} onSaved={setHome} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function HomeTab({ business, upcoming, canEdit, onTab, onStep, onChanged }) {
  const [busy, setBusy] = useState(false);
  const next = business.next;
  const doneCount = business.steps.filter((step) => step.done).length;

  const skip = async (stepId, skipped) => {
    setBusy(true);
    try {
      const current = business.steps.filter((step) => step.skipped).map((step) => step.id);
      const steps = skipped ? [...current, stepId] : current.filter((id) => id !== stepId);
      onChanged(await businessApi(`/${encodeURIComponent(business.id)}`, { method: "PATCH", body: { skippedSteps: steps } }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.homeGrid}>
      <div className={styles.homeMain}>
        {next ? (
          <section className={styles.nextStep}>
            <p className={styles.kicker}>Next step · {doneCount} of {business.steps.length} done</p>
            <h2>{next.title}</h2>
            <p>{next.detail}</p>
            <span className={personaStyles.actions}>
              <button type="button" className={personaStyles.primary} onClick={() => onStep(next)}>{STEP_CTA[next.id]}<ArrowRight size={16} /></button>
              {next.id === "posts" && <button type="button" className={personaStyles.secondary} onClick={() => onTab("calendar")}>Open the calendar</button>}
              {next.optional && canEdit && <button type="button" className={personaStyles.ghost} disabled={busy} onClick={() => void skip(next.id, true)}>Skip for now</button>}
            </span>
          </section>
        ) : (
          <section className={styles.nextStep}>
            <p className={styles.kicker}>All set</p>
            <h2>{business.name} is up and running</h2>
            <p>Posts go out on their own. Check the calendar now and then, and keep the profile up to date.</p>
            <span className={personaStyles.actions}>
              <button type="button" className={personaStyles.primary} onClick={() => onTab("calendar")}>Open the calendar<ArrowRight size={16} /></button>
            </span>
          </section>
        )}

        <h3 className={styles.sectionTitle}>This week</h3>
        {upcoming.length ? (
          <div className={styles.posts}>
            {upcoming.slice(0, 8).map((post) => (
              <div key={post.id} className={styles.post}>
                <time dateTime={post.at}>{when(post.at)}</time>
                <span>{post.appLabel}{post.personaId ? ` · ${business.staff.find((person) => person.id === post.personaId)?.name || ""}` : ""}</span>
                <p>{post.text || "(being written)"}</p>
              </div>
            ))}
            {upcoming.length > 8 && <button type="button" className={styles.linkButton} onClick={() => onTab("calendar")}>See all {upcoming.length} in the calendar</button>}
          </div>
        ) : (
          <p className={personaStyles.notice}>Nothing planned for the next 7 days yet.</p>
        )}
      </div>

      <aside className={styles.homeSide}>
        <section className={personaStyles.panel}>
          <div className={personaStyles.panelBody}>
            <h3 className={styles.sideTitle}>Getting set up</h3>
            <ol className={styles.checklist}>
              {business.steps.map((step) => (
                <li key={step.id}>
                  <button type="button" className={cx(styles.checkItem, step.done && styles.done)} onClick={() => onStep(step)}>
                    {step.done ? <Check size={16} /> : <Circle size={16} />}
                    <span>
                      <strong>{step.title}</strong>
                      <small>{step.skipped ? "Skipped" : step.done ? step.detail : step.optional ? "Optional" : ""}</small>
                    </span>
                  </button>
                  {step.skipped && canEdit && <button type="button" className={styles.linkButton} disabled={busy} onClick={() => void skip(step.id, false)}>Undo</button>}
                </li>
              ))}
            </ol>
          </div>
        </section>
        <details className={styles.soon}>
          <summary><Sparkles size={14} />Coming next for {business.name}</summary>
          <ul>
            {business.comingSoon.map((item) => <li key={item.id}><strong>{item.label}</strong><span>{item.use}</span></li>)}
          </ul>
        </details>
      </aside>
    </div>
  );
}

/** People in the workspace who don't post for this persona: add them here. */
function PeopleElsewhere({ business, people, businesses, onAdd, onRemove }) {
  const mine = new Set(business.staff.map((person) => person.id));
  const others = people.filter((person) => !mine.has(person.id));
  const nameOf = (id) => businesses.find((item) => item.id === id)?.name || "";
  if (!others.length && !business.staff.length) return null;
  return (
    <section className={personaStyles.panel} style={{ marginTop: 18 }}>
      <div className={personaStyles.panelBody}>
        <h3 className={styles.sideTitle}>Already in your workspace</h3>
        <div className={styles.people}>
          {others.map((person) => (
            <div key={person.id} className={styles.person}>
              {person.name}
              <small>{person.businessId ? `Posts for ${nameOf(person.businessId)}` : "Not posting for a persona yet"}</small>
              <button type="button" className={personaStyles.secondary} onClick={() => onAdd(person.id)}><Plus size={14} />{person.businessId ? "Move here" : "Add"}</button>
            </div>
          ))}
          {business.staff.map((person) => (
            <div key={person.id} className={styles.person}>
              {person.name}
              <small>Posts for {business.name}</small>
              <button type="button" className={personaStyles.ghost} onClick={() => onRemove(person.id)}>Remove from {business.name}</button>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function useSaver(onSaved) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const run = async (operation, done) => {
    setBusy(true);
    setMessage(null);
    try {
      onSaved(await operation());
      setMessage({ good: true, text: done });
    } catch (reason) {
      setMessage({ good: false, text: reason.message });
    } finally {
      setBusy(false);
    }
  };
  const note = message && <p className={cx(personaStyles.message, message.good ? personaStyles.good : personaStyles.bad)} role={message.good ? "status" : "alert"}>{message.text}</p>;
  return { busy, run, note };
}

function AccountsTab({ business, accounts, canEdit, onSaved }) {
  const [links, setLinks] = useState(() => Object.fromEntries(Object.entries(business.accounts || {}).map(([app, link]) => [app, link.accountId])));
  const { busy, run, note } = useSaver(onSaved);
  const apps = APP_ORDER.filter((app) => accounts.some((account) => account.platform === app));
  if (!apps.length) {
    return (
      <section className={personaStyles.panel}>
        <div className={personaStyles.empty}>
          <Link2 size={28} />
          <h3>No accounts connected yet</h3>
          <p>Connect {business.name}&apos;s Instagram, Facebook and other accounts in Accounts, then come back to choose them.</p>
          <Link href="/config-manager?service=publishing" className={personaStyles.primary}>Open Accounts</Link>
        </div>
      </section>
    );
  }
  const save = () => run(
    () => businessApi(`/${encodeURIComponent(business.id)}`, { method: "PATCH", body: { accounts: Object.fromEntries(Object.entries(links).filter(([, id]) => id).map(([app, accountId]) => [app, { accountId }])) } }),
    "Saved. Posts on these accounts belong to this persona.",
  );
  return (
    <section className={personaStyles.panel}>
      <div className={personaStyles.panelBody}>
        <div className={personaStyles.form}>
          <p className={styles.lead} style={{ margin: 0 }}>{business.name}&apos;s own accounts. Posts on them, from anywhere in AgenticThat, show in its calendar. Missing one? <Link href="/config-manager?service=publishing">Connect it in Accounts</Link>.</p>
          <div className={styles.twoCols}>
            {apps.map((app) => (
              <label key={app} className={personaStyles.field}>
                <span>{APP_LABELS[app]}</span>
                <select value={links[app] || ""} disabled={!canEdit} onChange={(event) => setLinks({ ...links, [app]: event.target.value })}>
                  <option value="">Not used</option>
                  {accounts.filter((account) => account.platform === app).map((account) => (
                    <option key={account.id} value={account.id}>{account.name}{account.handle && account.handle !== account.name ? ` (${account.handle})` : ""}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {note}
          {canEdit && (
            <span className={personaStyles.actions}>
              <button type="button" className={personaStyles.primary} disabled={busy} onClick={() => void save()}>
                {busy ? <Loader2 className={personaStyles.spin} size={16} /> : <Save size={16} />}Save accounts
              </button>
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

function ProfileTab({ business, types, canEdit, onSaved }) {
  const [values, setValues] = useState(() => formValues(business));
  const { busy, run, note } = useSaver(onSaved);
  const save = () => run(() => businessApi(`/${encodeURIComponent(business.id)}`, { method: "PATCH", body: formInput(values) }), "Saved. Everything built for this persona follows it.");
  return (
    <section className={personaStyles.panel}>
      <div className={personaStyles.panelBody}>
        <fieldset disabled={!canEdit} className={styles.fieldset}>
          {types.length > 0 && <BusinessForm values={values} onChange={setValues} types={types} />}
          <div style={{ marginTop: 18 }}>{note}</div>
          {canEdit && (
            <span className={personaStyles.actions}>
              <button type="button" className={personaStyles.primary} disabled={busy || !values.name.trim()} onClick={() => void save()}>
                {busy ? <Loader2 className={personaStyles.spin} size={16} /> : <Save size={16} />}Save profile
              </button>
            </span>
          )}
        </fieldset>
        <details className={styles.voice}>
          <summary>Brand voice: what the AI reads before writing for {business.name}</summary>
          <pre className={styles.skill}>{business.skill}</pre>
        </details>
        {canEdit && <DeletePersona business={business} />}
      </div>
    </section>
  );
}

function DeletePersona({ business }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const remove = async () => {
    setBusy(true);
    try {
      await businessApi(`/${encodeURIComponent(business.id)}`, { method: "DELETE" });
      router.push("/personas");
    } catch (reason) {
      setError(reason.message);
      setBusy(false);
    }
  };
  return (
    <div className={styles.dangerZone}>
      {error && <p className={cx(personaStyles.message, personaStyles.bad)} role="alert">{error}</p>}
      {confirming ? (
        <p className={cx(personaStyles.notice, personaStyles.warn)}>
          <span className={personaStyles.grow}>Remove {business.name}? Its people, accounts and posts stay; only the persona and its profile go.</span>
          <button type="button" className={personaStyles.secondary} onClick={() => setConfirming(false)}>Keep it</button>
          <button type="button" className={personaStyles.danger} disabled={busy} onClick={() => void remove()}>{busy ? <Loader2 className={personaStyles.spin} size={15} /> : <Trash2 size={15} />}Remove</button>
        </p>
      ) : (
        <button type="button" className={personaStyles.danger} onClick={() => setConfirming(true)}><Trash2 size={15} />Remove this persona</button>
      )}
    </div>
  );
}
