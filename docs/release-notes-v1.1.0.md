# Sniff 1.1.0

Sniff 1.1.0 widens which real-world test setups the runtime census can verify, adds guided setup, and gives honest test deletions a human approval path. Verdicts stay `sniff.verdict/v1`; the schema only gains the optional `gateTamper` field.

## Coverage

- **Runners.** The runtime census verifies Vitest 4 and 5 (Vitest 4 is new), Jest 29 and 30, Mocha 10 and 11 (new), and pytest 7.2 through 9.x; pytest 7.3.2 and later 7.3.x releases with configured `testpaths` stay unverified because of an upstream conftest-loading regression. Other versions and configurations are reported as unverified instead of guessed.
- **Mocha.** Serial Mocha run by a direct `mocha` test script, with options and test files resolved by the installed Mocha itself, including JSON and YAML `.mocharc` files and the `mocha` property of `package.json`. See [Mocha census and mutation runs](../README.md#mocha-census-and-mutation-runs) for what stays unverified.
- **Real-world scripts.** A test script that invokes Vitest, Jest or Mocha directly is trusted as a bare runner script; any other wrapped script leaves the census unverified by default. Vitest loads the explicit `--config` file the Vitest CLI loads.
- **Witnessed compare (opt-in).** `--equivalence auto` (Action input `equivalence: auto`) also runs the project's own test script at base and head and trusts the census only when the selected files, full titles and statuses agree; `native` applies it to bare runner scripts too. The default stays `off`. It covers npm, pnpm, Yarn and Bun script aliases, `npx`/`bunx`/`exec` launches, `cross-env`, `run-s`/`run-p`, the `c8` and `nyc` coverage wrappers and Mocha `--require`. The Yarn 1 check for `yarn <bin>` is a heuristic based on the project's files, not proof of which Yarn ran.
- **pytest subprocesses.** Subprocesses under editable installs that point into the original checkout no longer make the census unverified when each child is the census Python, checks in with the census, and reaches the census exit callback with no recorded fault; otherwise they are still refused.

## What blocks and what warns

- **Loosened matchers warn.** `assertion_loosened` (for example `toBe(1)` → `toBeDefined()` or `assert x == 3` → `assert x`) is always a warning in 1.1 and never fails the gate. Constant expressions such as `assert 2 + 2 == 4` → `assert 2 + 2` are no longer reported as loosenings.
- **Removed assertions.** For a test that passed at the base and at the head, each case has exactly one outcome, checked in this order:
  1. **Error, as in 1.0 (two-signal rule).** A conservative static proof of a net loss of assertions in the test's own body and an observed runtime assertion-count drop for the same test agree. This error takes precedence over the removal rule below, so a pure removal in Vitest or Jest whose observed counts drop still fails the check when the static proof also holds.
  2. **Otherwise, a warning from the new removal rule.** In Vitest, Jest and Mocha, a removed assertion is reported as an `assertions_removed` warning that names the test and each removed line. Each quoted line is cut at 120 characters, and a long list is cut short: the JSON verdict keeps up to 2,000 characters of a finding's detail and the text and Markdown summaries show up to 500, so a warning about many removed lines may not name all of them. The warning never fails the check: it doesn't change the verdict, the exit code or the check result in either `deletions` mode. It's reported when all of these hold:
     - Every path Git lists as changed between the base and the head, including binary files, submodules, symlinks and mode-only changes, is a test file the census collected that holds at least one qualifying removal at the same path on both sides. Any other path stops the rule, including setup, hook and configuration files, `package.json`, lockfiles, snapshots, fixtures and source files. So does a renamed, moved or copied test file.
     - In those files, nothing outside the changed test bodies parses differently.
     - The test passed at the base and at the head. Its body lost one or more whole top-level assertion statements, and the rest of the body stayed the same. The base body has no `return` or `throw` that could skip them.
     - Each removed statement has a canonical form: an `expect(…)` call ending in a built-in matcher of the runner the census ran (Jest: shipped by both Jest 29 and 30; Vitest: shipped by both Vitest 4 and 5), with `.resolves` or `.rejects` only as the direct operand of `await`; or `assert(…)`/`assert.<method>(…)` on a module-level `assert` binding of `node:assert` or Chai's `assert`, with `rejects` and `doesNotReject` only when awaited. Destructured, aliased or otherwise rebound matchers and asserters don't qualify.
     - The test callback isn't a generator, and neither version of the test file visibly replaces an asserter: no `expect.extend`, spies, mocks, stubs or replacements aimed at `expect` or `assert`, and no assignments to their members.

     The warning says the removal is confirmed when the run observes assertion counts on both sides and they fall by exactly the removed calls, and that it could not be confirmed when they fall by any other amount. Unobservable counts, as in Mocha, don't prevent it.
  3. **Otherwise, an advisory warning.** Any other assertion loss is advisory, as before: a runtime drop without the static proof, or a static loss without an observed runtime drop. Findings from the static analyzer, including its "assertions fell from N to M" count, are always warnings.

  See the README's blocking contract for the full rules and their limits.
- Deleted, newly skipped, todo and focused tests still fail the gate as in 1.0.

## New

- **`sniff init`** detects the package, package manager, test runner, Node range and Python environment, installs the pinned mutation engine after consent, and writes `.github/workflows/sniff.yml` and `sniff-comment.yml` pinned to the 1.1.0 Action commit. Workflows run on `ubuntu-latest` unless you pass `--runs-on`. `--deletions separate` generates the deletion jobs below.
- **Honest test deletions.** With `deletions: separate`, a verdict that fails only because of unambiguous test deletions moves to a **Sniff test deletions** check that named people can bypass under a GitHub ruleset, next to a non-bypassable **Sniff deletion evidence** check. Install both rulesets first; see [Accepting honest test deletions](deletion-override.md). In separate mode the blocking result for eligible test deletions moves from **Sniff analysis** to **Sniff test deletions**. Unless all three checks are required and changes to `.github/workflows` need a required code-owner review, a pull request that switches from `inline` to `separate` can get eligible deletions merged. For workflows written by `sniff init`, the gate-tamper guard reports that switch only as an advisory incomplete-coverage notice, not as weakening. Before switching, require all three checks and protect `.github/workflows` with a required code-owner review.
- **Sticky PR comment.** An optional trusted `workflow_run` publisher posts one sticky PR comment from the analysis report. Fork PRs stay summary-only. See [PR comments](pr-comments.md).
- **Gate-tamper guard (advisory).** `sniff guard` and the Action's `gate-guard` statically compare the base, head and merge candidate for edits that weaken the Sniff gate, such as lowering the threshold or moving deletions from `inline` to `separate`. Findings are advisory and only cover literal Sniff steps; see [Gate tamper](gate-tamper.md).

## Fixes

- On Windows, the Python assertion-loss proof works for test files in subdirectories.
- Process supervision retries a failed `ps` listing before it gives up on budget enforcement.

## Release gate

Gated on real PR pairs. The FAY-81 gate ran on 69870eb, whose tree is the 1.1.0 code merged as 5eb60a4; later commits change only the `sniff init` pin and documentation.

- **Honest pairs:** 540 (Vitest 143, Jest 116, pytest 153, Mocha 128), with 0 strictness false blocks. 21 pairs got sign-off blocks for deleted or skipped tests.
- **Verified census:** 172 of the 540 pairs, against 103 for v1.0.1 on the same pairs.
- **Weakening mutations:** 132, none blocked. 12 got the new removed-assertion warning.

The [1.0.0 security notes](release-notes-v1.0.0.md#security) also apply to this release. See the [README](../README.md) for setup and limitations.
