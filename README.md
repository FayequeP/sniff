# Sniff

Sniff is a test-integrity gate for pull requests: it runs real mutation testing (StrykerJS for TypeScript and JavaScript, mutmut for Python) on only the lines a change touches, compares runtime test censuses, and emits one versioned JSON verdict.

## Runtime test census

For changed, deleted, and renamed JavaScript, TypeScript, and Python test files, Sniff runs the affected Vitest, Jest, or pytest tests at the merge base and at the selected head. It compares test identities, outcomes, and observed assertion counts; removed tests, newly skipped or todo tests, focus, and fewer observed assertions fail the gate. Static findings are advisory unless they establish a direct matcher loosening on the same expression with sufficiently understood context. For Python, that requires an otherwise unchanged test and helper context, with a diff limited to ordinary Python modules. The Python proof trusts unchanged pytest plugins, conftest files, and installed packages as part of the runner. A plugin or conftest that changes test bindings in response to edited test source can therefore cause a false block. The proof checks literal `pytest_plugins` declarations in applicable `conftest.py` files, but can miss changed plugins loaded through test-module declarations, environment variables or options, dynamic or non-literal declarations, transitive registrations, or entry-point aliases; those cases can also cause false blocks. The optional `census` field in the verdict contains both sets of observations. A test title is part of its identity, and a renamed title is reported as a deletion. Files are paired across Git renames and unchanged test identities can also move between affected files; ambiguous duplicate-name moves are unverified instead of being guessed.

The census uses the project's installed runner and dependencies. If either run cannot be verified, the verdict includes a `census_unverified` warning and an error status; a failing head test is reported as `test_failed`. Runner scripts and configuration formats that cannot be preserved or isolated safely are unverified. Creating a working-tree snapshot does not change the live checkout, but test code can modify the snapshot or write outside it. Passing `--head` selects that commit instead of uncommitted edits. The census runs even with `--no-mutation`.

Assertion counts are runner observations, not a universal definition of an assertion: Jest counts its own matchers, Vitest instruments its `expect` chains, and pytest counts rewritten `assert` statements. Shared pytest fixture setup and teardown assertions are excluded from per-test counts, and Jest files with `beforeAll` hooks have unobservable counts to avoid charging shared setup to an arbitrary test. The verdict's `assertionContract` records these limits; a null count means unobservable, and assertion-loss findings require an observable, positive count on the base. If a previously observable positive count becomes unobservable, Sniff emits an advisory `assertion_count_unverified` finding without failing the gate. Detected unsupported assertion APIs, such as Node's `assert`, Chai's `assert` and `should`, power-assert, and pytest's `raises`, make the affected count unobservable without discarding test identity or outcome checks. If use cannot be attributed safely, other counts in the same file can also be unobservable; the runtime count check cannot detect a loss between two null counts. Unknown custom assertions are considered only by the static advisory layer and may still be missed. A change only to a helper or source file does not reliably select the unchanged tests that use it.

Some built-in Vitest matchers, including `toHaveBeenCalledWith` and `toMatchInlineSnapshot`, can also yield unobservable counts. The current adapters accept Vitest 5 and Jest 29–30; other major versions are unverified. Jest Circus before 29.4.1 does not supply reliable counts, so its counts are unobservable. pytest has no built-in focus modifier; Sniff recognizes active `pytest-only` and `pytest-autofocus` plugins, while other selection hooks may make the census unverified. pytest respects each revision's discovery configuration while limiting collection to affected files. Runs using xdist, asynchronous tests, or spawned threads or subprocesses are unverified. A changed runner configuration or `conftest.py`, or an affected file within pytest's discovery scope with no observed tests on either side, is unverified because it can affect unchanged tests outside the census scope.

## Development

Requires Node `^22.18.0` or `>=24.11.0` and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
pnpm build   # compiles packages/cli and bundles the Action into dist/ (commit dist/)
pnpm lint    # biome + type check
pnpm test
```
