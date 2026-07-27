# Bucket 🪣

**Text anything to your own private AI — it watches it, files it, connects
it, and hands you back a searchable second brain you fully own.**

Bucket is a self-hosted capture agent. Share links, screenshots, and voice
notes to it from your phone via Telegram. It genuinely consumes the content
(fetches pages, watches short-form video, transcribes audio), files dated
2–3 line summaries into categorized markdown you own, weaves captures into
a linked wiki nightly, and answers questions from your own collection.

> **Status: under construction.** Building milestone by milestone per
> [BUCKET-BUILD-SPEC.md](BUCKET-BUILD-SPEC.md). Currently: **M5 complete**
> — capture (links, voice, screenshots, reels), plain-language commands,
> cited Q&A, and the librarian: nightly (03:30 local) + on-demand `refine`
> weaves captures into wiki entity pages with [[wikilinks]] and Sources,
> maintains Home.md as the map of content, and reports one line.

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
fixtures/             HTML article, injection page, mp4 clip, ogg voice, png — offline tests
deploy/
  bucket-agent.service  systemd user unit (installed by `bucket init`, M6)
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

The guided installer and `bucket init` wizard arrive in M6. The target:
a fresh Ubuntu 24.04 VPS to first capture in ~15 minutes, no files edited
by hand. See §10 of the spec.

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
