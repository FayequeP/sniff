"use strict";

const { execFileSync } = require("node:child_process");
const path = require("node:path");

const RECORD_TITLE = "PR gate";
const RECORD = /^base=([0-9a-f]{40}) head=([0-9a-f]{40}) merge=([0-9a-f]{40})$/;
const GATED_WORKFLOWS = ["ci.yml", "python.yml"];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function gate({ github, context, core }) {
  if (context.eventName === "pull_request") {
    const event = context.payload.pull_request;
    let current;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        ({ data: current } = await github.rest.pulls.get({
          ...context.repo,
          pull_number: event.number,
        }));
      } catch {
        current = undefined;
      }
      if (current && current.mergeable !== null) break;
      if (attempt !== 3) await sleep(2000);
    }
    if (
      current?.mergeable !== true ||
      current.base?.ref !== event.base.ref ||
      current.head?.sha !== event.head.sha ||
      current.merge_commit_sha !== process.env.GITHUB_SHA
    ) {
      core.setFailed(
        "The PR snapshot is stale or unverified; rerun the workflow or update the PR.",
      );
      return;
    }
    if (current.draft !== event.draft) {
      core.setFailed("The PR draft state changed after this run started; rerun the workflow.");
      return;
    }
    core.notice(
      `base=${current.base.sha} head=${current.head.sha} merge=${current.merge_commit_sha}`,
      { title: RECORD_TITLE },
    );
  }
  execFileSync("bash", [path.join(__dirname, "ci-paths.sh")], {
    stdio: "inherit",
    env: { ...process.env, DIFF_BASE: context.payload.before ?? "" },
  });
}

async function latestRecords(github, repo, workflow, head) {
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo,
    workflow_id: workflow,
    head_sha: head,
    event: "pull_request",
    per_page: 100,
  });
  const runs = data.workflow_runs.filter((run) => run.head_sha === head);
  if (runs.length === 0) return { records: [] };
  const latest = runs.reduce((a, b) =>
    Date.parse(b.run_started_at ?? b.created_at) > Date.parse(a.run_started_at ?? a.created_at)
      ? b
      : a,
  );
  const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
    ...repo,
    run_id: latest.id,
    filter: "latest",
    per_page: 100,
  });
  const records = [];
  for (const job of jobs) {
    if (job.conclusion === "skipped") continue;
    const annotations = await github.paginate(github.rest.checks.listAnnotations, {
      ...repo,
      check_run_id: job.id,
      per_page: 100,
    });
    for (const annotation of annotations) {
      if (annotation.title !== RECORD_TITLE) continue;
      const match = RECORD.exec(annotation.message ?? "");
      if (match) records.push({ base: match[1], head: match[2], merge: match[3] });
    }
  }
  return { run: latest, records };
}

async function checkBase({ github, context, core }) {
  const { data: pr } = await github.rest.pulls.get({
    ...context.repo,
    pull_number: context.payload.pull_request.number,
  });
  const problems = [];
  for (const workflow of GATED_WORKFLOWS) {
    const { run, records } = await latestRecords(github, context.repo, workflow, pr.head.sha);
    if (records.length === 0) {
      problems.push(`${workflow}: no verified PR gate on head ${pr.head.sha} yet`);
    } else if (!records.every((r) => r.base === pr.base.sha && r.head === pr.head.sha)) {
      const bases = [...new Set(records.map((r) => r.base))].join(", ");
      problems.push(
        `${workflow}: run ${run.id} verified base ${bases}, but the PR base is now ${pr.base.sha}`,
      );
    }
  }
  if (problems.length > 0) {
    core.setFailed(
      `CI has not passed its PR gate for the current base and head. Push a commit (merge ${pr.base.ref}) to rerun CI. ${problems.join("; ")}`,
    );
  }
}

module.exports = gate;
module.exports.checkBase = checkBase;
