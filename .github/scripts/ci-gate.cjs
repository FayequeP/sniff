"use strict";

const { execFileSync } = require("node:child_process");
const path = require("node:path");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = async ({ github, context, core }) => {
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
  }
  execFileSync("bash", [path.join(__dirname, "ci-paths.sh")], {
    stdio: "inherit",
    env: { ...process.env, DIFF_BASE: context.payload.before ?? "" },
  });
};
