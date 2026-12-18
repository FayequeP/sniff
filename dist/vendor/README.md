# Vendored tree-sitter grammars

## tree-sitter-rust 0.24.2

The npm package `tree-sitter-rust` is stuck at 0.24.0, whose grammar mis-parses
`&raw` (Rust 2024 raw borrows, and `&raw` used as an identifier). Upstream fixed
it in tree-sitter/tree-sitter-rust#288 (commit 261b202), released in v0.24.1 and
v0.24.2 but never published to npm.

- Source: https://github.com/tree-sitter/tree-sitter-rust tag `v0.24.2`
- Commit: 77a3747266f4d621d0757825e6b11edcbf991ca5
- tree-sitter CLI: 0.27.3 (the grammar declares parser ABI 15; web-tree-sitter
  0.27.3 supports ABI 13-15)
- Build command:

  ```sh
  npx --yes tree-sitter-cli@0.27.3 build --wasm /tmp/tree-sitter-rust \
    -o packages/cli/vendor/tree-sitter-rust-0.24.2.wasm
  ```

- sha256: `158bd555055271ba754f52574fc12c8d5c6aa7316fefeddd3fa563297f50d5c8`

Reproduce with `scripts/build-rust-grammar.sh`. The loader
(`src/languages/worker.ts`) refuses to parse when the sha256 does not match, so
a corrupted or stale grammar surfaces as `census_unverified`, never as a
silently wrong parse.
