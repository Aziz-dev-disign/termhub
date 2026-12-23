#!/bin/bash
# Creates the GPG signing key of the TermHub APT repository (one time, on the
# maintainer's machine). See docs/APT_REPO.md.
#
# Why: an APT repository is trusted by the "Release"/"InRelease" file's
# detached signature, not by anything in the .deb itself. Every published
# release must be signed with the SAME key, or every user's machine would
# need to re-trust a new key at every update (and `apt` would refuse the
# repository until they do).
#
# What it does: generates an Ed25519 GPG signing-only key (no encryption
# subkey: this key only ever signs the repository metadata) in a dedicated,
# private GNUPGHOME under packaging/apt-termhub/ (kept out of git by
# .gitignore), exports the PUBLIC key to
# packaging/apt-termhub/termhub-archive-keyring.gpg (committed: this is what
# users import to trust the repository) and prints the exact steps to add the
# PRIVATE key as GitHub Actions secrets. It never prints the private key to
# this terminal's scrollback and never uploads it anywhere itself: you copy it
# from the file it writes, paste it into the GitHub secret form, then delete
# the temporary export.
#
# Usage: scripts/release/create-apt-signing-key.sh [--name <uid>] [--days <n>]
#   --name: GPG user ID (default: "TermHub APT Repository <termhub@users.noreply.github.com>")
#   --days: key expiry in days (default 1095 = 3 years; rotate before it lapses)
set -euo pipefail

NAME="TermHub APT Repository <termhub@users.noreply.github.com>"
DAYS=1095
GPG=gpg
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APT_DIR="$ROOT/packaging/apt-termhub"
GNUPGHOME="$APT_DIR/.gnupg"
PUBKEY_FILE="$APT_DIR/termhub-archive-keyring.gpg"

die() { echo "[create-apt-signing-key] $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --name) [ $# -ge 2 ] || die "--name needs a value"; NAME="$2"; shift 2 ;;
    --days) [ $# -ge 2 ] || die "--days needs a value"; DAYS="$2"; shift 2 ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

command -v "$GPG" >/dev/null 2>&1 || die "gpg not found (macOS: brew install gnupg)"
case "$DAYS" in ''|*[!0-9]*) die "--days must be a number" ;; esac
[ -d "$GNUPGHOME" ] && die "a key already exists in $GNUPGHOME: keep using it (a new key invalidates every user's trust of the repository). Rotate deliberately, never regenerate casually."

mkdir -p "$APT_DIR"
mkdir -m 700 -p "$GNUPGHOME"

cat > "$GNUPGHOME/gen-key.conf" <<CONF
%no-protection
Key-Type: eddsa
Key-Curve: ed25519
Key-Usage: sign
Name-Real: ${NAME%% <*}
Name-Email: $(echo "$NAME" | sed -n 's/.*<\(.*\)>.*/\1/p')
Expire-Date: ${DAYS}d
%commit
CONF

"$GPG" --homedir "$GNUPGHOME" --batch --generate-key "$GNUPGHOME/gen-key.conf" 2>/dev/null
rm -f "$GNUPGHOME/gen-key.conf"

KEY_ID="$("$GPG" --homedir "$GNUPGHOME" --list-secret-keys --with-colons | awk -F: '/^sec:/ { print $5; exit }')"
[ -n "$KEY_ID" ] || die "key generation did not produce a key id"

"$GPG" --homedir "$GNUPGHOME" --export "$KEY_ID" > "$PUBKEY_FILE"
PRIVATE_EXPORT="$APT_DIR/.private-key-export.asc"
(umask 077 && "$GPG" --homedir "$GNUPGHOME" --armor --export-secret-keys "$KEY_ID" > "$PRIVATE_EXPORT")

echo "[create-apt-signing-key] key created: $KEY_ID"
echo "  public key  : $PUBKEY_FILE (commit this file; it is how users verify the repository)"
echo "  private key : $PRIVATE_EXPORT (NOT committed; packaging/apt-termhub/.gnupg and this file are gitignored)"

cat <<NEXT

Next steps (docs/APT_REPO.md), done ONCE:
  1. Open $PRIVATE_EXPORT in a text editor, copy its content.
  2. In the GitHub repository settings, add it as a secret named APT_GPG_PRIVATE_KEY
     (Settings > Secrets and variables > Actions > New repository secret).
  3. Also add a secret APT_GPG_KEY_ID with the value: $KEY_ID
  4. Delete the temporary export: rm "$PRIVATE_EXPORT"
  5. Back up $GNUPGHOME (or at least the private key) somewhere safe OUTSIDE this
     machine (a password manager). Losing it means generating a new key, which
     every user would then need to re-trust manually.
  6. Enable GitHub Pages for this repository (Settings > Pages > Source: GitHub
     Actions) if not already done.

The public keyring file ($PUBKEY_FILE) must be committed and pushed before
the first run of the publish workflow, and whenever the key is rotated.
NEXT
