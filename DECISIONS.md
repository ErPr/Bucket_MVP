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

## D9 — Default model id: claude-sonnet-5 (configurable)
Spec says "Claude Sonnet (configurable model id)". Current Sonnet is
claude-sonnet-5 ($3/$15 per Mtok). Set as a constant in config.ts,
overridable per-config; a pricing table in llm.ts covers common models
for cost tracking; M7 audits configurability end to end.

## D10 — LLM calls: structured outputs, effort "low", no framework
One thin `Llm` interface (src/llm.ts) wraps @anthropic-ai/sdk. Structured
results use `output_config.format` (json_schema) rather than prompt-and-
parse; effort defaults to "low" (summaries are not intelligence-bound and
the ≤$20/mo budget matters); every response returns token usage + computed
cost so jobs can log spend and the ceiling can be enforced. Tests inject a
FakeLlm — zero network in `make test`/`make dev`.

## D11 — Readability extraction: @mozilla/readability + linkedom
The spec names readability extraction. linkedom is a lightweight DOM (no
jsdom weight) sufficient for Readability. Fallback when Readability finds
no article body: strip script/style/nav/header/footer and take body text.
`file://` URLs read from disk — that is how fixtures drive dev and tests.

## D12 — Dedupe key: URL + calendar day
Same URL shared twice on the same day = one job (spec: SQLite dedupe).
Scoped to the day so intentionally re-sharing something later still works.

## D13 — Confidence floor 0.55 for routing
Below it (or an unknown category name from the model), the capture files
to review-later. Cheap insurance against misfiles; the user can refile.

## D15 — Media subprocesses: argv-only exec, injectable, never a shell
whisper/yt-dlp/ffmpeg run via execFile with argv arrays (URLs and
filenames can't smuggle shell syntax — the reference scripts used bash
interpolation; the product does not). The ExecFn seam lets every media
test run with fake binaries; one real-ffmpeg integration test (skipped
when ffmpeg is absent) validates the actual filtergraph against a
committed 12 s fixture clip.

## D16 — Acquisition interface from day one (§13 requirement)
`VideoAcquirer` is the seam: YtDlpAcquirer today, the Phase-2 user-side
capture companion later, no pipeline changes. Download failure degrades
to metadata-only + a "screenshot works better" tip (§14), never a hard
failure when a caption is available.

## D17 — Tool paths live in config.media, default to $PATH names
ffmpeg/yt-dlp/whisper-cli resolved from PATH by default (the M6 installer
places them); whisper model defaults to <dataDir>/models/ggml-base.en.bin.
Overridable per-config for nonstandard layouts.

## D18 — Free-form orders translate to the structured command set only
§8 says free-form imperatives go through "a constrained Claude call that
may only use store helpers (no shell)". Implementation: one LLM call maps
the order onto the existing command set (refine/status/new-category/
rename/merge/refile) or admits "none" — it cannot express any other
action, so the constraint holds by construction rather than by policy.

## D19 — Category changes write back to config.json atomically
new/rename/merge update the in-memory category list and persist via
tmp-file + rename with mode 0600 preserved. Dev mode (no config file)
uses a no-op persister.

## D20 — Q&A retrieval: keyword grep, 20k char context cap, honest miss
Keywords = question words ≥3 chars minus stopwords; entries + wiki pages
matching any term are excerpted with [file — date] labels the model must
cite. Zero matches short-circuits without an LLM call. Matches §4's
no-embeddings stance; revisit past ~5,000 entries.

## D21 — Nightly librarian: in-process scheduler through the job queue
Rather than a system crontab (which M6's installer would have to manage
separately from the service), the agent checks every minute whether it's
03:30 in the configured timezone and enqueues a `librarian` job with
dedupe key librarian:<local-date> — at most one run per day, it rides the
same serial queue as captures (no overlap with media jobs), survives
restarts, and `refine` reuses the identical code path.

## D22 — Librarian re-reads entries from the last-refined day inclusive
Entry granularity is a date, so the same-day boundary re-includes that
day's entries on the next pass. Pages are full rewrites, so reprocessing
is idempotent; missing late-evening captures would be worse.

## D23 — Librarian writes only via writeWikiPage; page names validated
Category files are untouchable by construction (no code path from the
librarian to them — verified by hash in tests). Model-proposed page names
that are path-like, reserved (Home, _*), or empty are silently skipped;
Home and _state are written by the librarian itself.

## D24 — Installer asks for no secrets; bucket init owns onboarding
install.sh (root) does packages/security/app/media only; secrets,
categories, timezone, service install, alive test, and watcher handover
all live in `bucket init` running as the service user. Cleaner privilege
split than the reference (which collected secrets as root), and re-running
either half is safe independently.

## D25 — Watcher: rsync over SSH + remote inotifywait, systemd user unit
rsync (delta transfers) instead of the reference's scp -r; remote
inotifywait blocks until a change with a 300 s heartbeat timeout and a
sleep fallback when inotify-tools is missing. Linux/macOS get an
install-mode script (systemd user service); Windows gets the scheduled-
task PowerShell block, both generated with the server address baked in.

## D26 — bucket update = git pull --ff-only + npm ci + build + restart
The repo is the distribution channel for v1 (matches "cheap and
inspectable"); yt-dlp self-updates via -U (§14 pin/auto-update). A
release-tarball channel can slot in later without changing the CLI.

## D27 — Log rotation: daily JSONL files, 14-day retention, pruned on start
One file per day keeps "what happened yesterday" trivially greppable;
pruning at startup needs no extra timer or cron. Only bucket-*.jsonl
files are ever deleted.

## D28 — Spend: hard stop at the cap plus one 80% warning per month
The ceiling refusing work without warning would feel like a breakage;
warning on every capture would be noise. One heads-up per calendar month
at 80%, then the hard stop with instructions.

## D29 — Tags on entries (field-driven, 2026-07-26 session)
The owner asked the reference bot for tags and used them. Entries now
carry an optional `Tags: a, b` line (1–4 kebab-case topics from the
summarize call, sanitized). One file per entry stays the rule; tags are
the grep-able cross-reference. Plain text, Notepad-in-ten-years safe.

## D30 — Unreadable links stub-file to review-later, zero cost
Field lesson: X/Facebook/private-IG/app-only links must never lose the
capture. On fetch failure the agent appends a bare entry (URL, owner's
caption, `unreadable-link` tag) without any LLM call and says so honestly.
Trade-off vs §3.2 ("actually consumes content"): a marked, honest stub
beats a silently dropped share; the entry itself says it's unread.

## D31 — Rolling conversation context (in-memory, last ~24 exchanges)
Follow-ups dominate real usage ("why?", "that last one"). The agent
remembers recent owner/bucket exchanges in memory only and provides them
to refile matching, free-form intent, and Q&A (including meta-questions
about its own filings when no note matches). Notes remain the sole
durable record; a restart forgets chat context by design.

## D14 — Injection defense is structural, not just prompted
The summarize step has no tool access at all — its only possible output is
a JSON summary that gets appended. The system prompt states the
data-not-instructions stance and the fixture test (injection.html) locks
in both the prompt language and the zero-side-effect behavior.
