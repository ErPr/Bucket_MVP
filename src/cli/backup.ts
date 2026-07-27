import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realExec, type ExecFn } from "../exec.js";

/**
 * bucket backup / restore (§10): tar of notes/ + wiki/ + config with
 * secrets redacted. The markdown is the product; the backup must never
 * become a way secrets leak.
 */

const SECRET_KEYS = new Set(["anthropicApiKey", "telegramBotToken"]);

export function redactConfig(raw: string): string {
  const config = JSON.parse(raw) as Record<string, unknown>;
  for (const key of Object.keys(config)) {
    if (SECRET_KEYS.has(key)) config[key] = "REDACTED — re-enter via bucket init";
  }
  return JSON.stringify(config, null, 2) + "\n";
}

export async function backup(
  dataDir: string,
  configFile: string,
  outFile?: string,
  exec: ExecFn = realExec,
): Promise<string> {
  const stamp = new Date().toISOString().slice(0, 10);
  const out = outFile ?? join(process.cwd(), `bucket-backup-${stamp}.tar.gz`);

  const staging = mkdtempSync(join(tmpdir(), "bucket-backup-"));
  try {
    const notesDir = join(dataDir, "notes");
    if (!existsSync(notesDir)) throw new Error(`no notes directory at ${notesDir}`);
    cpSync(notesDir, join(staging, "notes"), { recursive: true });
    if (existsSync(configFile)) {
      writeFileSync(join(staging, "config.redacted.json"), redactConfig(readFileSync(configFile, "utf8")), {
        mode: 0o600,
      });
    }
    await exec("tar", ["czf", out, "-C", staging, "."]);
    return out;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export async function restore(
  archive: string,
  dataDir: string,
  exec: ExecFn = realExec,
): Promise<string> {
  if (!existsSync(archive)) throw new Error(`no such archive: ${archive}`);
  const staging = mkdtempSync(join(tmpdir(), "bucket-restore-"));
  try {
    await exec("tar", ["xzf", archive, "-C", staging]);
    const notes = join(staging, "notes");
    if (!existsSync(notes)) throw new Error("archive has no notes/ directory — not a bucket backup?");
    const target = join(dataDir, "notes");
    if (existsSync(target)) {
      const bak = target + ".pre-restore-" + Date.now();
      cpSync(target, bak, { recursive: true });
    }
    mkdirSync(dataDir, { recursive: true });
    cpSync(notes, target, { recursive: true });
    return target;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
