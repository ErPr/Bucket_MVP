import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "./agent.js";
import type { Attachment, Channel, MessageHandler } from "./channel/types.js";
import { validateConfig } from "./config.js";
import { Logger } from "./log.js";
import { Queue } from "./queue.js";
import { FakeLlm } from "./testing/fake-llm.js";

/**
 * Chaos tests (§11): a process killed mid-job must retry and complete after
 * restart. Simulated by claiming a job on one Queue handle (as a crashed
 * process would have) and starting a fresh Agent on the same SQLite file.
 * The real `kill -9` / `reboot` acceptance runs on the droplet; this locks
 * in the recovery semantics those tests depend on.
 */

class TestChannel implements Channel {
  sent: string[] = [];
  private handler: MessageHandler | null = null;
  readonly name = "test";
  async start(onMessage: MessageHandler): Promise<void> {
    this.handler = onMessage;
  }
  async send(text: string): Promise<void> {
    this.sent.push(text);
  }
  async downloadAttachment(att: Attachment): Promise<string> {
    return att.fileId;
  }
  stop(): void {}
}

function quietLogger(): Logger {
  const logger = new Logger(null);
  logger.log = () => {};
  return logger;
}

test("job claimed by a crashed process is recovered, retried, and completed", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bucket-chaos-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "state.db");

  // "Process 1" enqueues a capture and crashes mid-processing: the job is
  // claimed (status=running) and never completed.
  const q1 = new Queue(dbPath);
  q1.enqueue("capture", {
    message: {
      channel: "test",
      senderId: "1",
      text: "a thought that must survive the crash",
      attachments: [],
      receivedAt: new Date().toISOString(),
    },
  });
  const claimed = q1.claimNext();
  assert.ok(claimed);
  assert.equal(claimed.status, "running");
  q1.close(); // kill -9: no complete(), no fail()

  // "Process 2": fresh agent on the same DB.
  const config = validateConfig({
    anthropicApiKey: "sk-ant-x",
    telegramBotToken: "t",
    ownerTelegramId: 1,
    categories: [{ name: "ideas", hint: "thoughts" }],
    dataDir: dir,
  });
  const channel = new TestChannel();
  const llm = new FakeLlm();
  llm.respondWith({ summary: "A surviving thought.", category: "ideas", confidence: 0.9 });
  const agent = new Agent(config, channel, quietLogger(), llm, dbPath);
  t.after(() => agent.stop());

  await agent.start();
  clearInterval((agent as unknown as { workerTimer: NodeJS.Timeout }).workerTimer);
  clearInterval((agent as unknown as { nightlyTimer: NodeJS.Timeout }).nightlyTimer);
  await (agent as unknown as { tick(): Promise<void> }).tick();

  assert.deepEqual(channel.sent, ["Filed to ideas.md 🪣"]);
  assert.match(readFileSync(join(dir, "notes", "ideas.md"), "utf8"), /A surviving thought\./);
  const job = agent.queue.get(claimed.id)!;
  assert.equal(job.status, "done");
  assert.equal(job.attempts, 2, "first attempt died with the process, second completed");
});

test("spend warning fires once at 80% of the ceiling", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bucket-warn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const config = validateConfig({
    anthropicApiKey: "sk-ant-x",
    telegramBotToken: "t",
    ownerTelegramId: 1,
    spendCeilingUsd: 10,
    categories: [{ name: "ideas", hint: "" }],
    dataDir: dir,
  });
  const channel = new TestChannel();
  const llm = new FakeLlm();
  const agent = new Agent(config, channel, quietLogger(), llm, ":memory:");
  t.after(() => agent.stop());
  await agent.start();
  clearInterval((agent as unknown as { workerTimer: NodeJS.Timeout }).workerTimer);
  clearInterval((agent as unknown as { nightlyTimer: NodeJS.Timeout }).nightlyTimer);

  // Seed spend to 85% of the $10 cap.
  const seeded = agent.queue.enqueue("capture", {});
  agent.queue.claimNext();
  agent.queue.complete(seeded.id, { tokens: 1, costUsd: 8.5 });

  const deliver = async (text: string) => {
    const handler = (channel as unknown as { handler: MessageHandler }).handler;
    await handler({ channel: "test", senderId: "1", text, attachments: [], receivedAt: new Date().toISOString() });
    await (agent as unknown as { tick(): Promise<void> }).tick();
  };

  llm.respondWith({ summary: "one", category: "ideas", confidence: 0.9 });
  await deliver("first note");
  llm.respondWith({ summary: "two", category: "ideas", confidence: 0.9 });
  await deliver("second note");

  const warnings = channel.sent.filter((s) => s.includes("80%"));
  assert.equal(warnings.length, 1, "warned exactly once");
  assert.equal(channel.sent.filter((s) => s.startsWith("Filed to")).length, 2, "still files below the cap");
});
