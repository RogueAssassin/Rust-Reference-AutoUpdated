#!/usr/bin/env bash
# Installs the newest code from the main branch with the options of the first install.
# server/install.sh puts this at /opt/rust-reference/bin/upgrade. It takes no arguments on purpose,
# so it can be allowed in sudoers without allowing anything else.
set -euo pipefail
export HOME=/root # not the caller's git settings
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
REPOSITORY=https://github.com/RogueAssassin/Rust-Reference-AutoUpdated.git
main() {
  [ "$(id -u)" -eq 0 ] || { echo "Error: run this with sudo." >&2; exit 1; }
  command -v git >/dev/null || { echo "Error: git is needed." >&2; exit 1; }
  local domain listen dir temp
  { read -r domain; read -r listen; read -r dir; } < /opt/rust-reference/options
  temp="$(mktemp -d)"
  # shellcheck disable=SC2064 # filled in now on purpose: temp is local and gone when the trap runs
  trap "rm -rf '$temp'" EXIT
  git clone --quiet --depth 1 --branch main "$REPOSITORY" "$temp/source"
  echo "Installing $(git -C "$temp/source" log -n 1 --format='%h %s')"
  "$temp/source/server/install.sh" --domain "$domain" --listen "$listen" --dir "$dir"
}
main; exit
