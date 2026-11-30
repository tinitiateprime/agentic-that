# AgenticThat Companion 2.16.2

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## Facebook: images and videos made with AI

- Images and videos from AI tools (Gemini, ChatGPT, Firefly, Veo…) carry a
  Content Credentials note saying they were made with AI. Facebook reads it and
  keeps the Create post window open, unposted, until the post's "Add AI label"
  is on. The Companion waited 3 minutes and reported "uncertain".
- The Companion now reads that note in the file and turns on Facebook's
  "Add AI label" before clicking Post, as Facebook requires.
- If Facebook still asks for the label after Post, the Companion stops after 20
  seconds with a clear message (nothing was posted) instead of "uncertain".

Validation: publishing tests pass, including new tests for reading the AI note
and turning on the label switch. Not yet tried on a real post: the first AI
image posted to Facebook with this version will show it.
