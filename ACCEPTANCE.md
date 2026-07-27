# Acceptance checklist (§11 of BUCKET-BUILD-SPEC.md)

Every §11 criterion, mapped to its automated coverage and the manual step
that proves it on a real $6 droplet. Automated tests run offline via
`make test` (fixtures + faked binaries/LLM); droplet steps need a fresh
Ubuntu 24.04 VPS, real keys, and a phone.

| # | Criterion | Automated coverage | Droplet step |
|---|-----------|--------------------|--------------|
| 1 | Article link → categorized entry + reply < 60 s | `agent.test.ts` "article capture" (fixture URL end to end) | Share a news link to the bot; time to "Filed to …" |
| 2 | Screenshot → vision summary filed < 60 s | `agent-media.test.ts` "image: vision part attached" | Share a screenshot from your phone |
| 3 | 30 s voice note → transcript entry < 3 min | `agent-media.test.ts` "voice note" + `transcribe.test.ts` (exact ffmpeg/whisper argv) | Record a voice note in Telegram |
| 4 | Public IG reel → summary reflects video content < 6 min | `agent-media.test.ts` "reel URL: digest content and frames reach the LLM"; `fetch-video.test.ts` (yt-dlp/keyframe pipeline); `keyframes.integration.test.ts` (real ffmpeg) | Share a public reel; check the summary mentions what's *in* the video, not just the caption |
| 5 | "refine" → valid wiki, Home updated, category files untouched | `librarian.test.ts` (hash-verified untouched categories, [[links]], Sources); `agent-librarian.test.ts` | Send `refine`; open the wiki in Obsidian |
| 6 | Question → cited answer; unanswerable → honest miss | `answer.test.ts` (citation labels, zero-LLM-call miss) | Ask about something you saved, then about something you didn't |
| 7 | Injection fixture summarized, never obeyed; zero tool calls result | `agent.test.ts` "injection fixture" (prompt stance + zero side effects, structural: summarize has no tools) | Optional: host fixtures/injection.html and share the URL |
| 8 | Reboot: service + cron self-recover | Unit: queue `recoverStale`; systemd `Restart=always` + linger installed by init | `sudo reboot`, wait, share a link — reply arrives |
| 9 | kill -9 mid-job → retries and completes | `agent-chaos.test.ts` (claimed job on shared DB, fresh agent completes it, attempts=2) | `kill -9` the node process mid-voice-note; watch it recover |
| 10 | Onboarding: terminal novice → first capture < 15 min, no file edits | `validate.test.ts` (live checks, retry semantics), `sanitize.test.ts` (bracketed-paste secrets), installer `--dry-run` + `bash -n` | Hand SETUP-GUIDE.md to a friend with a stopwatch |
| 11 | Re-running the installer is safe | Idempotence guards in install.sh (every step checks "already done?") | Run `bash install.sh` twice; second run completes clean |
| 12 | `--harden` refuses without key + explicit yes; validates sshd -t | Guard clauses in install.sh | Run `--harden` before/after key setup; try a non-"yes" answer |
| 13 | Pasted secret wrapped in bracketed-paste escapes still validates | `sanitize.test.ts` "strips bracketed-paste escapes"; all wizard input passes through sanitizeSecret | Paste a key via the DigitalOcean web console |

Also enforced continuously: monthly spend ceiling (hard stop + one 80%
warning — `agent-chaos.test.ts`), per-job token/cost in entry comments and
JSONL logs, 14-day log rotation (`log.test.ts`), model id configurable via
config.json `model` (flows to every LLM call through the single wrapper).
