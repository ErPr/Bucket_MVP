import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * JSONL logger, one line per event. Every action the agent takes must be
 * reconstructible from these logs (§3.6). Secrets must never be passed in.
 */
export class Logger {
  private file: string | null;

  constructor(logDir: string | null) {
    if (logDir) {
      mkdirSync(logDir, { recursive: true });
      this.file = join(logDir, `bucket-${new Date().toISOString().slice(0, 10)}.jsonl`);
    } else {
      this.file = null;
    }
  }

  log(event: string, fields: Record<string, unknown> = {}): void {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      event,
      ...fields,
    });
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      appendFileSync(this.file, line + "\n");
    }
    // Mirror to stdout so `journalctl -u bucket-agent` shows the same stream.
    console.log(line);
  }

  error(event: string, err: unknown, fields: Record<string, unknown> = {}): void {
    this.log(event, {
      ...fields,
      error: err instanceof Error ? err.message : String(err),
      level: "error",
    });
  }
}
