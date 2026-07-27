import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent, type MediaPipeline } from "./agent.js";
import type { Attachment, Channel, MessageHandler } from "./channel/types.js";
import { validateConfig } from "./config.js";
import { Logger } from "./log.js";
import type { VideoAcquirer, VideoDigest } from "./pipeline/fetch-video.js";
import { Transcriber } from "./pipeline/transcribe.js";
import { FakeLlm } from "./testing/fake-llm.js";
import type { ExecFn } from "./exec.js";

/**
 * Media acceptance tests at the fixture level (§11): voice, image, and reel
 * flows run end to end with faked binaries — no live Instagram, no whisper
 * install needed.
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
  async downloadAttachment(att: Attachment, destDir: string): Promise<string> {
    // Simulate a Telegram download by copying the fixture into destDir.
    const dest = join(destDir, "downloaded" + att.fileId.slice(att.fileId.lastIndexOf(".")));
    copyFileSync(att.fileId, dest);
    return dest;
  }
  stop(): void {}

  async deliver(text: string | undefined, attachments: Attachment[] = []): Promise<void> {
    await this.handler!({
      channel: "test",
      senderId: "1",
      ...(text !== undefined ? { text } : {}),
      attachments,
      receivedAt: new Date().toISOString(),
    });
  }
}

function makeAgent(media: MediaPipeline | null) {
  const dir = mkdtempSync(join(tmpdir(), "bucket-media-"));
  const config = validateConfig({
    anthropicApiKey: "sk-ant-test",
    telegramBotToken: "t",
    ownerTelegramId: 1,
    categories: [
      { name: "health", hint: "workouts, wellbeing" },
      { name: "reading", hint: "articles" },
    ],
    dataDir: dir,
  });
  const channel = new TestChannel();
  const llm = new FakeLlm();
  const logger = new Logger(null);
  logger.log = () => {};
  const agent = new Agent(config, channel, logger, llm, ":memory:", media);
  return { agent, channel, llm, dir };
}

async function drain(agent: Agent): Promise<void> {
  await (agent as unknown as { tick(): Promise<void> }).tick();
}

async function startAgent(agent: Agent): Promise<void> {
  await agent.start();
  clearInterval((agent as unknown as { workerTimer: NodeJS.Timeout }).workerTimer);
}

const fakeSttExec: ExecFn = async (bin, args) => {
  if (bin === "whisper-cli") {
    return { stdout: "Reminder to book the physio appointment on Tuesday.", stderr: "" };
  }
  // ffmpeg wav conversion: write the output file
  const { writeFileSync } = await import("node:fs");
  writeFileSync(args[args.length - 1]!, "wav");
  return { stdout: "", stderr: "" };
};

function fakeMedia(overrides: Partial<MediaPipeline> = {}): MediaPipeline {
  const tools = { ffmpeg: "ffmpeg", ytdlp: "yt-dlp", whisperBin: "whisper-cli", whisperModel: "/m.bin" };
  return {
    transcriber: new Transcriber(tools, fakeSttExec),
    videoAcquirer: { acquire: async () => { throw new Error("not used"); } },
    ...overrides,
  };
}

test("voice note: transcript becomes the filed content", async (t) => {
  const { agent, channel, llm, dir } = makeAgent(fakeMedia());
  t.after(() => { agent.stop(); rmSync(dir, { recursive: true, force: true }); });
  await startAgent(agent);

  llm.respondWith({ summary: "Book physio Tuesday.", category: "health", confidence: 0.9 });
  await channel.deliver(undefined, [{ kind: "voice", fileId: join(process.cwd(), "fixtures", "screenshot.png") }]);
  await drain(agent);

  assert.deepEqual(channel.sent, ["Filed to health.md 🪣"]);
  const notes = readFileSync(join(dir, "notes", "health.md"), "utf8");
  assert.match(notes, /Source: voice note/);

  // The LLM saw the transcript as content.
  const call = llm.calls[0]!;
  const textPart = call.content.find((p) => p.type === "text");
  assert.ok(textPart && textPart.type === "text");
  assert.match(textPart.text, /book the physio appointment/);
});

test("image: vision part attached, filed as screenshot", async (t) => {
  const { agent, channel, llm, dir } = makeAgent(fakeMedia());
  t.after(() => { agent.stop(); rmSync(dir, { recursive: true, force: true }); });
  await startAgent(agent);

  llm.respondWith({ summary: "A screenshot of something.", category: "reading", confidence: 0.8 });
  await channel.deliver("interesting chart", [
    { kind: "image", fileId: join(process.cwd(), "fixtures", "screenshot.png") },
  ]);
  await drain(agent);

  assert.deepEqual(channel.sent, ["Filed to reading.md 🪣"]);
  const call = llm.calls[0]!;
  const image = call.content.find((p) => p.type === "image");
  assert.ok(image, "no image part sent to the LLM");
  const notes = readFileSync(join(dir, "notes", "reading.md"), "utf8");
  assert.match(notes, /Source: screenshot/);
});

test("reel URL: digest content and frames reach the LLM (summary reflects video)", async (t) => {
  const frameDir = mkdtempSync(join(tmpdir(), "bucket-fr-"));
  copyFileSync(join(process.cwd(), "fixtures", "screenshot.png"), join(frameDir, "frame01.png"));
  const digest: VideoDigest = {
    url: "https://www.instagram.com/reel/x/",
    metadata: "coach_amy | Mobility routine | 5 stretches",
    framePaths: [join(frameDir, "frame01.png")],
    transcript: "Do these five hip stretches every morning.",
    metadataOnly: false,
    cleanup: () => {},
  };
  const acquirer: VideoAcquirer = { acquire: async () => digest };
  const { agent, channel, llm, dir } = makeAgent(fakeMedia({ videoAcquirer: acquirer }));
  t.after(() => {
    agent.stop();
    rmSync(dir, { recursive: true, force: true });
    rmSync(frameDir, { recursive: true, force: true });
  });
  await startAgent(agent);

  llm.respondWith({ summary: "Five morning hip stretches from coach_amy.", category: "health", confidence: 0.9 });
  await channel.deliver("https://www.instagram.com/reel/x/");
  await drain(agent);

  assert.deepEqual(channel.sent, ["Filed to health.md 🪣"]);
  const call = llm.calls[0]!;
  const textPart = call.content.find((p) => p.type === "text");
  assert.ok(textPart && textPart.type === "text");
  assert.match(textPart.text, /Do these five hip stretches/);
  assert.match(textPart.text, /Mobility routine/);
  assert.ok(call.content.some((p) => p.type === "image"), "keyframes not sent");
  assert.match(readFileSync(join(dir, "notes", "health.md"), "utf8"), /hip stretches/);
});

test("reel download failure: metadata fallback + screenshot tip", async (t) => {
  const digest: VideoDigest = {
    url: "https://www.instagram.com/reel/y/",
    metadata: "someuser | Private-ish reel | caption",
    framePaths: [],
    transcript: "",
    metadataOnly: true,
    cleanup: () => {},
  };
  const { agent, channel, llm, dir } = makeAgent(
    fakeMedia({ videoAcquirer: { acquire: async () => digest } }),
  );
  t.after(() => { agent.stop(); rmSync(dir, { recursive: true, force: true }); });
  await startAgent(agent);

  llm.respondWith({ summary: "A reel (caption only).", category: "reading", confidence: 0.7 });
  await channel.deliver("https://www.instagram.com/reel/y/");
  await drain(agent);

  assert.equal(channel.sent[0], "Filed to reading.md 🪣");
  assert.ok(channel.sent.some((s) => s.includes("screenshot works better")));
});

test("fully blocked reel (no metadata) is stub-filed, not dropped", async (t) => {
  const digest: VideoDigest = {
    url: "https://www.instagram.com/reel/blocked/",
    metadata: "",
    framePaths: [],
    transcript: "",
    metadataOnly: true,
    cleanup: () => {},
  };
  const { agent, channel, llm, dir } = makeAgent(
    fakeMedia({ videoAcquirer: { acquire: async () => digest } }),
  );
  t.after(() => { agent.stop(); rmSync(dir, { recursive: true, force: true }); });
  await startAgent(agent);

  await channel.deliver("https://www.instagram.com/reel/blocked/");
  await drain(agent);

  assert.ok(channel.sent.some((s) => s.includes("filed the bare link to review-later")));
  const notes = readFileSync(join(dir, "notes", "review-later.md"), "utf8");
  assert.match(notes, /Link saved unread/);
  assert.match(notes, /instagram\.com\/reel\/blocked/);
  assert.equal(llm.calls.length, 0);
});

test("media message without media pipeline fails gracefully", async (t) => {
  const { agent, channel, dir } = makeAgent(null);
  t.after(() => { agent.stop(); rmSync(dir, { recursive: true, force: true }); });
  await startAgent(agent);

  await channel.deliver(undefined, [{ kind: "voice", fileId: "/tmp/x.ogg" }]);
  await drain(agent); await drain(agent); await drain(agent);
  assert.ok(channel.sent.some((s) => s.startsWith("⚠️")));
});
