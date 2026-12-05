"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Clapperboard, Copy, Lightbulb, Loader2, PenLine, RefreshCw, Sparkles, Unlink } from "lucide-react";
import PersonaCalendar from "./PersonaCalendar";
import PersonaProfileMaker from "./PersonaProfileMaker";
import PostComposer from "./PostComposer";
import { businessApi } from "./persona-api";
import personaStyles from "./personas.module.css";
import styles from "./posts.module.css";

// The Posts tab, made simple: ideas for this week (from what the business
// told us), writing one (the AI drafts it, the owner checks it, then sends
// it), the business's AI avatar for marketing videos, and the calendar.

const cx = (...names) => names.filter(Boolean).join(" ");
const APP_LABELS = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X", google: "Google", youtube: "YouTube" };

export default function PersonaPosts({ business, canEdit, onSent, onOpenAccounts, onOpenPeople, onChanged, initialIdea = null }) {
  const path = `/${encodeURIComponent(business.id)}`;
  const [ideas, setIdeas] = useState(null);
  const [skipped, setSkipped] = useState([]);
  const [loadingIdeas, setLoadingIdeas] = useState(false);
  const [start, setStart] = useState(null);
  const [showCalendar, setShowCalendar] = useState(false);
  const [videoIdea, setVideoIdea] = useState(null);

  const loadIdeas = useCallback(async (skip = []) => {
    setLoadingIdeas(true);
    try {
      const result = await businessApi(`${path}/posts/ideas`, { method: "POST", body: { skip } });
      setIdeas(result.ideas);
    } catch {
      setIdeas((current) => current || []);
    } finally {
      setLoadingIdeas(false);
    }
  }, [path]);
  useEffect(() => { void loadIdeas(); }, [loadIdeas]);

  // An idea from another tab ("Thank your regulars"): start writing it.
  const handedKey = initialIdea?.key || "";
  useEffect(() => {
    if (!handedKey) return;
    write({ id: `handed-${handedKey}`, brief: initialIdea.idea, title: initialIdea.idea, app: "" });
  }, [handedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const otherIdeas = () => {
    const skip = [...skipped, ...(ideas || []).map((idea) => idea.title)];
    setSkipped(skip);
    void loadIdeas(skip);
  };

  const write = (idea) => {
    setStart({ key: `${idea.id}-${Date.now()}`, brief: idea.brief, title: idea.title, app: idea.app });
    window.setTimeout(() => document.getElementById("persona-composer")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  return (
    <div className={styles.page}>
      {canEdit && (
        <section>
          <div className={styles.sectionHead}>
            <h3><Lightbulb size={17} />Ideas for this week</h3>
            <button type="button" className={personaStyles.ghost} disabled={loadingIdeas} onClick={otherIdeas}>
              {loadingIdeas ? <Loader2 className={personaStyles.spin} size={14} /> : <RefreshCw size={14} />}Other ideas
            </button>
          </div>
          {!ideas ? (
            <div className={styles.ideas}>
              {[0, 1, 2].map((index) => <div key={index} className={cx(styles.idea, styles.ideaLoading)}><span /><span /><span /></div>)}
            </div>
          ) : ideas.length ? (
            <div className={styles.ideas}>
              {ideas.map((idea) => (
                <article key={idea.id} className={styles.idea}>
                  <span className={styles.ideaWhen}>{idea.day} · {APP_LABELS[idea.app] || idea.app}</span>
                  <strong>{idea.title}</strong>
                  <p>{idea.why}</p>
                  <span className={personaStyles.actions}>
                    <button type="button" className={personaStyles.primary} onClick={() => write(idea)}><PenLine size={14} />Write this post</button>
                    {business.avatar && <button type="button" className={personaStyles.secondary} onClick={() => setVideoIdea({ key: `${idea.id}-${Date.now()}`, text: idea.brief || idea.title })}><Clapperboard size={14} />Video</button>}
                  </span>
                </article>
              ))}
            </div>
          ) : (
            <p className={personaStyles.notice}>No ideas right now. Write your own below.</p>
          )}
        </section>
      )}

      {canEdit && (
        <div id="persona-composer">
          <PostComposer business={business} onSent={onSent} onOpenAccounts={onOpenAccounts} start={start} />
        </div>
      )}

      {canEdit && <AvatarSection business={business} path={path} videoIdea={videoIdea} ideas={ideas || []} onChanged={onChanged} />}

      <section>
        <button type="button" className={styles.calendarToggle} aria-expanded={showCalendar} onClick={() => setShowCalendar((value) => !value)}>
          <CalendarDays size={16} />{showCalendar ? "Hide the calendar" : "See the calendar"}
        </button>
        {showCalendar && (
          <div style={{ marginTop: 12 }}>
            <PersonaCalendar canEdit={canEdit} companyName={business.name} businessId={business.id} onAddPeople={onOpenPeople} />
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The AI avatar: a presenter for the business's marketing videos.

function AvatarSection({ business, path, videoIdea, ideas, onChanged }) {
  const [making, setMaking] = useState(false);
  const [about, setAbout] = useState("");
  const [script, setScript] = useState(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState(null);
  const [noPhoto, setNoPhoto] = useState(false);
  const avatar = business.avatar;

  const writeScript = useCallback(async (idea) => {
    setBusy("script");
    setNote(null);
    try {
      const result = await businessApi(`${path}/video-script`, { method: "POST", body: { idea } });
      setScript(result.script);
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    } finally {
      setBusy("");
    }
  }, [path]);

  // "Video" on an idea: write its script.
  const videoKey = videoIdea?.key || "";
  useEffect(() => {
    if (!videoKey || !avatar) return;
    setAbout(videoIdea.text);
    void writeScript(videoIdea.text);
    window.setTimeout(() => document.getElementById("persona-avatar")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }, [videoKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const link = async (persona) => {
    try {
      onChanged(await businessApi(`${path}/avatar`, { method: "PUT", body: { personaId: persona.id } }));
      setMaking(false);
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    }
  };

  const unlink = async () => {
    try {
      onChanged(await businessApi(`${path}/avatar`, { method: "DELETE" }));
      setScript(null);
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(script.script);
      setNote({ kind: "good", text: "Script copied. Paste it into HeyGen or Higgsfield to make the video." });
    } catch {
      setNote({ kind: "warn", text: "Select the script and copy it." });
    }
  };

  if (making) {
    const kind = (business.typeLabel || "business").toLowerCase();
    return (
      <section id="persona-avatar">
        <PersonaProfileMaker
          heading={`Create an AI avatar for ${business.name}`}
          intro="A friendly AI presenter for your marketing videos. Describe who you'd like; the AI writes their profile and makes their face and photos. It's kept as your video presenter and never posts by itself."
          initialDescription={`Friendly presenter for ${business.name}, a ${kind}${business.profile?.city ? ` in ${business.profile.city}` : ""}`}
          onCancel={() => setMaking(false)}
          onCreated={(persona) => void link(persona)}
        />
      </section>
    );
  }

  return (
    <section id="persona-avatar" className={styles.avatar}>
      {!avatar ? (
        <div className={styles.avatarEmpty}>
          <span className={styles.avatarIcon} aria-hidden="true"><Clapperboard size={22} /></span>
          <div>
            <h3>An AI avatar for your videos</h3>
            <p>A friendly AI presenter who stars in {business.name}&apos;s short marketing videos, made with HeyGen or Higgsfield. It never posts by itself, and videos made with it should be marked as AI-made when you post them.</p>
          </div>
          <button type="button" className={personaStyles.primary} onClick={() => setMaking(true)}><Sparkles size={15} />Create an AI avatar</button>
        </div>
      ) : (
        <div className={styles.avatarHas}>
          <div className={styles.avatarWho}>
            {noPhoto
              ? <span className={styles.avatarInitials} aria-hidden="true">{(avatar.name.match(/\p{L}+/gu) || ["?"]).slice(0, 2).map((word) => word[0]).join("").toUpperCase()}</span>
              : <img src={`/api/personas/${encodeURIComponent(avatar.personaId)}/photo/0`} alt="" onError={() => setNoPhoto(true)} />}
            <div>
              <span className={styles.aiBadge}>{avatar.fromPerson ? "AI avatar of a real person" : "AI avatar"}</span>
              <strong>{avatar.name}</strong>
              <small>{business.name}&apos;s video presenter{avatar.fromPerson ? ", made from their photo with their OK" : ""}</small>
            </div>
            <button type="button" className={personaStyles.ghost} title="Stop using this avatar" onClick={() => void unlink()}><Unlink size={14} />Unlink</button>
          </div>
          <div className={styles.scriptBox}>
            <h3>Write a video script</h3>
            <div className={styles.scriptRow}>
              <input value={about} onChange={(event) => setAbout(event.target.value)} placeholder="What's the video about? Like “our weekend thali”" maxLength={300}
                onKeyDown={(event) => { if (event.key === "Enter" && !busy) void writeScript(about); }} />
              <button type="button" className={personaStyles.primary} disabled={Boolean(busy)} onClick={() => void writeScript(about)}>
                {busy === "script" ? <Loader2 className={personaStyles.spin} size={15} /> : <Sparkles size={15} />}Write it
              </button>
            </div>
            {!script && ideas.length > 0 && (
              <div className={styles.scriptIdeas}>
                {ideas.slice(0, 3).map((idea) => <button key={idea.id} type="button" onClick={() => { setAbout(idea.brief || idea.title); void writeScript(idea.brief || idea.title); }}>{idea.title}</button>)}
              </div>
            )}
            {script && (
              <article className={styles.script}>
                <header><strong>{script.title}</strong><small>About {Math.max(10, Math.round(script.words / 2.5))} seconds</small></header>
                <p>{script.script}</p>
                {script.caption && <p className={styles.caption}><b>Caption:</b> {script.caption}</p>}
                <span className={personaStyles.actions}>
                  <button type="button" className={personaStyles.secondary} onClick={() => void copy()}><Copy size={14} />Copy script</button>
                  <button type="button" className={personaStyles.ghost} disabled={Boolean(busy)} onClick={() => void writeScript(about)}><RefreshCw size={14} />Write another</button>
                </span>
                <small className={styles.next}>Next: make the video right here with HeyGen or Higgsfield. For now, paste the script there with {avatar.name}&apos;s photos from your Google Drive.</small>
              </article>
            )}
          </div>
        </div>
      )}
      {note && <p className={cx(personaStyles.notice, personaStyles[note.kind])} role={note.kind === "bad" ? "alert" : "status"} style={{ marginTop: 12 }}>{note.text}</p>}
    </section>
  );
}
