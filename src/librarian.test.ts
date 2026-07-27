import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Librarian, localClock, NIGHTLY_HHMM } from "./librarian.js";
import { validateConfig } from "./config.js";
import { MarkdownStore } from "./store/markdown.js";
import { FakeLlm } from "./testing/fake-llm.js";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "bucket-lib-"));
  const store = new MarkdownStore(dir);
  const config = validateConfig({
    anthropicApiKey: "sk-ant-x",
    telegramBotToken: "t",
    ownerTelegramId: 1,
    categories: [{ name: "projects", hint: "" }],
    dataDir: dir,
  });
  const llm = new FakeLlm();
  const librarian = new Librarian(store, llm, config);
  return { dir, store, llm, librarian, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function fileHash(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

test("refine creates wiki pages with [[links]] + Sources, updates Home and _state, never touches category files", async (t) => {
  const { dir, store, llm, librarian, cleanup } = setup();
  t.after(cleanup);

  store.appendEntry("projects", {
    id: "cap_L1",
    summary: "Kicked off Lioness, a civic archive project with Dana.",
    source: "voice note",
    date: "2026-07-25",
  });
  store.appendEntry("projects", {
    id: "cap_L2",
    summary: "Lioness got its first dataset donated.",
    source: "https://example.com/news",
    date: "2026-07-26",
  });
  const categoryHash = fileHash(join(dir, "notes", "projects.md"));

  llm.respondWith({
    pages: [
      {
        name: "Lioness",
        content:
          "# Lioness\n\nCivic archive project started July 2026 with [[Dana]].\n\n## Sources\n- projects.md — 2026-07-25\n- projects.md — 2026-07-26\n",
      },
      { name: "Dana", content: "# Dana\n\nCollaborator on [[Lioness]].\n\n## Sources\n- projects.md — 2026-07-25\n" },
    ],
    home: "# Home\n\n- [[Lioness]] — civic archive project (active)\n- [[Dana]] — collaborator\n",
    changelog: "Created Lioness and Dana, updated Home",
  });

  const { reply, usage } = await librarian.refine();

  assert.match(reply, /Created Lioness and Dana/);
  assert.ok(usage);

  const lioness = store.readWikiPage("Lioness")!;
  assert.match(lioness, /\[\[Dana\]\]/);
  assert.match(lioness, /## Sources\n- projects\.md — 2026-07-25/);
  assert.match(store.readWikiPage("Home")!, /\[\[Lioness\]\]/);

  const state = store.readWikiPage("_state")!;
  assert.match(state, new RegExp(`last-refined: ${new Date().toISOString().slice(0, 10)}`));
  assert.match(state, /- \d{4}-\d{2}-\d{2}: Created Lioness and Dana/);

  // The hard rule: category files untouched.
  assert.equal(fileHash(join(dir, "notes", "projects.md")), categoryHash);
});

test("nothing new since last refine → no LLM call", async (t) => {
  const { store, llm, librarian, cleanup } = setup();
  t.after(cleanup);
  store.writeWikiPage("_state", "# Librarian state\n\nlast-refined: 2099-01-01\n");
  store.appendEntry("projects", { id: "cap_1", summary: "Old.", source: "x", date: "2026-01-01" });

  const { reply, usage } = await librarian.refine();
  assert.match(reply, /Nothing new to refine/);
  assert.equal(usage, undefined);
  assert.equal(llm.calls.length, 0);
});

test("only entries since last-refined reach the LLM", async (t) => {
  const { store, llm, librarian, cleanup } = setup();
  t.after(cleanup);
  store.appendEntry("projects", { id: "cap_OLD", summary: "Ancient history.", source: "x", date: "2026-01-01" });
  store.appendEntry("projects", { id: "cap_NEW", summary: "Fresh news today.", source: "x", date: "2026-07-27" });
  store.writeWikiPage("_state", "# Librarian state\n\nlast-refined: 2026-07-01\n");

  llm.respondWith({ pages: [], home: "# Home\n", changelog: "No new entities" });
  await librarian.refine();

  const call = llm.calls[0]!;
  const text = call.content[0];
  assert.ok(text && text.type === "text");
  assert.match(text.text, /Fresh news today/);
  assert.doesNotMatch(text.text, /Ancient history/);
});

test("malicious or reserved page names are skipped", async (t) => {
  const { store, llm, librarian, cleanup } = setup();
  t.after(cleanup);
  store.appendEntry("projects", { id: "cap_1", summary: "Entry.", source: "x" });

  llm.respondWith({
    pages: [
      { name: "../../etc/evil", content: "bad" },
      { name: "_state", content: "overwrite attempt" },
      { name: "Home", content: "overwrite attempt" },
      { name: "Legit Page", content: "# Legit Page\n\nFine.\n" },
    ],
    home: "# Home\n\n- [[Legit Page]]\n",
    changelog: "x",
  });

  await librarian.refine();

  assert.deepEqual(
    store.listWikiPages().filter((p) => !p.startsWith("_")).sort(),
    ["Home", "Legit Page", "etcevil"].filter((p) => p !== "etcevil").sort(),
  );
  // _state was written by the librarian itself, not by the model's attempt.
  assert.doesNotMatch(store.readWikiPage("_state")!, /overwrite attempt/);
  assert.match(store.readWikiPage("Home")!, /Legit Page/, "librarian's own Home write");
});

test("changelog history accumulates in _state", async (t) => {
  const { store, llm, librarian, cleanup } = setup();
  t.after(cleanup);
  store.appendEntry("projects", { id: "cap_1", summary: "One.", source: "x" });

  llm.respondWith({ pages: [], home: "# Home\n", changelog: "First pass" });
  await librarian.refine();
  llm.respondWith({ pages: [], home: "# Home\n", changelog: "Second pass" });
  await librarian.refine();

  const state = store.readWikiPage("_state")!;
  assert.match(state, /Second pass/);
  assert.match(state, /First pass/);
  assert.ok(state.indexOf("Second pass") < state.indexOf("First pass"), "newest first");
});

test("localClock resolves timezone-local date and time", () => {
  const now = new Date("2026-07-27T08:30:00Z");
  assert.deepEqual(localClock("UTC", now), { date: "2026-07-27", hhmm: "08:30" });
  // 08:30 UTC = 03:30 in Chicago (CDT, UTC-5) — the nightly trigger moment.
  assert.deepEqual(localClock("America/Chicago", now), { date: "2026-07-27", hhmm: NIGHTLY_HHMM });
});
