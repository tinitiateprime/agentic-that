import assert from "node:assert/strict";
import test from "node:test";
import { commentSnippet, isReplyCreateRequest, replyLinkFromResponse, replyRefusal } from "./services/comment-reply.js";

test("each app's create-comment request is recognised, and nothing else", () => {
  assert.equal(isReplyCreateRequest("youtube", "https://www.youtube.com/youtubei/v1/comment/create_comment_reply?prettyPrint=false", "POST", ""), true);
  assert.equal(isReplyCreateRequest("youtube", "https://www.youtube.com/youtubei/v1/next", "POST", ""), false);
  assert.equal(isReplyCreateRequest("instagram", "https://www.instagram.com/api/v1/web/comments/3712/add/", "POST", ""), true);
  assert.equal(isReplyCreateRequest("facebook", "https://www.facebook.com/api/graphql/", "POST", "fb_api_req_friendly_name=useCometUFICreateCommentMutation&x=1"), true);
  assert.equal(isReplyCreateRequest("facebook", "https://www.facebook.com/api/graphql/", "POST", "fb_api_req_friendly_name=CometUFIFeedbackReactMutation"), false);
  assert.equal(isReplyCreateRequest("x", "https://x.com/i/api/graphql/abc/CreateTweet", "POST", ""), true);
  assert.equal(isReplyCreateRequest("linkedin", "https://www.linkedin.com/voyager/api/voyagerSocialDashNormComments?decorationId=x", "POST", ""), true);
  assert.equal(isReplyCreateRequest("x", "https://x.com/i/api/graphql/abc/CreateTweet", "GET", ""), false);
});

test("X's answer gives the reply's link; refusals are recognised", () => {
  assert.equal(replyLinkFromResponse("x", '{"data":{"create_tweet":{"tweet_results":{"result":{"rest_id":"2126999999999999999","core":{}}}}}}'), "https://x.com/i/status/2126999999999999999");
  assert.equal(replyLinkFromResponse("youtube", "{}"), "");
  // X can wrap the new post; the author's id comes after it.
  assert.equal(replyLinkFromResponse("x", '{"data":{"create_tweet":{"tweet_results":{"result":{"__typename":"TweetWithVisibilityResults","tweet":{"rest_id":"2127000000000000001","core":{"user_results":{"result":{"rest_id":"1900000000000000000"}}}}}}}}}'), "https://x.com/i/status/2127000000000000001");
  assert.equal(replyRefusal("x", 200, '{"errors":[{"message":"You are over the daily limit"}]}'), "X refused the reply: You are over the daily limit");
  assert.equal(replyRefusal("x", 200, '{"data":{"create_tweet":{}},"errors":[{"message":"minor"}]}'), "");
  assert.equal(replyRefusal("instagram", 200, '{"status":"fail","message":"feedback_required"}'), "Instagram refused the reply: feedback_required");
  assert.equal(replyRefusal("facebook", 500, ""), "Facebook refused the reply (error 500).");
  assert.equal(replyRefusal("youtube", 200, '{"actions":[]}'), "");
});

test("the comment is found by a plain piece of its first line", () => {
  assert.equal(commentSnippet("want to learn snowflake, please help me👏🏿"), "want to learn snowflake, please help me");
  assert.equal(commentSnippet("\n  Great breakdown! Step 3 is so underrated and nobody talks about it enough honestly\nsecond line"), "Great breakdown! Step 3 is so underrated and nobody talks ab");
  assert.equal(commentSnippet("🔥🔥"), "🔥🔥");
});

test("the commenter is recognised by their handle and their name", async () => {
  const { authorTokens } = await import("./services/comment-reply.js");
  assert.deepEqual(authorTokens("Kaushik (@seernu293)"), ["seernu293", "kaushik"]);
  assert.deepEqual(authorTokens("@AhhahaJahahsha"), ["ahhahajahahsha"]);
  assert.deepEqual(authorTokens("Hello Uhfh"), ["hello uhfh"]);
  assert.deepEqual(authorTokens("rajanirudh351"), ["rajanirudh351"]);
  assert.deepEqual(authorTokens(""), []);
});
