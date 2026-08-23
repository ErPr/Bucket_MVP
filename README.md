# Training Tracker

Installable PWA: workout tracker + AI coach for a combined program —
Couch-to-5K, Knee Ability Zero (Ben Patrick), Low Back Ability (Brendan
Backstrom), and machine/DB lifts.

Ported from a field-tested single-file prototype. The tracker and training log
are fully client-side (localStorage) and work offline; the AI coach calls the
Anthropic API through a small serverless proxy so the API key never ships to
the browser.

## Structure

| File | What it is |
|---|---|
| `index.html` | The entire app — UI, program data, tracker, log, coach client |
| `sw.js` | Service worker: cache-first app shell for offline use |
| `manifest.json` | PWA manifest (installable, standalone, dark theme) |
| `icons/` | 192/512 + maskable + apple-touch icons |
| `netlify/functions/coach.mjs` | Coach proxy: `{system, messages}` → Anthropic Messages API |
| `netlify.toml` | Netlify config (static publish + functions dir) |

## Deploy (Netlify)

1. **Connect the repo**: Netlify → *Add new site → Import an existing project* →
   pick this repo. Build settings are read from `netlify.toml` (no build step —
   publish root, functions in `netlify/functions`).
2. **Set the API key**: Site configuration → Environment variables →
   `ANTHROPIC_API_KEY` = your key from <https://console.anthropic.com>.
   Never commit it.
3. Deploy. HTTPS is on by default — required for both mic access and PWA
   install.

Optional env var: `ALLOWED_ORIGIN` — set only if the app is served from a
different origin than the function (CORS defaults to same-origin).

### Local dev

```bash
npm i -g netlify-cli
ANTHROPIC_API_KEY=sk-... netlify dev
```

`netlify dev` serves the static app and the function together at one origin,
so `/api/coach` works locally.

## Install on Android (primary device)

Open the deployed URL in Chrome → menu → **Add to Home screen** (or accept the
install prompt). The icon opens the tracker standalone, no browser chrome.

## Migrating data from the artifact version

In the old artifact: **Training Log → Export Log → Copy All**.
On first run of this app (no local data), an import screen appears — paste the
export, tap **Import Data**. History, C25K week, run count, cycle position,
and current lift baselines are restored. The export format is unchanged:

```json
{
  "exported": "ISO date",
  "app": "training-tracker",
  "cycle": { "week": 1, "runsThisWeek": 0, "seqPos": 0 },
  "history": [ { "d": "ISO date", "name": "...", "lifts": { "Lift Name": [{"w": 100, "r": 8}] }, "week": 1 } ]
}
```

## Acceptance checklist

1. Install to Android home screen from Chrome; icon opens the tracker
   standalone (no browser chrome)
2. Mic button prompts for permission; spoken question reaches the coach; reply
   is spoken aloud
3. Coach answer references live state (current session, logged weights, C25K week)
4. Stamp a session → history record appears; edit and delete work; export
   produces valid JSON
5. Paste a prior export on first run → history and cycle position restored
6. Airplane mode: tracker, log, stamping all work; coach fails gracefully
7. API key appears nowhere in the client bundle or repo

## Notes

- Coach model: `claude-sonnet-4-6`, `max_tokens: 1000` (set in
  `netlify/functions/coach.mjs`).
- The proxy rate-limits to 20 requests/min per IP and only accepts
  `{system, messages}` — it cannot be used as a general Anthropic proxy.
- If the mic is ever blocked, keyboard dictation into the coach text box is
  the fallback; responses are still spoken aloud.
