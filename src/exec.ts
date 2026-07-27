import { execFile } from "node:child_process";

/**
 * Subprocess runner used by the media pipeline. Always argv-style (never a
 * shell), so URLs and filenames can't smuggle shell syntax. Injectable in
 * tests to fake whisper/yt-dlp/ffmpeg without the binaries installed.
 */

export interface ExecResult {
  stdout: string;
  stderr: string;
}

export type ExecFn = (
  bin: string,
  args: string[],
  opts?: { timeoutMs?: number },
) => Promise<ExecResult>;

export class ExecError extends Error {
  constructor(
    bin: string,
    public exitCode: number | null,
    public stderr: string,
  ) {
    super(`${bin} failed (exit ${exitCode}): ${stderr.slice(0, 500)}`);
  }
}

export const realExec: ExecFn = (bin, args, opts = {}) =>
  new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { timeout: opts.timeoutMs ?? 300_000, maxBuffer: 32 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const code = (err as NodeJS.ErrnoException & { code?: number | string }).code;
          reject(new ExecError(bin, typeof code === "number" ? code : null, stderr || err.message));
        } else {
          resolve({ stdout, stderr });
        }
      },
    );
  });
