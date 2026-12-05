"use client";

// Publishing → Google Sheet. Three steps the first time (connect Google, make
// the sheet, fill it), then one page that says what the last check did and
// what needs fixing. Checks run on opening this page, on Check now, and every
// few minutes while the desktop helper is on.

import { AlertTriangle, CheckCircle2, ExternalLink, FileSpreadsheet, FolderOpen, ImagePlus, Loader2, RefreshCw, Upload, Unplug } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { uploadStagedMedia } from "../personas/persona-upload";
import styles from "./sheet.module.css";

const API = "/api/publishing-sheet";

async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, { credentials: "same-origin", cache: "no-store", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error || "Something went wrong. Please try again.");
  return data;
}

function ago(value) {
  if (!value) return "never";
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return new Date(value).toLocaleString();
}

const GOOGLE_NOTES = {
  connected: { tone: "good", text: "Google is connected." },
  denied: { tone: "warn", text: "Google wasn't connected: the permission was declined." },
  expired: { tone: "warn", text: "That sign-in took too long. Please connect Google again." },
  failed: { tone: "bad", text: "Google couldn't be connected. Please try again." },
};

/** Sends a file into the sheet's Media folder in Google Drive, straight from the browser. */
async function uploadToDrive({ token, mediaFolderId }, file, onProgress) {
  const start = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": file.type || "application/octet-stream",
      "x-upload-content-length": String(file.size),
    },
    body: JSON.stringify({ name: file.name, parents: [mediaFolderId] }),
  });
  const location = start.headers.get("location");
  if (!start.ok || !location) throw new Error(`Google Drive didn't accept ${file.name}.`);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", location, true);
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100)); };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(`${file.name} didn't finish uploading (${xhr.status}).`));
        return;
      }
      try { resolve(JSON.parse(xhr.responseText || "{}").id || ""); } catch { resolve(""); }
    };
    xhr.onerror = () => reject(new Error(`The connection dropped while uploading ${file.name}.`));
    xhr.send(file);
  });
}

let pickerReady = null;
function loadPicker() {
  pickerReady ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://apis.google.com/js/api.js";
    script.async = true;
    script.onload = () => window.gapi.load("picker", { callback: resolve, onerror: reject });
    script.onerror = () => reject(new Error("Google's file picker couldn't load."));
    document.head.appendChild(script);
  }).catch((error) => {
    pickerReady = null;
    throw error;
  });
  return pickerReady;
}

/**
 * Google's own file picker on the company's AgenticThat folder (Media, and
 * Team → each person's folder): the files picked there become visible to AgenticThat.
 */
async function allowFiles({ token, mediaFolderId, folderId, picker }, onPicked) {
  await loadPicker();
  const { google } = window;
  const view = new google.picker.DocsView(google.picker.ViewId.DOCS)
    .setParent(folderId || mediaFolderId)
    .setIncludeFolders(true)
    .setMimeTypes("image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm");
  new google.picker.PickerBuilder()
    .addView(view)
    .enableFeature(google.picker.Feature.MULTISELECT_ENABLED)
    .setOAuthToken(token)
    .setDeveloperKey(picker.apiKey)
    .setAppId(picker.appId)
    .setOrigin(window.location.origin)
    .setTitle("Select the photos and videos to allow")
    .setCallback((data) => {
      if (data[google.picker.Response.ACTION] === google.picker.Action.PICKED) onPicked((data[google.picker.Response.DOCUMENTS] || []).length);
    })
    .build()
    .setVisible(true);
}

function Counts({ counts }) {
  const items = [
    ["Scheduled", counts.scheduled, ""],
    ["Posted", counts.posted, styles.good],
    ["Needs fixing", counts.problems + counts.failed, counts.problems + counts.failed ? styles.bad : ""],
    ["Drafts", counts.drafts, ""],
  ];
  if (counts.waiting) items.push(["Waiting", counts.waiting, styles.warn]);
  return (
    <div className={styles.counts}>
      {items.map(([label, value, tone]) => (
        <div key={label} className={`${styles.count} ${tone}`}><strong>{value}</strong><span>{label}</span></div>
      ))}
    </div>
  );
}

/** Google's sign-in can't open in a frame: the whole window goes, saying which address to come back to. */
function connectGoogle(event) {
  event.preventDefault();
  window.top.location.href = `${API}/connect?site=${encodeURIComponent(window.location.origin)}`;
}

export default function SheetWorkspace({ canEdit }) {
  const [overview, setFullOverview] = useState(null);
  // A sheet check's answer has no Drive accounts: keep the ones already shown,
  // so the "Your Google account" box doesn't vanish while someone types.
  const setOverview = useCallback((next) => {
    setFullOverview((previous) => (next && previous && !("myDrive" in next)
      ? { ...next, myDrive: previous.myDrive, driveTeam: previous.driveTeam }
      : next));
  }, []);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState(null);
  const [upload, setUpload] = useState(null);
  const fileInput = useRef(null);
  const excelInput = useRef(null);
  const quickChecks = useRef(0);

  const check = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setBusy("check");
    try {
      setOverview(await request("/check", { method: "POST" }));
      setError("");
    } catch (failure) {
      if (!quiet) setError(failure.message);
    } finally {
      if (!quiet) setBusy("");
    }
  }, [setOverview]);

  // Opening the page shows the saved state at once, then checks the sheet.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const google = params.get("google");
    if (GOOGLE_NOTES[google]) setNote(GOOGLE_NOTES[google]);
    if (google) window.history.replaceState(null, "", window.location.pathname);
    request("").then((data) => {
      setOverview(data);
      if (data.google && data.sheet) check({ quiet: true });
    }).catch((failure) => setError(failure.message));
  }, [check]);

  // While media is being copied from Drive, check again soon; otherwise refresh now and then.
  const mediaWaiting = overview?.lastCheck?.mediaWaiting || 0;
  useEffect(() => {
    if (!overview?.sheet) return undefined;
    if (!mediaWaiting) quickChecks.current = 0;
    const quick = mediaWaiting && quickChecks.current < 30;
    const timer = setTimeout(() => {
      if (quick) {
        quickChecks.current += 1;
        check({ quiet: true });
      } else {
        request("").then(setOverview).catch(() => undefined);
      }
    }, quick ? 6000 : 30000);
    return () => clearTimeout(timer);
  }, [overview, mediaWaiting, check]);

  async function run(name, step) {
    setBusy(name);
    setError("");
    setNote(null);
    try {
      await step();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy("");
    }
  }

  const makeSheet = () => run("create", async () => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    setOverview(await request("/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ timeZone, language: navigator.language }) }));
    setNote({ tone: "good", text: "Your posting sheet is ready in Google Drive. Open it and add your first post." });
  });

  const disconnect = () => {
    if (!window.confirm("Disconnect Google? AgenticThat stops reading the sheet. Posts already scheduled stay scheduled in Publishing, and the sheet stays in your Drive.")) return;
    run("disconnect", async () => setOverview(await request("", { method: "DELETE" })));
  };

  const addMedia = (files) => run("upload", async () => {
    const list = [...(files || [])];
    if (!list.length) return;
    const access = await request("/access");
    for (const [index, file] of list.entries()) {
      // Into the Media folder in Drive and, side by side, into AgenticThat's storage: ready to post at once.
      const progress = { drive: 0, store: 0 };
      const show = () => setUpload({ name: file.name, index: index + 1, total: list.length, percent: Math.round((progress.drive + progress.store) / 2) });
      show();
      const [driveFileId, stagedId] = await Promise.all([
        uploadToDrive(access, file, (percent) => { progress.drive = percent; show(); }),
        uploadStagedMedia(`${API}/uploads`, file, (percent) => { progress.store = percent; show(); }).catch(() => ""),
      ]);
      // If the second copy didn't make it, the next check copies the file from Drive instead.
      if (driveFileId && stagedId) {
        await request(`/uploads/${encodeURIComponent(stagedId)}/finish`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ driveFileId }),
        }).catch(() => undefined);
      }
    }
    setUpload(null);
    setNote({ tone: "good", text: `${list.length === 1 ? `${list[0].name} is` : `${list.length} files are`} in the Media folder. Write ${list.length === 1 ? "its name" : "their names"} in the Media column.` });
    await check({ quiet: true });
  }).finally(() => {
    setUpload(null);
    if (fileInput.current) fileInput.current.value = "";
  });

  const pick = () => run("picker", async () => {
    const access = await request("/access");
    if (!access.picker) throw new Error("Google's file picker isn't set up for AgenticThat yet. Upload the files here instead.");
    await allowFiles(access, (count) => {
      setNote({ tone: "good", text: `${count} file${count === 1 ? "" : "s"} allowed. Checking the sheet…` });
      check({ quiet: true });
    });
  });

  const importExcel = (file) => run("import", async () => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    const data = await request("/import", { method: "POST", body: form });
    setOverview(data);
    setNote({ tone: "good", text: `${data.added} post${data.added === 1 ? "" : "s"} added to the sheet. Check each one, then tick Ready.` });
  }).finally(() => { if (excelInput.current) excelInput.current.value = ""; });

  if (!overview) {
    return (
      <div className={styles.shell}>
        {error ? <p className={styles.errorBox}>{error}</p> : <p className={styles.loading}><Loader2 className={styles.spin} size={18} /> Loading…</p>}
      </div>
    );
  }

  const { google, sheet, lastCheck } = overview;
  const step = !google ? 1 : !sheet ? 2 : 3;

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <p>Publishing</p>
        <h1>Post from a Google Sheet</h1>
        <span>Plan your posts in a Google Sheet: date, time, app, account, text and a photo or video. Tick Ready and AgenticThat schedules the post on that account, then writes its status and link back into the sheet.</span>
      </header>

      {note && <p className={`${styles.note} ${styles[note.tone]}`}>{note.tone === "good" ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />} {note.text}</p>}
      {error && <p className={styles.errorBox}><AlertTriangle size={16} /> {error}</p>}

      {!overview.configured && (
        <section className={styles.card}>
          <h2>Google isn't set up for AgenticThat yet</h2>
          <p className={styles.muted}>An administrator needs to add the Google sign-in settings before sheets can be connected.</p>
        </section>
      )}

      {overview.configured && step < 3 && (
        <section className={styles.card}>
          <ol className={styles.steps}>
            <li className={step === 1 ? styles.current : styles.done}>
              <div>
                <strong>Connect Google</strong>
                <small>{google ? `Connected as ${google.email}` : "AgenticThat only sees the sheet and folder it makes for you, and files you allow. Never the rest of your Drive."}</small>
              </div>
              {step === 1 && (canEdit
                ? <a className={styles.primary} href={`${API}/connect`} target="_top" onClick={connectGoogle}><FileSpreadsheet size={16} /> Connect Google</a>
                : <small className={styles.muted}>Ask someone who can schedule posts to connect it.</small>)}
            </li>
            <li className={step === 2 ? styles.current : ""}>
              <div>
                <strong>Make my posting sheet</strong>
                <small>A sheet with the right columns and dropdowns of your accounts, and a Media folder beside it. Times are in your time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</small>
              </div>
              {step === 2 && canEdit && (
                <button type="button" className={styles.primary} onClick={makeSheet} disabled={Boolean(busy)}>
                  {busy === "create" ? <Loader2 className={styles.spin} size={16} /> : <FileSpreadsheet size={16} />} Make my posting sheet
                </button>
              )}
            </li>
            <li>
              <div>
                <strong>Fill it and tick Ready</strong>
                <small>One row a post. AgenticThat schedules each Ready row and fills in Status and Post link.</small>
              </div>
            </li>
          </ol>
          {google && canEdit && <button type="button" className={styles.ghost} onClick={disconnect} disabled={Boolean(busy)}><Unplug size={15} /> Disconnect Google</button>}
        </section>
      )}

      {step === 3 && (
        <>
          {google.problem && (
            <p className={`${styles.note} ${styles.bad}`}>
              <AlertTriangle size={16} /> {google.problem}
              {canEdit && <a className={styles.secondary} href={`${API}/connect`} target="_top" onClick={connectGoogle}>Connect Google again</a>}
            </p>
          )}
          <section className={styles.card}>
            <div className={styles.sheetHead}>
              <div>
                <h2><FileSpreadsheet size={20} /> {sheet.title}</h2>
                <small>
                  {overview.checking || busy === "check" ? "Checking now…" : `Checked ${ago(lastCheck?.at)}`}
                  {" · "}{overview.live ? "updates as soon as the sheet changes" : `checks every ${overview.autoCheckMinutes === 1 ? "minute" : `${overview.autoCheckMinutes} minutes`} while the desktop helper is on`} · times in {lastCheck?.timeZone || sheet.timeZone}
                </small>
              </div>
              <div className={styles.actions}>
                <a className={styles.primary} href={sheet.url} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Open sheet</a>
                {overview.myDrive?.mine && <a className={styles.secondary} href={overview.myDrive.mine} target="_blank" rel="noreferrer"><FolderOpen size={16} /> My folder</a>}
                {overview.myDrive?.company && <a className={styles.secondary} href={overview.myDrive.company} target="_blank" rel="noreferrer"><FolderOpen size={16} /> Company folder</a>}
                <a className={styles.secondary} href={sheet.mediaFolderUrl} target="_blank" rel="noreferrer"><FolderOpen size={16} /> Media folder</a>
                <button type="button" className={styles.secondary} onClick={() => check()} disabled={Boolean(busy) || overview.checking}>
                  <RefreshCw size={16} className={busy === "check" ? styles.spin : ""} /> Check now
                </button>
              </div>
            </div>

            <DriveAccess
              overview={overview}
              busy={busy}
              onSave={(email, userId) => run("drive", async () => {
                setOverview(await request("/drive-email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, userId }) }));
              })}
            />
            {lastCheck?.ok === false && <p className={`${styles.note} ${styles.bad}`}><AlertTriangle size={16} /> {lastCheck.error}</p>}
            {lastCheck?.warning && <p className={`${styles.note} ${styles.warn}`}><AlertTriangle size={16} /> {lastCheck.warning}</p>}
            {lastCheck?.counts ? <Counts counts={lastCheck.counts} /> : <p className={styles.muted}>No posts yet. Open the sheet, add a row and tick Ready.</p>}
            {lastCheck?.changes && (lastCheck.changes.scheduled + lastCheck.changes.changed + lastCheck.changes.cancelled > 0) && (
              <p className={styles.muted}>
                Last check: {[
                  lastCheck.changes.scheduled && `${lastCheck.changes.scheduled} scheduled`,
                  lastCheck.changes.changed && `${lastCheck.changes.changed} changed`,
                  lastCheck.changes.cancelled && `${lastCheck.changes.cancelled} cancelled`,
                ].filter(Boolean).join(", ")}.
              </p>
            )}
            {mediaWaiting > 0 && <p className={`${styles.note} ${styles.warn}`}><Loader2 className={styles.spin} size={16} /> Copying {mediaWaiting} photo{mediaWaiting === 1 ? "" : "s"} or video{mediaWaiting === 1 ? "" : "s"} from Drive. Big videos take a few checks.</p>}

            {lastCheck?.problems?.length > 0 && (
              <div className={styles.problems}>
                <h3>Needs fixing in the sheet</h3>
                <ul>
                  {lastCheck.problems.map((problem) => (
                    <li key={`${problem.row}-${problem.message}`}><span>Row {problem.row}</span>{problem.message.replace(/^Problem:\s*/, "")}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <div className={styles.grid}>
            <section className={styles.card}>
              <h2><ImagePlus size={18} /> Photos and videos</h2>
              <p className={styles.muted}>Put each file in the Media folder or in My folder and write its full name (like <code>menu.jpg</code>) in the row's Media column, or pick it from the Media dropdown.</p>
              {canEdit && (
                <div className={styles.actions}>
                  <button type="button" className={styles.secondary} onClick={() => fileInput.current?.click()} disabled={Boolean(busy)}>
                    {busy === "upload" ? <Loader2 className={styles.spin} size={16} /> : <Upload size={16} />} Upload to the Media folder
                  </button>
                  {overview.picker && (
                    <button type="button" className={styles.secondary} onClick={pick} disabled={Boolean(busy)}>
                      <CheckCircle2 size={16} /> Allow new files
                    </button>
                  )}
                  <input ref={fileInput} type="file" hidden multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm" onChange={(event) => addMedia(event.target.files)} />
                </div>
              )}
              {upload && <p className={styles.muted}>Uploading {upload.name} ({upload.index} of {upload.total})… {upload.percent}%</p>}
              <small className={styles.muted}>
                {overview.picker
                  ? "Added files in Google Drive yourself (in My folder or the Media folder, from your phone, say)? Press Allow new files once and select them, so AgenticThat can open them."
                  : "Files uploaded here go straight into the Media folder in your Drive."}
              </small>
            </section>

            <section className={styles.card}>
              <h2><FileSpreadsheet size={18} /> Already have an Excel plan?</h2>
              <p className={styles.muted}>Bring its posts into the sheet. Columns are matched by their headings (Date, Time, App, Account, Caption…). The rows arrive unticked: check them, then tick Ready.</p>
              {canEdit && (
                <div className={styles.actions}>
                  <button type="button" className={styles.secondary} onClick={() => excelInput.current?.click()} disabled={Boolean(busy)}>
                    {busy === "import" ? <Loader2 className={styles.spin} size={16} /> : <Upload size={16} />} Add posts from Excel or CSV
                  </button>
                  <input ref={excelInput} type="file" hidden accept=".xlsx,.csv" onChange={(event) => importExcel(event.target.files?.[0])} />
                </div>
              )}
            </section>
          </div>

          <section className={styles.card}>
            <h2>How the sheet works</h2>
            <ul className={styles.how}>
              <li><strong>One row, one post.</strong> Date (double-click for a calendar), Time, App and Account (dropdowns), Post text. Empty Date and Time posts as soon as possible.</li>
              <li><strong>Media</strong> is one photo or video: pick it from the dropdown of the Media folder's files. Instagram and YouTube need one. YouTube videos and Reddit posts use Title.</li>
              <li><strong>Kind</strong> (Brand, Niche or Personal) is optional and sorts the post on the Personas content calendar.</li>
              <li><strong>Ready</strong> schedules the row. Untick it, or delete the row, to cancel. Edit the row to change the post.</li>
              <li><strong>Status and Post link</strong> are filled in by AgenticThat: Scheduled, Posted ✓, Failed or Problem, with what to fix. The row turns yellow (waiting), blue (scheduled), green (posted) or red (needs fixing).</li>
              <li>Posting needs the desktop helper running on a computer, as with every scheduled post.</li>
            </ul>
            <div className={styles.footer}>
              <small className={styles.muted}>Google: {google.email}</small>
              {canEdit && <button type="button" className={styles.ghost} onClick={disconnect} disabled={Boolean(busy)}><Unplug size={15} /> Disconnect Google</button>}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

const ACCESS_TEXT = {
  shared: "In: open the folders and the sheet signed in to Google with this account.",
  owner: "This is the Google account the company's Drive belongs to.",
  no_google: "This email isn't a Google account. Enter a Google account (Gmail is fine), or make one with this email at accounts.google.com/signup.",
  waiting: "Being shared now. Reload in a moment.",
};

/** One Google account email, with a Save button. */
function DriveEmailForm({ value, busy, onSave, label }) {
  const [email, setEmail] = useState(value || "");
  useEffect(() => { setEmail(value || ""); }, [value]);
  return (
    <form className={styles.actions} style={{ alignItems: "center" }} onSubmit={(event) => { event.preventDefault(); if (email.trim()) onSave(email.trim()); }}>
      <input
        type="email"
        aria-label={label}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        placeholder="name@gmail.com"
        style={{ minWidth: 240, padding: "8px 10px", border: "1px solid #d2d7e0", borderRadius: 10 }}
      />
      <button type="submit" className={email.trim() && email.trim().toLowerCase() !== value ? styles.primary : styles.secondary} disabled={Boolean(busy) || !email.trim() || email.trim().toLowerCase() === value}>
        {busy === "drive" ? <Loader2 className={styles.spin} size={16} /> : null} Save
      </button>
      {email.trim() && email.trim().toLowerCase() !== value && busy !== "drive" && <small>Not saved yet: press Save to give this account access.</small>}
    </form>
  );
}

/**
 * Who gets into the company's AgenticThat folder in Google Drive: each
 * member's own Google account, and nobody else.
 */
function DriveAccess({ overview, busy, onSave }) {
  const sharing = overview.sharing;
  const mine = overview.myDrive;
  const team = overview.driveTeam;
  return (
    <>
      {sharing?.problem && (
        <p className={`${styles.note} ${styles.bad}`}><AlertTriangle size={16} /> Couldn&rsquo;t update who can open the folder in Google Drive: {sharing.problem} It&rsquo;s tried again each time this page opens.</p>
      )}
      {mine && (
        <div className={`${styles.note} ${mine.access === "shared" || mine.access === "owner" ? "" : styles.warn}`} style={{ display: "grid", gap: 8 }}>
          <strong>Your Google account for Drive</strong>
          <span>Only the Google account you give here opens the sheet, the Media folder and My folder (other people&rsquo;s folders stay theirs). Use any Google login (Gmail is fine).</span>
          <DriveEmailForm value={mine.email} busy={busy} label="Your Google account for Drive" onSave={(email) => onSave(email)} />
          <small>{mine.email}: {ACCESS_TEXT[mine.access] || ACCESS_TEXT.waiting}</small>
        </div>
      )}
      {Array.isArray(team) && team.length > 0 && (
        <details>
          <summary className={styles.muted} style={{ cursor: "pointer" }}>The team in Google Drive ({team.filter((member) => member.access === "shared" || member.access === "owner").length} of {team.length} in)</summary>
          <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
            {team.map((member) => (
              <div key={member.userId} style={{ display: "grid", gap: 4 }}>
                <span><strong>{member.name}</strong> <small className={styles.muted}>({member.login})</small></span>
                <DriveEmailForm value={member.email} busy={busy} label={`${member.name}'s Google account`} onSave={(email) => onSave(email, member.userId)} />
                <small className={styles.muted}>{ACCESS_TEXT[member.access] || ACCESS_TEXT.waiting}</small>
              </div>
            ))}
          </div>
        </details>
      )}
    </>
  );
}
