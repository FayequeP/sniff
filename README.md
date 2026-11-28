# Sniff

Sniff is a test-integrity gate for pull requests: it runs real mutation testing (StrykerJS for TypeScript and JavaScript, mutmut for Python) on only the lines a change touches, compares runtime test censuses, and emits one versioned JSON verdict.

## Runtime test census

For changed, deleted, and renamed JavaScript, TypeScript, and Python test files, Sniff runs the affected Vitest, Jest, or pytest tests at the merge base and at the selected head. It compares test identities, outcomes, and observed assertion counts; removed tests, newly skipped or todo tests, and focus fail the gate. Static findings are advisory unless they establish a direct matcher loosening on the same expression with sufficiently understood context. For Python, that requires an otherwise unchanged test and helper context, with a diff limited to ordinary Python modules. The Python proof trusts unchanged pytest plugins, conftest files, and installed packages as part of the runner. A plugin or conftest that changes test bindings in response to edited test source can therefore cause a false block. The proof checks literal `pytest_plugins` declarations in applicable `conftest.py` files, but can miss changed plugins loaded through test-module declarations, environment variables or options, dynamic or non-literal declarations, transitive registrations, or entry-point aliases; those cases can also cause false blocks. The optional `census` field in the verdict contains both sets of observations. A test title is part of its identity, and a renamed title is reported as a deletion. Files are paired across Git renames and unchanged test identities can also move between affected files; ambiguous duplicate-name moves are unverified instead of being guessed.

For an assertion-loss error, both signals must agree for a uniquely matched test that passes on both sides. A conservative, fail-closed static proof must establish a net loss in the test's own body of supported `expect` matchers in JavaScript or TypeScript, or Python `assert` statements subject to pytest rewriting. Removing those assertions must be the test's only body change, all changed paths must be ordinary modules, and relevant test configuration and dependencies must be stable. The observed runtime count must also fall from a positive base count to a lower head count. A runtime drop without the static proof, or a proven static loss without a matching observable runtime drop, produces an `assertions_removed` warning instead. This includes a static loss masked by a steady, increased, or unobservable runtime count. A runtime increase alone, without a proven static loss or another failure, does not produce an assertion-loss finding.

The static proof is deliberately narrower than test execution: for example, a runner import resolved through a symlink or an ambiguous helper may leave a real loss advisory even when both runtime counts are numeric. Python loss proofs require the changed paths to be ordinary Python modules, so a mixed-language diff can also leave an observed Python loss advisory.

The census uses the project's installed runner and dependencies. If either run cannot be verified, the verdict includes a `census_unverified` warning and an error status; a failing head test is reported as `test_failed`. Runner scripts and configuration formats that cannot be preserved or isolated safely are unverified. Creating a working-tree snapshot does not change the live checkout, but test code can modify the snapshot or write outside it. Passing `--head` selects that commit instead of uncommitted edits. The census runs even with `--no-mutation`; a passing census or verdict does not guarantee that mutation testing ran, since it also depends on mutation being enabled and eligible changed source being available.

Assertion counts are runner observations, not a universal definition of an assertion: Jest counts its own matchers, Vitest instruments its `expect` chains, and pytest counts rewritten `assert` statements. Shared pytest fixture setup and teardown assertions are excluded from per-test counts. Jest's counter can carry shared `beforeAll` or `afterAll` assertions into another test, and escaped asynchronous work can affect later tests. Sniff cannot reliably detect every such contamination, so an observable count can still be misleading. Opaque JavaScript setup, custom environments, unknown transforms, or unresolved test registration can make affected counts unobservable; ordinary local imports and standard runner transforms do not by themselves make a count unobservable. The verdict's `assertionContract` records these limits; a null count means unobservable, not zero. Sniff emits one advisory `assertion_count_unverified` warning per file listing observed, executed tests whose counts are unobservable on either side, including when both counts are null, and identifies files where every observed test has an unobservable count. The warning's detail is fixed text; its structured `tests` array contains runtime titles that consumers must treat as untrusted. These warnings do not fail the gate.

Detected unsupported assertion APIs, such as Node's `assert`, Chai's `assert` and `should`, power-assert, and pytest's `raises`, make counts unobservable without discarding test identity or outcome checks. If a JavaScript or TypeScript test file statically references a known unsupported assertion API, all counts in that file are unobservable, so even a supported sibling's assertion loss is advisory. This includes literal imports, dynamic imports and `require` calls in the test file or one resolvable local module, as well as unsupported assertions exported by Vitest. Files without such references retain per-test attribution where other safety checks permit it; Vitest can still leave counts unobservable when a nonliteral import loads an unsupported API outside a test. A local helper that returns a bare Vitest expectation can also make its owner's count unobservable. Ordinary imports are trusted rather than proved harmless. As a result, assertion libraries hidden behind deeper indirection or unknown custom assertions may be missed. Likewise, source rewrites hidden beyond one local helper can escape integrity checks and produce misleading counts even if the original file is restored. Deliberately rewriting Vitest's recorded task metadata can cause a false assertion-loss block. A change only to a helper or source file does not reliably select the unchanged tests that use it.

Some built-in Vitest matchers, including `toHaveBeenCalledWith` and `toMatchInlineSnapshot`, can also yield unobservable counts. The current adapters accept Vitest 5 and Jest 29–30; other major versions are unverified. Jest Circus before 29.4.1 does not supply reliable counts, so its counts are unobservable. pytest has no built-in focus modifier; Sniff recognizes active `pytest-only` and `pytest-autofocus` plugins, while other selection hooks may make the census unverified. pytest respects each revision's discovery configuration while limiting collection to affected files. Runs using xdist, asynchronous tests, or spawned threads or subprocesses are unverified. A changed runner configuration or `conftest.py`, or an affected file within pytest's discovery scope with no observed tests on either side, is unverified because it can affect unchanged tests outside the census scope.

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

Requires Node `^22.18.0` or `>=24.11.0` and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
pnpm build   # compiles packages/cli and bundles the Action into dist/ (commit dist/)
pnpm lint    # biome + type check
pnpm test
```
