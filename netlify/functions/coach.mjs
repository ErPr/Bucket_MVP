// Coach proxy — the only server-side code in this app.
// Accepts { system, messages } from the client, forwards to the Anthropic
// Messages API with the key from the environment, returns the response JSON.
// The API key never reaches the browser.

const MODEL = "claude-sonnet-4-6";
const MAX_TOKENS = 1000;

// Basic per-IP rate limit: sliding window, in-memory. Per-instance only,
// which is fine for a single-user app — it exists to blunt abuse of the
// public URL, not to be exact.
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 20;
const hits = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  // keep the map from growing unbounded
  if (hits.size > 1000) {
    for (const [k, v] of hits) {
      if (v.every((t) => now - t >= RATE_WINDOW_MS)) hits.delete(k);
    }
  }
  return false;
}

export default async (req) => {
  // CORS locked to the app's own origin (override with ALLOWED_ORIGIN if the
  // app is ever served from a different domain than the function).
  const selfOrigin = new URL(req.url).origin;
  const allowedOrigin = process.env.ALLOWED_ORIGIN || selfOrigin;
  const cors = {
    "access-control-allow-origin": allowedOrigin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    vary: "origin",
  };
  const json = (body, status) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "content-type": "application/json" },
    });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const origin = req.headers.get("origin");
  if (origin && origin !== allowedOrigin) return json({ error: "origin not allowed" }, 403);

  const ip = req.headers.get("x-nf-client-connection-ip") || "unknown";
  if (rateLimited(ip)) return json({ error: "rate limited — wait a minute" }, 429);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid JSON body" }, 400);
  }
  const { system, messages } = body || {};
  if (typeof system !== "string" || system.length > 20_000) {
    return json({ error: "system must be a string" }, 400);
  }
  if (
    !Array.isArray(messages) ||
    messages.length === 0 ||
    messages.length > 40 ||
    !messages.every(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.length <= 20_000
    )
  ) {
    return json({ error: "messages must be an array of {role, content} turns" }, 400);
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return json({ error: "ANTHROPIC_API_KEY is not configured on the server" }, 500);
  }

  try {
    const upstream = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model: MODEL, max_tokens: MAX_TOKENS, system, messages }),
    });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: { ...cors, "content-type": "application/json" },
    });
  } catch {
    return json({ error: "upstream request failed" }, 502);
  }
};

export const config = { path: "/api/coach" };
