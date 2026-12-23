#!/bin/bash
# Read in by the iPhone tests. GitHub's Macs are often so busy that Maestro's helper on
# the simulator does not start in time, or stops answering part way through. Then the
# steps are tried once more. Any other failure counts at once.
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DRIVER_STARTUP_TIMEOUT=300000
maestro_test() {
  local yaml="$1" said newest
  said="$(mktemp)"
  if maestro ${UDID:+--device "$UDID"} test "$yaml" 2>&1 | tee "$said"; then rm -f "$said"; return 0; fi
  newest="$(ls -td "$HOME"/.maestro/tests/*/ 2>/dev/null | head -1)"
  if ! cat "$said" "${newest}maestro.log" 2>/dev/null \
      | grep -qE 'driver not ready in time|DriverTimeoutException|DeviceUnreachable|became unreachable'; then
    rm -f "$said"; return 1
  fi
  rm -f "$said"
  echo "::warning::Maestro lost the simulator during $(basename "$yaml"), so it runs once more"
  maestro ${UDID:+--device "$UDID"} test "$yaml"
}
