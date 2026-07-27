# Bucket 🪣

**Text anything to your own private AI — it watches it, files it, connects
it, and hands you back a searchable second brain you fully own.**

Bucket is a self-hosted capture agent. Share links, screenshots, and voice
notes to it from your phone via Telegram. It genuinely consumes the content
(fetches pages, watches short-form video, transcribes audio), files dated
2–3 line summaries into categorized markdown you own, weaves captures into
a linked wiki nightly, and answers questions from your own collection.

> **Status: under construction.** Building milestone by milestone per
> [BUCKET-BUILD-SPEC.md](BUCKET-BUILD-SPEC.md). Currently: **M6 complete**
> — the product shell is in: guided installer, `bucket init` wizard with
> live credential validation, `--harden` as a separate confirmed step,
> doctor/status/backup/restore/update/uninstall, Obsidian watcher script
> generators, and the friend-facing [SETUP-GUIDE.md](SETUP-GUIDE.md).
> Remaining: M7 polish (log rotation, chaos tests, final acceptance).

## Layout

```
src/
  index.ts            entry point (BUCKET_DEV=1 → console channel + ./dev-data)
  agent.ts            one process, one serial queue worker
  config.ts           config.json load/validate (0600 enforced)
  sanitize.ts         secret/category input sanitizers
  queue.ts            SQLite-backed resumable job queue
  log.ts              JSONL per-job logging
  llm.ts              Anthropic SDK wrapper: structured output, usage + cost per call
  commands.ts         refine · refile · new/rename/merge category · status · help
  answer.ts           Q&A with [file — date] citations over notes/ + wiki/
  librarian.ts        nightly + on-demand wiki refinement (entity pages, Home, _state)
  channel/            channel plugin interface: telegram (long-poll), console (dev)
  pipeline/           classify · fetch-web (readability) · fetch-video (yt-dlp+frames)
                      transcribe (whisper.cpp) · vision · summarize-file
  store/              markdown store: append-only categories + living wiki pages
  cli/                bucket CLI: init wizard, validate, doctor, backup, watchers
install.sh            root installer: packages, security, app, media stack, --harden
fixtures/             HTML article, injection page, mp4 clip, ogg voice, png — offline tests
deploy/
  bucket-agent.service  systemd user unit template (init writes the real one)
reference/            reference-only artifacts (mined for behavior, never shipped)
```

## Develop

Requires Node ≥ 22. No external services needed:

```bash
npm install
make test    # unit tests (node:test via tsx)
make dev     # interactive console agent against ./dev-data
```

In `make dev`, type any message and the agent runs it through the real
queue and replies. Paste a `file://` URL to capture a local fixture (try
`file://$PWD/fixtures/article.html`); `!image <path>` / `!voice <path>` /
`!video <path>` simulate attachments. Without `ANTHROPIC_API_KEY` set, a
deterministic offline fake LLM is used; export a real key to exercise
actual summarization.

## Install (end users)

Full walkthrough for non-technical users: **[SETUP-GUIDE.md](SETUP-GUIDE.md)**.
The short version, on a fresh Ubuntu 24.04 VPS as root:

```bash
curl -fsSL <RAW-URL>/install.sh -o install.sh
sha256sum install.sh          # verify against the published checksum
bash install.sh               # packages, security, app, whisper, yt-dlp
sudo -iu bucket bucket init   # secrets (live-validated), categories, service
```

`install.sh` is idempotent (safe to re-run), supports `--dry-run`, and asks
for no secrets. SSH key-only lockdown is a separate, explicit
`sudo bash install.sh --harden` that refuses to run until key login is
confirmed. Lifecycle: `bucket doctor · status · backup · restore · update ·
uninstall`.

## Dependencies

Runtime: [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) (MIT),
[@anthropic-ai/sdk](https://github.com/anthropics/anthropic-sdk-typescript) (MIT),
[@mozilla/readability](https://github.com/mozilla/readability) (Apache-2.0),
[linkedom](https://github.com/WebReflection/linkedom) (ISC).
Dev: typescript (Apache-2.0), tsx (MIT), @types/* (MIT).

## Documents

- [PROJECT-SUMMARY.md](PROJECT-SUMMARY.md) — one-page orientation
- [BUCKET-BUILD-SPEC.md](BUCKET-BUILD-SPEC.md) — the spec this build follows
- [DECISIONS.md](DECISIONS.md) — every choice the spec left open, logged
- [KICKOFF.md](KICKOFF.md) — how this build was started
