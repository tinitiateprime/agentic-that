# AgenticThat Companion 2.17.5

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## LinkedIn replies: press again, wider box search, and a clear report

On 2.17.4 the LinkedIn reply still stopped with "reply box didn't open" (the
right comment was found; nothing was posted). LinkedIn's session can't be
reproduced on a test browser, so this version:

- presses that comment's Reply once more when no box shows after 8 seconds;
- also accepts LinkedIn's role="textbox" editors, still only the first one after
  that comment's Reply button;
- if it still fails, the error says what was on the page: the page address,
  the Reply button (and whether it opened), where the cursor was, and the text
  boxes it saw, so the next fix is exact.

YouTube and Instagram practice runs (stopping before Send) still find the right
comment and Send button.
