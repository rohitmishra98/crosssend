#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
BUN="${BUN:-$HOME/.bun/bin/bun}"
DIST="$ROOT/dist"
STAGE="$DIST/stage"
# Ad-hoc signing works locally but macOS still warns on other Macs. To remove the warning,
# sign with a Developer ID and notarize:
#   SIGN_IDENTITY="Developer ID Application: Your Name (TEAMID)" \
#   NOTARY_PROFILE="my-notary-profile" scripts/make-installers.sh
IDENTITY="${SIGN_IDENTITY:--}"
NOTARY_PROFILE="${NOTARY_PROFILE:-}"

if [ ! -x "$BUN" ]; then
  echo "Bun is required to build the installers. Install it: curl -fsSL https://bun.sh/install | bash"
  exit 1
fi
for asset in assets/AppIcon.icns assets/CrossSend.ico public/favicon.svg public/apple-touch-icon.png; do
  if [ ! -f "$asset" ]; then
    echo "Missing icon asset: $asset"
    exit 1
  fi
done

rm -rf "$STAGE" "$DIST/Ferry-Windows" "$DIST/Ferry-Windows.zip" "$DIST/Ferry.dmg"
rm -rf "$DIST/dmg-root"
mkdir -p "$STAGE/mac" "$STAGE/win" "$DIST/dmg-root" "$ROOT/downloads"

"$BUN" build server.mjs --compile --target=bun-darwin-arm64 --outfile "$STAGE/mac/crosssend"
# Bun only accepts --windows-icon when compiling on Windows. The release Windows zip is built
# with the icon by .github/workflows/build-installers.yml; this local cross-compile is a
# fallback for quick Mac-side testing and has the default Bun exe icon.
"$BUN" build server.mjs --compile --target=bun-windows-x64 --outfile "$STAGE/win/crosssend.exe"

WIN="$DIST/CrossSend-Windows"
rm -rf "$WIN"
mkdir -p "$WIN"
cp "$STAGE/win/crosssend.exe" "$WIN/CrossSend.exe"
cp -R public "$WIN/public"
cp scripts/ReadMe-Windows.txt "$WIN/Read Me.txt"

APP="$DIST/dmg-root/CrossSend.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp scripts/Info.plist "$APP/Contents/Info.plist"
cp "$STAGE/mac/crosssend" "$APP/Contents/MacOS/crosssend"
cp -R public "$APP/Contents/MacOS/public"
cp assets/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
chmod +x "$APP/Contents/MacOS/crosssend"

if [ "$IDENTITY" = "-" ]; then
  codesign --force --deep --sign - "$APP"
else
  codesign --force --deep --options runtime --sign "$IDENTITY" "$APP"
fi

if [ -n "$NOTARY_PROFILE" ] && [ "$IDENTITY" != "-" ]; then
  NOTARY_ZIP="$STAGE/notarize.zip"
  ditto -c -k --keepParent "$APP" "$NOTARY_ZIP"
  xcrun notarytool submit "$NOTARY_ZIP" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$APP"
fi

cp scripts/ReadMe-Mac.txt "$DIST/dmg-root/Read Me First.txt"

ln -sfn /Applications "$DIST/dmg-root/Applications"
rm -f "$DIST/CrossSend.dmg"
hdiutil create -volname CrossSend -srcfolder "$DIST/dmg-root" -ov -format UDZO "$DIST/CrossSend.dmg" >/dev/null
if [ "$IDENTITY" != "-" ]; then
  codesign --force --sign "$IDENTITY" "$DIST/CrossSend.dmg"
  if [ -n "$NOTARY_PROFILE" ]; then
    xcrun notarytool submit "$DIST/CrossSend.dmg" --keychain-profile "$NOTARY_PROFILE" --wait
    xcrun stapler staple "$DIST/CrossSend.dmg"
  fi
fi

rm -f "$DIST/CrossSend-Windows.zip"
ditto -c -k --keepParent "$WIN" "$DIST/CrossSend-Windows.zip"

cp "$DIST/CrossSend.dmg" "$ROOT/downloads/CrossSend.dmg"
cp "$DIST/CrossSend-Windows.zip" "$ROOT/downloads/CrossSend-Windows.zip"

echo "Built:"
echo "  $DIST/CrossSend.dmg"
echo "  $DIST/CrossSend-Windows.zip"
echo "  $ROOT/downloads/CrossSend.dmg"
echo "  $ROOT/downloads/CrossSend-Windows.zip"
echo "Signed with: $IDENTITY"
shasum -a 256 "$DIST/CrossSend.dmg" "$DIST/CrossSend-Windows.zip"
