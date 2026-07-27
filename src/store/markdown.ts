import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { slugifyCategory } from "../sanitize.js";

/**
 * Markdown store — the notes are the product (§3.3). Category files are
 * append-only; wiki pages are living documents the librarian may rewrite.
 * Plain markdown, no front-matter magic: openable in Notepad in ten years.
 */

export interface Entry {
  id: string;
  summary: string;
  source: string;
  date?: string; // YYYY-MM-DD, defaults to today
  tokens?: number;
  costUsd?: number;
}

export class StoreError extends Error {}

export class MarkdownStore {
  readonly notesDir: string;
  readonly wikiDir: string;

  constructor(dataDir: string) {
    this.notesDir = join(dataDir, "notes");
    this.wikiDir = join(this.notesDir, "wiki");
    mkdirSync(this.wikiDir, { recursive: true });
  }

  categoryPath(category: string): string {
    const slug = slugifyCategory(category);
    if (!slug) throw new StoreError(`invalid category name: ${category}`);
    return join(this.notesDir, `${slug}.md`);
  }

  /** Create the category file if missing. Returns the slug actually used. */
  ensureCategory(category: string): string {
    const path = this.categoryPath(category);
    if (!existsSync(path)) {
      writeFileSync(path, `# ${basename(path, ".md")}\n\n`, { mode: 0o600 });
    }
    return basename(path, ".md");
  }

  listCategories(): string[] {
    return readdirSync(this.notesDir)
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.slice(0, -3))
      .sort();
  }

  /**
   * Append one dated entry (§6 format). Never modifies existing content.
   * The (n) in the heading is the nth entry for that date in this file.
   */
  appendEntry(category: string, entry: Entry): { file: string; heading: string } {
    const slug = this.ensureCategory(category);
    const path = this.categoryPath(slug);
    const date = entry.date ?? new Date().toISOString().slice(0, 10);

    const existing = readFileSync(path, "utf8");
    const n = countEntriesForDate(existing, date) + 1;

    const meta: string[] = [`id:${entry.id}`];
    if (entry.tokens !== undefined) meta.push(`tokens:${entry.tokens}`);
    if (entry.costUsd !== undefined) meta.push(`cost:$${entry.costUsd.toFixed(2)}`);

    const heading = `## ${date} (${n})`;
    const block =
      `${heading}\n` +
      `${entry.summary.trim()}\n` +
      `Source: ${entry.source}\n` +
      `<!-- ${meta.join(" ")} -->\n\n`;

    const sep = existing.length === 0 || existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
    appendFileSync(path, sep + block);
    return { file: `${slug}.md`, heading };
  }

  readCategory(category: string): string {
    const path = this.categoryPath(category);
    if (!existsSync(path)) throw new StoreError(`no such category: ${category}`);
    return readFileSync(path, "utf8");
  }

  /** Wiki pages are living documents — full rewrite is allowed. */
  writeWikiPage(name: string, content: string): string {
    const safe = name.replace(/[/\\]/g, "-").replace(/^\.+/, "").trim();
    if (!safe || safe.length > 100) throw new StoreError(`invalid wiki page name: ${name}`);
    const path = join(this.wikiDir, `${safe}.md`);
    const tmp = path + ".tmp";
    writeFileSync(tmp, content, { mode: 0o600 });
    renameSync(tmp, path);
    return `wiki/${safe}.md`;
  }

  readWikiPage(name: string): string | null {
    const path = join(this.wikiDir, `${name}.md`);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  }

  listWikiPages(): string[] {
    return readdirSync(this.wikiDir)
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.slice(0, -3))
      .sort();
  }
}

function countEntriesForDate(content: string, date: string): number {
  const re = new RegExp(`^## ${date} \\(\\d+\\)$`, "gm");
  return (content.match(re) ?? []).length;
}
