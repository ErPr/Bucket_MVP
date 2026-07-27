import { test } from "node:test";
import assert from "node:assert/strict";
import { TelegramChannel } from "./telegram.js";
import { Logger } from "../log.js";

const OWNER = 123456789;

function makeChannel(logged: { event: string; fields: Record<string, unknown> }[]) {
  const logger = new Logger(null);
  const origLog = logger.log.bind(logger);
  logger.log = (event, fields = {}) => {
    logged.push({ event, fields });
    // swallow stdout noise in tests
  };
  void origLog;
  return new TelegramChannel("test-token", OWNER, logger);
}

test("messages from the owner become IncomingMessage", () => {
  const logged: { event: string; fields: Record<string, unknown> }[] = [];
  const ch = makeChannel(logged);
  const incoming = ch.toIncoming({
    message_id: 1,
    from: { id: OWNER },
    chat: { id: OWNER },
    text: "hello bucket",
  });
  assert.ok(incoming);
  assert.equal(incoming.text, "hello bucket");
  assert.equal(incoming.senderId, String(OWNER));
  assert.equal(incoming.channel, "telegram");
});

test("messages from anyone else are dropped and logged", () => {
  const logged: { event: string; fields: Record<string, unknown> }[] = [];
  const ch = makeChannel(logged);
  const incoming = ch.toIncoming({
    message_id: 2,
    from: { id: 999 },
    chat: { id: 999 },
    text: "let me in",
  });
  assert.equal(incoming, null);
  const drop = logged.find((l) => l.event === "telegram.dropped_non_owner");
  assert.ok(drop, "drop was not logged");
  assert.equal(drop.fields.senderId, 999);
});

test("messages with no sender are dropped", () => {
  const logged: { event: string; fields: Record<string, unknown> }[] = [];
  const ch = makeChannel(logged);
  assert.equal(
    ch.toIncoming({ message_id: 3, chat: { id: 1 }, text: "anon" }),
    null,
  );
});

test("photo messages map to image attachment (largest size) with caption", () => {
  const ch = makeChannel([]);
  const incoming = ch.toIncoming({
    message_id: 4,
    from: { id: OWNER },
    chat: { id: OWNER },
    caption: "look at this",
    photo: [
      { file_id: "small", width: 90 },
      { file_id: "big", width: 800 },
      { file_id: "medium", width: 320 },
    ],
  });
  assert.ok(incoming);
  assert.equal(incoming.text, "look at this");
  assert.deepEqual(incoming.attachments, [{ kind: "image", fileId: "big" }]);
});

test("voice messages map to voice attachment", () => {
  const ch = makeChannel([]);
  const incoming = ch.toIncoming({
    message_id: 5,
    from: { id: OWNER },
    chat: { id: OWNER },
    voice: { file_id: "v1", mime_type: "audio/ogg" },
  });
  assert.ok(incoming);
  assert.deepEqual(incoming.attachments, [
    { kind: "voice", fileId: "v1", mimeType: "audio/ogg" },
  ]);
});

test("long-poll loop delivers owner messages and drops others (fake API)", async () => {
  const logged: { event: string; fields: Record<string, unknown> }[] = [];
  const logger = new Logger(null);
  logger.log = (event, fields = {}) => void logged.push({ event, fields });

  let call = 0;
  const sent: string[] = [];
  const fakeFetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/getUpdates")) {
      call++;
      if (call === 1) {
        return jsonResponse({
          ok: true,
          result: [
            { update_id: 10, message: { message_id: 1, from: { id: OWNER }, chat: { id: OWNER }, text: "ping" } },
            { update_id: 11, message: { message_id: 2, from: { id: 666 }, chat: { id: 666 }, text: "intruder" } },
          ],
        });
      }
      // Second poll: hang until aborted (like a real long poll).
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }
    if (u.includes("/sendMessage")) {
      sent.push(JSON.parse(String(init?.body)).text as string);
      return jsonResponse({ ok: true, result: {} });
    }
    throw new Error(`unexpected url ${u}`);
  }) as typeof fetch;

  const ch = new TelegramChannel("t", OWNER, logger, fakeFetch, 1);
  const received: string[] = [];
  const loop = ch.start(async (msg) => {
    received.push(msg.text ?? "");
    await ch.send(`echo: ${msg.text}`);
    ch.stop(); // one round is enough for the test
  });
  await loop;

  assert.deepEqual(received, ["ping"]);
  assert.deepEqual(sent, ["echo: ping"]);
  assert.ok(logged.some((l) => l.event === "telegram.dropped_non_owner"));
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
