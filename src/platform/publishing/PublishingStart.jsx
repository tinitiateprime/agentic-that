import { ArrowRight, Download, Link2, Upload } from "lucide-react";
import GoogleSheetsLogo from "../sheets/GoogleSheetsLogo";
import styles from "./publishing-start.module.css";

const APPS = [
  ["Instagram", "/instagram-logo.svg"],
  ["Facebook", "/facebook-logo.svg"],
  ["X", "/x-logo.svg"],
  ["LinkedIn", "/linkedin-logo.png"],
  ["YouTube", "/youtube-logo.svg"],
  ["Reddit", "/reddit-logo.svg"],
];

// Publishing → the two ways to post, side by side in the middle of the page.
export default function PublishingStart({ canSetUp }) {
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <p>Publishing</p>
        <h1>How would you like to post?</h1>
        <span>Pick one. You can use both, and every post goes out from your own accounts.</span>
      </header>

      <div className={styles.choices}>
        <a className={styles.choice} href="/publishing/post">
          <span className={styles.icon}><Upload size={30} strokeWidth={2.2} /></span>
          <strong>Upload and post</strong>
          <small>Add a photo or video, write the text or let AI write it, and pick your accounts. Post now or schedule it.</small>
          <span className={styles.apps} aria-label="Instagram, Facebook, X, LinkedIn, YouTube and Reddit">
            {APPS.map(([name, src]) => <img key={name} src={src} alt="" title={name} width={22} height={22} />)}
          </span>
          <em>Start a post <ArrowRight size={16} /></em>
        </a>

        <a className={styles.choice} href="/publishing/sheet">
          <span className={`${styles.icon} ${styles.sheetIcon}`}><GoogleSheetsLogo size={38} /></span>
          <strong>Post from a Google Sheet</strong>
          <small>Plan many posts in one sheet. Pick the app, account and photo from dropdowns, tick Ready, and each one posts on time.</small>
          <span className={styles.sheetHint}>Best for a week or a month of posts</span>
          <em>Open Google Sheet <ArrowRight size={16} /></em>
        </a>
      </div>

      {canSetUp && (
        <aside className={styles.setup} aria-label="Before your first post">
          <span>Before your first post:</span>
          <a href="/companion/download"><Download size={15} /> 1. Install the Companion</a>
          <a href="/config-manager?service=publishing"><Link2 size={15} /> 2. Connect your accounts</a>
        </aside>
      )}
    </div>
  );
}
