"use client";

// Inbox → answer a comment from here: write a reply (or start from a saved
// reply or an AI suggestion), edit it, and Send. The Companion holding the
// account posts it under the comment, once.
import { AlertTriangle, Check, ExternalLink, Loader2, RefreshCw, Send, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { suggestCompanionReplies } from "@platform/social-seo/companion-ai";
import { savedWritingDetails } from "@platform/social-seo/ai-writer";

const LIMITS = { x: 280, instagram: 2200, facebook: 8000, youtube: 10000, linkedin: 1250 };
const AI_NAMES = { chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini" };
const when = (value) => (value ? new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");

function ReplyStatus({ item }) {
  const { reply } = item;
  if (reply.status === "sending") {
    return <p className="sm-reply-status busy" role="status"><Loader2 size={14} className="sm-spin" />{reply.message || "Sending…"}</p>;
  }
  if (reply.status === "sent") {
    return (
      <div className="sm-reply-status good" role="status">
        <Check size={14} />
        <span>Replied {when(reply.at)}: “{reply.text}”</span>
        {(reply.url || item.permalink) && <a href={reply.url || item.permalink} target="_blank" rel="noreferrer">View<ExternalLink size={12} /></a>}
      </div>
    );
  }
  if (reply.status === "uncertain") {
    return (
      <div className="sm-reply-status warn" role="alert">
        <AlertTriangle size={14} />
        <span>The reply may already be posted, but {item.platformLabel} didn&apos;t confirm it. Check the comment before sending again.</span>
        {item.permalink && <a href={item.permalink} target="_blank" rel="noreferrer">Check<ExternalLink size={12} /></a>}
      </div>
    );
  }
  if (reply.status === "failed") {
    return <p className="sm-reply-status bad" role="alert"><AlertTriangle size={14} />Not sent: {reply.message}</p>;
  }
  return null;
}

/**
 * @param {{ item: any, savedReplies: { id: string, title: string, body: string }[], busy: boolean,
 *   onSend: (text: string, confirmAgain: boolean) => Promise<boolean> }} props
 */
export default function InboxReplyBox({ item, savedReplies, busy, onSend }) {
  const { reply } = item;
  const [text, setText] = useState(["sending", "failed", "uncertain"].includes(reply.status) ? reply.text : "");
  const [ideas, setIdeas] = useState(null); // null | { state: "asking" } | { state: "done", provider, suggestions } | { state: "failed", message }
  useEffect(() => { setIdeas(null); }, [item.id]);

  const limit = LIMITS[item.platform] || 2000;
  const sending = reply.status === "sending";
  const tooLong = text.trim().length > limit;
  const canSend = reply.ready && !sending && !busy && text.trim().length > 0 && !tooLong;

  async function suggest() {
    setIdeas({ state: "asking" });
    try {
      const brand = savedWritingDetails();
      const answer = await suggestCompanionReplies({
        platform: item.platform,
        comment: item.body.slice(0, 4000),
        authorName: item.authorName.slice(0, 200),
        postText: /^(comment|reply) (on|to) your/i.test(item.contextText) ? undefined : item.contextText.slice(0, 4000),
        brandName: brand.brandName.slice(0, 80) || undefined,
        businessDetails: brand.businessDetails.slice(0, 400) || undefined,
        examples: savedReplies.map((saved) => saved.body).slice(0, 5),
        count: 3,
      });
      setIdeas({ state: "done", provider: answer.provider, suggestions: answer.suggestions || [] });
    } catch (error) {
      const message = /fetch|network|abort/i.test(String(error?.message || error))
        ? "Open the Companion on this computer and connect ChatGPT, Claude or Gemini to get suggestions."
        : String(error?.message || "The AI couldn't suggest replies. Try again.");
      setIdeas({ state: "failed", message });
    }
  }

  async function send() {
    const again = reply.status === "uncertain";
    if (again && !window.confirm(`The last reply may already be on ${item.platformLabel}. Send this one anyway?`)) return;
    if (await onSend(text.trim(), again)) setIdeas(null);
  }

  return (
    <section className="sm-reply" aria-label="Reply">
      <ReplyStatus item={item} />

      {!reply.ready ? (
        <p className="sm-reply-off">{reply.reason} You can still answer on {item.platformLabel}.</p>
      ) : reply.status !== "sent" && (
        <>
          <label className="sm-reply-label" htmlFor={`reply-${item.id}`}>
            Reply as <b>{reply.accountName}</b>
            {!reply.online && <span> · its Companion is offline, the reply goes out when it&apos;s back</span>}
          </label>
          <textarea id={`reply-${item.id}`} className="sm-reply-text" rows={3} value={text} disabled={sending}
            placeholder={`Write a reply to ${item.authorName}…`} onChange={(event) => setText(event.target.value)} />

          {ideas?.state === "asking" && <p className="sm-reply-ideas-note"><Loader2 size={13} className="sm-spin" />Your AI app is writing suggestions… this can take up to a minute.</p>}
          {ideas?.state === "failed" && <p className="sm-reply-ideas-note bad">{ideas.message}</p>}
          {ideas?.state === "done" && (
            <div className="sm-reply-ideas" aria-label="Suggested replies">
              <small>Suggested by {AI_NAMES[ideas.provider] || "AI"}. Pick one, then edit it if you like.</small>
              {ideas.suggestions.map((suggestion) => (
                <button type="button" key={suggestion} className="sm-reply-idea" aria-pressed={text === suggestion} onClick={() => setText(suggestion)}>{suggestion}</button>
              ))}
            </div>
          )}

          <div className="sm-reply-bar">
            <button type="button" className="sm-secondary" disabled={ideas?.state === "asking" || sending} onClick={() => void suggest()}>
              {ideas?.state === "asking" ? <Loader2 size={15} className="sm-spin" /> : ideas?.state === "done" ? <RefreshCw size={15} /> : <Sparkles size={15} />}
              {ideas?.state === "done" ? "More suggestions" : "Suggest with AI"}
            </button>
            {savedReplies.length > 0 && (
              <label className="sm-select-inline">Saved reply
                <select value="" disabled={sending} onChange={(event) => { const saved = savedReplies.find((entry) => entry.id === event.target.value); if (saved) setText(saved.body); }}>
                  <option value="">Choose…</option>
                  {savedReplies.map((saved) => <option key={saved.id} value={saved.id}>{saved.title}</option>)}
                </select>
              </label>
            )}
            <span className={`sm-reply-count ${tooLong ? "bad" : ""}`}>{text.trim().length}/{limit}</span>
            <button type="button" className="sm-primary sm-reply-send" disabled={!canSend} onClick={() => void send()}>
              {sending ? <Loader2 size={15} className="sm-spin" /> : <Send size={15} />}{reply.status === "failed" || reply.status === "uncertain" ? "Send again" : "Send reply"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
