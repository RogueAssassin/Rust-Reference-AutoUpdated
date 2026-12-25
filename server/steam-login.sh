#!/usr/bin/env bash
# Signs the site in to Steam once, so it can take the item pictures from the game itself.
#   sudo /opt/rust-reference/bin/steam-login              show a QR code to scan with the Steam mobile app
#   sudo /opt/rust-reference/bin/steam-login --sign-out   forget the account again
# Nobody types a password. Steam's sign-in token is kept in SITE/steam, which only the service's user can open.
set -euo pipefail
umask 077
HOME_DIR=/opt/rust-reference
fail() { echo "Error: $*" >&2; exit 1; }
case "${1:-}" in ""|--sign-out) ;; *) fail "unknown option $1" ;; esac
{ read -r _; read -r _; read -r DIR; } < "$HOME_DIR/options"
if [ "$(id -u)" -eq 0 ]; then
  # Everything below runs as the service's user, never as root.
  exec runuser -u rust-reference -- env -i -C / PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 "$HOME_DIR/bin/steam-login" "$@"
fi
[ "$(id -un)" = rust-reference ] || fail "run this with sudo."

STEAM="$DIR/steam"
if [ "${1:-}" = --sign-out ]; then
  # Without the sign-in these would only grow old, so the public hosts take over again.
  rm -rf "$STEAM" "$DIR/game/client" "$DIR/game/client.json"
  echo "Signed out. The site uses the public picture hosts again."
  echo "To end the session at Steam as well, open Steam > Settings > Security > Authorized Devices."
  exit
fi

mkdir -p "$STEAM"; chmod 700 "$STEAM"
rm -rf "$STEAM"/check.* # from a sign-in that was cut off
CHECK="$(mktemp -d "$STEAM/check.XXXXXX")"
trap 'rm -rf "$CHECK"' EXIT
echo "Connecting to Steam. Use an account that owns Rust."
export HOME="$STEAM" DOTNET_ROOT="$HOME_DIR/gamedata/dotnet" DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
export TMPDIR="$CHECK" DOTNET_EnableDiagnostics=0 # nothing in /tmp, also when this is cancelled
"$DOTNET_ROOT/dotnet" "$HOME_DIR/gamedata/downloader/DepotDownloader.dll" -qr -remember-password \
  -app 252490 -depot 252494 -manifest-only -dir "$CHECK/list" 2>&1 | tee "$CHECK/log" || fail "Steam did not accept the sign-in."
ACCOUNT="$(sed -nE 's/.*login with -username ([A-Za-z0-9_]+) -remember-password.*/\1/p' "$CHECK/log" | tail -n 1)"
[ -n "$ACCOUNT" ] || fail "the sign-in was not completed."
if ! grep -qsE 'Bundles[\\/]items[\\/].*\.png' "$CHECK"/list/manifest_*.txt; then
  rm -rf "$STEAM"
  fail "this account cannot download Rust, so it was forgotten again. It has to own the game."
fi
printf '%s\n' "$ACCOUNT" > "$STEAM/account"
rm -f "$DIR/game/client.json" # look at the pictures again on the next update
echo
echo "Signed in. The next update, within 15 minutes, downloads about 400 MB of pictures."
