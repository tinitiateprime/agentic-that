"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, CheckCircle2, Copy, ExternalLink, Heart, Loader2, MapPin, MessageCircle, PenLine, Send, Sparkles, Star } from "lucide-react";
import { businessApi } from "./persona-api";
import personaStyles from "./personas.module.css";
import styles from "./customers.module.css";

// The customers tab ("Diners", "Shoppers"…), made simple: who's waiting for
// an answer (Google reviews and comments on the business's own accounts) in
// one list, a reply drafted in its voice for each, checked before it's sent,
// and a few suggestions from its own data.

const cx = (...names) => names.filter(Boolean).join(" ");

function ago(at) {
  const time = Date.parse(at || "");
  if (!Number.isFinite(time)) return "";
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days} day${days === 1 ? "" : "s"} ago` : new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function Stars({ value }) {
  return (
    <span className={styles.stars} aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={13} className={n <= Math.round(value) ? styles.on : styles.off} />)}
    </span>
  );
}

export default function PersonaCustomers({ business, canEdit, onOpenGoogle, onOpenAccounts, onWritePost }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [sentCount, setSentCount] = useState(0);
  const path = `/${encodeURIComponent(business.id)}/customers`;
  const people = business.words?.people || "customers";

  const load = useCallback(async () => {
    try {
      setData(await businessApi(path));
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }, [path]);
  useEffect(() => { void load(); }, [load]);

  if (!data) {
    return error
      ? <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{error}</p>
      : <section className={personaStyles.panel}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={22} />Checking what {people} are saying…</div></section>;
  }

  const { summary, waiting } = data;
  const runSuggestion = (suggestion) => {
    if (suggestion.action === "reply") document.getElementById("customers-waiting")?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (suggestion.action === "google") onOpenGoogle();
    if (suggestion.action === "accounts") onOpenAccounts();
    if (suggestion.action === "inbox") window.top.location.href = "/social-manager";
    if (suggestion.action === "post") onWritePost(suggestion.idea);
  };

  return (
    <div className={styles.page}>
      <section className={styles.summary}>
        <div>
          <h2>
            {summary.waiting
              ? `${summary.waiting} ${summary.waiting === 1 ? people.replace(/s$/, "") + " is" : `${people} are`} waiting for a reply`
              : sentCount ? "All answered. Nice work!" : "You're all caught up"}
          </h2>
          <p>
            {summary.rating !== null
              ? <><Stars value={summary.rating} /> <strong>{summary.rating.toFixed(1)}</strong> from {summary.reviewCount} Google review{summary.reviewCount === 1 ? "" : "s"}</>
              : `Reviews and comments from ${people} show up here, so you can answer them all in one place.`}
          </p>
        </div>
        {data.google.reviewUrl && <a className={personaStyles.secondary} href={data.google.reviewUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} />Your review page</a>}
      </section>

      {error && <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{error}</p>}

      {data.suggestions.length > 0 && (
        <div className={styles.suggestions}>
          {data.suggestions.map((suggestion) => <Suggestion key={suggestion.id} suggestion={suggestion} canEdit={canEdit} onRun={() => runSuggestion(suggestion)} />)}
        </div>
      )}

      <section id="customers-waiting">
        <h3 className={styles.title}><MessageCircle size={17} />Waiting for a reply</h3>
        {waiting.length ? (
          <div className={styles.list}>
            {waiting.map((item) => (
              <WaitingItem
                key={item.id}
                business={business}
                item={item}
                path={path}
                canEdit={canEdit}
                onDone={async () => { setSentCount((count) => count + 1); await load(); }}
              />
            ))}
          </div>
        ) : (
          <p className={styles.empty}><CheckCircle2 size={18} />Nobody is waiting. New reviews and comments will appear here.</p>
        )}
      </section>

      {data.answered.length > 0 && (
        <details className={styles.answered}>
          <summary>Answered lately</summary>
          <ul>
            {data.answered.map((item) => (
              <li key={item.id}>
                <span><strong>{item.author}</strong>{item.rating !== null && <Stars value={item.rating} />}</span>
                <p>{item.text}</p>
                <p className={styles.yourReply}><b>You:</b> {item.reply}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Suggestion({ suggestion, canEdit, onRun }) {
  const [copied, setCopied] = useState(false);
  const labels = { reply: "Answer them", google: "Connect Google", accounts: "Connect accounts", inbox: "Open Social Manager", post: "Write the post" };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(suggestion.message);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <article className={styles.suggestion}>
      <span className={styles.suggestIcon} aria-hidden="true">{suggestion.action === "share" ? <Heart size={17} /> : suggestion.action === "google" ? <MapPin size={17} /> : <Sparkles size={17} />}</span>
      <strong>{suggestion.title}</strong>
      <p>{suggestion.why}</p>
      {suggestion.action === "share" ? (
        <>
          <p className={styles.message}>{suggestion.message}</p>
          <span className={personaStyles.actions}>
            <a className={personaStyles.primary} href={`https://wa.me/?text=${encodeURIComponent(suggestion.message)}`} target="_blank" rel="noreferrer"><MessageCircle size={14} />Send on WhatsApp</a>
            <button type="button" className={personaStyles.secondary} onClick={() => void copy()}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? "Copied" : "Copy"}</button>
          </span>
        </>
      ) : (canEdit || suggestion.action === "reply") && (
        <button type="button" className={personaStyles.secondary} onClick={onRun}>{labels[suggestion.action]}</button>
      )}
    </article>
  );
}

/** One review or comment: draft a reply, check it, send it (or mark a comment as needing none). */
function WaitingItem({ business, item, path, canEdit, onDone }) {
  const [reply, setReply] = useState(null);
  const [stage, setStage] = useState("idle");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const draft = async () => {
    setBusy("draft");
    setError("");
    try {
      const result = await businessApi(`${path}/draft`, { method: "POST", body: { kind: item.kind, app: item.app, author: item.author, text: item.text, context: item.context, rating: item.rating } });
      setReply(result.reply);
      setStage("edit");
    } catch (reason) {
      setError(reason.message);
      setReply((current) => current ?? "");
      setStage("edit");
    } finally {
      setBusy("");
    }
  };

  const send = async () => {
    setBusy("send");
    setError("");
    try {
      await businessApi(`${path}/reply`, { method: "POST", body: { id: item.id, text: reply } });
      await onDone();
    } catch (reason) {
      setError(reason.message);
      setBusy("");
    }
  };

  const noReply = async () => {
    setBusy("done");
    try {
      await businessApi(`${path}/done`, { method: "POST", body: { id: item.id } });
      await onDone();
    } catch (reason) {
      setError(reason.message);
      setBusy("");
    }
  };

  const unhappy = item.rating !== null && item.rating <= 2;
  return (
    <article className={cx(styles.item, unhappy && styles.unhappy)}>
      <header>
        <span className={styles.from}>{item.appLabel}</span>
        {item.rating !== null && <Stars value={item.rating} />}
        <span className={styles.when}>{ago(item.at)}</span>
      </header>
      <p className={styles.text}><strong>{item.author}</strong> {item.text || <em>left a rating with no words</em>}</p>
      {item.context && <p className={styles.context}>On your post: “{item.context}”</p>}

      {stage === "idle" && canEdit && (
        item.canReply ? (
          <span className={personaStyles.actions}>
            <button type="button" className={personaStyles.primary} disabled={Boolean(busy)} onClick={() => void draft()}>
              {busy === "draft" ? <Loader2 className={personaStyles.spin} size={14} /> : <Sparkles size={14} />}Draft a reply
            </button>
            <button type="button" className={personaStyles.ghost} onClick={() => { setReply(""); setStage("edit"); }}><PenLine size={14} />Write my own</button>
            {item.kind === "comment" && <button type="button" className={personaStyles.ghost} disabled={Boolean(busy)} onClick={() => void noReply()}>No reply needed</button>}
          </span>
        ) : (
          <p className={styles.cant}>
            {item.reason} {item.link && <a href={item.link} target="_blank" rel="noreferrer">Answer it on the app</a>}
            {item.kind === "comment" && <button type="button" className={styles.inlineLink} onClick={() => void noReply()}>Mark as done</button>}
          </p>
        )
      )}

      {stage === "edit" && (
        <div className={styles.replyBox}>
          <textarea value={reply} onChange={(event) => setReply(event.target.value)} placeholder="Your reply" maxLength={2000} aria-label={`Reply to ${item.author}`} autoFocus />
          <span className={personaStyles.actions}>
            <button type="button" className={personaStyles.primary} disabled={!String(reply || "").trim()} onClick={() => setStage("review")}>Check it</button>
            <button type="button" className={personaStyles.secondary} disabled={Boolean(busy)} onClick={() => void draft()}>
              {busy === "draft" ? <Loader2 className={personaStyles.spin} size={14} /> : <Sparkles size={14} />}Draft another
            </button>
            <button type="button" className={personaStyles.ghost} onClick={() => setStage("idle")}>Cancel</button>
          </span>
        </div>
      )}

      {stage === "review" && (
        <div className={styles.review}>
          <p className={styles.reviewNote}>This is how it will look, publicly, under {item.author}&apos;s {item.kind === "review" ? "review on Google" : "comment"}:</p>
          <div className={styles.reviewReply}><small>{business.name}</small><p>{reply}</p></div>
          <span className={personaStyles.actions}>
            <button type="button" className={personaStyles.primary} disabled={Boolean(busy)} onClick={() => void send()}>
              {busy === "send" ? <Loader2 className={personaStyles.spin} size={14} /> : <Send size={14} />}Looks good, send it
            </button>
            <button type="button" className={personaStyles.secondary} onClick={() => setStage("edit")}>Change something</button>
          </span>
        </div>
      )}
      {error && <p className={cx(personaStyles.message, personaStyles.bad)} role="alert">{error}</p>}
    </article>
  );
}
