# Sniff 1.1.1

Sniff 1.1.1 adds five advisory `assertion_loosened` patterns and fixes three bugs: a JavaScript analyzer crash on BigInt literals, unquoted shell comments in test scripts, and process supervision near the run deadline on macOS. Verdicts stay `sniff.verdict/v1` with no schema change, and the new findings are warnings: they cannot fail the check, change its exit code or add a two-signal error.

## More loosened assertions

`assertion_loosened` gains five same-subject patterns in Python (pytest and unittest) and JavaScript/TypeScript (Vitest, Jest, Chai and `node:assert`). Like every `assertion_loosened` finding in 1.1, they are warnings: they cannot fail the check, change its exit code or add a two-signal error. Each is a _potential_ loosening inferred from assertion syntax alone: a test drops an exact assertion and adds a check on the same subject expression that, read syntactically, admits more values. Sniff does not run either assertion, so a finding is not proof that the new check is weaker. For example, `toContain` compares by identity, so an object literal that `toEqual` matched can fail it; pytest's effective tolerance can be the same on both sides when the expected value is zero or an absolute tolerance dominates; and a handler that fails the test in another way still fails it.

| Pattern                                | Python                                                                                                                                                                                   | JavaScript / TypeScript                                                                                                                                                                                                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Equality → membership or containment   | `assert x == [1, 2]` → `assert 1 in x`; `x == "cart"` → `"car" in x`; `x == "ok"` → `x in ("ok", "pending")`; `assertEqual` (and the typed forms such as `assertListEqual`) → `assertIn` | `toBe`/`toEqual`/`toStrictEqual` → `toContain`, `toContainEqual`, `toMatch("substring")`, `toMatchObject`, `expect.arrayContaining`, `expect.objectContaining`, `expect.stringContaining`; Chai/`node:assert` `equal`/`strictEqual`/`deepEqual` → `include` |
| Exact count → lower bound or non-empty | `assert len(x) == N` → `len(x) > k`, `len(x) >= k` (k ≤ N), `len(x) != k`, `assert x` (N > 0); `assertEqual(len(x), N)` → `assertGreater`, `assertGreaterEqual`, `assertTrue`            | `toHaveLength(N)` → `.length` `toBeGreaterThan`/`toBeGreaterThanOrEqual`, `.not.toHaveLength(0)`, `toBeTruthy()`; `toHaveBeenCalledTimes(N)` → `toHaveBeenCalled()`; Chai `lengthOf` → `isNotEmpty`, `isAbove(x.length, 0)`, `.not.empty`                   |
| Exact number → range                   | `assert x == 3` → `x >= 3`, `x > 1`, `x != 0`; `assertEqual` → `assertGreater`/`assertGreaterEqual`/`assertLess`/`assertLessEqual`/`assertNotEqual`                                      | `toBe(3)` → `toBeGreaterThan`/`toBeGreaterThanOrEqual`/`toBeLessThan`/`toBeLessThanOrEqual`/`.not.toBe`; Chai `isAbove`/`isAtLeast`/`isBelow`/`isAtMost`, `notEqual`                                                                                        |
| Wider tolerance                        | `pytest.approx` `rel` or `abs` grows; `assertAlmostEqual` `places` shrinks (default 7) or `delta` grows                                                                                  | `toBeCloseTo` digits shrink (default 2); Chai `closeTo`/`approximately` delta grows                                                                                                                                                                         |
| Swallowed assertion                    | an assertion moves into `try` whose `except` is bare or catches `AssertionError`, `Exception` or `BaseException` and neither raises nor calls `fail`                                     | an `expect`/`assert` statement moves into `try` whose `catch` neither throws nor calls `fail`                                                                                                                                                               |

The new patterns do not report the following (an existing `assertion_loosened` matcher finding on the same test may still appear):

- Equal-strength rewrites: `toEqual` → `toStrictEqual`, `==` → `is`, singleton membership (`x in (3,)`, `expect([3]).toContain(x)`), a bound pair that still pins the value (`>= 3` and `<= 3`), and an upper bound on a length (`len(x) <= 0`).
- Regular-expression matches (`toMatch(/re/)`, `match`): proving that a pattern accepts the old string would mean running repository-supplied regular expressions.
- An exact check that stays, a weaker check that already existed, containment on a different subject, or content the old value didn't contain.
- Numeric literals that JSON can't carry faithfully record no numeric fact: in Python, non-finite values such as `1e400` and integers beyond 2⁵³; in JavaScript and TypeScript, non-finite values such as `1e400` (larger finite numbers are still compared).

When the existing matcher rule already reports the test, that single finding is kept.

## Fixes

- **BigInt literals in generated tests.** A JavaScript or TypeScript test registered in a loop whose body contains a BigInt literal (such as `10n`) no longer crashes analysis with exit code 2. The generated-test signature now encodes BigInt values like other literals.
- **Shell comments in test scripts.** An unquoted `#` that starts a word in a `package.json` test script is read as a POSIX comment, so `vitest run # smoke` is trusted as the bare runner script `vitest run`. Quoted and mid-word hashes (`'#x'`, `test/a#b.js`) stay literal. A `#` after whitespace the shell does not treat as a word boundary (such as a non-breaking space), or a comment followed by more lines, leaves the census unverified with a specific reason.
- **Process supervision on macOS.** The supervisor used to give up on each `ps` listing after one second, so a run near its deadline could fail with a supervisor error instead of finishing or reporting budget expiry. The observed failure was consistent with Apple's `ps` backing off for one second after a transient error; the run did not record the `ps` exit status, so that cause is inferred. Each listing now gets up to three seconds, never more than the time left in the run budget. When the budget runs out before the command starts, the run reports budget expiry straight away without starting it. Once a command is running, cleanup listings stay separately bounded. A `ps` failure now names its cause (timeout, signal or exit status).

## Release process (maintainers)

Releases now publish to npm through trusted publishing (OIDC) with staged approval, and CI uses short-lived OIDC credentials instead of a stored, long-lived npm token. A `vX.Y.Z` tag on `main` builds and checks the tarball on Namespace. A GitHub-hosted job, the only job with `id-token: write`, then stages it with provenance, because npm accepts trusted publishing only from GitHub-hosted runners. The tarball reaches npm staging before approval; it becomes public only after a maintainer approves the staged version on npmjs.com with 2FA. See [Releasing](releasing.md).

## Release gate

Gated on real PR pairs. The FAY-81 gate ran on 53e81db, which has the same code as the 1.1.1 release commit 9d0de0c; later commits change only documentation and the `sniff init` pin.

- **Honest pairs:** 540 (Vitest 143, Jest 116, pytest 153, Mocha 128), with 0 strictness false blocks. 21 pairs got sign-off blocks for deleted or skipped tests.
- **Verified census:** 172 of the 540 pairs.
- **Weakening mutations:** 132, none blocked. 12 got the removed-assertion warning.
- **New "possible loosening" warnings:** none on honest pairs. Across all 709 pairs, one appeared, on a natural weakening (`toEqual` → `toMatchObject`), and a hand check confirmed it is a true positive. The weakening cohort does not contain the shapes these patterns look for, so their recall is not measured.

The [1.0.0 security notes](release-notes-v1.0.0.md#security) also apply to this release. See the [README](../README.md) for setup and limitations.
