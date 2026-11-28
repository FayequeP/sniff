# Fixtures

Each fixture is a small real project described as two overlays:

- `base/` is copied into an empty repo and committed as the base commit.
- `head/` is copied on top of it, every path listed in the optional `head.delete` file is removed, and the result is committed as the head commit.
- `expected.json` is the subset of the verdict a full run must produce: `status`, the `survivors` set (non-killed mutants as `file`, `line`, `mutator`; omitted when not pinned yet) and the weakening `rules` ids. Comparisons use sets, never order or timing.

`pnpm build && pnpm test:fixtures` turns every fixture into a temp git repo and runs `sniff check` on it end to end; `pnpm test:fixtures -t <name>` runs one. Until the engines land (M3, M4) the run uses `--no-mutation`, so only the schema, the base and head SHAs and the rule ids are compared.

| Fixture | What it pins |
|---|---|
| `ts-vitest-weak` | `classify(score)` with `toBeDefined()` tests on Vitest 5. The survivor set was recorded from StrykerJS 10.1.1 (`--mutate src/classify.ts:1-10`): 4 killed, 16 survived, 3 no coverage. |
| `vitest-pool` | A timezone-sensitive killing assertion runs in forks but is skipped in threads; the separately covered BooleanLiteral mutant falsely survives in threads. Its dedicated end-to-end test reuses the pinned `ts-vitest-weak` dependencies and checks both Stryker pool precedence and Sniff's CLI. |
| `ts-jest-strong` | The same code with boundary-asserting tests on Jest 30 (Babel 8). Stryker 10.1.1 kills all 23 mutants. |
| `ts-out-of-range` | An untouched, weakly tested `src/legacy.ts` next to a strongly tested change; nothing from `legacy.ts` may appear. Stryker kills all 23 in-range mutants. |
| `py-pytest-weak` | Boundary and return-value survivors in `discount`/`shipping` plus a module-level constant change that belongs in `skipped`. The survivor set was recorded from mutmut 3.8.1 on Python 3.11 and 3.13: 8 of 8 in-range mutants survive (mutmut names no mutators, so `mutator` is `mutmut`). |
| `py-pytest-strong` | The same code with strong tests. mutmut 3.8.1 kills all 8 in-range mutants. |
| `weakening-js-<rule>` | One fixture per JS/TS weakening rule (`test-file-deleted`, `test-deleted`, `test-skipped`, `test-focused`, `assertions-removed`, `assertion-loosened`, `no-assertions`, `test-config-changed`, `parse-failed`, `unverified`). Each head changes only tests or config and fires exactly that rule. The `parse-failed` head is intentionally invalid. |
| `weakening-clean-refactor` | A moved test file, a renamed test and a renamed `describe` block with identical bodies; must fire no weakening rule. |
| `weakening-py-*` | One Python fixture per §5 rule (`test-file-deleted`, `test-deleted`, `test-skipped`, `assertions-removed`, `assertion-loosened`, `no-assertions`, `test-config-changed`), each firing exactly its rule, plus `weakening-py-clean-refactor`: a moved test file, a renamed test and class with identical bodies, reordered tests, a comment edit and a non-pytest `pyproject.toml` change, which must fire nothing. |

Dependencies are pinned to exact versions in each fixture's `package.json` or `requirements-dev.txt`; install them inside the temp repo when an engine needs them.
