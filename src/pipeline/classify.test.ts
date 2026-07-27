import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "./classify.js";
import type { IncomingMessage } from "../channel/types.js";

function msg(text?: string, attKind?: "image" | "voice" | "video"): IncomingMessage {
  return {
    channel: "test",
    senderId: "1",
    ...(text !== undefined ? { text } : {}),
    attachments: attKind ? [{ kind: attKind, fileId: "f" }] : [],
    receivedAt: new Date().toISOString(),
  };
}

test("article URLs classify as article-url", () => {
  const r = classify(msg("https://example.com/some-post"));
  assert.deepEqual(r, { kind: "article-url", url: "https://example.com/some-post" });
});

test("URL embedded in text still classifies as URL", () => {
  const r = classify(msg("check this out https://example.com/a?b=c"));
  assert.equal(r.kind, "article-url");
});

test("instagram/tiktok/youtube-shorts classify as video-url", () => {
  assert.equal(classify(msg("https://www.instagram.com/reel/xyz/")).kind, "video-url");
  assert.equal(classify(msg("https://www.tiktok.com/@u/video/1")).kind, "video-url");
  assert.equal(classify(msg("https://youtube.com/shorts/abc")).kind, "video-url");
  assert.equal(classify(msg("https://youtu.be/abc")).kind, "video-url");
  assert.equal(classify(msg("https://www.youtube.com/watch?v=abc")).kind, "article-url");
});

test("attachments win over text", () => {
  assert.equal(classify(msg("look at this", "image")).kind, "image");
  assert.equal(classify(msg(undefined, "voice")).kind, "voice");
  assert.equal(classify(msg("https://example.com", "video")).kind, "video");
});

test("commands are detected", () => {
  assert.equal(classify(msg("refine")).kind, "command");
  assert.equal(classify(msg("refile the soup thing to recipes")).kind, "command");
  assert.equal(classify(msg("new category recipes")).kind, "command");
  assert.equal(classify(msg("status")).kind, "command");
  assert.equal(classify(msg("help")).kind, "command");
});

test("questions are detected", () => {
  assert.equal(classify(msg("what have I saved about markdown?")).kind, "question");
  assert.equal(classify(msg("did I save anything about soup")).kind, "question");
  assert.equal(classify(msg("how do wikis work?")).kind, "question");
});

test("plain thoughts are text captures", () => {
  const r = classify(msg("idea: bucket should support digests"));
  assert.equal(r.kind, "text");
});

test("empty message is empty text", () => {
  assert.deepEqual(classify(msg("")), { kind: "text", text: "" });
});
