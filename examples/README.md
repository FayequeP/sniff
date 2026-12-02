# Runnable examples

These are small, self-owned Vitest projects. Each compares a base commit with a head commit using
the published `@sniffci/cli@1.0.0` package. From the repository root, run either example with one
command:

```sh
node examples/benign-edit/run.mjs
```

This test refactor passes. Sniff also reports a `weakening_unverified` warning because it could
not verify the changed assertion strength statically.

```sh
node examples/skipped-test/run.mjs
```

This change skips a previously passing test. Sniff reports `test_skipped` and fails the check.
See [What happened to this skipped test?](../docs/guides/what-happened-to-this-skipped-test.md)
for the evidence.

Both commands require Git, npm, Node 24.11 or later in the 24.x line, and access to the npm
registry. Sniff 1.0.0 also requires a working `/bin/ps` (`procps` on Debian and Ubuntu). The
commands have been checked on Linux and need no account. The scripts create a temporary clone
from `history.bundle`, verify its contents against the readable `base/` and `head/` snapshots,
install the pinned dependencies with `npm ci`, run Sniff, and delete the temporary clone. The
`head/` files replace matching paths in `base/`; other files are unchanged.

Each command prints the actual JSON verdict to stdout and compares it with the recorded
`expected.json`, including the commit IDs and findings. Only `durationMs` is allowed to vary,
and its actual value must be a non-negative integer. A successful replay command exits zero when
the verdict and Sniff's exit code match the example, including the intentionally failing check.
It exits nonzero if setup, the snapshots, the exit code, or the verdict differs.

Both examples use `--no-mutation`: they exercise the runtime test census and weakening checks,
not mutation testing. Their results are demonstrations, not an accuracy measurement.
