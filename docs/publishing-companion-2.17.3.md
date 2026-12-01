# AgenticThat Companion 2.17.3

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## Inbox replies go only under the right person's comment

The Companion found the comment to answer by its words. Comments from the
nightly update link only to the post, so a short comment (like "Database") could
match a caption or someone else's comment with the same words. Now:

- **The commenter's name must be there:** the reply goes only under a comment
  that has both the words and the person's name or handle. If the words are
  found but not from that person, nothing is sent and the inbox says so.
- **The comment's own block:** it takes the smallest block with exactly one
  Reply button of its own, never a block holding several comments, so the Reply
  pressed is that comment's.
- **Short comments must match whole:** a comment under 20 characters must be
  the entire text, not part of a caption or a longer comment.

Checked with a practice run that stops before Send, on X, YouTube, Facebook and
Instagram (with the comment's link and with only the post's link): each found
the exact comment; a wrong name stopped without sending.
