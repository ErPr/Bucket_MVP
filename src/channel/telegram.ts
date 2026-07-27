import { createWriteStream } from "node:fs";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import type { Logger } from "../log.js";
import type {
  Attachment,
  Channel,
  IncomingMessage,
  MessageHandler,
} from "./types.js";

/**
 * Telegram Bot API channel: long-polling (no inbound ports), hard allowlist —
 * only the owner's numeric ID is honored; everything else is dropped and
 * logged (§3.5, §7.1). Raw fetch, no framework: we own the loop.
 */

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
}

interface TelegramMessage {
  message_id: number;
  from?: { id: number; username?: string };
  chat: { id: number };
  text?: string;
  caption?: string;
  photo?: { file_id: string; width: number }[];
  voice?: { file_id: string; mime_type?: string };
  audio?: { file_id: string; mime_type?: string; file_name?: string };
  video?: { file_id: string; mime_type?: string };
  video_note?: { file_id: string };
  document?: { file_id: string; mime_type?: string; file_name?: string };
}

export type FetchLike = typeof fetch;

export class TelegramChannel implements Channel {
  readonly name = "telegram";
  private running = false;
  private offset = 0;
  private abort: AbortController | null = null;

  constructor(
    private token: string,
    private ownerId: number,
    private logger: Logger,
    private fetchImpl: FetchLike = fetch,
    private pollTimeoutSec = 50,
  ) {}

  private api(method: string): string {
    return `https://api.telegram.org/bot${this.token}/${method}`;
  }

  async start(onMessage: MessageHandler): Promise<void> {
    this.running = true;
    while (this.running) {
      try {
        this.abort = new AbortController();
        const res = await this.fetchImpl(
          `${this.api("getUpdates")}?timeout=${this.pollTimeoutSec}&offset=${this.offset}&allowed_updates=%5B%22message%22%5D`,
          { signal: this.abort.signal },
        );
        if (!res.ok) {
          this.logger.log("telegram.poll_http_error", { status: res.status });
          await sleep(5000);
          continue;
        }
        const body = (await res.json()) as { ok: boolean; result?: TelegramUpdate[] };
        if (!body.ok || !body.result) {
          this.logger.log("telegram.poll_api_error", {});
          await sleep(5000);
          continue;
        }
        for (const update of body.result) {
          this.offset = Math.max(this.offset, update.update_id + 1);
          const msg = update.message;
          if (!msg) continue;
          const incoming = this.toIncoming(msg);
          if (!incoming) continue; // dropped by allowlist (already logged)
          try {
            await onMessage(incoming);
          } catch (e) {
            this.logger.error("telegram.handler_error", e);
          }
        }
      } catch (e) {
        if (!this.running) break;
        this.logger.error("telegram.poll_error", e);
        await sleep(5000);
      }
    }
  }

  /** Allowlist check + mapping. Returns null (and logs) for non-owner senders. */
  toIncoming(msg: TelegramMessage): IncomingMessage | null {
    const senderId = msg.from?.id;
    if (senderId !== this.ownerId) {
      this.logger.log("telegram.dropped_non_owner", {
        senderId: senderId ?? "unknown",
      });
      return null;
    }

    const attachments: Attachment[] = [];
    if (msg.photo && msg.photo.length > 0) {
      // Telegram sends multiple sizes; take the largest.
      const largest = [...msg.photo].sort((a, b) => b.width - a.width)[0]!;
      attachments.push({ kind: "image", fileId: largest.file_id });
    }
    if (msg.voice) {
      attachments.push({ kind: "voice", fileId: msg.voice.file_id, ...(msg.voice.mime_type ? { mimeType: msg.voice.mime_type } : {}) });
    }
    if (msg.audio) {
      attachments.push({ kind: "voice", fileId: msg.audio.file_id, ...(msg.audio.mime_type ? { mimeType: msg.audio.mime_type } : {}) });
    }
    if (msg.video) {
      attachments.push({ kind: "video", fileId: msg.video.file_id, ...(msg.video.mime_type ? { mimeType: msg.video.mime_type } : {}) });
    }
    if (msg.video_note) {
      attachments.push({ kind: "video", fileId: msg.video_note.file_id });
    }
    if (msg.document) {
      attachments.push({
        kind: "document",
        fileId: msg.document.file_id,
        ...(msg.document.mime_type ? { mimeType: msg.document.mime_type } : {}),
        ...(msg.document.file_name ? { fileName: msg.document.file_name } : {}),
      });
    }

    const text = msg.text ?? msg.caption;
    return {
      channel: this.name,
      senderId: String(senderId),
      ...(text !== undefined ? { text } : {}),
      attachments,
      receivedAt: new Date().toISOString(),
    };
  }

  async send(text: string): Promise<void> {
    const res = await this.fetchImpl(this.api("sendMessage"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: this.ownerId, text }),
    });
    if (!res.ok) {
      throw new Error(`telegram sendMessage failed: HTTP ${res.status}`);
    }
  }

  async downloadAttachment(att: Attachment, destDir: string): Promise<string> {
    const infoRes = await this.fetchImpl(
      `${this.api("getFile")}?file_id=${encodeURIComponent(att.fileId)}`,
    );
    const info = (await infoRes.json()) as {
      ok: boolean;
      result?: { file_path?: string };
    };
    const remotePath = info.result?.file_path;
    if (!info.ok || !remotePath) {
      throw new Error("telegram getFile failed");
    }
    mkdirSync(destDir, { recursive: true });
    const ext = remotePath.includes(".") ? remotePath.slice(remotePath.lastIndexOf(".")) : "";
    const local = join(destDir, `${att.kind}-${Date.now()}${ext}`);
    const fileRes = await this.fetchImpl(
      `https://api.telegram.org/file/bot${this.token}/${remotePath}`,
    );
    if (!fileRes.ok || !fileRes.body) {
      throw new Error(`telegram file download failed: HTTP ${fileRes.status}`);
    }
    await pipeline(Readable.fromWeb(fileRes.body as never), createWriteStream(local, { mode: 0o600 }));
    return local;
  }

  stop(): void {
    this.running = false;
    this.abort?.abort();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
