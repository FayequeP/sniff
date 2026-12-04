# Accepting honest test deletions

Sniff blocks a pull request that deletes tests. Sometimes a deletion is honest, because the PR removes the behaviour those tests covered. Sniff 1.1 lets a named human accept those deletions **without turning off Sniff and without trusting anything the PR can write**. GitHub's rulesets enforce the decision, not Sniff.

## How it works

Set `deletions: separate` on the Sniff analysis step and add the `Sniff test deletions` job from [sniff-analysis.yml](../examples/workflows/sniff-analysis.yml). After that:

- If a verdict fails **only** because of unambiguous `test_deleted` or `test_file_deleted` findings, the **Sniff analysis** check passes and **Sniff test deletions** fails. Its job summary lists each finding with a stable ID, its rule, file and masked test name, and the head SHA.
- Everything else stays a **Sniff analysis** failure:
  - a kill rate below the threshold;
  - any other blocking weakening rule;
  - `census_unverified`, `weakening_unverified` or `test_parse_failed` findings;
  - a missing or incomplete base or head census;
  - a gate-tamper violation;
  - engine, git and budget errors;
  - a `test_deleted` finding without a test name;
  - duplicate finding IDs, or more than 100 deletions.
- **Sniff test deletions** also fails whenever the analysis job doesn't succeed (failed, cancelled or skipped), or when its outputs are missing or malformed.

`verdict.json`, the `status` output and the PR comment report don't change: the verdict status stays `fail`. Only the analysis step's conclusion and check-run conclusion change. Both jobs work on fork PRs, because job checks need no write token.

A finding ID is the first 16 hex characters of SHA-256 over `sniff.deletion/v1`, the rule, the file and the masked test name. It doesn't depend on line numbers.

## Accepting deletions

Make **both** checks required in **separate** rulesets. Only the deletion ruleset has a bypass list, so a bypass there can't waive anything else. A maintainer on that list reviews the **Sniff test deletions** summary and chooses **Merge → Merge without waiting for requirements (bypass rules)**. GitHub enforces that choice at merge time on the current head and records who bypassed, when and at which SHA, under **Settings → Rules → Insights** (filter *Bypassed*, export CSV). Any new push re-runs both checks.

A bypass accepts every deletion listed at that head. To accept only some of them, restore the others first.

> **Warning.** If you make only **Sniff analysis** required, test deletions stop blocking. With `deletions: separate`, **Sniff test deletions** must be a required check.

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
        "require_code_owner_review": false,
        "required_review_thread_resolution": false
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "required_status_checks": [{ "context": "Sniff analysis", "integration_id": 15368 }]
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
  "bypass_actors": [
    { "actor_type": "Team", "actor_id": 1234567, "bypass_mode": "pull_request" }
  ],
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
- **Workflow edits.** A same-repository PR can edit its own workflow to make either job pass, exactly as it can today. The [static gate-tamper audit](gate-tamper.md) reports a change from `deletions: inline` to `separate` as a weakening. Adopt `separate` through an administrator-approved change.
- **`reporting: checks`.** `deletions: separate` also works there: the API-created **Sniff** check passes, and you still need the **Sniff test deletions** job. `sniff init` doesn't generate this setup yet.
