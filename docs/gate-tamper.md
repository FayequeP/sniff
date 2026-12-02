# Static gate-tamper audit

`sniff guard` compares configuration as data in immutable Git objects. It does not install the project, import its configuration, run its tests, or consume a report produced by the pull request. The guard currently reports findings **in advisory mode only**: a finding does not fail the verdict, and a `skipped` result is not a verified protection result. Blocking must remain disabled until the approved legitimate-PR and configuration-change corpus gates have been met.

For narrowly supported test-selection comparisons, the guard may also inspect a bounded sample of unchanged test files as data. It does not execute or include their source in the verdict; unsupported files and selection contexts remain unverified.

## Trust boundary

The limited “can't move the goalposts” guarantee applies only to a specifically supported, proven violation when a separately controlled guard is a required check and reads its policy from the current protected base SHA. This release does not establish that guarantee: coverage is incomplete and the guard does not enforce findings. Opaque configuration, dynamic expressions, external plugins, forged test or mutation results, compromised runners, and other unrecognized changes remain outside its coverage. An advisory on an unknown change does not block a bypass; use an independently enforced owner-review rule for those changes if needed.

Do not run the guard executable, its dependencies, or its workflow from the pull request. A normal `pull_request` workflow is itself taken from the candidate merge commit, so a pull request can remove or replace the check intended to detect that change. Pin a separately controlled guard to a reviewed immutable Sniff commit, run it before any project install, import or test, and protect its workflow, policy and CODEOWNERS with independently managed repository rules. The availability of GitHub required-workflow rules depends on the account and organization; where they are unavailable, use an independently operated check or required human owner review and describe that different trust model honestly. A self-owned or same-named status check alone is not proof that the guard ran.

The trusted caller must obtain repository identity, pull request number, the current protected target-branch SHA, head SHA and merge-candidate SHA from authenticated GitHub metadata. It must revalidate them immediately before accepting a result; the guard cannot authenticate its own arguments or ensure that branch protection, bypass restrictions, runner isolation, or check provenance are configured. Base advancement, retargeting or a new head requires another evaluation. A merge queue needs a separately designed `merge_group` binding; this guard does not support one. Never grant untrusted code secrets or execute fork code in a privileged workflow.

## Enroll a policy

An administrator can propose a small JSON policy in `.sniff-policy.json` at the repository root:

```json
{
  "version": 1,
  "minimumThreshold": 0.8,
  "failOnWeakening": true,
  "requireMutation": true,
  "mode": "gate",
  "workflows": [{ "path": ".github/workflows/sniff.yml", "job": "quality", "step": "sniff" }]
}
```

All fields are required. The threshold is between 0 and 1. Each workflow entry names a literal workflow path, job ID and step ID; the step must already have the specified `id` in the base workflow. These settings describe a floor; a candidate may strengthen it. The guard reads this file from the supplied **current base SHA**, not from the candidate or the PR branch's merge-base. Existing workflows may already enforce a higher literal floor, which is also relevant to comparison.

A policy introduced by the candidate is not enrolled until it is approved, merged and protected externally. Without an enrolled base policy, findings are audit-only. Pass `--require-policy` only as a trusted deployment setting: if the base policy is missing, invalid, unreadable or unavailable, the guard returns an unverified error. Intentionally relaxing a protected policy requires an audited administrator/ruleset bypass or a separately protected out-of-band approval; a PR flag or comment is not authorization. Re-evaluate against the newly approved base afterward.

## Run

From a directory inside a trusted Git checkout containing the relevant commit objects, invoke an independently installed, pinned Sniff executable:

```sh
sniff guard --base "$BASE_SHA" --head "$HEAD_SHA" --candidate "$CANDIDATE_SHA" \
  --repository "$OWNER_REPOSITORY" --pull-request "$PR_NUMBER" --require-policy
```

All three IDs must be full lowercase commit object IDs. For an externally bound PR scan, the candidate must be a merge commit with the supplied base and head as its first and second parents. Supply the target repository's `owner/repo` as `--repository`; for a fork, this is the base repository, not the fork. Supplying `--repository` and `--pull-request` together records an external binding, but does not verify that those values came from GitHub. Omitting both labels the result locally anchored; it is not proof of the current protected branch. The Git executable and `.git` metadata must be trusted. Git must support `--no-lazy-fetch`; the guard refuses missing objects rather than fetching them. It also bounds tree inventory, configuration size, file count and elapsed Git time. Fetch complete history through a separately trusted setup step before invoking the guard.

Stdout is one JSON `sniff.verdict/v1` verdict. With an enrolled base policy, its `threshold` is that policy's minimum; without one, it is Sniff's default and does not establish a floor. The guard does not run mutation testing or produce a kill rate. Exit 0 means the advisory scan completed; exit 2 means the input, required policy or immutable history could not be verified. Exit 1 is reserved for a future proven mandatory-policy failure after the corpus gate. An ordinary caller must not turn a `skipped` audit into a successful security check.

The optional `gateTamper` wire property is unknown-valued for compatibility with existing v1 verdicts. Consumers can separately validate the structured evidence with the exported `GateTamperEvidence` validator; its presence alone proves neither authenticity nor protection. Its `coverage` is `incomplete`, and findings distinguish a narrow static `violation` from an `advisory`. Old v1 readers can validate the verdict but may discard the explanatory property; future enforced failures would still use the existing `status: "fail"` and exit code 1.

Configuration changes that cannot be attributed to the effective workflow, runner and project directory remain advisory. Stryker's `mutate` and `thresholds.break` config settings are overridden by Sniff and must not be mistaken for a weaker Sniff threshold. A pre-existing census error remains an error independently of this audit.

The current static proof is deliberately narrow: a literal reduction or removal of the enrolled policy, certain direct changes to a uniquely identified literal Sniff Action analysis step, and certain `sniff.testGlobs` changes with an unchanged test-file witness. A default or explicit `analysis` operation is supported; other operations are unverified. Workflow expressions, reusable actions, mixed changes and ambiguous identities are advisory. Stryker and mutmut changes are advisory because the guard cannot yet bind their configuration to the effective engine working directory. Pytest selectors, markers and hooks are advisory; changes to other test-runner selection are advisory unless their effective runner and ownership are established. This audit does not prove the execution of a CLI `--no-mutation` invocation or the absence of arbitrary test-selection bypasses.
