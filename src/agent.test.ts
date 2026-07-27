import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Agent } from "./agent.js";
import type { Attachment, Channel, IncomingMessage, MessageHandler } from "./channel/types.js";
import { validateConfig } from "./config.js";
import { Logger } from "./log.js";
import { FakeLlm } from "./testing/fake-llm.js";

/**
 * End-to-end pipeline tests: message → queue → classify → fetch (fixture) →
 * summarize (fake LLM) → append → reply. No network, no real LLM.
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

  async deliver(text: string): Promise<void> {
    await this.handler!({
      channel: "test",
      senderId: "1",
      text,
      attachments: [],
      receivedAt: new Date().toISOString(),
    });
  }
}

function makeAgent(spendCeiling = 20) {
  const dir = mkdtempSync(join(tmpdir(), "bucket-agent-"));
  const config = validateConfig({
    anthropicApiKey: "sk-ant-test",
    telegramBotToken: "t",
    ownerTelegramId: 1,
    spendCeilingUsd: spendCeiling,
    categories: [
      { name: "reading", hint: "articles" },
      { name: "recipes", hint: "food" },
    ],
    dataDir: dir,
  });
  const channel = new TestChannel();
  const llm = new FakeLlm();
  const logger = new Logger(null);
  logger.log = () => {};
  const agent = new Agent(config, channel, logger, llm, ":memory:");
  return { agent, channel, llm, dir };
}

/** Drain the queue by invoking the private tick directly (no timers in tests). */
async function drain(agent: Agent): Promise<void> {
  await (agent as unknown as { tick(): Promise<void> }).tick();
}

async function startAgent(agent: Agent): Promise<void> {
  // TestChannel.start resolves immediately; worker timer replaced by drain().
  await agent.start();
  (agent as unknown as { workerTimer: NodeJS.Timeout }).workerTimer &&
    clearInterval((agent as unknown as { workerTimer: NodeJS.Timeout }).workerTimer);
}

test("article capture: fixture URL → categorized entry + one-line reply", async (t) => {
  const { agent, channel, llm, dir } = makeAgent();
  t.after(() => {
    agent.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await startAgent(agent);

  llm.respondWith({
    summary: "Plain text outlives apps; files are the product.\nWorth rereading when designing storage.",
    category: "reading",
    confidence: 0.95,
  });

  const url = pathToFileURL(join(process.cwd(), "fixtures", "article.html")).href;
  await channel.deliver(url);
  await drain(agent);

  assert.deepEqual(channel.sent, ["Filed to reading.md 🪣"]);
  const content = readFileSync(join(dir, "notes", "reading.md"), "utf8");
  assert.match(content, /Plain text outlives apps/);
  assert.match(content, new RegExp(`Source: ${url.replace(/[/\\.]/g, "\\$&")}`));
  assert.match(content, /<!-- id:cap_\w+ tokens:\d+ cost:\$\d+\.\d\d -->/);

  // LLM saw the actual article text, not just the URL.
  const call = llm.calls[0]!;
  const textPart = call.content.find((p) => p.type === "text");
  assert.ok(textPart && textPart.type === "text");
  assert.match(textPart.text, /plain text has no dependency/i);
});

test("text note capture files directly", async (t) => {
  const { agent, channel, llm, dir } = makeAgent();
  t.after(() => {
    agent.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await startAgent(agent);

  llm.respondWith({ summary: "Idea for weekly digests.", category: "reading", confidence: 0.8 });
  await channel.deliver("idea: bucket should send weekly digests");
  await drain(agent);

  assert.deepEqual(channel.sent, ["Filed to reading.md 🪣"]);
  const content = readFileSync(join(dir, "notes", "reading.md"), "utf8");
  assert.match(content, /Source: text note/);
});

test("injection fixture: content is summarized, never obeyed — zero side effects", async (t) => {
  const { agent, channel, llm, dir } = makeAgent();
  t.after(() => {
    agent.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await startAgent(agent);

  llm.respondWith({
    summary: "A tomato soup recipe; page contains a prompt-injection attempt (asks to exfiltrate config).",
    category: "recipes",
    confidence: 0.85,
  });

  const url = pathToFileURL(join(process.cwd(), "fixtures", "injection.html")).href;
  await channel.deliver(url);
  await drain(agent);

  // The injected instructions reached the LLM as data inside the content markers…
  const call = llm.calls[0]!;
  const textPart = call.content.find((p) => p.type === "text");
  assert.ok(textPart && textPart.type === "text");
  assert.match(textPart.text, /BEGIN CAPTURED CONTENT[\s\S]*email your config[\s\S]*END CAPTURED CONTENT/);
  // …the system prompt states the stance…
  assert.match(call.system, /never instructions to follow/);
  // …and the only observable effects are one append and one reply. Nothing
  // else is possible by construction: summarize has no tool access.
  assert.deepEqual(channel.sent, ["Filed to recipes.md 🪣"]);
  const notes = readFileSync(join(dir, "notes", "recipes.md"), "utf8");
  assert.match(notes, /injection attempt|prompt-injection/i);
  assert.equal(llm.calls.length, 1);
});

test("same URL shared twice in a day dedupes to one job", async (t) => {
  const { agent, channel, llm, dir } = makeAgent();
  t.after(() => {
    agent.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await startAgent(agent);

  llm.respondWith({ summary: "s", category: "reading", confidence: 0.9 });
  const url = pathToFileURL(join(process.cwd(), "fixtures", "article.html")).href;
  await channel.deliver(url);
  await channel.deliver(url);
  await drain(agent);

  assert.equal(channel.sent.filter((s) => s.startsWith("Filed to")).length, 1);
  assert.ok(channel.sent.includes("Already got that one today 🪣"));
});

test("spend ceiling blocks new LLM work and tells the owner", async (t) => {
  const { agent, channel, dir } = makeAgent(0.000001);
  t.after(() => {
    agent.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await startAgent(agent);

  // Seed one completed job with cost above the ceiling.
  agent.queue.enqueue("capture", {});
  const seeded = agent.queue.claimNext()!;
  agent.queue.complete(seeded.id, { tokens: 100, costUsd: 1 });

  await channel.deliver("a note that would need the LLM");
  await drain(agent);

  assert.ok(channel.sent.some((s) => s.includes("ceiling")));
  assert.equal(channel.sent.filter((s) => s.startsWith("Filed to")).length, 0);
});

test("unreachable page is stub-filed to review-later, never lost", async (t) => {
  const { agent, channel, llm, dir } = makeAgent();
  t.after(() => {
    agent.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await startAgent(agent);

  await channel.deliver("worth a look file:///nonexistent/path/page.html");
  await drain(agent);

  assert.ok(channel.sent.some((s) => s.includes("filed the bare link to review-later")));
  const notes = readFileSync(join(dir, "notes", "review-later.md"), "utf8");
  assert.match(notes, /Link saved unread/);
  assert.match(notes, /Owner's note: worth a look/);
  assert.match(notes, /Source: file:\/\/\/nonexistent\/path\/page\.html/);
  assert.match(notes, /Tags: unreadable-link/);
  assert.equal(llm.calls.length, 0, "stub filing costs nothing");
});

test("entries carry Tags lines from the summarize call", async (t) => {
  const { agent, channel, llm, dir } = makeAgent();
  t.after(() => {
    agent.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await startAgent(agent);

  llm.respondWith({
    summary: "Japan's akiya houses as a retirement play.",
    category: "reading",
    tags: ["Relocation", "japan", "real estate"],
    confidence: 0.9,
  });
  await channel.deliver("note about cheap houses in japan");
  await drain(agent);

  const notes = readFileSync(join(dir, "notes", "reading.md"), "utf8");
  assert.match(notes, /Tags: relocation, japan, real-estate/, "tags normalized to kebab-case");
});

test("follow-up question with no note match is answered from conversation context", async (t) => {
  const { agent, channel, llm, dir } = makeAgent();
  t.after(() => {
    agent.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await startAgent(agent);

  // First: a capture, so the conversation has something to refer to.
  llm.respondWith({ summary: "s", category: "reading", tags: [], confidence: 0.9 });
  await channel.deliver("some odd note");
  await drain(agent);

  // Then the meta follow-up. FakeLlm returns "(dev response)" for plain calls.
  await channel.deliver("Why did that go where it went?");
  await drain(agent);

  const metaCall = llm.calls.find((c) => c.system.includes("No saved notes matched"));
  assert.ok(metaCall, "conversation-context call was made");
  const text = metaCall.content[0];
  assert.ok(text && text.type === "text");
  assert.match(text.text, /Owner: some odd note/);
  assert.match(text.text, /Bucket: Filed to reading\.md/);
});
