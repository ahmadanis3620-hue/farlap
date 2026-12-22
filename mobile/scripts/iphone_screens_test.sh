#!/bin/bash
# Opens the training screens on the simulator, after iphone_test.sh: picks a guided
# workout, starts a training plan, finds it on Today, and opens the settings for them.
#   bash iphone_screens_test.sh <folder for screenshots>
set -euo pipefail
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"; ID=com.ahmaddataguru.farlap
export MAESTRO_CLI_NO_ANALYTICS=1 PATH="$PATH:$HOME/.maestro/bin"
trap 'cp -R "$HOME/.maestro/tests" "$OUT/maestro-screens" 2>/dev/null || true' EXIT
UDID=$(xcrun simctl list devices booted -j | python3 -c "
import json, sys
print([d['udid'] for l in json.load(sys.stdin)['devices'].values() for d in l][0])")

open_screen() { xcrun simctl openurl "$UDID" "farlap://$1"; sleep 3; }
flow() { local name="$1"; shift; printf 'appId: %s\n---\n%s\n' "$ID" "$*" > "$OUT/$name.yaml"; maestro --device "$UDID" test "$OUT/$name.yaml"; }

xcrun simctl launch "$UDID" "$ID" >/dev/null || true
sleep 5
open_screen workouts
flow screens-workouts '
- extendedWaitUntil: { visible: "Any time", timeout: 30000 }
- takeScreenshot: 12-workouts
- tapOn: "Run and walk"
- extendedWaitUntil: { visible: "Start run", timeout: 20000 }
- assertVisible: "Run and walk"
- takeScreenshot: 13-go-with-workout'

open_screen plan
flow screens-plan '
- extendedWaitUntil: { visible: "Training days", timeout: 30000 }
- takeScreenshot: 14-plans
- tapOn: "Start this plan"
- extendedWaitUntil: { visible: "Week 1", timeout: 20000 }
- takeScreenshot: 15-plan-started'

open_screen go
flow screens-today '
- tapOn: "Today(, tab.*)?"
- extendedWaitUntil: { visible: "Start this run", timeout: 30000 }
- takeScreenshot: 16-today-with-plan'

open_screen settings
flow screens-settings '
- scrollUntilVisible: { element: "Say each workout step", timeout: 20000 }
- takeScreenshot: 17-settings'
echo "PASS training screens"
