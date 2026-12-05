"use client";

// Personas → Create from a role. One line about the role in; the AI writes the
// profile, Gemini or Higgsfield makes faces to pick from and four photos of that same
// person; on Save they go to the company's Google Drive and the persona is made.

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, ImagePlus, Loader2, RefreshCw, Sparkles, Trash2, UserRound, X } from "lucide-react";
import styles from "./personas.module.css";

const cx = (...names) => names.filter(Boolean).join(" ");

async function api(path = "", { method = "GET", body } = {}) {
  const response = await fetch(`/api/personas/profiles${path}`, {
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

const WORKING = {
  faces: "Making 4 faces to pick from. About a minute…",
  // Gemini uses the chosen face directly; Higgsfield learns it first.
  learning: "Learning this face, so every photo is the same person. This takes a few minutes; you can leave this page and come back.",
  photos: "Making 4 photos of them…",
};

// `initialDescription`, `heading` and `intro`: when a business makes its AI
// avatar from Posts, the role comes filled in from the business.
export default function PersonaProfileMaker({ onCancel, onCreated, initialDescription = "", heading = "Create a persona from a role", intro = "" }) {
  const [overview, setOverview] = useState(null);
  const [draft, setDraft] = useState(null);
  const [description, setDescription] = useState(initialDescription);
  const [provider, setProvider] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api().then(setOverview).catch((failure) => setError(failure.message));
  }, []);

  const act = async (label, request) => {
    setBusy(label);
    setError("");
    try {
      const result = await request();
      if (result?.draft) setDraft(result.draft);
      return result;
    } catch (failure) {
      setError(failure.message);
      return null;
    } finally {
      setBusy("");
    }
  };

  // While Higgsfield works, ask how it's going every few seconds.
  const draftId = draft?.id;
  const working = draft?.working;
  useEffect(() => {
    if (!draftId || !working) return undefined;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const { draft: next } = await api(`/${draftId}`);
        if (!cancelled) setDraft(next);
      } catch { /* try again next time */ }
    }, 4_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [draftId, working]);

  const ready = overview?.ready;
  const providers = ready?.providers || [];
  const chosen = providers.includes(provider) ? provider : providers[0] || "";
  const start = () => act("start", () => api("", { method: "POST", body: { description, provider: chosen } }));
  const blocked = ready && (!ready.ai || !ready.images);

  return (
    <section className={styles.panel} aria-label={heading}>
      <div className={styles.panelHead}>
        <div>
          <h2>{heading}</h2>
          <small>{intro || "Describe the role. The AI writes their profile and makes their photos. Check it, then save it to your Google Drive."}</small>
        </div>
        <button type="button" className={styles.ghost} onClick={onCancel}><X size={16} />Close</button>
      </div>
      <div className={cx(styles.panelBody, styles.form)}>
        {error && <p className={cx(styles.message, styles.bad)} role="alert">{error}</p>}
        {ready && !ready.images && <p className={cx(styles.notice, styles.warn)}><AlertTriangle size={16} /><span>Add GEMINI_API_KEY or the Higgsfield API key (HIGGSFIELD_API_KEY) to the server to make photos.</span></p>}
        {ready && !ready.ai && <p className={cx(styles.notice, styles.warn)}><AlertTriangle size={16} /><span>Add GEMINI_API_KEY to the server so the AI can write the profile.</span></p>}
        {ready && !ready.drive && <p className={styles.notice}><AlertTriangle size={16} /><span>{ready.driveReason} You can start now and save when that&apos;s done.</span></p>}

        {!draft ? (
          <>
            <div className={styles.field}>
              <span>What is this persona&apos;s role?</span>
              <div className={styles.describeRow}>
                <input value={description} maxLength={400} autoFocus placeholder="e.g. Fitness influencer for busy working women in India"
                  onChange={(event) => setDescription(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter" && description.trim().length > 2 && !busy && !blocked) void start(); }} />
                {providers.length > 1 && (
                  <select aria-label="Photos made with" value={chosen} onChange={(event) => setProvider(event.target.value)} style={{ width: "auto" }}>
                    {providers.map((item) => <option key={item} value={item}>Photos: {item === "gemini" ? "Gemini" : "Higgsfield"}</option>)}
                  </select>
                )}
                <button type="button" className={styles.primary} disabled={Boolean(busy) || blocked || description.trim().length < 3}
                  onClick={() => void start()}>
                  {busy === "start" ? <Loader2 className={styles.spin} size={15} /> : <Sparkles size={15} />}Create persona
                </button>
              </div>
              <small>{busy === "start" ? "Writing their profile…" : "Each persona gets its own face, different from your other personas."}</small>
            </div>
            {overview?.drafts?.length > 0 && (
              <div className={styles.field}>
                <span>Not saved yet</span>
                <div className={styles.drafts}>
                  {overview.drafts.map((item) => (
                    <button key={item.id} type="button" className={styles.secondary} onClick={() => setDraft(item)}>
                      {item.face ? <img className={styles.avatar} src={item.face} alt="" style={{ width: 24, height: 24 }} /> : <UserRound size={15} />}
                      {item.profile.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <Draft key={draft.id} draft={draft} busy={busy} act={act} canSave={Boolean(ready?.drive)}
            onCreated={onCreated} onDiscarded={() => { setDraft(null); api().then(setOverview).catch(() => undefined); }} />
        )}
      </div>
    </section>
  );
}

function Draft({ draft, busy, act, canSave, onCreated, onDiscarded }) {
  const [words, setWords] = useState(() => wordsOf(draft.profile));
  const [showFaces, setShowFaces] = useState(false);
  const saved = useRef(wordsOf(draft.profile));
  const changed = JSON.stringify(words) !== JSON.stringify(saved.current);

  const choose = (index) => act("face", () => api(`/${draft.id}/face`, { method: "POST", body: { index } })).then(() => setShowFaces(false));

  const save = useCallback(async () => {
    if (changed) {
      const result = await act("words", () => api(`/${draft.id}`, { method: "PATCH", body: { ...words, topics: words.topics.split("\n") } }));
      if (!result) return;
      saved.current = wordsOf(result.draft.profile);
    }
    const result = await act("save", () => api(`/${draft.id}/save`, { method: "POST", body: { timeZone: browserTimeZone() } }));
    if (result?.persona) onCreated(result.persona);
  }, [act, changed, draft.id, onCreated, words]);

  const discard = async () => {
    if (!window.confirm(`Throw away ${draft.profile.name}? The pictures aren't saved anywhere.`)) return;
    if (await act("discard", () => api(`/${draft.id}`, { method: "DELETE" }))) onDiscarded();
  };

  const picking = draft.stage === "pick" || (draft.stage === "review" && showFaces);

  return (
    <>
      <div className={styles.profileHead}>
        {draft.face ? <img className={styles.avatarBig} src={draft.face} alt={`${draft.profile.name}'s profile photo`} /> : <span className={cx(styles.avatarBig, styles.photoSlot)} style={{ display: "grid" }}><UserRound size={30} /></span>}
        <div>
          <h3>{draft.profile.name}</h3>
          <p>{draft.profile.bio}</p>
          <small className={styles.note}>{draft.description} · photos by {draft.provider === "gemini" ? "Gemini" : "Higgsfield"}</small>
        </div>
      </div>

      {draft.error && <p className={cx(styles.message, styles.bad)} role="alert">{draft.error}</p>}
      {draft.working && <p className={styles.working}><Loader2 className={styles.spin} size={16} />{WORKING[draft.stage]}</p>}

      {draft.stage === "faces" && (
        <div className={styles.faceGrid}>{Array.from({ length: 4 }, (_, index) => <span key={index} className={cx(styles.faceOption, styles.photoSlot)} />)}</div>
      )}

      {picking && (
        <div className={styles.field}>
          <span>Pick their face</span>
          <small>Every photo will be this same person.</small>
          <div className={styles.faceGrid}>
            {draft.faces.map((url, index) => (
              <button key={url} type="button" className={styles.faceOption} aria-pressed={draft.face === url} disabled={Boolean(busy)} onClick={() => void choose(index)}>
                <img src={url} alt={`Face option ${index + 1}`} />
              </button>
            ))}
          </div>
          <span className={styles.actions}>
            <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => void act("faces", () => api(`/${draft.id}/faces`, { method: "POST" }))}>
              {busy === "faces" ? <Loader2 className={styles.spin} size={15} /> : <RefreshCw size={15} />}New faces
            </button>
            {busy === "face" && <span className={styles.note}><Loader2 className={styles.spin} size={13} /> Starting…</span>}
          </span>
        </div>
      )}

      {(draft.stage === "photos" || draft.stage === "review") && (
        <div className={styles.field}>
          <span>Photos</span>
          <div className={styles.photoGrid}>
            {draft.stage === "photos"
              ? Array.from({ length: draft.photosWanted }, (_, index) => (draft.photos[index] ? <img key={index} src={draft.photos[index]} alt="" /> : <span key={index} className={styles.photoSlot} />))
              : draft.photos.map((url, index) => <img key={url} src={url} alt={`${draft.profile.name}, photo ${index + 1}`} />)}
          </div>
        </div>
      )}

      {draft.stage === "review" && (
        <>
          <div className={styles.twoCol}>
            <label className={styles.field}>
              <span>Name</span>
              <input value={words.name} maxLength={80} onChange={(event) => setWords({ ...words, name: event.target.value })} />
            </label>
            <label className={styles.field}>
              <span>Bio</span>
              <input value={words.bio} maxLength={160} onChange={(event) => setWords({ ...words, bio: event.target.value })} />
              <small className={cx(styles.count, words.bio.length > 150 && styles.countOver)}>{words.bio.length}/150</small>
            </label>
          </div>
          <label className={styles.field}>
            <span>About them</span>
            <textarea value={words.about} onChange={(event) => setWords({ ...words, about: event.target.value })} />
          </label>
          <div className={styles.twoCol}>
            <label className={styles.field}>
              <span>What they post about (one per line)</span>
              <textarea value={words.topics} onChange={(event) => setWords({ ...words, topics: event.target.value })} />
            </label>
            <label className={styles.field}>
              <span>How they sound</span>
              <textarea value={words.voice} onChange={(event) => setWords({ ...words, voice: event.target.value })} />
            </label>
          </div>
          <div className={styles.actions} style={{ justifyContent: "space-between" }}>
            <span className={styles.actions}>
              <button type="button" className={styles.primary} disabled={Boolean(busy) || !canSave || !words.name.trim()} onClick={() => void save()}
                title={canSave ? "" : "Connect Google and make the posting sheet first (Publishing → Google Sheet)"}>
                {busy === "save" || busy === "words" ? <Loader2 className={styles.spin} size={15} /> : <CheckCircle2 size={15} />}Save to Google Drive and create
              </button>
              <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => void act("photos", () => api(`/${draft.id}/photos`, { method: "POST" }))}>
                {busy === "photos" ? <Loader2 className={styles.spin} size={15} /> : <ImagePlus size={15} />}Make new photos
              </button>
              <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => setShowFaces((value) => !value)}>
                <UserRound size={15} />{showFaces ? "Keep this face" : "Different face"}
              </button>
            </span>
            <button type="button" className={styles.ghost} disabled={Boolean(busy)} onClick={() => void discard()}><Trash2 size={15} />Throw away</button>
          </div>
          {busy === "save" && <small className={styles.note}><Check size={12} /> Saving the photos to Google Drive…</small>}
        </>
      )}

      {draft.stage !== "review" && (
        <span className={styles.actions}>
          <button type="button" className={styles.ghost} disabled={Boolean(busy)} onClick={() => void discard()}><Trash2 size={15} />Throw away</button>
        </span>
      )}
    </>
  );
}

function wordsOf(profile) {
  return { name: profile.name, bio: profile.bio, about: profile.about, voice: profile.voice, topics: (profile.topics || []).join("\n") };
}
