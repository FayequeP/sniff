#!/usr/bin/env bash
set -euo pipefail

if [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
  if ! git rev-parse --verify --quiet "$GITHUB_SHA^2" >/dev/null; then
    echo 'run=true' >> "$GITHUB_OUTPUT"
    exit 0
  fi
  DIFF_BASE="$GITHUB_SHA^1"
fi

paths=$(mktemp)
trap 'rm -f "$paths"' EXIT

if [[ -z "$DIFF_BASE" ]] || ! git diff --name-only --no-renames -z "$DIFF_BASE" "$GITHUB_SHA" -- > "$paths"; then
  echo 'run=true' >> "$GITHUB_OUTPUT"
  exit 0
fi

run=false
found=false
while IFS= read -r -d '' path; do
  found=true
  case "$path" in
    README.md | docs/*) ;;
    *) run=true; break ;;
  esac
done < "$paths"

if [[ "$found" == false ]]; then
  run=true
fi
echo "run=$run" >> "$GITHUB_OUTPUT"
