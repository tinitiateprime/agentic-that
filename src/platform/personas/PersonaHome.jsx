"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, Circle, Link2, Loader2, Plus, Save, Sparkles, Trash2 } from "lucide-react";
import BusinessForm, { formInput, formValues } from "./BusinessForm";
import { Monogram } from "./PersonaCreate";
import PersonaCustomers from "./PersonaCustomers";
import PersonaGoogle from "./PersonaGoogle";
import PersonaPeople from "./PersonaPeople";
import PersonaPosts from "./PersonaPosts";
import StudioCreate from "../studio/StudioCreate";
import { businessApi, personaHref, rememberPersona } from "./persona-api";
import personaStyles from "./personas.module.css";
import styles from "./business.module.css";

// A persona's home, in five places:
//   Today          greeting, the one next step, this week, getting set up
//   Posts          write a post (sent from here) and the calendar
//   Create         branded post pictures and every app's text, saved to Drive
//   <Customers>    what they say (Google reviews); named for the business ("Diners")
//   Your business  details, Google listing, accounts, people
// Older links (?tab=home|calendar|people|accounts|google|profile) still land in the right place.

const TABS = ["today", "create", "posts", "customers", "business"];
const PARTS = [
  ["details", "Details"],
  ["google", "Google"],
  ["accounts", "Accounts"],
  ["people", "People"],
];
const OLD_TABS = {
  home: ["today"], calendar: ["posts"], people: ["business", "people"], accounts: ["business", "accounts"],
  google: ["business", "google"], profile: ["business", "details"],
};
/** Where each guided step is done. */
const STEP_PLACE = { accounts: ["business", "accounts"], google: ["business", "google"], contact: ["business", "details"], people: ["business", "people"], posts: ["posts"] };
const STEP_CTA = { accounts: "Connect accounts", google: "Connect Google", contact: "Add contact details", people: "Add people", posts: "Write a post" };
const APP_ORDER = ["instagram", "facebook", "linkedin", "x", "youtube", "reddit"];
const APP_LABELS = { linkedin: "LinkedIn", x: "X", facebook: "Facebook", instagram: "Instagram", youtube: "YouTube", reddit: "Reddit" };
const NEW = "__new__";

const cx = (...names) => names.filter(Boolean).join(" ");
const when = (at) => new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function placeFrom(tab, part) {
  if (OLD_TABS[tab]) return { tab: OLD_TABS[tab][0], part: OLD_TABS[tab][1] || part || "details" };
  return { tab: TABS.includes(tab) ? tab : "today", part: PARTS.some(([id]) => id === part) ? part : "details" };
}

export default function PersonaHome({ businessId, initialTab = "today", initialPart = "", canEdit, canInvite, canConnect = false, googleOutcome = "", firstName = "" }) {
  const router = useRouter();
  const [home, setHome] = useState(null);
  const [all, setAll] = useState(null);
  const [place, setPlace] = useState(() => placeFrom(initialTab, initialPart));
  const [error, setError] = useState("");
  // An idea handed over from another tab ("Write the post" on a suggestion).
  const [postIdea, setPostIdea] = useState(null);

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

  const go = (tab, part = place.part, anchor = "") => {
    setPlace({ tab, part });
    const url = new URL(personaHref(businessId), window.location.origin);
    if (tab !== "today") url.searchParams.set("tab", tab);
    if (tab === "business") url.searchParams.set("part", part);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    if (tab === "today") void load();
    window.scrollTo({ top: 0 });
    if (anchor) window.setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  };

  /** Goes to where a step is done (the contact step opens the profile at its contact part). */
  const openStep = (step) => {
    const [tab, part] = STEP_PLACE[step.id] || ["today"];
    go(tab, part, step.id === "contact" ? "persona-contact" : "");
  };

  const business = home?.business;
  const staffIds = useMemo(() => (business?.staff || []).map((person) => person.id), [business]);

  if (!business) {
    return (
      <div className={personaStyles.shell}>
        {error ? (
          <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">
            <span className={personaStyles.grow}>{error}</span>
            <Link className={personaStyles.secondary} href="/apps">Go to Home</Link>
          </p>
        ) : <div className={personaStyles.panel}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={22} />Loading…</div></div>}
      </div>
    );
  }

  const peopleTitle = business.words?.peopleTitle || "Customers";
  const tabLabels = { today: "Today", create: "Create", posts: "Posts", customers: peopleTitle, business: "Your business" };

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
        {(all?.businesses?.length > 1 || canEdit) && (
          <label className={styles.switcher}>
            <span className={styles.typeLabel}>Business</span>
            <select
              value={business.id}
              onChange={(event) => router.push(event.target.value === NEW ? "/personas/new" : personaHref(event.target.value))}
            >
              {(all?.businesses || [business]).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              {canEdit && <option value={NEW}>+ Add another business</option>}
            </select>
          </label>
        )}
      </div>

      {error && <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{error}</p>}

      <nav className={styles.tabBar} role="tablist" aria-label={business.name}>
        {TABS.map((id) => (
          <button key={id} type="button" role="tab" aria-selected={place.tab === id} onClick={() => go(id)}>{tabLabels[id]}</button>
        ))}
      </nav>

      {place.tab === "today" && (
        <TodayTab business={business} upcoming={home.upcoming} firstName={firstName} canEdit={canEdit} onStep={openStep} onGo={go} onChanged={setHome} />
      )}

      {place.tab === "create" && (canEdit
        ? <StudioCreate business={business} />
        : <p className={personaStyles.notice}>Only people who can edit {business.name} can make posts here.</p>)}

      {place.tab === "posts" && (
        <PersonaPosts
          business={business}
          initialIdea={postIdea}
          canEdit={canEdit}
          onSent={load}
          onChanged={setHome}
          onOpenAccounts={() => go("business", "accounts")}
          onOpenPeople={() => go("business", "people")}
        />
      )}

      {place.tab === "customers" && (
        <PersonaCustomers
          business={business}
          canEdit={canEdit}
          onOpenGoogle={() => go("business", "google")}
          onOpenAccounts={() => go("business", "accounts")}
          onWritePost={(idea) => { setPostIdea({ key: `${Date.now()}`, idea }); go("posts"); }}
        />
      )}

      {place.tab === "business" && (
        <>
          <nav className={styles.partBar} aria-label="Your business">
            {PARTS.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={place.part === id} onClick={() => go("business", id)}>
                {label}
                {id === "people" && business.staff.length > 0 && <span className={styles.count}>{business.staff.length}</span>}
                {id === "google" && business.google && <Check size={13} />}
              </button>
            ))}
          </nav>
          {place.part === "details" && <ProfileTab business={business} types={all?.types || []} canEdit={canEdit} onSaved={setHome} />}
          {place.part === "google" && <PersonaGoogle part="listing" business={business} canEdit={canEdit} canConnect={canConnect} outcome={googleOutcome} onChanged={setHome} />}
          {place.part === "accounts" && <AccountsTab business={business} accounts={all?.accounts || []} canEdit={canEdit} onSaved={setHome} />}
          {place.part === "people" && (
            <PersonaPeople
              business={business}
              canEdit={canEdit}
              canInvite={canInvite}
              firstName={firstName}
              onRemove={(id) => void changeStaff(staffIds.filter((item) => item !== id))}
              onChanged={() => void load()}
              onAdded={(result) => {
                setHome({ business: result.business, upcoming: result.upcoming });
                void load();
              }}
            >
              {canEdit && <PeopleElsewhere business={business} people={all?.personas || []} businesses={all?.businesses || []} onAdd={(id) => void changeStaff([...staffIds, id])} />}
            </PersonaPeople>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function TodayTab({ business, upcoming, firstName, canEdit, onStep, onGo, onChanged }) {
  const [busy, setBusy] = useState(false);
  const next = business.next;
  const steps = business.steps;
  const doneCount = steps.filter((step) => step.done).length;
  const stepNumber = next ? steps.findIndex((step) => step.id === next.id) + 1 : steps.length;
  const allDone = !next;

  const skip = async (stepId, skipped) => {
    setBusy(true);
    try {
      const current = steps.filter((step) => step.skipped).map((step) => step.id);
      const list = skipped ? [...current, stepId] : current.filter((id) => id !== stepId);
      onChanged(await businessApi(`/${encodeURIComponent(business.id)}`, { method: "PATCH", body: { skippedSteps: list } }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.stack}>
      <div className={styles.greeting}>
        <h2>{greeting()}{firstName ? `, ${firstName.charAt(0).toUpperCase()}${firstName.slice(1)}` : ""}</h2>
        <p>{allDone ? `${business.name} is all set up. Here's the week ahead.` : `Here's ${business.name} today. ${doneCount} of ${steps.length} set-up steps done.`}</p>
      </div>

      <div className={styles.homeGrid}>
        <div className={styles.homeMain}>
          {next ? (
            <section className={styles.nextStep}>
              <p className={styles.kicker}>
                Step {stepNumber} of {steps.length}
                {next.minutes ? ` · about ${next.minutes} minute${next.minutes === 1 ? "" : "s"}` : ""}
                {next.optional ? " · optional" : ""}
              </p>
              <h2>{next.title}</h2>
              <p>{next.detail}</p>
              <span className={personaStyles.actions}>
                <button type="button" className={personaStyles.primary} onClick={() => onStep(next)}>{STEP_CTA[next.id]}<ArrowRight size={16} /></button>
                {next.optional && canEdit && <button type="button" className={personaStyles.ghost} disabled={busy} onClick={() => void skip(next.id, true)}>Skip for now</button>}
              </span>
            </section>
          ) : (
            <section className={styles.nextStep}>
              <p className={styles.kicker}>All set</p>
              <h2>Write this week&apos;s next post</h2>
              <p>The AI drafts it in {business.name}&apos;s voice; you change anything and send it.</p>
              <span className={personaStyles.actions}>
                <button type="button" className={personaStyles.primary} onClick={() => onGo("posts")}>Write a post<ArrowRight size={16} /></button>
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
              {upcoming.length > 8 && <button type="button" className={styles.linkButton} onClick={() => onGo("posts")}>See all {upcoming.length} in Posts</button>}
            </div>
          ) : (
            <p className={personaStyles.notice}>
              <span className={personaStyles.grow}>Nothing planned for the next 7 days yet.</span>
              {canEdit && <button type="button" className={personaStyles.secondary} onClick={() => onGo("posts")}><Sparkles size={14} />Write a post</button>}
            </p>
          )}
        </div>

        <aside className={styles.homeSide}>
          {!allDone && (
            <section className={personaStyles.panel}>
              <div className={personaStyles.panelBody}>
                <h3 className={styles.sideTitle}>Getting set up</h3>
                <ol className={styles.checklist}>
                  {steps.map((step) => (
                    <li key={step.id}>
                      <button type="button" className={cx(styles.checkItem, step.done && styles.done, next?.id === step.id && styles.current)} onClick={() => onStep(step)}>
                        {step.done ? <Check size={16} /> : <Circle size={16} />}
                        <span>
                          <strong>{step.title}</strong>
                          <small>{step.skipped ? "Skipped" : step.done ? "Done" : step.optional ? "Optional" : step.minutes ? `About ${step.minutes} min` : ""}</small>
                        </span>
                      </button>
                      {step.skipped && canEdit && <button type="button" className={styles.linkButton} disabled={busy} onClick={() => void skip(step.id, false)}>Undo</button>}
                    </li>
                  ))}
                </ol>
              </div>
            </section>
          )}
          <details className={styles.soon}>
            <summary><Sparkles size={14} />Coming soon for {business.name}</summary>
            <ul>
              {business.comingSoon.map((item) => <li key={item.id}><strong>{item.label}</strong><span>{item.use}</span></li>)}
            </ul>
          </details>
        </aside>
      </div>
    </div>
  );
}

/** People in the workspace who don't post for this persona yet: add them here. */
function PeopleElsewhere({ business, people, businesses, onAdd }) {
  const mine = new Set(business.staff.map((person) => person.id));
  const others = people.filter((person) => !mine.has(person.id));
  const nameOf = (id) => businesses.find((item) => item.id === id)?.name || "";
  if (!others.length) return null;
  return (
    <section className={personaStyles.panel}>
      <div className={personaStyles.panelBody}>
        <h3 className={styles.sideTitle}>Already in your workspace</h3>
        <div className={styles.people}>
          {others.map((person) => (
            <div key={person.id} className={styles.person}>
              {person.name}
              <small>{person.businessId ? `Posts for ${nameOf(person.businessId)}` : "Not posting for a business yet"}</small>
              <button type="button" className={personaStyles.secondary} onClick={() => onAdd(person.id)}><Plus size={14} />{person.businessId ? "Move here" : "Add"}</button>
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
