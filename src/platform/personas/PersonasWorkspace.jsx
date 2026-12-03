"use client";

// Publishing → Personas. Each persona has a skill (its "brain"), the accounts
// it posts from, how often it posts, and a schedule. People only change a
// post's date, time or app here or in the persona's Excel sheet; the
// Companion writes the posts with their own AI and keeps the sheet in step.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Brain,
  CalendarDays,
  Check,
  CheckCircle2,
  Loader2,
  Plus,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import {
  APP_LABELS,
  DEFAULT_CADENCE,
  NEEDS_PICTURE_APPS,
  PERSONA_APPS,
  PLANNABLE_APPS,
  PERSONA_PRESETS,
  personaFileNames,
  SKILL_QUESTIONS,
  skillFromAnswers,
} from "../../../services/publishing/queue-runner/shared/personas.js";
import { companionAiStatus, draftPersonaWithAi, openPersonaOnComputer, personaFoldersRoot, syncPersonasNow } from "@platform/social-seo/companion-ai";
import PersonaSchedule from "./PersonaSchedule";
import styles from "./personas.module.css";

const cx = (...names) => names.filter(Boolean).join(" ");

async function api(path = "", { method = "GET", body } = {}) {
  const response = await fetch(`/api/personas${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error || "Something went wrong. Please try again.");
  return data;
}

function browserTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function timeZones(current) {
  let zones = [];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    zones = [];
  }
  return [...new Set([current, browserTimeZone(), ...zones].filter(Boolean))];
}

function ago(value) {
  if (!value) return "";
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

// ---------------------------------------------------------------------------

// `self`: a person with their own login, who sees and changes only their own posts.
// `canInvite`: the company can give a person their own login.
export default function PersonasWorkspace({ canEdit = false, canInvite = false, self = false }) {
  const [personas, setPersonas] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [tab, setTab] = useState("schedule");
  const [error, setError] = useState("");
  const [companion, setCompanion] = useState({ checked: false, online: false, aiConnected: false, root: null });

  const load = useCallback(async () => {
    try {
      const data = await api();
      setPersonas(data.personas);
      setAccounts(data.accounts || []);
      setError("");
      setSelectedId((current) => (current && data.personas.some((item) => item.id === current) ? current : data.personas[0]?.id || null));
    } catch (failure) {
      setError(failure.message);
      setPersonas((current) => current || []);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  useEffect(() => {
    // The Companion runs on the company's computer, not the person's.
    if (self) return undefined;
    let cancelled = false;
    (async () => {
      const [status, root] = await Promise.all([companionAiStatus(), personaFoldersRoot()]);
      if (cancelled) return;
      setCompanion({
        checked: true,
        online: Boolean(status),
        aiConnected: Boolean(status?.providers?.some((provider) => provider.connected)),
        root,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [self]);

  const selected = personas?.find((item) => item.id === selectedId) || null;

  /** Puts a changed persona in the list and tells the Companion to update its sheet. */
  const replace = useCallback((persona) => {
    setPersonas((current) => {
      const list = current || [];
      return list.some((item) => item.id === persona.id) ? list.map((item) => (item.id === persona.id ? persona : item)) : [...list, persona];
    });
    if (!self) void syncPersonasNow();
  }, [self]);

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div>
          <p>Personas</p>
          <h1>{self ? "My posts" : "Manage personas"}</h1>
          <span>{self
            ? "Your posts for the company. Add a post or one of your own photos or videos, and change a post's day, time or text. Label your posts Niche or Personal on My calendar."
            : "The real people who post for your company. Each has their own voice, accounts and schedule. You only change a post's date, time or app. The posts, file names and status are filled in for you."}</span>
        </div>
        {canEdit && !self && !creating && (
          <button type="button" className={styles.primary} onClick={() => setCreating(true)}><Plus size={16} />Add person</button>
        )}
      </header>

      {error && <p className={cx(styles.message, styles.bad)} role="alert">{error}</p>}
      {/* The AI notices matter only once a persona lets the AI write its posts. */}
      {!self && personas?.some((persona) => persona.autoFill) && <CompanionNotice companion={companion} />}

      {personas === null ? (
        <div className={styles.panel}><div className={styles.empty}><Loader2 className={styles.spin} size={22} />Loading personas…</div></div>
      ) : creating ? (
        (creating === "ai" ? (
          <NewPersona
            accounts={accounts}
            onCancel={() => setCreating(false)}
            onCreated={(persona) => {
              replace(persona);
              setSelectedId(persona.id);
              setCreating(false);
              setTab("schedule");
            }}
          />
        ) : (
          <AddPerson
            accounts={accounts}
            onCancel={() => setCreating(false)}
            onUseAi={() => setCreating("ai")}
            onCreated={(persona) => {
              replace(persona);
              setSelectedId(persona.id);
              setCreating(false);
              setTab("schedule");
            }}
          />
        ))
      ) : self && personas.length === 0 ? (
        <div className={styles.panel}>
          <div className={styles.empty}>
            <UserRound size={30} />
            <h3>You&apos;re not linked to a persona yet</h3>
            <p>Ask your company&apos;s owner to invite you from Personas → Manage personas → your name → Accounts &amp; settings → Login for this person.</p>
          </div>
        </div>
      ) : personas.length === 0 ? (
        <div className={styles.panel}>
          <div className={styles.empty}>
            <UserRound size={30} />
            <h3>No people yet</h3>
            <p>Add each real person who posts for your company: their name and their own accounts.</p>
            {canEdit && <button type="button" className={styles.primary} onClick={() => setCreating(true)}><Plus size={16} />Add person</button>}
          </div>
        </div>
      ) : (
        <div className={self && personas.length === 1 ? undefined : styles.layout}>
          {!(self && personas.length === 1) && <nav className={styles.list} aria-label="Personas">
            {personas.map((persona) => (
              <button
                key={persona.id}
                type="button"
                className={styles.personaCard}
                aria-current={persona.id === selectedId}
                onClick={() => setSelectedId(persona.id)}
              >
                <strong>{persona.name}</strong>
                <small>{persona.linkedApps.length ? persona.linkedApps.map((app) => APP_LABELS[app]).join(", ") : "No accounts linked yet"}</small>
                <span className={styles.chips}>
                  {persona.counts.scheduled > 0 && <span className={cx(styles.chip, styles.good)}>{persona.counts.scheduled} scheduled</span>}
                  {persona.counts.held > 0 && <span className={cx(styles.chip, styles.warn)}>{persona.counts.held} on hold</span>}
                  {persona.counts.attention > 0 && <span className={cx(styles.chip, styles.bad)}>{persona.counts.attention} need a look</span>}
                  {persona.counts.waiting > 0 && <span className={styles.chip}>{persona.counts.waiting} waiting</span>}
                  {!self && persona.member?.status === "joined" && <span className={cx(styles.chip, styles.good)}>Has own login</span>}
                  {!self && persona.member?.status === "invited" && <span className={cx(styles.chip, styles.warn)}>Invited</span>}
                </span>
              </button>
            ))}
          </nav>}
          {selected && (
            <PersonaPanel
              key={selected.id}
              persona={selected}
              accounts={accounts}
              canEdit={canEdit}
              canInvite={canInvite}
              self={self}
              tab={tab}
              setTab={setTab}
              companion={companion}
              onChange={replace}
              onDeleted={() => {
                setPersonas((current) => (current || []).filter((item) => item.id !== selected.id));
                setSelectedId(null);
                void load();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function CompanionNotice({ companion }) {
  if (!companion.checked) return null;
  if (!companion.online) {
    return (
      <p className={styles.notice}>
        <AlertTriangle size={16} />
        <span>The AgenticThat Companion isn&apos;t running on this computer. Personas still work here; the Companion is what writes the posts with your AI, keeps each persona&apos;s Excel sheet, and publishes on time.</span>
      </p>
    );
  }
  if (!companion.aiConnected) {
    return (
      <p className={cx(styles.notice, styles.warn)}>
        <Sparkles size={16} />
        <span>Connect ChatGPT, Gemini or Claude in the Companion (Create with AI → Connect) so it can write your personas&apos; posts. It uses your own free login.</span>
      </p>
    );
  }
  return null;
}

// ---------------------------------------------------------------------------

function PersonaPanel({ persona, accounts, canEdit, canInvite = false, self = false, tab, setTab, companion, onChange, onDeleted }) {
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState(null);

  const run = async (label, operation, success) => {
    setBusy(label);
    setMessage(null);
    try {
      const result = await operation();
      if (result?.persona) onChange(result.persona);
      if (success) setMessage({ tone: "good", text: success });
      return result;
    } catch (failure) {
      setMessage({ tone: "bad", text: failure.message });
      return null;
    } finally {
      setBusy("");
    }
  };

  const open = (what) => run(`open-${what}`, () => openPersonaOnComputer(persona.id, what)).then((result) => {
    if (!result && !companion.online) setMessage({ tone: "bad", text: "Open the AgenticThat Companion on this computer first." });
  });

  const holdingFirstWeek = persona.holdUntil && Date.parse(persona.holdUntil) > Date.now();

  return (
    <section className={styles.panel} aria-label={persona.name}>
      <div className={styles.panelHead}>
        <div>
          <h2>{persona.name}</h2>
          <small>
            {!persona.autoFill
              ? `Posts their own posts · ${persona.linkedApps.length ? persona.linkedApps.map((app) => APP_LABELS[app]).join(", ") : "no accounts linked yet"}`
              : persona.lastFilledAt ? `AI last wrote posts ${ago(persona.lastFilledAt)}` : "The AI writes the first week once the Companion is online"}
            {" · "}{persona.timeZone}
          </small>
        </div>
        <span className={styles.chips}>
          {persona.counts.scheduled > 0 && <span className={cx(styles.chip, styles.good)}>{persona.counts.scheduled} scheduled</span>}
          {persona.counts.held > 0 && <span className={cx(styles.chip, styles.warn)}>{persona.counts.held} waiting for your OK</span>}
          {persona.counts.posted > 0 && <span className={styles.chip}>{persona.counts.posted} posted</span>}
        </span>
      </div>

      {!self && <div className={styles.tabs} role="tablist">
        {[["schedule", "Posts", CalendarDays], ...(persona.autoFill ? [["brain", "Voice", Brain]] : []), ["settings", "Accounts & settings", Settings2]].map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            <Icon size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />{label}
          </button>
        ))}
      </div>}

      <div className={styles.panelBody}>
        {message && <p className={cx(styles.message, styles[message.tone])} role={message.tone === "bad" ? "alert" : "status"}>{message.text}</p>}

        {(self || tab === "schedule") && (
          <>
            {persona.fillError && <p className={cx(styles.notice, styles.bad)}><AlertTriangle size={16} /><span>{persona.fillError}</span></p>}
            <PersonaSchedule persona={persona} canEdit={canEdit} self={self} onChange={onChange} setMessage={setMessage} onOpen={(what) => void open(what)} goToSettings={self ? null : () => setTab("settings")} />
            {!self && companion.root && (
              <p className={styles.where}>
                Also on this computer: <code>{`${companion.root}${companion.root.includes("\\") ? "\\" : "/"}${personaFileNames(persona.name).folder}`}</code> (an Excel copy, and a <b>media</b> folder you can drop photos and videos into).
              </p>
            )}
          </>
        )}

        {!self && tab === "brain" && persona.autoFill && <SkillEditor persona={persona} canEdit={canEdit} busy={busy} run={run} open={open} />}

        {!self && tab === "settings" && (
          <>
            <PersonaSettings persona={persona} accounts={accounts} canEdit={canEdit} busy={busy} run={run} onDeleted={onDeleted} />
            <PersonLogin persona={persona} canInvite={canInvite} onChange={onChange} />
          </>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The brain

function SkillEditor({ persona, canEdit, busy, run, open }) {
  const [skill, setSkill] = useState(persona.skill);
  const changed = skill.trim() !== persona.skill.trim();
  return (
    <div className={styles.form}>
      <p className={styles.notice}>
        <Brain size={16} />
        <span className={styles.grow}>This is the persona&apos;s brain. The AI reads it before writing every post, so the posts sound like this persona and nobody else. It&apos;s also the <b>{personaFileNames(persona.name).skill}</b> file in the persona&apos;s folder; edit either one.</span>
        <button type="button" className={styles.secondary} onClick={() => void open("skill")}>Open the file</button>
      </p>
      <label className={styles.field}>
        <span>Skill</span>
        <textarea className={styles.skillEditor} value={skill} readOnly={!canEdit} onChange={(event) => setSkill(event.target.value)} />
      </label>
      {canEdit && (
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={!changed || Boolean(busy)} onClick={() => void run("skill", () => api(`/${persona.id}`, { method: "PATCH", body: { skill } }), "Saved. The next posts follow it.")}>
            {busy === "skill" ? <Loader2 className={styles.spin} size={15} /> : <Check size={15} />}Save skill
          </button>
          {changed && <button type="button" className={styles.secondary} onClick={() => setSkill(persona.skill)}>Undo changes</button>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Accounts, timing and the rest

function CadenceEditor({ value, onChange, disabled }) {
  const set = (app, patch) => {
    const current = value[app] || { perWeek: 0, times: ["10:00"] };
    const next = { ...current, ...patch };
    const cadence = { ...value };
    if (next.perWeek > 0) cadence[app] = next;
    else delete cadence[app];
    onChange(cadence);
  };
  return (
    <div className={styles.cadence}>
      {PLANNABLE_APPS.map((app) => {
        const entry = value[app] || { perWeek: 0, times: ["10:00"] };
        return (
          <div key={app} className={styles.cadenceRow}>
            <strong>{APP_LABELS[app]}</strong>
            <select aria-label={`${APP_LABELS[app]} posts a week`} value={entry.perWeek} disabled={disabled} onChange={(event) => set(app, { perWeek: Number(event.target.value) })}>
              <option value={0}>Don&apos;t post</option>
              {Array.from({ length: 14 }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count} a week</option>)}
            </select>
            <input type="time" aria-label={`${APP_LABELS[app]} time`} value={entry.times[0] || "10:00"} disabled={disabled || !entry.perWeek}
              onChange={(event) => set(app, { times: [event.target.value, ...entry.times.slice(1)] })} />
            {entry.perWeek > 7 ? (
              <input type="time" aria-label={`${APP_LABELS[app]} second time`} value={entry.times[1] || "18:00"} disabled={disabled}
                onChange={(event) => set(app, { times: [entry.times[0] || "10:00", event.target.value] })} />
            ) : <small>{entry.perWeek ? "Times move a few minutes each day." : ""}</small>}
          </div>
        );
      })}
      <small className={styles.note}>Instagram and YouTube posts get a picture card made for them (on YouTube they&apos;re Community posts). Your own photos and videos are added too: upload them on the Posts tab.</small>
    </div>
  );
}

function AccountPicker({ app, accounts, value, onChange, disabled }) {
  const choices = accounts.filter((account) => account.platform === app);
  const selected = choices.find((account) => account.id === value?.accountId);
  return (
    <label className={styles.field}>
      <span>{APP_LABELS[app]}</span>
      <select value={value?.accountId || ""} disabled={disabled} onChange={(event) => onChange(event.target.value ? { accountId: event.target.value } : null)}>
        <option value="">{choices.length ? "Not linked" : `No ${APP_LABELS[app]} account in this workspace yet`}</option>
        {choices.map((account) => <option key={account.id} value={account.id}>{account.name}{account.handle ? ` (${account.handle})` : ""}{account.enabled ? "" : " · disabled"}</option>)}
      </select>
      {app === "linkedin" && selected?.linkedinPages?.length > 0 && (
        <select value={value?.linkedinPageId || ""} disabled={disabled} onChange={(event) => onChange({ accountId: selected.id, linkedinPageId: event.target.value || undefined })}>
          <option value="">Post on the personal profile</option>
          {selected.linkedinPages.map((page) => <option key={page.id} value={page.id}>Post on the page: {page.name}</option>)}
        </select>
      )}
    </label>
  );
}

function PersonaSettings({ persona, accounts, canEdit, busy, run, onDeleted }) {
  const [name, setName] = useState(persona.name);
  const [timeZone, setTimeZone] = useState(persona.timeZone);
  const [cadence, setCadence] = useState(persona.cadence || {});
  const [links, setLinks] = useState(persona.accounts || {});
  const [autoFill, setAutoFill] = useState(persona.autoFill !== false);
  const [pictureApps, setPictureApps] = useState(persona.pictureApps || []);
  const zones = useMemo(() => timeZones(persona.timeZone), [persona.timeZone]);
  const apps = useMemo(() => {
    const used = new Set([...Object.keys(cadence), ...Object.keys(links), ...accounts.map((account) => account.platform)]);
    return PERSONA_APPS.filter((app) => app !== "reddit" || used.has(app));
  }, [cadence, links, accounts]);

  const save = () => run("settings", () => api(`/${persona.id}`, { method: "PATCH", body: { name, timeZone, cadence, accounts: links, autoFill, pictureApps } }), "Saved.");
  const remove = async () => {
    if (!window.confirm(`Delete ${persona.name}? Its posts that haven't gone out are cancelled. Published posts stay on the apps, and its folder stays on your computer.`)) return;
    const result = await run("delete", () => api(`/${persona.id}`, { method: "DELETE" }));
    if (result) onDeleted();
  };

  return (
    <div className={styles.form}>
      <div className={styles.twoCol}>
        <label className={styles.field}>
          <span>Name</span>
          <input value={name} disabled={!canEdit} onChange={(event) => setName(event.target.value)} maxLength={80} />
          <small>The folder, sheet and skill file are named after it.</small>
        </label>
        <label className={styles.field}>
          <span>Time zone</span>
          <select value={timeZone} disabled={!canEdit} onChange={(event) => setTimeZone(event.target.value)}>
            {zones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
          </select>
          <small>Dates and times in the schedule are in this time zone.</small>
        </label>
      </div>

      <div className={styles.field}>
        <span>Accounts it posts from</span>
        <small>One account per app. Add accounts in Publishing → Accounts; posts wait in the schedule until their app has one.</small>
        <div className={styles.twoCol}>
          {apps.map((app) => (
            <AccountPicker key={app} app={app} accounts={accounts} value={links[app]} disabled={!canEdit}
              onChange={(link) => setLinks((current) => {
                const next = { ...current };
                if (link) next[app] = link;
                else delete next[app];
                return next;
              })} />
          ))}
        </div>
      </div>

      {autoFill && <>
      <div className={styles.field}>
        <span>How often it posts</span>
        <small>The AI keeps the next 7 days filled to this plan.</small>
        <CadenceEditor value={cadence} onChange={setCadence} disabled={!canEdit} />
      </div>

      <div className={styles.field}>
        <span>Pictures on posts</span>
        <small>Posts on these apps get a picture card with their key words. You can swap any picture for your own or an AI picture on the Posts tab.</small>
        <div className={styles.pictureApps}>
          {PLANNABLE_APPS.map((app) => {
            const always = NEEDS_PICTURE_APPS.includes(app);
            return (
              <label key={app}>
                <input type="checkbox" checked={always || pictureApps.includes(app)} disabled={!canEdit || always}
                  onChange={(event) => setPictureApps((current) => (event.target.checked ? [...current, app] : current.filter((item) => item !== app)))} />
                {APP_LABELS[app]}{always ? " (always)" : ""}
              </label>
            );
          })}
        </div>
      </div>
      </>}

      <label className={styles.field} style={{ gridTemplateColumns: "auto 1fr", alignItems: "center" }}>
        <input type="checkbox" checked={autoFill} disabled={!canEdit} onChange={(event) => setAutoFill(event.target.checked)} style={{ width: 18, height: 18 }} />
        <span>Let the AI write the coming week automatically{autoFill ? "" : " (optional, for later)"}</span>
      </label>

      {canEdit && (
        <div className={styles.actions} style={{ justifyContent: "space-between" }}>
          <button type="button" className={styles.primary} disabled={Boolean(busy)} onClick={() => void save()}>
            {busy === "settings" ? <Loader2 className={styles.spin} size={15} /> : <Check size={15} />}Save
          </button>
          <button type="button" className={styles.danger} disabled={Boolean(busy)} onClick={() => void remove()}><Trash2 size={15} />Delete persona</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The person's own login: invite them, and they see only their own posts.

function PersonLogin({ persona, canInvite, onChange }) {
  const member = persona.member;
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState(null);
  const [link, setLink] = useState("");

  const act = async (label, request) => {
    setBusy(label);
    setMessage(null);
    setLink("");
    try {
      const result = await request();
      if (result.persona) onChange(result.persona);
      return result;
    } catch (failure) {
      setMessage({ tone: "bad", text: failure.message });
      return null;
    } finally {
      setBusy("");
    }
  };

  const sent = (result) => {
    if (!result) return;
    if (result.linked) {
      setMessage({ tone: "good", text: `${result.persona.member?.email || "They"} already log in to your company, so they're linked now.` });
    } else if (result.invitation?.emailSent) {
      setMessage({ tone: "good", text: `Invitation sent to ${result.invitation.email}. It works for 7 days.` });
    } else if (result.invitation) {
      setMessage({ tone: "bad", text: `The email couldn't be sent${result.invitation.emailError ? ` (${result.invitation.emailError})` : ""}. Copy this link and send it to ${result.invitation.email} yourself:` });
      setLink(result.invitation.acceptUrl || "");
    }
  };

  const invite = async () => {
    const result = await act("invite", () => api(`/${persona.id}/invite`, { method: "POST", body: { email } }));
    if (result) setEmail("");
    sent(result);
  };
  const resend = async () => sent(await act("resend", () => api(`/${persona.id}/invite/resend`, { method: "POST", body: {} })));
  const unlink = async () => {
    const joined = member?.status === "joined";
    const question = joined
      ? `Stop ${member.email} being ${persona.name}? They keep their login to your company but won't see these posts. To remove their login completely, use More → Your team.`
      : `Cancel the invitation to ${member?.email}?`;
    if (!window.confirm(question)) return;
    const result = await act("unlink", () => api(`/${persona.id}/invite`, { method: "DELETE" }));
    if (result) setMessage({ tone: "good", text: joined ? "Unlinked. To remove their login completely, use More → Your team." : "Invitation cancelled." });
  };

  return (
    <section className={styles.loginBox} aria-label="Login for this person">
      <h3>Login for this person</h3>
      {message && <p className={cx(styles.message, styles[message.tone])} role={message.tone === "bad" ? "alert" : "status"}>{message.text}</p>}
      {link && <input className={styles.linkInput} readOnly value={link} onFocus={(event) => event.target.select()} aria-label="Invitation link" />}

      {!member ? (
        <>
          <small>Optional. Give {persona.name} their own login: they&apos;ll see only their own posts and calendar, and can add their own photos and posts. They won&apos;t see the company&apos;s other posts, accounts or settings.</small>
          {canInvite ? (
            <div className={styles.describeRow}>
              <input type="email" value={email} placeholder={`${persona.name.split(" ")[0].toLowerCase()}@gmail.com`} aria-label="Their email"
                onChange={(event) => setEmail(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter" && email.includes("@") && !busy) void invite(); }} />
              <button type="button" className={styles.primary} disabled={Boolean(busy) || !email.includes("@")} onClick={() => void invite()}>
                {busy === "invite" ? <Loader2 className={styles.spin} size={15} /> : <Send size={15} />}Invite {persona.name.split(" ")[0]}
              </button>
            </div>
          ) : (
            <small>Only the company&apos;s owner can invite people.</small>
          )}
        </>
      ) : member.status === "joined" ? (
        <div className={styles.loginRow}>
          <span className={cx(styles.chip, styles.good)}><Check size={12} />Has their own login</span>
          <span><b>{member.email}</b> sees only {persona.name}&apos;s posts and calendar.</span>
          {canInvite && <button type="button" className={styles.ghost} disabled={Boolean(busy)} onClick={() => void unlink()}>Unlink</button>}
        </div>
      ) : (
        <div className={styles.loginRow}>
          <span className={cx(styles.chip, styles.warn)}>Invitation sent</span>
          <span>To <b>{member.email}</b>{member.invitedAt ? ` on ${new Date(member.invitedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}. It works for 7 days; they open it and set a password.</span>
          {canInvite && (
            <span className={styles.actions}>
              <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => void resend()}>
                {busy === "resend" ? <Loader2 className={styles.spin} size={15} /> : <Send size={15} />}Send again
              </button>
              <button type="button" className={styles.ghost} disabled={Boolean(busy)} onClick={() => void unlink()}>Cancel invitation</button>
            </span>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Adding a person: a name and their own accounts. They post their own posts.

function AddPerson({ accounts, onCancel, onUseAi, onCreated }) {
  const [name, setName] = useState("");
  const [links, setLinks] = useState({});
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const apps = PERSONA_APPS.filter((app) => app !== "reddit" || accounts.some((account) => account.platform === app));

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const { persona } = await api("", {
        method: "POST",
        body: { name, timeZone: browserTimeZone(), accounts: links, autoFill: false, holdFirstWeek: false, consent },
      });
      onCreated(persona);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.panel} aria-label="Add person">
      <div className={styles.panelHead}>
        <div>
          <h2>Add person</h2>
          <small>Their name and their own accounts. That&apos;s all.</small>
        </div>
        <button type="button" className={styles.ghost} onClick={onCancel}><X size={16} />Cancel</button>
      </div>
      <div className={cx(styles.panelBody, styles.form)}>
        {error && <p className={cx(styles.message, styles.bad)} role="alert">{error}</p>}
        <label className={styles.field}>
          <span>Name</span>
          <input value={name} autoFocus maxLength={80} placeholder="e.g. Arjun Menon" onChange={(event) => setName(event.target.value)} />
        </label>

        <div className={styles.field}>
          <span>Their accounts</span>
          {accounts.length === 0 ? (
            <p className={cx(styles.notice, styles.warn)}>
              <AlertTriangle size={16} />
              <span className={styles.grow}>No accounts connected yet. Connect this person&apos;s Instagram, Facebook and others on the Accounts page, then pick them here. You can also add the person now and link them later.</span>
              <a className={styles.secondary} href="/config-manager?service=publishing">Accounts</a>
            </p>
          ) : (
            <>
              <small>Pick the accounts that belong to this person (not the company&apos;s own accounts). You can change these later.</small>
              <div className={styles.twoCol}>
                {apps.map((app) => (
                  <AccountPicker key={app} app={app} accounts={accounts} value={links[app]}
                    onChange={(link) => setLinks((current) => {
                      const next = { ...current };
                      if (link) next[app] = link;
                      else delete next[app];
                      return next;
                    })} />
                ))}
              </div>
            </>
          )}
        </div>

        {/* Apps remove made-up people, and a person's own accounts are theirs: only real people who agreed. */}
        <label className={styles.field} style={{ gridTemplateColumns: "auto 1fr", alignItems: "center" }}>
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} style={{ width: 18, height: 18 }} />
          <span>This is a real person from our company, and they agree to have their accounts posted from here.</span>
        </label>

        <div className={styles.actions} style={{ justifyContent: "space-between" }}>
          <span className={styles.actions}>
            <button type="button" className={styles.primary} disabled={busy || !name.trim() || !consent} onClick={() => void create()}>
              {busy ? <Loader2 className={styles.spin} size={15} /> : <CheckCircle2 size={15} />}Add person
            </button>
            <button type="button" className={styles.secondary} onClick={onCancel}>Cancel</button>
          </span>
          <button type="button" className={styles.ghost} onClick={onUseAi}><Sparkles size={15} />Let AI write their posts instead</button>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// A new persona whose posts the AI writes (optional, for later)

function NewPersona({ accounts, onCancel, onCreated }) {
  const [presetId, setPresetId] = useState("describe");
  const [description, setDescription] = useState("");
  const [drafted, setDrafted] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [name, setName] = useState("");
  const [answers, setAnswers] = useState({});
  const [cadence, setCadence] = useState(DEFAULT_CADENCE);
  const [links, setLinks] = useState({});
  const [holdFirstWeek, setHoldFirstWeek] = useState(true);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const choose = (id) => {
    setPresetId(id);
    setError("");
    const chosen = PERSONA_PRESETS.find((item) => item.id === id);
    if (chosen) {
      setName(chosen.name);
      setAnswers(chosen.answers);
      setCadence(chosen.cadence);
    } else {
      setName("");
      setAnswers({});
      setCadence(DEFAULT_CADENCE);
      setDrafted(false);
    }
  };

  /** One line in, a whole persona out: the Companion's AI drafts the answers and the plan. */
  const draft = async () => {
    setDrafting(true);
    setError("");
    try {
      const result = await draftPersonaWithAi(description);
      setName(result.draft.name);
      setAnswers(result.draft.answers);
      setCadence(result.draft.cadence);
      setDrafted(true);
    } catch (failure) {
      setError(/fetch|network|abort/i.test(failure.message)
        ? "Open the AgenticThat Companion on this computer (version 2.19 or newer) so your AI can write the persona."
        : failure.message);
    } finally {
      setDrafting(false);
    }
  };

  const showAnswers = presetId !== "describe" || drafted;

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const { persona } = await api("", {
        method: "POST",
        body: { name, skill: skillFromAnswers(name, answers), timeZone: browserTimeZone(), cadence, accounts: links, holdFirstWeek, consent },
      });
      onCreated(persona);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.panel} aria-label="New persona">
      <div className={styles.panelHead}>
        <div>
          <h2>New persona</h2>
          <small>Answer once. After this you only change dates, times and apps.</small>
        </div>
        <button type="button" className={styles.ghost} onClick={onCancel}><X size={16} />Cancel</button>
      </div>
      <div className={cx(styles.panelBody, styles.form)}>
        {error && <p className={cx(styles.message, styles.bad)} role="alert">{error}</p>}
        <div className={styles.presetGrid}>
          <button type="button" className={styles.preset} aria-pressed={presetId === "describe"} onClick={() => choose("describe")}>
            <strong>Describe it in one line</strong>
            <small>Type what the persona is about; your AI writes the rest for you to check.</small>
          </button>
          {PERSONA_PRESETS.map((item) => (
            <button key={item.id} type="button" className={styles.preset} aria-pressed={presetId === item.id} onClick={() => choose(item.id)}>
              <strong>{item.label}</strong>
              <small>{item.answers.about.split(".")[0]}.</small>
            </button>
          ))}
          <button type="button" className={styles.preset} aria-pressed={presetId === "blank"} onClick={() => choose("blank")}>
            <strong>Start blank</strong>
            <small>Describe your own persona in five short answers.</small>
          </button>
        </div>

        {presetId === "describe" && (
          <div className={styles.field}>
            <span>What is this persona about?</span>
            <div className={styles.describeRow}>
              <input value={description} maxLength={400} autoFocus placeholder="e.g. Fitness coach for busy working women in India"
                onChange={(event) => setDescription(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter" && description.trim().length > 2 && !drafting) void draft(); }} />
              <button type="button" className={styles.primary} disabled={drafting || description.trim().length < 3} onClick={() => void draft()}>
                {drafting ? <Loader2 className={styles.spin} size={15} /> : <Sparkles size={15} />}{drafted ? "Write it again" : "Write it with AI"}
              </button>
            </div>
            <small>{drafting ? "Your AI is writing the persona. This takes about a minute…" : drafted ? "Check the answers below and change anything you like, then create it." : "Uses your own ChatGPT, Gemini or Claude login in the Companion."}</small>
          </div>
        )}

        {showAnswers && <>
        <label className={styles.field}>
          <span>Name</span>
          <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="Placement Coach" />
          <small>Its folder, Excel sheet and skill file are named after it.</small>
        </label>

        {SKILL_QUESTIONS.map((question) => (
          <label key={question.key} className={styles.field}>
            <span>{question.label}</span>
            <textarea value={answers[question.key] || ""} placeholder={question.placeholder} onChange={(event) => setAnswers({ ...answers, [question.key]: event.target.value })} />
          </label>
        ))}

        <div className={styles.field}>
          <span>How often it posts</span>
          <small>The AI keeps the next 7 days filled to this plan, one idea a day written for each app.</small>
          <CadenceEditor value={cadence} onChange={setCadence} />
        </div>

        {accounts.length > 0 && (
          <div className={styles.field}>
            <span>Accounts it posts from (you can do this later)</span>
            <div className={styles.twoCol}>
              {PERSONA_APPS.filter((app) => app !== "reddit").map((app) => (
                <AccountPicker key={app} app={app} accounts={accounts} value={links[app]}
                  onChange={(link) => setLinks((current) => {
                    const next = { ...current };
                    if (link) next[app] = link;
                    else delete next[app];
                    return next;
                  })} />
              ))}
            </div>
          </div>
        )}

        <label className={styles.field} style={{ gridTemplateColumns: "auto 1fr", alignItems: "center" }}>
          <input type="checkbox" checked={holdFirstWeek} onChange={(event) => setHoldFirstWeek(event.target.checked)} style={{ width: 18, height: 18 }} />
          <span>Hold the first week&apos;s posts until I&apos;ve checked them (recommended)</span>
        </label>

        {/* Apps remove made-up people, and a person's own accounts are theirs: only real people who agreed. */}
        <label className={styles.field} style={{ gridTemplateColumns: "auto 1fr", alignItems: "center" }}>
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} style={{ width: 18, height: 18 }} />
          <span>This is a real person from our company, and they agree to have their accounts posted from here.</span>
        </label>

        </>}

        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={busy || !name.trim() || !showAnswers || !consent} onClick={() => void create()}>
            {busy ? <Loader2 className={styles.spin} size={15} /> : <CheckCircle2 size={15} />}Create persona
          </button>
          <button type="button" className={styles.secondary} onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </section>
  );
}

