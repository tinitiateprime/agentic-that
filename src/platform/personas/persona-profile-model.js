// A persona's profile, made from one line about their role: the AI writes the
// name, bio, topics, voice and how they look; Higgsfield makes a face to pick
// and four photos of that same person. Everything here is pure.
//
// Every persona must look like a different person: the look of each other
// persona goes into the AI's brief, and a look too close to one of them is
// sent back once to be changed.

import { randomUUID } from "node:crypto";
import { skillFromAnswers } from "../../../services/publishing/queue-runner/shared/personas.js";

export const PHOTO_COUNT = 4;
export const FACE_COUNT = 4;
/** Higgsfield keeps pictures for 7 days; a draft lives as long. */
export const DRAFT_KEEP_MS = 7 * 24 * 60 * 60_000;
/** Learning a face normally takes minutes; after this it's given up. */
export const LEARN_LIMIT_MS = 45 * 60_000;
export const MAX_DRAFTS = 12;

const text = (value, limit) => String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, limit);

export class ProfileInputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const LOOK_FIELDS = ["gender", "age", "ethnicity", "skin", "hair", "build", "face", "style", "signature"];

// ---------------------------------------------------------------------------
// Bio: plain, like a real person's. No "AI", "virtual" or the like.

const MADE_UP_WORDS = /\b(a\.?i\.?|artificial intelligence|ai[- ]generated|generated|virtual|digital (?:human|creator|persona|influencer)|avatar|cgi|synthetic|not a real|fictional|bot)\b/i;

export function bioProblem(bio) {
  return MADE_UP_WORDS.test(String(bio || "")) ? "The bio mentions AI or being virtual." : "";
}

/** Drops any sentence or line of the bio that says it's made up. */
export function cleanBio(bio) {
  const parts = String(bio || "").split(/(?<=[.!?|•\n])\s*/).filter((part) => !MADE_UP_WORDS.test(part));
  return text(parts.join(" ").replace(/\s+([.!?])/g, "$1"), 160);
}

// ---------------------------------------------------------------------------
// The AI's brief

function lookLine(look) {
  if (!look) return "";
  return LOOK_FIELDS.map((field) => look[field]).filter(Boolean).join(", ");
}

/** What the AI is told about the other personas, so this one looks like nobody else. */
export function othersBrief(others) {
  return others
    .map((other) => `- ${other.name}${other.look ? `: ${lookLine(other.look)}` : " (look not known)"}`)
    .join("\n");
}

export function profilePrompt(description, others, problems = []) {
  return [
    "You create a social media persona for a company's marketing: a believable person who posts in the role below.",
    `Role: ${text(description, 400)}`,
    "",
    "Write it as JSON with these fields:",
    '- "name": a realistic full name that fits where this person would live, given the role (first and last name).',
    '- "bio": an Instagram-style bio, at most 150 characters, in the first person or as a tagline, the way a real person writes it. Emojis are fine. Never mention AI, being virtual, generated, an avatar or anything like that.',
    '- "about": 2 sentences: who they are, their background and why people follow them.',
    '- "audience": who their posts are for.',
    '- "topics": 4 to 6 short topics they post about.',
    '- "voice": how they sound, in one sentence.',
    '- "avoid": what they must never say or do, in one sentence (no false claims, no medical or money promises).',
    '- "look": how they look, as an object with "gender" (woman or man), "age" (a number), "ethnicity", "skin" (tone), "hair" (colour, length, style), "build", "face" (2–3 distinctive features), "style" (what they usually wear), "signature" (one detail people would recognise them by, like a nose stud or round glasses).',
    "  The look must fit the role and the audience.",
    '- "scenes": 4 different everyday photos of them that fit the role, each one sentence: where they are and what they\'re doing (for example coaching in a gym, cooking at home, walking in a park, at a café with a laptop). Mix close and wider shots.',
    "",
    others.length
      ? `These personas already exist. The new one must look clearly different from every one of them: a different combination of gender, age, ethnicity, hair and signature detail, and a different name.\n${othersBrief(others)}`
      : "",
    problems.length ? `Fix these problems from the last try:\n${problems.map((problem) => `- ${problem}`).join("\n")}` : "",
    "Answer with the JSON object only.",
  ].filter(Boolean).join("\n");
}

function list(value, limit, size) {
  const items = Array.isArray(value) ? value : String(value || "").split(/\s*[;\n]\s*/);
  return items.map((item) => text(item, size)).filter(Boolean).slice(0, limit);
}

/** The AI's answer as a profile, or a ProfileInputError listing what's wrong. */
export function readProfile(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  const look = {};
  for (const field of LOOK_FIELDS) look[field] = text(value.look?.[field], 120);
  look.age = String(Math.max(18, Math.min(80, Math.round(Number(String(look.age).match(/\d+/)?.[0]) || 30))));
  look.gender = /^(f|w)/i.test(look.gender) ? "woman" : /^m/i.test(look.gender) ? "man" : look.gender || "woman";
  const profile = {
    name: text(value.name, 80).replace(/\s+/g, " "),
    bio: text(value.bio, 200),
    about: text(value.about, 700),
    audience: text(value.audience, 300),
    topics: list(value.topics, 6, 80),
    voice: text(value.voice, 300),
    avoid: text(value.avoid, 300),
    look,
    scenes: list(value.scenes, PHOTO_COUNT, 240),
  };
  const problems = [];
  if (!profile.name || profile.name.split(" ").length < 2) problems.push("Give a first and last name.");
  if (!profile.bio) problems.push("Write the bio.");
  if (profile.bio.length > 160) problems.push("The bio is longer than 150 characters.");
  if (bioProblem(profile.bio)) problems.push("The bio must not mention AI, being virtual, generated or an avatar.");
  if (profile.topics.length < 3) problems.push("Give 4 to 6 topics.");
  if (!look.hair || !look.ethnicity || !look.face) problems.push("Describe the look fully: ethnicity, hair and face.");
  if (profile.scenes.length < PHOTO_COUNT) problems.push(`Give ${PHOTO_COUNT} photo scenes.`);
  return { profile, problems };
}

const ageBand = (age) => Math.floor((Number(age) || 30) / 10);
const firstWord = (value) => String(value || "").toLowerCase().match(/[a-z]+/g)?.find((word) => !["long", "short", "medium", "shoulder", "length", "wavy", "straight", "curly", "thick", "neat", "dark", "light"].includes(word)) || "";

/** The other persona this look is too close to, if any. */
export function lookClash(look, others) {
  for (const other of others) {
    if (other.name && other.name.toLowerCase() === String(look?.name || "").toLowerCase()) return other.name;
    const theirs = other.look;
    if (!theirs) continue;
    const sameKind = theirs.gender === look.gender && ageBand(theirs.age) === ageBand(look.age) && firstWord(theirs.ethnicity) === firstWord(look.ethnicity);
    if (sameKind && firstWord(theirs.hair) === firstWord(look.hair)) return other.name;
    if (sameKind && theirs.signature && theirs.signature.toLowerCase() === String(look.signature).toLowerCase()) return other.name;
  }
  return "";
}

/** Problems that make a written profile not good enough, including looking like someone else. */
export function profileProblems(profile, others) {
  const problems = [];
  const clash = lookClash({ ...profile.look, name: profile.name }, others);
  if (clash) problems.push(`${profile.name} looks too much like ${clash} (or has the same name). Change the gender, age, ethnicity, hair or signature detail so they're clearly a different person, and use a different name.`);
  return problems;
}

// ---------------------------------------------------------------------------
// Picture prompts

function person(look) {
  return `a ${look.age}-year-old ${look.ethnicity} ${look.gender}, ${look.skin ? `${look.skin} skin, ` : ""}${look.hair}, ${look.build ? `${look.build} build, ` : ""}${look.face}${look.signature ? `, ${look.signature}` : ""}`;
}

export function facePrompt(look) {
  return `Profile picture photo of ${person(look)}, wearing ${look.style || "everyday clothes"}. Head and shoulders, looking at the camera with a natural friendly expression, soft daylight, simple softly blurred background, sharp focus on the face, realistic skin texture, shot on a phone, no text, no watermark.`;
}

export function photoPrompt(look, scene) {
  return `Candid photo of ${person(look)}, wearing ${look.style || "everyday clothes"}. ${scene} Natural light, realistic, real-life setting, shot on a phone, no text, no watermark.`;
}

/** Gemini: one of the face options (each a little different). */
export function geminiFacePrompt(look, index) {
  const takes = ["", " Slight smile.", " Three-quarter angle.", " Outdoors, soft shade."];
  return `${facePrompt(look)}${takes[index % takes.length]} A real photograph, not an illustration.`;
}

/** Gemini: a photo of the person in the reference picture. */
export function geminiPhotoPrompt(look, scene) {
  return `The attached photo shows one person. Make a new photo of exactly this same person: the same face, features, skin tone and hair, so anyone would recognise them. ${photoPrompt(look, scene)} A real photograph, not an illustration. Only this one person is the subject.`;
}

export const PROVIDERS = ["gemini", "higgsfield"];
export const PROVIDER_LABELS = { gemini: "Gemini", higgsfield: "Higgsfield" };

/** Pictures Gemini made are kept in private storage, named after the draft. */
export const storedName = (draftId, tag) => `persona-draft-${draftId}-${tag}.jpg`;
export const STORED = "stored:";

/** Where the page shows a draft's picture. */
export function imageAddress(draftId, value) {
  if (!value) return "";
  return String(value).startsWith(STORED)
    ? `/api/personas/profiles/${encodeURIComponent(draftId)}/image/${encodeURIComponent(String(value).slice(STORED.length))}`
    : value;
}

/** The persona's skill (its "brain") from the profile. */
export function skillOfProfile(profile) {
  return skillFromAnswers(profile.name, {
    about: [profile.about, profile.bio ? `Bio: ${profile.bio}` : ""].filter(Boolean).join("\n"),
    audience: profile.audience,
    topics: profile.topics.join("; "),
    voice: profile.voice,
    avoid: profile.avoid,
  });
}

/** profile.txt in the persona's Drive folder. */
export function profileText(profile) {
  return [
    profile.name,
    "",
    "Bio",
    profile.bio,
    "",
    "About",
    profile.about,
    "",
    "Topics",
    ...profile.topics.map((topic) => `- ${topic}`),
    "",
    "Voice",
    profile.voice,
    "",
    "Files",
    "profile photo: the picture for the account",
    ...Array.from({ length: PHOTO_COUNT }, (_, index) => `photo ${index + 1}: ready to post`),
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Drafts. Stages:
//   faces     the face options are being made
//   pick      choose a face (or ask for new ones)
//   learning  Higgsfield is learning the chosen face
//   photos    the four photos are being made
//   review    check everything, change the words, then save

export function newDraft({ description, profile, userId, now, provider = "higgsfield" }) {
  const stamp = new Date(now).toISOString();
  return {
    id: `profile_${randomUUID().replace(/-/g, "").slice(0, 20)}`,
    description: text(description, 400),
    profile,
    provider: PROVIDERS.includes(provider) ? provider : "higgsfield",
    stage: "faces",
    faces: { round: 1, requestId: "", images: [] },
    faceIndex: null,
    character: null,
    photos: { round: 0, requests: [] },
    error: "",
    createdByUserId: userId || null,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

/** Changes the words of a profile (name, bio, topics…) before it's saved. */
export function editProfile(profile, input) {
  const next = { ...profile };
  if (input.name !== undefined) {
    next.name = text(input.name, 80).replace(/\s+/g, " ");
    if (!next.name) throw new ProfileInputError("Give the persona a name.");
  }
  if (input.bio !== undefined) {
    next.bio = text(input.bio, 200);
    if (next.bio.length > 160) throw new ProfileInputError("Keep the bio to 150 characters.");
  }
  if (input.about !== undefined) next.about = text(input.about, 700);
  if (input.voice !== undefined) next.voice = text(input.voice, 300);
  if (input.topics !== undefined) next.topics = list(input.topics, 6, 80);
  return next;
}

export function draftView(draft) {
  const show = (value) => imageAddress(draft.id, value);
  const photos = draft.photos.requests.map((request) => request.images[0] || "").filter(Boolean).map(show);
  return {
    id: draft.id,
    description: draft.description,
    stage: draft.stage,
    profile: {
      name: draft.profile.name,
      bio: draft.profile.bio,
      about: draft.profile.about,
      topics: draft.profile.topics,
      voice: draft.profile.voice,
      look: draft.profile.look,
    },
    provider: draft.provider || "higgsfield",
    faces: draft.faces.images.map(show),
    face: draft.faceIndex !== null ? show(draft.faces.images[draft.faceIndex] || "") : "",
    photos,
    photosWanted: draft.photos.requests.length || PHOTO_COUNT,
    error: draft.error,
    working: ["faces", "learning", "photos"].includes(draft.stage),
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
  };
}

/** What a saved persona keeps of its profile. */
export function savedProfile(draft, drive) {
  const [profilePhoto, ...photos] = drive.files.filter((file) => !file.name.endsWith(".txt"));
  return {
    bio: draft.profile.bio,
    about: draft.profile.about,
    topics: draft.profile.topics,
    look: draft.profile.look,
    characterId: draft.character?.id || "",
    folderUrl: drive.folderUrl,
    photoFileId: profilePhoto?.id || "",
    photoFileIds: photos.map((file) => file.id),
    savedAt: new Date().toISOString(),
  };
}
