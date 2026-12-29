#!/usr/bin/env bash
# Installs or upgrades the self-hosted site: sudo ./server/install.sh --domain rust.example.com
# Behind a Cloudflare tunnel: add --listen 127.0.0.1:8081 so only the tunnel can reach it.
# The site goes to /var/www/DOMAIN (nginx serves its public folder), the updater to /opt/rust-reference.
# This checkout is only copied from, so it can be deleted afterwards.
# Safe to run again; it never overwrites an existing nginx site or settings file.
set -euo pipefail

DOMAIN="" LISTEN=80 DIR=""
usage() { echo "Usage: sudo $0 --domain NAME [--listen PORT or IPv4:PORT] [--dir FOLDER]"; }
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 || { usage; exit 2; } ;;
    --listen) LISTEN="${2:-}"; shift 2 || { usage; exit 2; } ;;
    --dir) DIR="${2:-}"; shift 2 || { usage; exit 2; } ;;
    -h|--help) usage; exit 0 ;;
    *) usage; exit 2 ;;
  esac
done
fail() { echo "Error: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || fail "run this with sudo."
[[ "$DOMAIN" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || { usage; exit 2; }
[[ "$LISTEN" =~ ^(([0-9]{1,3}\.){3}[0-9]{1,3}:)?[0-9]{1,5}$ ]] || { usage; exit 2; }
PORT="${LISTEN##*:}"
DIR="${DIR:-/var/www/$DOMAIN}"
[[ "$DIR" =~ ^(/[A-Za-z0-9._-]+){2,}$ && "$DIR" != *..* ]] || fail "--dir must be a full path such as /var/www/$DOMAIN."
if [ -d "$DIR" ] && [ -n "$(ls -A "$DIR")" ] && [ "$(stat -c %U "$DIR")" != rust-reference ]; then
  fail "$DIR already holds something else. Move it away, or choose another folder with --dir."
fi
command -v systemctl >/dev/null || fail "this installer needs systemd."

SOURCE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOME_DIR=/opt/rust-reference
SETTINGS=/etc/rust-reference.env
umask 022
exec 9>/run/rust-reference-install.lock
flock -n 9 || fail "another install or upgrade is running."

# Runs however this ends: no temporary files stay behind, and updates carry on.
TEMP="" BUILD="" RESTART=""
cleanup() {
  rm -rf "${TEMP:-}" "${BUILD:-}" "$HOME_DIR/app.new" "$HOME_DIR/gamedata.new"
  if [ -n "$RESTART" ]; then systemctl start rust-reference.timer || true; fi
}
trap cleanup EXIT
rm -rf "$HOME_DIR"/build.* "$HOME_DIR/app.new" "$HOME_DIR/gamedata.new"

# nginx: use what is there, and never fight another web server for the port.
if ! command -v nginx >/dev/null; then
  if command -v ss >/dev/null && ss -Hltn "sport = :$PORT" | grep -q .; then
    fail "port $PORT is already in use by another web server. Pick another with --listen, or serve $DIR/public from it yourself."
  fi
  command -v apt-get >/dev/null || fail "install nginx first, then run this again."
  echo "Installing nginx..."
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nginx >/dev/null
fi
for tool in curl tar xz sha256sum; do command -v "$tool" >/dev/null || fail "$tool is needed (Debian/Ubuntu: apt install curl tar xz-utils coreutils)."; done

id rust-reference >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin rust-reference
mkdir -p "$HOME_DIR/bin" "$DIR"
chown rust-reference:rust-reference "$DIR"
chmod 755 "$DIR"

# Earlier versions left files here. The user exists for this service only; the cache came from our npm.
find /tmp -mindepth 1 -maxdepth 1 \( -user rust-reference -o -user root -name node-compile-cache \) -exec rm -rf -- {} +

# Node.js: a private copy, so the system's own version is left alone. Upgrades also bring its security fixes.
case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) fail "unsupported processor: $(uname -m)" ;; esac
TEMP="$(mktemp -d)"
INSTALLED="$("$HOME_DIR/node/bin/node" -v 2>/dev/null || true)"
BASE=https://nodejs.org/dist/latest-v24.x
curl -fsSL --retry 2 "$BASE/SHASUMS256.txt" -o "$TEMP/sums" || [ -n "$INSTALLED" ] || fail "nodejs.org could not be reached."
touch "$TEMP/sums"
FILE="$(awk -v end="-linux-$ARCH.tar.xz" 'substr($2, length($2) - length(end) + 1) == end { print $2 }' "$TEMP/sums")"
[ -n "$FILE$INSTALLED" ] || fail "no Node.js download found for $ARCH."
if [ -n "$FILE" ] && [ "$FILE" != "node-$INSTALLED-linux-$ARCH.tar.xz" ]; then
  echo "Downloading Node.js 24..."
  curl -fsSL "$BASE/$FILE" -o "$TEMP/$FILE"
  (cd "$TEMP" && grep " $FILE\$" sums | sha256sum -c --quiet -) || fail "the Node.js download is damaged."
  mkdir "$TEMP/node" && tar -xJf "$TEMP/$FILE" -C "$TEMP/node" --strip-components=1 --no-same-owner
  rm -rf "$HOME_DIR/node" && mv "$TEMP/node" "$HOME_DIR/node"
  chmod 755 "$HOME_DIR/node"
fi
ln -sfn "$HOME_DIR/node/bin/node" "$HOME_DIR/bin/node"

# The tools that read the game files: built as an ordinary user, and only again when their code changed.
command -v git >/dev/null || fail "git is needed (Debian/Ubuntu: apt install git)."
TOOLS_VERSION="$(cat "$SOURCE"/gamedata/*.cs "$SOURCE"/gamedata/*.csproj "$SOURCE/gamedata/packages.lock.json" "$SOURCE/gamedata/build.sh" | sha256sum | cut -c1-16)"
if [ "$(cat "$HOME_DIR/gamedata/version" 2>/dev/null)" != "$TOOLS_VERSION" ]; then
  # In our own folder: .NET also reads settings from the folders above, and anyone can write to /tmp.
  BUILD="$(mktemp -d "$HOME_DIR/build.XXXXXX")"
  mkdir "$BUILD/tmp"
  cp "$SOURCE"/gamedata/{*.cs,*.csproj,packages.lock.json,build.sh} "$BUILD/"
  chown -R rust-reference:rust-reference "$BUILD"
  # env -i: the caller's login settings point at folders this user may not open.
  runuser -u rust-reference -- env -i -C "$BUILD" PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 TMPDIR="$BUILD/tmp" bash "$BUILD/build.sh" "$BUILD/out" 9>&- || fail "the game file tools could not be built. The installed site is unchanged."
  cp -r "$BUILD/out" "$HOME_DIR/gamedata.new"
  [ -z "$(find "$HOME_DIR/gamedata.new" -type l)" ] || fail "the game file tools contain links."
  chown -R root:root "$HOME_DIR/gamedata.new"
  chmod -R u=rwX,go=rX "$HOME_DIR/gamedata.new"
  chmod 755 "$HOME_DIR/gamedata.new/dotnet/dotnet"
fi

echo "Installing the site..."
mkdir "$HOME_DIR/app.new"
for path in index.html assets data scripts; do cp -r "$SOURCE/$path" "$HOME_DIR/app.new/"; done
mkdir "$HOME_DIR/app.new/server"
cp "$SOURCE"/server/{package.json,package-lock.json,alert.mjs,news.mjs,pictures.mjs,update.mjs} "$HOME_DIR/app.new/server/"
# --ignore-scripts: the picture library ships ready-made, so no downloaded code runs as root.
(cd "$HOME_DIR/app.new/server" && NODE_DISABLE_COMPILE_CACHE=1 PATH="$HOME_DIR/node/bin:$PATH" npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent --cache "$HOME_DIR/app.new/.npm")
rm -rf "$HOME_DIR/app.new/.npm"
chmod -R u=rwX,go=rX "$HOME_DIR/app.new"
# Everything that can fail on download is done: swap the code between two updates.
if systemctl is-enabled --quiet rust-reference.timer 2>/dev/null; then RESTART=1; fi
systemctl stop rust-reference.timer rust-reference.service 2>/dev/null || true
rm -rf "$HOME_DIR/app"
mv "$HOME_DIR/app.new" "$HOME_DIR/app"
if [ -d "$HOME_DIR/gamedata.new" ]; then rm -rf "$HOME_DIR/gamedata" && mv "$HOME_DIR/gamedata.new" "$HOME_DIR/gamedata"; fi

# Whoever runs this may drop pictures here (scripts/client-pictures.mjs); the service only reads them.
mkdir -p "$HOME_DIR/pictures"
if [ -n "${SUDO_USER:-}" ]; then chown "$SUDO_USER" "$HOME_DIR/pictures"; fi
chmod 755 "$HOME_DIR/pictures"

# The upgrade command repeats this install with the same options.
printf '%s\n' "$DOMAIN" "$LISTEN" "$DIR" > "$HOME_DIR/options"
install -m 755 "$SOURCE/server/upgrade.sh" "$HOME_DIR/bin/upgrade.new"
mv "$HOME_DIR/bin/upgrade.new" "$HOME_DIR/bin/upgrade"
install -m 755 "$SOURCE/server/steam-login.sh" "$HOME_DIR/bin/steam-login"

if [ ! -e "$SETTINGS" ]; then
  printf '# Address of the site, used for picture links in the JSON API.\nSITE_URL=https://%s/\n' "$DOMAIN" > "$SETTINGS"
fi
# It can hold a webhook address. systemd reads it as root.
chmod 600 "$SETTINGS"
install -m 644 "$SOURCE/server/rust-reference.timer" "$SOURCE/server/rust-reference-alert.service" /etc/systemd/system/
sed "s|__DIR__|$DIR|" "$SOURCE/server/rust-reference.service" > /etc/systemd/system/rust-reference.service
systemctl daemon-reload

echo "Building the site for the first time (a minute or two)..."
if ! systemctl start rust-reference.service; then
  journalctl -u rust-reference.service -n 30 --no-pager >&2 || true
  [ -e "$DIR/public/index.html" ] || fail "the first update did not finish; see the log above."
  echo "Warning: a data source failed. The site is up and the timer will try again." >&2
fi
systemctl enable --now rust-reference.timer >/dev/null 2>&1

# Debian and Ubuntu list sites in sites-enabled; elsewhere conf.d is the place. On an address shared with
# other sites, nginx's default is the first one loaded, and conf.d would load ours before theirs.
if grep -qE '^[[:space:]]*include[[:space:]]+/etc/nginx/sites-enabled/' /etc/nginx/nginx.conf; then
  SITE=/etc/nginx/sites-available/rust-reference ENABLED=/etc/nginx/sites-enabled/rust-reference
else
  SITE=/etc/nginx/conf.d/rust-reference.conf ENABLED=""
fi
if [ ! -e "$SITE" ]; then
  sed -e "s/__DOMAIN__/$DOMAIN/" -e "s/__LISTEN__/$LISTEN/" -e "s|__DIR__|$DIR|" "$SOURCE/server/nginx.conf" > "$SITE"
  { [ "$LISTEN" = "$PORT" ] && [ -e /proc/net/if_inet6 ]; } || sed -i '/listen \[::\]/d' "$SITE"
  [ -e /etc/nginx/snippets/cloudflare-tunnel-real-ip.conf ] || sed -i '/cloudflare-tunnel-real-ip/,+1d' "$SITE"
  if [ -n "$ENABLED" ]; then ln -sfn "$SITE" "$ENABLED"; fi
  if ! RESULT="$(nginx -t 2>&1)"; then
    echo "$RESULT" >&2; rm -f "$SITE" ${ENABLED:+"$ENABLED"}
    fail "nginx rejected the new site, so it was removed again. Your other sites are untouched."
  fi
  systemctl enable nginx >/dev/null 2>&1 || true
  systemctl reload-or-restart nginx
else
  # Bring the headers up to date where they still are the ones an earlier version wrote.
  OLD="object-src 'none'; base-uri 'self'\"" NEW="object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'\""
  if grep -qF "$OLD" "$SITE" || grep -qF 'add_header Access-Control-Allow-Origin "*";' "$SITE"; then
    cp "$SITE" "$TEMP/site"
    # "always": error pages need them too, or a script on another site cannot tell a missing record from an outage. Not for caching: a missing file may appear later.
    sed -i -e "s/$OLD/$NEW/" -e '/Cache-Control\| always;$/!s/^\(    add_header .*\);$/\1 always;/' "$SITE"
    if nginx -t >/dev/null 2>&1; then systemctl reload nginx; else cp "$TEMP/site" "$SITE"; echo "Warning: the headers in $SITE were not updated." >&2; fi
  fi
  echo "Kept the existing $SITE."
fi

# Ask for the page the way visitors will: an address shared with other sites could answer with one of those.
CHECK="$LISTEN"; [ "$LISTEN" != "$PORT" ] || CHECK="127.0.0.1:$PORT"
answers() { curl -fsS -m 5 -H "Host: $DOMAIN" "http://$CHECK/" 2>/dev/null | grep '<title>Rogue Rust Reference</title>' >/dev/null; }
# nginx reloads in the background, so its previous setup can still answer for a moment, even right
# after the new one did: wait for three good answers in a row.
good=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if answers; then good=$((good + 1)); else good=0; fi
  [ "$good" -lt 3 ] || break
  sleep 1
done
if [ "$good" -lt 3 ]; then
  echo "Warning: http://$CHECK/ does not answer with this site for $DOMAIN. Check $SITE before sending visitors to it." >&2
fi

cat <<DONE

Done. The site is in $DIR and answers on $LISTEN for $DOMAIN and checks for updates every 15 minutes.
  Update now:   sudo systemctl start rust-reference
  New code:     sudo $HOME_DIR/bin/upgrade
  Game files:   the next update downloads them from Steam, about 1 GB the first time
  See the log:  journalctl -u rust-reference -n 50
  Next check:   systemctl list-timers rust-reference.timer
DONE
