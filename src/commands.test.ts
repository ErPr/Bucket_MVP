import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleCommand, type CommandContext } from "./commands.js";
import { validateConfig, type Category } from "./config.js";
import { Queue } from "./queue.js";
import { MarkdownStore } from "./store/markdown.js";
import { FakeLlm } from "./testing/fake-llm.js";

function makeCtx() {
  const dir = mkdtempSync(join(tmpdir(), "bucket-cmd-"));
  const config = validateConfig({
    anthropicApiKey: "sk-ant-x",
    telegramBotToken: "t",
    ownerTelegramId: 1,
    categories: [
      { name: "reading", hint: "articles" },
      { name: "health", hint: "wellbeing" },
    ],
    dataDir: dir,
  });
  const store = new MarkdownStore(dir);
  for (const c of config.categories) store.ensureCategory(c.name);
  const llm = new FakeLlm();
  const persisted: Category[][] = [];
  const ctx: CommandContext = {
    store,
    config,
    queue: new Queue(":memory:"),
    llm,
    startedAt: new Date(Date.now() - 90 * 60_000),
    persistCategories: (c) => persisted.push(JSON.parse(JSON.stringify(c))),
  };
  return { ctx, store, llm, dir, persisted, cleanup: () => { ctx.queue.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test("help lists the command set", async (t) => {
  const { ctx, cleanup } = makeCtx();
  t.after(cleanup);
  const { reply } = await handleCommand("help", ctx);
  assert.match(reply, /refine/);
  assert.match(reply, /refile/);
  assert.match(reply, /status/);
});

test("status reports uptime, jobs, spend vs cap, categories, librarian", async (t) => {
  const { ctx, cleanup } = makeCtx();
  t.after(cleanup);
  const a = ctx.queue.enqueue("capture", {});
  ctx.queue.claimNext();
  ctx.queue.complete(a.id, { tokens: 1000, costUsd: 0.05 });

  const { reply } = await handleCommand("status", ctx);
  assert.match(reply, /up 1h 30m/);
  assert.match(reply, /jobs today: 1/);
  assert.match(reply, /\$0\.05 of \$20 cap/);
  assert.match(reply, /reading/);
  assert.match(reply, /last librarian run: never/);
});

test("refine without librarian explains it's unavailable", async (t) => {
  const { ctx, cleanup } = makeCtx();
  t.after(cleanup);
  const { reply } = await handleCommand("refine", ctx);
  assert.match(reply, /isn't available/);
});

test("refine with librarian runs it and passes usage through", async (t) => {
  const { ctx, cleanup } = makeCtx();
  t.after(cleanup);
  ctx.runLibrarian = async () => ({
    reply: "Refined: 3 pages updated 🪣",
    usage: { inputTokens: 100, outputTokens: 50, costUsd: 0.01 },
  });
  const outcome = await handleCommand("refine", ctx);
  assert.equal(outcome.reply, "Refined: 3 pages updated 🪣");
  assert.equal(outcome.usage?.costUsd, 0.01);
});

test("new category creates file, updates config, persists", async (t) => {
  const { ctx, dir, persisted, cleanup } = makeCtx();
  t.after(cleanup);
  const { reply } = await handleCommand("new category Recipes: things to cook", ctx);
  assert.match(reply, /recipes\.md ready/);
  assert.ok(existsSync(join(dir, "notes", "recipes.md")));
  assert.ok(ctx.config.categories.some((c) => c.name === "recipes" && c.hint === "things to cook"));
  assert.equal(persisted.length, 1);
});

test("duplicate new category is a no-op with message", async (t) => {
  const { ctx, cleanup } = makeCtx();
  t.after(cleanup);
  const { reply } = await handleCommand("new category reading", ctx);
  assert.match(reply, /already exists/);
});

test("rename category moves the file and rewrites config", async (t) => {
  const { ctx, dir, cleanup } = makeCtx();
  t.after(cleanup);
  ctx.store.appendEntry("reading", { id: "cap_R1", summary: "An entry.", source: "x" });
  const { reply } = await handleCommand("rename category reading to library", ctx);
  assert.match(reply, /reading\.md → library\.md/);
  assert.ok(!existsSync(join(dir, "notes", "reading.md")));
  const content = readFileSync(join(dir, "notes", "library.md"), "utf8");
  assert.match(content, /^# library/);
  assert.match(content, /An entry\./);
  assert.ok(ctx.config.categories.some((c) => c.name === "library"));
  assert.ok(!ctx.config.categories.some((c) => c.name === "reading"));
});

test("merge moves entries and removes source category", async (t) => {
  const { ctx, dir, cleanup } = makeCtx();
  t.after(cleanup);
  ctx.store.appendEntry("health", { id: "cap_H1", summary: "Stretch daily.", source: "voice note" });
  const { reply } = await handleCommand("merge health into reading", ctx);
  assert.match(reply, /1 entries moved/);
  assert.ok(!existsSync(join(dir, "notes", "health.md")));
  assert.match(readFileSync(join(dir, "notes", "reading.md"), "utf8"), /Stretch daily\./);
  assert.ok(!ctx.config.categories.some((c) => c.name === "health"));
});

test("review-later cannot be renamed or merged away", async (t) => {
  const { ctx, cleanup } = makeCtx();
  t.after(cleanup);
  assert.match((await handleCommand("rename review-later to junk", ctx)).reply, /built in/);
  assert.match((await handleCommand("merge review-later into reading", ctx)).reply, /built in/);
});

test("refile finds the entry via LLM and moves it", async (t) => {
  const { ctx, llm, dir, cleanup } = makeCtx();
  t.after(cleanup);
  ctx.store.appendEntry("reading", {
    id: "cap_SOUP",
    summary: "Grandma's tomato soup recipe.",
    source: "https://example.com/soup",
    date: "2026-07-20",
  });
  llm.respondWith({ id: "cap_SOUP" });

  const { reply } = await handleCommand("refile the soup thing to recipes", ctx);
  assert.match(reply, /Refiled from reading\.md to recipes\.md/);
  assert.doesNotMatch(readFileSync(join(dir, "notes", "reading.md"), "utf8"), /tomato soup/);
  const recipes = readFileSync(join(dir, "notes", "recipes.md"), "utf8");
  assert.match(recipes, /tomato soup/);
  assert.match(recipes, /## 2026-07-20 \(1\)/, "original date preserved");
  assert.match(recipes, /Source: https:\/\/example\.com\/soup/);
});

test("refile with no match replies helpfully", async (t) => {
  const { ctx, llm, cleanup } = makeCtx();
  t.after(cleanup);
  ctx.store.appendEntry("reading", { id: "cap_X", summary: "Something.", source: "x" });
  llm.respondWith({ id: null });
  const { reply } = await handleCommand("refile the quantum blog post to physics", ctx);
  assert.match(reply, /Couldn't find an entry/);
});

test("inbox command returns the note for direct filing", async (t) => {
  const { ctx, cleanup } = makeCtx();
  t.after(cleanup);
  const outcome = await handleCommand("inbox remember to call the bank", ctx);
  assert.equal(outcome.inboxNote, "remember to call the bank");
});

test("free-form imperative maps onto a structured command via LLM", async (t) => {
  const { ctx, llm, dir, cleanup } = makeCtx();
  t.after(cleanup);
  llm.respondWith({ command: "new-category", args: ["travel", "trips and places"] });
  const { reply } = await handleCommand("make me a bucket for travel stuff please", ctx);
  assert.match(reply, /travel\.md ready/);
  assert.ok(existsSync(join(dir, "notes", "travel.md")));
});

test("unmappable free-form order gets help, not hallucinated action", async (t) => {
  const { ctx, llm, cleanup } = makeCtx();
  t.after(cleanup);
  llm.respondWith({ command: "none", args: [] });
  const { reply } = await handleCommand("dance for me", ctx);
  assert.match(reply, /Not sure how to do that/);
});
