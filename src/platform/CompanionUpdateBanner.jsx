"use client";

import Link from "next/link";
import { AlertTriangle, ChevronDown, Download, Loader2, RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import styles from "./companion-bridge.module.css";

const UPDATE_DISMISSED_KEY = "agenticthat-companion-update-dismissed";
const PROBLEMS_DISMISSED_KEY = "agenticthat-account-problems-dismissed";
const ACCOUNTS_URL = "/config-manager?service=publishing";

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function readStored(storage, key) {
  try { return window[storage].getItem(key) || ""; } catch { return ""; }
}

function writeStored(storage, key, value) {
  try { window[storage].setItem(key, value); } catch { /* optional */ }
}

// Hiding the account notice lasts until the set of problems changes (a new
// account fails, or a fixed one drops off), so a new problem still shows.
function problemsKey(problems) {
  return problems.map((problem) => `${problem.accountId}:${problem.step}`).sort().join("|");
}

function UpdateLine({ status, onDismiss }) {
  const { outdated, latestVersion } = status;
  const versions = [...new Set(outdated.map((device) => device.version))].join(", ");
  return (
    <aside className={styles.notice} role="status">
      <RefreshCw size={15} className={styles.noticeIcon} />
      <span className={styles.noticeText}>
        <strong>Companion {latestVersion} is out.</strong>{" "}
        {outdated.length === 1 ? "One computer is" : `${plural(outdated.length, "computer")} are`} on {versions}; install the new one over it, sign-ins stay.
      </span>
      <Link className={styles.noticeAction} href={status.downloadUrl || "/companion/download"}>
        <Download size={14} />Download
      </Link>
      <button aria-label="Hide until the next update" className={styles.noticeDismiss} onClick={onDismiss} type="button">
        <X size={14} />
      </button>
    </aside>
  );
}

function ProblemRow({ problem, onCheckAgain }) {
  const [state, setState] = useState("");
  const checkAgain = async () => {
    setState("busy");
    setState((await onCheckAgain(problem.accountId)) ? "queued" : "");
  };
  return (
    <li className={styles.problemRow}>
      <span className={styles.problemName}>{problem.platformLabel}{problem.account ? ` · ${problem.account}` : ""}</span>
      <span className={styles.problemWhy}>
        {problem.step === "signed_in" ? "Signed out: sign in again in the Companion" : "The post window didn't open"}
      </span>
      {state === "queued"
        ? <span className={styles.problemNote}>Checking…</span>
        : (
          <button type="button" className={styles.problemAction} disabled={state === "busy"} onClick={() => void checkAgain()}>
            {state === "busy" ? <Loader2 size={13} className={styles.spin} /> : <RefreshCw size={13} />}Check again
          </button>
        )}
    </li>
  );
}

function ProblemsLine({ problems, onCheckAgain, onDismiss }) {
  const [open, setOpen] = useState(false);
  const signedOut = problems.filter((problem) => problem.step === "signed_in").length;
  const summary = signedOut === problems.length
    ? `${plural(problems.length, "account")} ${problems.length === 1 ? "is" : "are"} signed out`
    : `${plural(problems.length, "account")} need${problems.length === 1 ? "s" : ""} attention`;
  return (
    <aside className={`${styles.notice} ${styles.noticeProblem}`} role="status">
      <div className={styles.noticeHead}>
        <AlertTriangle size={15} className={styles.noticeIcon} />
        <button type="button" className={styles.noticeToggle} aria-expanded={open} onClick={() => setOpen(!open)}>
          <strong>{summary}</strong>
          <span className={styles.noticeHint}>Today&apos;s account check</span>
          <ChevronDown size={14} className={open ? styles.chevronOpen : undefined} />
        </button>
        <Link className={styles.noticeLink} href={ACCOUNTS_URL}>Accounts</Link>
        <button aria-label="Hide" className={styles.noticeDismiss} onClick={onDismiss} type="button">
          <X size={14} />
        </button>
      </div>
      {open && (
        <ul className={styles.problemList}>
          {problems.map((problem) => <ProblemRow key={problem.accountId} problem={problem} onCheckAgain={onCheckAgain} />)}
        </ul>
      )}
    </aside>
  );
}

/**
 * One slim line per kind of notice, on every page:
 * - accounts whose daily check (sign in, open the post window, post nothing)
 *   failed, collapsed into a count that opens a short list;
 * - Companions behind the newest release (QA builds can't update themselves).
 * Both can be hidden; they come back only when something new happens.
 */
export default function CompanionUpdateBanner() {
  const [status, setStatus] = useState(null);
  const [hiddenUpdate, setHiddenUpdate] = useState("");
  const [hiddenProblems, setHiddenProblems] = useState("");

  useEffect(() => {
    let active = true;
    setHiddenUpdate(readStored("sessionStorage", UPDATE_DISMISSED_KEY));
    setHiddenProblems(readStored("localStorage", PROBLEMS_DISMISSED_KEY));
    fetch("/api/companion-updates").then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (active && (data?.outdated?.length || data?.accountProblems?.length)) setStatus(data); }).catch(() => {});
    return () => { active = false; };
  }, []);

  if (!status) return null;
  const problems = status.accountProblems || [];
  const showUpdate = status.outdated?.length > 0 && hiddenUpdate !== status.latestVersion;
  const showProblems = problems.length > 0 && hiddenProblems !== problemsKey(problems);
  if (!showUpdate && !showProblems) return null;

  const hideUpdate = () => {
    setHiddenUpdate(status.latestVersion);
    writeStored("sessionStorage", UPDATE_DISMISSED_KEY, status.latestVersion);
  };
  const hideProblems = () => {
    const key = problemsKey(problems);
    setHiddenProblems(key);
    writeStored("localStorage", PROBLEMS_DISMISSED_KEY, key);
  };
  const checkAgain = async (accountId) => {
    const response = await fetch("/api/companion-updates", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId }),
    }).catch(() => null);
    return Boolean(response?.ok);
  };

  return (
    <div className={`${styles.bannerSlot} ${styles.noticeStack}`}>
      {showProblems && <ProblemsLine problems={problems} onCheckAgain={checkAgain} onDismiss={hideProblems} />}
      {showUpdate && <UpdateLine status={status} onDismiss={hideUpdate} />}
    </div>
  );
}
