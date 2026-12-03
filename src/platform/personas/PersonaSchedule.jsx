"use client";

// A persona's schedule as post cards that look like the real posts: picture,
// text, app and time. Each card can be approved, edited, given another
// picture (your own, a picture card, or an AI picture) or skipped.

import { useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Image as ImageIcon,
  LayoutTemplate,
  Loader2,
  Pause,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Video,
  X,
} from "lucide-react";
import {
  APP_LABELS,
  APP_TEXT_LIMITS,
  displayTime,
  isDate,
  isTime,
  NEEDS_PICTURE_APPS,
  PERSONA_APPS,
  utcToZoned,
  addDays,
} from "../../../services/publishing/queue-runner/shared/personas.js";
import { uploadPersonaMedia } from "./persona-upload";
import styles from "./personas.module.css";

const cx = (...names) => names.filter(Boolean).join(" ");
const POSTABLE_APPS = PERSONA_APPS.filter((app) => app !== "reddit");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

async function api(path, { method = "GET", body } = {}) {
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

function videoDuration(file) {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      resolve(Number.isFinite(video.duration) ? video.duration : 0);
      URL.revokeObjectURL(video.src);
    };
    video.onerror = () => resolve(0);
    video.src = URL.createObjectURL(file);
  });
}

/** Uploads a photo or video to the workspace's private storage. */
async function uploadFile(personaId, file, onProgress) {
  if (/\.hei[cf]$/i.test(file.name) || /hei[cf]/i.test(file.type)) {
    throw new Error("iPhone HEIC photos can't be posted. Upload it from the iPhone's browser (it converts it), or save it as JPG first.");
  }
  if (!/^(image\/(jpeg|png|webp)|video\/(mp4|quicktime|webm|x-m4v))$/.test(file.type)) {
    throw new Error("Choose a photo (JPG, PNG or WebP) or a video (MP4, MOV or WebM).");
  }
  const durationSeconds = file.type.startsWith("video/") ? await videoDuration(file) : 0;
  const stagedUploadId = await uploadPersonaMedia(personaId, file, onProgress);
  return { stagedUploadId, durationSeconds };
}

function dayLabel(date, today) {
  if (!isDate(date)) return "No date yet";
  const [year, month, day] = date.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  const nice = `${weekday}, ${day} ${MONTHS[month - 1]}`;
  if (date === today) return `Today · ${nice}`;
  if (date === addDays(today, 1)) return `Tomorrow · ${nice}`;
  if (date < today) return `Earlier · ${nice}`;
  return nice;
}

function statusTone(status) {
  if (status === "Posted") return "good";
  if (status.startsWith("Scheduled")) return "scheduled";
  if (status === "Hold") return "warn";
  if (status.startsWith("⚠") || status.startsWith("Failed") || status.startsWith("Missed")) return "bad";
  return "";
}

/** The words people see on a card's status: short and plain. */
function statusWords(row) {
  if (row.status === "Hold") return "Waiting for your OK";
  if (row.status.startsWith("⚠ No ") && row.status.endsWith(" account yet")) return row.status.slice(2);
  return row.status.replace(/^⚠ /, "");
}

// ---------------------------------------------------------------------------

export default function PersonaSchedule({ persona, canEdit, self = false, onChange, onOpen, setMessage, goToSettings }) {
  const today = utcToZoned(Date.now(), persona.timeZone).date;
  const [busy, setBusy] = useState("");
  const [adding, setAdding] = useState(false);
  const [upload, setUpload] = useState(null);
  const [menu, setMenu] = useState(false);
  const fileInput = useRef(null);

  const run = async (label, operation, success) => {
    setBusy(label);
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

  const addMedia = async (file) => {
    if (!file) return;
    setUpload({ name: file.name, percent: 0 });
    await run("media", async () => {
      const { stagedUploadId, durationSeconds } = await uploadFile(persona.id, file, (percent) => setUpload({ name: file.name, percent }));
      setUpload({ name: file.name, percent: 100, saving: true });
      return api(`/${persona.id}/media`, { method: "POST", body: { stagedUploadId, durationSeconds } });
    }, `${file.name} is in. The AI is writing its posts (Instagram and Facebook${file.type.startsWith("video/") ? ", plus YouTube" : ""}).`);
    setUpload(null);
  };

  const groups = useMemo(() => {
    const byDate = new Map();
    for (const row of persona.rows) {
      const key = isDate(row.date) ? row.date : "~";
      if (!byDate.has(key)) byDate.set(key, []);
      byDate.get(key).push(row);
    }
    return [...byDate.entries()].sort(([left], [right]) => left.localeCompare(right));
  }, [persona.rows]);

  const held = persona.rows.filter((row) => row.hold && !row.locked).length;
  const firstWeek = persona.holdUntil && Date.parse(persona.holdUntil) > Date.now();

  return (
    <div className={styles.schedule}>
      <Steps persona={persona} held={held} firstWeek={firstWeek} goToSettings={goToSettings} />

      <div className={styles.toolbar}>
        {canEdit && held > 0 && (
          <button type="button" className={styles.primary} disabled={Boolean(busy)} onClick={() => void run("release", () => api(`/${persona.id}/release`, { method: "POST" }), "Approved. These posts go out at their times.")}>
            {busy === "release" ? <Loader2 className={styles.spin} size={15} /> : <Check size={15} />}Approve all {held}
          </button>
        )}
        {canEdit && (
          <>
            <button type="button" className={styles.secondary} disabled={Boolean(busy) || Boolean(upload)} onClick={() => fileInput.current?.click()}>
              <Upload size={15} />Add photo or video
            </button>
            <input ref={fileInput} type="file" hidden accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm"
              onChange={(event) => { const [file] = event.target.files || []; event.target.value = ""; void addMedia(file); }} />
            <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => setAdding(!adding)}><Plus size={15} />Add post</button>
          </>
        )}
        {/* The sheet and folder live on the company's computer (the Companion), not the person's. */}
        {!self && <div className={styles.menuWrap}>
          <button type="button" className={styles.ghost} onClick={() => setMenu(!menu)} aria-expanded={menu}>More<ChevronDown size={14} /></button>
          {menu && (
            <div className={styles.menuList} role="menu" onClick={() => setMenu(false)}>
              {canEdit && persona.autoFill && <button type="button" role="menuitem" onClick={() => void run("fill", () => api(`/${persona.id}/fill`, { method: "POST" }), "Asked the AI to write the coming week. Give it a minute or two.")}><RefreshCw size={14} />Write next 7 days now</button>}
              <button type="button" role="menuitem" onClick={() => onOpen("sheet")}><FileSpreadsheet size={14} />Open in Excel</button>
              <button type="button" role="menuitem" onClick={() => onOpen("folder")}><FolderOpen size={14} />Open folder on this computer</button>
            </div>
          )}
        </div>}
      </div>

      {upload && (
        <div className={styles.uploadBar}>
          <Loader2 className={styles.spin} size={15} />
          <span>{upload.saving ? `Saving ${upload.name}…` : `Uploading ${upload.name}… ${upload.percent}%`}</span>
          <i style={{ width: `${upload.percent}%` }} />
        </div>
      )}

      {adding && canEdit && <AddPost persona={persona} today={today} onDone={(updated) => { if (updated) onChange(updated); setAdding(false); }} setMessage={setMessage} />}

      {!persona.rows.length && (persona.autoFill ? (
        <div className={styles.empty}>
          <Sparkles size={26} />
          <h3>The AI is writing the first week</h3>
          <p>Posts appear here in a minute or two while the AgenticThat Companion is open. You can also add your own photo or video.</p>
        </div>
      ) : (
        <div className={styles.empty}>
          <h3>No posts yet</h3>
          <p>This person&apos;s posts appear here and on the Content calendar. Add a post, or a photo or video of theirs.</p>
        </div>
      ))}

      {groups.map(([date, rows]) => (
        <section key={date} className={styles.day}>
          <h3>{dayLabel(date === "~" ? "" : date, today)}</h3>
          <div className={styles.cards}>
            {rows.map((row) => (
              <PostCard key={`${row.id}:${row.updatedAt}`} persona={persona} row={row} canEdit={canEdit && !row.locked} onChange={onChange} setMessage={setMessage} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Setup at a glance: persona made, accounts linked, first week checked. */
function Steps({ persona, held, firstWeek, goToSettings }) {
  const accountsDone = persona.missingApps.length === 0;
  const checked = !firstWeek || held === 0;
  if (accountsDone && checked) return null;
  return (
    <ol className={styles.steps}>
      <li className={styles.stepDone}><Check size={14} /><span><b>Persona ready</b> Its voice and plan are set.</span></li>
      <li className={accountsDone ? styles.stepDone : styles.stepNow}>
        {accountsDone ? <Check size={14} /> : <span className={styles.stepNumber}>2</span>}
        <span><b>Link accounts</b> {accountsDone ? "All set." : `Still needed: ${persona.missingApps.join(", ")}.`}</span>
        {!accountsDone && goToSettings && <button type="button" className={styles.secondary} onClick={goToSettings}>Link</button>}
      </li>
      <li className={checked ? styles.stepDone : accountsDone ? styles.stepNow : undefined}>
        {checked ? <Check size={14} /> : <span className={styles.stepNumber}>3</span>}
        <span><b>Check the first week</b> {checked ? "Done. Posts go out by themselves now." : "Look through the cards below, then press Approve all."}</span>
      </li>
    </ol>
  );
}

// ---------------------------------------------------------------------------

function AppBadge({ app }) {
  return <span className={cx(styles.appBadge, styles[`app_${app}`])}>{APP_LABELS[app] || app || "App?"}</span>;
}

function Picture({ persona, row, canEdit, onChange, setMessage }) {
  const [working, setWorking] = useState("");
  const fileInput = useRef(null);
  const media = row.media;
  const waiting = row.pictureRequest || ((row.pictureMode === "card" || row.pictureMode === "ai") && !media);
  const needsOne = NEEDS_PICTURE_APPS.includes(row.app);

  const change = async (label, body) => {
    setWorking(label);
    try {
      const { persona: updated } = await api(`/${persona.id}/rows/${row.id}/picture`, { method: "POST", body });
      onChange(updated);
    } catch (failure) {
      setMessage({ tone: "bad", text: failure.message });
    } finally {
      setWorking("");
    }
  };
  const replace = async (file) => {
    if (!file) return;
    setWorking("upload");
    try {
      const uploaded = await uploadFile(persona.id, file);
      await change("upload", uploaded);
      setMessage({ tone: "good", text: "Picture changed. The AI is rewriting the caption to match it." });
    } catch (failure) {
      setMessage({ tone: "bad", text: failure.message });
      setWorking("");
    }
  };

  const tools = canEdit && (
    <div className={styles.pictureTools}>
      <button type="button" disabled={Boolean(working)} onClick={() => fileInput.current?.click()} title="Use your own photo or video"><Upload size={13} />{media ? "Replace" : "Upload"}</button>
      <button type="button" disabled={Boolean(working)} onClick={() => void change("ai", { action: "ai" })} title="Ask your ChatGPT or Gemini for a realistic picture"><Sparkles size={13} />AI picture</button>
      <button type="button" disabled={Boolean(working)} onClick={() => void change("card", { action: "card" })} title="A clean picture with the post's key words"><LayoutTemplate size={13} />Card</button>
      {media && <button type="button" disabled={Boolean(working)} onClick={() => void change("remove", { action: "remove" })} title={needsOne ? "A picture card is made instead" : "Post the text alone"}><X size={13} />Remove</button>}
      <input ref={fileInput} type="file" hidden accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm"
        onChange={(event) => { const [file] = event.target.files || []; event.target.value = ""; void replace(file); }} />
    </div>
  );

  if (working === "upload") {
    return <div className={cx(styles.picture, styles.pictureWaiting)}><Loader2 className={styles.spin} size={20} /><span>Uploading your picture…</span></div>;
  }
  if (media) {
    return (
      <div className={styles.picture}>
        {media.url
          ? media.kind === "video"
            ? <video src={media.url} controls muted playsInline preload="metadata" />
            : <img src={media.url} alt={`Picture for this ${APP_LABELS[row.app] || ""} post`} loading="lazy" />
          : <div className={styles.pictureLocal}>{media.kind === "video" ? <Video size={22} /> : <ImageIcon size={22} />}<span>{media.name}</span><small>On the Companion's computer</small></div>}
        {row.pictureRequest && <div className={styles.pictureOverlay}><Loader2 className={styles.spin} size={16} />{row.pictureRequest === "ai" ? "Making an AI picture…" : "Making a picture card…"}</div>}
        {row.captionFromPicture && <div className={styles.pictureOverlay}><Loader2 className={styles.spin} size={16} />Rewriting the caption for this picture…</div>}
        {tools}
      </div>
    );
  }
  if (waiting) {
    return (
      <div className={cx(styles.picture, styles.pictureWaiting)}>
        <Loader2 className={styles.spin} size={20} />
        <span>{row.pictureRequest === "ai" || row.pictureMode === "ai" ? "Your AI is making a picture…" : row.text ? "Making its picture card…" : "Its picture comes after the text."}</span>
        {tools}
      </div>
    );
  }
  if (!canEdit) return null;
  return (
    <div className={styles.pictureNone}>
      <span>No picture: posted as text.</span>
      {tools}
    </div>
  );
}

function PostCard({ persona, row, canEdit, onChange, setMessage }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ date: row.date, time: isTime(row.time) ? row.time : "", app: row.app, text: row.text });
  const [saving, setSaving] = useState("");
  const [expanded, setExpanded] = useState(false);
  const tone = statusTone(row.status);
  const limit = APP_TEXT_LIMITS[draft.app];

  const save = async (label, fields) => {
    setSaving(label);
    try {
      const { persona: updated } = await api(`/${persona.id}/rows/${row.id}`, { method: "PATCH", body: fields });
      onChange(updated);
      const after = updated.rows.find((item) => item.id === row.id);
      if (after?.issue && after.issue !== "Making its picture") setMessage({ tone: "bad", text: `Saved, but it can't go out yet: ${after.issue}.` });
      return true;
    } catch (failure) {
      setMessage({ tone: "bad", text: failure.message });
      return false;
    } finally {
      setSaving("");
    }
  };
  const skip = async () => {
    if (!window.confirm("Skip this post? It won't be posted, and the AI won't fill that day on this app again.")) return;
    setSaving("skip");
    try {
      const { persona: updated } = await api(`/${persona.id}/rows/${row.id}`, { method: "DELETE" });
      onChange(updated);
    } catch (failure) {
      setMessage({ tone: "bad", text: failure.message });
      setSaving("");
    }
  };
  const saveEdits = async () => {
    const fields = {};
    if (draft.date !== row.date) fields.date = draft.date;
    if (draft.time && draft.time !== row.time) fields.time = draft.time;
    if (draft.app !== row.app) fields.app = draft.app;
    if (draft.text.trim() !== row.text) fields.text = draft.text;
    if (!Object.keys(fields).length || await save("edit", fields)) setEditing(false);
  };

  return (
    <article className={cx(styles.card, row.status === "Posted" && styles.cardPosted)}>
      <header className={styles.cardHead}>
        <AppBadge app={row.app} />
        <span className={styles.cardTime}>{isTime(row.time) ? displayTime(row.time) : row.time || "No time"}</span>
        <span className={cx(styles.status, tone && styles[tone])}>{saving ? <Loader2 className={styles.spin} size={11} /> : null}{statusWords(row)}</span>
      </header>

      {editing ? (
        <div className={styles.cardEdit}>
          <div className={styles.cardEditRow}>
            <input type="date" aria-label="Date" value={isDate(draft.date) ? draft.date : ""} onChange={(event) => setDraft({ ...draft, date: event.target.value })} />
            <input type="time" aria-label="Time" value={draft.time} onChange={(event) => setDraft({ ...draft, time: event.target.value })} />
            <select aria-label="App" value={POSTABLE_APPS.includes(draft.app) ? draft.app : ""} onChange={(event) => setDraft({ ...draft, app: event.target.value })}>
              {!POSTABLE_APPS.includes(draft.app) && <option value="">Pick an app</option>}
              {POSTABLE_APPS.map((app) => <option key={app} value={app}>{APP_LABELS[app]}</option>)}
            </select>
          </div>
          <textarea value={draft.text} aria-label="Post text" onChange={(event) => setDraft({ ...draft, text: event.target.value })} placeholder="Leave empty and the AI writes it." />
          <small className={cx(styles.count, limit && draft.text.length > limit && styles.countOver)}>{draft.text.length}{limit ? ` / ${limit}` : ""}</small>
          <div className={styles.cardActions}>
            <button type="button" className={styles.primary} disabled={Boolean(saving)} onClick={() => void saveEdits()}>{saving === "edit" ? <Loader2 className={styles.spin} size={14} /> : <Check size={14} />}Save</button>
            <button type="button" className={styles.secondary} onClick={() => { setEditing(false); setDraft({ date: row.date, time: isTime(row.time) ? row.time : "", app: row.app, text: row.text }); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <Picture persona={persona} row={row} canEdit={canEdit} onChange={onChange} setMessage={setMessage} />
          {row.text ? (
            <button type="button" className={styles.cardText} onClick={() => setExpanded(!expanded)} title={expanded ? "Show less" : "Show all"}>
              <span className={cx(!expanded && styles.clamp)}>{row.text}</span>
            </button>
          ) : (
            <p className={styles.cardWriting}><Loader2 className={styles.spin} size={13} />The AI is writing this post…</p>
          )}
          {row.note && <p className={styles.cardNote}>{row.note}</p>}
          {row.link && <a className={styles.cardLink} href={row.link} target="_blank" rel="noreferrer"><ExternalLink size={13} />View the post</a>}
          {canEdit && (
            <div className={styles.cardActions}>
              {row.hold
                ? <button type="button" className={styles.primary} disabled={Boolean(saving)} onClick={() => void save("approve", { hold: false })}><Check size={14} />Approve</button>
                : <button type="button" className={styles.secondary} disabled={Boolean(saving)} onClick={() => void save("pause", { hold: true })} title="Keep it back for now"><Pause size={14} />Pause</button>}
              <button type="button" className={styles.secondary} disabled={Boolean(saving)} onClick={() => setEditing(true)}><Pencil size={14} />Edit</button>
              <button type="button" className={styles.ghost} disabled={Boolean(saving)} onClick={() => void skip()} title="Don't post this"><Trash2 size={14} />Skip</button>
            </div>
          )}
        </>
      )}
    </article>
  );
}

function AddPost({ persona, today, onDone, setMessage }) {
  const [draft, setDraft] = useState({ date: addDays(today, 1), time: "10:00", app: persona.linkedApps[0] || "linkedin", text: "" });
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      const { persona: updated } = await api(`/${persona.id}/rows`, { method: "POST", body: { rows: [{ ...draft, text: draft.text.trim() }] } });
      setMessage({ tone: "good", text: draft.text.trim() ? "Added." : "Added. The AI writes it in a minute or two." });
      onDone(updated);
    } catch (failure) {
      setMessage({ tone: "bad", text: failure.message });
      setBusy(false);
    }
  };
  return (
    <div className={styles.addPost}>
      <div className={styles.cardEditRow}>
        <input type="date" aria-label="Date" value={draft.date} min={today} onChange={(event) => setDraft({ ...draft, date: event.target.value })} />
        <input type="time" aria-label="Time" value={draft.time} onChange={(event) => setDraft({ ...draft, time: event.target.value })} />
        <select aria-label="App" value={draft.app} onChange={(event) => setDraft({ ...draft, app: event.target.value })}>
          {POSTABLE_APPS.map((app) => <option key={app} value={app}>{APP_LABELS[app]}</option>)}
        </select>
      </div>
      <textarea value={draft.text} onChange={(event) => setDraft({ ...draft, text: event.target.value })} placeholder="What should it say? Leave empty and the AI writes it in the persona's voice." />
      <div className={styles.cardActions}>
        <button type="button" className={styles.primary} disabled={busy || !draft.date || !draft.time} onClick={() => void add()}>{busy ? <Loader2 className={styles.spin} size={14} /> : <Plus size={14} />}Add post</button>
        <button type="button" className={styles.secondary} onClick={() => onDone(null)}>Cancel</button>
      </div>
    </div>
  );
}
