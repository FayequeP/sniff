# Sniff

Sniff is a test-integrity gate for pull requests: it runs real mutation testing (StrykerJS for TypeScript and JavaScript, mutmut for Python) on only the lines a change touches, statically flags deleted, skipped, or weakened tests, and emits one versioned JSON verdict plus a fix prompt, which a GitHub Action posts as a check run and an MCP server and stop hook hand back to coding agents.

For MCP and Stop hook setup in Claude Code or Codex, see [Using Sniff with coding agents](docs/agents.md).

## CLI output and budget

`sniff check` prints a `sniff.verdict/v1` JSON verdict by default. Use `--format text`, `--format markdown`, or `--format prompt` for a human-readable summary or an agent-ready fix prompt. JSON can also be selected explicitly with `--format json`. Markdown is truncated to fit GitHub's check-summary limit.

Error verdicts contain fixed guidance rather than engine diagnostics. The CLI writes detailed diagnostics to stderr for local inspection, with best-effort masking of common secrets and environment values; test output can still contain sensitive values, so review diagnostics before sharing them.

On Linux and macOS, the run budget defaults to 10 minutes; `--max-minutes N` sets a different positive number of minutes. On expiry, Sniff terminates the engine process group, sweeps visible descendants, cleans up the snapshot, and returns `status: "budget_exceeded"` with any completed findings and exit code 2. A partial score is not a pass. Processes that deliberately leave the group by creating a new session or daemonizing can escape cleanup. On Windows, the default run remains unbounded and an explicit budget returns an unsupported-platform error.

Human-readable verdicts show only explicitly supported fields and replace runtime error and scanner-parse details with fixed guidance. Test titles are shown only when they match a unique, simply recognized literal in tracked source at the selected commit; ambiguous or unsupported syntax uses a file-only dynamic-name placeholder. Renderers given a JSON verdict without source provenance use the placeholder. Unknown fields remain in JSON only. Human-readable verdicts and all JSON string values mask common credential patterns; other JSON strings retain their content but are capped at 2,000 Unicode code points. This masking is best effort: arbitrary secrets in source or diagnostics cannot be identified reliably, so review output before sharing it outside the project. Engine logs on stderr can contain other runtime data.

Library callers can set `presentation: true` on `runCheck` to verify source titles before passing its result to a renderer. This provenance is in-memory only and does not change the JSON verdict.

## Vitest mutation runs

When the selected Stryker runner is Vitest, Sniff requires `@stryker-mutator/vitest-runner` 10.1.0 or newer and defaults Stryker's `vitest.pool` to `forks`. Install matching versions of `@stryker-mutator/core` and `@stryker-mutator/vitest-runner` if the runner is older or its installed version cannot be identified.

Sniff checks the runner package resolved from the selected project. If a custom Stryker `plugins` entry loads a runner from a different location, make sure that runner is also 10.1.0 or newer and matches the project's installed version; an incompatible plugin can instead cause a generic Stryker configuration failure.

Stryker's pool setting overrides the normal Vitest `test.pool`, so a project that normally uses `threads` will still use `forks` for mutation testing unless its Stryker config explicitly selects a pool. To use threads in both, for example, set `"vitest": { "pool": "threads" }` in the Stryker config as well. Sniff preserves an explicit Stryker pool; choosing a different pool can cause the mutation run and normal suite to execute differently. Matching pools does not guarantee identical test selection or execution in every Vitest project. When Sniff supplies the default, the CLI reports it on stderr. The Action suppresses engine stderr, so this notice does not appear in the Action log or check summary.

## GitHub Action

The Action runs the packaged CLI against the pull request's head and base commits. Install the project's test dependencies and mutation engine before invoking it; Sniff does not install them. The following example uses the Namespace runner configured for this repository. Replace the runner and Action ref with those available to your project; a `v1` release tag has not yet been published.

```yaml
on: pull_request

permissions:
  contents: read
  checks: write

jobs:
  sniff:
    runs-on: namespace-profile-sniff-linux
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          ref: ${{ github.event.pull_request.head.sha }}
          fetch-depth: 0
          persist-credentials: false
      - run: npm ci
      - uses: FayequeP/sniff@<pinned-ref>
        id: sniff
        with:
          threshold: "0.8"
```

For Python, install the project's dependencies and `mutmut==3.8.*` in the Python environment instead. Use `working-directory` for one package in a monorepo; run the Action separately for each package. The optional `base` input overrides the PR base and is required outside a PR. The other inputs are `fail-on-weakening` (default `true`), `mode` (`gate` or `advisory`), `max-minutes` (default `10`), `concurrency` (an optional positive integer applied to both engines), and `token` (default `${{ github.token }}`).

The Action creates a **Sniff** check on the PR head. A passing verdict succeeds, a skipped verdict is neutral, and a failure fails the check and step. Advisory mode makes an ordinary failure neutral; errors and budget expiry still fail. The outputs are `status`, `kill-rate` (empty when unavailable), `verdict-path` (the complete masked JSON in the runner's temporary directory), and `check-run-id`. Upload the verdict file during the same job if it is needed afterward.

Fork pull requests normally have a read-only job token, so the Action falls back to the job summary and workflow annotations if GitHub denies check creation. In that case `check-run-id` is empty and the job result is the gate; workflow annotations are limited to ten warnings and ten errors. Check-run annotations are limited to 200. Findings whose location exists only in the base, including deleted tests, remain in the summary rather than being attached to a misleading head line.

Sniff executes the checked-out project's test and mutation tooling. Do not run it on untrusted PR code with privileged credentials or use `pull_request_target`; the Action rejects that event. The Action removes its token from the CLI subprocess environment and suppresses raw engine logs, but masking remains best effort and arbitrary project code can still access other credentials made available to the job.

## Development

Requires Node 22.12+ and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
pnpm build   # compiles packages/cli and bundles the Action into dist/ (commit dist/)
pnpm lint    # biome + type check
pnpm test
```
