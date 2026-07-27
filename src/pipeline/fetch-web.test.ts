import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { extract, fetchArticle, FetchError, MAX_ARTICLE_CHARS } from "./fetch-web.js";

const FIXTURES = join(process.cwd(), "fixtures");

test("extracts article text and title from fixture, dropping nav/footer", () => {
  const html = readFileSync(join(FIXTURES, "article.html"), "utf8");
  const a = extract("https://example.com/x", html);
  assert.match(a.title, /Plain Text Outlives/);
  assert.match(a.text, /plain text has no dependency/);
  assert.doesNotMatch(a.text, /Archive/); // nav stripped
  assert.equal(a.truncated, false);
});

test("fetchArticle supports file:// fixtures without network", async () => {
  const url = pathToFileURL(join(FIXTURES, "article.html")).href;
  const a = await fetchArticle(url);
  assert.match(a.text, /markdown files/i);
});

test("caps content at 25k chars", () => {
  const big = `<html><body><article><h1>Big</h1><p>${"word ".repeat(10_000)}</p></article></body></html>`;
  const a = extract("https://example.com/big", big);
  assert.equal(a.text.length, MAX_ARTICLE_CHARS);
  assert.equal(a.truncated, true);
});

test("HTTP errors raise FetchError", async () => {
  const fake = (async () => new Response("nope", { status: 404 })) as typeof fetch;
  await assert.rejects(() => fetchArticle("https://example.com/gone", fake), FetchError);
});

test("network failure raises FetchError", async () => {
  const fake = (async () => {
    throw new Error("ECONNREFUSED");
  }) as typeof fetch;
  await assert.rejects(() => fetchArticle("https://example.com/x", fake), FetchError);
});

test("successful HTTP fetch extracts content", async () => {
  const html = readFileSync(join(FIXTURES, "article.html"), "utf8");
  const fake = (async () => new Response(html, { status: 200 })) as typeof fetch;
  const a = await fetchArticle("https://example.com/article", fake);
  assert.match(a.text, /plain text/i);
});
