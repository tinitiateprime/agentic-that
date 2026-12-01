# AgenticThat Companion 2.18.0

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## Personas: a schedule you only change the date, time and app of

Publishing has a new **Personas** page. Each persona (a person or brand you
post as) has its own skill, accounts, posting plan and schedule. This
Companion keeps every persona's folder on the computer:

```
Documents/AgenticThat Personas/<Persona>/
  <Persona> - Schedule.xlsx   change Date, Time or App (pick from the list) and save
  <Persona>.skill.md          who the persona is; the AI reads it before every post
  How this works.txt
```

- **The sheet.** Saving it sends your changes within a few seconds. Delete a
  row to cancel that post. Add a row with only a date, time and app, and the AI
  writes the post. Type `Hold` in Status to keep a post back. Status and Link
  fill themselves in. While Excel has the sheet open it isn't overwritten; it
  updates once Excel closes it. If someone else changed a post on the website
  after you last opened the sheet, the newer change wins.
- **The AI writes the week.** Using your own ChatGPT, Gemini or Claude login
  (whichever is connected, in that order), it keeps the next 7 days filled to
  the persona's plan. Each day gets one idea, written for each app. It sees the
  persona's recent posts so it doesn't repeat itself, and a day you cleared by
  deleting a post stays clear.
- **Safety.** A persona's post more than 2 hours late (the computer was off) is
  not sent. Its Status says Missed, so you can give it a new time. Planned times
  move a few minutes each day, a persona never posts more than twice a day on
  one app or twice within an hour, and new personas hold their first week until
  you check it.
- The tray menu has **Open Persona Schedules**. The website's **Open sheet in
  Excel** opens the sheet on this computer.
