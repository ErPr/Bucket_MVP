import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigError, loadConfig, validateConfig, FALLBACK_CATEGORY } from "./config.js";

const VALID = {
  anthropicApiKey: "sk-ant-test",
  telegramBotToken: "123:ABC",
  ownerTelegramId: 123456789,
  categories: [{ name: "projects", hint: "stuff" }],
};

test("validateConfig accepts a minimal valid config and applies defaults", () => {
  const c = validateConfig(VALID);
  assert.equal(c.ownerTelegramId, 123456789);
  assert.equal(c.spendCeilingUsd, 20);
  assert.equal(c.timezone, "UTC");
  assert.ok(c.model.length > 0);
});

test("review-later fallback category always exists", () => {
  const c = validateConfig(VALID);
  assert.ok(c.categories.some((cat) => cat.name === FALLBACK_CATEGORY));
});

test("missing fields are rejected", () => {
  assert.throws(() => validateConfig({}), ConfigError);
  assert.throws(() => validateConfig({ ...VALID, anthropicApiKey: "" }), ConfigError);
  assert.throws(() => validateConfig({ ...VALID, ownerTelegramId: "not-a-number" }), ConfigError);
});

test("secrets containing paste-junk are rejected with a helpful error", () => {
  assert.throws(
    () => validateConfig({ ...VALID, anthropicApiKey: "sk-ant\r-test" }),
    /control characters/,
  );
});

test("loadConfig rejects world-readable config files", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bucket-cfg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const p = join(dir, "config.json");
  writeFileSync(p, JSON.stringify(VALID));
  chmodSync(p, 0o644);
  assert.throws(() => loadConfig(p), /readable by others/);

  chmodSync(p, 0o600);
  const c = loadConfig(p);
  assert.equal(c.anthropicApiKey, "sk-ant-test");
});

test("loadConfig explains missing config", () => {
  assert.throws(() => loadConfig("/nonexistent/config.json"), /bucket init/);
});
