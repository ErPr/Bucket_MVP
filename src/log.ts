import { appendFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * JSONL logger, one line per event, one file per day. Every action the
 * agent takes must be reconstructible from these logs (§3.6). Secrets must
 * never be passed in. Files older than RETAIN_DAYS are pruned on startup —
 * a 1-vCPU box must not slowly fill its disk with logs (§14).
 */
export const RETAIN_DAYS = 14;

export class Logger {
  private file: string | null;

  constructor(logDir: string | null) {
    if (logDir) {
      mkdirSync(logDir, { recursive: true });
      this.file = join(logDir, `bucket-${new Date().toISOString().slice(0, 10)}.jsonl`);
      pruneOldLogs(logDir);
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

export function pruneOldLogs(logDir: string, retainDays = RETAIN_DAYS, now = new Date()): number {
  const cutoff = new Date(now.getTime() - retainDays * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  let pruned = 0;
  for (const f of readdirSync(logDir)) {
    const m = f.match(/^bucket-(\d{4}-\d{2}-\d{2})\.jsonl$/);
    if (m && m[1]! < cutoff) {
      rmSync(join(logDir, f), { force: true });
      pruned++;
    }
  }
  return pruned;
}
