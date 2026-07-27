import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { newId } from "./ids.js";

/**
 * SQLite-backed job queue (§5): one job per capture; jobs are idempotent and
 * resumable. A crash mid-job re-runs it after restart. Markdown stays the
 * source of truth for content — this DB only holds work state and history.
 */

export type JobStatus = "pending" | "running" | "done" | "failed";

export interface Job {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  error: string | null;
  tokens: number;
  costUsd: number;
  createdAt: string;
  updatedAt: string;
}

interface Row {
  id: string;
  kind: string;
  payload: string;
  dedupe_key: string | null;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  error: string | null;
  tokens: number;
  cost_usd: number;
  created_at: string;
  updated_at: string;
}

export class Queue {
  private db: Database.Database;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS jobs (
        id           TEXT PRIMARY KEY,
        kind         TEXT NOT NULL,
        payload      TEXT NOT NULL,
        dedupe_key   TEXT UNIQUE,
        status       TEXT NOT NULL DEFAULT 'pending',
        attempts     INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        error        TEXT,
        tokens       INTEGER NOT NULL DEFAULT 0,
        cost_usd     REAL NOT NULL DEFAULT 0,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, created_at);
    `);
  }

  /**
   * Enqueue a job. If dedupeKey matches an existing job, returns that job's
   * id instead of creating a duplicate (same reel shared twice = one job).
   */
  enqueue(
    kind: string,
    payload: Record<string, unknown>,
    opts: { dedupeKey?: string; maxAttempts?: number } = {},
  ): { id: string; deduped: boolean } {
    if (opts.dedupeKey) {
      const existing = this.db
        .prepare("SELECT id FROM jobs WHERE dedupe_key = ?")
        .get(opts.dedupeKey) as { id: string } | undefined;
      if (existing) return { id: existing.id, deduped: true };
    }
    const id = newId("job");
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO jobs (id, kind, payload, dedupe_key, max_attempts, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, kind, JSON.stringify(payload), opts.dedupeKey ?? null, opts.maxAttempts ?? 3, now, now);
    return { id, deduped: false };
  }

  /** Claim the oldest pending job, marking it running. Serial by design (§14). */
  claimNext(): Job | null {
    const claim = this.db.transaction((): Row | null => {
      const row = this.db
        .prepare(
          "SELECT * FROM jobs WHERE status = 'pending' ORDER BY created_at LIMIT 1",
        )
        .get() as Row | undefined;
      if (!row) return null;
      this.db
        .prepare(
          "UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?",
        )
        .run(new Date().toISOString(), row.id);
      return { ...row, status: "running", attempts: row.attempts + 1 };
    });
    const row = claim();
    return row ? toJob(row) : null;
  }

  complete(id: string, usage: { tokens?: number; costUsd?: number } = {}): void {
    this.db
      .prepare(
        "UPDATE jobs SET status = 'done', tokens = ?, cost_usd = ?, error = NULL, updated_at = ? WHERE id = ?",
      )
      .run(usage.tokens ?? 0, usage.costUsd ?? 0, new Date().toISOString(), id);
  }

  /** Failed jobs retry until attempts exhaust, then park as 'failed'. */
  fail(id: string, error: string): { willRetry: boolean } {
    const row = this.db
      .prepare("SELECT attempts, max_attempts FROM jobs WHERE id = ?")
      .get(id) as { attempts: number; max_attempts: number } | undefined;
    if (!row) return { willRetry: false };
    const willRetry = row.attempts < row.max_attempts;
    this.db
      .prepare("UPDATE jobs SET status = ?, error = ?, updated_at = ? WHERE id = ?")
      .run(willRetry ? "pending" : "failed", error.slice(0, 2000), new Date().toISOString(), id);
    return { willRetry };
  }

  /**
   * Crash recovery: anything left 'running' from a previous process is
   * returned to 'pending' (or 'failed' if attempts are exhausted).
   */
  recoverStale(): number {
    const res = this.db
      .prepare(
        `UPDATE jobs SET
           status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'pending' END,
           updated_at = ?
         WHERE status = 'running'`,
      )
      .run(new Date().toISOString());
    return res.changes;
  }

  get(id: string): Job | null {
    const row = this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as Row | undefined;
    return row ? toJob(row) : null;
  }

  countByStatusSince(sinceIso: string): Record<string, number> {
    const rows = this.db
      .prepare(
        "SELECT status, COUNT(*) AS n FROM jobs WHERE created_at >= ? GROUP BY status",
      )
      .all(sinceIso) as { status: string; n: number }[];
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  }

  /** Total LLM spend for the calendar month containing `now` (UTC). */
  monthCostUsd(now = new Date()): number {
    const monthStart = `${now.toISOString().slice(0, 7)}-01`;
    const row = this.db
      .prepare("SELECT COALESCE(SUM(cost_usd), 0) AS c FROM jobs WHERE created_at >= ?")
      .get(monthStart) as { c: number };
    return row.c;
  }

  close(): void {
    this.db.close();
  }
}

function toJob(row: Row): Job {
  return {
    id: row.id,
    kind: row.kind,
    payload: JSON.parse(row.payload) as Record<string, unknown>,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    error: row.error,
    tokens: row.tokens,
    costUsd: row.cost_usd,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
