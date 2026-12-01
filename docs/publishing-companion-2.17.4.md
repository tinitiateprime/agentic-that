# AgenticThat Companion 2.17.4

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## LinkedIn replies open their box again

2.17.3 narrowed the search to the comment's own block, but LinkedIn opens its
reply box just below that block, so the Companion said "LinkedIn's reply box
didn't open" (nothing was posted). It now takes the first reply box after that
comment's Reply button, and waits a few seconds for a slow box to appear.

The Send button is also only taken from after the reply box, so a button of
another comment is never pressed.

On 2.17.3 the YouTube, X, Facebook and Instagram test replies went out and were
confirmed (X now with its reply link); practice runs on those four still find
the right comment and Send button.
