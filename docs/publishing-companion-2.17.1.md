# AgenticThat Companion 2.17.1

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## Inbox replies: fixes from the first live test

On 2.17.0 the Instagram and Facebook test replies went out and were confirmed;
three apps stopped before typing anything (nothing was posted):

- **X:** the reply box sits under the post, and its Send button also reads
  "Reply"; the Companion pressed that (still switched off) instead of typing
  first. It now types into the box and presses X's own Send button.
- **YouTube:** comments load only when scrolled to; the Companion gave up after
  about 20 seconds. It now scrolls to the comments and waits up to 15 seconds
  for them.
- **LinkedIn:** the comment's Reply button didn't take a normal click (it sits
  under LinkedIn's sticky bars). It's now pressed directly when that happens.

Checked on this computer with a practice run that stops before Send: X and
YouTube find the comment, open the reply box, type the reply and find Send on.

## Update notice

The Companion now checks for a new version every 30 minutes and whenever its
window is opened (was every 3 hours), so the "Companion X is available" button
appears soon after a release.
