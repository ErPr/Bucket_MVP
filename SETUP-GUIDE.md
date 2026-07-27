# Get your own Bucket 🪣

Bucket is a private AI assistant that lives on a little server you own. You text
it links, screenshots, and voice notes from your phone; it reads/watches/listens
to them, writes short summaries, and files them into tidy notes that are yours
forever. Every night it weaves your captures into a small linked wiki, and you
can ask it questions about anything you've saved.

This guide takes you from nothing to a working Bucket in about 15 minutes.
No coding — you'll copy a few things and paste a few commands.

You'll end up paying roughly **$6–16/month** for the server plus a few dollars
of AI usage. Everything is yours and private; nobody else can talk to your bot.

---

## Part 1 — Gather four things (about 10 minutes)

Keep a note open and paste each item into it as you go.

### 1. A Telegram bot
- In Telegram, search for **@BotFather** and open the chat.
- Send `/newbot`. Pick a name (anything) and a username ending in `bot`.
- It replies with a **token** like `123456789:AAExxxxxxxx…`. **Copy it.**
- Now open your new bot's chat and tap **Start** once. (Bots can't message you
  until you do — don't skip this.)

### 2. Your Telegram user ID
- In Telegram, search for **@userinfobot** and open it. It replies with your
  **Id**, a number like `123456789`. **Copy it.**

### 3. An Anthropic API key (the AI brain)
- Go to **console.anthropic.com**, sign up / log in.
- Open **Settings → Limits** and set a **monthly spend limit** — $20 is plenty.
  (This is your safety cap; do it first.)
- Open **API Keys → Create Key**, name it "bucket", and use the **copy button**.
  It starts with `sk-ant-…`. **You only see it once — paste it into your note.**

### 4. A server
- Go to **digitalocean.com**, make an account.
- Click **Create → Droplets**.
  - Image: **Ubuntu 24.04**.
  - Plan: the cheapest **Basic** with at least **2 GB RAM** ($12–16/mo; the $6
    one works too, voice/video is just slower).
  - Authentication: choose **Password** and set a root password you'll remember
    for a few minutes. Copy it.
  - Create it, then copy the droplet's **IP address** (like `162.243.204.222`).

You now have: bot token, your Telegram ID, Anthropic key, server IP + root
password. 🎉

---

## Part 2 — Run the installer (about 10 minutes, mostly waiting)

### Open a terminal on your own computer
- **Windows:** press Start, type **PowerShell**, open it.
- **Mac:** open **Terminal** (Applications → Utilities).

### Connect to your server
Type this, replacing the IP with yours, then press Enter:

```
ssh root@YOUR_SERVER_IP
```

Type `yes` when asked about trust, then paste the **root password** (it stays
invisible as you type — that's normal). You're now "on" the server.

### Run the installer
Paste these lines and press Enter (the person who shared Bucket gives you the
real link and checksum):

```
curl -fsSL https://YOUR-HOSTED-URL/install.sh -o install.sh
sha256sum install.sh    # ← compare this against the published checksum
bash install.sh
```

It sets up security (firewall, brute-force protection, auto-updates), builds
the voice engine (the slow part), and asks for **no secrets**. At the end it
prints an **SSH key** between two lines —

### Save your key (important)
Copy everything between the `BEGIN bucket_vps` and `END bucket_vps` lines into
your password manager as a file called `bucket_vps`. This is how you (and the
Obsidian sync) get back into your server. The installer also shows the exact
"get back in" command.

### Set up your Bucket
Still on the server, run:

```
sudo -iu bucket bucket init
```

It asks for your **Anthropic key**, **bot token**, and **Telegram ID** — paste
each one. Every entry is checked live, so a typo fails right there where you
can fix it. It will message you on Telegram — **reply YES** to prove it's you.
Then pick your categories (defaults offered), confirm your timezone, and it
starts the service and sends **"Bucket is alive"** to your phone. 🪣

**Try it right now:** share any link to your bot. Within a minute it replies
with where it filed it.

---

## Part 3 — Two optional finishers

### Lock the front door (recommended)
Right now the server still accepts your root password. To switch to safer
key-only login:
1. Open a **new** terminal and run the "get back in" command from the installer.
   If it logs you in **without** a password, your key works.
2. Back in the first window:  `sudo bash install.sh --harden`  and type `yes`.

Do it in that order — confirm the key works *first* — so you can't lock
yourself out. (If you ever do: DigitalOcean's web console on the droplet page
still gets you in.)

### See your notes in Obsidian
`bucket init` printed two ready-made watcher scripts — one for Windows
(PowerShell) and one for Mac/Linux. Paste the one for your computer (edit the
two paths at the top first). Notes then appear in your vault within seconds of
Bucket filing them. To see them again later: `sudo -iu bucket bucket init`
re-prints them (say "no" to re-running setup), or ask the person who shared
Bucket with you.

---

## Using Bucket

- **Capture:** share/send a link, screenshot, or voice note to your bot. It
  replies with where it filed it.
- **Reels:** send an Instagram/TikTok/Shorts link — it actually watches and
  transcribes it (public posts; if a download fails it files the caption and
  tells you a screenshot works better).
- **Organize by talking:** "new category recipes", "refile the soup thing to
  recipes", "rename category reading to library", "refine" (rebuild the wiki
  now), "inbox remember to call mom" (files straight to inbox).
- **Ask:** "what have I saved about X?" — it answers from your own notes and
  cites the files.
- **Every night at 3:30** it tidies new captures into the wiki and texts you a
  one-line summary.
- **Health check:** on the server, `sudo -iu bucket bucket doctor`.
- **Backup:** `sudo -iu bucket bucket backup` (notes + settings, secrets
  stripped).

---

## If something goes wrong

- **The alive message didn't arrive:** you probably didn't press **Start** on
  the bot. Do that, then on the server:
  `sudo -iu bucket systemctl --user restart bucket-agent`
- **A typo in a key:** just run `sudo -iu bucket bucket init` again — it's safe
  to re-run and re-checks everything.
- **Anything else:** `sudo -iu bucket bucket doctor` names what's broken.
- **Locked out after hardening:** use DigitalOcean's **web console** (droplet
  page → Console) to get in, or ask the person who shared Bucket with you.

---

## Alternative: you were sent the repo instead of a link

Copy it to the server and run the installer from inside it:

```
scp -r bucket-repo root@YOUR_SERVER_IP:/root/bucket-repo
ssh root@YOUR_SERVER_IP
bash /root/bucket-repo/install.sh
```
