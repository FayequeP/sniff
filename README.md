# Sniff

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/wordmark-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/brand/wordmark-light.svg">
  <img alt="Sniff" src="assets/brand/wordmark-light.svg" width="258">
</picture>

Sniff is a test-integrity gate for TypeScript, JavaScript, and Python changes. It runs real mutation testing with StrykerJS or mutmut on eligible changed code, compares runtime test censuses, and emits a standard, versioned JSON verdict for the CLI, GitHub Action, and coding agents.

## Quick start

Run Sniff in the project you want to check. You need Git on `PATH` and history containing the base and head, the project's test runner and dependencies, and Node `^22.18.0 || >=24.11.0` (Node 22.18 or later in the 22.x line, or 24.11 and later; Node 23 and 24.0–24.10 are excluded). Test runs also need Git worktree support and writable Git metadata and temporary space. The project must already have a working test suite. Sniff runs that suite and its mutation engine; it does not install either for you.

For a runnable comparison, see the [examples](examples/README.md) and the guide [What happened to this skipped test?](docs/guides/what-happened-to-this-skipped-test.md).

Run only trusted project code, with disposable test data and services rather than production credentials or resources. Tests and mutated code can have side effects outside the checkout; a snapshot is not a security sandbox. If tests share resources and cannot safely run in parallel, set `--concurrency 1` for mutation workers and configure the test runner appropriately, or isolate those resources.

For example, in an npm project already using Vitest, install matching Stryker packages as development dependencies:

```sh
npm install --save-dev @stryker-mutator/core@10.1.1 @stryker-mutator/vitest-runner@10.1.1
```

For Jest, install `@stryker-mutator/core` and the matching `@stryker-mutator/jest-runner` instead; for Mocha, use the matching `@stryker-mutator/mocha-runner`. Configure Stryker for your project's runner if necessary. The Vitest runner must be at least 10.1.0 and match the core version; see [Vitest mutation runs](#vitest-mutation-runs) for pool and plugin caveats. The runtime census supports Vitest 4 and 5 and Jest 29–30, not every version or configuration. Sniff 1.1 adds the limited Mocha 10 and 11 support described in [Mocha census and mutation runs](#mocha-census-and-mutation-runs).

For a Python project, activate the project's Python environment (Python 3.10 or newer for the scanner and mutmut 3.8), install its test dependencies and pytest, then install the supported mutmut version into that same environment. The pytest census requires Python 3.8 or newer and supports pytest 7.2 through 9.x on Python versions supported by the chosen pytest release. pytest 7.3.2 and later 7.3.x releases are unverified when `testpaths` is configured because an upstream regression can load unrelated `conftest.py` files. CI covers 7.2.1, 7.4.4, 8.4.2, and 9.2.0 and checks the 7.3.2 safeguard on Python 3.11.

```sh
python3 -m pip install "mutmut==3.8.*" "pytest>=7.2,!=7.3.2,<10"
```

Ensure `python3` resolves to that environment and configure mutmut's source and test selection for the project where needed. On Python 3.10, install `tomli` in that environment: the isolated Python scanner cannot use a user-site-only installation. mutmut 3.8 requires a POSIX environment; use Linux or macOS, or Linux under WSL. Sniff selects touched functions and reports unsupported or unmappable changed lines as skipped; not every Python line can be mutated.

Run the published CLI from the project directory with an available base ref (replace `origin/main` if needed):

```sh
npx -y @sniffci/cli@1.1.1 check --base origin/main
```

This checks the working tree, including uncommitted changes, against the merge base and prints JSON. Use `--head <ref>` to check a committed head instead. Run `git fetch` first if the chosen base is not available locally. The [local build smoke test](docs/agents.md#local-build-smoke-test) uses a checkout instead of the registry.

### Bun package manager

Bun can install dependencies for a Node-hosted Sniff project using a supported Vitest or Jest runner. For example, in a project already using Vitest:

```sh
bun add --dev @sniffci/cli@1.1.1 @stryker-mutator/core@10.1.1 @stryker-mutator/vitest-runner@10.1.1
node ./node_modules/@sniffci/cli/dist/main.js check --base origin/main
```

Commit the project's `bun.lock` or legacy `bun.lockb` and check that it exists before a frozen install in CI; a frozen install alone does not reliably reject a missing lockfile:

```sh
(test -f bun.lock || test -f bun.lockb) && bun install --frozen-lockfile
```

Bun runs the project's install lifecycle scripts, so only install trusted project code without exposing sensitive credentials. Node must meet Sniff's version requirement above and the selected runner's own requirements. Do not force Sniff to run under Bun with `bun --bun`, `bunx --bun`, or Bun's `run.bun` setting: the Bun-hosted CLI is unsupported. Native `bun:test` is also unsupported; use a supported Vitest or Jest suite, not `bun test`. A skipped or otherwise successful result does not establish coverage for an unsupported runner.

### Rust

Rust support is new after 1.1.1: `@sniffci/cli@1.1.1` and the Action pinned by it do not include it yet. A Rust package needs a committed `Cargo.lock`, cargo-nextest 0.9.143 or later in 0.9.x for the census, and cargo-mutants 27.x for mutation testing, on Linux or macOS:

```sh
cargo install --locked cargo-nextest@0.9.152
cargo install --locked cargo-mutants@27.1.0
```

- **Test files:** `tests/**/*.rs`, `tests.rs` and `*_test.rs`/`*_tests.rs`, plus source files with inline `#[cfg(test)]` or `#[test]` tests.
- **Census:** `cargo nextest list --message-format json` for identities and a JUnit run for outcomes, at the merge base and the head; removed tests and newly ignored tests fail the gate.
- **Refused nextest settings:** A repository `.config/nextest.toml` that defines a `sniff` profile, sets `default-filter`, `retries`, `flaky-result`, `junit`, `overrides` or `scripts` on the default profile, defines scripts, sets the store directory, or cannot be parsed makes the census unverified; `NEXTEST_*` variables are ignored.
- **Assertion counts:** not observed. Rust census entries report `assertions: null`, and removed or loosened assertions are always advisory warnings.
- **Doc tests:** Not run (nextest does not run them); a change to a doc test is a `census_unverified` warning.
- **Mutation:** cargo-mutants with `--in-diff` on the changed lines and `--test-tool nextest`; a missing or unsupported version is `engine_missing`, and a failing unmutated baseline is `engine_failed`.
- **Static findings:** Removed assertions, loosened assertions, `#[ignore]`, deleted tests and changed test configuration are warnings only.
- **Tamper guard:** Changes to `.cargo/mutants.toml` are advisory.

The verdict's optional `framework` field names the test framework; Rust verdicts omit `runner`. `sniff init` detects `Cargo.toml` with a `Cargo.lock`, adds a pinned `dtolnay/rust-toolchain` step and a `taiki-e/install-action` step that installs the pinned cargo-nextest and cargo-mutants versions with checksum verification, and never installs Rust tools locally.

### Set up a project with `sniff init`

`sniff init` is new in 1.1.0. Run it from the package you want to check. It detects the Git root, the package and its lockfile, the package manager, the test runner, the Node range and, for pytest, the active Python environment. It shows what it will change and asks before it does anything:

- For Vitest, Jest, or Mocha it installs exact `@stryker-mutator/core@10.1.1` and the matching runner as development dependencies through the project's package manager. For pytest it installs `mutmut==3.8.1` into the verified active virtualenv or conda environment. It never installs globally, never creates a virtual environment, and never upgrades an existing engine.
- It writes `.github/workflows/sniff.yml` (read-only analysis) and `.github/workflows/sniff-comment.yml` (the trusted sticky-comment publisher). Both pin the Action to a reviewed full commit SHA and run on `ubuntu-latest`; use `--runs-on <label>` for another runner. `--deletions separate` sets `deletions: separate` on the Sniff step and adds the **Sniff deletion evidence** and **Sniff test deletions** jobs from [Accepting honest test deletions](docs/deletion-override.md); install both rulesets described there before you merge that workflow, or test deletions stop blocking. In separate mode the blocking result for eligible test deletions moves from **Sniff analysis** to **Sniff test deletions**. Unless all three checks are required and changes to `.github/workflows` need a required code-owner review, a pull request that switches from `inline` to `separate` can get eligible deletions merged. For workflows written by `sniff init`, the gate-tamper guard reports that switch only as an advisory incomplete-coverage notice, not as weakening. Before switching, require all three checks and protect `.github/workflows` with a required code-owner review. The default, `--deletions inline`, keeps deletions in the analysis check. It never overwrites an existing file that differs, and it never edits tests, source, unrelated manifests, or branch protection.
- After a successful setup it runs one `sniff check` against `origin/HEAD` or `--base <ref>`. A clean tree can be `skipped`; that is not a mutation result.

A package with both JavaScript tests and pytest needs both engines, because the pinned check sends changed sources to both; init asks before setting up both, or stops and asks for `--runner all`. When a choice is ambiguous, such as conflicting lockfiles, init asks, or stops and names the flag to pass: `--workspace`, `--runner`, `--package-manager`, `--python`, `--python-install`, `--base`, `--runs-on` (a Linux or macOS runner label), and `--deletions`. Init asks before it runs the project's Python interpreter or package-manager shim to inspect the environment, and before any edit; `--yes` accepts only unambiguous choices, and without a terminal init stops with instructions. If an install or write fails partway, init lists the completed steps and the files to check, and it never replaces a workflow that appeared after the preview. Rerunning it on an unchanged project changes nothing; add `--check` to run the check again. Yarn Plug'n'Play, native `bun:test`, and runner setups that Sniff cannot tell apart are reported as unsupported instead of guessed.

The pinned Action runs project tests on its own Node 24, so init refuses a project whose Node range excludes it. For pytest, the generated workflow installs the project's test dependencies (from a single `requirements-dev.txt`, `requirements-test.txt` or `requirements.txt`, or from `--python-install "<command>"`) and mutmut into one prepared virtual environment on `PATH`. It fails the job if a project `.venv` would replace that environment. For uv or Poetry projects, init prints the exact `uv add --dev mutmut==3.8.1` or `poetry add --group dev mutmut==3.8.1` command for you to run instead of using pip.

### CLI options and exit codes

| Option                                    | Meaning                                                                                                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--base <ref>`                            | Compare against the merge base with this ref; default `origin/HEAD`.                                                                                                      |
| `--head <ref>`                            | Check this commit instead of the working tree.                                                                                                                            |
| `--threshold <0-1>`                       | Minimum kill rate, default `0.8`.                                                                                                                                         |
| `--no-mutation`                           | Skip mutation testing; the runtime census and weakening checks still run.                                                                                                 |
| `--fail-on-weakening <true\|false>`       | Fail on error-severity weakening findings; default `true`.                                                                                                                |
| `--max-minutes <minutes>`                 | Positive run budget; default 10 minutes on Linux and macOS.                                                                                                               |
| `--concurrency <positive integer>`        | Limit engine workers; otherwise leave engine concurrency unchanged.                                                                                                       |
| `--equivalence <auto\|native\|off>`       | How the JavaScript census proves it matches the project's test script; default `off`.                                                                                     |
| `--witness-diagnostics <dir>`             | Keep each witnessed command's output, witness reports and guard changes in a new run directory under `<dir>` (also `SNIFF_WITNESS_DIAGNOSTICS`); see Runtime test census. |
| `--format <json\|text\|markdown\|prompt>` | Output format; default `json`.                                                                                                                                            |

`sniff check` exits 0 for `pass` or `skipped`, 1 for `fail`, and 2 for `error`, `budget_exceeded`, or invalid usage. `sniff --version` prints the CLI version. Budget and Windows limitations are described below.

## Verdict JSON v1

The default output has `schema: "sniff.verdict/v1"`. The checked-in [JSON Schema](schema/verdict.v1.json) uses JSON Schema draft 2020-12. The published 1.0.0 schema is available at <https://raw.githubusercontent.com/FayequeP/sniff/v1.0.0/schema/verdict.v1.json>. A later changed schema needs a new immutable release URL.

The required top-level fields are `schema`, `tool` (name, version, and engine versions), `base`, `head`, `status`, `threshold`, `score`, `mutants`, `weakening`, `skipped`, `error`, and `durationMs`; `census` is optional. `base` and `head` can be null when a run cannot resolve them, and `error` is null when there is no error. The schema defines the field types and allowed values.

`status` is `pass`, `fail`, `skipped`, `error`, or `budget_exceeded`. `score` contains `killed`, `survived`, `noCoverage`, `excluded`, and `killRate`: the rate is `killed / (killed + survived + noCoverage)`, or null when there are no scored mutants; excluded mutants do not enter the denominator. `mutants` describes surviving or uncovered mutants, `weakening` holds findings with severity, and `skipped` records work Sniff could not assess, including changed test files that the project's test runner does not collect. A passing verdict can have a null kill rate, so inspect the score and skipped entries rather than assuming mutation testing ran.

## Runtime test census

For changed, deleted, and renamed JavaScript, TypeScript, and Python test files, Sniff runs the affected Vitest, Jest, Mocha, or pytest tests at the merge base and at the selected head. It compares test identities, outcomes, and observed assertion counts; removed tests, newly skipped or todo tests, and focus fail the gate. Static findings are advisory. In 1.1, when Sniff reports a matcher loosening such as `assert x == 3` to `assert x` or `toBe(1)` to `toBeDefined()`, the `assertion_loosened` finding is a warning and never fails the gate, because a passing assertion and an unchanged context do not prove that the new check accepts strictly more values. Constant expressions such as `assert 2 + 2` are not reported as loosenings. Sniff 1.1.1 also warns, under the same rule, about five potential loosenings of an assertion on the same subject expression. They are inferred from assertion syntax alone, so a warning is a prompt to review the change, not proof that the new check accepts more values: `toContain` compares objects by identity, pytest's effective tolerance can be unchanged when the expected value is zero or an absolute tolerance dominates, and a handler can still fail the test. An exact equality can become a membership or containment check that the old expected literal still satisfies: `assert x == [1, 2]` → `assert 1 in x`, `assertEqual(name, "cart")` → `assertIn("car", name)`, `toEqual([1, 2])` → `toContain(1)`, `expect.arrayContaining([1])` or Chai's `include`, `toBe("3 items")` → `toMatch("items")`, `toEqual({ a, b })` → `toMatchObject({ a })`, or `x == "ok"` → `x in ("ok", "pending")`. An exact count can become a lower bound or non-empty check (`assert len(x) == 3` → `assert len(x) > 0` or `assert x`, `toHaveLength(3)` → `.length` `toBeGreaterThan(0)` or `.not.toHaveLength(0)`, `toHaveBeenCalledTimes(2)` → `toHaveBeenCalled()`, Chai `lengthOf` → `isNotEmpty`). An exact number can become a range that still admits the old value (`==` → `>=`, `>` or `!=`). An approximate equality's stated tolerance can grow (`pytest.approx` `rel` or `abs`, `assertAlmostEqual` `places` or `delta`, `toBeCloseTo` digits, Chai `closeTo`). Or an assertion can move into a `try` whose `except`/`catch` may swallow the failure because it does not re-raise. These new patterns do not report equal-strength rewrites: `toEqual` → `toStrictEqual`, singleton membership such as `x in (3,)`, a bound pair that still pins the value, an upper bound on a length, and regular-expression matches (Sniff would have to run the pattern). Neither are an exact check that stays, a weaker check that already existed, or containment that names a different subject or content the old value didn't have. Non-finite numeric literals such as `1e400` are ignored, and in Python so are integers beyond 2⁵³. An existing matcher finding on the same test can still appear. In JavaScript and TypeScript, Sniff also adds one advisory `assertion_loosened` warning, starting "Correlated weak signals", when a test has two of these possible loosenings on different local subjects (rule C1), or one beside a deleted, skipped or todo test in the same file (rule C3). It counts only isolated loosenings: the subject is a variable declared once in the test body by a plain declaration and never reassigned, and neither it nor anything its value is built from is used anywhere else in the test, in any hook, or in a same-file function those call. Apart from those declarations and the loosened assertion, the test and its hooks call nothing except `expect` or `assert` chains and same-file functions. The warning names every signal and never fails the check. A static assertion-count loss blocks only when the run observes the lower count. In JavaScript and TypeScript, a pure removal of assertion statements from a test that passed on both sides blocks for sign-off under the removal rule below. For Python, that assertion-loss proof requires an otherwise unchanged test and helper context, with a diff limited to ordinary Python modules. The Python proof trusts unchanged pytest plugins, conftest files, and installed packages as part of the runner. A plugin or conftest that changes test bindings in response to edited test source can therefore cause a false block. The proof checks literal `pytest_plugins` declarations in applicable `conftest.py` files, but can miss changed plugins loaded through test-module declarations, environment variables or options, dynamic or non-literal declarations, transitive registrations, or entry-point aliases; those cases can also cause false blocks. The optional `census` field in the verdict contains both sets of observations. A test title is part of its identity, and a renamed title is reported as a deletion. Files are paired across Git renames and unchanged test identities can also move between affected files; ambiguous duplicate-name moves are unverified instead of being guessed.

For JavaScript, Sniff runs the selected runner under its own modeled environment. When the project's `test` script invokes Vitest, Jest or Mocha directly, with the configuration options it passes and only `&&` steps after the runner, the census trusts that run as is (a bare runner script). Without a `test` script, Jest and Vitest keep their existing fallback: Sniff runs the runner it detects from the project's configuration and dependencies. Mocha still needs a `mocha` invocation in its test script. For a bare runner script a package manager can still change the environment: npm's `omit=dev` sets `NODE_ENV=production`, and a package.json `config` field or an `.npmrc` `node-options` reaches the tests natively. Sniff doesn't model those settings, so a census result for a bare script describes the runner under Sniff's environment, not the project's `npm test`.

By default (`--equivalence off`) Sniff trusts only bare runner scripts, and any other Vitest, Jest or Mocha test script leaves the census unverified. **Witnessed compare** is opt-in: `--equivalence auto` applies it to those other scripts, and `--equivalence native` applies it to bare runner scripts too. It covers steps before the runner, `pretest` and `posttest` scripts, `npm run`/`pnpm`/`yarn` script aliases (a word on the pnpm 9–11, Yarn 1 or Yarn 4 built-in command list is refused even when a script has that name, except `test`, `start` and an explicit `run`; a `pnpm <bin>` or `yarn <bin>` shorthand counts only when the word isn't a built-in or a script in the package and is installed in `node_modules/.bin`, and, for Yarn, the project is pinned to Yarn 1 by `packageManager` or a v1 `yarn.lock` with no `.yarnrc.yml`, no Yarn 2+ `yarn.lock` and no other `packageManager`, since Yarn 2 and later resolve binaries from their install state; this Yarn 1 check reads the project's files and is a heuristic, not proof of which Yarn runs the script; otherwise it's refused, so use `exec`), `npx` and `bunx` with only their single-token options before the command, `npm exec -- <command>` with only `--yes`, `-y` or `--no` before the `--`, `pnpm exec` and `yarn exec` (not `pnpx` or `pnpm`/`yarn dlx`, which download the runner), `run-s`/`run-p`/`npm-run-all` and pnpm `/regex/` script selections, `cross-env` and leading `VAR=value` assignments, the `c8` and `nyc` coverage wrappers (Sniff finds the wrapped command as each tool's option parser does), and Mocha's `--require`. Mocha's own option loader reads the script's unchanged arguments, and only `--require` modules given on the command line are left out; one from a Mocha configuration file is still refused. Sniff's census doesn't load a `--require` module, so the witness decides: a mismatch is unverified and names the module, and a match shows only that the selected files, full titles and statuses agree, not that the census loaded the module or ran the same hooks and assertions. Sniff resolves the script to its one runner invocation and censuses that invocation as usual. Then, at base and at head, it runs the project's own test script through its package manager (`npm test`, `pnpm test`, `yarn test` or `bun run test`), with a small `NODE_OPTIONS` preload that adds the runner's JSON reporter to every Vitest 5, Jest 29/30 or Mocha 9.1–11 process the script starts. The census accepts Vitest 4 and 5 (Vitest 3 stays unverified), and the witness reads Vitest 3–5 reports, so a witnessed Vitest 4 or 5 project can verify. Before a Yarn run, Sniff asks the same `yarn` for its version and, for Yarn 2 and later, `yarn config get nodeLinker` in the same directory and environment; only `node-modules` is run, and any other or undetermined linker, or a Yarn 1 Plug'n'Play install, is unverified. The census counts as verified only when all of these hold:

- every censused test file was reported exactly once under the project's command;
- the tests with each title path have the same statuses there. When both sides report a line for every test with that title, the lines must match too; otherwise only the statuses are compared. Repeated titles that can't be paired that way are unverified. Mocha reports no lines, its identity is the file plus the space-joined full title, not a unique suite path, and a Mocha test that was retried is unverified;
- for Jest, passing-assertion counts match wherever both sides report one;
- the command failed only if a test failed;
- the checkout's Git status and a walk of `node_modules` entry metadata (name, size, modification time and inode, to depth 4 and at most 100,000 entries) are unchanged after each run. This detects some writes; it doesn't prevent or undo them, and it misses in-place edits deeper in the tree. Sniff doesn't start the project's command when it can't take this fingerprint.

`--witness-diagnostics <dir>` keeps, for each witnessed command, its full output, the runner reports and start and exit records Sniff expects (regular files, each up to 16 MiB; anything else in the witness directory is dropped), the result reason, and any entries the guard saw change. The logs are unredacted and can contain test output and secrets. Sniff writes them to a new `run-*` directory created owner-only (mode 0700, files 0600; on Windows they inherit the destination's ACL instead). It refuses a destination inside the checkout or a Sniff snapshot with one warning, because its own files would change what the guard sees; the verdict is unaffected either way.

For pnpm, Sniff turns off `verifyDepsBeforeRun` for the witnessed command: pnpm 11 otherwise sees the snapshot as installed for another path and reinstalls dependencies before the script, while the census and the witness should both run on the installed dependencies.

Anything else is unverified, with a specific reason. This includes a package-manager setting that replaces `NODE_OPTIONS` (such as `.npmrc` `node-options`), npm's `omit=dev` setting `NODE_ENV=production`, a lifecycle variable a test reads, a wrapper that resets the environment, and a runner Sniff can't see (nx, vite-plus, or a runner started through its API).

Witnessed compare runs the full package script, lifecycle steps included, once per witnessed runner group on each side. Each run gets a quarter of the remaining budget; when that slice runs out, the census is unverified, while an expired overall budget still ends the check as `budget_exceeded`. An unverified census ends the check as a `census_unverified` error. Two gaps remain: a test that takes a different path with the same status (Vitest and Mocha report no assertion counts), and a second, invisible runner process that runs the same file and passes. The project's code runs inside the witnessed processes and could forge their reports, as it could the census; the claim covers honest mistakes, not hostile code. It also doesn't show that the whole package command would succeed.

For pytest, when the Python path or a setuptools editable finder (as flat-layout editable installs use) points into the original checkout, Sniff puts a small `sitecustomize` bootstrap first on each child's `PYTHONPATH`. The bootstrap rewrites the child's path to the snapshot in place, keeping the parent's import order, and then runs the project's own `sitecustomize`. It records any code the child loads from the original checkout as it happens, so a child that exits early still leaves a record. The census stays verified only if every subprocess, including grandchildren, is the census Python, reports that the bootstrap ran, and reaches the census's exit callback with no recorded census fault. Reaching that callback shows only that the child got that far with its census records intact; it doesn't show that the process exited, and cleanup the child registered earlier can still run afterwards. A child that exits through `os._exit`, is killed by a signal, or hasn't reached the callback when pytest finishes therefore leaves the census unverified. When census code itself fails while recording evidence, the caller's result is unchanged and the census is unverified with that reason. A child that imports code from the original checkout, runs with `-I`, `-E` or `-S`, gets a replaced environment, is a shell or another program, or is started through `os.system`, `fork`, `exec` or `multiprocessing` makes the census unverified with that reason. On Windows, the census can't confirm the child's interpreter, so these runs stay unverified. This is cooperative evidence for supported CPython and setuptools imports, not universal provenance: the bootstrap sees the imports and process launches Python reports to it, and a loader or program that bypasses those hooks is outside what it can prove.

Two rules report removed assertions. Both require a uniquely matched test that passed at the merge base and at the head, and a census that completed on both sides. Both report an `assertions_removed` error that needs sign-off. Like a newly skipped test, that error stays in **Sniff analysis** with either `deletions` setting, and there's no deletion-bypass route: you clear it by restoring the assertion or by a maintainer override of the required check. The removal rule's finding names the test and each removed line. Each quoted line is cut at 120 characters, and a long list is cut short: the JSON verdict keeps up to 2,000 characters of a finding's detail and the text and Markdown summaries show up to 500, so a finding about many removed lines may not name all of them.

The removal rule covers Vitest, Jest and Mocha. It reports an `assertions_removed` error when all of these hold:

- Every path Git lists as changed between the base and the head, of any status and including binary files, submodules, symlinks and mode-only changes, is a test file the census collected that holds at least one qualifying removal at the same path on both sides. Any other path stops the rule for the whole pull request. That includes setup, hook and configuration files, `package.json`, lockfiles, snapshots, fixtures, source and documentation files, and test files without a qualifying removal. A renamed, moved or copied test file also stops the rule, even when its tests keep their names, because its imports and hooks may resolve differently at the new path.
- In each of those files, the syntax tree outside the changed test bodies is unchanged. Whitespace and comments are ignored, but an edit that changes how the code parses, such as a line break after `return`, is not. Imports, hooks, helpers, each-tables, test titles and callback parameters therefore stay as they were.
- Every changed test body is a pure removal: the base body with one or more top-level statements removed, the remaining statements and directives such as `"use strict"` unchanged and in order.
- The test callback is an ordinary or async function, not a generator or async generator, and its base body has no `return` or `throw` outside nested functions, so every top-level statement runs whenever the test passes.
- No removed statement is identical to a remaining one.
- Each removed statement is exactly one `expect` assertion call: `expect(…)`, optionally through `.not`, `.resolves` or `.rejects`, ending in a built-in matcher of the runner the census ran. For Jest that means one of the matchers both Jest 29 and Jest 30 ship, which excludes the aliases Jest 30 removed, such as `toBeCalled`. For Vitest it means one of the matchers both Vitest 4 and Vitest 5 ship. A name only the other runner ships doesn't qualify: `toBeTypeOf` in a Jest test is a custom matcher. A statement with `.resolves` or `.rejects` qualifies only when the whole call is the direct operand of `await`. Custom matchers don't qualify, and a removed statement that doesn't qualify stops the rule for that test.
- Removals of Node's `assert`, Chai's `assert` or Vitest's `assert` are advisory and never block, so Mocha tests don't block.
- `expect` is the runner's global, or a plain `import { expect } from "@jest/globals"` (Jest) or `import { expect } from "vitest"` (Vitest, when Sniff has verified that it resolves to the running Vitest), with no rename.
- Both versions of the test file are plainly analyzable:
  - Every reference to `expect` is a direct call `expect(…)`, optionally through `.not`, `.resolves` or `.rejects`, ending in a built-in matcher call, or a call to one of the read-only helpers `expect.any`, `expect.anything`, `expect.objectContaining`, `expect.arrayContaining`, `expect.stringContaining`, `expect.stringMatching`, `expect.closeTo` (also through `expect.not`), `expect.assertions` and `expect.hasAssertions`. Any other use refuses the rule, including an alias, a destructuring, another binding named `expect`, a property such as `expect.extend` or `expect.addEqualityTesters`, or an assignment.
  - Neither the test file nor a setup file contains a string or template literal equal to `expect`, `@jest/expect` or `@vitest/expect`, whatever syntax surrounds it, because those packages share the runner's matcher registry.
  - `@jest/globals` and `vitest` are reached only through named ES imports: a `require`, a dynamic import, a namespace or default import, or a renamed `expect` refuses the rule.
  - The identifiers `globalThis`, `global`, `window` and `self` don't appear at all.
  - No `mock`, `doMock`, `unstable_mockModule`, `spyOn`, `replaceProperty` or `stubGlobal` call names `@jest/globals`, `vitest`, `expect`, `@jest/expect`, `@vitest/expect` or `chai` as a string.
- Every runner configuration in the repository (`package.json` `jest` and `mocha` keys and test scripts, `jest.config.*`, `vitest.config.*`, `vite.config.*`, `vitest.workspace.*`, `.mocharc*`) is statically readable. A JavaScript or TypeScript configuration contains only imports, `require` declarations and a single literal `module.exports = {…}`, `export default {…}` or `defineConfig({…})` (or `defineProject`/`defineWorkspace`); any other write to `module.exports` or `exports` refuses the rule. Its `setupFiles` and `setupFilesAfterEnv` are literal paths to files in the repository, and each of those setup files is plainly analyzable by the rules above and imports nothing except `vitest` or `@jest/globals`. A preset other than `ts-jest` or one of its `ts-jest/presets/…` presets (which only set `transform` and `extensionsToTreatAsEsm`, and qualify only when every `package.json` that declares `ts-jest` uses a plain registry semver range, not `file:`, `link:`, `workspace:`, git, a URL, an alias or a dist-tag, and no package in the repository is named `ts-jest`), a `rootDir`/`root`/`dir` override, a spread, a computed key, a local import, a computed list, a package setup module, a Mocha `require`/`file`, or a runner script with `--require`, `--setup…` or `--config` refuses the rule.
- When the runtime counts are observable on both sides, they fall by exactly the number of removed assertion calls. When they fall by any other amount, the result is a warning that says the removal could not be confirmed.
- The two-signal rule below doesn't also hold for the test. When it does, its error is reported instead.

The error requires every changed file's removals to meet all of the conditions above. When any of them doesn't (a non-`expect` asserter, a file or setup that isn't plainly analyzable, or a configuration Sniff can't read statically), no removal in the pull request blocks, and Sniff reports the 1.x warning wherever the 1.x rule would have reported it, and nowhere else: "N assertion removed from a test that passed before and after … This is a warning and doesn't fail the check." That warning still requires that neither version of the test file visibly replaces an asserter through `expect.extend`, a spy, mock, stub, `Object.defineProperty`/`Object.assign` or a member assignment or deletion on `expect`, `assert` or their modules.

Unobservable counts don't prevent the error. Independent removals in several tests, in one file or several, each produce their own error. The removal rule has these limits:

- An assertion removed together with any other edit, whether to the same test, to the file outside the changed test bodies, or to any other file, is not covered by this rule and is handled by the two-signal rule below.
- The rule doesn't judge whether the removed check was redundant or could fail at run time. It still blocks when an unchanged hook, setup file or another assertion already checks the same thing; a maintainer can approve such a removal by overriding the required check.

For the two-signal rule, both signals must agree. A conservative, fail-closed static proof must establish a net loss in the test's own body of supported `expect` matchers in JavaScript or TypeScript, or Python `assert` statements subject to pytest rewriting. Removing those assertions must be the test's only body change, all changed paths must be ordinary modules, and relevant test configuration and dependencies must be stable. The observed runtime count must also fall from a positive base count to a lower head count. A runtime drop without the static proof, or a proven static loss without a matching observable runtime drop, produces an `assertions_removed` warning instead: the removal rule's warning when that rule applies, and an advisory warning otherwise. This includes a static loss masked by a steady, increased, or unobservable runtime count. A runtime increase alone, without a proven static loss or another failure, does not produce an assertion-loss finding.

The static proof is deliberately narrower than test execution: for example, a runner import resolved through a symlink or an ambiguous helper may leave a real loss advisory even when both runtime counts are numeric. Python loss proofs require the changed paths to be ordinary Python modules, so a mixed-language diff can also leave an observed Python loss advisory.

The census uses the project's installed runner and dependencies. If either run cannot be verified, the verdict includes a `census_unverified` warning and an error status; a failing head test is reported as `test_failed`. Runner scripts and configuration formats that cannot be preserved or isolated safely are unverified. Creating a working-tree snapshot does not change the live checkout, but test code can modify the snapshot or write outside it. Passing `--head` selects that commit instead of uncommitted edits.

Sniff reads census outcomes through its own observers: the Vitest Node API with project reporters disabled, its own Mocha reporter, a Jest Circus environment, and a pytest plugin. When Jest's report or pytest's final test report says a test passed but Sniff's observer saw it fail or raise, as a reporter or a conftest `pytest_runtest_makereport` hook that rewrites outcomes would cause, the census is unverified. After the check, Sniff also plants one must-pass and one must-fail control test per selected test directory (one per Mocha run) in a separate disposable snapshot, runs them with the same runner and project settings, and records whether they held in `census.calibration`. Calibration is shadow-only diagnostics: it never runs alongside real tests, never changes the status, findings, or exit code, and is skipped or cut short, with `held: null`, rather than spend budget the check needs. These checks show that the runner's report is consistent with what Sniff observed; they do not authenticate it. Test code shares the process with Sniff's observers, so code written to evade Sniff can still forge results.

The census runs even with `--no-mutation`; a passing census or verdict does not guarantee that mutation testing ran, since it also depends on mutation being enabled and eligible changed source being available.

Assertion counts are runner observations, not a universal definition of an assertion: Jest counts its own matchers, Vitest instruments its `expect` chains, and pytest counts rewritten `assert` statements. Shared pytest fixture setup and teardown assertions are excluded from per-test counts. Jest's counter can carry shared `beforeAll` or `afterAll` assertions into another test, and escaped asynchronous work can affect later tests. Sniff cannot reliably detect every such contamination, so an observable count can still be misleading. Opaque JavaScript setup, custom environments, unknown transforms, or unresolved test registration can make affected counts unobservable; ordinary local imports and standard runner transforms do not by themselves make a count unobservable. The verdict's `assertionContract` records these limits; a null count means unobservable, not zero. Sniff emits one advisory `assertion_count_unverified` warning per file listing observed, executed tests whose counts are unobservable on either side, including when both counts are null, and identifies files where every observed test has an unobservable count. The warning's detail is fixed text; its structured `tests` array contains runtime titles that consumers must treat as untrusted. These warnings do not fail the gate.

Detected unsupported assertion APIs, such as Node's `assert`, Chai's `assert` and `should`, power-assert, and pytest's `raises`, make counts unobservable without discarding test identity or outcome checks. If a JavaScript or TypeScript test file statically references a known unsupported assertion API, all counts in that file are unobservable, so even a supported sibling's assertion loss is advisory unless the removal rule above applies. This includes literal imports, dynamic imports and `require` calls in the test file or one resolvable local module, as well as unsupported assertions exported by Vitest. Files without such references retain per-test attribution where other safety checks permit it; Vitest can still leave counts unobservable when a nonliteral import loads an unsupported API outside a test. A local helper that returns a bare Vitest expectation can also make its owner's count unobservable. Ordinary imports are trusted rather than proved harmless. As a result, assertion libraries hidden behind deeper indirection or unknown custom assertions may be missed. Likewise, source rewrites hidden beyond one local helper can escape integrity checks and produce misleading counts even if the original file is restored. Deliberately rewriting Vitest's recorded task metadata can cause a false assertion-loss block. A change only to a helper or source file does not reliably select the unchanged tests that use it.

Some built-in Vitest matchers, including `toHaveBeenCalledWith` and `toMatchInlineSnapshot`, can also yield unobservable counts. The adapters accept Vitest 4 and 5, Jest 29–30, and the Mocha 10–11 configurations below; other major versions are unverified. On Vitest 4, Vite 6.4 or later is required, and configurations with `test.projects`, browser mode, a plugin `configureVitest` hook or `experimental.viteModuleRunner: false` are unverified. Vitest 4 starts project and injected servers before Sniff can confirm their caches stay isolated, and its native module runner has not been verified. Their discovery requires a physical `node_modules` installation, so Yarn Plug'n'Play-only layouts are unverified. Jest Circus before 29.4.1 does not supply reliable counts, so its counts are unobservable. pytest has no built-in focus modifier; Sniff recognizes active `pytest-only` and `pytest-autofocus` plugins, while other selection hooks may make the census unverified. pytest respects each revision's discovery configuration while limiting collection to affected files. Runs using xdist, asynchronous tests, or spawned threads or subprocesses are unverified. A changed runner configuration or `conftest.py`, or an affected file within pytest's discovery scope with no observed tests on either side, is unverified because it can affect unchanged tests outside the census scope.

### Mocha census and mutation runs

Sniff 1.1 supports serial Mocha 10 and 11 run by a direct `mocha` test script with no `pretest` or `posttest` script and no `MOCHA_OPTIONS`. Sniff asks the installed Mocha to resolve its own options and test files, so script arguments, a `.mocharc.json`, `.mocharc.jsonc`, `.mocharc.yaml` or `.mocharc.yml`, a `--config` naming one of those inside the repository, and the `mocha` property of `package.json` select the same files, in the same order, as the native run. The census records test identities and outcomes; assertion counts are always null, and assertion-only findings remain advisory unless the removal rule above applies.

Supported options:

- Selection: spec files, directories and quoted globs, `--recursive`, `--extension`, `--ignore`, `--sort`, `--file`.
- Run behavior, applied to the census run: `--ui` (built-in interfaces), `--timeout`, `--slow`, `--bail`, `--retries`, `--check-leaks`, `--global`, `--async-only`, `--forbid-only`, `--forbid-pending`, `--fail-zero`, `--exit`.
- Output only: `--reporter` (built-in reporters), `--reporter-option`, `--color`, `--diff`, `--inline-diffs`, `--full-trace`, `--posix-exit-codes`.

Anything else makes the census unverified with a specific reason. `--require` modules and root hook plugins are refused because they run project code that can change which tests register. So are JavaScript configuration files (`.mocharc.js`, `.cjs` or `.mjs`), `extends`, `--package`, `--no-config`, Node options and flags, `--grep`, `--fgrep`, `--invert`, `--parallel`, `--delay`, `--dry-run`, `--allow-uncaught`, `--watch`, custom interfaces and reporters, and unknown options. An unquoted glob passed to Mocha, including through a witnessed alias, is refused because `sh`, `bash` and `cmd` expand it differently; quote it so Mocha expands it. Sniff checks the configuration file Mocha reads (the `--config` path relative to the project directory, or else the nearest `.mocharc.*` in Mocha's priority order); configuration outside the repository is unverified. Like Mocha, the census loads every selected file, `--file` files first, and does not require each one to register a test; it needs at least one test overall and confirms that Mocha loaded every selected file exactly once. Under witnessed compare, a selected Mocha file that registers no tests passes only when the witness also observes the project's Mocha loading it exactly once. "Loaded" here means the path appeared exactly once in the file list of a Mocha load batch that completed successfully. It doesn't mean the file's body or hooks ran during that batch: a file already in Node's module cache, for example one that an earlier spec `require`d, comes back from the cache and still counts. If Mocha's load batch fails, the census is unverified and says the files could not be loaded.

Mutation additionally requires Stryker core and the Mocha runner at version 10.1.1, no custom Stryker configuration, and Mocha's default discovery: a bare `mocha` script, no Mocha configuration, and a matching flat `test/*.js` selection. Run Sniff from the same project directory whose suite is censused; if Stryker would run a different workspace suite, Sniff refuses mutation. Census-only runs can include `.cjs` and `.mjs` tests.

For MCP and Stop hook setup in Claude Code or Codex, see [Using Sniff with coding agents](docs/agents.md).

## CLI output and budget

`sniff check` prints a `sniff.verdict/v1` JSON verdict by default. Use `--format text`, `--format markdown`, or `--format prompt` for a human-readable summary or an agent-ready fix prompt. JSON can also be selected explicitly with `--format json`. Markdown is truncated to fit GitHub's check-summary limit.

Error verdicts contain fixed guidance rather than engine diagnostics. The CLI writes detailed diagnostics to stderr for local inspection, with best-effort masking of common secrets and environment values; test output can still contain sensitive values, so review diagnostics before sharing them.

On Linux and macOS, the run budget defaults to 10 minutes; `--max-minutes N` sets a different positive number of minutes. Supervision requires a readable Linux `/proc` filesystem without `hidepid` restrictions, or `/bin/ps` on macOS. On expiry, Sniff terminates the engine process group, sweeps visible descendants, cleans up the snapshot, and returns `status: "budget_exceeded"` with any completed findings and exit code 2. A partial score is not a pass. Processes that deliberately leave the group by creating a new session or daemonizing can escape cleanup. On Windows, the default run remains unbounded and an explicit budget returns an unsupported-platform error.

Human-readable verdicts show only explicitly supported fields and replace runtime error and scanner-parse details with fixed guidance. Test titles are shown only when they match a unique, simply recognized literal in tracked source at the selected commit; ambiguous or unsupported syntax uses a file-only dynamic-name placeholder. Renderers given a JSON verdict without source provenance use the placeholder. Unknown fields remain in JSON only. Human-readable verdicts and all JSON string values mask common credential patterns; other JSON strings retain their content but are capped at 2,000 Unicode code points. This masking is best effort: arbitrary secrets in source or diagnostics cannot be identified reliably, so review output before sharing it outside the project. Engine logs on stderr can contain other runtime data.

Library callers can set `presentation: true` on `runCheck` to verify source titles before passing its result to a renderer. This provenance is in-memory only and does not change the JSON verdict.

## Vitest mutation runs

When the selected Stryker runner is Vitest, Sniff requires `@stryker-mutator/vitest-runner` 10.1.0 or newer and defaults Stryker's `vitest.pool` to `forks`. Install matching versions of `@stryker-mutator/core` and `@stryker-mutator/vitest-runner` if the runner is older or its installed version cannot be identified.

Sniff checks the runner package resolved from the selected project. If a custom Stryker `plugins` entry loads a runner from a different location, make sure that runner is also 10.1.0 or newer and matches the project's installed version; an incompatible plugin can instead cause a generic Stryker configuration failure.

Stryker's pool setting overrides the normal Vitest `test.pool`, so a project that normally uses `threads` will still use `forks` for mutation testing unless its Stryker config explicitly selects a pool. To use threads in both, for example, set `"vitest": { "pool": "threads" }` in the Stryker config as well. Sniff preserves an explicit Stryker pool; choosing a different pool can cause the mutation run and normal suite to execute differently. Matching pools does not guarantee identical test selection or execution in every Vitest project. When Sniff supplies the default, the CLI reports it on stderr. The Action suppresses engine stderr, so this notice does not appear in the Action log or check summary.

## MCP and Stop hooks

`sniff mcp` serves the local `sniff_check` tool over stdio. For example, add this to `~/.codex/config.toml` or the config of a trusted project:

```toml
[mcp_servers.sniff]
command = "npx"
args = ["-y", "@sniffci/cli@1", "mcp"]
startup_timeout_sec = 120
tool_timeout_sec = 900
```

Run the agent in the Git working tree to check. `sniff_check` accepts `base`, `mutation`, and `maxMinutes` (an integer from 1 to 30); its defaults are `origin/HEAD`, mutation enabled, and a 10-minute budget. It returns the structured verdict and a fix prompt; incomplete or unverified analysis can set the MCP result's `isError` flag. A completed failing verdict is not itself a tool error.

The supplied Claude Code plugin registers the MCP server and a Stop hook. To add a Codex Stop hook, merge this into `.codex/hooks.json` in a trusted project and review it in `/hooks`:

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "npx -y @sniffci/cli@1 hook codex --max-minutes 1",
            "timeout": 120
          }
        ]
      }
    ]
  }
}
```

The hook commands are `sniff hook claude` and `sniff hook codex`, with optional `--base` and `--max-minutes`. Hooks default to weakening checks only and a one-minute budget; set `SNIFF_HOOK_MODE=full` in the agent's environment to include mutation testing. A failure asks the agent to continue; a pass, skip, error, or budget expiry allows it to stop, and the active-hook guard prevents loops. The client timeout must allow for the run budget, startup, and cleanup; the example's 120 seconds may not suffice for a slow initial package download.

See [Using Sniff with coding agents](docs/agents.md) for Claude plugin loading, complete Codex hook configuration, trust and timeout setup, and a local smoke test. MCP and the supplied hooks require POSIX budget supervision: use Linux or macOS, including WSL, rather than native Windows. Review agent configuration and project code before enabling them; they execute local tooling, and `@1` can resolve to newer 1.x releases.

## GitHub Action

The [Sniff Test Integrity Action](https://github.com/marketplace/actions/sniff-test-integrity) runs the packaged CLI against the pull request's head and base commits. Install the project's test dependencies and mutation engine before invoking it; Sniff does not install them. The example uses the Namespace runner configured for this repository and assumes the project has a lockfile with Stryker and its runner already installed. Replace the runner with one available to your project. `FayequeP/sniff@v1` is available; for production, consider pinning the reviewed Action to a full commit SHA.

This example is for **trusted PR code only**: it requests `checks: write` and runs project code on a Namespace runner. The same-repository condition excludes forks but does not establish trust. Use it only where all matching PR authors and changes are trusted, and protect the workflow and runner configuration; otherwise do not run this job. Never give untrusted PR code privileged credentials or access to a persistent or sensitive self-hosted runner.

```yaml
on: pull_request

permissions:
  contents: read
  checks: write

jobs:
  sniff:
    if: ${{ github.event.pull_request.head.repo.full_name == github.repository }}
    runs-on: namespace-profile-sniff-linux
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          ref: ${{ github.event.pull_request.head.sha }}
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1
        with:
          node-version: "24.11.0"
          package-manager-cache: false
      - run: npm ci
      - uses: FayequeP/sniff@v1
        id: sniff
        with:
          threshold: "0.8"
```

For Python, replace `npm ci` with steps that set up the project's Python environment and install its dependencies, pytest, and `mutmut==3.8.*`. Use `working-directory` for one package in a monorepo; run the Action separately for each package. The optional `base` input overrides the PR base and is required outside a PR. The other inputs are `fail-on-weakening` (default `true`), `mode` (`gate` or `advisory`), `max-minutes` (default `10`), `concurrency` (an optional positive integer applied to both engines), `equivalence` (`auto`, `native` or `off`, default `off`; see Runtime test census), and `token` (default `${{ github.token }}`).

The Action creates a **Sniff** check on the PR head. A passing verdict succeeds, a skipped verdict is neutral, and a failure fails the check and step. Advisory mode makes an ordinary failure neutral; errors and budget expiry still fail. The outputs are `status`, `kill-rate` (empty when unavailable), `verdict-path` (the complete masked JSON in the runner's temporary directory), and `check-run-id`. Upload the verdict file during the same job if it is needed afterward.

An honest PR can delete tests along with the behaviour they covered. With `deletions: separate`, a failure caused only by unambiguous test deletions moves from the analysis check to a separate **Sniff test deletions** job (outputs `deletion-count` and `deletion-findings`), while a non-bypassable **Sniff deletion evidence** job requires a complete analysis. A named maintainer can then accept the deletions with a GitHub ruleset bypass, and the verdict itself doesn't change. See [Accepting honest test deletions](docs/deletion-override.md), including its trust boundary; making only the analysis check required turns deletions advisory.

Fork pull requests normally have a read-only job token, so the Action falls back to the job summary and workflow annotations if GitHub returns HTTP 403 when creating a check. The example above deliberately excludes forks. If running untrusted forks in a separate workflow, use an isolated ephemeral runner, no secrets, and a read-only token; confirm repository settings do not grant fork workflows write tokens or secrets. In the fallback case `check-run-id` is empty and the job result is the gate; workflow annotations are limited to ten warnings and ten errors. Check-run annotations are limited to 200. Findings whose location exists only in the base, including deleted tests, remain in the summary rather than being attached to a misleading head line.

Sniff executes the checked-out project's test and mutation tooling. Do not run it on untrusted PR code with privileged credentials or use `pull_request_target`; the Action rejects that event. The Action removes its token from the CLI subprocess environment and suppresses raw engine logs, but masking remains best effort and arbitrary project code can still access other credentials made available to the job.

## Development

Requires Node `^22.18.0` or `>=24.11.0` and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
pnpm build   # compiles packages/cli and bundles the Action into dist/ (commit dist/)
pnpm lint    # biome + type check
pnpm test
```

The Action build checks bundled dependency inputs against the reviewed `packages/action/third-party-inventory.json`. After changing dependencies, audit the changed inputs and embedded notices before updating that inventory and rebuilding `dist/`.

## License

Sniff uses the [Functional Source License, Version 1.1, MIT Future License](LICENSE) (`FSL-1.1-MIT`). It is free for internal use and other permitted purposes. The restriction is making Sniff available to others in a commercial product or service that substitutes for Sniff or another existing product we offer using it, or offers the same or substantially similar functionality, as defined in the license. Each version is also available under MIT two years after that version is made available. See the license for the full terms.

The bundled Action includes third-party code; its license notices are in [dist/THIRD_PARTY_NOTICES](dist/THIRD_PARTY_NOTICES).
