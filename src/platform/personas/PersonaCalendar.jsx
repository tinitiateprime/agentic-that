"use client";

// Personas → Content calendar. The company's posts on one calendar:
//   Niche     — a persona's posts about their work and expertise
//   Personal  — a persona's posts about their own life
//   Brand     — posts from the company's own accounts
// Organising only: label a persona's post Niche or Personal, and drag a post
// to another day. Writing and posting stay in Publishing and Manage personas.

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, ExternalLink, Loader2, UserCog, X } from "lucide-react";
import { zonedToUtcIso } from "../../../services/publishing/queue-runner/shared/personas.js";
import base from "./personas.module.css";
import styles from "./persona-calendar.module.css";

const cx = (...names) => names.filter(Boolean).join(" ");

const PILLAR_LABELS = { niche: "Niche", personal: "Personal", brand: "Brand building" };
const PILLAR_HINTS = {
  all: "Everything the company and its people post.",
  niche: "Your personas' posts about their work and expertise.",
  personal: "Your personas' own life: hobbies, favourite things, weekends, their own photos.",
  brand: "Posts from the company's own accounts: offers, new arrivals, reviews, events.",
};
const APP_SHORT = { instagram: "IG", facebook: "FB", youtube: "YT", x: "X", linkedin: "in", reddit: "Reddit" };
// One colour per persona; the company's brand is always gold.
const PERSON_COLOURS = ["#2563eb", "#db2777", "#059669", "#7c3aed", "#ea580c", "#0891b2", "#4f46e5", "#be123c"];
const BRAND_COLOUR = "#b07a06";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_CELL_POSTS = 3;

// --- Dates, as "YYYY-MM-DD" in the viewer's own time zone -------------------

const pad = (value) => String(value).padStart(2, "0");
const ymd = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const parseYmd = (value) => {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
};
const addDays = (value, days) => {
  const date = parseYmd(value);
  date.setDate(date.getDate() + days);
  return ymd(date);
};
const mondayOf = (value) => addDays(value, -((parseYmd(value).getDay() + 6) % 7));
const monthKey = (value) => value.slice(0, 7);
const dayKey = (post) => post.date || (post.at ? ymd(new Date(post.at)) : "");
const timeOf = (post) => {
  if (post.date) return post.time;
  if (!post.at) return "";
  const date = new Date(post.at);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const longDay = (value) => parseYmd(value).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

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

/** The new time for a post moved to `day`: same time of day, on the new day. */
function movedTime(post, day) {
  if (post.timeZone) return zonedToUtcIso(day, post.time || "09:00", post.timeZone);
  const old = new Date(post.at);
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date, old.getHours(), old.getMinutes()).toISOString();
}

// ---------------------------------------------------------------------------

// `self`: a person with their own login, who sees only their own posts (no brand posts).
// `businessId`: shown inside a business persona: only its people and its own brand posts,
// without the page header (`onAddPeople` then opens the persona's People tab).
export default function PersonaCalendar({ canEdit = false, self = false, companyName = "", businessId = "", onAddPeople = null }) {
  const today = ymd(new Date());
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [view, setView] = useState("month");
  const [cursor, setCursor] = useState(today);
  const [tab, setTab] = useState("all");
  const [personId, setPersonId] = useState("all");
  const [openPostId, setOpenPostId] = useState(null);
  const [openDay, setOpenDay] = useState(null);
  const [dropDay, setDropDay] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await api(businessId ? `/calendar?business=${encodeURIComponent(businessId)}` : "/calendar");
      // The server names a post's person `personaId`; this page reads `personId`.
      setData({ ...next, posts: (next.posts || []).map((post) => ({ ...post, personId: post.personId ?? post.personaId ?? null })) });
      setError("");
    } catch (failure) {
      setError(failure.message);
      setData((current) => current || { people: [], posts: [] });
    }
  }, [businessId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  const people = data?.people || [];
  const colourOf = useCallback((post) => {
    if (post.pillar === "brand" || !post.personId) return BRAND_COLOUR;
    const index = people.findIndex((person) => person.id === post.personId);
    return PERSON_COLOURS[(index < 0 ? 0 : index) % PERSON_COLOURS.length];
  }, [people]);
  const nameOf = useCallback((post) => (
    post.pillar === "brand" ? companyName || "Company" : people.find((person) => person.id === post.personId)?.name || "Persona"
  ), [people, companyName]);

  // The days on screen.
  const days = useMemo(() => {
    if (view === "week") return Array.from({ length: 7 }, (_, index) => addDays(mondayOf(cursor), index));
    const first = `${monthKey(cursor)}-01`;
    const start = mondayOf(first);
    const list = [];
    for (let day = start; list.length < 42; day = addDays(day, 1)) {
      if (list.length >= 35 && list.length % 7 === 0 && monthKey(day) !== monthKey(cursor)) break;
      list.push(day);
    }
    return list;
  }, [view, cursor]);
  const inPeriod = useCallback((day) => (view === "week" ? day >= days[0] && day <= days[6] : monthKey(day) === monthKey(cursor)), [view, days, cursor]);

  const allPosts = useMemo(() => (data?.posts || []).map((post) => ({ ...post, day: dayKey(post), clock: timeOf(post) })), [data]);
  const periodPosts = useMemo(() => allPosts.filter((post) => post.day && inPeriod(post.day)), [allPosts, inPeriod]);

  // What the tabs and the person filter let through.
  const shown = useCallback((post) => {
    if (tab !== "all" && post.pillar !== tab) return false;
    if (personId === "all") return true;
    return post.pillar === "brand" ? tab === "brand" : post.personId === personId;
  }, [tab, personId]);
  const visible = useMemo(() => allPosts.filter(shown), [allPosts, shown]);
  const byDay = useMemo(() => {
    const map = new Map();
    for (const post of visible) {
      if (!map.has(post.day)) map.set(post.day, []);
      map.get(post.day).push(post);
    }
    for (const list of map.values()) list.sort((left, right) => left.clock.localeCompare(right.clock));
    return map;
  }, [visible]);

  const tabCounts = useMemo(() => {
    const counts = { all: 0, niche: 0, personal: 0, brand: 0 };
    for (const post of periodPosts) {
      if (personId !== "all" && post.pillar !== "brand" && post.personId !== personId) continue;
      if (personId !== "all" && post.pillar === "brand") {
        counts.brand += 1;
        continue;
      }
      counts.all += 1;
      counts[post.pillar] += 1;
    }
    return counts;
  }, [periodPosts, personId]);

  // A person can change only the posts of their persona (not ones the company made in Publishing).
  const canChange = (post) => canEdit && (!self || post.source === "persona");
  const tabs = self ? ["all", "niche", "personal"] : ["all", "niche", "personal", "brand"];
  const emptyDaysLeft = days.filter((day) => inPeriod(day) && day >= today && !byDay.get(day)?.length).length;
  const openPost = allPosts.find((post) => post.id === openPostId) || null;

  const step = (direction) => {
    if (view === "week") setCursor((current) => addDays(current, 7 * direction));
    else setCursor((current) => {
      const date = parseYmd(`${monthKey(current)}-01`);
      date.setMonth(date.getMonth() + direction);
      return ymd(date);
    });
  };
  const title = view === "week"
    ? `${parseYmd(days[0]).toLocaleDateString(undefined, { day: "numeric", month: "short" })} – ${parseYmd(days[6]).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
    : parseYmd(cursor).toLocaleDateString(undefined, { month: "long", year: "numeric" });

  /** Changes a post, shows it straight away, then reloads what the server has. */
  const change = async (post, patch, request, done) => {
    setBusy(true);
    setMessage("");
    setData((current) => current && { ...current, posts: current.posts.map((item) => (item.id === post.id ? { ...item, ...patch } : item)) });
    try {
      await request();
      if (done) setMessage(done);
    } catch (failure) {
      setMessage(failure.message);
    } finally {
      setBusy(false);
      void load();
    }
  };

  const moveTo = (post, day) => {
    if (!canChange(post) || !post.movable || day === post.day) return;
    if (day < today) {
      setMessage("Choose today or a day ahead.");
      return;
    }
    const at = post.timeZone || post.at ? movedTime(post, day) : null;
    if (post.source === "persona") {
      void change(post, { date: day, at }, () => api(`/${encodeURIComponent(post.personId)}/rows/${encodeURIComponent(post.rowId)}`, { method: "PATCH", body: { date: day } }), `Moved to ${longDay(day)}.`);
    } else {
      void change(post, post.date ? { date: day, at } : { at }, () => api(`/calendar/posts/${encodeURIComponent(post.uploadId)}`, { method: "PATCH", body: { scheduledAt: at } }), `Moved to ${longDay(day)}.`);
    }
  };

  const label = (post, pillar) => {
    if (!canChange(post) || post.pillar === pillar || post.pillar === "brand") return;
    const request = post.source === "persona"
      ? () => api(`/${encodeURIComponent(post.personId)}/rows/${encodeURIComponent(post.rowId)}/label`, { method: "PATCH", body: { pillar } })
      : () => api(`/calendar/posts/${encodeURIComponent(post.uploadId)}`, { method: "PATCH", body: { pillar } });
    void change(post, { pillar }, request);
  };

  const card = (post, { compact }) => (
    <button
      key={post.id}
      type="button"
      className={cx(styles.post, compact && styles.compact, post.status === "Posted" && styles.done)}
      style={{ "--who": colourOf(post) }}
      draggable={canChange(post) && post.movable}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", post.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => setOpenPostId(post.id)}
      title={`${nameOf(post)} · ${post.appLabel} · ${PILLAR_LABELS[post.pillar]}${post.movable && canChange(post) ? " · drag to another day" : ""}`}
    >
      <span className={styles.postTop}>
        <b>{post.clock || "—"}</b>
        <span className={styles.app}>{APP_SHORT[post.app] || post.appLabel}</span>
        <span className={cx(styles.pillar, styles[post.pillar])}>{compact ? PILLAR_LABELS[post.pillar].charAt(0) : PILLAR_LABELS[post.pillar]}</span>
      </span>
      <span className={styles.who}>{nameOf(post)}</span>
      {!compact && post.picture && <img className={styles.thumb} src={post.picture} alt="" loading="lazy" />}
      {!compact && <span className={styles.text}>{post.text || "Post being written…"}</span>}
    </button>
  );

  if (data === null) {
    return (
      <div className={businessId ? undefined : base.shell}>
        <div className={base.panel}><div className={base.empty}><Loader2 className={base.spin} size={22} />Loading the calendar…</div></div>
      </div>
    );
  }

  return (
    <div className={businessId ? undefined : base.shell}>
      {!businessId && (
        <header className={base.header}>
          <div>
            <p>Personas</p>
            <h1>{self ? "My calendar" : "Content calendar"}</h1>
            <span>{self
              ? "Your niche and personal posts. Label a post Niche or Personal, or drag it to another day."
              : "Your people's niche and personal posts beside your company's brand posts. Label a post, or drag it to another day."}</span>
          </div>
          <a className={base.secondary} href="/personas/manage"><UserCog size={16} />{self ? "My posts" : "Manage personas"}</a>
        </header>
      )}

      {error && <p className={cx(base.message, base.bad)} role="alert">{error}</p>}
      {message && <p className={cx(base.notice, /^Moved/.test(message) ? base.good : base.warn)} role="status">{message}</p>}

      {people.length === 0 && self && (
        <div className={cx(base.notice, base.warn)}>
          <AlertTriangle size={16} />
          <span className={base.grow}>You&apos;re not linked to a persona yet. Ask your company&apos;s owner to invite you from Manage personas.</span>
        </div>
      )}
      {people.length === 0 && !self && (
        <div className={cx(base.notice, base.warn)}>
          <AlertTriangle size={16} />
          <span className={base.grow}>{businessId ? "No people yet." : "No personas yet."} Add the real people who post for {companyName || "your company"}, and their posts appear here beside your brand posts.</span>
          {onAddPeople
            ? <button type="button" className={base.secondary} onClick={onAddPeople}>Add people</button>
            : <a className={base.secondary} href="/personas/manage">Add a persona</a>}
        </div>
      )}

      <MixBar people={people} posts={periodPosts} colours={PERSON_COLOURS} companyName={companyName} period={view === "week" ? "this week" : "this month"} showBrand={!self} />

      <section className={base.panel}>
        <div className={styles.toolbar}>
          <div className={styles.nav}>
            <button type="button" className={base.secondary} onClick={() => setCursor(today)}>Today</button>
            <button type="button" className={base.ghost} onClick={() => step(-1)} aria-label="Previous"><ChevronLeft size={18} /></button>
            <button type="button" className={base.ghost} onClick={() => step(1)} aria-label="Next"><ChevronRight size={18} /></button>
            <h2>{title}</h2>
          </div>
          <div className={styles.segment} role="group" aria-label="View">
            <button type="button" aria-pressed={view === "month"} onClick={() => setView("month")}>Month</button>
            <button type="button" aria-pressed={view === "week"} onClick={() => setView("week")}>Week</button>
          </div>
        </div>

        <div className={base.tabs} role="tablist">
          {tabs.map((id) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {id === "all" ? "All" : PILLAR_LABELS[id]} <span className={styles.count}>{tabCounts[id]}</span>
            </button>
          ))}
        </div>

        <div className={styles.filters}>
          <small className={styles.hint}>{PILLAR_HINTS[tab]}</small>
          {people.length > 1 && (
            <div className={styles.people} role="group" aria-label="Person">
              <button type="button" aria-pressed={personId === "all"} onClick={() => setPersonId("all")}>Everyone</button>
              {people.map((person, index) => (
                <button key={person.id} type="button" aria-pressed={personId === person.id} onClick={() => setPersonId(person.id)}>
                  <i style={{ background: PERSON_COLOURS[index % PERSON_COLOURS.length] }} />{person.name}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className={styles.gridWrap}>
          <div className={cx(styles.grid, view === "week" && styles.week)}>
            {WEEKDAYS.map((day) => <div key={day} className={styles.weekday}>{day}</div>)}
            {days.map((day) => {
              const posts = byDay.get(day) || [];
              const outside = !inPeriod(day);
              const past = day < today;
              const empty = !outside && !past && posts.length === 0;
              const limit = view === "week" ? posts.length : MONTH_CELL_POSTS;
              return (
                <div
                  key={day}
                  className={cx(styles.day, outside && styles.outside, past && styles.past, day === today && styles.today, empty && styles.emptyDay, dropDay === day && styles.drop)}
                  onDragOver={(event) => {
                    if (!canEdit || past) return;
                    event.preventDefault();
                    setDropDay(day);
                  }}
                  onDragLeave={() => setDropDay((current) => (current === day ? null : current))}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDropDay(null);
                    const post = allPosts.find((item) => item.id === event.dataTransfer.getData("text/plain"));
                    if (post) moveTo(post, day);
                  }}
                >
                  <span className={styles.date}>{parseYmd(day).getDate()}</span>
                  <div className={styles.posts}>
                    {posts.slice(0, limit).map((post) => card(post, { compact: view === "month" }))}
                    {posts.length > limit && (
                      <button type="button" className={styles.more} onClick={() => setOpenDay(day)}>+{posts.length - limit} more</button>
                    )}
                    {empty && <span className={styles.nothing}>Nothing planned</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <p className={styles.footnote}>
          {emptyDaysLeft > 0
            ? `${emptyDaysLeft} day${emptyDaysLeft === 1 ? "" : "s"} ${view === "week" ? "this week" : "this month"} with nothing planned${tab === "all" ? "" : ` for ${PILLAR_LABELS[tab].toLowerCase()}`}.`
            : `Every day ${view === "week" ? "this week" : "this month"} has a post.`}
          {canEdit ? " Drag a post to move it; posting or posted ones stay put." : ""}
        </p>
      </section>

      {openPost && (
        <PostDrawer
          post={openPost}
          name={nameOf(openPost)}
          colour={colourOf(openPost)}
          canEdit={canChange(openPost)}
          busy={busy}
          today={today}
          self={self}
          onOpenPeople={onAddPeople}
          onLabel={(pillar) => label(openPost, pillar)}
          onMove={(day) => moveTo(openPost, day)}
          onClose={() => setOpenPostId(null)}
        />
      )}
      {openDay && !openPost && (
        <div className={styles.backdrop} onClick={() => setOpenDay(null)}>
          <aside className={styles.drawer} onClick={(event) => event.stopPropagation()} aria-label={longDay(openDay)}>
            <div className={styles.drawerHead}>
              <h3><CalendarDays size={18} />{longDay(openDay)}</h3>
              <button type="button" className={base.ghost} onClick={() => setOpenDay(null)} aria-label="Close"><X size={18} /></button>
            </div>
            <div className={styles.dayList}>{(byDay.get(openDay) || []).map((post) => card(post, { compact: false }))}</div>
          </aside>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

/** How each person's posts split between niche and personal, and how much the brand posts. */
function MixBar({ people, posts, colours, companyName, period, showBrand = true }) {
  const total = posts.length;
  const totals = { niche: 0, personal: 0, brand: 0 };
  for (const post of posts) totals[post.pillar] += 1;
  const percent = (count) => (total ? Math.round((count / total) * 100) : 0);
  const lines = people.map((person, index) => {
    const mine = posts.filter((post) => post.personId === person.id && post.pillar !== "brand");
    const niche = mine.filter((post) => post.pillar === "niche").length;
    const personal = mine.length - niche;
    const warning = mine.length === 0 ? `Nothing planned ${period}` : personal === 0 ? "No personal posts" : niche === 0 ? "No niche posts" : "";
    return { id: person.id, name: person.name, colour: colours[index % colours.length], niche, personal, total: mine.length, warning };
  });
  const widest = Math.max(1, totals.brand, ...lines.map((line) => line.total));

  return (
    <section className={cx(base.panel, styles.mix)} aria-label="Content mix">
      <div className={styles.mixHead}>
        <h2>Content mix {period}</h2>
        <span className={styles.legend}>
          <span><i className={styles.niche} />Niche {percent(totals.niche)}%</span>
          <span><i className={styles.personal} />Personal {percent(totals.personal)}%</span>
          {showBrand && <span><i className={styles.brand} />Brand {percent(totals.brand)}%</span>}
        </span>
      </div>
      <div className={styles.mixRows}>
        {lines.map((line) => (
          <div key={line.id} className={styles.mixRow}>
            <span className={styles.mixName}><i style={{ background: line.colour }} />{line.name}</span>
            <span className={styles.bar}>
              <span className={styles.niche} style={{ width: `${(line.niche / widest) * 100}%` }} />
              <span className={styles.personal} style={{ width: `${(line.personal / widest) * 100}%` }} />
            </span>
            <span className={styles.mixCount}>{line.niche} niche · {line.personal} personal</span>
            {line.warning && <span className={cx(base.chip, base.warn)}><AlertTriangle size={12} />{line.warning}</span>}
          </div>
        ))}
        {showBrand && <div className={styles.mixRow}>
          <span className={styles.mixName}><i style={{ background: BRAND_COLOUR }} />{companyName || "Company"} brand</span>
          <span className={styles.bar}><span className={styles.brand} style={{ width: `${(totals.brand / widest) * 100}%` }} /></span>
          <span className={styles.mixCount}>{totals.brand} brand post{totals.brand === 1 ? "" : "s"}</span>
          {totals.brand === 0 && <span className={cx(base.chip, base.warn)}><AlertTriangle size={12} />No brand posts</span>}
        </div>}
      </div>
    </section>
  );
}

function PostDrawer({ post, name, colour, canEdit, busy, today, self = false, onOpenPeople = null, onLabel, onMove, onClose }) {
  useEffect(() => {
    const onKey = (event) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const person = post.pillar !== "brand";

  return (
    <div className={styles.backdrop} onClick={onClose}>
      <aside className={styles.drawer} onClick={(event) => event.stopPropagation()} aria-label="Post">
        <div className={styles.drawerHead}>
          <h3><i className={styles.dot} style={{ background: colour }} />{name}</h3>
          <button type="button" className={base.ghost} onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <dl className={styles.facts}>
          <dt>When</dt><dd>{post.day ? longDay(post.day) : "No date"}{post.clock ? ` · ${post.clock}` : ""}</dd>
          <dt>App</dt><dd>{post.appLabel}{post.accountName ? ` · ${post.accountName}` : ""}</dd>
          <dt>Status</dt><dd>{post.status || "—"}</dd>
        </dl>

        <div className={styles.labelBox}>
          <span>Kind of post</span>
          {person ? (
            <div className={styles.segment} role="group" aria-label="Kind of post">
              {["niche", "personal"].map((pillar) => (
                <button key={pillar} type="button" aria-pressed={post.pillar === pillar} disabled={!canEdit || busy} onClick={() => onLabel(pillar)}>{PILLAR_LABELS[pillar]}</button>
              ))}
            </div>
          ) : (
            <span className={cx(styles.pillar, styles.brand)}>Brand building</span>
          )}
          <small>{person ? "Niche: their work and expertise. Personal: their own life." : "Posted from the company's own account."}</small>
        </div>

        {post.picture && <img className={styles.picture} src={post.picture} alt="" />}
        {!post.picture && post.mediaKind === "video" && <p className={styles.mediaNote}>Video post</p>}
        <p className={styles.fullText}>{post.text || "The post is still being written."}</p>

        {canEdit && post.movable && (
          <label className={base.field}>
            <span>Move to another day</span>
            <input type="date" min={today} value={post.day} disabled={busy} onChange={(event) => event.target.value && onMove(event.target.value)} />
            <small>It keeps its time of day.</small>
          </label>
        )}

        <div className={base.actions}>
          {post.link && <a className={base.secondary} href={post.link} target="_blank" rel="noreferrer"><ExternalLink size={15} />Open the post</a>}
          {post.source === "persona" && onOpenPeople
            ? <button type="button" className={base.secondary} onClick={onOpenPeople}>Change it in People</button>
            : (!self || post.source === "persona") && <a className={base.secondary} href={post.source === "persona" ? "/personas/manage" : "/publishing/post#schedule"}>
              {post.source === "persona" ? (self ? "Change it in My posts" : "Change it in Manage personas") : "Change it in Publishing"}
            </a>}
        </div>
      </aside>
    </div>
  );
}
