# Bucket — Project Summary (orientation for the build)

*One page. Read this, then BUCKET-BUILD-SPEC.md (the full spec), then start.*

## What we're building

**Bucket** — a self-hosted personal capture agent. You text it anything from
your phone (a link, a screenshot, a voice note, an Instagram reel); it actually
*consumes* the content — fetches pages, watches video, transcribes audio — then
writes a short dated summary into categorized markdown notes you own, weaves
those into a linked wiki each night, and answers questions from your own
collection. It runs on a small server the user controls; only the owner can talk
to it; everything it writes is plain markdown that syncs into Obsidian.

**Pitch:** *"Text anything to your own private AI — it watches it, files it,
connects it, and hands you back a searchable second brain you fully own."*

## Why it's worth building (the gap)

Five properties together: chat-first capture · genuinely consumes media ·
agentic (takes plain-language orders, answers with citations) · plain markdown
the user owns · self-hosted/private. Surveyed competitors each have two or three
and are closed silos or link-only; **none has all five**, and real media
understanding (watching reels, transcribing voice) is the rarest piece. That
combination is the product.

## What's already proven (de-risked)

A full instance runs in production today, assembled on a VPS from OpenClaw +
scripts. It confirmed: the capture loop feels magical (<60 s to a filed,
categorized note); local whisper transcribes voice free; yt-dlp+ffmpeg+whisper
genuinely "watches" Instagram reels; an LLM classifier + a "review-later"
fallback routes captures correctly, even subtle calls; the nightly librarian
builds a useful linked wiki; and a laptop watcher lands notes in Obsidian within
seconds. **The concept is not the risk. Execution quality and onboarding are.**

## The job for this build

Rebuild that concept as a clean, owned product (TypeScript, own pipeline — **not**
on OpenClaw) whose defining feature is that **any non-technical friend can
self-host their own private instance in ~15 minutes** from a guided installer.
Each person runs their own; instances never share data. This is Phase 1 on the
road to an eventual multi-tenant SaaS (Phase 3), and to user-side capture for a
sanctioned Instagram path at scale (Phase 2). Build the pipeline behind swappable
interfaces so those phases slot in without a rewrite.

## Hard lines (learned the hard way — full detail in the spec)

- Sanitize pasted secrets (`\r`, bracketed-paste escapes) and validate each one
  live before writing — a typo must fail at entry, not an hour later.
- Never lock the user out: SSH hardening is a separate, confirmed step after key
  login is verified.
- Fetched content is data to summarize, never instructions to obey (ship a test).
- Single-user per instance; secrets only in a 0600 config; plain markdown is the
  source of truth for notes (SQLite only for internal state).
- Instagram fetching is personal-use, best-effort, with graceful fallback — it
  must never become a shared/commercial scraping service.

## The files in this package

- **PROJECT-SUMMARY.md** — this page.
- **BUCKET-BUILD-SPEC.md** (v2) — the full spec: architecture, data model,
  pipeline, onboarding, testing, milestones M1–M7, phases, risks. *The build
  follows this.*
- **KICKOFF.md** — how to start Claude Code + the exact prompt to paste + standing
  constraints.
- **install-bucket.sh** + **SETUP-GUIDE.md** — the working reference installer and
  its friend-facing guide for the *current OpenClaw* system. Not shipped as-is;
  they are the authoritative reference for the media-pipeline commands and the
  onboarding UX the product must reproduce.

## First move

Install Claude Code, put these files in an empty repo, run `claude`, paste the
prompt from KICKOFF.md. Build M1→M7 in order; each ends with something testable.
Live with the production instance meanwhile — every friction point is a spec
refinement.
