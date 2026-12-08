#!/bin/bash
# Creates the STABLE self-signed code signing identity of TermHub releases
# (one time, on the maintainer's Mac). See docs/RELEASING.md §1.
#
# Why: without an Apple Developer ID, an ad-hoc signature gives the app a new
# code identity at every build, so macOS re-asks folder permissions (TCC)
# after every update and Homebrew cannot carry the user's Gatekeeper approval
# over `brew upgrade`. Signing every release with the same certificate keeps
# the designated requirement stable:
#   identifier "app.termhub.desktop" and certificate leaf = H"<sha1>"
#
# What it does: generates an RSA-3072 key and a self-signed X.509 certificate
# (CN below, Extended Key Usage = codeSigning only, not a CA, 10 years) with
# /usr/bin/openssl in a private temporary directory, imports them as an
# identity into the keychain given (default: the login keychain), allowing
# /usr/bin/codesign to use the key, then deletes the temporary files.
# It does NOT add any trust setting (codesign does not need one, and none is
# needed on users' Macs), never prints or stores the private key elsewhere,
# and refuses to run if an identity with that name already exists (a new
# certificate would change the identity: never regenerate it casually).
#
# Usage: scripts/release/create-signing-identity.sh [--keychain <file>] [--name <CN>] [--days <n>]
#                                                    [--backup <file.p12>]
#   --backup: also writes a password-protected .p12 backup of the new identity
#             (openssl asks for the backup password on the terminal).
set -euo pipefail

NAME="TermHub Self-Signed Code Signing"
DAYS=3650
KEYCHAIN="${HOME}/Library/Keychains/login.keychain-db"
BACKUP=""
OPENSSL=/usr/bin/openssl
SECURITY=/usr/bin/security

die() { echo "[create-signing-identity] $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --keychain) [ $# -ge 2 ] || die "--keychain needs a value"; KEYCHAIN="$2"; shift 2 ;;
    --name) [ $# -ge 2 ] || die "--name needs a value"; NAME="$2"; shift 2 ;;
    --days) [ $# -ge 2 ] || die "--days needs a value"; DAYS="$2"; shift 2 ;;
    --backup) [ $# -ge 2 ] || die "--backup needs a value"; BACKUP="$2"; shift 2 ;;
    -h|--help) sed -n '2,27p' "$0"; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ "$(uname -s)" = "Darwin" ] || die "macOS only"
case "$DAYS" in ''|*[!0-9]*) die "--days must be a number" ;; esac
case "$NAME" in *'"'*|*'/'*|*'\'*|*'='*) die "--name must not contain quotes, slashes, backslashes or '='" ;; esac
[ -f "$KEYCHAIN" ] || die "keychain not found: $KEYCHAIN"
[ -x "$OPENSSL" ] || die "$OPENSSL not found"
if [ -n "$BACKUP" ] && [ -e "$BACKUP" ]; then die "backup file already exists: $BACKUP"; fi
if [ -n "$BACKUP" ] && ! (exec </dev/tty) 2>/dev/null; then die "--backup needs an interactive terminal for the password (run it in Terminal.app)"; fi

# Refuse to create a second identity with the same name.
if "$SECURITY" find-identity -p codesigning "$KEYCHAIN" | grep -F "\"$NAME\"" >/dev/null; then
  "$SECURITY" find-identity -p codesigning "$KEYCHAIN" | grep -F "\"$NAME\""
  die "an identity named \"$NAME\" already exists in $KEYCHAIN: keep using it (deleting or replacing it changes the app's code identity)."
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/termhub-signing.XXXXXX")"
chmod 700 "$WORK"
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT INT TERM
umask 077

cat > "$WORK/req.cnf" <<CNF
[req]
distinguished_name = dn
prompt = no
x509_extensions = ext
[dn]
CN = $NAME
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
subjectKeyIdentifier = hash
CNF

"$OPENSSL" req -x509 -newkey rsa:3072 -sha256 -days "$DAYS" -nodes \
  -config "$WORK/req.cnf" -keyout "$WORK/key.pem" -out "$WORK/cert.pem" 2>/dev/null
# Ephemeral transport password for the temporary .p12 only.
P12_PASS="$("$OPENSSL" rand -hex 24)"
"$OPENSSL" pkcs12 -export -inkey "$WORK/key.pem" -in "$WORK/cert.pem" -name "$NAME" \
  -out "$WORK/identity.p12" -passout "pass:$P12_PASS"

# The backup is written before the import: if it fails (no password typed),
# nothing has been added to the keychain and no partial file is left.
if [ -n "$BACKUP" ]; then
  echo "[create-signing-identity] backup: choose a strong password for $BACKUP"
  if ! "$OPENSSL" pkcs12 -export -inkey "$WORK/key.pem" -in "$WORK/cert.pem" -name "$NAME" \
      -out "$WORK/backup.p12" </dev/tty; then
    die "backup not written (no password read): nothing was imported. Run this script in Terminal.app."
  fi
  (umask 077 && cp "$WORK/backup.p12" "$BACKUP")
fi

# -T /usr/bin/codesign: codesign may use the private key without a prompt.
"$SECURITY" import "$WORK/identity.p12" -k "$KEYCHAIN" -f pkcs12 -P "$P12_PASS" -T /usr/bin/codesign >/dev/null

SHA1="$("$OPENSSL" x509 -in "$WORK/cert.pem" -noout -fingerprint -sha1 | sed 's/.*=//; s/://g')"
SHA256="$("$OPENSSL" x509 -in "$WORK/cert.pem" -noout -fingerprint -sha256 | sed 's/.*=//')"
NOT_AFTER="$("$OPENSSL" x509 -in "$WORK/cert.pem" -noout -enddate | sed 's/notAfter=//')"

echo "[create-signing-identity] identity created in $KEYCHAIN"
echo "  name    : $NAME"
echo "  SHA-1   : $SHA1"
echo "  SHA-256 : $SHA256"
echo "  expires : $NOT_AFTER"
"$SECURITY" find-identity -p codesigning "$KEYCHAIN" | grep -F "$SHA1" || true
echo "  (CSSMERR_TP_NOT_TRUSTED is expected for a self-signed certificate: codesign accepts it.)"

if ! "$SECURITY" list-keychains -d user | grep -F "$KEYCHAIN" >/dev/null; then
  echo
  echo "WARNING: $KEYCHAIN is not in your keychain search list; codesign only finds identities there."
  echo "  Add it with: security list-keychains -d user -s \$(security list-keychains -d user | tr -d '\"') \"$KEYCHAIN\""
fi

cat <<NEXT

Next steps (docs/RELEASING.md):
  1. Keep a backup of the identity (private key + certificate) somewhere safe: the --backup
     .p12 file, or Keychain Access > My Certificates > "$NAME" > Export.
     Losing it means a new identity: every user would see macOS prompts again once.
     Restore on another Mac: security import <file.p12> -k ~/Library/Keychains/login.keychain-db -T /usr/bin/codesign
  2. Build signed releases with:
       export TERMHUB_SIGNING_IDENTITY="$NAME"
       npm run dist
NEXT
