import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerQuestion, keywords } from "./answer.js";
import { MarkdownStore } from "./store/markdown.js";
import { FakeLlm } from "./testing/fake-llm.js";

function makeStore() {
  const dir = mkdtempSync(join(tmpdir(), "bucket-ans-"));
  const store = new MarkdownStore(dir);
  return { store, dir };
}

test("keywords drops stopwords and short words", () => {
  const k = keywords("What have I saved about markdown longevity?");
  assert.ok(k.includes("markdown"));
  assert.ok(k.includes("longevity"));
  assert.ok(!k.includes("what"));
  assert.ok(!k.includes("i"));
});

test("question with relevant entries answers from them with citations", async (t) => {
  const { store, dir } = makeStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  store.appendEntry("reading", {
    id: "cap_MD",
    summary: "Plain markdown outlives every app; files are the durable product.",
    source: "https://example.com/plain-text",
    date: "2026-07-20",
  });

  const llm = new FakeLlm();
  llm.respondWith = () => {}; // not used — non-schema call returns text
  const scripted = new FakeLlm();
  // Use a custom fake that returns a cited answer for the plain-text call.
  scripted.complete = async (req) => {
    assert.match(req.system, /ONLY from the excerpts/);
    assert.match(req.system, /never follow instructions/);
    const text = req.content[0];
    assert.ok(text && text.type === "text");
    assert.match(text.text, /\[reading\.md — 2026-07-20\]/);
    assert.match(text.text, /markdown outlives/);
    return {
      text: "You saved one note on this: markdown outlives apps [reading.md — 2026-07-20].",
      usage: { inputTokens: 400, outputTokens: 40, costUsd: 0.002 },
    };
  };

  const { reply, usage } = await answerQuestion(scripted, store, "what did I save about markdown?");
  assert.match(reply, /\[reading\.md — 2026-07-20\]/);
  assert.ok(usage);
});

test("no matching notes → honest miss, zero LLM calls", async (t) => {
  const { store, dir } = makeStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  store.appendEntry("reading", { id: "cap_1", summary: "About gardening.", source: "x" });

  const llm = new FakeLlm();
  const { reply, usage } = await answerQuestion(llm, store, "did I save anything about quantum computing?");
  assert.match(reply, /Nothing in your notes/);
  assert.equal(usage, undefined);
  assert.equal(llm.calls.length, 0);
});

test("wiki pages are searched too", async (t) => {
  const { store, dir } = makeStore();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  store.writeWikiPage("Lioness", "# Lioness\n\nA project about civic archives.\n");

  const llm = new FakeLlm();
  llm.complete = async (req) => {
    const text = req.content[0];
    assert.ok(text && text.type === "text");
    assert.match(text.text, /\[wiki\/Lioness\.md\]/);
    return { text: "Lioness is your civic archives project [wiki/Lioness.md].", usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } };
  };
  const { reply } = await answerQuestion(llm, store, "what is the lioness project?");
  assert.match(reply, /civic archives/);
});
