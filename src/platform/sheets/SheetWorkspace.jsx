"use client";

// Publishing → Google Sheet. Three steps the first time (connect Google, make
// the sheet, fill it), then one page: the sheet and what its last check did,
// how to add a post, and everything else under More options. Checks run on opening this page, on Check now, and every
// few minutes while the desktop helper is on.

import { AlertTriangle, CheckCircle2, ChevronDown, ExternalLink, FileSpreadsheet, FolderOpen, Loader2, RefreshCw, ShieldCheck, Upload, Unplug } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { uploadStagedMedia } from "../personas/persona-upload";
import GoogleSheetsLogo from "./GoogleSheetsLogo";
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
  const timeZone = lastCheck?.timeZone || sheet?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const mine = overview.myDrive;
  // Someone whose own Google account can't open the sheet yet sees that first.
  const needsDriveAccount = Boolean(mine) && mine.access !== "shared" && mine.access !== "owner";
  const saveDriveEmail = (email, userId) => run("drive", async () => {
    setOverview(await request("/drive-email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, userId }) }));
  });

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <span className={styles.logo}><GoogleSheetsLogo size={40} /></span>
        <div>
          <p>Publishing</p>
          <h1>Post from a Google Sheet</h1>
          <span>Write your posts in a sheet and tick Ready. AgenticThat posts each one on time and writes back how it went.</span>
        </div>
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
          <h2>Set it up once</h2>
          <ol className={styles.stepper}>
            <li className={step === 1 ? styles.current : styles.done}>
              <i>{step > 1 ? <CheckCircle2 size={18} /> : 1}</i>
              <strong>Connect Google</strong>
              <small>{google ? `Connected as ${google.email}` : "Sign in with the Google account your company uses."}</small>
              {step === 1 && (canEdit
                ? <a className={styles.primary} href={`${API}/connect`} target="_top" onClick={connectGoogle}><GoogleSheetsLogo size={18} /> Connect Google</a>
                : <small className={styles.muted}>Ask someone who can schedule posts to connect it.</small>)}
            </li>
            <li className={step === 2 ? styles.current : ""}>
              <i>2</i>
              <strong>Make your posting sheet</strong>
              <small>One click. You get the sheet, with dropdowns of your accounts, and a Media folder for photos and videos.</small>
              {step === 2 && canEdit && (
                <button type="button" className={styles.primary} onClick={makeSheet} disabled={Boolean(busy)}>
                  {busy === "create" ? <Loader2 className={styles.spin} size={16} /> : <FileSpreadsheet size={16} />} Make my posting sheet
                </button>
              )}
            </li>
            <li>
              <i>3</i>
              <strong>Add posts, tick Ready</strong>
              <small>One row is one post. Each Ready row posts at its date and time.</small>
            </li>
          </ol>
          <p className={styles.privacy}><ShieldCheck size={15} /> AgenticThat only sees the sheet and folder it makes for you, and files you allow. Never the rest of your Drive.</p>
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
          {overview.sharing?.problem && (
            <p className={`${styles.note} ${styles.bad}`}><AlertTriangle size={16} /> Couldn&rsquo;t update who can open the folder in Google Drive: {overview.sharing.problem} It&rsquo;s tried again each time this page opens.</p>
          )}
          {needsDriveAccount && (
            <section className={`${styles.card} ${styles.attention}`}>
              <h2>Which Google account do you use?</h2>
              <p className={styles.muted}>Enter it once and the sheet and Media folder open for you. Any Google login works (Gmail is fine).</p>
              <DriveEmailForm value={mine.email} busy={busy} label="Your Google account for Drive" onSave={(email) => saveDriveEmail(email)} />
              {mine.email && <small className={styles.muted}>{mine.email}: {ACCESS_TEXT[mine.access] || ACCESS_TEXT.waiting}</small>}
            </section>
          )}

          <section className={styles.card}>
            <div className={styles.sheetHead}>
              <div>
                <h2><GoogleSheetsLogo size={22} /> {sheet.title}</h2>
                <small>
                  {overview.checking || busy === "check" ? "Checking now…" : `Checked ${ago(lastCheck?.at)}`}
                  {" · "}times in {timeZone}
                </small>
              </div>
              <div className={styles.actions}>
                <a className={styles.primary} href={sheet.url} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Open sheet</a>
                <a className={styles.secondary} href={sheet.mediaFolderUrl} target="_blank" rel="noreferrer"><FolderOpen size={16} /> Media folder</a>
                <button type="button" className={styles.secondary} onClick={() => check()} disabled={Boolean(busy) || overview.checking} title="Check the sheet now">
                  <RefreshCw size={16} className={busy === "check" ? styles.spin : ""} /> Check now
                </button>
              </div>
            </div>

            {lastCheck?.ok === false && <p className={`${styles.note} ${styles.bad}`}><AlertTriangle size={16} /> {lastCheck.error}</p>}
            {lastCheck?.warning && <p className={`${styles.note} ${styles.warn}`}><AlertTriangle size={16} /> {lastCheck.warning}</p>}
            {lastCheck?.counts ? <Counts counts={lastCheck.counts} /> : <p className={styles.muted}>No posts yet. Follow the steps below to add your first one.</p>}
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

          <section className={styles.card}>
            <h2>Add a post in 4 steps</h2>
            <ol className={styles.guide}>
              <li>
                <i>1</i>
                <div>
                  <strong>Add your photo or video</strong>
                  <small>Upload it here, or drop it into the Media folder in Google Drive.</small>
                  {canEdit && (
                    <div className={styles.actions}>
                      <button type="button" className={styles.secondary} onClick={() => fileInput.current?.click()} disabled={Boolean(busy)}>
                        {busy === "upload" ? <Loader2 className={styles.spin} size={16} /> : <Upload size={16} />} Upload photo or video
                      </button>
                      {overview.picker && (
                        <button type="button" className={styles.ghost} onClick={pick} disabled={Boolean(busy)} title="Added files in Drive yourself? Select them once so AgenticThat can open them.">
                          <CheckCircle2 size={15} /> Allow files I added in Drive
                        </button>
                      )}
                      <input ref={fileInput} type="file" hidden multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm" onChange={(event) => addMedia(event.target.files)} />
                    </div>
                  )}
                  {upload && <small className={styles.muted}>Uploading {upload.name} ({upload.index} of {upload.total})… {upload.percent}%</small>}
                </div>
              </li>
              <li>
                <i>2</i>
                <div>
                  <strong>Open the sheet and fill a row</strong>
                  <small>Date, Time and Post text. Leave Date and Time empty to post as soon as possible.</small>
                </div>
              </li>
              <li>
                <i>3</i>
                <div>
                  <strong>Pick from the dropdowns</strong>
                  <small>App, Account, and your photo or video in Media.</small>
                </div>
              </li>
              <li>
                <i>4</i>
                <div>
                  <strong>Tick Ready</strong>
                  <small>Status turns Scheduled, then Posted ✓ with the post&rsquo;s link.</small>
                </div>
              </li>
            </ol>
            <SampleRow />
          </section>

          <details className={styles.more}>
            <summary>More options</summary>
            <div className={styles.moreBody}>
              {(mine || overview.driveTeam?.length > 0) && (
                <div className={styles.moreItem}>
                  <h3>Google Drive access</h3>
                  {mine && !needsDriveAccount && (
                    <>
                      <p className={styles.muted}>Your Google account opens the sheet, the Media folder and your own folder.</p>
                      <DriveEmailForm value={mine.email} busy={busy} label="Your Google account for Drive" onSave={(email) => saveDriveEmail(email)} />
                    </>
                  )}
                  <div className={styles.actions}>
                    {mine?.mine && <a className={styles.secondary} href={mine.mine} target="_blank" rel="noreferrer"><FolderOpen size={16} /> My folder</a>}
                    {mine?.company && <a className={styles.secondary} href={mine.company} target="_blank" rel="noreferrer"><FolderOpen size={16} /> Company folder</a>}
                  </div>
                  <DriveTeam team={overview.driveTeam} busy={busy} onSave={saveDriveEmail} />
                </div>
              )}
              <div className={styles.moreItem}>
                <h3>Already have an Excel plan?</h3>
                <p className={styles.muted}>Bring its posts into the sheet. Columns are matched by their headings (Date, Time, App, Account, Caption…). The rows arrive unticked: check them, then tick Ready.</p>
                {canEdit && (
                  <div className={styles.actions}>
                    <button type="button" className={styles.secondary} onClick={() => excelInput.current?.click()} disabled={Boolean(busy)}>
                      {busy === "import" ? <Loader2 className={styles.spin} size={16} /> : <Upload size={16} />} Add posts from Excel or CSV
                    </button>
                    <input ref={excelInput} type="file" hidden accept=".xlsx,.csv" onChange={(event) => importExcel(event.target.files?.[0])} />
                  </div>
                )}
              </div>
              <div className={styles.moreItem}>
                <h3>Good to know</h3>
                <ul className={styles.how}>
                  <li>Instagram and YouTube need a photo or video. YouTube videos and Reddit posts also use Title.</li>
                  <li>Untick Ready, or delete the row, to cancel a post. Edit the row to change it.</li>
                  <li>Rows turn yellow (waiting), blue (scheduled), green (posted) or red (needs fixing, with what to fix in Status).</li>
                  <li>Kind (Brand, Niche or Personal) is optional and sorts the post on the content calendar.</li>
                  <li>{overview.live ? "AgenticThat sees changes to the sheet as soon as they're made." : `AgenticThat checks the sheet every ${overview.autoCheckMinutes === 1 ? "minute" : `${overview.autoCheckMinutes} minutes`} while the Companion is on.`} Posting needs the Companion running on a computer.</li>
                </ul>
              </div>
              <div className={styles.footer}>
                <small className={styles.muted}>Google: {google.email}</small>
                {canEdit && <button type="button" className={styles.ghost} onClick={disconnect} disabled={Boolean(busy)}><Unplug size={15} /> Disconnect Google</button>}
              </div>
            </div>
          </details>
        </>
      )}
    </div>
  );
}

/** What one row of the posting sheet looks like: where to type and where to pick. */
function SampleRow() {
  const cells = [
    ["Date", "Fri 12 Dec", ""],
    ["Time", "18:30", ""],
    ["App", "Instagram", "pick"],
    ["Account", "Your page", "pick"],
    ["Post text", "Our weekend special is back…", "wide"],
    ["Media", "menu.jpg", "pick"],
    ["Ready", "✓", "tick"],
    ["Status", "Scheduled", "status"],
  ];
  return (
    <div className={styles.sample} aria-label="An example row of the posting sheet">
      <table>
        <thead><tr>{cells.map(([header]) => <th key={header}>{header}</th>)}</tr></thead>
        <tbody>
          <tr>
            {cells.map(([header, value, kind]) => (
              <td key={header} className={kind ? styles[kind] : ""}>
                {kind === "tick" ? <span className={styles.tickBox}>{value}</span> : value}
                {kind === "pick" && <ChevronDown size={13} />}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <small><ChevronDown size={12} /> pick from a dropdown · the Status is filled in for you</small>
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

/** Each teammate's own Google account, so they open the company folder (and only their own folder). */
function DriveTeam({ team, busy, onSave }) {
  if (!Array.isArray(team) || team.length === 0) return null;
  return (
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
  );
}
