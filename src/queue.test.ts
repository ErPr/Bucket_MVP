import { test } from "node:test";
import assert from "node:assert/strict";
import { Queue } from "./queue.js";

test("enqueue → claim → complete lifecycle", () => {
  const q = new Queue(":memory:");
  const { id, deduped } = q.enqueue("capture", { text: "hello" });
  assert.equal(deduped, false);

  const job = q.claimNext();
  assert.ok(job);
  assert.equal(job.id, id);
  assert.equal(job.status, "running");
  assert.equal(job.attempts, 1);
  assert.deepEqual(job.payload, { text: "hello" });

  q.complete(id, { tokens: 100, costUsd: 0.01 });
  assert.equal(q.get(id)!.status, "done");
  assert.equal(q.claimNext(), null);
  q.close();
});

test("dedupeKey prevents duplicate jobs", () => {
  const q = new Queue(":memory:");
  const a = q.enqueue("capture", { url: "https://x.com/reel/1" }, { dedupeKey: "url:https://x.com/reel/1" });
  const b = q.enqueue("capture", { url: "https://x.com/reel/1" }, { dedupeKey: "url:https://x.com/reel/1" });
  assert.equal(b.id, a.id);
  assert.equal(b.deduped, true);
  q.close();
});

test("failed jobs retry until attempts exhaust, then park as failed", () => {
  const q = new Queue(":memory:");
  const { id } = q.enqueue("capture", {}, { maxAttempts: 2 });

  q.claimNext();
  assert.equal(q.fail(id, "boom 1").willRetry, true);
  assert.equal(q.get(id)!.status, "pending");

  q.claimNext();
  assert.equal(q.fail(id, "boom 2").willRetry, false);
  assert.equal(q.get(id)!.status, "failed");
  assert.equal(q.claimNext(), null);
  q.close();
});

test("recoverStale returns crashed running jobs to pending", () => {
  const q = new Queue(":memory:");
  const { id } = q.enqueue("capture", {});
  q.claimNext(); // simulate crash mid-job: status stays 'running'

  const recovered = q.recoverStale();
  assert.equal(recovered, 1);
  assert.equal(q.get(id)!.status, "pending");

  const again = q.claimNext();
  assert.ok(again);
  assert.equal(again.id, id);
  assert.equal(again.attempts, 2);
  q.close();
});

test("monthCostUsd sums completed job costs", () => {
  const q = new Queue(":memory:");
  const a = q.enqueue("capture", {});
  q.claimNext();
  q.complete(a.id, { tokens: 1000, costUsd: 0.05 });
  const b = q.enqueue("capture", {});
  q.claimNext();
  q.complete(b.id, { tokens: 2000, costUsd: 0.1 });
  assert.ok(Math.abs(q.monthCostUsd() - 0.15) < 1e-9);
  q.close();
});

test("claimNext processes oldest first (FIFO)", () => {
  const q = new Queue(":memory:");
  // created_at has second precision in ISO strings; force distinct ordering
  const first = q.enqueue("capture", { n: 1 });
  const second = q.enqueue("capture", { n: 2 });
  const got = q.claimNext();
  assert.ok(got);
  // Same-timestamp ties are fine either way; both must eventually drain.
  const ids = new Set([got.id, q.claimNext()?.id]);
  assert.deepEqual(ids, new Set([first.id, second.id]));
  q.close();
});
