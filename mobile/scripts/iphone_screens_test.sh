#!/bin/bash
# Opens the training screens on the simulator, after iphone_test.sh: picks a guided
# workout, starts a training plan, finds it on Today, and opens the settings for them.
# Then makes a picture of the recorded run and opens the share sheet with it.
#   bash iphone_screens_test.sh <folder for screenshots>
set -euo pipefail
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"; ID=com.ahmaddataguru.farlap
export PATH="$PATH:$HOME/.maestro/bin"
. "$(dirname "$0")/iphone_maestro.sh"
trap 'cp -R "$HOME/.maestro/tests" "$OUT/maestro-screens" 2>/dev/null || true' EXIT
UDID=$(xcrun simctl list devices booted -j | python3 -c "
import json, sys
print([d['udid'] for l in json.load(sys.stdin)['devices'].values() for d in l][0])")

# A row with details is read out as "title, details", so its taps end in .*
# Opens a screen by its link, then runs the steps. iOS asks before an app opens its own
# link. On a slow Mac the question can come many seconds later, so it is looked for
# three times (one look lasts about 7 seconds). The link itself once reached the app
# 46 seconds late, so screens get 90 seconds to appear. A question left over from a
# test that broke off is cancelled first. If the first test broke off before Get started,
# the app is still on Welcome, and Go would send it back there, so that is done here.
# "-" stays on the screen there is.
flow() {
  local name="$1" link="$2"; shift 2
  { printf 'appId: %s\n---\n' "$ID"
    [ "$link" = - ] || printf -- '- runFlow:\n    when: { visible: "Open in .*" }\n    commands:\n      - tapOn: "Cancel"\n- runFlow:\n    when: { visible: "Get started" }\n    commands:\n      - tapOn: "Get started"\n- openLink: "farlap://%s"\n- repeat:\n    times: 3\n    commands:\n      - tapOn: { text: "Open", optional: true }\n' "$link"
    printf '%s\n' "$*"; } > "$OUT/$name.yaml"
  maestro_test "$OUT/$name.yaml"
}

# Starting the app again drops any screen a test that broke off had asked for.
xcrun simctl terminate "$UDID" "$ID" 2>/dev/null || true
xcrun simctl launch "$UDID" "$ID" >/dev/null || true
sleep 5
flow screens-workouts workouts '
- extendedWaitUntil: { visible: "Any time", timeout: 90000 }
- takeScreenshot: 12-workouts
- tapOn: "Run and walk.*"
- extendedWaitUntil: { visible: "Start run", timeout: 20000 }
- assertVisible: "Run and walk"
- takeScreenshot: 13-go-with-workout'

flow screens-plan plan '
- extendedWaitUntil: { visible: "Pick a goal", timeout: 90000 }
- takeScreenshot: 14-plans
- tapOn: "Start this plan"
- extendedWaitUntil: { visible: "Week 1", timeout: 20000 }
- takeScreenshot: 15-plan-started'

flow screens-today go '
- tapOn: "Today(, tab.*)?"
- extendedWaitUntil: { visible: "Start this run", timeout: 90000 }
- takeScreenshot: 16-today-with-plan'

flow screens-settings settings '
- scrollUntilVisible: { element: "Say each workout step", timeout: 20000 }
- takeScreenshot: 17-settings'

# A card is read out as "title, sport, day, ...", so this finds the run iphone_test.sh saved.
flow screens-picture journal '
- extendedWaitUntil: { visible: ".*, Run, .*", timeout: 90000 }
- tapOn: { text: ".*, Run, .*", index: 0 }
- extendedWaitUntil: { visible: "More options", timeout: 20000 }
- tapOn: "More options"
- tapOn: "Share a picture.*"
- extendedWaitUntil: { visible: "Share picture", timeout: 20000 }
- takeScreenshot: 18-picture
- tapOn: "Share picture"
- waitForAnimationToEnd
- assertNotVisible: "The picture was not made"
- takeScreenshot: 19-share-sheet'
echo "PASS training screens and picture"
