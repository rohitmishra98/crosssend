#!/bin/bash
# Checks the built installers in dist/:
#  - CrossSend.dmg: single CrossSend.app (no leftover Ferry.app), icon, plist, signature, boots and serves LAN join URL.
#  - CrossSend-Windows.zip: expected layout, no stray files.
# Run after scripts/make-installers.sh and after downloading the Windows CI artifact.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
DIST="$ROOT/dist"
DMG="$DIST/CrossSend.dmg"
ZIP="$DIST/CrossSend-Windows.zip"
FAILED=0
WORK="$(mktemp -d "${TMPDIR:-/tmp}/crosssend-verify.XXXXXX")"

pass() { echo "  ok  $*"; }
fail() { echo "  FAIL $*"; FAILED=1; }

MNT=""
APP_PID=""
cleanup() {
  if [ -n "$APP_PID" ] && kill -0 "$APP_PID" 2>/dev/null; then
    kill "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
  if [ -n "$MNT" ] && [ -d "$MNT" ]; then hdiutil detach "$MNT" >/dev/null 2>&1 || true; rmdir "$MNT" 2>/dev/null || true; fi
  if [ -n "$WORK" ] && [ -d "$WORK" ]; then rm -rf "$WORK"; fi
}
trap cleanup EXIT

echo "== CrossSend.dmg"
if [ ! -f "$DMG" ]; then
  fail "missing $DMG"
else
  MNT="$(mktemp -d "${TMPDIR:-/tmp}/crosssend-dmg.XXXXXX")"
  hdiutil attach "$DMG" -nobrowse -readonly -mountpoint "$MNT" >/dev/null
  APPS="$(find "$MNT" -maxdepth 1 -name '*.app' -print | wc -l | tr -d ' ')"
  if [ "$APPS" = "1" ] && [ -d "$MNT/CrossSend.app" ]; then
    pass "contains exactly one app: CrossSend.app"
  else
    fail "expected only CrossSend.app, found $(ls "$MNT" | tr '\n' ' ')"
  fi
  if [ -e "$MNT/Ferry.app" ]; then fail "stale Ferry.app is still inside the DMG"; fi
  if [ -L "$MNT/Applications" ]; then pass "Applications drop link present"; else fail "missing Applications link"; fi
  if [ -f "$MNT/Read Me First.txt" ]; then pass "first-launch Read Me included"; else fail "missing Read Me First.txt"; fi

  APP="$MNT/CrossSend.app"
  if [ -x "$APP/Contents/MacOS/crosssend" ] && [ -f "$APP/Contents/MacOS/public/index.html" ]; then
    pass "app binary and public/ present"
  else
    fail "app bundle is incomplete"
  fi
  if [ -f "$APP/Contents/Resources/AppIcon.icns" ] && [ "$(plutil -extract CFBundleIconFile raw "$APP/Contents/Info.plist" 2>/dev/null || true)" = "AppIcon" ]; then
    pass "AppIcon.icns wired in Info.plist"
  else
    fail "app icon missing from bundle or Info.plist"
  fi
  if [ "$(plutil -extract CFBundleExecutable raw "$APP/Contents/Info.plist" 2>/dev/null || true)" = "crosssend" ] && [ "$(plutil -extract CFBundleName raw "$APP/Contents/Info.plist" 2>/dev/null || true)" = "CrossSend" ]; then
    pass "Info.plist names CrossSend"
  else
    fail "Info.plist bundle name or executable mismatch"
  fi
  PKG_VERSION="$(python3 -c "import json; print(json.load(open('$ROOT/package.json'))['version'])")"
  BUNDLE_VERSION="$(plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist" 2>/dev/null || true)"
  if [ "$BUNDLE_VERSION" = "$PKG_VERSION" ]; then
    pass "bundle version $BUNDLE_VERSION matches package.json"
  else
    fail "bundle version '$BUNDLE_VERSION' != package.json '$PKG_VERSION' (bump scripts/Info.plist too)"
  fi
  if codesign --verify --deep --strict "$APP" >/dev/null 2>&1; then
    SIG="$(codesign -dv "$APP" 2>&1 | grep -m1 'Signature=' || true)"
    case "$SIG" in
      *adhoc*) pass "codesign valid (ad-hoc: macOS will still warn on other Macs until notarized)";;
      *) pass "codesign valid ($SIG)";;
    esac
  else
    fail "codesign verification failed"
  fi

  # Boot the binary from the mounted DMG and check it serves host + join pages.
  PORT=$((49100 + RANDOM % 400))
  mkdir -p "$WORK/home" "$WORK/inbox"
  FERRY_HOME="$WORK/home" FERRY_INBOX="$WORK/inbox" FERRY_PORT="$PORT" FERRY_NO_OPEN=1 FERRY_NO_FIREWALL=1 \
    "$APP/Contents/MacOS/crosssend" >"$WORK/server.log" 2>&1 &
  APP_PID=$!
  READY=0
  for _ in $(seq 1 60); do
    if curl -fsS --max-time 1 "http://127.0.0.1:$PORT/api/session" >"$WORK/session.json" 2>/dev/null; then READY=1; break; fi
    if ! kill -0 "$APP_PID" 2>/dev/null; then break; fi
    sleep 0.25
  done
  if [ "$READY" = "1" ]; then
    pass "bundled binary starts and answers on 127.0.0.1:$PORT"
    if python3 - "$WORK/session.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
assert d.get('role') == 'host', d.get('role')
assert str(d.get('qr', '')).startswith('data:image'), 'no QR image'
url = d.get('phoneUrl', '')
assert url.startswith('http://') and '127.0.0.1' not in url, url
print(url)
PY
    then
      pass "host session returns join QR and a LAN phoneUrl"
    else
      fail "host session response invalid: $(cat "$WORK/session.json" | head -c 200)"
    fi
    if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/" | grep -q '<title>CrossSend</title>'; then pass "host page loads"; else fail "host page failed to load"; fi
    if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/favicon.svg" | grep -q '<svg'; then pass "app favicon served"; else fail "app favicon missing"; fi
    PHONE_URL="$(python3 -c "import json,sys; print(json.load(open(sys.argv[1])).get('phoneUrl',''))" "$WORK/session.json" 2>/dev/null || true)"
    if [ -n "$PHONE_URL" ]; then
      if curl -fsS --max-time 3 "$PHONE_URL" | grep -q '<title>CrossSend</title>'; then
        pass "join URL reachable at $PHONE_URL"
      else
        fail "join URL not reachable: $PHONE_URL"
      fi
    fi
  else
    fail "bundled binary did not start (see $WORK/server.log)"
    sed -n '1,20p' "$WORK/server.log"
  fi
fi

echo "== CrossSend-Windows.zip"
if [ ! -f "$ZIP" ]; then
  fail "missing $ZIP"
else
  LIST="$WORK/zip-list.txt"
  unzip -Z1 "$ZIP" > "$LIST"
  for needed in "CrossSend-Windows/CrossSend.exe" "CrossSend-Windows/public/index.html" "CrossSend-Windows/Read Me.txt" "CrossSend-Windows/public/favicon.svg" "CrossSend-Windows/public/apple-touch-icon.png"; do
    if grep -qx "$needed" "$LIST"; then pass "contains $needed"; else fail "missing $needed"; fi
  done
  if grep -qi 'ferry' "$LIST"; then fail "archive still mentions Ferry: $(grep -i ferry "$LIST" | head -3 | tr '\n' ' ')"; else pass "no Ferry leftovers"; fi
  if grep -Eq 'node_modules|\.env|downloads/|\.tmp-test' "$LIST"; then fail "archive contains files that must not ship"; else pass "no dev or secret files"; fi
  if [ "$(unzip -p "$ZIP" CrossSend-Windows/CrossSend.exe | head -c 2)" = "MZ" ]; then pass "CrossSend.exe is a PE executable"; else fail "CrossSend.exe is not a PE executable"; fi
  SIZE="$(unzip -l "$ZIP" CrossSend-Windows/CrossSend.exe | awk 'NR==4 {print $1}')"
  if [ "${SIZE:-0}" -gt 10000000 ] && [ "${SIZE:-0}" -lt 500000000 ]; then pass "CrossSend.exe size $SIZE bytes"; else fail "CrossSend.exe size looks wrong ($SIZE bytes)"; fi
  ICON_COUNT="$(python3 - "$ZIP" "$ROOT/assets/CrossSend.ico" <<'PY' 2>/dev/null || true
import struct, subprocess, sys
zip_path, ico_path = sys.argv[1], sys.argv[2]
exe = subprocess.check_output(['unzip', '-p', zip_path, 'CrossSend-Windows/CrossSend.exe'])
ico = open(ico_path, 'rb').read()
_, _, count = struct.unpack_from('<HHH', ico, 0)
found = 0
for i in range(count):
    w, h, cc, r, pl, bc, sz, off = struct.unpack_from('<BBBBHHII', ico, 6 + 16 * i)
    if sz > 2000 and ico[off:off + sz] in exe:
        found += 1
print(found)
PY
)"
  if [ "${ICON_COUNT:-0}" -ge 1 ]; then pass "app icon embedded in CrossSend.exe ($ICON_COUNT PNG sizes)"; else fail "CrossSend.exe has no embedded CrossSend.ico (use the Windows CI artifact)"; fi
fi

echo "== Checksums"
if [ -f "$DMG" ]; then shasum -a 256 "$DMG"; fi
if [ -f "$ZIP" ]; then shasum -a 256 "$ZIP"; fi

if [ "$FAILED" != "0" ]; then
  echo "Installer verification FAILED"
  exit 1
fi
echo "Installer verification passed"
