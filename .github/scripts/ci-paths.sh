#!/usr/bin/env bash
set -euo pipefail

if git diff --quiet --no-renames "$DIFF_BASE" "$GITHUB_SHA" --; then
  echo 'run=true' >> "$GITHUB_OUTPUT"
  exit 0
else
  status=$?
fi

if [[ $status -eq 1 ]] && git diff --quiet --no-renames "$DIFF_BASE" "$GITHUB_SHA" -- . ':(exclude)README.md' ':(exclude)docs/**'; then
  echo 'run=false' >> "$GITHUB_OUTPUT"
else
  echo 'run=true' >> "$GITHUB_OUTPUT"
fi
