#!/bin/bash
# Tries Apple Health on the simulator, after iphone_test.sh. Turns on saving, records a
# short run, checks it was saved without an error, then brings in workouts. The run
# Farlap saved itself must be skipped, so nothing is added.
#   bash iphone_health_test.sh <Farlap.app built for the simulator, signed by Xcode> <folder for screenshots>
set -euo pipefail
APP_PATH="$1"; OUT="$(mkdir -p "$2" && cd "$2" && pwd)"; ID=com.ahmaddataguru.farlap
export PATH="$PATH:$HOME/.maestro/bin"
. "$(dirname "$0")/iphone_maestro.sh"
trap 'cp -R "$HOME/.maestro/tests" "$OUT/maestro-health" 2>/dev/null || true' EXIT
UDID=$(xcrun simctl list devices booted -j | python3 -c "
import json, sys
print([d['udid'] for l in json.load(sys.stdin)['devices'].values() for d in l][0])")

# Installing over the app keeps its data, so the welcome screen does not come back.
xcrun simctl terminate "$UDID" "$ID" 2>/dev/null || true
xcrun simctl install "$UDID" "$APP_PATH"
xcrun simctl launch "$UDID" "$ID" >/dev/null
sleep 8
# Opens a screen by its link, then runs the steps. iOS asks before an app opens its own
# link. On a slow Mac the question can come many seconds later, so it is looked for
# three times (one look lasts about 7 seconds). The link itself once reached the app
# 46 seconds late, so screens get 90 seconds to appear. A question left over from a
# test that broke off is cancelled first. "-" stays on the screen there is.
flow() {
  local name="$1" link="$2"; shift 2
  { printf 'appId: %s\n---\n' "$ID"
    [ "$link" = - ] || printf -- '- runFlow:\n    when: { visible: "Open in .*" }\n    commands:\n      - tapOn: "Cancel"\n- openLink: "farlap://%s"\n- repeat:\n    times: 3\n    commands:\n      - tapOn: { text: "Open", optional: true }\n' "$link"
    printf '%s\n' "$*"; } > "$OUT/$name.yaml"
  maestro_test "$OUT/$name.yaml"
}

flow health-on apple-health '
- extendedWaitUntil: { visible: "Save my recordings", timeout: 90000 }
- takeScreenshot: 07-apple-health
- tapOn: "Save my recordings"
- extendedWaitUntil: { visible: "Allow", timeout: 20000 }
- tapOn: { text: "Turn On All", optional: true }
- takeScreenshot: 08-health-sheet
- tapOn: "Allow"
- extendedWaitUntil: { notVisible: "Asking Apple Health.*", timeout: 20000 }
- assertNotVisible: "This copy of Farlap is not allowed.*"
- assertNotVisible: "Apple Health did not answer.*"
- takeScreenshot: 09-health-on'

xcrun simctl location "$UDID" start --speed=3 --interval=1 51.5060,-0.1200 51.5120,-0.1200
flow health-start go '
- tapOn: "Start run"
- tapOn: { text: "Continue", optional: true }
- extendedWaitUntil: { visible: "Pause", timeout: 90000 }'
sleep 30
flow health-save - '
- tapOn: "Pause"
- tapOn: "Finish"
- tapOn: "Save"
- extendedWaitUntil: { notVisible: "Save activity", timeout: 20000 }'
# Saving to Apple Health happens after the activity opens. A problem shows as an alert.
sleep 10
flow health-saved - '
- assertNotVisible: "Not saved to Apple Health"
- takeScreenshot: 10-saved-to-health'

flow health-read apple-health '
- tapOn: "Bring in workouts"
- extendedWaitUntil: { visible: "Nothing was added|You already have these|.* added", timeout: 60000 }
- takeScreenshot: 11-brought-in
- assertVisible: "Nothing was added"'
echo "PASS Apple Health"
