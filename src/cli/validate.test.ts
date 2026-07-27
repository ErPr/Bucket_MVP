import { test } from "node:test";
import assert from "node:assert/strict";
import { confirmOwnership, validateAnthropicKey, validateTelegramToken } from "./validate.js";

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

test("anthropic key: 200 is valid, 401 is a helpful rejection", async () => {
  const ok = await validateAnthropicKey("sk-ant-good", (async () => new Response("{}", { status: 200 })) as typeof fetch);
  assert.equal(ok.ok, true);

  const bad = await validateAnthropicKey("sk-ant-typo", (async () => new Response("{}", { status: 401 })) as typeof fetch);
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /copy button/);
});

test("anthropic key: network failure explains itself", async () => {
  const res = await validateAnthropicKey("k", (async () => { throw new Error("ENOTFOUND"); }) as typeof fetch);
  assert.equal(res.ok, false);
  assert.match(res.detail, /couldn't reach/);
});

test("telegram token: getMe echoes the bot username back", async () => {
  const res = await validateTelegramToken("123:ABC", (async () =>
    jsonRes({ ok: true, result: { username: "my_bucket_bot" } })) as typeof fetch);
  assert.equal(res.ok, true);
  assert.equal(res.botUsername, "my_bucket_bot");
  assert.match(res.detail, /@my_bucket_bot/);
});

test("telegram token: rejection points at BotFather", async () => {
  const res = await validateTelegramToken("bad", (async () =>
    jsonRes({ ok: false }, 401)) as typeof fetch);
  assert.equal(res.ok, false);
  assert.match(res.detail, /BotFather/);
});

test("ownership: YES from the right user confirms", async () => {
  let call = 0;
  const fake = (async (url: RequestInfo | URL) => {
    const u = String(url);
    if (u.includes("sendMessage")) return jsonRes({ ok: true });
    call++;
    if (call === 1) {
      return jsonRes({
        ok: true,
        result: [
          { update_id: 1, message: { from: { id: 999 }, text: "YES" } },   // wrong user
          { update_id: 2, message: { from: { id: 42 }, text: "maybe" } },  // wrong text
          { update_id: 3, message: { from: { id: 42 }, text: " yes " } },  // right
        ],
      });
    }
    return jsonRes({ ok: true, result: [] });
  }) as typeof fetch;

  const res = await confirmOwnership("t", 42, fake, 5_000, 0);
  assert.equal(res.ok, true);
});

test("ownership: unreachable chat explains START", async () => {
  const fake = (async (url: RequestInfo | URL) =>
    String(url).includes("sendMessage") ? jsonRes({ ok: false }, 400) : jsonRes({ ok: true, result: [] })) as typeof fetch;
  const res = await confirmOwnership("t", 42, fake, 1_000, 0);
  assert.equal(res.ok, false);
  assert.match(res.detail, /START/);
});

test("ownership: timeout without reply fails politely", async () => {
  const fake = (async (url: RequestInfo | URL) =>
    String(url).includes("sendMessage") ? jsonRes({ ok: true }) : jsonRes({ ok: true, result: [] })) as typeof fetch;
  const res = await confirmOwnership("t", 42, fake, 300, 0);
  assert.equal(res.ok, false);
  assert.match(res.detail, /no YES reply/);
});
