#!/bin/bash
# Lists the steps that may fail without stopping a workflow, because GitHub still gives
# them a green tick. RESULTS is "name=outcome;name=outcome".
echo "### Extra checks" >> "$GITHUB_STEP_SUMMARY"
IFS=';'
for r in $RESULTS; do
  case "$r" in
    *=failure) echo "::warning::${r%=*} failed"; echo "- ${r%=*}: FAILED" >> "$GITHUB_STEP_SUMMARY" ;;
    *=success) echo "- ${r%=*}: passed" >> "$GITHUB_STEP_SUMMARY" ;;
    *) echo "- ${r%=*}: did not run" >> "$GITHUB_STEP_SUMMARY" ;;
  esac
done
