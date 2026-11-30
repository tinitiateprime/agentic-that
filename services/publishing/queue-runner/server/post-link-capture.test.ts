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

test("reads the new Facebook post from its url, or its id", () => {
  const withUrl = 'for (;;);{"data":{"story_create":{"story":{"id":"Uzpf","url":"https:\\/\\/www.facebook.com\\/agent01\\/posts\\/pfbid02abcXYZ","legacy_story_hideable_id":"1"}}}}';
  assert.equal(postLinkFromCreateReply("facebook", withUrl), "https://www.facebook.com/agent01/posts/pfbid02abcXYZ");
  const profileUrlOnly = '{"data":{"story_create":{"story":{"url":"https:\\/\\/www.facebook.com\\/agent01","post_id":"1234567890123"}}}}';
  assert.equal(postLinkFromCreateReply("facebook", profileUrlOnly), "https://www.facebook.com/1234567890123");
  assert.equal(postLinkFromCreateReply("facebook", '{"data":{}}'), "");
});
