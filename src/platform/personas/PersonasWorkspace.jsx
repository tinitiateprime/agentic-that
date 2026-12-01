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
  FileSpreadsheet,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  Plus,
  Settings2,
  Sparkles,
  Trash2,
  UserRound,
  Video,
  X,
} from "lucide-react";
import {
  APP_LABELS,
  APP_TEXT_LIMITS,
  DEFAULT_CADENCE,
  displayDate,
  isDate,
  isTime,
  PERSONA_APPS,
  PERSONA_PRESETS,
  personaFileNames,
  SKILL_QUESTIONS,
  skillFromAnswers,
  TEXT_APPS,
} from "../../../services/publishing/queue-runner/shared/personas.js";
import { companionAiStatus, draftPersonaWithAi, openPersonaOnComputer, personaFoldersRoot, syncPersonasNow } from "@platform/social-seo/companion-ai";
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

function statusTone(status) {
  if (status === "Posted") return "good";
  if (status.startsWith("Scheduled")) return "scheduled";
  if (status === "Hold") return "warn";
  if (status.startsWith("⚠") || status.startsWith("Failed") || status.startsWith("Missed")) return "bad";
  return "";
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

export default function PersonasWorkspace({ canEdit = false }) {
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
  }, []);

  const selected = personas?.find((item) => item.id === selectedId) || null;

  /** Puts a changed persona in the list and tells the Companion to update its sheet. */
  const replace = useCallback((persona) => {
    setPersonas((current) => {
      const list = current || [];
      return list.some((item) => item.id === persona.id) ? list.map((item) => (item.id === persona.id ? persona : item)) : [...list, persona];
    });
    void syncPersonasNow();
  }, []);

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div>
          <p>Publishing</p>
          <h1>Personas</h1>
          <span>Each persona has its own voice, accounts and schedule. You only change a post&apos;s date, time or app. The posts, file names and status are filled in for you.</span>
        </div>
        {canEdit && !creating && (
          <button type="button" className={styles.primary} onClick={() => setCreating(true)}><Plus size={16} />New persona</button>
        )}
      </header>

      {error && <p className={cx(styles.message, styles.bad)} role="alert">{error}</p>}
      <CompanionNotice companion={companion} />

      {personas === null ? (
        <div className={styles.panel}><div className={styles.empty}><Loader2 className={styles.spin} size={22} />Loading personas…</div></div>
      ) : creating ? (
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
      ) : personas.length === 0 ? (
        <div className={styles.panel}>
          <div className={styles.empty}>
            <UserRound size={30} />
            <h3>No personas yet</h3>
            <p>Make one for each person or brand you post as. Start from the Jobs &amp; placements coach, or describe your own in five short answers.</p>
            {canEdit && <button type="button" className={styles.primary} onClick={() => setCreating(true)}><Plus size={16} />New persona</button>}
          </div>
        </div>
      ) : (
        <div className={styles.layout}>
          <nav className={styles.list} aria-label="Personas">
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
                </span>
              </button>
            ))}
          </nav>
          {selected && (
            <PersonaPanel
              key={selected.id}
              persona={selected}
              accounts={accounts}
              canEdit={canEdit}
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

function PersonaPanel({ persona, accounts, canEdit, tab, setTab, companion, onChange, onDeleted }) {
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
            {persona.lastFilledAt ? `AI last wrote posts ${ago(persona.lastFilledAt)}` : "The AI writes the first week once the Companion is online"}
            {" · "}{persona.timeZone}
          </small>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => void open("sheet")}>
            {busy === "open-sheet" ? <Loader2 className={styles.spin} size={15} /> : <FileSpreadsheet size={15} />}Open sheet in Excel
          </button>
          {canEdit && (
            <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => void run("fill", () => api(`/${persona.id}/fill`, { method: "POST" }), "Asked the Companion to write the coming week. It takes a minute or two.")}>
              {busy === "fill" ? <Loader2 className={styles.spin} size={15} /> : <Sparkles size={15} />}Fill next 7 days
            </button>
          )}
        </div>
      </div>

      <div className={styles.tabs} role="tablist">
        {[["schedule", "Schedule", CalendarDays], ["brain", "Brain (skill)", Brain], ["settings", "Accounts & timing", Settings2]].map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            <Icon size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />{label}
          </button>
        ))}
      </div>

      <div className={styles.panelBody}>
        {message && <p className={cx(styles.message, styles[message.tone])} role={message.tone === "bad" ? "alert" : "status"}>{message.text}</p>}

        {tab === "schedule" && (
          <>
            {persona.missingApps.length > 0 && (
              <p className={cx(styles.notice, styles.warn)}>
                <AlertTriangle size={16} />
                <span className={styles.grow}>Link {persona.missingApps.length === 1 ? `a ${persona.missingApps[0]} account` : `accounts for ${persona.missingApps.slice(0, -1).join(", ")} and ${persona.missingApps.at(-1)}`} so these posts can go out. Until then they wait in the schedule.</span>
                <button type="button" className={styles.secondary} onClick={() => setTab("settings")}>Link accounts</button>
              </p>
            )}
            {holdingFirstWeek && persona.counts.held > 0 && (
              <p className={cx(styles.notice, styles.warn)}>
                <Pause size={16} />
                <span className={styles.grow}><b>First week on hold.</b> Read a few posts to check the voice is right, then let them go. After that, posts go out on their own.</span>
                {canEdit && (
                  <button type="button" className={styles.primary} disabled={Boolean(busy)} onClick={() => void run("release", () => api(`/${persona.id}/release`, { method: "POST" }), "All held posts are scheduled now.")}>
                    <Check size={15} />Looks good, schedule all
                  </button>
                )}
              </p>
            )}
            {!holdingFirstWeek && persona.counts.held > 0 && canEdit && (
              <p className={styles.notice}>
                <Pause size={16} />
                <span className={styles.grow}>{persona.counts.held} post{persona.counts.held === 1 ? " is" : "s are"} on hold.</span>
                <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => void run("release", () => api(`/${persona.id}/release`, { method: "POST" }), "All held posts are scheduled now.")}>Schedule all held posts</button>
              </p>
            )}
            {persona.fillError && <p className={cx(styles.notice, styles.bad)}><AlertTriangle size={16} /><span>{persona.fillError}</span></p>}
            <ScheduleTable persona={persona} canEdit={canEdit} onChange={onChange} setMessage={setMessage} />
            <p className={styles.where}>
              The same schedule is in Excel: {companion.root ? <code>{`${companion.root}${companion.root.includes("\\") ? "\\" : "/"}${personaFileNames(persona.name).folder}`}</code> : "Documents › AgenticThat Personas"} on the computer running the Companion.
              Change Date, Time or App there and save; delete a row to cancel a post; type <b>Hold</b> in Status to keep one back.
              {" "}<button type="button" className={styles.ghost} onClick={() => void open("folder")}><FolderOpen size={14} />Open folder</button>
            </p>
          </>
        )}

        {tab === "brain" && <SkillEditor persona={persona} canEdit={canEdit} busy={busy} run={run} open={open} />}

        {tab === "settings" && (
          <PersonaSettings persona={persona} accounts={accounts} canEdit={canEdit} busy={busy} run={run} onDeleted={onDeleted} />
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The schedule

function ScheduleTable({ persona, canEdit, onChange, setMessage }) {
  const [saving, setSaving] = useState(null);

  const save = async (rowId, fields) => {
    setSaving(rowId);
    try {
      const { persona: updated } = await api(`/${persona.id}/rows/${rowId}`, { method: "PATCH", body: fields });
      onChange(updated);
      const row = updated.rows.find((item) => item.id === rowId);
      if (row?.issue) setMessage({ tone: "bad", text: `Saved, but this post can't go out yet: ${row.issue}.` });
      else setMessage(null);
    } catch (failure) {
      setMessage({ tone: "bad", text: failure.message });
    } finally {
      setSaving(null);
    }
  };

  const remove = async (row) => {
    if (!window.confirm(`Cancel the ${row.appLabel} post on ${displayDate(row.date) || row.date}? The AI won't fill that day again.`)) return;
    setSaving(row.id);
    try {
      const { persona: updated } = await api(`/${persona.id}/rows/${row.id}`, { method: "DELETE" });
      onChange(updated);
    } catch (failure) {
      setMessage({ tone: "bad", text: failure.message });
    } finally {
      setSaving(null);
    }
  };

  if (!persona.rows.length && !canEdit) {
    return <div className={styles.empty}><CalendarDays size={26} /><p>No posts yet. The Companion writes the first week once it&apos;s online.</p></div>;
  }

  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr><th>Date</th><th>Time</th><th>App</th><th>Post</th><th>Status</th><th aria-label="Actions" /></tr>
        </thead>
        <tbody>
          {persona.rows.map((row) => (
            <ScheduleRow key={`${row.id}:${row.updatedAt}`} row={row} canEdit={canEdit && !row.locked} saving={saving === row.id} onSave={(fields) => save(row.id, fields)} onDelete={() => remove(row)} />
          ))}
          {!persona.rows.length && (
            <tr><td colSpan={6}><span className={styles.postEmpty}>No posts yet. The Companion writes the first week once it&apos;s online, or add one below.</span></td></tr>
          )}
          {canEdit && <AddRow persona={persona} onChange={onChange} setMessage={setMessage} />}
        </tbody>
      </table>
    </div>
  );
}

function ScheduleRow({ row, canEdit, saving, onSave, onDelete }) {
  const [time, setTime] = useState(isTime(row.time) ? row.time : "");
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(row.text);
  const [expanded, setExpanded] = useState(false);
  const limit = APP_TEXT_LIMITS[row.app];
  const tone = statusTone(row.status);

  return (
    <tr className={row.status === "Posted" ? styles.past : undefined}>
      <td>
        <input type="date" aria-label="Date" value={isDate(row.date) ? row.date : ""} disabled={!canEdit || saving}
          onChange={(event) => event.target.value && onSave({ date: event.target.value })} />
        {!isDate(row.date) && row.date && <span className={styles.note}>Typed: {row.date}</span>}
      </td>
      <td>
        <input type="time" aria-label="Time" value={time} disabled={!canEdit || saving}
          onChange={(event) => setTime(event.target.value)}
          onBlur={() => time && time !== row.time && onSave({ time })} />
      </td>
      <td>
        <select aria-label="App" value={PERSONA_APPS.includes(row.app) ? row.app : ""} disabled={!canEdit || saving} onChange={(event) => onSave({ app: event.target.value })}>
          {!PERSONA_APPS.includes(row.app) && <option value="">{row.app || "Pick…"}</option>}
          {PERSONA_APPS.map((app) => <option key={app} value={app}>{APP_LABELS[app]}</option>)}
        </select>
      </td>
      <td>
        {editing ? (
          <div className={styles.postEditor}>
            <textarea value={text} onChange={(event) => setText(event.target.value)} aria-label="Post text" autoFocus />
            <small>{text.length}{limit ? ` / ${limit}` : ""} characters</small>
            <div className={styles.actions}>
              <button type="button" className={styles.primary} disabled={saving} onClick={() => { setEditing(false); if (text.trim() !== row.text) onSave({ text }); }}>Save</button>
              <button type="button" className={styles.secondary} onClick={() => { setEditing(false); setText(row.text); }}>Cancel</button>
            </div>
          </div>
        ) : null}
        {!editing && row.media && (
          <span className={styles.mediaTag}>{row.media.kind === "video" ? <Video size={13} /> : <ImageIcon size={13} />}{row.media.name}</span>
        )}
        {editing ? null : row.text ? (
          <button type="button" className={styles.postButton} onClick={() => (canEdit ? setEditing(true) : setExpanded(!expanded))} title={canEdit ? "Edit the post" : "Show all"}>
            <span className={cx(styles.post, !expanded && styles.clamped)}>{row.text}</span>
          </button>
        ) : (
          <span className={styles.postEmpty}>{row.media || TEXT_APPS.includes(row.app) ? "The AI writes this post." : "Needs a photo or video."}</span>
        )}
      </td>
      <td>
        <span className={cx(styles.status, tone && styles[tone])}>{saving ? <Loader2 className={styles.spin} size={12} /> : null}{row.status}</span>
        {row.note && <span className={styles.note}>{row.note}</span>}
        {row.link && <span className={styles.note}><a href={row.link} target="_blank" rel="noreferrer">View post</a></span>}
      </td>
      <td>
        {canEdit && (
          <div className={styles.rowActions}>
            <button type="button" className={styles.ghost} disabled={saving} title={row.hold ? "Let it go out" : "Hold it back"} aria-label={row.hold ? "Let it go out" : "Hold it back"} onClick={() => onSave({ hold: !row.hold })}>
              {row.hold ? <Play size={15} /> : <Pause size={15} />}
            </button>
            <button type="button" className={styles.ghost} disabled={saving} title="Cancel this post" aria-label="Cancel this post" onClick={onDelete}><Trash2 size={15} /></button>
          </div>
        )}
      </td>
    </tr>
  );
}

function AddRow({ persona, onChange, setMessage }) {
  const firstApp = persona.linkedApps[0] || Object.keys(persona.cadence || {})[0] || "linkedin";
  const [draft, setDraft] = useState({ date: "", time: "10:00", app: firstApp });
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!draft.date || !draft.time) {
      setMessage({ tone: "bad", text: "Pick a date and time for the new post." });
      return;
    }
    setBusy(true);
    try {
      const { persona: updated } = await api(`/${persona.id}/rows`, { method: "POST", body: { rows: [draft] } });
      onChange(updated);
      setDraft({ ...draft, date: "" });
      setMessage({ tone: "good", text: "Added. The AI writes its text in a minute or two." });
    } catch (failure) {
      setMessage({ tone: "bad", text: failure.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr className={styles.addRow}>
      <td><input type="date" aria-label="New post date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></td>
      <td><input type="time" aria-label="New post time" value={draft.time} onChange={(event) => setDraft({ ...draft, time: event.target.value })} /></td>
      <td>
        <select aria-label="New post app" value={draft.app} onChange={(event) => setDraft({ ...draft, app: event.target.value })}>
          {PERSONA_APPS.map((app) => <option key={app} value={app}>{APP_LABELS[app]}</option>)}
        </select>
      </td>
      <td colSpan={2}><span className={styles.postEmpty}>Pick a date, time and app; the AI writes the post.</span></td>
      <td><div className={styles.rowActions}><button type="button" className={styles.secondary} disabled={busy} onClick={() => void add()}>{busy ? <Loader2 className={styles.spin} size={15} /> : <Plus size={15} />}Add</button></div></td>
    </tr>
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
      {TEXT_APPS.map((app) => {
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
      <small className={styles.note}>Instagram and YouTube posts come from photos and videos: drop them into the persona&apos;s <b>media</b> folder and they&apos;re planned and written for you.</small>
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
  const zones = useMemo(() => timeZones(persona.timeZone), [persona.timeZone]);
  const apps = useMemo(() => {
    const used = new Set([...Object.keys(cadence), ...Object.keys(links), ...accounts.map((account) => account.platform)]);
    return PERSONA_APPS.filter((app) => app !== "reddit" || used.has(app));
  }, [cadence, links, accounts]);

  const save = () => run("settings", () => api(`/${persona.id}`, { method: "PATCH", body: { name, timeZone, cadence, accounts: links, autoFill } }), "Saved.");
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

      <div className={styles.field}>
        <span>How often it posts</span>
        <small>The AI keeps the next 7 days filled to this plan.</small>
        <CadenceEditor value={cadence} onChange={setCadence} disabled={!canEdit} />
      </div>

      <label className={styles.field} style={{ gridTemplateColumns: "auto 1fr", alignItems: "center" }}>
        <input type="checkbox" checked={autoFill} disabled={!canEdit} onChange={(event) => setAutoFill(event.target.checked)} style={{ width: 18, height: 18 }} />
        <span>Let the AI write the coming week automatically</span>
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
// A new persona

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
        body: { name, skill: skillFromAnswers(name, answers), timeZone: browserTimeZone(), cadence, accounts: links, holdFirstWeek },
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

        </>}

        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={busy || !name.trim() || !showAnswers} onClick={() => void create()}>
            {busy ? <Loader2 className={styles.spin} size={15} /> : <CheckCircle2 size={15} />}Create persona
          </button>
          <button type="button" className={styles.secondary} onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </section>
  );
}

