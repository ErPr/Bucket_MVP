import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerQuestion } from "./answer.js";
import type { Channel, IncomingMessage } from "./channel/types.js";
import { handleCommand } from "./commands.js";
import type { Category, Config } from "./config.js";
import { Librarian, localClock, NIGHTLY_HHMM } from "./librarian.js";
import type { Llm, LlmUsage } from "./llm.js";
import type { Logger } from "./log.js";
import { classify } from "./pipeline/classify.js";
import { fetchArticle, FetchError } from "./pipeline/fetch-web.js";
import type { VideoAcquirer } from "./pipeline/fetch-video.js";
import { summarizeAndRoute } from "./pipeline/summarize-file.js";
import type { Transcriber } from "./pipeline/transcribe.js";
import { imagesToParts } from "./pipeline/vision.js";
import { newId } from "./ids.js";
import { Queue, type Job } from "./queue.js";
import { MarkdownStore } from "./store/markdown.js";

export interface MediaPipeline {
  transcriber: Transcriber;
  videoAcquirer: VideoAcquirer;
}

export interface AgentHooks {
  /** Persist category-list changes (writes config.json in production). */
  persistCategories?: (categories: Category[]) => void;
}

/**
 * The agent: one process, one queue (§5). Incoming messages become jobs;
 * a single serial worker drains them (media jobs must never run in
 * parallel on a 1-vCPU box, §14).
 */
export class Agent {
  readonly queue: Queue;
  readonly store: MarkdownStore;
  readonly librarian: Librarian;
  private workerTimer: NodeJS.Timeout | null = null;
  private nightlyTimer: NodeJS.Timeout | null = null;
  private working = false;

  constructor(
    private config: Config,
    private channel: Channel,
    private logger: Logger,
    private llm: Llm,
    dbPath: string,
    private media: MediaPipeline | null = null,
    private fetchImpl: typeof fetch = fetch,
    private hooks: AgentHooks = {},
  ) {
    this.queue = new Queue(dbPath);
    this.store = new MarkdownStore(config.dataDir);
    this.librarian = new Librarian(this.store, llm, config);
  }

  private readonly startedAt = new Date();

  /**
   * Rolling conversation memory (field lesson from the reference build):
   * follow-ups like "why?", "which one", "put that last one in X" need the
   * recent exchange to resolve. In-memory only — notes stay the record.
   */
  private conversation: string[] = [];

  private remember(who: "Owner" | "Bucket", text: string): void {
    this.conversation.push(`${who}: ${text.slice(0, 400)}`);
    if (this.conversation.length > 24) this.conversation.shift();
  }

  private conversationContext(): string {
    return this.conversation.join("\n");
  }

  /** Send to the owner and remember what was said. */
  private async reply(text: string): Promise<void> {
    this.remember("Bucket", text);
    await this.channel.send(text);
  }

  async start(): Promise<void> {
    const recovered = this.queue.recoverStale();
    if (recovered > 0) {
      this.logger.log("queue.recovered_stale", { count: recovered });
    }
    for (const cat of this.config.categories) {
      this.store.ensureCategory(cat.name);
    }
    this.workerTimer = setInterval(() => void this.tick(), 500);
    this.nightlyTimer = setInterval(() => this.checkNightly(), 60_000);
    this.logger.log("agent.started", { channel: this.channel.name });
    await this.channel.start((msg) => this.onMessage(msg));
  }

  stop(): void {
    if (this.workerTimer) clearInterval(this.workerTimer);
    if (this.nightlyTimer) clearInterval(this.nightlyTimer);
    this.channel.stop();
    this.queue.close();
  }

  /** Enqueue the nightly librarian at local 03:30 (dedupe = once per day). */
  checkNightly(now = new Date()): void {
    const { date, hhmm } = localClock(this.config.timezone, now);
    if (hhmm !== NIGHTLY_HHMM) return;
    const { deduped } = this.queue.enqueue(
      "librarian",
      { trigger: "nightly" },
      { dedupeKey: `librarian:${date}` },
    );
    if (!deduped) this.logger.log("librarian.nightly_enqueued", { date });
  }

  private async onMessage(msg: IncomingMessage): Promise<void> {
    // Same URL shared twice on the same day = one job (§5 dedupe).
    const url = msg.text?.match(/(?:https?|file):\/\/\S+/)?.[0];
    const today = new Date().toISOString().slice(0, 10);
    const { id, deduped } = this.queue.enqueue(
      "capture",
      { message: msg },
      url ? { dedupeKey: `url:${url}:${today}` } : {},
    );
    this.logger.log("message.enqueued", { jobId: id, deduped, channel: msg.channel });
    if (deduped) {
      await this.reply("Already got that one today 🪣");
    }
  }

  /** Serial worker: claim one job, process, repeat. Never overlaps. */
  private async tick(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      let job: Job | null;
      while ((job = this.queue.claimNext()) !== null) {
        try {
          const usage = await this.processJob(job);
          this.queue.complete(job.id, {
            tokens: usage ? usage.inputTokens + usage.outputTokens : 0,
            costUsd: usage?.costUsd ?? 0,
          });
          this.logger.log("job.done", {
            jobId: job.id,
            kind: job.kind,
            costUsd: usage?.costUsd ?? 0,
          });
        } catch (e) {
          const { willRetry } = this.queue.fail(job.id, e instanceof Error ? e.message : String(e));
          this.logger.error("job.failed", e, { jobId: job.id, willRetry });
          if (!willRetry) {
            await this.trySend(
              `⚠️ Couldn't process that one after several tries: ${e instanceof Error ? e.message : e}`,
            );
          }
        }
      }
    } finally {
      this.working = false;
    }
  }

  private async processJob(job: Job): Promise<LlmUsage | void> {
    if (job.kind === "librarian") {
      this.enforceSpendCeiling();
      const { reply, usage } = await this.librarian.refine();
      await this.reply(reply);
      return usage;
    }
    if (job.kind !== "capture") {
      throw new Error(`unknown job kind: ${job.kind}`);
    }
    const msg = (job.payload as { message: IncomingMessage }).message;
    const input = classify(msg);
    this.remember(
      "Owner",
      msg.text?.trim() ||
        (msg.attachments.length > 0 ? `[${msg.attachments.map((a) => a.kind).join(", ")}]` : ""),
    );

    switch (input.kind) {
      case "command": {
        const outcome = await handleCommand(input.text, {
          store: this.store,
          config: this.config,
          queue: this.queue,
          llm: this.llm,
          startedAt: this.startedAt,
          conversation: this.conversationContext(),
          persistCategories: this.hooks.persistCategories ?? (() => {}),
          runLibrarian: async () => {
            this.enforceSpendCeiling();
            return this.librarian.refine();
          },
        });
        if (outcome.inboxNote !== undefined) {
          return this.capture({
            sourceKind: "personal note (owner said inbox)",
            source: "text note",
            content: outcome.inboxNote,
            forceCategory: "inbox",
          });
        }
        if (outcome.reply) await this.reply(outcome.reply);
        return outcome.usage;
      }
      case "question": {
        this.enforceSpendCeiling();
        const { reply, usage } = await answerQuestion(
          this.llm,
          this.store,
          input.text,
          this.conversationContext(),
        );
        await this.reply(reply);
        return usage;
      }
      case "image":
        return this.captureImage(msg);
      case "voice":
        return this.captureVoice(msg);
      case "video":
        return this.captureVideoAttachment(msg);
      case "video-url":
        return this.captureVideoUrl(input.url);
      case "text": {
        if (!input.text) {
          await this.reply("Send me a link, a note, a screenshot, or a voice message. 🪣");
          return;
        }
        return this.capture({
          sourceKind: "personal note",
          source: "text note",
          content: input.text,
        });
      }
      case "article-url": {
        let article;
        try {
          article = await fetchArticle(input.url, this.fetchImpl);
        } catch (e) {
          if (e instanceof FetchError) {
            // Field lesson: an unreadable page must never lose the capture.
            return this.captureStub(input.url, e.message, msg.text);
          }
          throw e;
        }
        return this.capture({
          sourceKind: "web article",
          source: input.url,
          content: article.text,
          title: article.title,
        });
      }
    }
  }

  /**
   * File a link that couldn't be read: bare entry in review-later with the
   * reason and any caption the owner sent. No LLM call, no lost captures.
   */
  private async captureStub(url: string, reason: string, ownerText?: string): Promise<void> {
    const caption = ownerText?.replace(url, "").trim();
    this.store.appendEntry("review-later", {
      id: newId("cap"),
      summary:
        `Link saved unread — the page couldn't be fetched.` +
        (caption ? `\nOwner's note: ${caption}` : ""),
      source: url,
      tags: ["unreadable-link"],
    });
    await this.reply(
      `Couldn't read that page (${shortReason(reason)}) — filed the bare link to review-later.md so it isn't lost. A screenshot works too. 🪣`,
    );
  }

  private requireMedia(): MediaPipeline {
    if (!this.media) {
      throw new Error("media pipeline not configured (whisper/yt-dlp/ffmpeg missing)");
    }
    return this.media;
  }

  /** Download an attachment into a temp dir; caller cleans up via the return. */
  private async downloadFirstAttachment(
    msg: IncomingMessage,
  ): Promise<{ path: string; cleanup: () => void }> {
    const att = msg.attachments[0];
    if (!att) throw new Error("message has no attachment");
    const dir = mkdtempSync(join(tmpdir(), "bucket-att-"));
    const path = await this.channel.downloadAttachment(att, dir);
    return { path, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  }

  private async captureImage(msg: IncomingMessage): Promise<LlmUsage> {
    const { path, cleanup } = await this.downloadFirstAttachment(msg);
    try {
      return await this.capture({
        sourceKind: "screenshot/image",
        source: "screenshot",
        content: msg.text?.trim() || "(no caption — describe and extract from the image)",
        images: imagesToParts([path]),
      });
    } finally {
      cleanup();
    }
  }

  private async captureVoice(msg: IncomingMessage): Promise<LlmUsage> {
    const { transcriber } = this.requireMedia();
    const { path, cleanup } = await this.downloadFirstAttachment(msg);
    try {
      const transcript = await transcriber.transcribe(path);
      return await this.capture({
        sourceKind: "voice note (transcript below)",
        source: "voice note",
        content: transcript,
      });
    } finally {
      cleanup();
    }
  }

  private async captureVideoAttachment(msg: IncomingMessage): Promise<LlmUsage> {
    const { transcriber } = this.requireMedia();
    const { path, cleanup } = await this.downloadFirstAttachment(msg);
    const frameDir = mkdtempSync(join(tmpdir(), "bucket-frames-"));
    try {
      const { extractKeyframes } = await import("./pipeline/fetch-video.js");
      const frames = await extractKeyframes(
        (await import("./exec.js")).realExec,
        this.config.media,
        path,
        frameDir,
      );
      let transcript = "";
      try {
        transcript = await transcriber.transcribe(path);
      } catch {
        // silent video is fine — frames carry the content
      }
      return await this.capture({
        sourceKind: "video (keyframes + transcript)",
        source: msg.text?.trim() || "video",
        content: transcript || "(no speech — summarize from the keyframes)",
        images: imagesToParts(frames),
      });
    } finally {
      cleanup();
      rmSync(frameDir, { recursive: true, force: true });
    }
  }

  private async captureVideoUrl(url: string): Promise<LlmUsage | void> {
    const { videoAcquirer } = this.requireMedia();
    const digest = await videoAcquirer.acquire(url);
    try {
      if (digest.metadataOnly) {
        if (!digest.metadata) {
          // Private/age-gated/blocked with nothing to show: stub-file it.
          await this.captureStub(url, "private, age-gated, or blocked");
          return;
        }
        const usage = await this.capture({
          sourceKind: "short-form video (download failed — metadata only)",
          source: url,
          content: digest.metadata,
        });
        await this.trySend(
          "(Heads up: I couldn't watch the video itself, only its caption — a screenshot works better next time.)",
        );
        return usage;
      }
      const content = [
        digest.metadata ? `Metadata: ${digest.metadata}` : "",
        digest.transcript
          ? `Transcript:\n${digest.transcript}`
          : "(no speech — summarize from the keyframes)",
      ]
        .filter(Boolean)
        .join("\n\n");
      return await this.capture({
        sourceKind: "short-form video (watched: keyframes + transcript)",
        source: url,
        content,
        ...(digest.framePaths.length > 0 ? { images: imagesToParts(digest.framePaths) } : {}),
      });
    } finally {
      digest.cleanup();
    }
  }

  private async capture(input: {
    sourceKind: string;
    source: string;
    content: string;
    title?: string;
    images?: { mediaType: string; base64: string }[];
    /** Bypass routing (e.g. owner said "inbox"). Summary still generated. */
    forceCategory?: string;
  }): Promise<LlmUsage> {
    this.enforceSpendCeiling();
    const { forceCategory, ...summarizeInput } = input;
    const result = await summarizeAndRoute(this.llm, {
      ...summarizeInput,
      categories: this.config.categories,
      recentExamples: this.store.recentEntries(),
    });
    const { file } = this.store.appendEntry(forceCategory ?? result.category, {
      id: newId("cap"),
      summary: result.summary,
      source: input.source,
      tags: result.tags,
      tokens: result.usage.inputTokens + result.usage.outputTokens,
      costUsd: result.usage.costUsd,
    });
    await this.reply(`Filed to ${file} 🪣`);
    return result.usage;
  }

  private warnedMonth = "";

  /** §14: refuse new LLM work past the monthly cap and tell the owner. */
  private enforceSpendCeiling(): void {
    const spent = this.queue.monthCostUsd();
    if (spent >= this.config.spendCeilingUsd) {
      void this.trySend(
        `⛔ Monthly LLM spend ($${spent.toFixed(2)}) hit the $${this.config.spendCeilingUsd} ceiling. ` +
          `Raise spendCeilingUsd in config.json to keep filing.`,
      );
      throw new Error(`monthly spend ceiling reached ($${spent.toFixed(2)})`);
    }
    // One heads-up per month at 80% — before the hard stop surprises anyone.
    const month = new Date().toISOString().slice(0, 7);
    if (spent >= 0.8 * this.config.spendCeilingUsd && this.warnedMonth !== month) {
      this.warnedMonth = month;
      void this.trySend(
        `⚠️ Heads up: month LLM spend is $${spent.toFixed(2)} of your $${this.config.spendCeilingUsd} cap (80%+). ` +
          `I'll stop filing at the cap.`,
      );
    }
  }

  private async trySend(text: string): Promise<void> {
    try {
      await this.reply(text);
    } catch (e) {
      this.logger.error("channel.send_failed", e);
    }
  }
}

/** First line of an error message, trimmed for a chat reply. */
function shortReason(reason: string): string {
  return reason.split("\n", 1)[0]!.slice(0, 120);
}
