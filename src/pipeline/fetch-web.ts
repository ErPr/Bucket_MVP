import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

/**
 * Article acquisition (§7.3): fetch → readability extraction → ~25k char cap.
 * file:// URLs read from disk so `make dev` and tests run against fixtures
 * with no network.
 */

export const MAX_ARTICLE_CHARS = 25_000;
const FETCH_TIMEOUT_MS = 30_000;

export interface FetchedArticle {
  url: string;
  title: string;
  text: string;
  truncated: boolean;
}

export class FetchError extends Error {}

export async function fetchArticle(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchedArticle> {
  let html: string;
  if (url.startsWith("file://")) {
    try {
      html = readFileSync(fileURLToPath(url), "utf8");
    } catch (e) {
      throw new FetchError(`could not read ${url}: ${(e as Error).message}`);
    }
  } else {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; bucket-agent/0.1; personal capture)",
          accept: "text/html,application/xhtml+xml",
        },
        redirect: "follow",
      });
    } catch (e) {
      throw new FetchError(`could not fetch ${url}: ${(e as Error).message}`);
    }
    if (!res.ok) throw new FetchError(`fetch ${url} returned HTTP ${res.status}`);
    html = await res.text();
  }

  return extract(url, html);
}

export function extract(url: string, html: string): FetchedArticle {
  const { document } = parseHTML(html);
  const article = new Readability(document as unknown as Document, {
    charThreshold: 100,
  }).parse();

  let title = article?.title?.trim() ?? "";
  let text = (article?.textContent ?? "").trim();

  if (!text) {
    // Readability found no article body — fall back to stripped body text.
    const { document: doc } = parseHTML(html);
    for (const el of doc.querySelectorAll("script,style,nav,header,footer")) {
      el.remove();
    }
    text = (doc.body?.textContent ?? doc.documentElement?.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim();
    title = title || doc.querySelector("title")?.textContent?.trim() || "";
  }

  if (!text) throw new FetchError(`no readable content at ${url}`);

  const truncated = text.length > MAX_ARTICLE_CHARS;
  return {
    url,
    title,
    text: truncated ? text.slice(0, MAX_ARTICLE_CHARS) : text,
    truncated,
  };
}
