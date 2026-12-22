#!/bin/bash
# Signs a built Farlap.app for no one in particular ("ad hoc"), so that it carries the
# Apple Health permission from the Expo config. Only for the phone copy: Sideloadly signs
# it again with your own Apple Account and may keep the permission or drop it, depending
# on the account. Never use it on a simulator app, which macOS then refuses to open;
# Xcode puts the permission into a simulator app itself when it is allowed to sign.
#   bash sign_with_health.sh <Farlap.app>
set -euo pipefail
APP="$1"
ENT=$(find ios -maxdepth 2 -name '*.entitlements' | head -1)
grep -q com.apple.developer.healthkit "$ENT" || { echo "No Apple Health permission in $ENT"; exit 1; }
# Everything inside must be signed before the app itself.
find "$APP/Frameworks" -maxdepth 1 \( -name '*.framework' -o -name '*.dylib' \) -exec codesign --force --sign - {} \; 2>/dev/null || true
codesign --force --sign - --entitlements "$ENT" --generate-entitlement-der "$APP"
codesign -d --entitlements - "$APP" 2>/dev/null | grep -q healthkit && echo "Signed $APP with the Apple Health permission"
