import type { Channel, IncomingMessage } from "./channel/types.js";
import type { Config } from "./config.js";
import type { Logger } from "./log.js";
import { Queue, type Job } from "./queue.js";
import { MarkdownStore } from "./store/markdown.js";

/**
 * The agent: one process, one queue (§5). Incoming messages become jobs;
 * a single serial worker drains them (media jobs must never run in
 * parallel on a 1-vCPU box, §14). M1 behavior: echo. The capture pipeline
 * replaces `processJob` internals milestone by milestone.
 */
export class Agent {
  private queue: Queue;
  private store: MarkdownStore;
  private workerTimer: NodeJS.Timeout | null = null;
  private working = false;

  constructor(
    private config: Config,
    private channel: Channel,
    private logger: Logger,
    dbPath: string,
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
    const { id, deduped } = this.queue.enqueue("capture", { message: msg });
    this.logger.log("message.enqueued", { jobId: id, deduped, channel: msg.channel });
  }

  /** Serial worker: claim one job, process, repeat. Never overlaps. */
  private async tick(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      let job: Job | null;
      while ((job = this.queue.claimNext()) !== null) {
        try {
          await this.processJob(job);
          this.queue.complete(job.id);
          this.logger.log("job.done", { jobId: job.id, kind: job.kind });
        } catch (e) {
          const { willRetry } = this.queue.fail(job.id, e instanceof Error ? e.message : String(e));
          this.logger.error("job.failed", e, { jobId: job.id, willRetry });
        }
      }
    } finally {
      this.working = false;
    }
  }

  private async processJob(job: Job): Promise<void> {
    if (job.kind !== "capture") {
      throw new Error(`unknown job kind: ${job.kind}`);
    }
    const msg = (job.payload as { message: IncomingMessage }).message;
    // M1: echo. M2+ replaces this with classify → acquire → summarize → file.
    const description =
      msg.text ??
      (msg.attachments.length > 0
        ? `[${msg.attachments.map((a) => a.kind).join(", ")}]`
        : "[empty message]");
    await this.channel.send(`🪣 got it: ${description}`);
  }
}
