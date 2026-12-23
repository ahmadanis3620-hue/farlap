#!/bin/bash
# Uses the app on an iPhone simulator: starts a recording, moves the simulated GPS,
# puts another app in front for a while, comes back, and saves.
#   bash iphone_test.sh <Farlap.app> <folder for screenshots>
set -euo pipefail
APP_PATH="$1"; OUT="$(mkdir -p "$2" && cd "$2" && pwd)"; ID=com.ahmaddataguru.farlap

. "$(dirname "$0")/iphone_maestro.sh"
curl -fsSL "https://get.maestro.mobile.dev" | bash >/dev/null
export PATH="$PATH:$HOME/.maestro/bin"
# Maestro keeps screenshots in its own folder. Collect them even when a step fails.
trap 'cp -R "$HOME/.maestro/tests" "$OUT/maestro" 2>/dev/null || true' EXIT

UDID=$(xcrun simctl list devices available -j | python3 -c "
import json, sys
found = [d['udid'] for r, l in sorted(json.load(sys.stdin)['devices'].items()) if 'iOS' in r for d in l if d['name'].startswith('iPhone')]
print(found[-1])")
xcrun simctl boot "$UDID" || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl install "$UDID" "$APP_PATH"
xcrun simctl location "$UDID" set 51.5000,-0.1200
xcrun simctl privacy "$UDID" grant location "$ID"
# What the app writes to its log, through all the iPhone tests, for when a step goes wrong.
nohup xcrun simctl spawn "$UDID" log stream --style compact --level debug \
  --predicate 'subsystem == "com.facebook.react.log" OR (process == "Farlap" AND messageType >= error)' \
  > "$OUT/app-log.txt" 2>&1 &

cat > "$OUT/start.yaml" <<YAML
appId: $ID
---
- launchApp
- extendedWaitUntil: { visible: "Get started", timeout: 60000 }
- takeScreenshot: 01-welcome
- tapOn: "Get started"
- waitForAnimationToEnd
- takeScreenshot: 02-today
- tapOn: "Go(, tab.*)?"
- tapOn: "Start run"
- assertVisible: ".*collects location data.*"
- takeScreenshot: 03-location-notice
- tapOn: "Continue"
- extendedWaitUntil: { visible: "Pause", timeout: 30000 }
YAML
cat > "$OUT/back.yaml" <<YAML
appId: $ID
---
- launchApp: { stopApp: false }
- extendedWaitUntil: { visible: "Pause", timeout: 30000 }
- takeScreenshot: 05-after-background
YAML
cat > "$OUT/end.yaml" <<YAML
appId: $ID
---
- tapOn: "Pause"
- tapOn: { text: "Finish", optional: true }
# On the simulator a tap sometimes never reaches the app. app-log.txt says whether
# it did ("Pause touched"). Then Pause is tapped once more.
- runFlow:
    when: { visible: "Pause" }
    commands:
      - takeScreenshot: 05b-pause-not-taken
      - tapOn: "Pause"
- runFlow:
    when: { visible: "Finish" }
    commands:
      - tapOn: "Finish"
- tapOn: "Save"
- extendedWaitUntil: { visible: "Along the way", timeout: 20000 }
- waitForAnimationToEnd
- takeScreenshot: 06-activity
YAML
# What a screen reader would say, for example "Distance: 0.40 km".
read_screen() { maestro --device "$UDID" hierarchy > "$OUT/$1.json"; }
distance_on() { grep -oE 'Distance: [0-9.]+' "$OUT/$1.json" | head -1 | grep -oE '[0-9]+\.[0-9]+' || echo 0; }

maestro_test "$OUT/start.yaml"
# 3 metres a second, straight north, for 667 metres (about 3 minutes 40).
xcrun simctl location "$UDID" start --speed=3 --interval=1 51.5000,-0.1200 51.5060,-0.1200
WALK_FROM=$(date +%s)
sleep 40
xcrun simctl io "$UDID" screenshot "$OUT/04-recording.png"
xcrun simctl launch "$UDID" com.apple.mobilesafari >/dev/null  # Farlap is now in the background
sleep 80
maestro_test "$OUT/back.yaml"
read_screen back
LIVE=$(distance_on back)
WALKED_S=$(( $(date +%s) - WALK_FROM ))
maestro_test "$OUT/end.yaml"
read_screen saved
SAVED=$(distance_on saved)
echo "Live $LIVE km, saved $SAVED km"
grep -oE '(Time|Pace|Climb|With stops|Fastest): [^"]*' "$OUT/saved.json" | sort -u
python3 - "$LIVE" "$SAVED" "$WALKED_S" <<PY
import sys
live, saved, walked_s = map(float, sys.argv[1:])
# How far the simulated walk got. A slow Mac can take minutes to start Maestro, and
# the walk goes on meanwhile, up to the end of the route.
expected = min(3 * walked_s, 667) / 1000
if not 0.7 * expected <= live <= 1.1 * expected + 0.03:
    sys.exit(f"Expected about {expected:.2f} km after {walked_s:.0f} s, got {live}")
if not live - 0.01 <= saved <= live + 0.12: sys.exit(f"Saved {saved} km does not match the {live} km on screen")
PY
echo PASS
