import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTelegramId, sanitizeSecret, slugifyCategory } from "./sanitize.js";

test("sanitizeSecret strips carriage returns", () => {
  assert.equal(sanitizeSecret("sk-ant-abc123\r"), "sk-ant-abc123");
  assert.equal(sanitizeSecret("sk-\rant-\rabc"), "sk-ant-abc");
});

test("sanitizeSecret strips bracketed-paste escapes", () => {
  // What a web console actually injects: \x1b[200~ ... \x1b[201~
  assert.equal(sanitizeSecret("\x1b[200~sk-ant-key123\x1b[201~"), "sk-ant-key123");
});

test("sanitizeSecret strips ANSI color codes and bare escapes", () => {
  assert.equal(sanitizeSecret("\x1b[0msk-ant-x\x1b[1m"), "sk-ant-x");
  assert.equal(sanitizeSecret("sk\x1b-ant"), "sk-ant");
});

test("sanitizeSecret trims whitespace", () => {
  assert.equal(sanitizeSecret("  token  \n"), "token");
});

test("sanitizeSecret passes clean input through", () => {
  const key = "sk-ant-api03-AbCdEf123456";
  assert.equal(sanitizeSecret(key), key);
});

test("parseTelegramId accepts digits, rejects junk", () => {
  assert.equal(parseTelegramId("123456789"), 123456789);
  assert.equal(parseTelegramId(" 123456789\r"), 123456789);
  assert.equal(parseTelegramId("12a34"), null);
  assert.equal(parseTelegramId(""), null);
  assert.equal(parseTelegramId("-5"), null);
  assert.equal(parseTelegramId("0"), null);
});

test("slugifyCategory normalizes names into safe filenames", () => {
  assert.equal(slugifyCategory("Acquisition Ideas"), "acquisition-ideas");
  assert.equal(slugifyCategory("review-later"), "review-later");
  assert.equal(slugifyCategory("  Health "), "health");
  assert.equal(slugifyCategory("a_b_c"), "a-b-c");
  assert.equal(slugifyCategory("../../etc/passwd"), "etcpasswd");
  assert.equal(slugifyCategory("!!!"), null);
  assert.equal(slugifyCategory(""), null);
});
