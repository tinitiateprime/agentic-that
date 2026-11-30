# AgenticThat Companion 2.16.4

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## Fixes from the first day of account checks

- **YouTube check:** it waited for YouTube's file picker, which only appears
  after "Select files" is clicked, so working accounts were reported as
  failing. It now looks for the "Select files" button (or the upload dialog)
  without clicking anything.
- **LinkedIn post window:** clicking "Start a post" opened the editor slowly or
  not at all (this morning's real post needed 43 of its 45 seconds), and the
  check then failed on every LinkedIn account. When the button doesn't open
  it, the Companion now opens LinkedIn's own share link, which opens the post
  window directly. This helps real posting as well as the check. If that also
  fails, the error says what was on the page.

Validation: publishing tests pass.
