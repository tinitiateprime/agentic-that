# Publishing → Google Sheet

Companies plan posts in a Google Sheet. AgenticThat schedules every Ready row
as a Publishing post on the chosen workspace account at the row's date and
time, and writes each row's status and post link back into the sheet.

## For the company

1. **Publishing → Google Sheet → Connect Google.** AgenticThat asks only for
   `drive.file`: it sees the sheet and folders it makes, files uploaded through
   it, and files picked in Google's file picker. Never the rest of the Drive.
2. **Make my posting sheet.** In the connected Drive: a folder
   `AgenticThat – <company>` with the sheet `<company> – Posts` and a `Media`
   folder. The sheet's time zone is the browser's (File → Settings changes it).
3. **Fill rows and tick Ready.**

| Column | What goes in it |
| --- | --- |
| Date, Time | `2026-12-25`, `09:30` (or `6:30 PM`) in the sheet's time zone. Both empty: post as soon as possible. |
| App | Dropdown of the apps the workspace has accounts on. Optional when the account name is unique. |
| Account | Dropdown of the workspace's accounts, `Name (App)`. A plain name or `@handle` works too. |
| Post text | The caption. App length limits are checked. |
| Media | One file name from the Media folder (`menu.jpg`), or a Drive link to a file AgenticThat may open. Instagram and YouTube need one. |
| Title | YouTube video title; required for Reddit. |
| Kind | Optional: Brand, Niche or Personal. Niche and Personal label posts on a persona's account on the Personas content calendar. |
| Ready | Checkbox. Ticked rows are scheduled; unticking cancels a waiting post. |
| Status, Post link | Written by AgenticThat (warning-protected). |
| Row ID | Hidden. Ties the row to its post. |

Status words: `Draft`, `Scheduled for …`, `Getting the media from Drive… n%`,
`Waiting …`, `Posting now…`, `Posted ✓ …`, `Failed: … Change the date or time to try again.`,
`Problem: …` (what to fix), `Removed in Publishing …`.

## When the sheet is checked

- **As soon as the sheet changes:** each check keeps a Google Drive watch on
  the sheet (`files.watch`, renewed daily). Drive posts to
  `/api/publishing-sheet/hook`; the notice is signed per workspace and watch
  (HMAC from `CREDENTIAL_ENCRYPTION_KEY`) and starts a check. Google needs the
  site's domain verified for the Cloud project (Search Console, then the
  project's Domain verification); until then the watch fails quietly, is
  retried every 6 hours, and the regular checks carry on. Drive sometimes
  delays notices for Sheets edits by a minute or two.
- **As soon as a post is posted, fails or starts posting:** the desktop helper
  calls the server every minute; each call compares the sheet's posts with
  what their rows last showed (no Google call) and checks if any changed.
- **Backup:** every minute (every 5 while the Drive watch is on), and while
  media is still copying. Also when the Sheet page opens and on **Check now**.

One check runs at a time per workspace (a 90-second lease). A notice during a
check makes it run once more when it ends. Scheduled posts don't depend on
the checks: once a row is scheduled, Publishing posts it at its time.

## Rules

- A row becomes one post with `sourceSubmissionId = sheet:<spreadsheet>:<row>[:try]`,
  made as the person who connected Google. Repeated checks never post twice.
- Editing a waiting row changes its post (text, time, title); a new account or
  media replaces it. A posted or posting row never changes; copy it to a new
  row to post again. A failed row tries again when it's changed.
- Unticking Ready, a problem, or deleting the row cancels its waiting post. A
  sheet that suddenly reads as empty cancels nothing.
- Copied rows get a new Row ID. Two Ready rows with the same account, time,
  text and media: the second is flagged.
- If rows move while a check runs (sorting, inserting), statuses are written on
  the next check instead of into the wrong row.

## Media

- **Uploaded on the Sheet page:** the file goes to the Media folder in Drive
  and, side by side, straight to private storage. The stored copy is
  remembered as that Drive file's (kept 7 days until a row uses it), so the row
  posts with no copy from Drive.
- **Added in Drive itself:** copied into private storage 5 MB parts, 4 at a
  time (Drive range download → storage part), up to 20 seconds per check;
  big videos continue on the next checks (each minute, and the Sheet page
  re-checks every few seconds while media copies). Such files need **Allow
  new files** first (`drive.file` access).

A new version of a file (same name) is a change to the post.

## Setup (Google Cloud, same OAuth client as Phone AI)

1. Enable the Google Sheets API, Google Drive API and Google Picker API.
2. OAuth consent screen: add the `.../auth/drive.file` scope (non-sensitive).
3. The redirect URI is the existing `/api/phone-front-desk/google/callback`
   (a `sheets_google_oauth` cookie marks Sheet sign-ins).
4. Optional picker: an API key restricted to the Picker API and the site, as
   `GOOGLE_PICKER_API_KEY`, and the project number as `GOOGLE_CLOUD_PROJECT_NUMBER`.

Code: `src/platform/sheets/sheet-model.js` (rules), `src/platform/server/publishing-sheet-store.js`
(checks), `src/platform/server/google-sheets-api.js` (Google calls),
`app/api/publishing-sheet/[[...path]]/route.js`, `app/publishing/sheet/page.jsx`.
