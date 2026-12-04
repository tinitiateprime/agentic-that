# Personas

A persona is a business, for example Saffron Table, a restaurant (see
[the journey](#the-journey-a-persona-is-the-business)). Its **people** are the
real people who post for it, for example Arjun, its chef. (In the code and the
API, and in older notes, a person is still called a "persona".) People don't
need their own AgenticThat login. Adding a person asks for confirmation that
it's a real person who agreed to have their accounts posted from here. Each
person has:

- **a skill** (`<Persona>.skill.md`): who it is, who it writes for, what it
  talks about, how it sounds and what it never says. The AI reads it before
  every post, so each persona sounds like itself and nobody else.
- **accounts**: one per app (LinkedIn, X, Facebook…), linked on the Personas page.
- **a plan**: how many posts a week on each app, and at what time.
- **a schedule**: its posts, each with a date, time and app.

People only change a post's date, time or app, either on the website or in the
persona's Excel sheet. Everything else is automatic.

A new persona can be described in one line ("Fitness coach for busy working
women in India"). The Companion's AI then drafts the five answers and the plan
for a quick check before it's created.

## The journey: a persona is the business

A **persona** is the business itself: a restaurant, a clothing shop, a salon…
A workspace can have several. Everything else lives inside a persona; the
people who post for it (described above) are its **People**.

1. **Personas** in the menu is one link. It opens the persona last worked on
   (remembered in the browser), or the first. With none yet it asks one
   question: **What's your business?**
2. **Making one** (`/personas/new`, or the switcher's **+ New persona**): one
   line ("Saffron Table, a South Indian restaurant in Koramangala…"); Gemini
   works out the kind of business and drafts the profile; one short card to
   check (name, kind, city, about, menu or products, themes, voice). People
   who don't post for a persona yet come along. Hours, phone and links come
   later, from its home.
3. **Its home** (`/personas/<id>`), five tabs in the order they're used:
   - **Home**: the one next step, a short checklist, this week's posts, and
     what's coming next for it. The steps: connect accounts → add how
     customers reach you → add people (optional, can be skipped) → plan this
     week's posts (written in Publishing).
   - **Calendar**: only this persona's posts: its people's, and posts on its
     own accounts (with a single persona, every brand post is its own).
   - **People**: add a person or create one from a role right here; people
     already in the workspace can be added or moved.
   - **Accounts**: its own Instagram, Facebook… accounts.
   - **Profile**: everything about the business, its brand voice (what the
     AI reads), and removing it (its people, accounts and posts stay).

A person with their own login still sees only **My calendar** and **My posts**
(`/personas`, `/personas/manage`). For the company, `/personas/manage` and
`/publishing/personas` lead to Personas.

### The calendar

**Calendar** shows every post on one month or week calendar,
  in three kinds. **Niche** is a persona's posts about their work and
  expertise, **Personal** their posts about their own life, and **Brand
  building** the posts from the company's own accounts. A persona's posts start
  as Niche; a label changes only the calendar, never the post. Posts made in
  Publishing on a persona's account belong to that persona; everything else in
  Publishing is Brand. Drag a post to another day (it keeps its time); posts
  posting or posted stay put. The content mix bar shows each person's split and
  the brand's count for the period, and warns when a kind is missing. Days ahead
  with nothing planned are marked.

### Code

| What | Where |
| --- | --- |
| Personas (own document, apart from the people) | `platform.businesses.v1/<workspace>` |
| Kinds of business and their defaults | `src/platform/personas/business-types.js` |
| Profile, people, skill, steps, which posts are its own (pure) | `src/platform/personas/business-model.js` |
| Storage, the AI draft, the coming week | `src/platform/server/businesses-store.js` |
| API | `app/api/businesses/[[...path]]/route.js`; the calendar takes `?business=<id>` |
| Pages | `PersonaStart.jsx`, `PersonaCreate.jsx`, `PersonaHome.jsx`, `BusinessForm.jsx` |

The AI draft uses the server's `GEMINI_API_KEY`. Gemini sometimes takes 25 s
for an answer it usually gives in 4, so after 8 s a second identical request
goes out and the first answer wins, all within 27 s.

## A person's own login (optional)

A persona doesn't need a login: the company adds the person (name and their
accounts) and manages their posts. If the person wants to add their own posts
and photos, the owner opens Manage personas → the person → Accounts & settings →
**Login for this person** and invites their email. That sends the normal
company invitation with the **Persona (own posts only)** role
(`role_publishing_persona`, capability `publishing.personas.self`) and remembers
the persona. Accepting it links the login to the persona (or, failing that, the
first time they open Personas with the invited email).

With only that role the person sees **My calendar** and **My posts**: just
their persona's posts, no brand posts, no other personas, and no Publishing,
Accounts or Activity (those need `publishing.view`). They can add posts and
their own photos and videos, change a post's day, time or text, and label posts
Niche or Personal. Their uploads go through
`/api/personas/<persona>/uploads/...` (straight to private storage), not
Publishing's upload service. The company can send the invitation again, cancel
it, or unlink a joined person; removing their login entirely is in
More → Your team.

## How it works

| What | Where |
| --- | --- |
| Personas and their schedule rows (the source of truth) | Website, per workspace (`platform.publishing-personas.v1/<workspace>` in the document store) |
| Each ready row → a normal scheduled post | Website. The post is in Publishing like any other and carries `persona: { id, rowId }` |
| Excel sheet, skill file and `media` folder | Companion: `Documents/AgenticThat Personas/<Persona>/` |
| Writing the posts | Companion, with the person's own ChatGPT / Gemini / Claude login |
| Publishing at the time | Companion, through the existing queue (pacing, safety, status) |

1. A row is ready when it has a date and time in the future, an app the persona
   has an account on, text, and isn't on hold. The website then schedules it in
   Publishing, and keeps that post in step when the row changes (new time or
   text: the post is updated; new app: it's replaced; hold or delete: it's
   removed). Posts that are publishing or published never change. A failed or
   missed post gets a fresh try when its row is changed.
2. Every minute (and a few seconds after a file is saved) the Companion:
   - sends what changed in the sheet: edits, new rows, deleted rows. Edits are
     compared with the sheet as it was last written, and the newest edit wins
     against the website;
   - sends an edited skill file (again, the newest wins);
   - asks the AI for posts when the next 4 days have a gap, a row has no text,
     or someone pressed **Fill next 7 days**. One prompt covers the coming week:
     one idea a day, written for each app. Days the person cleared by deleting a
     post stay clear;
   - rewrites the sheet with the latest posts and status, never while Excel
     has it open (it waits for the lock file to go).
3. A persona's post more than 2 hours late is marked **Missed** instead of being
   sent at a random hour.
4. Photos and videos, uploaded on the website or dropped into the persona's
   `media` folder, are stored with AgenticThat (Publishing's private media
   storage; the Companion sends folder files part by part with signed links)
   and kept in the persona's `library`. A photo becomes Instagram and Facebook
   posts, and a video also becomes a YouTube video, each at the app's next free
   day. Rows point at stored files by name (`mediaRef`), and the server's
   record is used, never the sender's. A file is used once (`mediaSeen`). The
   AI is given the photo or video (videos go to Gemini first) and writes the
   post for every app, so the app can be changed later. A YouTube video post's
   first line is its title; videos go out Public, not made for kids.
5. Pictures: posts on the persona's `pictureApps` (default Instagram, YouTube,
   Facebook, LinkedIn; Instagram and YouTube always) have `pictureMode: "card"`
   and wait ("Making its picture…") until the Companion draws a picture card
   from the AI's `[CARD]` words (`cards.ts`, the Companion's browser) and stores
   it. On the website a post's picture can be replaced with the person's own
   (the AI then rewrites the caption: `captionFromPicture`), removed, or
   re-requested as a card or an AI picture (`pictureRequest`; ChatGPT or Gemini
   makes it, `askAiForImage`). A planned YouTube post with a picture is a
   Community post.

## Rules that keep accounts safe

- At most 2 posts a day per app per persona, at least 60 minutes apart.
- Planned times move up to ±7 minutes each day.
- New personas hold their first week's posts until someone checks them
  (**Looks good, schedule all**).
- The queue's account pacing and safety governor still apply to every post.
- Instagram and YouTube posts always have a picture (a card if nothing else).
- A video too long for an app is flagged before posting (`video-limits.js`).
- iPhone HEIC photos are refused with a clear message.

## Code

- `services/publishing/queue-runner/shared/personas.js`: shared rules (dates, time zones,
  plan, row checks, skill template, AI prompt and parsing).
- `src/platform/personas/personas-model.js`: personas and rows, newest-edit-wins,
  and the plan that turns rows into posts.
- `src/platform/server/personas-store.js`, `app/api/personas/[[...path]]/route.js`:
  storage and API (website cookies; the Companion signs with its pairing token).
- `src/platform/personas/PersonasWorkspace.jsx`, `PersonaSchedule.jsx` (post cards),
  `app/personas/manage/page.jsx`: Manage personas.
- `src/platform/personas/calendar-model.js`, `PersonaCalendar.jsx`,
  `app/personas/page.jsx`: the Content calendar (`GET /api/personas/calendar`,
  `PATCH /api/personas/calendar/posts/<upload>` and
  `PATCH /api/personas/<persona>/rows/<row>/label`).
- `services/publishing/queue-runner/server/services/personas/`: the sheet
  (`xlsx.ts`, `sheet.ts`), the AI writer (`writer.ts`), the folder sync
  (`persona-sync.ts`, including the media folder and making pictures), picture
  cards (`cards.ts`), storing files (`media-upload.ts`), the Missed and
  missing-file rules (`missed.ts`), and the local open, sync and one-line draft
  endpoints (`routes.ts`).

## Not yet

- Learning from results: feeding what performed well (Social Manager analytics)
  back into the skill and the posting times.
