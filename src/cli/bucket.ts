#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { configPath, loadConfig } from "../config.js";
import { Queue } from "../queue.js";
import { MarkdownStore } from "../store/markdown.js";
import { backup, restore } from "./backup.js";
import { doctor, formatChecks } from "./doctor.js";
import { appRoot, init } from "./init.js";
import { confirm } from "./prompt.js";

/**
 * The bucket lifecycle CLI (§10): init · doctor · status · backup · restore
 * · update · uninstall. The agent itself runs as a systemd service; this is
 * the operator's toolbox.
 */

const USAGE = `bucket — your private capture agent 🪣

  bucket init        guided setup: secrets, categories, service, first capture
  bucket doctor      health checks: config, APIs, tools, service, disk, errors
  bucket status      quick numbers: jobs, spend vs cap, categories
  bucket backup [f]  archive notes + redacted config to a tar.gz
  bucket restore <f> restore notes from a backup archive
  bucket update      update bucket + yt-dlp, restart the service
  bucket uninstall   stop and remove the service (notes are kept)
`;

async function main(): Promise<void> {
  const [cmd, arg] = process.argv.slice(2);

  switch (cmd) {
    case "init":
      await init();
      return;

    case "doctor": {
      console.log("🪣 bucket doctor\n");
      const { checks, healthy } = await doctor();
      console.log(formatChecks(checks));
      console.log(healthy ? "\nAll good. 🪣" : "\nSomething needs attention — see ✗ lines above.");
      process.exit(healthy ? 0 : 1);
      break;
    }

    case "status": {
      const config = loadConfig();
      const queue = new Queue(join(config.dataDir, "state.db"));
      const store = new MarkdownStore(config.dataDir);
      const today = new Date().toISOString().slice(0, 10);
      const counts = queue.countByStatusSince(today);
      const jobs = Object.values(counts).reduce((a, b) => a + b, 0);
      const state = store.readWikiPage("_state");
      const lastRefined = state?.match(/last-refined:\s*(.+)/)?.[1]?.trim() ?? "never";
      console.log(`🪣 Bucket status`);
      console.log(`  jobs today:     ${jobs}${counts.failed ? ` (${counts.failed} failed)` : ""}`);
      console.log(`  month spend:    $${queue.monthCostUsd().toFixed(2)} of $${config.spendCeilingUsd} cap`);
      console.log(`  categories:     ${store.listCategories().join(", ")}`);
      console.log(`  last librarian: ${lastRefined}`);
      queue.close();
      return;
    }

    case "backup": {
      const config = loadConfig();
      const out = await backup(config.dataDir, configPath(), arg);
      console.log(`✓ Backup written: ${out} (secrets redacted)`);
      return;
    }

    case "restore": {
      if (!arg) { console.error("usage: bucket restore <backup.tar.gz>"); process.exit(2); }
      const config = loadConfig();
      const target = await restore(arg, config.dataDir);
      console.log(`✓ Notes restored to ${target} (previous notes kept as *.pre-restore-*)`);
      return;
    }

    case "update": {
      const root = appRoot();
      console.log("Updating bucket…");
      execFileSync("git", ["-C", root, "pull", "--ff-only"], { stdio: "inherit" });
      execFileSync("npm", ["ci", "--omit=dev"], { cwd: root, stdio: "inherit" });
      execFileSync("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
      try {
        execFileSync("yt-dlp", ["-U"], { stdio: "inherit" });
      } catch {
        console.log("(yt-dlp self-update skipped)");
      }
      try {
        execFileSync("systemctl", ["--user", "restart", "bucket-agent.service"], { stdio: "ignore" });
        console.log("✓ Updated and restarted. 🪣");
      } catch {
        console.log("✓ Updated. Restart the agent with: systemctl --user restart bucket-agent");
      }
      return;
    }

    case "uninstall": {
      const sure = await confirm("Stop and remove the bucket-agent service? (Your notes stay.)", false);
      if (!sure) return;
      try {
        execFileSync("systemctl", ["--user", "disable", "--now", "bucket-agent.service"], { stdio: "ignore" });
      } catch { /* not running */ }
      const unit = join(homedir(), ".config", "systemd", "user", "bucket-agent.service");
      if (existsSync(unit)) rmSync(unit);
      try {
        execFileSync("systemctl", ["--user", "daemon-reload"], { stdio: "ignore" });
      } catch { /* fine */ }
      console.log("✓ Service removed. Your notes and config are untouched.");
      console.log(`  Notes:  ${loadConfigSafe()?.dataDir ?? "~/bucket"}/notes`);
      console.log("  To wipe everything, delete that folder and ~/bucket/config.json yourself.");
      return;
    }

    default:
      console.log(USAGE);
      process.exit(cmd ? 2 : 0);
  }
}

function loadConfigSafe() {
  try {
    return loadConfig();
  } catch {
    return null;
  }
}

main().catch((e) => {
  console.error(`error: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
