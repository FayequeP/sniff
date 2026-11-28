# Sniff

Sniff is a test-integrity gate for pull requests: it runs real mutation testing (StrykerJS for TypeScript and JavaScript, mutmut for Python) on only the lines a change touches, statically flags deleted, skipped, or weakened tests, and emits one versioned JSON verdict plus a fix prompt, which a GitHub Action posts as a check run and an MCP server and stop hook hand back to coding agents.

## CLI output and budget

`sniff check` prints a `sniff.verdict/v1` JSON verdict by default. Use `--format text`, `--format markdown`, or `--format prompt` for a human-readable summary or an agent-ready fix prompt. JSON can also be selected explicitly with `--format json`. Markdown is truncated to fit GitHub's check-summary limit.

On Linux and macOS, the run budget defaults to 10 minutes; `--max-minutes N` sets a different positive number of minutes. On expiry, Sniff terminates the engine process group, sweeps visible descendants, cleans up the snapshot, and returns `status: "budget_exceeded"` with any completed findings and exit code 2. A partial score is not a pass. Processes that deliberately leave the group by creating a new session or daemonizing can escape cleanup. On Windows, the default run remains unbounded and an explicit budget returns an unsupported-platform error.

Human-readable verdicts show only explicitly supported fields and replace runtime error and scanner-parse details with fixed guidance. Test titles are shown only when they match a unique, simply recognized literal in tracked source at the selected commit; ambiguous or unsupported syntax uses a file-only dynamic-name placeholder. Renderers given a JSON verdict without source provenance use the placeholder. Unknown fields remain in JSON only. Human-readable verdicts and all JSON string values mask common credential patterns; JSON string values retain diagnostic text but are capped at 2,000 Unicode code points. This masking is best effort: arbitrary secrets in source or diagnostics cannot be identified reliably, so review output before sharing it outside the project. Engine logs on stderr can contain other runtime data.

Library callers can set `presentation: true` on `runCheck` to verify source titles before passing its result to a renderer. This provenance is in-memory only and does not change the JSON verdict.

## Development

Requires Node 22.12+ and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
pnpm build   # compiles packages/cli and bundles the Action into dist/ (commit dist/)
pnpm lint    # biome + type check
pnpm test
```
