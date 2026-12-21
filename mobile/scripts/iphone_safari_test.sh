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
# A new simulator shows a Safari tip on top of the page.
- tapOn: { text: "Close|Dismiss", optional: true }
- extendedWaitUntil: { visible: "Get started", timeout: 30000 }
- tapOn: "Get started"
- extendedWaitUntil: { visible: "Your first one starts here", timeout: 20000 }
YAML
maestro test "$OUT/safari.yaml"
xcrun simctl io booted screenshot "$OUT/safari-2-today.png"
echo "PASS Safari"
