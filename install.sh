#!/usr/bin/env bash
# =============================================================================
#  Bucket — one-command installer
#  Run as ROOT on a fresh Ubuntu 24.04 server:
#     curl -fsSL <RAW-URL>/install.sh -o install.sh
#     sha256sum install.sh          # compare against the published checksum
#     bash install.sh
#
#  What it does (idempotent — safe to re-run after any failure):
#   1. system packages + Node 22
#   2. service user "bucket" (no passwordless sudo) + SSH key for laptop sync
#   3. firewall (SSH only), fail2ban, unattended-upgrades
#   4. the bucket app (clone + build), whisper.cpp, base.en model, yt-dlp
#   5. hands over to `bucket init` for secrets, categories, and the service
#
#  The only destructive step (locking SSH to key-only) is a SEPARATE,
#  explicit command that refuses to run until key login is confirmed:
#     sudo bash install.sh --harden
#
#  --dry-run prints the plan without changing anything.
# =============================================================================
set -euo pipefail

BOLD=$'\e[1m'; DIM=$'\e[2m'; GRN=$'\e[32m'; YEL=$'\e[33m'; RED=$'\e[31m'; NC=$'\e[0m'
say()  { printf '%s\n' "${BOLD}$*${NC}"; }
ok()   { printf '%s\n' "${GRN}  ✓ $*${NC}"; }
warn() { printf '%s\n' "${YEL}  ! $*${NC}"; }
die()  { printf '%s\n' "${RED}  ✗ $*${NC}"; exit 1; }
line() { printf '%s\n' "${DIM}------------------------------------------------------------${NC}"; }

SERVICE_USER="bucket"
BUCKET_REPO="${BUCKET_REPO:-https://github.com/ErPr/Bucket_MVP.git}"
DRY_RUN=0

# ---- optional hardening mode:  bash install.sh --harden ---------------------
if [[ "${1:-}" == "--harden" ]]; then
  [[ $EUID -eq 0 ]] || die "Run hardening as root:  sudo bash install.sh --harden"
  HOME_DIR=$(getent passwd "$SERVICE_USER" | cut -d: -f6) || die "No '$SERVICE_USER' user — run the normal install first."
  [[ -s "$HOME_DIR/.ssh/authorized_keys" ]] || die "No key installed for $SERVICE_USER — run the normal install first."
  say "🔒  SSH hardening — this disables password login and root login."
  warn "Only continue if you've ALREADY confirmed key login works in a separate terminal."
  read -r -p "  Type 'yes' to disable password + root SSH login: " C
  [[ "$C" == "yes" ]] || die "Aborted — verify key login first, then re-run."
  cat > /etc/ssh/sshd_config.d/00-bucket-hardening.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
EOF
  chmod 644 /etc/ssh/sshd_config.d/00-bucket-hardening.conf
  [[ -f /etc/ssh/sshd_config.d/50-cloud-init.conf ]] && \
    sed -i 's/^[[:space:]]*PasswordAuthentication[[:space:]].*/# &/' /etc/ssh/sshd_config.d/50-cloud-init.conf || true
  sshd -t || die "sshd config invalid — NOT restarting; nothing was locked."
  systemctl restart ssh
  ok "Password login OFF, root login OFF. Key-only from now on."
  sshd -T | grep -Ei '^(passwordauthentication|permitrootlogin|pubkeyauthentication) '
  exit 0
fi

if [[ "${1:-}" == "--dry-run" ]]; then
  DRY_RUN=1
fi

# ---- preflight --------------------------------------------------------------
[[ $EUID -eq 0 || $DRY_RUN -eq 1 ]] || die "Please run as root:  bash install.sh"
. /etc/os-release 2>/dev/null || true
[[ "${VERSION_ID:-}" == "24.04" ]] || warn "Tested on Ubuntu 24.04; you have ${PRETTY_NAME:-unknown}. Continuing anyway."
SERVER_IP=$(curl -fsS4 --max-time 5 https://icanhazip.com 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo "YOUR_SERVER_IP")

clear 2>/dev/null || true
say "🪣  Bucket installer"
line
cat <<EOF
This sets up your own private capture assistant on this server.
Plan:
  1. System packages (ffmpeg, build tools, security tools) + Node 22
  2. Service user '$SERVICE_USER' + SSH key for laptop sync
  3. Firewall (SSH only), fail2ban, automatic security updates
  4. Bucket app + whisper.cpp (voice), yt-dlp (video)
  5. 'bucket init' — your keys, your categories, first capture
Nothing asks for secrets until step 5, and re-running is always safe.
EOF
line
if [[ $DRY_RUN -eq 1 ]]; then
  say "(dry run — nothing was changed)"
  exit 0
fi

export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

# ---- 1. packages ------------------------------------------------------------
say "Step 1 — system packages & Node 22"
apt-get update -y >/dev/null
apt-get install -y curl ca-certificates git ufw fail2ban unattended-upgrades \
                   ffmpeg inotify-tools cmake build-essential python3 jq rsync >/dev/null
if ! command -v node >/dev/null 2>&1 || [[ "$(node -e 'console.log(process.versions.node.split(".")[0])')" -lt 22 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null 2>&1
  apt-get install -y nodejs >/dev/null
fi
ok "packages installed (node $(node --version))"

# ---- 2. service user + SSH key ---------------------------------------------
say "Step 2 — service user '$SERVICE_USER' + SSH key"
if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$SERVICE_USER" >/dev/null
fi
# Deliberately NO passwordless sudo — the agent never needs root at runtime.
HOME_DIR=$(getent passwd "$SERVICE_USER" | cut -d: -f6)
install -d -m 700 -o "$SERVICE_USER" -g "$SERVICE_USER" "$HOME_DIR/.ssh"
KEYFILE="$HOME_DIR/.ssh/bucket_vps"
if [[ ! -f "$KEYFILE" ]]; then
  sudo -u "$SERVICE_USER" ssh-keygen -t ed25519 -N "" -C "bucket-vps" -f "$KEYFILE" >/dev/null
  cat "$KEYFILE.pub" >> "$HOME_DIR/.ssh/authorized_keys"
  sort -u "$HOME_DIR/.ssh/authorized_keys" -o "$HOME_DIR/.ssh/authorized_keys"
  chown "$SERVICE_USER:$SERVICE_USER" "$HOME_DIR/.ssh/authorized_keys"
  chmod 600 "$HOME_DIR/.ssh/authorized_keys"
fi
ok "user ready, sync key installed (shown to you at the end)"

# ---- 3. firewall / fail2ban / auto-updates ---------------------------------
say "Step 3 — firewall, brute-force protection, auto-patching"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow OpenSSH >/dev/null
ufw --force enable >/dev/null
cat > /etc/fail2ban/jail.local <<'EOF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
bantime = 1h
EOF
systemctl enable --now fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban >/dev/null 2>&1 || true
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true
ok "firewall up (SSH only), fail2ban armed, auto-patching on"

as_bucket() { sudo -iu "$SERVICE_USER" bash -lc "$1"; }

# ---- 4. the bucket app ------------------------------------------------------
say "Step 4 — installing Bucket"
APP_DIR="$HOME_DIR/bucket-app"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
if [[ -f "$SCRIPT_DIR/package.json" ]] && grep -q '"name": "bucket"' "$SCRIPT_DIR/package.json"; then
  # Running from a checkout (e.g. scp'd the repo) — copy it into place.
  if [[ "$SCRIPT_DIR" != "$APP_DIR" ]]; then
    rsync -a --delete --exclude node_modules --exclude dist --exclude dev-data "$SCRIPT_DIR/" "$APP_DIR/"
  fi
else
  if [[ -d "$APP_DIR/.git" ]]; then
    as_bucket "git -C '$APP_DIR' pull --ff-only" >/dev/null
  else
    as_bucket "git clone '$BUCKET_REPO' '$APP_DIR'" >/dev/null 2>&1 || die "couldn't clone $BUCKET_REPO — set BUCKET_REPO or copy the repo to the server and re-run from inside it."
  fi
fi
chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR"
as_bucket "cd '$APP_DIR' && npm ci >/dev/null 2>&1 && npm run build >/dev/null"
cat > /usr/local/bin/bucket <<EOF
#!/usr/bin/env bash
exec node "$APP_DIR/dist/cli/bucket.js" "\$@"
EOF
chmod 755 /usr/local/bin/bucket
loginctl enable-linger "$SERVICE_USER" >/dev/null 2>&1 || true
ok "bucket installed ($(as_bucket "node '$APP_DIR/dist/cli/bucket.js' --version 2>/dev/null || echo 'CLI ready'"))"

# ---- 5. media tools: whisper.cpp + model + yt-dlp ---------------------------
say "Step 5 — voice & video understanding (compiling whisper — the slow step, ~5 min)"
install -d -m 755 -o "$SERVICE_USER" -g "$SERVICE_USER" "$HOME_DIR/bin"
if [[ ! -x "$HOME_DIR/bin/yt-dlp" ]]; then
  curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o "$HOME_DIR/bin/yt-dlp"
  chmod +x "$HOME_DIR/bin/yt-dlp"
fi
if [[ ! -x "$HOME_DIR/whisper.cpp/build/bin/whisper-cli" ]]; then
  as_bucket 'rm -rf ~/whisper.cpp && git clone --depth 1 https://github.com/ggml-org/whisper.cpp ~/whisper.cpp' >/dev/null 2>&1
  as_bucket 'cd ~/whisper.cpp && cmake -B build -DCMAKE_BUILD_TYPE=Release >/dev/null 2>&1 && cmake --build build -j"$(nproc)" --target whisper-cli >/dev/null 2>&1'
fi
[[ -x "$HOME_DIR/whisper.cpp/build/bin/whisper-cli" ]] || die "whisper build failed — re-run this script."
ln -sf "$HOME_DIR/whisper.cpp/build/bin/whisper-cli" "$HOME_DIR/bin/whisper-cli"
install -d -m 755 -o "$SERVICE_USER" -g "$SERVICE_USER" "$HOME_DIR/bucket/models"
[[ -f "$HOME_DIR/bucket/models/ggml-base.en.bin" ]] || \
  curl -fsSL -o "$HOME_DIR/bucket/models/ggml-base.en.bin" \
    https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin
chown -R "$SERVICE_USER:$SERVICE_USER" "$HOME_DIR/bin" "$HOME_DIR/whisper.cpp" "$HOME_DIR/bucket"
# PATH for the service user so config defaults (yt-dlp, whisper-cli) resolve.
grep -q 'bucket PATH' "$HOME_DIR/.profile" 2>/dev/null || \
  printf '\n# bucket PATH\nexport PATH="$HOME/bin:$PATH"\n' >> "$HOME_DIR/.profile"
ok "voice + video understanding ready (local, free)"

# ---- 6. hand over -----------------------------------------------------------
line; say "🎉  Base install done. Two steps left:"; line
cat <<EOF

${BOLD}1) SAVE YOUR SSH KEY${NC} (how you and the Obsidian sync get into the server).
   Copy everything between the lines into your password manager as a file
   named ${BOLD}bucket_vps${NC}:
EOF
echo "${DIM}-------------------- BEGIN bucket_vps --------------------${NC}"
cat "$KEYFILE"
echo "${DIM}--------------------- END bucket_vps ---------------------${NC}"
cat <<EOF

   Server address:  ${BOLD}${SERVICE_USER}@${SERVER_IP}${NC}
   Get back in with:  ssh -i /path/to/bucket_vps ${SERVICE_USER}@${SERVER_IP}

${BOLD}2) SET UP YOUR BUCKET${NC} — run:

     sudo -iu ${SERVICE_USER} bucket init

   It asks for your three keys (checking each live), your categories and
   timezone, starts the service, and messages you on Telegram.

${BOLD}Later, optional but recommended:${NC} lock SSH to key-only. FIRST confirm the
key works in a NEW terminal (the "Get back in" command above), THEN run:
     sudo bash install.sh --harden

Enjoy your bucket. 🪣
EOF
exit 0
