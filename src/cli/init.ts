import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { configPath, defaultDataDir, DEFAULT_MODEL, type Category } from "../config.js";
import { parseTelegramId, slugifyCategory } from "../sanitize.js";
import { ask, askSecret, confirm } from "./prompt.js";
import { confirmOwnership, validateAnthropicKey, validateTelegramToken } from "./validate.js";
import { bashWatcher, powershellWatcher } from "./watchers.js";

/**
 * bucket init (§10) — the product part. Takes a novice from zero to first
 * capture in ~15 minutes: collect + sanitize + live-validate the three
 * secrets (retry loops, fail-fast), seed categories, timezone, write the
 * 0600 config, install the systemd user service, schedule nothing extra
 * (the agent self-schedules the librarian), print the laptop watcher
 * scripts, and send the "Bucket is alive" message.
 */

const DEFAULT_CATEGORIES: Category[] = [
  { name: "projects", hint: "things I'm building or running" },
  { name: "reading", hint: "articles, books, things to read" },
  { name: "health", hint: "fitness, food, wellbeing" },
  { name: "ideas", hint: "sparks and shower thoughts" },
];

export async function init(): Promise<void> {
  console.log("\n🪣  Bucket setup\n────────────────");
  console.log("You'll need three things (the SETUP GUIDE walks you through each):");
  console.log("  1. An Anthropic API key      — console.anthropic.com (set a spend limit first!)");
  console.log("  2. A Telegram bot token      — message @BotFather, /newbot, copy the token");
  console.log("  3. Your Telegram user ID     — message @userinfobot, copy the number");
  console.log("Also: open your new bot in Telegram and press START — bots can't message first.\n");
  console.log("Each one is checked live as you enter it, so typos fail now, not later.\n");

  const path = configPath();
  if (existsSync(path)) {
    const redo = await confirm(`Config already exists at ${path}. Re-run setup?`, false);
    if (!redo) {
      console.log("Keeping existing config. Run `bucket doctor` to check health.");
      return;
    }
  }

  // --- secrets, each in a retry loop with live validation -------------------
  let anthropicApiKey = "";
  for (;;) {
    anthropicApiKey = await askSecret("Anthropic API key (input hidden)");
    if (!anthropicApiKey) { console.log("  ! empty — try again"); continue; }
    process.stdout.write("  checking key… ");
    const res = await validateAnthropicKey(anthropicApiKey);
    console.log(res.ok ? "✓ valid" : `✗ ${res.detail}`);
    if (res.ok) break;
  }

  let telegramBotToken = "";
  let botUsername = "";
  for (;;) {
    telegramBotToken = await askSecret("Telegram bot token (input hidden)");
    if (!telegramBotToken) { console.log("  ! empty — try again"); continue; }
    process.stdout.write("  checking bot… ");
    const res = await validateTelegramToken(telegramBotToken);
    console.log(res.ok ? `✓ ${res.detail}` : `✗ ${res.detail}`);
    if (res.ok) { botUsername = res.botUsername ?? ""; break; }
  }

  let ownerTelegramId = 0;
  for (;;) {
    const raw = await ask("Your numeric Telegram user ID");
    const id = parseTelegramId(raw);
    if (!id) { console.log("  ! digits only (get it from @userinfobot)"); continue; }
    console.log("  sending you a confirmation message — reply YES in Telegram…");
    const res = await confirmOwnership(telegramBotToken, id);
    console.log(res.ok ? "  ✓ ownership confirmed" : `  ✗ ${res.detail}`);
    if (res.ok) { ownerTelegramId = id; break; }
  }

  // --- preferences ----------------------------------------------------------
  const timezone = await ask("Timezone for the nightly librarian", systemTimezone());
  const capRaw = await ask("Monthly LLM spend ceiling in USD", "20");
  const spendCeilingUsd = Number(capRaw) > 0 ? Number(capRaw) : 20;

  console.log("\nCategories — where captures get filed. Defaults:");
  for (const c of DEFAULT_CATEGORIES) console.log(`  • ${c.name} — ${c.hint}`);
  console.log("  • review-later — built-in fallback (always exists)");
  const categories: Category[] = [];
  if (await confirm("Use these defaults?", true)) {
    categories.push(...DEFAULT_CATEGORIES);
  }
  for (;;) {
    const extra = await ask("Add a category (name: hint), or press Enter to finish");
    if (!extra) break;
    const [name, ...hintParts] = extra.split(":");
    const slug = slugifyCategory(name ?? "");
    if (!slug) { console.log("  ! letters, numbers, dashes only"); continue; }
    categories.push({ name: slug, hint: hintParts.join(":").trim() });
    console.log(`  ✓ ${slug}`);
  }
  if (categories.length === 0) categories.push(...DEFAULT_CATEGORIES);

  // --- write config (0600, atomic) -----------------------------------------
  const dataDir = defaultDataDir();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  mkdirSync(join(dataDir, "notes", "wiki"), { recursive: true, mode: 0o700 });
  const config = {
    anthropicApiKey,
    telegramBotToken,
    ownerTelegramId,
    model: DEFAULT_MODEL,
    categories,
    spendCeilingUsd,
    timezone,
    dataDir,
  };
  writeFileSync(path + ".tmp", JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  renameSync(path + ".tmp", path);
  console.log(`\n✓ Config written to ${path} (owner-only)`);

  // --- systemd user service -------------------------------------------------
  installService();

  // --- alive test + handover ------------------------------------------------
  await sendAlive(telegramBotToken, ownerTelegramId, botUsername);
  printHandover();
}

function systemTimezone(): string {
  try {
    const tz = readFileSync("/etc/timezone", "utf8").trim();
    if (tz) return tz;
  } catch { /* fall through */ }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** App root = two levels up from dist/cli/init.js. */
export function appRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

function installService(): void {
  const unitDir = join(homedir(), ".config", "systemd", "user");
  mkdirSync(unitDir, { recursive: true });
  const nodeBin = process.execPath;
  const unit = `[Unit]
Description=Bucket capture agent (private second brain)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=${nodeBin} ${join(appRoot(), "dist", "index.js")}
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=PATH=%h/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=default.target
`;
  writeFileSync(join(unitDir, "bucket-agent.service"), unit);
  try {
    execFileSync("systemctl", ["--user", "daemon-reload"], { stdio: "ignore" });
    execFileSync("systemctl", ["--user", "enable", "--now", "bucket-agent.service"], { stdio: "ignore" });
    console.log("✓ bucket-agent service installed and started (survives reboots)");
  } catch {
    console.log(
      "! Couldn't start the systemd user service automatically. Start it with:\n" +
        "    systemctl --user daemon-reload && systemctl --user enable --now bucket-agent.service",
    );
  }
}

async function sendAlive(token: string, ownerId: number, botUsername: string): Promise<void> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: ownerId,
        text:
          "🪣 Bucket is alive on your server!\n\n" +
          "Try your first capture: share any link to this chat, or send a voice note. " +
          "I'll reply with where I filed it. Say `help` anytime for what I can do.",
      }),
    });
    console.log(res.ok ? `✓ Alive message sent — check your chat with @${botUsername}` : "! Couldn't send the alive message — did you press START on the bot?");
  } catch {
    console.log("! Couldn't send the alive message (network) — the service will still work.");
  }
}

function printHandover(): void {
  const server = `${process.env.USER ?? "bucket"}@${serverAddress()}`;
  console.log(`
──────────────────────────────────────────────────────────────
SEE YOUR NOTES IN OBSIDIAN (optional, on your own computer)

macOS / Linux — save this as bucket-watch.sh, edit the two paths
at the top, then run:  bash bucket-watch.sh install
──────────────────────────────────────────────────────────────
${bashWatcher({ server })}
──────────────────────────────────────────────────────────────
Windows — paste this whole block into PowerShell (edit paths first):
──────────────────────────────────────────────────────────────
${powershellWatcher({ server })}
──────────────────────────────────────────────────────────────
Useful commands: bucket doctor · bucket status · bucket backup
Your first capture: share any link to your bot right now. 🪣
`);
}

function serverAddress(): string {
  try {
    const out = execFileSync("hostname", ["-I"], { encoding: "utf8", timeout: 5000 });
    const ip = out.trim().split(/\s+/)[0];
    if (ip) return ip;
  } catch { /* fall through */ }
  return hostname();
}
