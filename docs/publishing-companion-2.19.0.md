# AgenticThat Companion 2.19.0

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## Personas from one line

On **Publishing → Personas → New persona**, the first choice is now **Describe
it in one line**. Type what the persona is about (for example "Fitness coach for
busy working women in India") and press **Write it with AI**. Your own ChatGPT,
Gemini or Claude, through this Companion, drafts the name, the five answers
(who it is, who it's for, topics, voice, what it never says) and how often it
posts. Check them, change anything, and press **Create persona**.

## Photos and videos become Instagram and YouTube posts

Each persona's folder now has a **media** folder:

```
Documents/AgenticThat Personas/<Persona>/media/
```

- **A photo** (jpg, png, webp) becomes an Instagram post. **A video** (mp4, mov,
  m4v, webm) becomes an Instagram Reel and a YouTube video.
- Each goes to that app's next free day, at the persona's planned time for the
  app (or 7 PM for Instagram, 5 PM for YouTube).
- The AI looks at the photo or video and writes the caption, plus the YouTube
  title and description. Videos go to Gemini first, because it can watch them.
  If an app can't take the file, it writes from the file name.
- The posts appear in the sheet (the new **Photo / video** column shows the
  file) and on the website, and work like any other: change the date, time or
  app, Hold, or delete. A file is used once; deleting its post doesn't bring it
  back.
- Nothing is uploaded: the Companion publishes from its own copy on this
  computer. Keep the file in the folder until it's posted. If the copy is
  missing, the post fails with a clear reason.
- YouTube videos are posted Public and "not made for kids".
- Only drop photos and videos you own or may post.
