import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bashWatcher, powershellWatcher } from "./watchers.js";

const PARAMS = { server: "bucket@203.0.113.7" };

test("bash watcher: rsync pull, inotify wait with 5-min heartbeat, reconnect, install mode", () => {
  const script = bashWatcher(PARAMS);
  assert.match(script, /rsync -az/);
  assert.match(script, /bucket@203\.0\.113\.7/);
  assert.match(script, /inotifywait -qq -t 300/);
  assert.match(script, /sleep 300/); // heartbeat fallback when inotifywait missing
  assert.match(script, /while true; do/); // auto-reconnect
  assert.match(script, /systemctl --user enable --now bucket-watch/); // starts at login
  assert.match(script, /StrictHostKeyChecking=accept-new/);

  // and it's valid bash
  const dir = mkdtempSync(join(tmpdir(), "bucket-w-"));
  try {
    const f = join(dir, "w.sh");
    writeFileSync(f, script);
    execFileSync("bash", ["-n", f]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("powershell watcher: scp pull, scheduled task at logon, restart policy", () => {
  const script = powershellWatcher(PARAMS);
  assert.match(script, /bucket@203\.0\.113\.7/);
  assert.match(script, /inotifywait -qq -t 300/);
  assert.match(script, /New-ScheduledTaskTrigger -AtLogOn/);
  assert.match(script, /-RestartCount 999/);
  assert.match(script, /Register-ScheduledTask -TaskName "BucketVaultWatch"/);
});
