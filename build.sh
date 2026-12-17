#!/bin/sh
# Builds Terminus.app from the Electron already in node_modules (no extra downloads).
set -e
cd "$(dirname "$0")"
OUT="${1:-$HOME/Applications}/Terminus.app"
mkdir -p "$(dirname "$OUT")"; rm -rf "$OUT"
cp -R node_modules/electron/dist/Electron.app "$OUT"
APP="$OUT/Contents/Resources/app"; mkdir -p "$APP/node_modules/@xterm"
cp main.js preload.js features.js sessions.js vault.js updater.js changes.js webcontrol.js webcli.js integrations.js logins.js package.json "$APP/"; cp -R renderer "$APP/renderer"
cp -R node_modules/node-pty "$APP/node_modules/node-pty"
for p in xterm addon-fit addon-web-links; do cp -R node_modules/@xterm/$p "$APP/node_modules/@xterm/$p"; done
rm -rf "$APP/node_modules/node-pty/build/node_gyp_bins" "$APP/node_modules/node-pty/deps" "$APP/node_modules/node-pty/src" "$APP/node_modules/node-pty/build/Release/obj.target"
cp assets/terminus.icns "$OUT/Contents/Resources/electron.icns"   # app icon (the plist already points at electron.icns)
P="$OUT/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName Terminus" -c "Set :CFBundleDisplayName Terminus" -c "Set :CFBundleIdentifier dev.terminus.app" "$P" 2>/dev/null || \
/usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string Terminus" "$P"
codesign --force --deep --sign - "$OUT" >/dev/null 2>&1 || true
xattr -cr "$OUT" 2>/dev/null || true
echo "built $OUT"
