import type { IncomingMessage } from "../channel/types.js";

/**
 * Input classification (§7.2): URL / image / voice / video / instruction /
 * question / plain text. Pure heuristics — cheap, testable, no LLM call.
 * The summarize step downstream does the semantically hard work.
 */

export type InputKind =
  | { kind: "article-url"; url: string; note?: string }
  | { kind: "video-url"; url: string; note?: string }
  | { kind: "image" }
  | { kind: "voice" }
  | { kind: "video" }
  | { kind: "command"; text: string }
  | { kind: "question"; text: string }
  | { kind: "text"; text: string };

// file:// is accepted so `make dev` and tests can capture local fixtures.
const URL_RE = /(?:https?|file):\/\/[^\s<>"')\]]+/i;

const VIDEO_HOSTS =
  /(^|\.)(instagram\.com|tiktok\.com|youtube\.com\/shorts|youtu\.be)/i;

const COMMAND_START =
  /^(refine|refile\s|new category\s|rename\s|merge\s|status\b|help\b|inbox\b)/i;

const QUESTION_START =
  /^(what|where|when|who|whose|why|how|which|did|do|does|is|are|was|were|can|could|have|has|had|should|would|will|am)\b/i;

export function classify(msg: IncomingMessage): InputKind {
  // Attachments win: a photo with a caption is still an image capture.
  const att = msg.attachments[0];
  if (att) {
    if (att.kind === "image") return { kind: "image" };
    if (att.kind === "voice") return { kind: "voice" };
    if (att.kind === "video") return { kind: "video" };
    // Documents fall through to text handling of the caption for now.
  }

  const text = (msg.text ?? "").trim();
  if (!text) return { kind: "text", text: "" };

  const urlMatch = text.match(URL_RE);
  if (urlMatch) {
    const url = urlMatch[0];
    let host = "";
    try {
      const u = new URL(url);
      host = u.host + u.pathname;
    } catch {
      // fall through to article handling with the raw match
    }
    if (VIDEO_HOSTS.test(host)) {
      return { kind: "video-url", url };
    }
    return { kind: "article-url", url };
  }

  if (COMMAND_START.test(text)) return { kind: "command", text };

  if (text.endsWith("?") || QUESTION_START.test(text)) {
    return { kind: "question", text };
  }

  return { kind: "text", text };
}
