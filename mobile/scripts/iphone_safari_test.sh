#!/bin/bash
# Opens the published browser version in Safari on the simulator that iphone_test.sh started.
#   bash iphone_safari_test.sh https://ahmaddataguru.com/farlap/app/ <folder for screenshots>
set -euo pipefail
URL="$1"; OUT="$(mkdir -p "$2" && cd "$2" && pwd)"
export PATH="$PATH:$HOME/.maestro/bin"
. "$(dirname "$0")/iphone_maestro.sh"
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
# A new simulator shows a Safari tip on top of the page, and while it shows, the page
# cannot be read. Its close button is in the same place each time.
- runFlow:
    when: { notVisible: "Get started" }
    commands:
      - tapOn: { point: "91%,71%" }
- extendedWaitUntil: { visible: "Get started", timeout: 30000 }
- tapOn: "Get started"
- extendedWaitUntil: { visible: "Your first one starts here", timeout: 20000 }
YAML
maestro_test "$OUT/safari.yaml"
xcrun simctl io booted screenshot "$OUT/safari-2-today.png"
echo "PASS Safari"
