import type { Llm, LlmRequest, LlmResponse } from "../llm.js";

/**
 * Deterministic LLM stand-in for tests and offline `make dev`: extracts a
 * "summary" from the captured content and routes to the first category
 * (or a scripted response when one is queued).
 */
export class FakeLlm implements Llm {
  calls: LlmRequest[] = [];
  private scripted: unknown[] = [];

  /** Queue a JSON object to return for the next schema call. */
  respondWith(json: unknown): void {
    this.scripted.push(json);
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    this.calls.push(req);
    const usage = { inputTokens: 500, outputTokens: 60, costUsd: 0.0024 };

    if (this.scripted.length > 0) {
      const json = this.scripted.shift();
      return { text: JSON.stringify(json), json, usage };
    }

    if (req.schema) {
      const text = req.content.find((p) => p.type === "text");
      const contentMatch = text?.type === "text"
        ? text.text.match(/--- BEGIN CAPTURED CONTENT[^\n]*---\n([\s\S]*?)\n--- END/)
        : null;
      const snippet = (contentMatch?.[1] ?? "captured content").slice(0, 120).replace(/\s+/g, " ").trim();
      const categoryMatch = req.system.match(/^- ([a-z0-9-]+)/m);
      const json = {
        summary: `(dev summary) ${snippet}`,
        category: categoryMatch?.[1] ?? "review-later",
        tags: ["dev-fixture"],
        confidence: 0.9,
      };
      return { text: JSON.stringify(json), json, usage };
    }

    return { text: "(dev response)", usage };
  }
}
