import assert from "node:assert/strict";
import test from "node:test";
import {
  bioProblem,
  cleanBio,
  facePrompt,
  lookClash,
  photoPrompt,
  profilePrompt,
  profileProblems,
  readProfile,
  skillOfProfile,
} from "./persona-profile-model.js";

const answer = {
  name: "Riya Sharma",
  bio: "Helping busy women get strong in 30 mins a day 💪 | Mumbai",
  about: "A certified trainer who left a corporate job. Shares quick home workouts.",
  audience: "Working women in Indian cities",
  topics: ["Home workouts", "Desk stretches", "Protein on a budget", "Sleep"],
  voice: "Warm, direct, a bit funny.",
  avoid: "No crash diets, no medical claims.",
  look: { gender: "Woman", age: "29 years", ethnicity: "Indian", skin: "medium brown", hair: "long black hair in a high ponytail", build: "athletic", face: "high cheekbones, wide smile", style: "bright sportswear", signature: "small gold nose stud" },
  scenes: ["Doing squats in a living room", "Stretching at an office desk", "Jogging in a park at sunrise", "Cooking a high-protein breakfast"],
};

test("a written profile is read with a tidy look", () => {
  const { profile, problems } = readProfile(answer);
  assert.deepEqual(problems, []);
  assert.equal(profile.look.gender, "woman");
  assert.equal(profile.look.age, "29");
  assert.equal(profile.scenes.length, 4);
});

test("the bio must not say the persona is AI or virtual", () => {
  assert.ok(bioProblem("Your virtual fitness buddy"));
  assert.ok(bioProblem("AI-generated coach"));
  assert.equal(bioProblem("Helping busy women get strong 💪"), "");
  const { problems } = readProfile({ ...answer, bio: "AI fitness coach for women" });
  assert.ok(problems.some((problem) => /must not mention AI/.test(problem)));
  assert.equal(cleanBio("Strong in 30 mins a day. Virtual coach. Mumbai"), "Strong in 30 mins a day. Mumbai");
});

test("a missing name, topics or scenes are sent back", () => {
  const { problems } = readProfile({ ...answer, name: "Riya", topics: ["One"], scenes: [] });
  assert.equal(problems.length, 3);
});

test("a look too close to another persona's, or the same name, is sent back", () => {
  const { profile } = readProfile(answer);
  const twin = { name: "Ananya Rao", look: { ...profile.look, age: "27", hair: "black hair, shoulder length", signature: "silver hoops" } };
  const different = { name: "Arjun Menon", look: { ...profile.look, gender: "man", hair: "short curly hair" } };
  assert.equal(lookClash({ ...profile.look, name: profile.name }, [different]), "");
  assert.equal(lookClash({ ...profile.look, name: profile.name }, [twin]), "Ananya Rao");
  assert.equal(lookClash({ ...profile.look, name: "Riya Sharma" }, [{ name: "riya sharma", look: null }]), "riya sharma");
  assert.match(profileProblems(profile, [twin])[0], /looks too much like Ananya Rao/);
});

test("the AI is told how the other personas look, and to look different", () => {
  const prompt = profilePrompt("Fitness influencer", [{ name: "Ananya Rao", look: readProfile(answer).profile.look }], ["Fix this"]);
  assert.match(prompt, /Ananya Rao: woman, 29, Indian/);
  assert.match(prompt, /look clearly different/);
  assert.match(prompt, /Never mention AI/);
  assert.match(prompt, /- Fix this/);
});

test("picture prompts describe the same person", () => {
  const { look } = readProfile(answer).profile;
  assert.match(facePrompt(look), /29-year-old Indian woman, medium brown skin, long black hair in a high ponytail/);
  assert.match(photoPrompt(look, "Jogging in a park."), /small gold nose stud.*Jogging in a park\./);
});

test("the persona's skill comes from the profile", () => {
  const skill = skillOfProfile(readProfile(answer).profile);
  assert.match(skill, /^# Riya Sharma/);
  assert.match(skill, /- Desk stretches/);
  assert.match(skill, /Bio: Helping busy women/);
});
