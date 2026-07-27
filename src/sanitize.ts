/**
 * Input sanitizers for secrets and pasted text.
 *
 * Web consoles (DigitalOcean, etc.) inject carriage returns and
 * bracketed-paste / ANSI escape sequences into pasted text, silently
 * corrupting API keys and breaking config JSON. Every secret read from a
 * user must pass through here before validation or storage.
 */

// CSI sequences like \x1b[200~ (bracketed paste), \x1b[0m (colors), cursor moves.
const ANSI_CSI = /\x1b\[[0-9;]*[~a-zA-Z]/g;
// Stray escape characters that survive a partial sequence.
const BARE_ESC = /\x1b/g;

export function sanitizeSecret(raw: string): string {
  return raw
    .replace(/\r/g, "")
    .replace(ANSI_CSI, "")
    .replace(BARE_ESC, "")
    .trim();
}

/** Telegram user IDs are numeric. Returns the ID or null if invalid. */
export function parseTelegramId(raw: string): number | null {
  const cleaned = sanitizeSecret(raw);
  if (!/^[0-9]+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Category names become filenames (`notes/<category>.md`). Keep them safe:
 * lowercase, alphanumeric plus dash, no path tricks.
 */
export function slugifyCategory(raw: string): string | null {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slug.length > 0 && slug.length <= 64 ? slug : null;
}
