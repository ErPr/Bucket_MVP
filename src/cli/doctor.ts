import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { configPath, loadConfig, type Config } from "../config.js";
import { validateAnthropicKey, validateTelegramToken } from "./validate.js";

/**
 * bucket doctor (§10): config valid, APIs reachable, media tools present,
 * service state, disk, last errors, spend reminder. Each check prints ✓/✗
 * and the whole run never throws — a broken box is exactly when doctor
 * must still work.
 */

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export async function doctor(fetchImpl: typeof fetch = fetch): Promise<{ checks: Check[]; healthy: boolean }> {
  const checks: Check[] = [];
  let config: Config | null = null;

  try {
    config = loadConfig();
    checks.push({ name: "config", ok: true, detail: `${configPath()} valid, mode 600` });
  } catch (e) {
    checks.push({ name: "config", ok: false, detail: (e as Error).message });
  }

  if (config) {
    const anthropic = await validateAnthropicKey(config.anthropicApiKey, fetchImpl);
    checks.push({ name: "anthropic api", ok: anthropic.ok, detail: anthropic.detail });

    const telegram = await validateTelegramToken(config.telegramBotToken, fetchImpl);
    checks.push({ name: "telegram bot", ok: telegram.ok, detail: telegram.detail });

    for (const [name, bin] of [
      ["ffmpeg", config.media.ffmpeg],
      ["yt-dlp", config.media.ytdlp],
      ["whisper", config.media.whisperBin],
    ] as const) {
      checks.push(binCheck(name, bin));
    }
    checks.push({
      name: "whisper model",
      ok: existsSync(config.media.whisperModel),
      detail: config.media.whisperModel,
    });

    checks.push(diskCheck(config.dataDir));
    checks.push(serviceCheck());
    checks.push(lastErrorCheck(config.dataDir));
  }

  return { checks, healthy: checks.every((c) => c.ok) };
}

function binCheck(name: string, bin: string): Check {
  try {
    execFileSync(bin, ["-h"], { stdio: "ignore", timeout: 10_000 });
    return { name, ok: true, detail: bin };
  } catch {
    try {
      // some tools (whisper-cli) exit non-zero on -h; try --help then presence
      execFileSync(bin, ["--help"], { stdio: "ignore", timeout: 10_000 });
      return { name, ok: true, detail: bin };
    } catch {
      return { name, ok: false, detail: `${bin} not runnable — media captures will fail` };
    }
  }
}

function diskCheck(dataDir: string): Check {
  try {
    const s = statfsSync(dataDir);
    const freeGb = (s.bavail * s.bsize) / 1024 ** 3;
    return {
      name: "disk",
      ok: freeGb > 1,
      detail: `${freeGb.toFixed(1)} GB free at ${dataDir}${freeGb <= 1 ? " — running low" : ""}`,
    };
  } catch (e) {
    return { name: "disk", ok: false, detail: (e as Error).message };
  }
}

function serviceCheck(): Check {
  try {
    const out = execFileSync("systemctl", ["--user", "is-active", "bucket-agent.service"], {
      encoding: "utf8",
      timeout: 10_000,
    }).trim();
    return { name: "service", ok: out === "active", detail: `bucket-agent ${out}` };
  } catch {
    return { name: "service", ok: false, detail: "bucket-agent.service not active (systemctl --user status bucket-agent)" };
  }
}

function lastErrorCheck(dataDir: string): Check {
  try {
    const logDir = join(dataDir, "logs");
    if (!existsSync(logDir)) return { name: "recent errors", ok: true, detail: "no logs yet" };
    const files = readdirSync(logDir).filter((f) => f.endsWith(".jsonl")).sort();
    const latest = files[files.length - 1];
    if (!latest) return { name: "recent errors", ok: true, detail: "no logs yet" };
    const lines = readFileSync(join(logDir, latest), "utf8").trim().split("\n").slice(-200);
    const errors = lines.filter((l) => l.includes('"level":"error"'));
    const last = errors[errors.length - 1];
    if (!last) return { name: "recent errors", ok: true, detail: `none in ${latest}` };
    const parsed = JSON.parse(last) as { ts?: string; event?: string; error?: string };
    return {
      name: "recent errors",
      ok: false,
      detail: `${errors.length} in ${latest}; last: ${parsed.event} — ${parsed.error} (${parsed.ts})`,
    };
  } catch (e) {
    return { name: "recent errors", ok: false, detail: (e as Error).message };
  }
}

export function formatChecks(checks: Check[]): string {
  return checks
    .map((c) => `  ${c.ok ? "✓" : "✗"} ${c.name.padEnd(14)} ${c.detail}`)
    .join("\n");
}
