import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32

/**
 * Sortable unique id: 10 chars of millisecond timestamp + 16 chars random,
 * ULID-style. Prefixed per entity kind, e.g. cap_01J9XQ4T5H3F8ZK2M7NPQR.
 */
export function newId(prefix: string): string {
  let ts = Date.now();
  let time = "";
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[ts % 32] + time;
    ts = Math.floor(ts / 32);
  }
  const rand = randomBytes(16);
  let tail = "";
  for (let i = 0; i < 16; i++) {
    tail += ALPHABET[rand[i]! % 32];
  }
  return `${prefix}_${time}${tail}`;
}
