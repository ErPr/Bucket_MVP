import type { Channel, IncomingMessage } from "./channel/types.js";
import type { Config } from "./config.js";
import type { Llm, LlmUsage } from "./llm.js";
import type { Logger } from "./log.js";
import { classify } from "./pipeline/classify.js";
import { fetchArticle, FetchError } from "./pipeline/fetch-web.js";
import { summarizeAndRoute } from "./pipeline/summarize-file.js";
import { newId } from "./ids.js";
import { Queue, type Job } from "./queue.js";
import { MarkdownStore } from "./store/markdown.js";

/**
 * The agent: one process, one queue (§5). Incoming messages become jobs;
 * a single serial worker drains them (media jobs must never run in
 * parallel on a 1-vCPU box, §14).
 */
export class Agent {
  readonly queue: Queue;
  readonly store: MarkdownStore;
  private workerTimer: NodeJS.Timeout | null = null;
  private working = false;

  constructor(
    private config: Config,
    private channel: Channel,
    private logger: Logger,
    private llm: Llm,
    dbPath: string,
    private fetchImpl: typeof fetch = fetch,
  ) {
    this.queue = new Queue(dbPath);
    this.store = new MarkdownStore(config.dataDir);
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
    this.logger.log("agent.started", { channel: this.channel.name });
    await this.channel.start((msg) => this.onMessage(msg));
  }

  stop(): void {
    if (this.workerTimer) clearInterval(this.workerTimer);
    this.channel.stop();
    this.queue.close();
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
      await this.channel.send("Already got that one today 🪣");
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
    if (job.kind !== "capture") {
      throw new Error(`unknown job kind: ${job.kind}`);
    }
    const msg = (job.payload as { message: IncomingMessage }).message;
    const input = classify(msg);

    switch (input.kind) {
      case "command":
        // M4 wires the real command set.
        await this.channel.send(
          "Commands aren't wired up yet (coming soon). I can file links, notes, and — shortly — media. 🪣",
        );
        return;
      case "question":
        await this.channel.send(
          "Q&A over your notes is coming soon. For now I file things — send a link or a note. 🪣",
        );
        return;
      case "image":
      case "voice":
      case "video":
      case "video-url":
        // M3 wires the media pipeline.
        await this.channel.send(
          "Media capture (voice, screenshots, reels) lands in the next milestone — send links or text for now. 🪣",
        );
        return;
      case "text": {
        if (!input.text) {
          await this.channel.send("Send me a link, a note, a screenshot, or a voice message. 🪣");
          return;
        }
        return this.capture({
          sourceKind: "personal note",
          source: "text note",
          content: input.text,
        });
      }
      case "article-url": {
        const article = await this.fetchWithFriendlyError(input.url);
        return this.capture({
          sourceKind: "web article",
          source: input.url,
          content: article.text,
          title: article.title,
        });
      }
    }
  }

  private async fetchWithFriendlyError(url: string) {
    try {
      return await fetchArticle(url, this.fetchImpl);
    } catch (e) {
      if (e instanceof FetchError) {
        await this.trySend(`Couldn't read that page (${e.message}). A screenshot works too. 🪣`);
      }
      throw e;
    }
  }

  private async capture(input: {
    sourceKind: string;
    source: string;
    content: string;
    title?: string;
    images?: { mediaType: string; base64: string }[];
  }): Promise<LlmUsage> {
    this.enforceSpendCeiling();
    const result = await summarizeAndRoute(this.llm, {
      ...input,
      categories: this.config.categories,
      recentExamples: this.store.recentEntries(),
    });
    const { file } = this.store.appendEntry(result.category, {
      id: newId("cap"),
      summary: result.summary,
      source: input.source,
      tokens: result.usage.inputTokens + result.usage.outputTokens,
      costUsd: result.usage.costUsd,
    });
    await this.channel.send(`Filed to ${file} 🪣`);
    return result.usage;
  }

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
  }

  private async trySend(text: string): Promise<void> {
    try {
      await this.channel.send(text);
    } catch (e) {
      this.logger.error("channel.send_failed", e);
    }
  }
}
