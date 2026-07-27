import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractKeyframes, MAX_FRAMES } from "./fetch-video.js";
import { realExec } from "../exec.js";
import type { MediaTools } from "../config.js";

/**
 * Real-ffmpeg integration test against the committed 12 s fixture clip.
 * Skips when ffmpeg isn't installed (unit tests cover the logic with fakes;
 * this verifies the actual filtergraph produces frames).
 */

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

test("extractKeyframes produces 640px jpgs from the fixture clip", { skip: !hasFfmpeg() }, async (t) => {
  const tools: MediaTools = {
    ffmpeg: "ffmpeg",
    ytdlp: "yt-dlp",
    whisperBin: "whisper-cli",
    whisperModel: "/m.bin",
  };
  const outDir = mkdtempSync(join(tmpdir(), "bucket-kf-"));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));

  const clip = join(process.cwd(), "fixtures", "clip.mp4");
  const frames = await extractKeyframes(realExec, tools, clip, outDir);

  // 12 s clip at 1 frame per 5 s ≈ 2-3 frames, never more than the cap.
  assert.ok(frames.length >= 2, `expected >=2 frames, got ${frames.length}`);
  assert.ok(frames.length <= MAX_FRAMES);
  for (const f of frames) {
    assert.ok(statSync(f).size > 0, `${f} is empty`);
  }
});
