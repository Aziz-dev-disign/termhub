#!/bin/bash
# Builds the TermHub APT repository tree from one or more .deb files.
# Debian-only (dpkg-scanpackages, apt-ftparchive): run on a real Linux box or
# CI (ubuntu-latest), never on the maintainer's Mac. See docs/APT_REPO.md.
#
# Usage: scripts/release/build-apt-repo.sh --deb <file.deb> [--deb <file2.deb> ...] \
#          --out <output-dir> --key-id <GPG key id> [--gnupg-home <dir>]
#
# Output layout (ready to publish as-is, e.g. to GitHub Pages):
#   <out>/pool/main/t/termhub/*.deb
#   <out>/dists/stable/Release
#   <out>/dists/stable/Release.gpg      (detached signature)
#   <out>/dists/stable/InRelease        (clear-signed, what modern apt prefers)
#   <out>/dists/stable/main/binary-amd64/Packages{,.gz}
#   <out>/termhub-archive-keyring.gpg   (public key, copied in for convenience)
set -euo pipefail

DEBS=()
OUT=""
KEY_ID=""
GNUPGHOME_ARG=""
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

die() { echo "[build-apt-repo] $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --deb) [ $# -ge 2 ] || die "--deb needs a value"; DEBS+=("$2"); shift 2 ;;
    --out) [ $# -ge 2 ] || die "--out needs a value"; OUT="$2"; shift 2 ;;
    --key-id) [ $# -ge 2 ] || die "--key-id needs a value"; KEY_ID="$2"; shift 2 ;;
    --gnupg-home) [ $# -ge 2 ] || die "--gnupg-home needs a value"; GNUPGHOME_ARG="$2"; shift 2 ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ "${#DEBS[@]}" -gt 0 ] || die "at least one --deb is required"
[ -n "$OUT" ] || die "--out is required"
[ -n "$KEY_ID" ] || die "--key-id is required"
for f in "${DEBS[@]}"; do [ -f "$f" ] || die "not found: $f"; done
command -v dpkg-scanpackages >/dev/null 2>&1 || die "dpkg-scanpackages not found (apt-get install dpkg-dev)"
command -v gpg >/dev/null 2>&1 || die "gpg not found (apt-get install gnupg)"

if [ -n "$GNUPGHOME_ARG" ]; then export GNUPGHOME="$GNUPGHOME_ARG"; fi

POOL="$OUT/pool/main/t/termhub"
DIST="$OUT/dists/stable"
BINARY="$DIST/main/binary-amd64"
mkdir -p "$POOL" "$BINARY"

for f in "${DEBS[@]}"; do cp "$f" "$POOL/"; done

# dpkg-scanpackages reads the real Architecture: field from each .deb's
# control file, independent of the file name.
( cd "$OUT" && dpkg-scanpackages --arch amd64 pool/ 2>/dev/null > "dists/stable/main/binary-amd64/Packages" )
gzip -9kf "$BINARY/Packages"

DATE="$(date -Ru)"
cat > "$DIST/Release" <<RELEASE
Origin: TermHub
Label: TermHub
Suite: stable
Codename: stable
Architectures: amd64
Components: main
Description: TermHub APT repository
Date: $DATE
RELEASE

# apt requires SHA256 (and ideally MD5Sum/SHA1) entries for every indexed file,
# listed relative to dists/stable/.
{
  echo "MD5Sum:"
  for f in main/binary-amd64/Packages main/binary-amd64/Packages.gz; do
    size=$(wc -c < "$DIST/$f"); sum=$(md5sum "$DIST/$f" | cut -d' ' -f1)
    printf ' %s %16d %s\n' "$sum" "$size" "$f"
  done
  echo "SHA256:"
  for f in main/binary-amd64/Packages main/binary-amd64/Packages.gz; do
    size=$(wc -c < "$DIST/$f"); sum=$(sha256sum "$DIST/$f" | cut -d' ' -f1)
    printf ' %s %16d %s\n' "$sum" "$size" "$f"
  done
} >> "$DIST/Release"

gpg --batch --yes --default-key "$KEY_ID" -abs -o "$DIST/Release.gpg" "$DIST/Release"
gpg --batch --yes --default-key "$KEY_ID" --clearsign -o "$DIST/InRelease" "$DIST/Release"
gpg --export "$KEY_ID" > "$OUT/termhub-archive-keyring.gpg"

echo "[build-apt-repo] built $OUT (dists/stable, pool/main/t/termhub)"
