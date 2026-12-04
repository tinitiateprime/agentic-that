"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Link2, Loader2, Send, Sparkles } from "lucide-react";
import { businessApi } from "./persona-api";
import personaStyles from "./personas.module.css";
import styles from "./business.module.css";

// Write a post without leaving the persona: say what it's about, the AI
// drafts it in the persona's voice, change anything, choose where it goes
// (its own accounts and Google), post now or later.

const cx = (...names) => names.filter(Boolean).join(" ");
const APP_LABELS = { facebook: "Facebook", linkedin: "LinkedIn", x: "X", google: "Google" };
const BUTTONS = [["", "No button"], ["LEARN_MORE", "Learn more"], ["BOOK", "Book"], ["ORDER", "Order"], ["SHOP", "Shop"], ["SIGN_UP", "Sign up"]];
const LIMITS = { facebook: 2000, linkedin: 3000, x: 280, google: 1500 };
const whenOf = (at) => new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default function PostComposer({ business, onSent, onOpenAccounts }) {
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

  useEffect(() => {
    businessApi(`${path}/channels`)
      .then(({ channels: list }) => {
        setChannels(list);
        setChosen(list.map((channel) => channel.id));
      })
      .catch((reason) => setNote({ kind: "bad", text: reason.message }));
  }, [path]);

  const apps = (channels || []).filter((channel) => chosen.includes(channel.id)).map((channel) => channel.app);
  const limit = Math.min(...apps.map((app) => LIMITS[app]), 3000);
  const toggle = (id) => setChosen((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));

  const draft = async () => {
    setBusy("draft");
    setNote(null);
    try {
      const { text: written } = await businessApi(`${path}/draft`, { method: "POST", body: { idea, apps } });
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
        body: { text, channels: chosen, scheduledAt: later && when ? new Date(when).toISOString() : null, google: { action: button, url } },
      });
      const failed = results.filter((result) => !result.ok);
      const nameOf = (id) => channels.find((channel) => channel.id === id)?.name || id;
      if (failed.length) {
        setNote({ kind: failed.length === results.length ? "bad" : "warn", text: failed.map((result) => `${nameOf(result.channel)}: ${result.message}`).join(" ") });
      } else {
        setNote({ kind: "good", text: scheduledAt ? `Scheduled for ${whenOf(scheduledAt)}.` : "Sent. It'll be live in a few minutes." });
        setText("");
        setIdea("");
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

  if (channels && !channels.length) {
    return (
      <section className={cx(personaStyles.panel, styles.composer)}>
        <div className={personaStyles.panelBody}>
          <h3 className={styles.sideTitle}>Write a post</h3>
          <p className={styles.lead} style={{ fontSize: 14 }}>
            Connect {business.name}&apos;s Facebook, LinkedIn or X, or put it on Google, and you can write and send posts from here.
            Instagram and YouTube posts need a photo or video; make those in Publishing.
          </p>
          {onOpenAccounts && <button type="button" className={personaStyles.primary} style={{ marginTop: 12 }} onClick={onOpenAccounts}><Link2 size={15} />Connect accounts</button>}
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

          <div className={styles.channels} role="group" aria-label="Where it goes">
            {channels?.map((channel) => (
              <label key={channel.id} className={cx(styles.channel, chosen.includes(channel.id) && styles.channelOn)}>
                <input type="checkbox" checked={chosen.includes(channel.id)} onChange={() => toggle(channel.id)} />
                <span><strong>{APP_LABELS[channel.app]}</strong><small>{channel.name}</small></span>
              </label>
            ))}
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
              disabled={!text.trim() || !chosen.length || text.length > limit || Boolean(busy) || (later && !when)}
              onClick={() => void send()}
            >
              {busy === "send" ? <Loader2 className={personaStyles.spin} size={15} /> : <Send size={15} />}{later ? "Schedule post" : "Post now"}
            </button>
          </span>
        </div>
      </div>
    </section>
  );
}
