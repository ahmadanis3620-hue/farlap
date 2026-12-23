#!/bin/bash
# Opens the published browser version in Safari on the simulator that iphone_test.sh started.
#   bash iphone_safari_test.sh https://ahmaddataguru.com/farlap/app/ <folder for screenshots>
set -euo pipefail
URL="$1"; OUT="$(mkdir -p "$2" && cd "$2" && pwd)"
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DRIVER_STARTUP_TIMEOUT=180000 PATH="$PATH:$HOME/.maestro/bin"
xcrun simctl openurl booted "$URL"
sleep 25
xcrun simctl io booted screenshot "$OUT/safari-1-open.png"
cat > "$OUT/safari.yaml" <<YAML
appId: com.apple.mobilesafari
---
# A question left over from an earlier test would cover the page.
- runFlow:
    when: { visible: "Open in .*" }
    commands:
      - tapOn: "Cancel"
- extendedWaitUntil: { visible: "Every run, ride and ramble.*", timeout: 30000 }
# A new simulator shows a Safari tip on top of the page, which hides the buttons
# under it. A tap on the page next to it closes it.
- tapOn: { text: "Close|Dismiss|Close tip", optional: true }
- runFlow:
    when: { visible: "View Bookmarks.*" }
    commands:
      - tapOn: { point: "50%,20%" }
- extendedWaitUntil: { visible: "Get started", timeout: 30000 }
- tapOn: "Get started"
- extendedWaitUntil: { visible: "Your first one starts here", timeout: 20000 }
YAML
maestro test "$OUT/safari.yaml"
xcrun simctl io booted screenshot "$OUT/safari-2-today.png"
echo "PASS Safari"
