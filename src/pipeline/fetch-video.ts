import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaTools } from "../config.js";
import { realExec, type ExecFn } from "../exec.js";
import type { Transcriber } from "./transcribe.js";

/**
 * Short-form video acquisition (§7.3), behind an interface so the Phase-2/3
 * user-side capture companion can slot in without pipeline changes (§13).
 *
 * The yt-dlp implementation mirrors the reference ig-digest.sh: metadata via
 * --print, download, ffmpeg keyframes (1 per 5 s, max 12, 640 px wide),
 * whisper transcript. Best-effort by design (§14): on download failure it
 * falls back to metadata only and the caller tells the user a screenshot
 * works better.
 */

export interface VideoDigest {
  url: string;
  /** "uploader | title | description" when available. */
  metadata: string;
  /** Keyframe jpg paths, present when the download succeeded. */
  framePaths: string[];
  transcript: string;
  /** True when only metadata could be acquired. */
  metadataOnly: boolean;
  /** Call when done with framePaths to remove temp files. */
  cleanup(): void;
}

export interface VideoAcquirer {
  acquire(url: string): Promise<VideoDigest>;
}

export const MAX_FRAMES = 12;

export class YtDlpAcquirer implements VideoAcquirer {
  constructor(
    private tools: MediaTools,
    private transcriber: Transcriber,
    private exec: ExecFn = realExec,
  ) {}

  async acquire(url: string): Promise<VideoDigest> {
    let metadata = "";
    try {
      const { stdout } = await this.exec(this.tools.ytdlp, [
        "-q",
        "--no-warnings",
        "--skip-download",
        "--print", "%(uploader)s | %(title)s | %(description).600s",
        url,
      ], { timeoutMs: 60_000 });
      metadata = stdout.trim();
    } catch {
      // metadata is best-effort; the download attempt below may still work
    }

    const dir = mkdtempSync(join(tmpdir(), "bucket-video-"));
    const cleanup = (): void => rmSync(dir, { recursive: true, force: true });

    try {
      await this.exec(this.tools.ytdlp, [
        "-q",
        "--no-warnings",
        "-o", join(dir, "media.%(ext)s"),
        url,
      ], { timeoutMs: 240_000 });

      const mediaFile = readdirSync(dir).find((f) => f.startsWith("media."));
      if (!mediaFile) throw new Error("yt-dlp reported success but wrote no file");
      const mediaPath = join(dir, mediaFile);

      const framePaths = await extractKeyframes(this.exec, this.tools, mediaPath, dir);

      let transcript = "";
      try {
        transcript = await this.transcriber.transcribe(mediaPath);
      } catch {
        // Silent or music-only video: frames + metadata still make a summary.
      }

      return { url, metadata, framePaths, transcript, metadataOnly: false, cleanup };
    } catch {
      cleanup();
      return {
        url,
        metadata,
        framePaths: [],
        transcript: "",
        metadataOnly: true,
        cleanup: () => {},
      };
    }
  }
}

/** ffmpeg keyframes: 1 per 5 s, 640 px wide, capped at MAX_FRAMES (§7.3). */
export async function extractKeyframes(
  exec: ExecFn,
  tools: MediaTools,
  mediaPath: string,
  outDir: string,
): Promise<string[]> {
  await exec(tools.ffmpeg, [
    "-y",
    "-i", mediaPath,
    "-vf", "fps=1/5,scale=640:-1",
    "-frames:v", String(MAX_FRAMES),
    join(outDir, "frame%02d.jpg"),
  ]);
  return readdirSync(outDir)
    .filter((f) => /^frame\d+\.jpg$/.test(f))
    .sort()
    .map((f) => join(outDir, f));
}
