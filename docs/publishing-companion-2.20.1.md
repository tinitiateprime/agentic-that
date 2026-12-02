# AgenticThat Companion 2.20.1

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## AI pictures: a clear request, and no long wait on a text reply

On 2.20.0, ChatGPT read the AI picture request as "edit an image" and asked for
an upload, and the Companion waited 5 minutes for a picture that never came.

- The request now opens with "Generate a new image… there is nothing to upload
  or edit", and describes the persona with only its "Who I am" and "Who I write
  for" sections (not the skill file's instructions). Hashtags are left out of
  the post text.
- If the AI app answers with text instead of a picture, the Companion asks once
  more plainly. If it still doesn't make one, it stops within about 30 seconds
  and the card shows what the app said.
