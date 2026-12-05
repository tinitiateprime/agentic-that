"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Camera, Check, Clapperboard, ExternalLink, Loader2, Plus, RotateCcw, Sparkles, UserRound } from "lucide-react";
import PersonasWorkspace from "./PersonasWorkspace";
import { businessApi } from "./persona-api";
import personaStyles from "./personas.module.css";
import chat from "./interview.module.css";
import styles from "./people.module.css";

// Your business → People, made simple: who posts for the business now, who
// could (suggested from the kind of business, with why), and adding someone
// by answering a few easy questions. The detailed person editor opens from a
// person's card.

const cx = (...names) => names.filter(Boolean).join(" ");
const APP_LABELS = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X", youtube: "YouTube", reddit: "Reddit" };
// Letters only: "Arjun (test chef)" is AT, not A(.
const initials = (name) => (String(name || "").match(/\p{L}[\p{L}'-]*/gu) || []).slice(0, 2).map((word) => word[0]).join("").toUpperCase() || "?";

/** A person's photo, or their initials when there's none (or it can't be loaded). */
function PersonPhoto({ person, className }) {
  const [failed, setFailed] = useState(false);
  if (!person.photo || failed) return <span className={className} aria-hidden="true">{initials(person.name)}</span>;
  const src = `/api/personas/${encodeURIComponent(person.id)}/photo/0${person.photoVersion ? `?v=${encodeURIComponent(person.photoVersion)}` : ""}`;
  return <img className={cx(className, styles.photo)} src={src} alt="" onError={() => setFailed(true)} />;
}

export default function PersonaPeople({ business, canEdit, canInvite, firstName = "", onAdded, onChanged, onRemove, children }) {
  const [removing, setRemoving] = useState("");
  const [overview, setOverview] = useState(null);
  const [mode, setMode] = useState({ name: "list" });
  const [error, setError] = useState("");
  const path = `/${encodeURIComponent(business.id)}/people`;

  const load = useCallback(async () => {
    try {
      setOverview(await businessApi(path));
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }, [path]);
  useEffect(() => { void load(); }, [load]);

  if (mode.name === "add") {
    return (
      <AddPerson
        business={business}
        role={mode.role}
        overview={overview}
        firstName={firstName}
        onCancel={() => setMode({ name: "list" })}
        onAdded={async (result) => {
          onAdded(result);
          await load();
          setMode({ name: "list" });
        }}
      />
    );
  }

  if (mode.name === "open" || mode.name === "detailed") {
    return (
      <div className={styles.page}>
        <button type="button" className={styles.back} onClick={() => setMode({ name: "list" })}><ArrowLeft size={14} />All people</button>
        {mode.name === "open" && (
          <PersonProfile key={mode.id} business={business} personId={mode.id} canEdit={canEdit} onChanged={onChanged} />
        )}
        {mode.name === "open" && <h3 className={styles.title}>Their posts and settings</h3>}
        <PersonasWorkspace
          canEdit={canEdit}
          canInvite={canInvite}
          onlyIds={mode.name === "open" ? [mode.id] : business.staff.map((person) => person.id)}
          inside
        />
      </div>
    );
  }

  const people = business.staff;
  return (
    <div className={styles.page}>
      <p className={styles.lead}>
        People who post for {business.name} as themselves. Posts from a real person are trusted more, and reach more {business.words?.people || "people"}, than a business page alone.
      </p>
      {error && <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{error}</p>}

      {people.length > 0 && (
        <section>
          <h3 className={styles.title}>Posting for {business.name}</h3>
          <div className={styles.grid}>
            {people.map((person) => (
              <article key={person.id} className={styles.person}>
                <PersonPhoto person={person} className={styles.avatar} />
                <div className={styles.personCopy}>
                  <strong>{person.name}</strong>
                  <small>{person.role || "Posts for the business"}</small>
                  <span className={styles.meta}>
                    {person.writer === "ai" ? `AI writes, ${person.name.split(" ")[0]} checks` : "Writes their own posts"}
                    {person.apps.length > 0 && ` · ${person.apps.map((app) => APP_LABELS[app] || app).join(", ")}`}
                  </span>
                </div>
                <span className={styles.cardActions}>
                  <button type="button" className={personaStyles.secondary} onClick={() => setMode({ name: "open", id: person.id })}>Open</button>
                  {canEdit && onRemove && (removing === person.id ? (
                    <span className={styles.confirm}>
                      Stop posting for {business.name}?
                      <button type="button" className={styles.linkButton} onClick={() => { setRemoving(""); onRemove(person.id); }}>Yes</button>
                      <button type="button" className={styles.linkButton} onClick={() => setRemoving("")}>No</button>
                    </span>
                  ) : (
                    <button type="button" className={styles.remove} onClick={() => setRemoving(person.id)}>Remove</button>
                  ))}
                </span>
              </article>
            ))}
          </div>
        </section>
      )}

      {canEdit && (
        <section>
          <h3 className={styles.title}>{people.length ? "Who else could post" : `Who could post for ${business.name}`}</h3>
          {!overview ? (
            <div className={personaStyles.panel}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={20} />Thinking about who fits…</div></div>
          ) : (
            <div className={styles.grid}>
              {overview.suggestions.map((role) => (
                <article key={role.id} className={styles.suggestion}>
                  <span className={styles.suggestIcon} aria-hidden="true"><UserRound size={18} /></span>
                  <strong>{role.title}</strong>
                  <p>{role.why}</p>
                  <span className={styles.topics}>{role.topics.slice(0, 3).map((topic) => <span key={topic}>{topic}</span>)}</span>
                  <button type="button" className={personaStyles.primary} onClick={() => setMode({ name: "add", role })}><Plus size={15} />Add {role.id === "owner" ? "yourself" : "them"}</button>
                </article>
              ))}
              <article className={cx(styles.suggestion, styles.someone)}>
                <span className={styles.suggestIcon} aria-hidden="true"><Plus size={18} /></span>
                <strong>Someone else</strong>
                <p>Anyone who works with you and is happy to post about it.</p>
                <button type="button" className={personaStyles.secondary} onClick={() => setMode({ name: "add", role: null })}><Plus size={15} />Add someone</button>
              </article>
            </div>
          )}
        </section>
      )}

      {children}

      {people.length > 0 && (
        <button type="button" className={styles.linkButton} onClick={() => setMode({ name: "detailed" })}>Open the detailed view of everyone&apos;s posts and settings</button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Adding someone: a few easy questions, one at a time.

function AddPerson({ business, role, overview, firstName, onCancel, onAdded }) {
  const isOwner = role?.id === "owner";
  const [answers, setAnswers] = useState({ roleId: role?.id || "", role: role?.role || "", topics: [], accountIds: [], writer: "", consent: null, name: "" });
  const [messages, setMessages] = useState([]);
  const [stepId, setStepId] = useState("name");
  const [text, setText] = useState("");
  const [picked, setPicked] = useState([]);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const endRef = useRef(null);
  const me = firstName ? `${firstName.charAt(0).toUpperCase()}${firstName.slice(1)}` : "";
  const accounts = overview?.accounts || [];

  /** The questions, worded with what's known so far (their name, once given). */
  const stepsFor = (state) => {
    const first = (state.name || "they").split(" ")[0];
    return {
    name: {
      question: isOwner ? "Great: you'll post as yourself. What name should your posts use?" : role ? `What's your ${role.title.replace(/^your /i, "").toLowerCase()}'s name?` : "What's their name?",
      suggestions: isOwner && me ? [me] : [],
      placeholder: isOwner ? me || "Your name" : "Ravi",
    },
    role: {
      question: `What does ${first} do at ${business.name}?`,
      suggestions: overview?.roles || [],
      placeholder: "Head chef",
    },
    topics: {
      question: `What could ${first} post about? Pick a few.`,
      suggestions: role?.topics || overview?.otherTopics || [],
      multi: true,
      placeholder: "Or type your own",
    },
    accounts: {
      question: accounts.length
        ? `Which of ${isOwner ? "your" : `${first}'s`} own accounts should the posts go to? (Not ${business.name}'s page.)`
        : `${isOwner ? "Your" : `${first}'s`} own accounts aren't connected yet. You can add them later in Accounts.`,
      suggestions: accounts.map((account) => `${APP_LABELS[account.app] || account.app} · ${account.name}`),
      multi: true,
      extra: ["Add them later"],
    },
    writer: {
      question: `Who should write ${isOwner ? "your" : `${first}'s`} posts?`,
      suggestions: [isOwner ? "AI writes, I check first" : `AI writes, ${first} checks first`, isOwner ? "I'll write my own" : `${first} writes their own`],
    },
    consent: {
      question: `Has ${first} said yes to you posting from their own accounts?`,
      suggestions: ["Yes, they've agreed", "Not yet"],
    },
    };
  };
  const steps = stepsFor(answers);
  const first = (answers.name || "they").split(" ")[0];
  const order = ["name", ...(role ? [] : ["role"]), "topics", "accounts", "writer", ...(isOwner ? [] : ["consent"])];
  const step = steps[stepId];

  useEffect(() => {
    setMessages([{ from: "ai", text: steps.name.question }]);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [messages, draft]);

  const nextStep = (current) => order[order.indexOf(current) + 1] || null;

  const writeDraft = async (final) => {
    setBusy("draft");
    setError("");
    try {
      const { draft: made } = await businessApi(`/${encodeURIComponent(business.id)}/people/draft`, { method: "POST", body: final });
      setDraft(made);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy("");
    }
  };

  const answer = (value) => {
    const shown = Array.isArray(value) ? value.join(", ") : String(value || "").trim();
    if (!shown && stepId !== "accounts") return;
    const next = { ...answers };
    if (stepId === "name") next.name = shown;
    if (stepId === "role") next.role = shown;
    if (stepId === "topics") next.topics = Array.isArray(value) ? value : shown.split(/\s*,\s*/);
    if (stepId === "accounts") {
      next.accountIds = (Array.isArray(value) ? value : []).map((label) => accounts[steps.accounts.suggestions.indexOf(label)]?.id).filter(Boolean);
    }
    if (stepId === "writer") next.writer = /write their own|write my own/i.test(shown) ? "self" : "ai";
    if (stepId === "consent") next.consent = /^yes/i.test(shown);
    setAnswers(next);
    setText("");
    setPicked([]);
    const following = nextStep(stepId);
    const said = { from: "you", text: shown || "Add them later" };
    const name = (next.name || "they").split(" ")[0];
    if (stepId === "consent" && !next.consent) {
      setMessages((current) => [...current, said, { from: "ai", text: `No problem. Ask ${name} first: nothing is posted from someone's own accounts without their OK. Come back and add them any time.` }]);
      setStepId("stopped");
      return;
    }
    if (!following) {
      setMessages((current) => [...current, said, { from: "ai", text: `Thanks! Here's how ${isOwner ? "you'll" : `${name} will`} sound.` }]);
      setStepId("done");
      void writeDraft({ ...next, consent: isOwner ? true : next.consent });
      return;
    }
    const intro = following === "topics" && stepId === "name" ? `Nice to meet ${isOwner ? "you" : name}! ` : "";
    setMessages((current) => [...current, said, { from: "ai", text: `${intro}${stepsFor(next)[following].question}` }]);
    setStepId(following);
  };

  const add = async () => {
    setBusy("add");
    setError("");
    try {
      const result = await businessApi(`/${encodeURIComponent(business.id)}/people`, {
        method: "POST",
        body: { ...answers, consent: isOwner ? true : answers.consent, skill: draft?.skill || "" },
      });
      await onAdded(result);
    } catch (reason) {
      setError(reason.message);
      setBusy("");
    }
  };

  const options = step ? [...(step.suggestions || []), ...(step.extra || [])] : [];
  return (
    <div>
      <button type="button" className={styles.back} onClick={onCancel}><ArrowLeft size={14} />All people</button>
      <div className={chat.layout} style={{ marginTop: 10 }}>
        <section className={chat.chat} aria-label="Adding someone">
          <div className={chat.messages} aria-live="polite">
            {messages.map((message, index) => (
              <div key={index} className={cx(chat.message, message.from === "you" ? chat.you : chat.ai)}>
                {message.from === "ai" && <span className={chat.aiMark} aria-hidden="true"><Sparkles size={14} /></span>}
                <p>{message.text}</p>
              </div>
            ))}
            {busy === "draft" && (
              <div className={cx(chat.message, chat.ai)}>
                <span className={chat.aiMark} aria-hidden="true"><Sparkles size={14} /></span>
                <p className={chat.typing}><span /><span /><span /></p>
              </div>
            )}
            {error && (
              <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">
                <span className={personaStyles.grow}>{error}</span>
                {stepId === "done" && !draft && <button type="button" className={personaStyles.secondary} onClick={() => void writeDraft(answers)}><RotateCcw size={14} />Try again</button>}
              </p>
            )}
            <div ref={endRef} />
          </div>

          {step && (
            <div className={chat.answerArea}>
              {options.length > 0 && (
                <div className={chat.chips} role="group" aria-label="Tap an answer">
                  {options.map((option) => {
                    const on = picked.includes(option);
                    const isExtra = (step.extra || []).includes(option);
                    return (
                      <button
                        key={option}
                        type="button"
                        className={cx(chat.chip, on && chat.chipOn)}
                        aria-pressed={step.multi && !isExtra ? on : undefined}
                        onClick={() => {
                          if (isExtra) answer([]);
                          else if (step.multi) setPicked((current) => (on ? current.filter((item) => item !== option) : [...current, option]));
                          else answer(option);
                        }}
                      >
                        {step.multi && on && <Check size={13} />}{option}
                      </button>
                    );
                  })}
                  {step.multi && picked.length > 0 && <button type="button" className={personaStyles.primary} onClick={() => answer(stepId === "topics" && text.trim() ? [...picked, text.trim()] : picked)}>Done</button>}
                </div>
              )}
              {stepId !== "accounts" && stepId !== "writer" && stepId !== "consent" && (
                <form
                  className={chat.composer}
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!text.trim()) return;
                    answer(stepId === "topics" ? [...picked, text.trim()] : text);
                  }}
                >
                  <input value={text} onChange={(event) => setText(event.target.value)} placeholder={step.placeholder ? `Like "${step.placeholder}"` : "Type your answer"} aria-label={step.question} maxLength={120} autoFocus />
                  <button type="submit" className={cx(chat.iconButton, chat.sendButton)} disabled={!text.trim()} aria-label="Send answer"><Check size={18} /></button>
                </form>
              )}
            </div>
          )}

          {stepId === "stopped" && (
            <div className={chat.answerArea}>
              <button type="button" className={personaStyles.secondary} onClick={onCancel}>Back to people</button>
            </div>
          )}
        </section>

        <aside className={chat.card} aria-label="Who you're adding">
          <p className={chat.cardKicker}>{draft ? "Meet" : "Adding"}</p>
          <div className={chat.cardHead}>
            <span className={chat.cardMono} aria-hidden="true">{initials(answers.name)}</span>
            <div>
              <strong className={cx(!answers.name && chat.placeholder)}>{answers.name || "Their name"}</strong>
              <small>{answers.role || role?.title || "Their role"} · {business.name}</small>
            </div>
          </div>
          {answers.topics.length > 0 && <div className={chat.cardChips}>{answers.topics.map((topic) => <span key={topic}>{topic}</span>)}</div>}
          {answers.writer && <p className={chat.cardAbout}>{answers.writer === "ai" ? "The AI writes their posts; they check them first." : "They write their own posts."}</p>}
          {draft?.voice && <p className={chat.cardAbout}><strong>How they sound:</strong> {draft.voice}</p>}
          {draft?.sample && (
            <div className={styles.sample}>
              <small>A post they could share</small>
              <p>{draft.sample}</p>
            </div>
          )}
          {draft && (
            <button type="button" className={personaStyles.primary} disabled={Boolean(busy)} onClick={() => void add()}>
              {busy === "add" ? <Loader2 className={personaStyles.spin} size={15} /> : <Plus size={15} />}Add {answers.name.split(" ")[0]}
            </button>
          )}
          <p className={chat.cardHint}>{answers.writer === "ai" ? "Their first week of posts waits for a check before anything goes out." : "Nothing is posted until you say so."}</p>
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// One person's profile: their photo, name, role and who writes, and (with
// their OK) their photo as the business's presenter for marketing videos.

/** A photo made small enough to upload (at most 1024 px on the long side), as a JPEG data URL. */
async function shrinkPhoto(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Choose a JPG, PNG or WebP photo.");
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("That photo couldn't be opened. Choose another."));
      element.src = url;
    });
    const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function PersonProfile({ business, personId, canEdit, onChanged }) {
  const path = `/${encodeURIComponent(business.id)}/people/${encodeURIComponent(personId)}`;
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState(null);
  const [consent, setConsent] = useState(false);
  const fileInput = useRef(null);

  const take = (result) => {
    setData(result);
    setForm({ name: result.person.name, role: result.person.role, writer: result.person.writer });
  };
  useEffect(() => {
    businessApi(path).then(take).catch((reason) => setNote({ kind: "bad", text: reason.message }));
  }, [path]);

  if (!data) {
    return note
      ? <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{note.text}</p>
      : <section className={personaStyles.panel}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={20} />Opening their profile…</div></section>;
  }

  const { person, drive } = data;
  const first = person.name.split(" ")[0];
  const changed = form.name.trim() !== person.name || form.role.trim() !== person.role || form.writer !== person.writer;
  const otherAvatar = business.avatar && business.avatar.personaId !== person.id ? business.avatar.name : "";

  const run = async (kind, work) => {
    setBusy(kind);
    setNote(null);
    try {
      await work();
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    } finally {
      setBusy("");
    }
  };

  const save = () => run("save", async () => {
    take(await businessApi(path, { method: "PATCH", body: { name: form.name, role: form.role, writer: form.writer } }));
    onChanged?.();
    setNote({ kind: "good", text: "Saved." });
  });

  const upload = (file) => run("photo", async () => {
    const dataUrl = await shrinkPhoto(file);
    take(await businessApi(`${path}/photo`, { method: "POST", body: { dataUrl } }));
    onChanged?.();
    setNote({ kind: "good", text: `Photo saved in your Google Drive, in Personas / ${person.name}.` });
  });

  const makeAvatar = () => run("avatar", async () => {
    await businessApi(`${path}/avatar`, { method: "POST", body: { consent: true } });
    const fresh = await businessApi(path);
    take(fresh);
    onChanged?.();
    setNote({ kind: "good", text: `${first} is now ${business.name}'s video presenter. Write a video script on the Posts tab.` });
  });

  return (
    <section className={styles.profile}>
      <div className={styles.profileHead}>
        <div className={styles.photoBox}>
          <PersonPhoto key={person.photoVersion} person={person} className={styles.bigPhoto} />
          {canEdit && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void upload(file);
                }}
              />
              <button type="button" className={personaStyles.secondary} disabled={Boolean(busy) || !drive.ready} onClick={() => fileInput.current?.click()}>
                {busy === "photo" ? <Loader2 className={personaStyles.spin} size={14} /> : <Camera size={14} />}{person.photo ? "Change photo" : "Add a photo"}
              </button>
            </>
          )}
        </div>
        <div className={styles.profileForm}>
          {canEdit ? (
            <>
              <label className={personaStyles.field}>
                <span>Name</span>
                <input value={form.name} maxLength={80} onChange={(event) => setForm({ ...form, name: event.target.value })} />
              </label>
              <label className={personaStyles.field}>
                <span>What they do at {business.name}</span>
                <input value={form.role} maxLength={80} placeholder="Like “Head chef”" onChange={(event) => setForm({ ...form, role: event.target.value })} />
              </label>
              <div className={styles.writer} role="radiogroup" aria-label="Who writes their posts">
                <span>Who writes their posts</span>
                <label><input type="radio" checked={form.writer === "ai"} onChange={() => setForm({ ...form, writer: "ai" })} />The AI writes, {first} checks</label>
                <label><input type="radio" checked={form.writer === "self"} onChange={() => setForm({ ...form, writer: "self" })} />{first} writes their own</label>
              </div>
              <span className={personaStyles.actions}>
                <button type="button" className={personaStyles.primary} disabled={!changed || !form.name.trim() || Boolean(busy)} onClick={() => void save()}>
                  {busy === "save" ? <Loader2 className={personaStyles.spin} size={14} /> : <Check size={14} />}Save changes
                </button>
                {person.folderUrl && <a className={personaStyles.ghost} href={person.folderUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} />Their Drive folder</a>}
              </span>
            </>
          ) : (
            <div className={styles.personCopy}>
              <strong>{person.name}</strong>
              <small>{person.role || "Posts for the business"}</small>
            </div>
          )}
        </div>
      </div>

      {canEdit && !drive.ready && (
        <p className={personaStyles.notice}>
          <span className={personaStyles.grow}>Photos are kept in your company&apos;s Google Drive. {drive.reason}</span>
          <a className={personaStyles.secondary} href="/publishing/sheet" target="_top">Set up Google Drive</a>
        </p>
      )}

      {canEdit && (
        <div className={styles.avatarCard}>
          <span className={styles.avatarIcon} aria-hidden="true"><Clapperboard size={20} /></span>
          <div className={styles.avatarCopy}>
            {person.isAvatar ? (
              <>
                <h4>{first} presents {business.name}&apos;s videos</h4>
                <p>Their photo is the presenter for your marketing videos, made with HeyGen or Higgsfield. Write a script on the Posts tab. Mark the videos as AI-made when you post them.</p>
              </>
            ) : (
              <>
                <h4>Make an AI avatar of {first}</h4>
                <p>
                  An AI video version of {first}, made from their photo, to present {business.name}&apos;s short marketing videos (HeyGen or Higgsfield).
                  {" "}{first} keeps posting as themselves.{otherAvatar && ` This replaces ${otherAvatar} as your video presenter.`}
                </p>
                {!person.photo ? (
                  <p className={styles.needs}>Add a clear, front-facing photo of {first} first.</p>
                ) : (
                  <>
                    <label className={styles.consent}>
                      <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
                      {first} agrees to an AI video version of them, and that the videos are posted for {business.name}.
                    </label>
                    <span className={personaStyles.actions}>
                      <button type="button" className={personaStyles.primary} disabled={!consent || Boolean(busy)} onClick={() => void makeAvatar()}>
                        {busy === "avatar" ? <Loader2 className={personaStyles.spin} size={14} /> : <Sparkles size={14} />}Make the avatar
                      </button>
                    </span>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {note && <p className={cx(personaStyles.notice, personaStyles[note.kind])} role={note.kind === "bad" ? "alert" : "status"}>{note.text}</p>}
    </section>
  );
}
