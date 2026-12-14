#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
BUN="${BUN:-$HOME/.bun/bin/bun}"
DIST="$ROOT/dist"
STAGE="$DIST/stage"

if [ ! -x "$BUN" ]; then
  echo "Bun is required to build the installers."
  exit 1
fi

rm -rf "$STAGE"
mkdir -p "$STAGE/mac" "$STAGE/win" "$DIST/dmg-root" "$ROOT/downloads"

"$BUN" build server.mjs --compile --target=bun-darwin-arm64 --outfile "$STAGE/mac/crosssend"
"$BUN" build server.mjs --compile --target=bun-windows-x64 --outfile "$STAGE/win/crosssend.exe"
WIN="$DIST/CrossSend-Windows"
rm -rf "$WIN"
mkdir -p "$WIN"
cp "$STAGE/win/crosssend.exe" "$WIN/CrossSend.exe"
cp -R public "$WIN/public"

APP="$DIST/dmg-root/CrossSend.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp scripts/Info.plist "$APP/Contents/Info.plist"
cp "$STAGE/mac/crosssend" "$APP/Contents/MacOS/crosssend"
cp -R public "$APP/Contents/MacOS/public"
chmod +x "$APP/Contents/MacOS/crosssend"
codesign --force --deep --sign - "$APP"

ln -sfn /Applications "$DIST/dmg-root/Applications"
rm -f "$DIST/CrossSend.dmg"
hdiutil create -volname CrossSend -srcfolder "$DIST/dmg-root" -ov -format UDZO "$DIST/CrossSend.dmg"

rm -f "$DIST/CrossSend-Windows.zip"
ditto -c -k --keepParent "$WIN" "$DIST/CrossSend-Windows.zip"

cp "$DIST/CrossSend.dmg" "$ROOT/downloads/CrossSend.dmg"
cp "$DIST/CrossSend-Windows.zip" "$ROOT/downloads/CrossSend-Windows.zip"

echo "Built:"
echo "  $DIST/CrossSend.dmg"
echo "  $DIST/CrossSend-Windows.zip"
echo "  $ROOT/downloads/CrossSend.dmg"
echo "  $ROOT/downloads/CrossSend-Windows.zip"
