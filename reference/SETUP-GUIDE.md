# Get your own Bucket 🪣

Bucket is a private AI assistant that lives on a little server you own. You text
it links, screenshots, and voice notes from your phone; it reads/watches/listens
to them, writes short summaries, and files them into tidy notes that are yours
forever. This guide takes you from nothing to a working Bucket in about 15
minutes. No coding — you'll copy a few things and paste one command.

You'll end up paying roughly **$6–16/month** for the server plus a few dollars
of AI usage. Everything is yours and private; nobody else can talk to your bot.

---

## Part 1 — Gather four things (about 10 minutes)

Keep a note open and paste each item into it as you go.

### 1. A Telegram bot
- In Telegram, search for **@BotFather** and open the chat.
- Send `/newbot`. Pick a name (anything) and a username ending in `bot`.
- It replies with a **token** that looks like `123456789:AAExxxxxxxx…`. **Copy it.**
- Now open your new bot's chat and tap **Start** once. (Bots can't message you
  until you do this — don't skip it.)

### 2. Your Telegram user ID
- In Telegram, search for **@userinfobot** and open it. It replies with your
  **Id**, a number like `123456789`. **Copy it.**

### 3. An Anthropic API key (this is the AI brain)
- Go to **console.anthropic.com**, sign up / log in.
- Open **Settings → Limits** and set a **monthly spend limit** — $20 is plenty.
  (This is your safety cap; do it first.)
- Open **API Keys → Create Key**, name it "bucket", and use the **copy button**
  to copy it. It starts with `sk-ant-…`. **You only see it once — paste it into
  your note now.**

### 4. A server
- Go to **digitalocean.com**, make an account.
- Click **Create → Droplets**.
  - Choose **Ubuntu 24.04** as the image.
  - Pick the cheapest **Basic** plan that has at least **2 GB RAM** (about
    $12–16/mo — the $6 one works too but voice/video is slower).
  - Under **Authentication**, choose **Password** and set a root password you'll
    remember for a few minutes (you can throw it away after setup). Copy it.
  - Create it. After a moment you'll see the droplet's **IP address** (like
    `162.243.204.222`). **Copy it.**

You now have: bot token, your Telegram ID, Anthropic key, server IP + root
password. 🎉

---

## Part 2 — Run the installer (about 5 minutes of waiting)

### Open a terminal on your own computer
- **Windows:** press Start, type **PowerShell**, open it.
- **Mac:** open **Terminal** (in Applications → Utilities).

### Connect to your server
Type this, replacing the IP with yours, then press Enter:

```
ssh root@YOUR_SERVER_IP
```

It'll ask about trust the first time — type `yes`. Then paste the **root
password** from DigitalOcean (right-click pastes in PowerShell; the password
stays invisible as you type — that's normal). You're now "on" the server.

### Run the installer
Paste this one line and press Enter:

```
curl -fsSL https://YOUR-HOSTED-URL/install-bucket.sh -o install-bucket.sh && bash install-bucket.sh
```

*(The person who shared Bucket with you will give you the real link to put in
place of `YOUR-HOSTED-URL`. If they instead sent you the `install-bucket.sh`
file, see "Alternative" at the bottom.)*

The installer will ask for your **Anthropic key**, **bot token**, and
**Telegram ID** — paste each and press Enter. It checks each one immediately and
tells you if something's wrong, so you can fix a typo on the spot. Then it builds
everything (a few minutes — the voice engine is the slow part).

When it finishes you'll get a **"Bucket is alive"** message in Telegram. 🪣

---

## Part 3 — Two things to finish

### Save your key (important)
At the end, the installer prints an **SSH key** between two lines. This is how
you get back into your server later. Copy everything between the lines into your
password manager as a file called `bucket_vps`. The installer also shows you the
exact command to reconnect.

### Lock the front door (recommended)
Right now the server still accepts your root password. To switch to the safer
key-only login:
1. Open a **new** terminal window and paste the "Get back in" command the
   installer showed you. If it logs you in **without** asking for a password,
   your key works.
2. Back in the first window, run:  `sudo bash install-bucket.sh --harden`
   and type `yes`.

Do it in that order — confirm the key works *first* — so you can't lock
yourself out.

---

## Part 4 — See your notes in Obsidian (optional)

Your notes live on the server. If you use Obsidian and want them to appear in
your vault automatically, paste the block below in a terminal **on your own
computer** (not the server). Replace the two placeholders first: the path to the
`bucket_vps` key file you saved, and the path to your Obsidian vault.

**Windows (PowerShell):**
```powershell
$key   = "C:\path\to\bucket_vps"
$vault = "C:\path\to\your\ObsidianVault\Bucket"
$srv   = "bucket@YOUR_SERVER_IP"
@"
`$k='$key'; `$d='$vault'; `$s='$srv'
New-Item -ItemType Directory -Force -Path `$d | Out-Null
while (`$true) {
  scp -i `$k -o StrictHostKeyChecking=accept-new -q -r "`${s}:.openclaw/workspace/notes/*" `$d
  ssh -i `$k -o StrictHostKeyChecking=accept-new `$s "inotifywait -qq -t 300 -r -e modify,create,close_write,move ~/.openclaw/workspace/notes"
  Start-Sleep -Seconds 2
}
"@ | Set-Content "$env:USERPROFILE\bucket-watch.ps1"
$a = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$env:USERPROFILE\bucket-watch.ps1`""
$t = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "BucketVaultWatch" -Action $a -Trigger $t -Settings $s -Force
Start-ScheduledTask -TaskName "BucketVaultWatch"
```

**Mac / Linux:** ask the person who shared Bucket for the bash version, or just
open the notes folder over SSH — the person who set this up can help.

Notes appear in your vault within seconds of Bucket filing them.

---

## Using Bucket

- **Capture:** share/send a link, screenshot, or voice note to your bot. It
  replies with where it filed it.
- **Instagram:** send a reel link — it actually watches and transcribes it.
- **Organize by talking:** "make a new category called recipes", "refile the
  last one into projects", "refine" (rebuild the wiki now).
- **Ask:** "what have I saved about X?" — it answers from your own notes.
- Every night it tidies your captures into a linked wiki and texts you a summary.

---

## If something goes wrong
- **The alive message didn't arrive:** you probably didn't press **Start** on
  the bot. Do it, then on the server run:
  `systemctl --user restart openclaw-gateway.service`
- **A typo in a key:** just re-run `bash install-bucket.sh` — it's safe to run
  again and will re-check everything.
- **Locked out after hardening:** use DigitalOcean's **web console** (in the
  droplet page in your browser) to get back in as `bucket`, or ask for help.

---

## Alternative: you were sent the file instead of a link
If you have the `install-bucket.sh` file rather than a URL: connect to your
server (Part 2), then upload the file with (from your own computer, new
terminal):
`scp install-bucket.sh root@YOUR_SERVER_IP:/root/`
then back on the server: `bash /root/install-bucket.sh`.
