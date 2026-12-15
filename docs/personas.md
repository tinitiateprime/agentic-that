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

AgenticThat is for creators and marketers: it should make their business and
campaigns simple. A **persona** is the business, brand or creator itself (a
café, a clothing label, a fitness creator…). A workspace can have several.
Everything else lives inside it; the people who post for it (described above)
are its **People**.

1. **Home is the persona.** Home (`/apps`) opens the persona last worked on
   (remembered in the browser). With none yet, a first-time visitor sees one
   question, **Tell us about your business or brand**, with three plain
   promises. Every other tool is under **All tools** (`/apps/all`). People
   without Publishing (messaging only) still get the tool list on Home.
2. **Making one** (Home, or the switcher's **+ Add another business**) is a
   short conversation, not a form (`PersonaInterview.jsx`). AgenticThat asks
   one easy question at a time, in plain words; the owner taps a suggested
   answer, types a few words, or taps the microphone and says it (the
   browser's speech recognition, where it has one). "Skip this one" is always
   there, and a card beside the chat fills in as they answer. The interview
   uses **no AI** (`POST /api/businesses/interview`, `interview-kits.js`).
   The first question is a dropdown of kinds of business: social media
   influencer, educational institutions, educational trainers, gyms, home
   food, women's apparel, hospitals and clinics, CPAs and accountants, auto
   care and repair, restaurants, hostels, or something else. Typing it instead
   ("dental clinic") finds the closest kind by its keywords. Each kind's
   questions, tap-able answers, who it's for, voice, things to avoid, post
   topics and sample posts are written by hand in
   `src/platform/personas/interview-questions.md` (the file says how to edit
   it; edits show in the next interview without a restart). A small keyword
   search (BM25) over that file picks the six tap-able answers, the five post
   topics and the three sample posts that best match what the owner said; it
   costs no AI credits. A tapped short answer can save a longer one ("Funny"
   saves a full voice line). Nothing is asked twice, even in other words (no
   phone after "WhatsApp later"). If the file can't be read, built-in plain
   questions take over (`interview-model.js`), so nobody is ever stuck. Then
   **Meet <name>**: who it is, how it sounds, what it sells, when it's open,
   and three sample posts in its voice, filled from the owner's answers. **Looks right, create it**, or **Change something**; "Back"
   returns to the conversation as it was. "Prefer a form? Fill it in
   yourself" stays for those who want it. People not yet posting for a
   business come along.
3. **Its home** (`/personas/<id>`), five places:
   - **Today**: "Good evening, Jay", the one next step (step N of M, about how
     many minutes), this week, the set-up checklist, what's coming. Steps:
     connect accounts → put it on Google Maps (optional; only for a place
     people visit) → add how <diners> reach you → add people (optional) →
     plan this week's posts.
   - **Create** (`src/platform/studio/`): branded post pictures (or a video's
     cover) and every app's text, for the business or one of its people,
     saved to Google Drive with a .txt beside each. See
     [content-studio.md](content-studio.md).
   - **Posts** (`PersonaPosts.jsx`, `posts-model.js`): **Ideas for this
     week**, three suggestions from what the business told us (its themes,
     what it sells, what's already planned), each with why it works and a
     day and app it can post words to ("Other ideas" swaps them; without the
     AI, plain ideas from its own themes and items). **Write this post**
     fills in the composer and the AI drafts it in the business's voice; the
     owner changes anything, picks where it goes and when, then **Review
     before sending** shows how it will look on each account. Only "Looks
     good, send it" sends it (as normal Publishing posts and a Google
     update). Then the business's **AI avatar** and, behind "See the
     calendar", the calendar.
   - **A photo or video with a post**: "Add a photo or video" in Write a
     post stores it privately straight away (the Google Sheet page's upload
     steps, at `POST /api/businesses/<id>/posts/uploads/start`, then
     `…/<upload>/parts/authorize|complete`). Instagram is listed but greyed
     out ("Add a photo or video") until something is attached, and YouTube
     until a video is; then they're ticked. The owner ticks that it's theirs
     to post, the review shows it, and it goes with the post to every
     account (`media: { stagedUploadId, kind, rightsConfirmed }`); Google
     gets the words only. Ideas for this week still only suggest apps that
     take words alone.
   - **AI avatar** (on Posts): a presenter for the business's marketing
     videos (HeyGen or Higgsfield). It's made with the avatar maker
     (`PersonaProfileMaker`, pre-filled from the business), linked as
     `business.avatar`, never posts by itself (its AI writing and plan are
     switched off) and isn't one of the business's People (a real person can
     be the presenter too, from their profile under People). The AI writes
     short video scripts for it (about 30 seconds, `POST
     /api/businesses/<id>/video-script`, a plain one when the AI is busy) to
     copy into HeyGen or Higgsfield; making the video here is next. Videos
     made with it should be marked as AI-made when posted.
   - **<Diners / Shoppers / Followers…>** (`PersonaCustomers.jsx`,
     `customers-model.js`, `customers-store.js`): "N diners are waiting for a
     reply" and the Google rating, then a few suggestions from the business's
     own data (answer unhappy reviews first; put it on Google; ask happy
     customers for a review, with a ready WhatsApp message and its review
     link; connect accounts; thank regulars, which opens Posts with that
     idea). Then one **Waiting for a reply** list: Google reviews without an
     answer and open comments from the social inbox on its own accounts (with
     a single business, every comment is its own), unhappy reviews first,
     then oldest first. Each one: **Draft a reply** (in the business's voice;
     a plain reply when the AI is busy, never greeting a handle as a name),
     change it, **Check it** to see how it will look publicly, then **Looks
     good, send it** (Google through the Google Business code, comments
     through the inbox's own sending). Comments can be marked "No reply
     needed"; ones the inbox can't answer link to the app. "Answered lately"
     shows recent replies.
   - **Your business**: Details, Google, Accounts, People.
     **People** (`PersonaPeople.jsx`, `people-model.js`, `people-store.js`) is
     made simple the same way: who posts now (role, who writes, their apps;
     Open for the detailed editor, Remove), and **who could post**, suggested
     from the kind of business with why it helps and what they'd post about
     (a restaurant: you, your cook, someone who serves; a clothes shop: you,
     your tailor or designer, someone who helps shoppers choose), plus
     "Someone else". Adding someone is a few tap-able questions: their name,
     what they'd post about, which of *their own* accounts (never the
     business's page), who writes their posts, and whether they've said yes
     (required; "Not yet" stops there). Then **Meet <name>**: how they'll
     sound and a sample post (AI; a plain voice from the business when the AI
     is busy). AI-written people post 3 times a week on their own apps at the
     business's usual time, and their first week waits for a check. Each
     person's role is kept on the business (`staffRoles`), so a filled role
     isn't suggested again.
     **Open** on a person shows their **profile** first: their photo (**Add a
     photo**, shrunk to 1024 px in the browser and saved in the company's
     Google Drive under Personas / <name>; it needs the company Drive set up
     in Publishing), their name, what they do and who writes their posts.
     **Make an AI avatar of <name>** turns their photo into the business's
     video presenter (`business.avatar` with `fromPerson`), only after
     ticking that they agree. Unlike an AI-made avatar, they stay one of the
     People and keep posting. API: `GET|PATCH
     /api/businesses/<id>/people/<person>`, `POST …/<person>/photo`
     (`{ dataUrl }`), `POST …/<person>/avatar` (`{ consent: true }`). Their
     posts and detailed settings follow below the profile.
   Older links (`?tab=home|calendar|people|accounts|google|profile`) still work.

Kinds of business and their words (`business-types.js`): restaurant (diners),
clothing (shoppers), salon (clients), gym (members), shop, services, **creator**
(followers) and **online brand** (customers), plus other. Creators and online
brands get no address, hours or Google Maps step; they're reached by email,
WhatsApp or website.

The desktop helper's banners show only on screens that use it (Publishing,
Google Sheet, Social Manager, Accounts, Activity, All tools). The helper is
being replaced by each platform's own API (Zernio already does Reddit and
Google Business), so new persona features use hosted APIs.

A person with their own login still sees only **My calendar** and **My posts**
(`/personas`, `/personas/manage`). For the company, `/personas/manage` and
`/publishing/personas` lead to Personas.

### Google Business Profile (Your business → Google; reviews in the customers tab)

Through Zernio (`ZERNIO_API_KEY`, the same service as Reddit publishing),
so AgenticThat needs no Google API approval of its own and keeps only the
Zernio account id on the persona.

- **Connect**: Zernio's hosted Google sign-in, where the owner picks the
  business. It opens the whole window (Google won't sign in inside the app's
  frame) and comes back to `/api/businesses/google/callback`, which checks a
  state cookie and accepts only an account Zernio lists under the workspace's
  own Zernio profile. Empty profile fields (address, phone, hours, website,
  Maps link) are filled from Google. Needs the right to set up accounts.
- **Details**: rating, review count, verified or not, Maps and review links,
  and "Google has different details", where each field can be taken from Google.
- **Map**: Google Maps' own embed of the address (no Maps API key).
- **Reviews**: the latest 20; **Draft a reply** writes one in the persona's
  voice (Gemini, never offering refunds or freebies); the owner edits and
  posts it. Replies are public.
- **Updates**: text (up to 1,500 characters), an optional button (Learn more,
  Book, Order, Shop, Sign up), now or scheduled. Zernio schedules them; the
  persona keeps its last 30, and scheduled ones show in Home → This week.
- **Disconnect**: removes the account at Zernio; the Google profile stays.
- In the guided steps, **Connect Google Business** comes after accounts and is optional.

Code: `google-business-model.js` (pure), `google-business-store.js`,
`zernio-client.js` (shared with Reddit), `PersonaGoogle.jsx`.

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
