/**
 * Laptop sync-watcher script generators (§10.5): SSH + inotify wait with a
 * 5-minute heartbeat fallback, auto-reconnect, starts at login. Server
 * writes, laptop reads — one-way, so no conflicts ever (§4).
 */

export interface WatcherParams {
  /** e.g. "bucket@203.0.113.7" */
  server: string;
  /** Remote notes dir relative to the service user's home. */
  remoteNotes?: string;
}

const REMOTE_NOTES_DEFAULT = "bucket/notes";

export function bashWatcher({ server, remoteNotes = REMOTE_NOTES_DEFAULT }: WatcherParams): string {
  return `#!/usr/bin/env bash
# Bucket vault watcher — keeps a folder in your Obsidian vault synced to your
# server within seconds. Edit the two paths below, then install with:
#   bash bucket-watch.sh install
set -u
KEY="$HOME/.ssh/bucket_vps"                 # path to the bucket_vps key you saved
VAULT="$HOME/Documents/ObsidianVault/Bucket" # folder inside your Obsidian vault
SRV="${server}"

if [[ "\${1:-}" == "install" ]]; then
  mkdir -p "$HOME/.config/systemd/user"
  cat > "$HOME/.config/systemd/user/bucket-watch.service" <<UNIT
[Unit]
Description=Bucket vault watcher
[Service]
ExecStart=/usr/bin/env bash \${BASH_SOURCE:-$0} run
Restart=always
RestartSec=5
[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable --now bucket-watch.service
  echo "Watcher installed and running (systemd user service bucket-watch)."
  exit 0
fi

mkdir -p "$VAULT"
while true; do
  rsync -az -e "ssh -i $KEY -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10" \\
    "$SRV:${remoteNotes}/" "$VAULT/" 2>/dev/null
  # Block until something changes server-side, or 5-minute heartbeat.
  ssh -i "$KEY" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 "$SRV" \\
    "command -v inotifywait >/dev/null && inotifywait -qq -t 300 -r -e modify,create,close_write,move ${remoteNotes} || sleep 300" \\
    2>/dev/null
  sleep 2
done
`;
}

export function powershellWatcher({ server, remoteNotes = REMOTE_NOTES_DEFAULT }: WatcherParams): string {
  return `# Bucket vault watcher (Windows) — paste this whole block into PowerShell.
# Edit the two paths first: your saved bucket_vps key and your Obsidian vault.
$key   = "$env:USERPROFILE\\.ssh\\bucket_vps"
$vault = "$env:USERPROFILE\\Documents\\ObsidianVault\\Bucket"
$srv   = "${server}"
@"
\`$k='$key'; \`$d='$vault'; \`$s='$srv'
New-Item -ItemType Directory -Force -Path \`$d | Out-Null
while (\`$true) {
  scp -i \`$k -o StrictHostKeyChecking=accept-new -q -r "\`\${s}:${remoteNotes}/*" \`$d
  ssh -i \`$k -o StrictHostKeyChecking=accept-new \`$s "command -v inotifywait >/dev/null && inotifywait -qq -t 300 -r -e modify,create,close_write,move ${remoteNotes} || sleep 300"
  Start-Sleep -Seconds 2
}
"@ | Set-Content "$env:USERPROFILE\\bucket-watch.ps1"
$a = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \`"$env:USERPROFILE\\bucket-watch.ps1\`""
$t = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "BucketVaultWatch" -Action $a -Trigger $t -Settings $s -Force
Start-ScheduledTask -TaskName "BucketVaultWatch"
Write-Host "Watcher installed — notes will appear in $vault within seconds of filing."
`;
}
