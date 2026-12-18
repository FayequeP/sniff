#!/usr/bin/env bash
# Rebuilds packages/cli/vendor/tree-sitter-rust-0.24.2.wasm from the upstream tag
# and verifies its pinned sha256. See packages/cli/vendor/README.md.
set -euo pipefail

tag=v0.24.2
cli=0.27.3
sha256=158bd555055271ba754f52574fc12c8d5c6aa7316fefeddd3fa563297f50d5c8
root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/packages/cli/vendor/tree-sitter-rust-0.24.2.wasm"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

git clone --depth 1 --branch "$tag" https://github.com/tree-sitter/tree-sitter-rust "$work/tree-sitter-rust"
npx --yes "tree-sitter-cli@$cli" build --wasm "$work/tree-sitter-rust" -o "$out"
echo "$sha256  $out" | sha256sum -c -
