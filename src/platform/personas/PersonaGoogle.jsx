"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, CircleAlert, Copy, ExternalLink, Loader2, MapPin, MessageSquareReply, Send, Sparkles, Star, Unplug } from "lucide-react";
import { businessApi } from "./persona-api";
import personaStyles from "./personas.module.css";
import styles from "./business.module.css";

// A persona's Google Business Profile (through Zernio), in two places:
//   part="listing"  (Your business → Google): connect it, take its details
//                   from Google, see it on the map, its recent updates
//   part="reviews"  (the customers tab): read and answer reviews
// Google updates are written with the persona's post composer.

const cx = (...names) => names.filter(Boolean).join(" ");
const BUTTONS = [["", "No button"], ["LEARN_MORE", "Learn more"], ["BOOK", "Book"], ["ORDER", "Order"], ["SHOP", "Shop"], ["SIGN_UP", "Sign up"]];
const OUTCOMES = {
  connected: ["good", "Google Business is connected. Empty profile fields were filled in from Google."],
  denied: ["warn", "Google sign-in was cancelled. Nothing changed."],
  expired: ["warn", "That sign-in took too long. Connect again."],
  failed: ["bad", "Google Business couldn't be connected. Try again."],
};
const dateOf = (at) => (at ? new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
const whenOf = (at) => (at ? new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");

function Stars({ value, size = 14 }) {
  return (
    <span className={styles.stars} aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={size} className={n <= Math.round(value) ? styles.starOn : styles.starOff} />)}
    </span>
  );
}

export default function PersonaGoogle({ business, canEdit, canConnect, outcome = "", onChanged, part = "listing", onOpenListing = null }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const path = `/${encodeURIComponent(business.id)}/google`;

  const load = useCallback(async () => {
    try {
      setData(await businessApi(path));
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }, [path]);

  useEffect(() => { void load(); }, [load]);

  // Google's sign-in can't open inside the app's frame: it takes the whole window and comes back here.
  const connect = () => { window.top.location.href = `/api/businesses${path}/connect`; };
  const banner = OUTCOMES[outcome];

  if (!data) {
    return error
      ? <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{error}</p>
      : <section className={personaStyles.panel}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={22} />Loading Google…</div></section>;
  }

  return (
    <div className={styles.googleWrap}>
      {banner && <p className={cx(personaStyles.notice, personaStyles[banner[0]])} role="status">{banner[1]}</p>}
      {error && <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{error}</p>}
      {part === "reviews" ? (
        !data.connected ? (
          <section className={personaStyles.panel}>
            <div className={personaStyles.empty}>
              <Star size={28} />
              <h3>See what {business.words?.people || "customers"} say</h3>
              <p>Connect {business.name}&apos;s Google Business Profile to see its rating and reviews here, and answer them with replies drafted in your voice.</p>
              {onOpenListing && <button type="button" className={personaStyles.primary} onClick={onOpenListing}><MapPin size={16} />Connect Google</button>}
            </div>
          </section>
        ) : <Reviews business={business} data={data} canEdit={canEdit} path={path} onReload={load} />
      ) : !data.connected ? (
        <NotConnected business={business} data={data} canConnect={canConnect} onConnect={connect} />
      ) : (
        <Connected business={business} data={data} canEdit={canEdit} canConnect={canConnect} path={path} onReload={load} onChanged={onChanged} onReconnect={connect} />
      )}
    </div>
  );
}

function MapCard({ map, name }) {
  if (!map?.embed) return null;
  return (
    <section className={personaStyles.panel}>
      <iframe className={styles.map} src={map.embed} title={`${name} on Google Maps`} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
      {map.directions && (
        <div className={styles.mapFoot}>
          <a href={map.directions} target="_blank" rel="noreferrer"><MapPin size={14} />Open in Google Maps</a>
        </div>
      )}
    </section>
  );
}

function NotConnected({ business, data, canConnect, onConnect }) {
  return (
    <div className={styles.homeGrid}>
      <section className={styles.nextStep}>
        <p className={styles.kicker}>Google Business Profile</p>
        <h2>Put {business.name} on Google</h2>
        <p>Connect the Google Business Profile people find on Search and Maps:</p>
        <ul className={styles.benefits}>
          <li>Your address, phone and opening hours come in from Google.</li>
          <li>See your rating and answer reviews, with replies drafted in your voice.</li>
          <li>Post updates and offers that show on Search and Maps.</li>
        </ul>
        {!data.configured ? (
          <p className={cx(personaStyles.notice, personaStyles.warn)}>Google Business isn&apos;t set up on this AgenticThat site yet (it needs ZERNIO_API_KEY). Ask whoever runs it.</p>
        ) : canConnect ? (
          <span className={personaStyles.actions}>
            <button type="button" className={personaStyles.primary} onClick={onConnect}><MapPin size={16} />Connect Google Business</button>
          </span>
        ) : (
          <p className={personaStyles.notice}>Ask someone who can set up accounts to connect it.</p>
        )}
        <p className={styles.hint}>You sign in with Google and pick your business, through Zernio, the service AgenticThat uses to talk to Google. No profile yet? Create one at business.google.com first; Google checks it&apos;s yours.</p>
      </section>
      <aside className={styles.homeSide}>
        {data.map?.embed
          ? <MapCard map={data.map} name={business.name} />
          : <p className={personaStyles.notice}>Add the address on the Profile tab to see {business.name} on the map.</p>}
      </aside>
    </div>
  );
}

function Connected({ business, data, canEdit, canConnect, path, onReload, onChanged, onReconnect }) {
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const location = data.location;

  const run = async (key, operation, done) => {
    setBusy(key);
    setMessage(null);
    try {
      const result = await operation();
      if (done) setMessage({ kind: "good", text: done });
      return result;
    } catch (reason) {
      setMessage({ kind: "bad", text: reason.message });
      return null;
    } finally {
      setBusy("");
    }
  };

  const take = async (fields) => {
    const result = await run("fields", () => businessApi(`${path}/fields`, { method: "POST", body: { fields } }), "Taken from Google. The profile is updated.");
    if (result) {
      onChanged(result);
      await onReload();
    }
  };

  const disconnect = async () => {
    const result = await run("disconnect", () => businessApi(path, { method: "DELETE" }));
    if (result) {
      setConfirmDisconnect(false);
      await onReload();
      onChanged(await businessApi(`/${encodeURIComponent(business.id)}`));
    }
  };

  const copyReviewLink = async () => {
    try {
      await navigator.clipboard.writeText(location.reviewUrl);
      setMessage({ kind: "good", text: "Review link copied. Share it with happy customers." });
    } catch {
      setMessage({ kind: "warn", text: location.reviewUrl });
    }
  };

  return (
    <>
      <section className={cx(personaStyles.panel, styles.googleHead)}>
        <div>
          <p className={styles.kicker}>On Google</p>
          <h2>{location?.name || data.name || business.name}</h2>
          <p className={styles.googleMeta}>
            {location?.category && <span>{location.category}</span>}
            {data.reviews?.rating !== null && data.reviews?.rating !== undefined && (
              <span className={styles.rating}><Stars value={data.reviews.rating} /> <strong>{data.reviews.rating.toFixed(1)}</strong> · {data.reviews.count} review{data.reviews.count === 1 ? "" : "s"}</span>
            )}
            {location && (location.isVerified
              ? <span className={cx(personaStyles.chip, personaStyles.good)}><BadgeCheck size={12} />Verified</span>
              : <span className={cx(personaStyles.chip, personaStyles.warn)}>Not verified yet</span>)}
          </p>
        </div>
        <span className={personaStyles.actions}>
          {location?.mapsUri && <a className={personaStyles.secondary} href={location.mapsUri} target="_blank" rel="noreferrer"><ExternalLink size={15} />Open in Maps</a>}
          {location?.reviewUrl && <button type="button" className={personaStyles.secondary} onClick={() => void copyReviewLink()}><Copy size={15} />Copy review link</button>}
        </span>
      </section>

      {message && <p className={cx(personaStyles.notice, personaStyles[message.kind])} role={message.kind === "bad" ? "alert" : "status"}>{message.text}</p>}
      {data.notes?.map((note) => (
        <p key={note} className={cx(personaStyles.notice, personaStyles.warn)}>
          <CircleAlert size={16} /><span className={personaStyles.grow}>{note}</span>
          {/expired|Connect it again/.test(note) && canConnect && <button type="button" className={personaStyles.secondary} onClick={onReconnect}>Connect again</button>}
        </p>
      ))}

      {data.suggestions?.length > 0 && (
        <section className={personaStyles.panel}>
          <div className={personaStyles.panelBody}>
            <h3 className={styles.sideTitle}>Google has different details</h3>
            <div className={styles.suggestions}>
              {data.suggestions.map((item) => (
                <div key={item.field} className={styles.suggestion}>
                  <strong>{item.label}</strong>
                  <span><small>Google</small>{item.google}</span>
                  <span><small>Your profile</small>{item.current || "(empty)"}</span>
                  {canEdit && <button type="button" className={personaStyles.secondary} disabled={Boolean(busy)} onClick={() => void take([item.field])}>Use Google&apos;s</button>}
                </div>
              ))}
            </div>
            {canEdit && data.suggestions.length > 1 && (
              <button type="button" className={personaStyles.primary} style={{ marginTop: 12 }} disabled={Boolean(busy)} onClick={() => void take(data.suggestions.map((item) => item.field))}>
                {busy === "fields" && <Loader2 className={personaStyles.spin} size={15} />}Use all of Google&apos;s
              </button>
            )}
          </div>
        </section>
      )}

      <div className={styles.homeGrid}>
        <div className={styles.homeMain}>
          <MapCard map={data.map} name={business.name} />
        </div>
        <aside className={styles.homeSide}>
          {data.posts?.length > 0 && (
            <section className={personaStyles.panel}>
              <div className={personaStyles.panelBody}>
                <h3 className={styles.sideTitle}>Recent updates</h3>
                <ul className={styles.updates}>
                  {data.posts.slice(0, 6).map((post) => (
                    <li key={post.id}>
                      <span className={cx(personaStyles.chip, post.status === "failed" ? personaStyles.bad : post.status === "scheduled" ? personaStyles.warn : personaStyles.good)}>
                        {post.status === "scheduled" ? `Scheduled ${whenOf(post.scheduledFor)}` : post.status === "failed" ? "Failed" : `Posted ${dateOf(post.createdAt)}`}
                      </span>
                      <p>{post.text}</p>
                      {post.link && <a href={post.link} target="_blank" rel="noreferrer">See it on Google</a>}
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}
          {canConnect && (
            <div className={styles.disconnect}>
              {confirmDisconnect ? (
                <p className={cx(personaStyles.notice, personaStyles.warn)}>
                  <span className={personaStyles.grow}>Disconnect Google Business? Your Google profile stays as it is; {business.name} just stops reading and posting to it.</span>
                  <button type="button" className={personaStyles.secondary} onClick={() => setConfirmDisconnect(false)}>Keep it</button>
                  <button type="button" className={personaStyles.danger} disabled={busy === "disconnect"} onClick={() => void disconnect()}>Disconnect</button>
                </p>
              ) : (
                <button type="button" className={personaStyles.ghost} onClick={() => setConfirmDisconnect(true)}><Unplug size={14} />Disconnect Google Business</button>
              )}
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

/** The customers tab: rating and reviews, each answerable. */
function Reviews({ business, data, canEdit, path, onReload }) {
  const location = data.location;
  const waiting = (data.reviews?.items || []).filter((review) => !review.reply).length;
  return (
    <>
      <section className={cx(personaStyles.panel, styles.googleHead)}>
        <div>
          <p className={styles.kicker}>What {business.words?.people || "customers"} say on Google</p>
          {data.reviews?.rating !== null && data.reviews?.rating !== undefined ? (
            <p className={styles.googleMeta} style={{ fontSize: 15 }}>
              <span className={styles.rating}><Stars value={data.reviews.rating} size={16} /> <strong>{data.reviews.rating.toFixed(1)}</strong> · {data.reviews.count} review{data.reviews.count === 1 ? "" : "s"}</span>
              {waiting > 0 && <span className={cx(personaStyles.chip, personaStyles.warn)}>{waiting} to answer</span>}
            </p>
          ) : <h2>No rating yet</h2>}
        </div>
        {location?.reviewUrl && <a className={personaStyles.secondary} href={location.reviewUrl} target="_blank" rel="noreferrer"><ExternalLink size={15} />Your review link</a>}
      </section>
      {data.notes?.map((note) => <p key={note} className={cx(personaStyles.notice, personaStyles.warn)}><CircleAlert size={16} /><span className={personaStyles.grow}>{note}</span></p>)}
      {data.reviews?.items?.length ? (
        <div className={styles.reviews}>
          {data.reviews.items.map((review) => <Review key={review.id} review={review} canEdit={canEdit} path={path} onReplied={onReload} />)}
        </div>
      ) : (
        <p className={personaStyles.notice}>No reviews yet. Share your review link with happy {business.words?.people || "customers"}.</p>
      )}
    </>
  );
}

function Review({ review, canEdit, path, onReplied }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const suggest = async () => {
    setBusy("suggest");
    setError("");
    try {
      const { reply } = await businessApi(`${path}/reviews/${encodeURIComponent(review.id)}/suggest`, { method: "POST", body: { author: review.author, rating: review.rating, comment: review.comment } });
      setDraft(reply);
    } catch (reason) {
      setError(reason.message);
      setDraft((current) => current ?? "");
    } finally {
      setBusy("");
    }
  };

  const send = async () => {
    setBusy("send");
    setError("");
    try {
      await businessApi(`${path}/reviews/${encodeURIComponent(review.id)}/reply`, { method: "POST", body: { comment: draft } });
      setDraft(null);
      await onReplied();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  };

  return (
    <article className={styles.review}>
      <header>
        {review.photo ? <img src={review.photo} alt="" referrerPolicy="no-referrer" /> : <span className={styles.reviewAvatar}>{review.author.charAt(0)}</span>}
        <span><strong>{review.author}</strong><small><Stars value={review.rating} size={12} /> {dateOf(review.at)}</small></span>
      </header>
      {review.comment ? <p>{review.comment}</p> : <p className={styles.muted}>Left a rating without words.</p>}
      {review.reply ? (
        <div className={styles.reply}><small>Your reply · {dateOf(review.reply.at)}</small><p>{review.reply.comment}</p></div>
      ) : canEdit && (
        draft === null ? (
          <span className={personaStyles.actions}>
            <button type="button" className={personaStyles.secondary} disabled={Boolean(busy)} onClick={() => void suggest()}>
              {busy === "suggest" ? <Loader2 className={personaStyles.spin} size={14} /> : <Sparkles size={14} />}Draft a reply
            </button>
            <button type="button" className={personaStyles.ghost} onClick={() => setDraft("")}><MessageSquareReply size={14} />Write my own</button>
          </span>
        ) : (
          <div className={styles.replyBox}>
            <textarea value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={4000} placeholder="Your reply" aria-label={`Reply to ${review.author}`} />
            <small>Replies are public on Google Search and Maps.</small>
            <span className={personaStyles.actions}>
              <button type="button" className={personaStyles.primary} disabled={!draft.trim() || Boolean(busy)} onClick={() => void send()}>
                {busy === "send" ? <Loader2 className={personaStyles.spin} size={14} /> : <Send size={14} />}Post reply
              </button>
              <button type="button" className={personaStyles.secondary} disabled={Boolean(busy)} onClick={() => void suggest()}><Sparkles size={14} />{draft ? "Draft another" : "Draft one for me"}</button>
              <button type="button" className={personaStyles.ghost} onClick={() => setDraft(null)}>Cancel</button>
            </span>
          </div>
        )
      )}
      {error && <p className={cx(personaStyles.message, personaStyles.bad)} role="alert">{error}</p>}
    </article>
  );
}
