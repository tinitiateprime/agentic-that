# AgenticThat Companion 2.17.2

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## ChatGPT answers are read again

ChatGPT changed its page on 2026-12-01: its answers lost the markers the
Companion looked for, so it waited 2 minutes and said "ChatGPT didn't start
answering" although ChatGPT had answered in seconds. This broke inbox reply
suggestions and "Write with AI" for posts with ChatGPT. The Companion now reads
ChatGPT's new answer marker (data-chatgpt-assistant-response), keeping the old
ones in case they return.

## X reply and post links

X sometimes wraps the new post in its answer, so the link to a sent reply (or
a new post) wasn't read and "View" opened the original comment. The link is now
read in that case too.
