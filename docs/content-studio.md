# Create (content studio)

The **Create** tab on a business's home (`/personas/<id>?tab=create`) makes
branded posts for the business and for its people, and saves them to the
company's Google Drive, ready to pick in the posting sheet.

## The flow

1. **Brand kit** (first visit only; "Edit brand kit" later), `BrandKit.jsx`:
   - Logo: upload one, **make one with AI** (three symbol directions, no
     words in them, white made see-through, plus a letters logo), or use the
     letters logo instantly. "My logo already shows the name" stops the name
     being written twice.
   - Colours: taken from the logo while the kit is being set up (its most
     used colour leads, even a deep green or navy; only near-black becomes the
     text colour); after that a new logo only *suggests* its colours. When the
     kit's colours drift from the logo's, Create shows "Use my logo's colours".
   - Fonts: five pairs (Modern, Clean, Bold, Friendly, Elegant), all OFL
     fonts in `public/studio-fonts/`.
   - Handle and tagline; a live preview (Light / Dark / Colour).
   - The logo, profile pictures (1080, 400), a YouTube 800 tile and a colours
     .txt go to Drive under `Brand/<Business>/` when Drive is set up.
2. **Who it's for**: the business, or one of its people. For a person:
   **Their work** (branded: brand colours, a small logo, "Name · Business",
   a handwritten signature) or **Their own life** (no logo, no business name,
   no brand colours; the text never mentions the business).
3. **Style**: built-in ones, or a saved one ("New style": pick a layout and
   colours, or describe the look / add a screenshot and the AI fills it in).
   A person's style can be used by the business's other people: the same look
   with their own name and signature, the accent shifted a little.
4. **How to start**: their photo or video, their idea, or three AI ideas.
   Optional **reference**: a YouTube link with a time ("2:15" or "2:15 to
   3:00": only that part is watched; no time: the first 10 minutes), a web
   page (read safely: public addresses only, 1.5 MB, 9 s), a screenshot
   (Instagram, Facebook, X, TikTok, Threads and LinkedIn can't be read, so
   these ask for one), a note, and whether to use it for the idea, the look or
   both. It's inspiration only: the words are never copied.
5. **Make 4 designs**: the owner's idea is the topic, even when it differs
   from the business details, and the things it names (dishes, products) are
   named in the words. With no photo, "Make an AI photo of what I mention"
   (on by default) has the AI describe a photo of those things; a second
   request (`POST /studio/picture`) makes **four** pictures of it from
   different angles (from above, close up, in a real setting, on a clean
   background; no faces, words or logos). They sit in a row above the
   designs: tapping one shows the designs drawn with it, and "More designs",
   the layout bar and "AI painted" use the picture on screen. Picks keep their
   own picture, so posts from different pictures can be saved together. "New
   pictures" makes four more. The AI writes the words on the picture and the text for
   every app (Instagram, Facebook, LinkedIn, X, YouTube title and
   description, Google for the business's own posts), within each app's
   limits and with search-friendly words. As art director, the AI also picks
   four designs for this post: four different layouts in four different
   colours (light, dark, brand colour, second colour), with the logo in a
   different place on each (footer bar, header, big round badge, centred
   stamp) and a sticker ("Ready now") when it's true. Picks that don't fit
   (a photo layout without a photo) are left out and the best-fitting layouts
   fill in. Drawn as 1080 × 1080 PNGs. "Another" swaps one; "More designs"
   adds one. The words can be changed and the designs redraw by themselves.
6. **The layout bar** above the designs: *AI picks*, then every layout
   (Bold poster, Announcement, Big words, Photo poster, Spotlight, Side by
   side, Menu card, Full photo, Cover, Ribbon, Framed photo, Steps,
   Checklist, This vs that, Big number, Quote; Notes card for people). Each
   opens in four looks. Each look is a different arrangement, not only other
   colours (`spec.variant` 0–3): Full photo (words at the bottom, words at the
   top, a frame of the brand colour, a solid card), Ribbon (tilted low, tilted
   high, straight across the middle, a tape per line), Cover (masthead left,
   centred, a colour masthead, cover lines), Photo poster and Menu card (photo
   above or below), Side by side (photo left or right, straight or curved
   edge), Framed photo (photo above or below, straight or tilted), Spotlight
   (circle right or left). "Another" goes through the arrangements in other
   colours. Layouts that don't suit the words are greyed out with
   the reason ("Needs a photo"). Picks are kept across the bar.
7. **AI painted** (last in the bar): the image AI paints two whole posters
   with the post's words and photo (`POST /studio/paint`). Image AIs can
   misspell, so every word is read back and compared with the words asked for
   ("Words checked", or "Check the words" with what's wrong). The AI is told
   to leave the top-left corner plain, and our real logo and name are laid
   there; it never draws a logo. Painted posters keep the words they were
   painted with ("Paint again" after changing them).
8. **Name beside the logo**: a tick box under the designs ("Show
   “Business” beside the logo") turns the business name off on every design
   when the logo is enough. It is kept in the brand kit (`showName`), so
   later posts remember it. Not shown for personal posts.
9. **Save to Drive**: each picked picture goes to `Media/<Business> posts/`
   with a `.txt` of the same name holding every app's text. A video goes
   straight from the browser to Drive (resumable upload) with the picked
   design as its cover. **Save and plan in sheet** also adds rows to the
   posting sheet, one day apart from tomorrow, one per linked account, with
   Ready unticked.

## The posting sheet

The sheet's Media dropdown lists files in `Media/` and one level of folders
inside it, so saved posts appear there. When a row's Media is a saved post
and its Post text is empty, the sheet check fills in the text for that row's
app (and the YouTube title and the Kind). Words someone typed are never
replaced. If the .txt is edited in Drive, the new words are used.

The text shows the moment Media and App are picked: a hidden **Post texts**
tab holds every saved post's words per app (`file name|App`), and each empty
Post text cell (down to 100 rows below the last filled one) holds a formula
that looks them up (`textFormula` in sheet-fill.js). Sheets works it out at
once. The next check turns shown words into plain text so they can be edited,
and remembers them (`autoText`): if that row's Media or App changes and nobody
edited the words, the formula goes back and the new words show. Sheets with no
posts saved from Create get no formulas. Rows added by Create or a file go
under the last filled row (`writeRows`), not below the formulas. The slower
fill on each check still covers rows the formulas don't reach.

Saving from Create also checks the sheet at once (the new files reach the
Media list) and then every minute for half an hour (`expectSheetEdits`).

## Rules kept

- Picture text is English (the renderer can't shape Indian scripts); the
  captions follow the language of the idea.
- Nothing is invented: no prices, results, numbers or experiences the owner
  didn't give.
- Personal posts never show the brand; work posts show it lightly.
- Every business has its own look (`houseStyle` in brand-model.js): its
  background touches (dots, its own icons, stripes, arches, fine lines,
  grids, confetti…), corner shape and sticker shape come from its kind and
  its id, so two restaurants don't get the same-looking posts.
- When Create changes, `STUDIO_VERSION` (studio-model.js) goes up. A page
  opened before the change sees a different version from the server and asks
  to be refreshed, so old screens never draw new designs with blank words.
- No blurred shadows and no clipped photos in the templates: both make a
  picture take twice as long to draw.

## Code

| Part | File |
|---|---|
| Brand, colours, fonts, layouts, styles (pure) | `src/platform/studio/brand-model.js` |
| References, prompts, captions, file names, designs (pure) | `src/platform/studio/studio-model.js` |
| Picture templates (satori trees) | `src/platform/studio/templates.js` |
| Sheet auto-fill (pure) | `src/platform/studio/sheet-fill.js` |
| Screens | `StudioCreate.jsx`, `BrandKit.jsx`, `studio.module.css`, `studio-client.js` |
| Server | `src/platform/server/studio-store.js`, `studio-render.js`, `studio-records.js` |
| Tests | `src/platform/studio/studio.test.js`, `src/platform/server/studio-store.test.js` |

API (all under `/api/businesses/<id>/studio`): `GET` (overview), `GET /logo`,
`POST /brand`, `/logo`, `/logo/make`, `/styles`, `/styles/describe`, `/ideas`,
`/create`, `/picture`, `/paint`, `/render` (PNG), `/video-target`, `/save`; `DELETE /logo`,
`/styles/<styleId>`.

## Later

- "Make my week": a week of posts in one go.
- Short videos made in a style (not only a cover for the owner's video).
- Learning from which designs get picked.
