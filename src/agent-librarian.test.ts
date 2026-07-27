import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "./agent.js";
import type { Attachment, Channel, MessageHandler } from "./channel/types.js";
import { validateConfig } from "./config.js";
import { Logger } from "./log.js";
import { FakeLlm } from "./testing/fake-llm.js";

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
  async deliver(text: string): Promise<void> {
    await this.handler!({
      channel: "test", senderId: "1", text, attachments: [],
      receivedAt: new Date().toISOString(),
    });
  }
}

function makeAgent() {
  const dir = mkdtempSync(join(tmpdir(), "bucket-agl-"));
  const config = validateConfig({
    anthropicApiKey: "sk-ant-x",
    telegramBotToken: "t",
    ownerTelegramId: 1,
    timezone: "UTC",
    categories: [{ name: "projects", hint: "" }],
    dataDir: dir,
  });
  const channel = new TestChannel();
  const llm = new FakeLlm();
  const logger = new Logger(null);
  logger.log = () => {};
  const agent = new Agent(config, channel, logger, llm, ":memory:");
  return { agent, channel, llm, dir, cleanup: () => { agent.stop(); rmSync(dir, { recursive: true, force: true }); } };
}

async function drain(agent: Agent): Promise<void> {
  await (agent as unknown as { tick(): Promise<void> }).tick();
}

async function startAgent(agent: Agent): Promise<void> {
  await agent.start();
  clearInterval((agent as unknown as { workerTimer: NodeJS.Timeout }).workerTimer);
  clearInterval((agent as unknown as { nightlyTimer: NodeJS.Timeout }).nightlyTimer);
}

test("refine command runs the librarian and reports", async (t) => {
  const { agent, channel, llm, cleanup } = makeAgent();
  t.after(cleanup);
  await startAgent(agent);

  agent.store.appendEntry("projects", { id: "cap_1", summary: "Started X.", source: "note" });
  llm.respondWith({
    pages: [{ name: "X", content: "# X\n\nProject.\n\n## Sources\n- projects.md — 2026-07-27\n" }],
    home: "# Home\n\n- [[X]]\n",
    changelog: "Created X",
  });

  await channel.deliver("refine");
  await drain(agent);

  assert.equal(channel.sent.length, 1);
  assert.match(channel.sent[0]!, /Created X/);
  assert.ok(agent.store.readWikiPage("X"));
});

test("nightly check enqueues exactly one librarian job at 03:30 local", async (t) => {
  const { agent, channel, llm, cleanup } = makeAgent();
  t.after(cleanup);
  await startAgent(agent);

  agent.store.appendEntry("projects", { id: "cap_1", summary: "Y happened.", source: "note" });

  const at0330 = new Date("2026-07-27T03:30:10Z"); // tz is UTC in this config
  agent.checkNightly(at0330);
  agent.checkNightly(at0330); // same minute — deduped
  agent.checkNightly(new Date("2026-07-27T03:30:59Z")); // still same day — deduped

  llm.respondWith({ pages: [], home: "# Home\n", changelog: "Nightly pass" });
  await drain(agent);

  assert.equal(channel.sent.filter((s) => s.includes("Nightly pass")).length, 1);
});

test("nightly check outside 03:30 does nothing", async (t) => {
  const { agent, channel, cleanup } = makeAgent();
  t.after(cleanup);
  await startAgent(agent);

  agent.checkNightly(new Date("2026-07-27T12:00:00Z"));
  await drain(agent);
  assert.equal(channel.sent.length, 0);
});
