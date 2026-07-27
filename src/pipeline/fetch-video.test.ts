import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { MAX_FRAMES, YtDlpAcquirer } from "./fetch-video.js";
import { Transcriber } from "./transcribe.js";
import type { ExecFn } from "../exec.js";
import type { MediaTools } from "../config.js";

const TOOLS: MediaTools = {
  ffmpeg: "ffmpeg",
  ytdlp: "yt-dlp",
  whisperBin: "whisper-cli",
  whisperModel: "/models/m.bin",
};

const URL = "https://www.instagram.com/reel/abc123/";

function makeAcquirer(behavior: {
  metadata?: string;
  downloadFails?: boolean;
  transcript?: string;
}) {
  const calls: { bin: string; args: string[] }[] = [];
  const exec: ExecFn = async (bin, args) => {
    calls.push({ bin, args });
    if (bin === "yt-dlp" && args.includes("--skip-download")) {
      if (behavior.metadata === undefined) throw new Error("no metadata");
      return { stdout: behavior.metadata + "\n", stderr: "" };
    }
    if (bin === "yt-dlp") {
      if (behavior.downloadFails) throw new Error("blocked");
      // Simulate the download: write media file into the -o target dir.
      const outArg = args[args.indexOf("-o") + 1]!;
      const dir = outArg.replace(/\/media\.%\(ext\)s$/, "");
      writeFileSync(join(dir, "media.mp4"), "fake video bytes");
      return { stdout: "", stderr: "" };
    }
    if (bin === "ffmpeg") {
      // Frame extraction writes frames; audio conversion writes wav.
      const last = args[args.length - 1]!;
      if (last.includes("frame%02d.jpg")) {
        const dir = last.replace(/\/frame%02d\.jpg$/, "");
        for (let i = 1; i <= 3; i++) {
          writeFileSync(join(dir, `frame0${i}.jpg`), "jpg");
        }
      } else {
        writeFileSync(last, "wav");
      }
      return { stdout: "", stderr: "" };
    }
    if (bin === "whisper-cli") {
      if (behavior.transcript === undefined) throw new Error("whisper failed");
      return { stdout: behavior.transcript, stderr: "" };
    }
    throw new Error(`unexpected bin ${bin}`);
  };
  const transcriber = new Transcriber(TOOLS, exec);
  return { acquirer: new YtDlpAcquirer(TOOLS, transcriber, exec), calls };
}

test("successful acquisition: metadata + keyframes + transcript", async () => {
  const { acquirer, calls } = makeAcquirer({
    metadata: "someuser | Cool reel | A caption",
    transcript: "This is what the reel says.",
  });
  const digest = await acquirer.acquire(URL);

  assert.equal(digest.metadataOnly, false);
  assert.equal(digest.metadata, "someuser | Cool reel | A caption");
  assert.equal(digest.transcript, "This is what the reel says.");
  assert.equal(digest.framePaths.length, 3);
  assert.ok(digest.framePaths.every((p) => existsSync(p)));
  assert.ok(digest.framePaths.every((p) => /^frame\d+\.jpg$/.test(basename(p))));

  // keyframe extraction used the spec'd filter and cap
  const frameCall = calls.find((c) => c.bin === "ffmpeg" && c.args.some((a) => a.includes("fps=1/5")));
  assert.ok(frameCall, "ffmpeg keyframe call missing");
  assert.ok(frameCall.args.includes("fps=1/5,scale=640:-1"));
  assert.ok(frameCall.args.includes(String(MAX_FRAMES)));

  digest.cleanup();
  assert.ok(digest.framePaths.every((p) => !existsSync(p)), "cleanup removed frames");
});

test("download failure falls back to metadata only", async () => {
  const { acquirer } = makeAcquirer({
    metadata: "someuser | Blocked reel | caption text",
    downloadFails: true,
  });
  const digest = await acquirer.acquire(URL);
  assert.equal(digest.metadataOnly, true);
  assert.equal(digest.metadata, "someuser | Blocked reel | caption text");
  assert.deepEqual(digest.framePaths, []);
});

test("total failure yields empty metadata-only digest", async () => {
  const { acquirer } = makeAcquirer({ downloadFails: true });
  const digest = await acquirer.acquire(URL);
  assert.equal(digest.metadataOnly, true);
  assert.equal(digest.metadata, "");
});

test("silent video (whisper fails) still returns frames", async () => {
  const { acquirer } = makeAcquirer({ metadata: "u | t | d" });
  const digest = await acquirer.acquire(URL);
  assert.equal(digest.metadataOnly, false);
  assert.equal(digest.transcript, "");
  assert.equal(digest.framePaths.length, 3);
  digest.cleanup();
});

test("yt-dlp is invoked argv-style with the URL as a plain argument", async () => {
  const { acquirer, calls } = makeAcquirer({ metadata: "u | t | d", transcript: "x" });
  const evil = "https://www.instagram.com/reel/$(rm -rf ~)/";
  await (await acquirer.acquire(evil)).cleanup();
  for (const c of calls.filter((c) => c.bin === "yt-dlp")) {
    assert.equal(c.args[c.args.length - 1], evil, "URL passed as literal argv element");
  }
});
