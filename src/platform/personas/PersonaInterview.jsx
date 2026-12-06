"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, Clock3, Loader2, MapPin, Mic, MicOff, MessageCircle, RotateCcw, Sparkles } from "lucide-react";
import { businessApi } from "./persona-api";
import personaStyles from "./personas.module.css";
import styles from "./interview.module.css";

// Setting up a business by talking. The owner first picks their kind of
// business from a dropdown; then AgenticThat asks that kind's questions (from
// interview-questions.md, no AI), one at a time. The owner taps an answer,
// types a few words or says it out loud, and watches their business card fill
// in. "Skip" is always there. At the end, onDone(draft) opens "Meet <name>".

const cx = (...names) => names.filter(Boolean).join(" ");

function useSpeech(onText) {
  const recognition = useRef(null);
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(false);

  useEffect(() => {
    const Speech = typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
    if (!Speech) return undefined;
    const item = new Speech();
    item.lang = navigator.language?.startsWith("en") ? navigator.language : "en-IN";
    item.interimResults = true;
    item.continuous = false;
    item.onresult = (event) => onText([...event.results].map((result) => result[0].transcript).join(" "));
    item.onend = () => setListening(false);
    item.onerror = () => setListening(false);
    recognition.current = item;
    setSupported(true);
    return () => item.abort();
  }, [onText]);

  const toggle = () => {
    if (!recognition.current) return;
    if (listening) {
      recognition.current.stop();
    } else {
      setListening(true);
      recognition.current.start();
    }
  };
  return { supported, listening, toggle };
}

function initials(name) {
  return String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase() || "?";
}

/**
 * @param {{ types: any[], firstName?: string, onDone: (draft: any) => void }} props
 */
export default function PersonaInterview({ types, firstName = "", onDone }) {
  const [profile, setProfile] = useState(null);
  const [turns, setTurns] = useState([]);
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState(null);
  const [answer, setAnswer] = useState("");
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [lastSent, setLastSent] = useState(null);
  const [finished, setFinished] = useState(null);
  // The kinds of business in the first question's dropdown, the one picked, and how many questions it has.
  const [kinds, setKinds] = useState([]);
  const [choice, setChoice] = useState("");
  const [kind, setKind] = useState("");
  const [total, setTotal] = useState(0);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const speech = useSpeech(setAnswer);

  const ask = async (nextTurns, currentProfile) => {
    setBusy(true);
    setError("");
    try {
      const result = await businessApi("/interview", { method: "POST", body: { profile: currentProfile, turns: nextTurns } });
      setProfile(result.profile);
      if (result.kit) setKind(result.kit);
      if (result.next?.choices) setKinds(result.next.choices);
      if (result.next?.total) setTotal(result.next.total);
      if (result.done) {
        setMessages((current) => [...current, { from: "ai", text: result.reply ? `${result.reply} I've got what I need.` : "Thanks, I've got what I need." }]);
        setQuestion(null);
        setFinished(result.draft);
        window.setTimeout(() => onDone(result.draft), 700);
        return;
      }
      setQuestion(result.next);
      setPicked([]);
      setMessages((current) => [...current, { from: "ai", text: result.next.question, reply: result.reply }]);
    } catch (reason) {
      setError(reason.message);
      setLastSent({ turns: nextTurns, profile: currentProfile });
    } finally {
      setBusy(false);
    }
  };

  // The first question (once, even when React runs effects twice in development).
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void ask([], null);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    if (!busy) inputRef.current?.focus();
  }, [messages, busy]);

  const send = (value) => {
    const text = String(value ?? "").trim();
    if (!question || busy) return;
    const shown = text || "Skip";
    const nextTurns = [...turns, { question: question.question, field: question.field, answer: text || "skip" }];
    setTurns(nextTurns);
    setMessages((current) => [...current, { from: "you", text: shown }]);
    setAnswer("");
    void ask(nextTurns, profile);
  };

  const tap = (suggestion) => {
    if (question?.multi) {
      setPicked((current) => (current.includes(suggestion) ? current.filter((item) => item !== suggestion) : [...current, suggestion]));
      return;
    }
    send(suggestion);
  };

  const type = types.find((item) => item.id === profile?.type);
  const kindLabel = kinds.find((item) => item.id === kind)?.label;
  const asked = turns.length;
  const facts = [
    profile?.city && [MapPin, profile.city],
    profile?.hours && [Clock3, profile.hours],
    (profile?.whatsapp || profile?.phone) && [MessageCircle, profile.whatsapp || profile.phone],
  ].filter(Boolean);

  return (
    <div className={styles.layout}>
      <section className={styles.chat} aria-label="Setting up your business">
        <div className={styles.messages} aria-live="polite">
          {messages.map((message, index) => (
            <div key={index} className={cx(styles.message, message.from === "you" ? styles.you : styles.ai)}>
              {message.from === "ai" && <span className={styles.aiMark} aria-hidden="true"><Sparkles size={14} /></span>}
              <p>
                {message.reply && <span className={styles.reaction}>{message.reply} </span>}
                {message.text}
              </p>
            </div>
          ))}
          {busy && (
            <div className={cx(styles.message, styles.ai)}>
              <span className={styles.aiMark} aria-hidden="true"><Sparkles size={14} /></span>
              <p className={styles.typing}><span /><span /><span /><em className={styles.srOnly}>Thinking</em></p>
            </div>
          )}
          {error && (
            <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">
              <span className={personaStyles.grow}>{error}</span>
              {lastSent && <button type="button" className={personaStyles.secondary} onClick={() => void ask(lastSent.turns, lastSent.profile)}><RotateCcw size={14} />Try again</button>}
            </p>
          )}
          <div ref={endRef} />
        </div>

        {finished && !question && !busy && (
          <div className={styles.answerArea}>
            <button type="button" className={personaStyles.primary} onClick={() => onDone(finished)}><Check size={16} />See {finished.name || "your business"} again</button>
          </div>
        )}
        {question && !busy && (
          <div className={styles.answerArea}>
            {question.choices?.length > 0 && (
              <form
                className={styles.picker}
                onSubmit={(event) => {
                  event.preventDefault();
                  const picked = question.choices.find((item) => item.id === choice);
                  if (picked) send(picked.label);
                }}
              >
                <select value={choice} onChange={(event) => setChoice(event.target.value)} aria-label={question.question}>
                  <option value="" disabled>Choose your kind of business</option>
                  {question.choices.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
                <button type="submit" className={personaStyles.primary} disabled={!choice}>Next</button>
              </form>
            )}
            {question.suggestions?.length > 0 && (
              <div className={styles.chips} role="group" aria-label="Tap an answer">
                {question.suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className={cx(styles.chip, picked.includes(suggestion) && styles.chipOn)}
                    aria-pressed={question.multi ? picked.includes(suggestion) : undefined}
                    onClick={() => tap(suggestion)}
                  >
                    {question.multi && picked.includes(suggestion) && <Check size={13} />}{suggestion}
                  </button>
                ))}
                {question.multi && picked.length > 0 && (
                  <button type="button" className={personaStyles.primary} onClick={() => send([...picked, answer].filter(Boolean).join(", "))}>Done</button>
                )}
              </div>
            )}
            <form
              className={styles.composer}
              onSubmit={(event) => {
                event.preventDefault();
                if (answer.trim()) send(question.multi ? [...picked, answer].join(", ") : answer);
              }}
            >
              <input
                ref={inputRef}
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                placeholder={speech.listening ? "Listening…" : question.placeholder ? `Like "${question.placeholder}"` : "Type your answer"}
                aria-label={question.question}
                maxLength={600}
              />
              {speech.supported && (
                <button type="button" className={cx(styles.iconButton, speech.listening && styles.listening)} onClick={speech.toggle} aria-label={speech.listening ? "Stop listening" : "Say your answer"} title={speech.listening ? "Stop listening" : "Say your answer"}>
                  {speech.listening ? <MicOff size={18} /> : <Mic size={18} />}
                </button>
              )}
              <button type="submit" className={cx(styles.iconButton, styles.sendButton)} disabled={!answer.trim()} aria-label="Send answer"><ArrowUp size={18} /></button>
            </form>
            <div className={styles.answerFoot}>
              <button type="button" className={styles.skip} onClick={() => send("")}>Skip this one</button>
              <span>Question {asked + 1}{total ? ` of ${total}` : ""}</span>
            </div>
          </div>
        )}
      </section>

      <aside className={styles.card} aria-label="Your business so far">
        <p className={styles.cardKicker}>{firstName ? `${firstName}'s business` : "Your business"}, so far</p>
        <div className={styles.cardHead}>
          <span className={styles.cardMono} aria-hidden="true">{initials(profile?.name)}</span>
          <div>
            <strong className={cx(!profile?.name && styles.placeholder)}>{profile?.name || "Name coming up"}</strong>
            <small>{kindLabel || type?.label || "Kind of business"}</small>
          </div>
        </div>
        {profile?.about ? <p className={styles.cardAbout}>{profile.about}</p> : <p className={cx(styles.cardAbout, styles.placeholder)}>What you do will appear here as you answer.</p>}
        {profile?.offerings?.length > 0 && (
          <div className={styles.cardChips}>{profile.offerings.slice(0, 8).map((item) => <span key={item}>{item}</span>)}</div>
        )}
        {facts.length > 0 && (
          <ul className={styles.cardFacts}>
            {facts.map(([Icon, value]) => <li key={value}><Icon size={14} />{value}</li>)}
          </ul>
        )}
        <div className={styles.progress} aria-hidden="true"><i style={{ width: `${Math.min(100, (asked / (total || 8)) * 100)}%` }} /></div>
        <p className={styles.cardHint}>Nothing is saved or posted until you say so.</p>
      </aside>
    </div>
  );
}
