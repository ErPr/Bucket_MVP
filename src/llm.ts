import Anthropic from "@anthropic-ai/sdk";

/**
 * Thin LLM wrapper: every call reports token usage and cost so the agent can
 * log per-job spend (§5) and enforce the monthly ceiling (§14). The interface
 * is injectable so tests run against a fake with zero network.
 */

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface LlmRequest {
  system: string;
  /** User content: text, or mixed text + base64 images (for vision, M3). */
  content: LlmContentPart[];
  /** JSON schema for structured output. When set, `json` is the parsed result. */
  schema?: Record<string, unknown>;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
}

export type LlmContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: string; base64: string };

export interface LlmResponse {
  text: string;
  json?: unknown;
  usage: LlmUsage;
}

export interface Llm {
  complete(req: LlmRequest): Promise<LlmResponse>;
}

/** USD per million tokens (input, output). Unknown models use DEFAULT_PRICING. */
const PRICING: Record<string, [number, number]> = {
  "claude-sonnet-5": [3, 15],
  "claude-sonnet-4-6": [3, 15],
  "claude-sonnet-4-5": [3, 15],
  "claude-opus-5": [5, 25],
  "claude-opus-4-8": [5, 25],
  "claude-haiku-4-5": [1, 5],
};
const DEFAULT_PRICING: [number, number] = [3, 15];

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const [inRate, outRate] = PRICING[model] ?? DEFAULT_PRICING;
  return (inputTokens * inRate + outputTokens * outRate) / 1_000_000;
}

export class SpendCeilingError extends Error {
  constructor(ceiling: number) {
    super(
      `Monthly LLM spend has reached the $${ceiling} ceiling. ` +
        `Raise spendCeilingUsd in config.json to continue.`,
    );
  }
}

export class AnthropicLlm implements Llm {
  private client: Anthropic;

  constructor(
    apiKey: string,
    private model: string,
  ) {
    this.client = new Anthropic({ apiKey });
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    const content: Anthropic.ContentBlockParam[] = req.content.map((p) =>
      p.type === "text"
        ? { type: "text", text: p.text }
        : {
            type: "image",
            source: {
              type: "base64",
              media_type: p.mediaType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
              data: p.base64,
            },
          },
    );

    const params: Anthropic.MessageCreateParamsNonStreaming = {
      model: this.model,
      max_tokens: req.maxTokens ?? 1024,
      system: req.system,
      messages: [{ role: "user", content }],
      output_config: {
        effort: req.effort ?? "low",
        ...(req.schema
          ? { format: { type: "json_schema" as const, schema: req.schema } }
          : {}),
      },
    };

    const response = await this.client.messages.create(params);

    if (response.stop_reason === "refusal") {
      throw new Error("model declined the request (stop_reason: refusal)");
    }

    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");

    const usage: LlmUsage = {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      costUsd: costUsd(this.model, response.usage.input_tokens, response.usage.output_tokens),
    };

    let json: unknown;
    if (req.schema) {
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error(`model returned invalid JSON: ${text.slice(0, 200)}`);
      }
    }

    return { text, ...(json !== undefined ? { json } : {}), usage };
  }
}
