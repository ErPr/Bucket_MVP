import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pruneOldLogs } from "./log.js";

test("pruneOldLogs removes files past retention, keeps recent and foreign files", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bucket-logs-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const now = new Date("2026-07-27T12:00:00Z");
  writeFileSync(join(dir, "bucket-2026-07-26.jsonl"), "{}");  // recent — keep
  writeFileSync(join(dir, "bucket-2026-07-01.jsonl"), "{}");  // 26 days old — prune
  writeFileSync(join(dir, "bucket-2026-06-01.jsonl"), "{}");  // ancient — prune
  writeFileSync(join(dir, "notes.md"), "not a log");           // foreign — keep

  const pruned = pruneOldLogs(dir, 14, now);
  assert.equal(pruned, 2);
  assert.ok(existsSync(join(dir, "bucket-2026-07-26.jsonl")));
  assert.ok(!existsSync(join(dir, "bucket-2026-07-01.jsonl")));
  assert.ok(!existsSync(join(dir, "bucket-2026-06-01.jsonl")));
  assert.ok(existsSync(join(dir, "notes.md")));
});
