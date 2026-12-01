import assert from "node:assert/strict";
import test from "node:test";
import { parseReplyIdeas, replyIdeasPrompt } from "./reply-prompt.js";

test("the reply prompt names the comment, the post, the brand and the format", () => {
  const prompt = replyIdeasPrompt({
    platform: "x", comment: "need help please reply", authorName: "Kaushik", postText: "SQL joins explained",
    brandName: "Tinitiate", businessDetails: "Online data courses", examples: ["Thanks so much! DM us anytime."], count: 3,
  });
  assert.match(prompt, /brand "Tinitiate" on X/);
  assert.match(prompt, /from Kaushik: "need help please reply"/);
  assert.match(prompt, /The post: "SQL joins explained"/);
  assert.match(prompt, /under 240 characters/);
  assert.match(prompt, /• Thanks so much! DM us anytime\./);
  assert.match(prompt, /REPLY 1: <the reply>\nREPLY 2: <the reply>\nREPLY 3: <the reply>$/);
  assert.doesNotMatch(prompt, /\n\n\n/);
});

test("replies are read from the answer, even with markdown, quotes and line breaks", () => {
  const answer = [
    "Here you go:",
    "**REPLY 1:** \"Thanks a lot, Kaushik! 🙌\"",
    "REPLY 2: Happy to help — send us a message and",
    "we'll sort it out.",
    "REPLY 3) Great question! Which part is unclear?",
  ].join("\n");
  assert.deepEqual(parseReplyIdeas(answer, 3), [
    "Thanks a lot, Kaushik! 🙌",
    "Happy to help — send us a message and we'll sort it out.",
    "Great question! Which part is unclear?",
  ]);
});

test("no replies in the answer gives an empty list, and duplicates are dropped", () => {
  assert.deepEqual(parseReplyIdeas("Sorry, I can't help with that."), []);
  assert.deepEqual(parseReplyIdeas("REPLY 1: Thanks!\nREPLY 2: Thanks!\nREPLY 3: Cheers!"), ["Thanks!", "Cheers!"]);
});
