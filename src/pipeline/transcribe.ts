import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MediaTools } from "../config.js";
import { realExec, type ExecFn } from "../exec.js";

/**
 * whisper.cpp transcription (§5). Mirrors the reference stt.sh exactly:
 * ffmpeg → 16 kHz mono wav → whisper-cli -m <model> -nt -f <wav>.
 * Local and free; base.en on a 1-vCPU box is the proven configuration.
 */
export class Transcriber {
  constructor(
    private tools: MediaTools,
    private exec: ExecFn = realExec,
  ) {}

  async transcribe(mediaPath: string): Promise<string> {
    const dir = mkdtempSync(join(tmpdir(), "bucket-stt-"));
    const wav = join(dir, "audio.wav");
    try {
      await this.exec(this.tools.ffmpeg, [
        "-y",
        "-i", mediaPath,
        "-ar", "16000",
        "-ac", "1",
        wav,
      ]);
      const { stdout } = await this.exec(this.tools.whisperBin, [
        "-m", this.tools.whisperModel,
        "-nt",
        "-f", wav,
      ]);
      const transcript = stdout.trim();
      if (!transcript) {
        throw new Error("transcription produced no text (silent or unsupported audio?)");
      }
      return transcript;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
