import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MarkdownStore, StoreError } from "./markdown.js";

function tempStore(): { store: MarkdownStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "bucket-store-"));
  return { store: new MarkdownStore(dir), dir };
}

test("appendEntry creates category file with header and §6 entry format", (t) => {
  const { store, dir } = tempStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const res = store.appendEntry("reading", {
    id: "cap_TEST1",
    summary: "A useful article about markdown longevity.\nWorth rereading.",
    source: "https://example.com/article",
    date: "2026-07-26",
    tokens: 4812,
    costUsd: 0.03,
  });

  assert.equal(res.file, "reading.md");
  assert.equal(res.heading, "## 2026-07-26 (1)");
  const content = readFileSync(join(dir, "notes", "reading.md"), "utf8");
  assert.match(content, /^# reading\n/);
  assert.match(content, /## 2026-07-26 \(1\)\n/);
  assert.match(content, /A useful article about markdown longevity\./);
  assert.match(content, /Source: https:\/\/example\.com\/article\n/);
  assert.match(content, /<!-- id:cap_TEST1 tokens:4812 cost:\$0\.03 -->/);
});

test("appendEntry is append-only and numbers same-date entries", (t) => {
  const { store, dir } = tempStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  store.appendEntry("projects", {
    id: "cap_A", summary: "First.", source: "voice note", date: "2026-07-26",
  });
  const before = readFileSync(join(dir, "notes", "projects.md"), "utf8");
  const res2 = store.appendEntry("projects", {
    id: "cap_B", summary: "Second.", source: "screenshot", date: "2026-07-26",
  });

  assert.equal(res2.heading, "## 2026-07-26 (2)");
  const after = readFileSync(join(dir, "notes", "projects.md"), "utf8");
  assert.ok(after.startsWith(before), "existing content was modified");
  assert.match(after, /## 2026-07-26 \(2\)\nSecond\./);
});

test("category names are slugified; path traversal rejected", (t) => {
  const { store, dir } = tempStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  assert.equal(store.ensureCategory("Acquisition Ideas"), "acquisition-ideas");
  assert.throws(() => store.categoryPath("!!!"), StoreError);
});

test("listCategories returns sorted category slugs", (t) => {
  const { store, dir } = tempStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  store.ensureCategory("zebra");
  store.ensureCategory("alpha");
  assert.deepEqual(store.listCategories(), ["alpha", "zebra"]);
});

test("wiki pages can be written and rewritten (living documents)", (t) => {
  const { store, dir } = tempStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  store.writeWikiPage("Lioness", "# Lioness\n\nv1\n");
  store.writeWikiPage("Lioness", "# Lioness\n\nv2 rewritten\n");
  assert.match(store.readWikiPage("Lioness")!, /v2 rewritten/);
  assert.deepEqual(store.listWikiPages(), ["Lioness"]);
  assert.equal(store.readWikiPage("Nope"), null);
});
