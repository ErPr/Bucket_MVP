# Field notes — live reference-session transcript, 2026-07-26/27

Eric's evening with the production CyberBucket (OpenClaw reference system),
read as spec refinements per PROJECT-SUMMARY.md ("every friction point is a
spec refinement"). Each observation is mapped to the rebuild's status.

## Where the rebuild is already ahead of the reference

| Transcript moment | Rebuild status |
|---|---|
| "I don't have a working speech-to-text tool set up (no whisper on this box)" — two voice notes bounced | install.sh compiles whisper.cpp + fetches base.en before first run; `bucket doctor` checks it |
| "I get the caption/text content but not the actual video frames" — reels filed from oembed captions only | fetch-video.ts downloads via yt-dlp → keyframes → whisper; summaries reflect the *watched* video (Principle §3.2) |
| Same reel re-sent an hour later re-filed a second attempt | per-day URL dedupe replies "Already got that one today 🪣" |
| "Exec failed: list files … search 'edge'" — raw shell error leaked to chat | no shell access from the message path at all; free-form orders can only map onto the structured command set (D18) |
| Whisper medium/small OOM-killed mid-run | base.en pinned by design (§14); never tries larger models |

## Adopted now (implemented from this transcript)

1. **Tags on every entry.** Eric asked for multi-tag findability and used it
   ("Can you start adding the tags"). The summarize call now returns 1–4
   kebab-case topic tags, written as a `Tags:` line under Source; refile
   preserves them; grep works across files. (D29)
2. **Unreadable links are stub-filed, never dropped.** X posts, Facebook
   shares, private/age-gated IG, app-only links: the reference filed
   *something* every time and Eric expected that ("File this in under edge
   cases"). Fetch failures now append a zero-cost stub entry to
   review-later (source URL, owner's caption, `unreadable-link` tag) with an
   honest reply, instead of failing the job after retries. (D30)
3. **Rolling conversation context.** Half the transcript is follow-ups:
   "Why?", "Which one", "Put that last one in…", "Do you see how that
   fits?". The agent now keeps the last ~24 exchanges in memory and feeds
   them to the refile matcher, the free-form intent call, and Q&A — including
   meta-questions about its own recent filings when no note matches. Notes
   remain the only durable record. (D31)

## Noted for later (not built)

- **"Dig deeper on that post"** — live re-investigation of a capture needs
  web-search tooling; Phase 2 territory. The capture pipeline's summaries
  are one-shot by design in v1.
- **Multi-category entries** — tags are the lightweight answer for now;
  Eric himself deferred this ("something I'll have to deal with later").
- **General open-ended chat** — the reference chats freely; the rebuild
  stays a filing clerk that answers from notes/conversation context. If
  unconstrained chat is wanted, it should be a deliberate product decision
  (token spend, scope) rather than a drift.
- **Garbled-transcript quality gate** — the reference held off filing a
  mumbled voice note. Worth a confidence heuristic eventually; today the
  transcript files as-is and can be refiled.
- **Real category taxonomy** — Eric's live set (business-acquisition,
  lioness, digital-product, mmowgli, health) confirms categories must come
  from onboarding, never hardcoded (§10.5 already requires this).
