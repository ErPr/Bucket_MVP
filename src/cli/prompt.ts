import { createInterface } from "node:readline";
import { sanitizeSecret } from "../sanitize.js";

/**
 * Wizard input helpers. Every answer passes through sanitizeSecret — web
 * consoles inject \r and bracketed-paste escapes that silently corrupt keys
 * (§10.1, learned the hard way). Secrets are read with echo masked.
 */

export async function ask(question: string, def?: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const suffix = def ? ` [${def}]` : "";
  const answer = await new Promise<string>((resolve) => {
    rl.question(`${question}${suffix}: `, resolve);
  });
  rl.close();
  const clean = sanitizeSecret(answer);
  return clean || def || "";
}

/** Read a secret with input hidden (asterisk mask). */
export async function askSecret(question: string): Promise<string> {
  process.stdout.write(`${question}: `);
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    // Piped input (tests, automation): fall back to a plain line read.
    const rl = createInterface({ input: stdin });
    const line = await new Promise<string>((resolve) => rl.once("line", resolve));
    rl.close();
    return sanitizeSecret(line);
  }

  return new Promise((resolve) => {
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    const onData = (chunk: Buffer): void => {
      for (const byte of chunk) {
        const ch = String.fromCharCode(byte);
        if (ch === "\n" || ch === "\r" || byte === 4) {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          resolve(sanitizeSecret(value));
          return;
        }
        if (byte === 3) {
          // ctrl-c
          stdin.setRawMode(false);
          process.stdout.write("\n");
          process.exit(130);
        }
        if (byte === 127 || byte === 8) {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        value += ch;
        process.stdout.write("*");
      }
    };
    stdin.on("data", onData);
  });
}

export async function confirm(question: string, def = false): Promise<boolean> {
  const answer = await ask(`${question} (${def ? "Y/n" : "y/N"})`);
  if (!answer) return def;
  return /^y(es)?$/i.test(answer);
}
