import { createInterface } from "node:readline";
import type { Channel, IncomingMessage, MessageHandler, Attachment } from "./types.js";

/**
 * Console channel for `make dev`: type a message, see the reply. Supports
 * fixture attachments via `!image <path>`, `!voice <path>`, `!video <path>`
 * so the whole pipeline runs with no external services.
 */
export class ConsoleChannel implements Channel {
  readonly name = "console";
  private rl: ReturnType<typeof createInterface> | null = null;

  async start(onMessage: MessageHandler): Promise<void> {
    this.rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log("🪣 bucket dev console — type a message (or !image/!voice/!video <path>, ctrl-d to quit)");
    for await (const line of this.rl) {
      const msg = parseLine(line);
      if (!msg) continue;
      try {
        await onMessage(msg);
      } catch (e) {
        console.error("handler error:", e);
      }
      this.rl.prompt();
    }
  }

  async send(text: string): Promise<void> {
    console.log(`← ${text}`);
  }

  async downloadAttachment(att: Attachment): Promise<string> {
    // In dev, the fileId *is* the local fixture path.
    return att.fileId;
  }

  stop(): void {
    this.rl?.close();
  }
}

function parseLine(line: string): IncomingMessage | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const base = {
    channel: "console",
    senderId: "dev",
    receivedAt: new Date().toISOString(),
  };
  const m = trimmed.match(/^!(image|voice|video)\s+(.+)$/);
  if (m) {
    const kind = m[1] as "image" | "voice" | "video";
    return { ...base, attachments: [{ kind, fileId: m[2]!.trim() }] };
  }
  return { ...base, text: trimmed, attachments: [] };
}
