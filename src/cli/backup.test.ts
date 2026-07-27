import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backup, redactConfig, restore } from "./backup.js";

test("redactConfig strips secrets and keeps everything else", () => {
  const raw = JSON.stringify({
    anthropicApiKey: "sk-ant-supersecret",
    telegramBotToken: "123:SECRET",
    ownerTelegramId: 42,
    categories: [{ name: "reading", hint: "articles" }],
  });
  const redacted = redactConfig(raw);
  assert.doesNotMatch(redacted, /supersecret/);
  assert.doesNotMatch(redacted, /123:SECRET/);
  assert.match(redacted, /REDACTED/);
  assert.match(redacted, /"ownerTelegramId": 42/);
  assert.match(redacted, /"reading"/);
});

test("backup then restore round-trips notes; archive never contains secrets", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bucket-bk-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const dataDir = join(dir, "data");
  mkdirSync(join(dataDir, "notes", "wiki"), { recursive: true });
  writeFileSync(join(dataDir, "notes", "reading.md"), "# reading\n\n## 2026-07-27 (1)\nA note.\n");
  writeFileSync(join(dataDir, "notes", "wiki", "Home.md"), "# Home\n");
  const configFile = join(dir, "config.json");
  writeFileSync(configFile, JSON.stringify({ anthropicApiKey: "sk-ant-secret123", telegramBotToken: "t:s", dataDir }));

  const out = await backup(dataDir, configFile, join(dir, "b.tar.gz"));
  const listing = execFileSync("tar", ["tzf", out], { encoding: "utf8" });
  assert.match(listing, /notes\/reading\.md/);
  assert.match(listing, /config\.redacted\.json/);
  const extracted = execFileSync("tar", ["xzOf", out, "./config.redacted.json"], { encoding: "utf8" });
  assert.doesNotMatch(extracted, /secret123/);

  // restore into a fresh data dir
  const dataDir2 = join(dir, "data2");
  mkdirSync(dataDir2, { recursive: true });
  await restore(out, dataDir2);
  assert.match(readFileSync(join(dataDir2, "notes", "reading.md"), "utf8"), /A note\./);
  assert.match(readFileSync(join(dataDir2, "notes", "wiki", "Home.md"), "utf8"), /Home/);
});
