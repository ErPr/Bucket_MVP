import { test } from "node:test";
import assert from "node:assert/strict";
import { Transcriber } from "./transcribe.js";
import type { ExecFn } from "../exec.js";
import type { MediaTools } from "../config.js";

const TOOLS: MediaTools = {
  ffmpeg: "ffmpeg",
  ytdlp: "yt-dlp",
  whisperBin: "whisper-cli",
  whisperModel: "/models/ggml-base.en.bin",
};

test("transcribe runs ffmpeg 16kHz mono conversion then whisper-cli", async () => {
  const calls: { bin: string; args: string[] }[] = [];
  const fakeExec: ExecFn = async (bin, args) => {
    calls.push({ bin, args });
    if (bin === "whisper-cli") return { stdout: " Hello from the voice note. \n", stderr: "" };
    return { stdout: "", stderr: "" };
  };

  const t = new Transcriber(TOOLS, fakeExec);
  const transcript = await t.transcribe("/tmp/note.ogg");

  assert.equal(transcript, "Hello from the voice note.");
  assert.equal(calls.length, 2);

  const [ffmpeg, whisper] = calls;
  assert.equal(ffmpeg!.bin, "ffmpeg");
  assert.deepEqual(ffmpeg!.args.slice(0, 2), ["-y", "-i"]);
  assert.equal(ffmpeg!.args[2], "/tmp/note.ogg");
  assert.ok(ffmpeg!.args.includes("16000"), "16 kHz sample rate");
  assert.ok(ffmpeg!.args.includes("-ac") && ffmpeg!.args.includes("1"), "mono");

  assert.equal(whisper!.bin, "whisper-cli");
  assert.deepEqual(whisper!.args.slice(0, 2), ["-m", "/models/ggml-base.en.bin"]);
  assert.ok(whisper!.args.includes("-nt"), "no timestamps");
});

test("empty transcription is an error", async () => {
  const fakeExec: ExecFn = async () => ({ stdout: "   \n", stderr: "" });
  const t = new Transcriber(TOOLS, fakeExec);
  await assert.rejects(() => t.transcribe("/tmp/silent.ogg"), /no text/);
});

test("ffmpeg failure propagates", async () => {
  const fakeExec: ExecFn = async (bin) => {
    if (bin === "ffmpeg") throw new Error("ffmpeg exploded");
    return { stdout: "text", stderr: "" };
  };
  const t = new Transcriber(TOOLS, fakeExec);
  await assert.rejects(() => t.transcribe("/tmp/x.ogg"), /exploded/);
});
