# What happened to this skipped test?

A test run can succeed while a test is skipped. In this example, a shipping function charges a
fee below an order threshold and ships for free at the threshold. The base tests check both cases.
The head changes the free-shipping test from `test` to `test.skip`; it does not change the shipping
function. A direct Vitest run of that head exited successfully with one test passed and one skipped.

## Run the comparison

From the root of a checkout of this repository, with Git, npm, Node 24.11 or later in the 24.x
line, a working `/bin/ps`, and access to the npm registry, run the command below. Sniff 1.0.0
requires `/bin/ps`; on Debian and Ubuntu it is supplied by the `procps` package.

```sh
node examples/skipped-test/run.mjs
```

The command needs no account. It clones the example's two-commit history into a temporary
directory, checks it against the readable [base](../../examples/skipped-test/base/) and
[head](../../examples/skipped-test/head/) files, installs the pinned dependencies, and runs
`@sniffci/cli@1.0.0` against the base and head. It prints the actual JSON verdict and compares it
with the [recorded verdict](../../examples/skipped-test/expected.json). The duration can differ.
The replay command exits successfully when the expected blocking verdict is reproduced; that is
different from Sniff's own exit code for the check.

Inside the temporary project, the check uses:

```sh
node node_modules/@sniffci/cli/dist/main.js check --base HEAD^ --head HEAD --no-mutation --format json
```

## Read the evidence

Sniff's result was `"status": "fail"` and its own exit code was `1`. The verdict included this
error-severity finding:

```json
{
  "rule": "test_skipped",
  "severity": "error",
  "file": "test/shipping.test.js",
  "line": 8,
  "test": "ships for free at the threshold",
  "detail": "Previously passing test is skipped."
}
```

These are the entries for that test in `census.base.tests` and `census.head.tests`, respectively:

```json
{
  "file": "test/shipping.test.js",
  "name": "ships for free at the threshold",
  "identity": "[\"ships for free at the threshold\"]",
  "status": "passed",
  "assertions": 1,
  "line": 8,
  "runner": "vitest"
}
```

```json
{
  "file": "test/shipping.test.js",
  "name": "ships for free at the threshold",
  "identity": "[\"ships for free at the threshold\"]",
  "status": "skipped",
  "assertions": null,
  "line": 8,
  "runner": "vitest"
}
```

The head's assertion count is `null`, not zero: the skipped test did not run, so its assertions
were not observed. The verdict also contains a separate `test_skipped` warning for the static
change. The error finding is the blocking evidence for this run.

For contrast, the [benign edit](../../examples/benign-edit/) keeps both tests running while
using a local variable. It yields `"status": "pass"` and a `weakening_unverified` warning;
the warning says Sniff could not verify the changed assertion strength statically. Run it from
the repository root with `node examples/benign-edit/run.mjs`.

## What this does not establish

The examples pass `--no-mutation`, so they do not measure whether tests detect changes to the
shipping function. A null kill rate in these verdicts is not a mutation score. This run also does
not establish who changed the test or why.

Sniff does not catch every weakened check. For example, a change only to a helper or source file
does not reliably select unchanged tests that use it. Some assertion counts are unobservable. A
runtime count drop without the static proof, or a proven static loss without a corresponding
runtime drop, produces a warning rather than a block. If neither identifies a loss, Sniff may not
report it at all. Loosening a matcher is not generally a blocking finding. See the [runtime census
limitations](../../README.md#runtime-test-census) in the [Sniff README](../../README.md) for the
supported runners and the conditions behind these limits.
