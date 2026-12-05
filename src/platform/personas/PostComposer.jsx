"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Eye, ImagePlus, Link2, Loader2, Send, Sparkles, X } from "lucide-react";
import { businessApi } from "./persona-api";
import { uploadStagedMedia } from "./persona-upload";
import personaStyles from "./personas.module.css";
import styles from "./business.module.css";

// Write a post without leaving the persona: say what it's about, the AI
// drafts it in the persona's voice, change anything, choose where it goes
// (its own accounts and Google), post now or later. A photo or video can go
// with it; Instagram (and YouTube, for a video) only take a post with one.

const cx = (...names) => names.filter(Boolean).join(" ");
const APP_LABELS = { facebook: "Facebook", linkedin: "LinkedIn", x: "X", google: "Google", instagram: "Instagram", youtube: "YouTube" };
const BUTTONS = [["", "No button"], ["LEARN_MORE", "Learn more"], ["BOOK", "Book"], ["ORDER", "Order"], ["SHOP", "Shop"], ["SIGN_UP", "Sign up"]];
const LIMITS = { facebook: 2000, linkedin: 3000, x: 280, google: 1500, instagram: 2200, youtube: 5000 };
/** Whether a channel can take this post: Instagram needs a photo or video, YouTube a video. */
const fits = (channel, media) => !channel.needs || (channel.needs === "media" ? Boolean(media?.id) : media?.kind === "video" && Boolean(media?.id));
const NEEDS = { media: "Add a photo or video", video: "Add a video" };
const whenOf = (at) => new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * `start`: an idea chosen from "Ideas for this week" ({ brief, app, key }):
 * the composer fills in, picks that app and writes the post. Nothing is sent
 * until the owner has reviewed it.
 */
export default function PostComposer({ business, onSent, onOpenAccounts, start = null }) {
  const path = `/${encodeURIComponent(business.id)}/posts`;
  const [channels, setChannels] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [idea, setIdea] = useState("");
  const [text, setText] = useState("");
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState("");
  const [button, setButton] = useState("");
  const [url, setUrl] = useState(business.profile?.bookingUrl || business.profile?.website || "");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  // The attached photo or video: { name, kind, preview, progress, id (once stored) }.
  const [media, setMedia] = useState(null);
  const [rights, setRights] = useState(false);
  const fileInput = useRef(null);

  useEffect(() => {
    businessApi(`${path}/channels`)
      .then(({ channels: list }) => {
        setChannels(list);
        setChosen(list.filter((channel) => !channel.needs).map((channel) => channel.id));
      })
      .catch((reason) => setNote({ kind: "bad", text: reason.message }));
  }, [path]);

  // An idea from "Ideas for this week": fill it in, choose its app, write it.
  const startKey = start?.key || "";
  useEffect(() => {
    if (!startKey || !channels) return;
    setIdea(start.brief || start.title || "");
    const ready = channels.filter((channel) => fits(channel, media));
    const match = ready.filter((channel) => channel.app === start.app).map((channel) => channel.id);
    const picked = match.length ? match : ready.map((channel) => channel.id);
    setChosen(picked);
    void draft(start.brief || start.title || "", channels.filter((channel) => picked.includes(channel.id)).map((channel) => channel.app));
  }, [startKey, channels]); // eslint-disable-line react-hooks/exhaustive-deps

  const apps = (channels || []).filter((channel) => chosen.includes(channel.id)).map((channel) => channel.app);
  const limit = Math.min(...apps.map((app) => LIMITS[app]), 3000);
  const toggle = (id) => setChosen((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));

  // Attaching a photo or video: stored privately right away, so sending is quick.
  const attach = async (file) => {
    setNote(null);
    if (/\.hei[cf]$/i.test(file.name) || /hei[cf]/i.test(file.type)) {
      setNote({ kind: "bad", text: "iPhone HEIC photos can't be posted. Save it as JPG first, or upload it from the iPhone's browser." });
      return;
    }
    if (!/^(image\/(jpeg|png|webp)|video\/(mp4|quicktime|webm|x-m4v))$/.test(file.type)) {
      setNote({ kind: "bad", text: "Choose a photo (JPG, PNG or WebP) or a video (MP4, MOV or WebM)." });
      return;
    }
    const kind = file.type.startsWith("video/") ? "video" : "photo";
    const preview = URL.createObjectURL(file);
    const key = `${file.name}-${Date.now()}`;
    setMedia({ key, name: file.name, kind, preview, progress: 0, id: "" });
    setRights(false);
    try {
      const id = await uploadStagedMedia(`/api/businesses/${encodeURIComponent(business.id)}/posts/uploads`, file, (progress) => {
        setMedia((current) => (current?.key === key ? { ...current, progress } : current));
      });
      const stored = { key, name: file.name, kind, preview, progress: 100, id };
      setMedia((current) => (current?.key === key ? stored : current));
      // Now Instagram (and YouTube, for a video) can take it too.
      setChosen((current) => [...new Set([...current, ...(channels || []).filter((channel) => channel.needs && fits(channel, stored)).map((channel) => channel.id)])]);
    } catch (reason) {
      URL.revokeObjectURL(preview);
      setMedia((current) => (current?.key === key ? null : current));
      setNote({ kind: "bad", text: reason.message || "The upload didn't finish. Try again." });
    }
  };

  const detach = () => {
    if (media?.preview) URL.revokeObjectURL(media.preview);
    setMedia(null);
    setRights(false);
    setChosen((current) => current.filter((id) => fits(channels?.find((channel) => channel.id === id) || {}, null)));
  };

  const draft = async (about = idea, forApps = apps) => {
    setBusy("draft");
    setNote(null);
    setReviewing(false);
    try {
      const { text: written } = await businessApi(`${path}/draft`, { method: "POST", body: { idea: about, apps: forApps } });
      setText(written);
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    } finally {
      setBusy("");
    }
  };

  const send = async () => {
    setBusy("send");
    setNote(null);
    try {
      const { results, scheduledAt } = await businessApi(path, {
        method: "POST",
        body: {
          text,
          channels: chosen,
          scheduledAt: later && when ? new Date(when).toISOString() : null,
          google: { action: button, url },
          media: media?.id ? { stagedUploadId: media.id, kind: media.kind, rightsConfirmed: rights } : null,
        },
      });
      const failed = results.filter((result) => !result.ok);
      const nameOf = (id) => channels.find((channel) => channel.id === id)?.name || id;
      if (failed.length) {
        setNote({ kind: failed.length === results.length ? "bad" : "warn", text: failed.map((result) => `${nameOf(result.channel)}: ${result.message}`).join(" ") });
      } else {
        setNote({ kind: "good", text: scheduledAt ? `Scheduled for ${whenOf(scheduledAt)}.` : "Sent. It'll be live in a few minutes." });
        setText("");
        setIdea("");
        setReviewing(false);
        detach();
      }
      onSent?.();
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    } finally {
      setBusy("");
    }
  };

  if (channels === null && !note) {
    return <section className={personaStyles.panel}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={20} />Getting ready…</div></section>;
  }

  const nameOf = (id) => channels?.find((channel) => channel.id === id);
  const shortFor = (app) => (LIMITS[app] && text.length > LIMITS[app] ? `${text.slice(0, LIMITS[app] - 1)}…` : text);

  // The review: how it will look where it goes, and when. Only from here is it sent.
  if (reviewing) {
    return (
      <section className={cx(personaStyles.panel, styles.composer)}>
        <div className={personaStyles.panelBody}>
          <h3 className={styles.sideTitle}>Check it before it goes out</h3>
          <p className={styles.reviewWhen}>{later && when ? `Goes out ${whenOf(new Date(when).toISOString())}` : "Goes out as soon as you send it"}</p>
          <div className={styles.previews}>
            {chosen.map((id) => {
              const channel = nameOf(id);
              if (!channel) return null;
              return (
                <article key={id} className={styles.preview}>
                  <header><span className={styles.previewMono}>{business.name.charAt(0)}</span><span><strong>{channel.name}</strong><small>{APP_LABELS[channel.app]}</small></span></header>
                  {media?.id && channel.app !== "google" && (
                    media.kind === "video"
                      ? <video className={styles.previewMedia} src={media.preview} muted controls playsInline />
                      : <img className={styles.previewMedia} src={media.preview} alt="" />
                  )}
                  <p>{shortFor(channel.app)}</p>
                  {media?.id && channel.app === "google" && <small className={styles.previewNote}>Google gets the words only.</small>}
                  {channel.app === "google" && button && <span className={styles.previewButton}>{BUTTONS.find(([value]) => value === button)?.[1]}</span>}
                </article>
              );
            })}
          </div>
          {note && (
            <p className={cx(personaStyles.notice, personaStyles[note.kind])} role={note.kind === "bad" ? "alert" : "status"}>
              <span className={personaStyles.grow}>{note.text}</span>
            </p>
          )}
          <span className={personaStyles.actions}>
            <button type="button" className={personaStyles.primary} disabled={Boolean(busy)} onClick={() => void send()}>
              {busy === "send" ? <Loader2 className={personaStyles.spin} size={15} /> : <Send size={15} />}{later ? "Looks good, schedule it" : "Looks good, send it"}
            </button>
            <button type="button" className={personaStyles.secondary} disabled={Boolean(busy)} onClick={() => setReviewing(false)}>Change something</button>
          </span>
        </div>
      </section>
    );
  }

  return (
    <section className={cx(personaStyles.panel, styles.composer)}>
      <div className={personaStyles.panelBody}>
        <h3 className={styles.sideTitle}>Write a post</h3>
        <div className={personaStyles.form}>
          <div className={styles.ideaRow}>
            <input
              value={idea}
              onChange={(event) => setIdea(event.target.value)}
              placeholder={`What's it about? Like "${business.words?.thing === "a dish" ? "our weekend thali" : `${business.words?.thing || "something new"} this week`}"`}
              maxLength={400}
              aria-label="What the post is about"
              onKeyDown={(event) => { if (event.key === "Enter" && !busy) void draft(); }}
            />
            <button type="button" className={personaStyles.secondary} disabled={Boolean(busy)} onClick={() => void draft()}>
              {busy === "draft" ? <Loader2 className={personaStyles.spin} size={15} /> : <Sparkles size={15} />}{text ? "Write another" : "Write it for me"}
            </button>
          </div>
          <label className={personaStyles.field}>
            <textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="Or write it yourself" aria-label="The post" style={{ minHeight: 120 }} />
            <small className={text.length > limit ? styles.over : undefined}>{text.length} / {limit}{apps.includes("x") ? " (X allows 280)" : ""}</small>
          </label>

          <div className={styles.mediaRow}>
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void attach(file);
              }}
            />
            {!media ? (
              <button type="button" className={personaStyles.secondary} onClick={() => fileInput.current?.click()}>
                <ImagePlus size={15} />Add a photo or video
              </button>
            ) : (
              <div className={styles.mediaChip}>
                {media.kind === "video"
                  ? <video src={media.preview} muted playsInline aria-hidden="true" />
                  : <img src={media.preview} alt="" />}
                <span className={styles.mediaCopy}>
                  <strong>{media.name}</strong>
                  <small>{media.id ? (media.kind === "video" ? "Video ready" : "Photo ready") : `Uploading… ${media.progress}%`}</small>
                </span>
                <button type="button" className={styles.mediaRemove} aria-label="Remove it" onClick={detach}><X size={15} /></button>
              </div>
            )}
            {media?.id && (
              <label className={styles.person}>
                <input type="checkbox" checked={rights} onChange={(event) => setRights(event.target.checked)} />
                It&apos;s ours to post (we took it, or have the right to use it)
              </label>
            )}
          </div>

          {channels && !channels.length && (
            <p className={personaStyles.notice}>
              <span className={personaStyles.grow}>
                Write it now; to send it from here, connect {business.name}&apos;s Instagram, Facebook, LinkedIn or X, or put it on Google.
              </span>
              {onOpenAccounts && <button type="button" className={personaStyles.secondary} onClick={onOpenAccounts}><Link2 size={14} />Connect accounts</button>}
            </p>
          )}
          <div className={styles.channels} role="group" aria-label="Where it goes">
            {channels?.map((channel) => {
              const ok = fits(channel, media);
              return (
                <label key={channel.id} className={cx(styles.channel, chosen.includes(channel.id) && ok && styles.channelOn, !ok && styles.channelOff)} title={ok ? undefined : `${NEEDS[channel.needs]} to post on ${APP_LABELS[channel.app]}`}>
                  <input type="checkbox" checked={ok && chosen.includes(channel.id)} disabled={!ok} onChange={() => toggle(channel.id)} />
                  <span><strong>{APP_LABELS[channel.app]}</strong><small>{ok ? channel.name : NEEDS[channel.needs]}</small></span>
                </label>
              );
            })}
          </div>

          {chosen.includes("google") && (
            <div className={styles.twoCols}>
              <label className={personaStyles.field}>
                <span>Button on Google</span>
                <select value={button} onChange={(event) => setButton(event.target.value)}>
                  {BUTTONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              {button && (
                <label className={personaStyles.field}>
                  <span>Opens</span>
                  <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…" inputMode="url" />
                </label>
              )}
            </div>
          )}

          <div className={styles.whenRow}>
            <label className={styles.person}>
              <input type="checkbox" checked={later} onChange={(event) => setLater(event.target.checked)} />
              Schedule it for later
            </label>
            {later && <input className={styles.when} type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} aria-label="When to post it" />}
          </div>

          {note && (
            <p className={cx(personaStyles.notice, personaStyles[note.kind])} role={note.kind === "bad" ? "alert" : "status"}>
              {note.kind === "good" && <CheckCircle2 size={16} />}<span className={personaStyles.grow}>{note.text}</span>
            </p>
          )}
          <span className={personaStyles.actions}>
            <button
              type="button"
              className={personaStyles.primary}
              disabled={!text.trim() || !chosen.length || text.length > limit || Boolean(busy) || (later && !when) || (media && (!media.id || !rights))}
              onClick={() => { setNote(null); setReviewing(true); }}
            >
              <Eye size={15} />Review before sending
            </button>
          </span>
        </div>
      </div>
    </section>
  );
}
