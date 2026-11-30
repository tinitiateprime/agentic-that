import assert from "node:assert/strict";
import test from "node:test";
import { isCreatePostRequest, postLinkFromCreateReply } from "./services/post-link-capture.js";

test("recognises each app's create-post request only", () => {
  assert.equal(isCreatePostRequest("youtube", "https://www.youtube.com/youtubei/v1/backstage/create_post?prettyPrint=false", "POST", "{}"), true);
  assert.equal(isCreatePostRequest("youtube", "https://www.youtube.com/youtubei/v1/browse", "POST", "{}"), false);
  assert.equal(isCreatePostRequest("instagram", "https://www.instagram.com/api/v1/media/configure/", "POST", ""), true);
  assert.equal(isCreatePostRequest("instagram", "https://www.instagram.com/api/v1/media/configure_to_clips/", "POST", ""), true);
  assert.equal(isCreatePostRequest("instagram", "https://www.instagram.com/graphql/query", "POST", "fb_api_req_friendly_name=PolarisFeedQuery"), false);
  assert.equal(isCreatePostRequest("facebook", "https://www.facebook.com/api/graphql/", "POST", "fb_api_req_friendly_name=ComposerStoryCreateMutation&x=1"), true);
  assert.equal(isCreatePostRequest("facebook", "https://www.facebook.com/api/graphql/", "POST", "fb_api_req_friendly_name=CometUFIFeedbackReactMutation"), false);
  assert.equal(isCreatePostRequest("facebook", "https://www.facebook.com/api/graphql/", "GET", "fb_api_req_friendly_name=ComposerStoryCreateMutation"), false);
  assert.equal(isCreatePostRequest("linkedin", "https://www.linkedin.com/x", "POST", ""), false);
});

test("reads the new YouTube community post", () => {
  const reply = '{"actions":[{"createBackstagePostAction":{"backstagePostThreadRenderer":{"post":{"backstagePostRenderer":{"postId":"UgkxAbCdEfGhIjKlMnOp","contentText":{}}}}}}]}';
  assert.equal(postLinkFromCreateReply("youtube", reply), "https://www.youtube.com/post/UgkxAbCdEfGhIjKlMnOp");
});

test("reads the new Instagram post", () => {
  const reply = '{"media":{"pk":"3512","id":"3512_77","code":"DFx_Ab-12cd","caption":{"text":"hi"}},"status":"ok"}';
  assert.equal(postLinkFromCreateReply("instagram", reply), "https://www.instagram.com/p/DFx_Ab-12cd/");
});

test("recognises X and LinkedIn create-post requests", () => {
  assert.equal(isCreatePostRequest("x", "https://x.com/i/api/graphql/abc123/CreateTweet", "POST", "{}"), true);
  assert.equal(isCreatePostRequest("x", "https://x.com/i/api/graphql/abc123/CreateNoteTweet?x=1", "POST", "{}"), true);
  assert.equal(isCreatePostRequest("x", "https://x.com/i/api/graphql/abc123/CreateTweetDownvote", "POST", "{}"), false);
  assert.equal(isCreatePostRequest("x", "https://x.com/i/api/graphql/abc123/HomeTimeline", "POST", "{}"), false);
  assert.equal(isCreatePostRequest("linkedin", "https://www.linkedin.com/voyager/api/graphql?action=execute&queryId=voyagerContentcreationDashShares.9f1c", "POST", "{}"), true);
  assert.equal(isCreatePostRequest("linkedin", "https://www.linkedin.com/voyager/api/contentcreation/normShares", "POST", "{}"), true);
  assert.equal(isCreatePostRequest("linkedin", "https://www.linkedin.com/voyager/api/feed/updates", "POST", "{}"), false);
});

test("reads the new X post, not the author's id", () => {
  const reply = '{"data":{"create_tweet":{"tweet_results":{"result":{"rest_id":"2127274049244180714","core":{"user_results":{"result":{"rest_id":"1500000000000000000"}}}}}}}}';
  assert.equal(postLinkFromCreateReply("x", reply), "https://x.com/i/status/2127274049244180714");
  const typed = '{"data":{"notetweet_create":{"tweet_results":{"result":{"__typename":"Tweet","rest_id":"2127274049244180999"}}}}}';
  assert.equal(postLinkFromCreateReply("x", typed), "https://x.com/i/status/2127274049244180999");
  assert.equal(postLinkFromCreateReply("x", '{"errors":[{"message":"duplicate"}]}'), "");
});

test("reads the new LinkedIn post, preferring its activity", () => {
  const reply = '{"value":{"entityUrn":"urn:li:share:7533039865123456789","updateUrn":"urn:li:activity:7533039866184552448"}}';
  assert.equal(postLinkFromCreateReply("linkedin", reply), "https://www.linkedin.com/feed/update/urn:li:activity:7533039866184552448/");
  assert.equal(postLinkFromCreateReply("linkedin", '{"value":{"urn":"urn:li:ugcPost:7533039865123456700"}}'), "https://www.linkedin.com/feed/update/urn:li:ugcPost:7533039865123456700/");
});

test("reads the new Facebook post from its url, or its id", () => {
  const withUrl = 'for (;;);{"data":{"story_create":{"story":{"id":"Uzpf","url":"https:\\/\\/www.facebook.com\\/agent01\\/posts\\/pfbid02abcXYZ","legacy_story_hideable_id":"1"}}}}';
  assert.equal(postLinkFromCreateReply("facebook", withUrl), "https://www.facebook.com/agent01/posts/pfbid02abcXYZ");
  const profileUrlOnly = '{"data":{"story_create":{"story":{"url":"https:\\/\\/www.facebook.com\\/agent01","post_id":"1234567890123"}}}}';
  assert.equal(postLinkFromCreateReply("facebook", profileUrlOnly), "https://www.facebook.com/1234567890123");
  assert.equal(postLinkFromCreateReply("facebook", '{"data":{}}'), "");
});
