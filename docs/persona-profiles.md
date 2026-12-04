# Personas: create a persona from a role

Personas → **Create from a role**. Type the role, e.g. "fitness influencer for
busy working women in India", and AgenticThat:

1. **Writes the profile** with Gemini: name, a short bio (never mentions AI or
   being virtual), about, topics, voice, and how the person looks. The looks of
   the workspace's other personas are part of the brief, and a look too close to
   one of them (same gender, age range, ethnicity and hair, or the same name) is
   sent back once to be changed, so every persona is a different person.
2. **Makes 4 faces** with Higgsfield Soul V2 to pick from (or ask for new ones).
3. **Learns the chosen face** (a Higgsfield Soul ID), so every photo shows that
   same person. This takes a few minutes; the page can be left and reopened.
4. **Makes 4 photos** of them in everyday scenes that fit the role.
5. **Review**: change the name, bio, about, topics or voice; make new photos;
   pick a different face; or throw it away.
6. **Save**: the profile photo, the 4 photos and `profile.txt` go into Google
   Drive at `AgenticThat – <company>/Personas/<name>/`, and the persona is
   created with a skill written from the profile (the first week's posts wait
   for a check). The persona gets a **Profile** tab with the photos and a link
   to the Drive folder.

## Needs

- `HIGGSFIELD_API_KEY` (the key as Higgsfield shows it), or `HIGGSFIELD_API_KEY_ID` and `HIGGSFIELD_API_KEY_SECRET` (server only).
- `GEMINI_API_KEY` (already used by Website Studio).
- Google connected and the posting sheet made on Publishing → Google Sheet:
  the photos are saved in that AgenticThat folder.

Higgsfield keeps pictures for 7 days, so an unsaved draft lasts 7 days.
Videos (HeyGen) and voice (ElevenLabs) come later.

## Code

- `src/platform/personas/persona-profile-model.js`: prompts, checks, drafts (pure).
- `src/platform/server/persona-profile-store.js`: the steps, per workspace.
- `src/platform/server/higgsfield-api.js`: Higgsfield calls.
- `/api/personas/profiles…` in `app/api/personas/[[...path]]/route.js`.
- `src/platform/personas/PersonaProfileMaker.jsx`: the page.
