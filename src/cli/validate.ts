/**
 * Live credential validation (§10.2): a typo must fail in two seconds at
 * entry, never as a broken system an hour later. Each check makes one real
 * API call. fetch is injectable for tests.
 */

export interface ValidationResult {
  ok: boolean;
  detail: string;
}

export async function validateAnthropicKey(
  key: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ValidationResult> {
  try {
    const res = await fetchImpl("https://api.anthropic.com/v1/models", {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 200) return { ok: true, detail: "key accepted" };
    if (res.status === 401) {
      return { ok: false, detail: "Anthropic rejected that key (HTTP 401). Re-copy it with the console's copy button." };
    }
    return { ok: false, detail: `Anthropic returned HTTP ${res.status}. Try again in a moment.` };
  } catch (e) {
    return { ok: false, detail: `couldn't reach api.anthropic.com: ${(e as Error).message}` };
  }
}

export async function validateTelegramToken(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ValidationResult & { botUsername?: string }> {
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/getMe`, {
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json()) as { ok: boolean; result?: { username?: string } };
    if (body.ok && body.result?.username) {
      return { ok: true, detail: `connected to @${body.result.username}`, botUsername: body.result.username };
    }
    return { ok: false, detail: "Telegram rejected that token. Re-copy it from @BotFather." };
  } catch (e) {
    return { ok: false, detail: `couldn't reach api.telegram.org: ${(e as Error).message}` };
  }
}

/**
 * Ownership proof (§10.1): message the claimed owner ID "reply YES" and wait
 * for that exact reply from that exact user. Proves both that the bot can
 * message them (they pressed START) and that the ID belongs to them.
 */
export async function confirmOwnership(
  token: string,
  ownerId: number,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 120_000,
  pollTimeoutSec = 10,
): Promise<ValidationResult> {
  const api = (m: string): string => `https://api.telegram.org/bot${token}/${m}`;

  const sent = await fetchImpl(api("sendMessage"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: ownerId,
      text: "🪣 Setting up Bucket — reply YES to confirm this is you.",
    }),
  });
  if (!sent.ok) {
    return {
      ok: false,
      detail:
        `couldn't message that Telegram ID (HTTP ${sent.status}). ` +
        "Did you press START on your bot, and is the ID right? (@userinfobot tells you.)",
    };
  }

  let offset = 0;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetchImpl(
      `${api("getUpdates")}?timeout=${pollTimeoutSec}&offset=${offset}`,
      { signal: AbortSignal.timeout((pollTimeoutSec + 5) * 1000) },
    );
    if (!res.ok) continue;
    const body = (await res.json()) as {
      ok: boolean;
      result?: { update_id: number; message?: { from?: { id: number }; text?: string } }[];
    };
    for (const update of body.result ?? []) {
      offset = Math.max(offset, update.update_id + 1);
      const msg = update.message;
      if (msg?.from?.id === ownerId && /^\s*yes\s*$/i.test(msg.text ?? "")) {
        return { ok: true, detail: "ownership confirmed" };
      }
    }
  }
  return { ok: false, detail: "no YES reply within 2 minutes — try again." };
}
