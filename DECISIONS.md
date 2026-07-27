# DECISIONS.md — choices the spec left open

Each entry: what was decided, why, and what it would take to revisit.
Product Principles (§3 of BUCKET-BUILD-SPEC.md) are the tiebreaker.

## D1 — Language: TypeScript + Node 22
The spec's default. Single runtime for agent + CLI, first-class Anthropic
SDK, and `better-sqlite3` gives a synchronous, transactional queue that
suits a single-process serial worker. Revisit: only if whisper/ffmpeg
orchestration grows Python-shaped, which nothing currently suggests.

## D2 — Test runner: Node's built-in `node:test` via tsx
Zero extra test framework dependency; `node --import tsx --test` runs
TypeScript tests directly. Keeps the dependency tree inspectable (§3.6).

## D3 — Telegram: raw Bot API over fetch, no framework
The spec says own the loop. Long-poll + sendMessage + getFile is ~150
lines; a framework (grammY etc.) would own our update loop and add a
dependency where the spec explicitly wants control. The `Channel`
interface in `src/channel/types.ts` is the Phase-2 plugin seam.

## D4 — SQLite driver: better-sqlite3
Synchronous API = trivial transactional job claims (no async races in a
serial worker), prebuilt binaries for Node 22 on x64/arm64. WAL mode on.

## D5 — Job worker: 500 ms poll, strictly serial
A capture arrives at human speed; sub-second pickup is plenty. One job at
a time by construction (§14 — 1 vCPU box, media jobs must not overlap).

## D6 — Dev mode: BUCKET_DEV=1 + console channel
`make dev` runs the real agent loop (queue, store, logs) against
./dev-data with a stdin/stdout channel and fixture attachments
(`!image <path>` etc.) — no secrets, no network. This is the §15 "runs
against fixtures with no external services" requirement.

## D7 — Service user gets no passwordless sudo (departs from reference)
The reference installer granted `NOPASSWD:ALL` to the service user; the
owned product's agent never shells out beyond whisper/ffmpeg/yt-dlp in
its own home. The `bucket` user will be a normal user; root is only used
by the installer itself. Tighter than reference, per §3.5.

## D8 — Config file: single JSON at ~/bucket/config.json (0600 enforced)
Loader refuses group/world-readable config rather than silently fixing,
so the user learns if something else loosened permissions. Secrets with
control characters are rejected at load with a pointer to `bucket init`
(they can only get there by hand-editing, which the product flow avoids).

## D9 — Default model id: claude-sonnet-4-5 (configurable)
Spec says "Claude Sonnet (configurable model id)". Set as a constant in
config.ts, overridable per-config; M7 audits configurability end to end.
