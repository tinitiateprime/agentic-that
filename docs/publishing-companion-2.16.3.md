# AgenticThat Companion 2.16.3

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## Daily account check

- Once a day, for each connected account, the Companion signs in with the saved
  session and opens the post window the same way publishing does, then closes
  it. Nothing is typed, attached or posted (X and YouTube: the compose box and
  upload page; Reddit: sign-in only).
- A signed-out account or a changed app screen shows up that day as a red
  banner on the website, naming the app, the account and what failed, with
  "Check again" once it's fixed, instead of when a real post fails.
- Checks run one at a time, never while that account has a post waiting or
  running, and only on this version or later.

## Fewer "uncertain" posts

- The Companion now also reads X's and LinkedIn's own "post created" reply.
  When an app's window doesn't confirm a post but its reply shows the post was
  created, the post counts as published, with its link, instead of
  "uncertain". A post is never assumed *not* posted on a guess.

## Update notice

- QA builds can't update themselves. The Companion now shows "Companion X is
  available" in its sidebar when a newer version is out; clicking it opens the
  download page.

Validation: publishing tests pass, including new tests for reading X and
LinkedIn replies. The daily check hasn't run on real accounts yet: the first
day on this version will show it.
