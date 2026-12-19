#!/bin/bash
# Installs the latest Terminus release into ~/Applications.
# Usage: curl -fsSL https://raw.githubusercontent.com/Amaldeep98/Terminus/main/install.sh | bash
set -euo pipefail

[ "$(uname -s)" = "Darwin" ] || { echo "Terminus is for macOS only."; exit 1; }
[ "$(uname -m)" = "arm64" ] || { echo "This build is for Apple Silicon (M1 or later) only."; exit 1; }

REPO="Amaldeep98/Terminus"
BASE="https://github.com/$REPO/releases/latest/download"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cd "$TMP"

echo "Downloading Terminus..."
curl -fsSL -o Terminus-arm64.zip "$BASE/Terminus-arm64.zip"
curl -fsSL -o Terminus-arm64.zip.sha256 "$BASE/Terminus-arm64.zip.sha256"

echo "Checking the download..."
shasum -a 256 -c Terminus-arm64.zip.sha256 >/dev/null || { echo "Checksum does not match. Nothing was installed."; exit 1; }

if pgrep -x Terminus >/dev/null 2>&1; then echo "Terminus is running: quit it (Cmd+Q) and run this again."; exit 1; fi

mkdir -p "$HOME/Applications"
rm -rf "$HOME/Applications/Terminus.app"
ditto -x -k Terminus-arm64.zip "$HOME/Applications"

echo "Installed to ~/Applications/Terminus.app"
open "$HOME/Applications/Terminus.app"
