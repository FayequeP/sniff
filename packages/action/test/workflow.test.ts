import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const example = (name: string) =>
  readFileSync(
    fileURLToPath(new URL(`../../../examples/workflows/${name}.yml`, import.meta.url)),
    "utf8",
  );

it("keeps analysis read-only and uploads attempt-bound reports after failure", () => {
  const workflow = example("sniff-analysis");
  expect(workflow).toContain("persist-credentials: false");
  expect(workflow).toContain("operation: gate-guard");
  expect(workflow).toContain("needs: guard");
  expect(workflow).toContain("reporting: summary");
  expect(workflow).toContain(
    "always() && github.event.pull_request.head.repo.full_name == github.repository",
  );
  expect(workflow).toContain(`sniff-report-\${{ github.run_attempt }}-default`);
  expect(workflow).not.toMatch(/(?:checks|pull-requests|issues|id-token): write/);
  const [analysis, upload] = workflow.split(
    "      - name: Upload report for the optional publisher",
  );
  expect(analysis).not.toContain("continue-on-error");
  expect(upload).toContain("continue-on-error: true");
  expect(workflow.match(/continue-on-error:/g)).toHaveLength(1);
});

it("starts a serialized write-token job only after the read-only PR guard", () => {
  const workflow = example("sniff-comment");
  const [guard, publish] = workflow.split("\n  publish:\n");
  expect(guard).toContain("workflow_run:");
  expect(guard).toContain("operation: comment-guard");
  expect(guard).toContain("operation: gate-guard");
  expect(guard).not.toContain("pull-requests: write");
  expect(publish).toContain(
    "needs.guard.result == 'success' && needs.guard.outputs.allowed == 'true'",
  );
  expect(publish).toContain(
    `group: sniff-comment-\${{ github.repository }}-\${{ needs.guard.outputs.pr }}`,
  );
  expect(publish).toContain("pull-requests: write");
  expect(publish).toContain(`guard-evidence: \${{ needs.guard.outputs.evidence }}`);
  expect(publish).not.toContain("checks: write");
  expect(publish).not.toContain("checkout@");
});

it("keeps the default example inline and isolates the opt-in deletion jobs", () => {
  expect(example("sniff-analysis")).not.toContain("deletions");
  const workflow = example("sniff-analysis-deletions");
  const [analysis, rest] = workflow.split("\n  deletions:\n");
  const [deletions, evidence] = (rest ?? "").split("\n  evidence:\n");
  expect(analysis).toContain("deletions: separate");
  expect(analysis).toContain("deletion-findings: ${{ steps.sniff.outputs.deletion-findings }}");
  for (const [job, name, operation] of [
    [evidence, "Sniff deletion evidence", "deletion-evidence"],
    [deletions, "Sniff test deletions", "deletion-gate"],
  ] as const) {
    expect(job).toContain(`name: ${name}`);
    expect(job).toContain("needs: analysis");
    expect(job).toContain("if: ${{ always() }}");
    expect(job).toContain("permissions: {}");
    expect(job).toContain(`operation: ${operation}`);
    expect(job).toContain("analysis-result: ${{ needs.analysis.result }}");
    expect(job).not.toContain("checkout@");
    expect(job).not.toContain("continue-on-error");
  }
});
