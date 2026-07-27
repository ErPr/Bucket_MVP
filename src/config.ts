import { readFileSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { sanitizeSecret } from "./sanitize.js";

export interface Category {
  name: string;
  hint: string;
}

export interface Config {
  anthropicApiKey: string;
  telegramBotToken: string;
  ownerTelegramId: number;
  model: string;
  categories: Category[];
  spendCeilingUsd: number;
  timezone: string;
  dataDir: string;
}

export const DEFAULT_MODEL = "claude-sonnet-4-5";
export const FALLBACK_CATEGORY = "review-later";

/** Resolution order: $BUCKET_CONFIG, then ~/bucket/config.json. */
export function configPath(): string {
  return process.env.BUCKET_CONFIG ?? join(homedir(), "bucket", "config.json");
}

export function defaultDataDir(): string {
  return join(homedir(), "bucket");
}

export class ConfigError extends Error {}

export function loadConfig(path = configPath()): Config {
  if (!existsSync(path)) {
    throw new ConfigError(
      `No config at ${path}. Run \`bucket init\` to create one.`,
    );
  }
  const mode = statSync(path).mode & 0o777;
  if (mode & 0o077) {
    throw new ConfigError(
      `${path} is readable by others (mode ${mode.toString(8)}). ` +
        `Fix with: chmod 600 ${path}`,
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new ConfigError(`${path} is not valid JSON: ${(e as Error).message}`);
  }
  return validateConfig(raw, path);
}

export function validateConfig(raw: unknown, source = "config"): Config {
  if (typeof raw !== "object" || raw === null) {
    throw new ConfigError(`${source}: expected a JSON object`);
  }
  const o = raw as Record<string, unknown>;

  const anthropicApiKey = requireSecret(o, "anthropicApiKey", source);
  const telegramBotToken = requireSecret(o, "telegramBotToken", source);

  const ownerTelegramId = o.ownerTelegramId;
  if (
    typeof ownerTelegramId !== "number" ||
    !Number.isSafeInteger(ownerTelegramId) ||
    ownerTelegramId <= 0
  ) {
    throw new ConfigError(`${source}: ownerTelegramId must be a positive integer`);
  }

  const categories = parseCategories(o.categories, source);

  const spendCeilingUsd =
    typeof o.spendCeilingUsd === "number" && o.spendCeilingUsd > 0
      ? o.spendCeilingUsd
      : 20;

  return {
    anthropicApiKey,
    telegramBotToken,
    ownerTelegramId,
    model: typeof o.model === "string" && o.model.length > 0 ? o.model : DEFAULT_MODEL,
    categories,
    spendCeilingUsd,
    timezone: typeof o.timezone === "string" && o.timezone.length > 0 ? o.timezone : "UTC",
    dataDir:
      typeof o.dataDir === "string" && o.dataDir.length > 0
        ? o.dataDir
        : defaultDataDir(),
  };
}

function requireSecret(
  o: Record<string, unknown>,
  key: string,
  source: string,
): string {
  const v = o[key];
  if (typeof v !== "string" || v.length === 0) {
    throw new ConfigError(`${source}: missing ${key}`);
  }
  const clean = sanitizeSecret(v);
  if (clean !== v) {
    throw new ConfigError(
      `${source}: ${key} contains control characters (bad paste?). ` +
        `Re-enter it via \`bucket init\`.`,
    );
  }
  return clean;
}

function parseCategories(v: unknown, source: string): Category[] {
  const cats: Category[] = [];
  if (Array.isArray(v)) {
    for (const c of v) {
      if (typeof c === "object" && c !== null) {
        const { name, hint } = c as Record<string, unknown>;
        if (typeof name === "string" && name.length > 0) {
          cats.push({ name, hint: typeof hint === "string" ? hint : "" });
        }
      }
    }
  }
  // The fallback category always exists, even if the user removed it.
  if (!cats.some((c) => c.name === FALLBACK_CATEGORY)) {
    cats.push({
      name: FALLBACK_CATEGORY,
      hint: "anything that doesn't clearly fit elsewhere",
    });
  }
  return cats;
}
