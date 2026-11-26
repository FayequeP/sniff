# Sniff

Sniff is a test-integrity gate for pull requests: it runs real mutation testing (StrykerJS for TypeScript and JavaScript, mutmut for Python) on only the lines a change touches, statically flags deleted, skipped, or weakened tests, and emits one versioned JSON verdict plus a fix prompt, which a GitHub Action posts as a check run and an MCP server and stop hook hand back to coding agents.

## Development

Requires Node 22.12+ and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
pnpm build   # compiles packages/cli and bundles the Action into dist/ (commit dist/)
pnpm lint    # biome + type check
pnpm test
```
