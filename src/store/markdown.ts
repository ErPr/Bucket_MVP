import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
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
  /** Short kebab-case topic tags for cross-file grep (owner-requested). */
  tags?: string[];
  date?: string; // YYYY-MM-DD, defaults to today
  tokens?: number;
  costUsd?: number;
}

export class StoreError extends Error {}

export interface EntryBlock {
  category: string;
  heading: string;
  date: string;
  /** Full block text including heading, summary, source, and id comment. */
  text: string;
  id: string | null;
}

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
    const tagLine =
      entry.tags && entry.tags.length > 0 ? `Tags: ${entry.tags.join(", ")}\n` : "";
    const block =
      `${heading}\n` +
      `${entry.summary.trim()}\n` +
      `Source: ${entry.source}\n` +
      tagLine +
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

  /**
   * Recent entries across all categories, formatted as filing examples for
   * the summarize prompt: `[category] <heading>: <first summary line>`.
   */
  recentEntries(limit = 6): string {
    const rows: { date: string; line: string }[] = [];
    for (const cat of this.listCategories()) {
      const content = this.readCategory(cat);
      const blocks = content.split(/^(?=## \d{4}-\d{2}-\d{2})/m).filter((b) => b.startsWith("## "));
      const last = blocks[blocks.length - 1];
      if (!last) continue;
      const lines = last.split("\n");
      const heading = lines[0] ?? "";
      const firstLine = lines[1] ?? "";
      const date = heading.slice(3, 13);
      rows.push({ date, line: `[${cat}] ${heading.slice(3)}: ${firstLine}` });
    }
    return rows
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, limit)
      .map((r) => r.line)
      .join("\n");
  }

  /** Parse a category file into entry blocks (heading + body + id). */
  entryBlocks(category: string): EntryBlock[] {
    const content = this.readCategory(category);
    const blocks: EntryBlock[] = [];
    for (const raw of content.split(/^(?=## \d{4}-\d{2}-\d{2})/m)) {
      if (!raw.startsWith("## ")) continue;
      const heading = raw.split("\n", 1)[0]!;
      const id = raw.match(/<!-- id:(\S+)/)?.[1] ?? null;
      blocks.push({
        category,
        heading,
        date: heading.slice(3, 13),
        text: raw.trimEnd(),
        id,
      });
    }
    return blocks;
  }

  /** All entries across categories, oldest first within each file. */
  allEntries(): EntryBlock[] {
    return this.listCategories().flatMap((c) => this.entryBlocks(c));
  }

  /** Case-insensitive term search over entry blocks (grep-style, §9). */
  searchEntries(terms: string[]): EntryBlock[] {
    if (terms.length === 0) return [];
    const lowered = terms.map((t) => t.toLowerCase());
    return this.allEntries().filter((b) => {
      const hay = b.text.toLowerCase();
      return lowered.some((t) => hay.includes(t));
    });
  }

  /** Search wiki pages; returns page name + full content per hit. */
  searchWiki(terms: string[]): { page: string; content: string }[] {
    const lowered = terms.map((t) => t.toLowerCase());
    const hits: { page: string; content: string }[] = [];
    for (const page of this.listWikiPages()) {
      if (page.startsWith("_")) continue;
      const content = this.readWikiPage(page)!;
      if (lowered.some((t) => content.toLowerCase().includes(t))) {
        hits.push({ page, content });
      }
    }
    return hits;
  }

  /**
   * Move one entry to another category (user-initiated refile — the one
   * sanctioned edit of a category file besides appends). The entry keeps
   * its original date; the (n) is recomputed for the target file.
   */
  refileEntry(captureId: string, toCategory: string): { from: string; to: string } {
    for (const category of this.listCategories()) {
      const blocks = this.entryBlocks(category);
      const target = blocks.find((b) => b.id === captureId);
      if (!target) continue;

      const path = this.categoryPath(category);
      const content = readFileSync(path, "utf8");
      const removed = content.replace(target.text + "\n\n", "").replace(target.text, "");
      writeFileSync(path + ".tmp", removed, { mode: 0o600 });
      renameSync(path + ".tmp", path);

      const body = target.text.split("\n").slice(1).join("\n");
      const summaryLines = body
        .split("\n")
        .filter((l) => !l.startsWith("Source: ") && !l.startsWith("Tags: ") && !l.startsWith("<!--"));
      const source = body.split("\n").find((l) => l.startsWith("Source: "))?.slice(8) ?? "unknown";
      const tagsLine = body.split("\n").find((l) => l.startsWith("Tags: "))?.slice(6);
      const res = this.appendEntry(toCategory, {
        id: captureId,
        summary: summaryLines.join("\n"),
        source,
        ...(tagsLine ? { tags: tagsLine.split(",").map((t) => t.trim()).filter(Boolean) } : {}),
        date: target.date,
      });
      return { from: `${category}.md`, to: res.file };
    }
    throw new StoreError(`no entry with id ${captureId}`);
  }

  /** Rename a category file (user-initiated). */
  renameCategory(from: string, to: string): { from: string; to: string } {
    const fromPath = this.categoryPath(from);
    if (!existsSync(fromPath)) throw new StoreError(`no such category: ${from}`);
    const toPath = this.categoryPath(to);
    if (existsSync(toPath)) throw new StoreError(`category already exists: ${to}`);
    const content = readFileSync(fromPath, "utf8");
    const newHeader = `# ${basename(toPath, ".md")}\n`;
    writeFileSync(toPath, content.replace(/^# .*\n/, newHeader), { mode: 0o600 });
    rmSync(fromPath);
    return { from: `${basename(fromPath)}`, to: `${basename(toPath)}` };
  }

  /** Merge one category's entries into another, removing the source file. */
  mergeCategory(from: string, to: string): { moved: number } {
    const blocks = this.entryBlocks(from);
    this.ensureCategory(to);
    const toPath = this.categoryPath(to);
    let appended = readFileSync(toPath, "utf8");
    if (!appended.endsWith("\n\n")) appended += appended.endsWith("\n") ? "\n" : "\n\n";
    for (const b of blocks) {
      appended += b.text + "\n\n";
    }
    writeFileSync(toPath + ".tmp", appended, { mode: 0o600 });
    renameSync(toPath + ".tmp", toPath);
    rmSync(this.categoryPath(from));
    return { moved: blocks.length };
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
