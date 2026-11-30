# AgenticThat Companion 2.16.5

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## YouTube account check

- With 2.16.4 the LinkedIn checks pass, but YouTube accounts still failed
  while waiting for Studio's "Select files" button on the upload page.
- The check now goes the way posting does: it opens the Create button on
  youtube.com and confirms the menu offers "Create post" or "Upload video",
  then closes the menu without choosing anything.
- If it fails, the error lists what the menu showed and which page was open.

Validation: tried read-only on a copy of a real channel's session (the Create
menu listed Upload video, Go live and Create post); publishing tests pass.
