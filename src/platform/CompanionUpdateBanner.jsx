"use client";

import Link from "next/link";
import { AlertTriangle, Download, Loader2, RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import styles from "./companion-bridge.module.css";

const DISMISSED_KEY = "agenticthat-companion-update-dismissed";
const ACCOUNTS_URL = "/config-manager?service=publishing";

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function UpdateBanner({ status, onDismiss }) {
  const { outdated, latestVersion } = status;
  const major = outdated.some((device) => device.behind === "major");
  const title = outdated.length === 1
    ? `Update your Companion${/^workspace companion$/i.test(outdated[0].label) ? "" : ` on ${outdated[0].label}`} (version ${outdated[0].version})`
    : `Update ${plural(outdated.length, "Companion")} (versions ${[...new Set(outdated.map((device) => device.version))].join(", ")})`;
  return (
    <aside className={styles.banner} role="status">
      <span className={styles.bannerIcon}><RefreshCw size={20} /></span>
      <span className={styles.bannerCopy}>
        <strong>{title}</strong>
        <small>
          Companion {latestVersion} is out{major ? " with fixes for posting, Open post links and the inbox" : " with the latest fixes"}.
          {" "}Download it on {outdated.length === 1 ? "that computer" : "each of those computers"} and install it over the old one; accounts and sign-ins stay.
        </small>
      </span>
      <Link className={styles.bannerAction} href={status.downloadUrl || "/companion/download"}>
        <Download size={16} />Download {latestVersion}
      </Link>
      <button aria-label="Hide until the next update" className={styles.bannerDismiss} onClick={onDismiss} type="button">
        <X size={16} />
      </button>
    </aside>
  );
}

// One account whose daily check found a problem: what failed and what to do.
function ProblemBanner({ problem, onCheckAgain }) {
  const [state, setState] = useState("");
  const who = `${problem.platformLabel}${problem.account ? ` · ${problem.account}` : ""}`;
  const checkAgain = async () => {
    setState("busy");
    const ok = await onCheckAgain(problem.accountId);
    setState(ok ? "queued" : "");
  };
  return (
    <aside className={`${styles.banner} ${styles.bannerProblem}`} role="alert">
      <span className={styles.bannerIcon}><AlertTriangle size={20} /></span>
      <span className={styles.bannerCopy}>
        <strong>{problem.step === "signed_in" ? `${who} is signed out` : `${who}: posting may fail`}</strong>
        <small>
          {problem.step === "signed_in"
            ? "Today's check couldn't sign in with the saved session. Sign in to this account again in the Companion (Accounts → Login), then check again."
            : `Today's check couldn't open the post window, so posts to this account may fail. ${problem.message}`}
        </small>
      </span>
      {state === "queued"
        ? <span className={styles.bannerNote}>Checking within a few minutes…</span>
        : (
          <button type="button" className={styles.bannerAction} disabled={state === "busy"} onClick={() => void checkAgain()}>
            {state === "busy" ? <Loader2 size={16} className={styles.spin} /> : <RefreshCw size={16} />}Check again
          </button>
        )}
      <Link className={styles.bannerLink} href={ACCOUNTS_URL}>Accounts</Link>
    </aside>
  );
}

/**
 * Banners for the company's Companions on every page:
 * - a Companion behind the newest release (QA builds can't update themselves),
 *   dismissed for this browser session per newest version;
 * - an account whose daily check (sign in, open the post window, post
 *   nothing) failed, with "Check again" once it's fixed.
 */
export default function CompanionUpdateBanner() {
  const [status, setStatus] = useState(null);
  const [dismissed, setDismissed] = useState("");

  useEffect(() => {
    let active = true;
    try { setDismissed(window.sessionStorage.getItem(DISMISSED_KEY) || ""); } catch { /* optional */ }
    fetch("/api/companion-updates").then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (active && (data?.outdated?.length || data?.accountProblems?.length)) setStatus(data); }).catch(() => {});
    return () => { active = false; };
  }, []);

  if (!status) return null;
  const showUpdate = status.outdated?.length > 0 && dismissed !== status.latestVersion;
  const problems = (status.accountProblems || []).slice(0, 3);
  if (!showUpdate && !problems.length) return null;

  const dismiss = () => {
    setDismissed(status.latestVersion);
    try { window.sessionStorage.setItem(DISMISSED_KEY, status.latestVersion); } catch { /* optional */ }
  };
  const checkAgain = async (accountId) => {
    const response = await fetch("/api/companion-updates", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId }),
    }).catch(() => null);
    return Boolean(response?.ok);
  };

  return (
    <div className={`${styles.bannerSlot} ${styles.bannerStack}`}>
      {problems.map((problem) => <ProblemBanner key={problem.accountId} problem={problem} onCheckAgain={checkAgain} />)}
      {showUpdate && <UpdateBanner status={status} onDismiss={dismiss} />}
    </div>
  );
}
