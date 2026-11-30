# AgenticThat Companion 2.16.0

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## Open post for Instagram, Facebook and YouTube posts

- Instagram, Facebook and YouTube community (image and text) posts show no link
  on screen after posting, so 2.15.0 couldn't record where they went.
- The Companion now reads the new post's id from the app's own reply to
  "create this post" while publishing, and saves the post's link:
  - **Instagram:** instagram.com/p/…
  - **Facebook:** the new post's address (or facebook.com/<post id>).
  - **YouTube community posts:** youtube.com/post/…
- Reports' "Open post" then works for these posts too.
- Read-only: the Companion only reads replies the page already receives; it
  never clicks or sends anything extra, and a missing link never fails a post.
  When no link is found, the Companion log names the post requests it saw.

Validation: publishing tests (220) pass, including new tests for reading each
app's reply. Not yet tried on a real post: the first Instagram, Facebook and
YouTube image post with this version will show whether the link was read.
