# AgenticThat Companion 2.16.1

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## Fixes

- **Instagram: short captions.** A short caption such as "profile" was typed,
  but the Companion looked for it anywhere on the page, found Instagram's own
  hidden "Profile" label first, and reported "Instagram caption was not entered
  into the composer" (then typed it a second time). It now checks the caption
  box itself, and only types again into an empty box.
- **Facebook: window that doesn't close.** When Facebook's own reply shows the
  post was created (with its address) but its Create post window stays open,
  the post now counts as published, with its link, instead of "uncertain".
  When the window stays open with no such reply, the log records what it showed.
- The Open post link reader now looks only at the apps' data replies, never at
  uploads or other traffic.

Validation: publishing tests (221) pass, including a new browser test for short
Instagram captions.
