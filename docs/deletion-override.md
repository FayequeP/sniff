# Accepting honest test deletions

Sniff blocks a pull request that deletes tests. Sometimes a deletion is honest, because the PR removes the behaviour those tests covered. Sniff 1.1 lets a named human accept those deletions without turning Sniff off. GitHub's rulesets enforce the decision at merge time, not Sniff. Read [Trust boundary](#trust-boundary) first: the checks are produced by your workflows, so this is only as strong as the protection of those workflows.

## How it works

Install both rulesets below **before** switching to the opt-in workflow [sniff-analysis-deletions.yml](../examples/workflows/sniff-analysis-deletions.yml). It sets `deletions: separate` on the Sniff step and adds two jobs that run after the analysis, even when it fails or is cancelled:

- **Sniff deletion evidence**, which nobody can bypass. It fails unless the analysis job succeeded and produced a deletion manifest that's well-formed, at most 100 rows and 32 KiB, and bound to the current PR head. A skipped, cancelled or failed analysis, or missing or tampered outputs, turn this check red.
- **Sniff test deletions**, which named people can bypass. It fails when the evidence is invalid, and when the manifest lists any deletion. Its job summary lists each deletion's ID, rule, file and display title, and the head.

If a verdict fails **only** because of unambiguous `test_deleted` or `test_file_deleted` findings, **Sniff analysis** and **Sniff deletion evidence** pass and **Sniff test deletions** fails. Everything else stays a **Sniff analysis** failure:

- a kill rate below the threshold;
- any other blocking weakening rule;
- `census_unverified`, `weakening_unverified` or `test_parse_failed` findings;
- a missing or incomplete base or head census;
- a gate-tamper violation;
- engine, git and budget errors;
- a `test_deleted` finding without a test name, or whose name isn't unique in the base census or is still present at head (for example, one of two tests with the same title removed);
- duplicate finding IDs, more than 100 deletions, or a manifest over 32 KiB.

`verdict.json`, the `status` output and the PR comment report don't change, so the verdict status stays `fail`. Only the step and check-run conclusions change. All three jobs work on fork PRs, because job checks need no write token.

A finding ID is the first 16 hex characters of SHA-256 over `sniff.deletion/v1`, the rule, the file and the masked test name. It doesn't depend on line numbers. Test titles follow the same display policy as the Sniff report: a title Sniff can't vouch for from source is shown as `<file> (dynamic test name)`, and the ID still identifies the deletion.

## Trust boundary

A required check with **GitHub Actions** as its source identifies the GitHub Actions app, not the workflow that produced the check. A same-repository PR that edits `.github/workflows` can replace any of these jobs with one that reports success under the same name. That's the same boundary as today's Sniff check. The [gate-tamper guard](gate-tamper.md) reports some such edits, including a change from `deletions: inline` to `separate`, but it's **advisory** and doesn't block.

So protect the workflows independently:

- Add a CODEOWNERS entry such as `/.github/workflows/ @your-org/maintainers` together with `.sniff-policy.json` and `CODEOWNERS` itself.
- Set `"require_code_owner_review": true` in Ruleset 1, which nobody can bypass, so workflow changes need a code owner's review.

Without that protection, treat the deletion summary as advisory evidence. **Sniff deletion evidence** checks only that the manifest is well-formed and bound to the current PR head. It doesn't show that the analysis which produced the manifest was truthful. A deployment therefore needs the workflow protected independently and both rulesets active.

## Accepting deletions

Make the checks required in **separate** rulesets. **Sniff analysis** and **Sniff deletion evidence** go in Ruleset 1, which has no bypass list. **Sniff test deletions** goes alone in Ruleset 2. A bypass applies per ruleset, so a bypass of Ruleset 2 can't waive anything else.

A maintainer on Ruleset 2's list reviews the **Sniff test deletions** summary and chooses **Merge → Merge without waiting for requirements (bypass rules)**. GitHub enforces that choice at merge time on the current head and records who bypassed, when and at which SHA, under **Settings → Rules → Insights** (filter _Bypassed_, export CSV). Any new push re-runs every check. A bypass accepts every deletion listed at that head. To accept only some of them, restore the others first. The bypass records the merge, not a per-ID attestation, and it doesn't prove that a human used the account.

> **Warning.** If you make only **Sniff analysis** required, test deletions stop blocking. With `deletions: separate`, all three checks must be required as shown.

### Ruleset 1: Sniff integrity (nobody can bypass it)

Create it under **Settings → Rules → Rulesets → New branch ruleset**, or merge these rules into your existing default-branch ruleset as long as that ruleset has no bypass actors. In the UI, choose **GitHub Actions** as the check source; that fills in `integration_id` (15368 on github.com).

```json
{
  "name": "Sniff integrity",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 1,
        "dismiss_stale_reviews_on_push": true,
        "require_last_push_approval": true,
        "require_code_owner_review": true,
        "required_review_thread_resolution": false
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "required_status_checks": [
          { "context": "Sniff analysis", "integration_id": 15368 },
          { "context": "Sniff deletion evidence", "integration_id": 15368 }
        ]
      }
    }
  ]
}
```

### Ruleset 2: Sniff test deletions (exactly one rule)

```json
{
  "name": "Sniff test deletions",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [{ "actor_type": "Team", "actor_id": 1234567, "bypass_mode": "pull_request" }],
  "rules": [
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "required_status_checks": [{ "context": "Sniff test deletions", "integration_id": 15368 }]
      }
    }
  ]
}
```

Replace `1234567` with your test-owners team ID. Personal repositories have no teams, so name individual people with `"actor_type": "User"` and their user ID (repository rulesets have accepted individual users since May 2026), or use the admin repository role.

### Bypass list rules

- Use only `"bypass_mode": "pull_request"` ("For pull requests only"), which requires a PR and leaves a trail. **Never** use `exempt`: GitHub then doesn't run the rule and writes no bypass audit entry. **Never** use `always`.
- **Never** put a GitHub App (integration), the Copilot coding agent, Dependabot, or a broad role such as write on the list.
- List only people whose credentials no agent holds. GitHub attributes a personal access token, or an App acting on a user's behalf, to that user. An agent holding a listed person's credentials **is** that person to GitHub, and no setting can tell them apart. Give agents their own App or bot identities, and check rule insights.
- If Copilot code review may approve pull requests, keep test paths out of its allowed approval paths. Otherwise Ruleset 1's review could be satisfied by Copilot.

## Limits

- **Solo repositories.** When the only bypass actor is the owner and agents push with the owner's credentials, the acceptance is recorded but not independent. Separation needs a second human.
- **Free private repositories.** Rulesets can't be enforced on private repositories on the Free plan, so Sniff is advisory there with any setup. Public repositories (any plan) and private repositories on Pro, Team or Enterprise are supported.
- **Merge queue: not supported.** Required checks must also report for `merge_group`, and a deletion PR can't pass through the queue. The bypasser would have to merge directly and also bypass the queue ruleset. This path hasn't been verified, so use direct merges.
- **No reason field.** GitHub records who bypassed and when, not why. Ask maintainers to leave a review comment that names the accepted IDs.
- **Workflow edits.** See [Trust boundary](#trust-boundary). Switching from `inline` to `separate` weakens enforcement until both rulesets are active, so install the rulesets first and make the switch through a code-owner-reviewed change. In separate mode the blocking result for eligible test deletions moves from **Sniff analysis** to **Sniff test deletions**. Unless all three checks are required and changes to `.github/workflows` need a required code-owner review, a pull request that switches from `inline` to `separate` can get eligible deletions merged. For workflows written by `sniff init`, the gate-tamper guard reports that switch only as an advisory incomplete-coverage notice, not as weakening. Before switching, require all three checks and protect `.github/workflows` with a required code-owner review.
- **`reporting: checks`.** `deletions: separate` also works there: the API-created **Sniff** check passes, and you still need the two deletion jobs. `sniff init` generates only the `reporting: summary` setup; `sniff init --deletions separate` writes it with both deletion jobs.
