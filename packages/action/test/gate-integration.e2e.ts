import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildVerdict } from "@sniffci/cli";
import { expect, it } from "vitest";
import { createRepo } from "../../cli/test/helpers/repo.js";
import { archive } from "./helpers/archive.js";

it("publishes real base-anchored guard findings as advisory, separately from the PR report", async () => {
  const repo = createRepo();
  const root = mkdtempSync(join(tmpdir(), "sniff-gate-integration-"));
  const bin = join(root, "bin");
  const marker = join(root, "executed");
  const policy = (minimumThreshold: number) =>
    JSON.stringify({
      version: 1,
      minimumThreshold,
      failOnWeakening: true,
      requireMutation: true,
      mode: "gate",
      workflows: [{ path: ".github/workflows/sniff.yml", job: "quality", step: "sniff" }],
    });
  repo.write(".sniff-policy.json", policy(0.8));
  const workflow =
    "name: Test\non: pull_request\njobs:\n  quality:\n    runs-on: ubuntu-latest\n    steps:\n      - id: sniff\n        uses: FayequeP/sniff@v1\n        with:\n          threshold: 0.9\n";
  repo.write(".github/workflows/sniff.yml", workflow);
  const base = repo.commit("base");
  repo.write(".sniff-policy.json", policy(0.2));
  repo.write(".github/workflows/sniff.yml", `${workflow}      - run: node untrusted.cjs\n`);
  repo.write("untrusted.cjs", `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`);
  const head = repo.commit("candidate");
  const candidate = repo
    .git("commit-tree", `${head}^{tree}`, "-p", base, "-p", head, "-m", "merge candidate")
    .trim();
  repo.git("update-ref", "refs/pull/12/merge", candidate);
  mkdirSync(bin);
  cpSync(fileURLToPath(new URL("../../../dist", import.meta.url)), join(root, "dist"), {
    recursive: true,
  });
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh\nif [ "$1" = remote ] && [ "$2" = add ] && [ "$3" = origin ]; then\n  exec "${git}" remote add origin "$SNIFF_TEST_GIT_REMOTE"\nfi\nexec "${git}" "$@"\n`,
  );
  chmodSync(join(bin, "git"), 0o755);
  const run = {
    id: 100,
    workflow_id: 30,
    run_attempt: 2,
    run_number: 7,
    event: "pull_request",
    status: "completed",
    conclusion: "success",
    head_sha: head,
    head_branch: "feature",
    repository: { full_name: "owner/repo" },
    head_repository: { full_name: "owner/repo" },
    pull_requests: [{ number: 12 }],
  };
  const pr = {
    number: 12,
    state: "open",
    head: { ref: "feature", sha: head, repo: { full_name: "owner/repo" } },
    base: { sha: base, repo: { full_name: "owner/repo" } },
  };
  const artifact = archive(
    JSON.stringify({
      schema: "sniff.comment/v1",
      runId: "100",
      attempt: "2",
      base,
      head,
      verdict: {
        ...buildVerdict({ base, head, durationMs: 1 }),
        gateTamper: "forged_guard_marker",
      },
    }),
  );
  const comments: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const path = new URL(request.url ?? "/", "http://localhost").pathname;
      response.setHeader("content-type", "application/json");
      let data: unknown;
      if (path.endsWith("/actions/workflows/sniff-analysis.yml")) data = { id: 30 };
      else if (path.endsWith("/actions/runs/100")) data = run;
      else if (path.endsWith("/pulls/12")) data = pr;
      else if (path.endsWith("/pulls")) data = [pr];
      else if (path.endsWith("/actions/workflows/30/runs"))
        data = { total_count: 1, workflow_runs: [run] };
      else if (path.endsWith("/actions/runs/100/artifacts"))
        data = {
          total_count: 1,
          artifacts: [
            {
              id: 123,
              name: "sniff-report-2-default",
              expired: false,
              size_in_bytes: artifact.length,
            },
          ],
        };
      else if (path.endsWith("/actions/artifacts/123/zip")) {
        response.setHeader("content-type", "application/zip");
        response.end(artifact);
        return;
      } else if (path.endsWith("/issues/12/comments") && request.method === "GET") data = [];
      else if (path.endsWith("/issues/12/comments") && request.method === "POST") {
        const { body } = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { body: string };
        comments.push(body);
        response.statusCode = 201;
        data = { id: 1, body };
      } else {
        response.statusCode = 404;
        data = { message: "unexpected route" };
      }
      response.end(JSON.stringify(data));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing server address");
    const port = address.port;
    const event = join(root, "event.json");
    writeFileSync(event, JSON.stringify({ action: "completed", workflow_run: run }));
    const dist = join(root, "dist/index.js");
    async function execute(operation: string, inputs: Record<string, string> = {}) {
      const outputs = join(root, `${operation}-outputs`);
      const summary = join(root, `${operation}-summary`);
      writeFileSync(outputs, "");
      writeFileSync(summary, "");
      const child = spawn(process.execPath, [dist], {
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          SNIFF_TEST_GIT_REMOTE: `file://${repo.dir}`,
          GITHUB_API_URL: `http://127.0.0.1:${port}`,
          GITHUB_EVENT_NAME: "workflow_run",
          GITHUB_EVENT_PATH: event,
          GITHUB_REPOSITORY: "owner/repo",
          GITHUB_OUTPUT: outputs,
          GITHUB_STEP_SUMMARY: summary,
          INPUT_OPERATION: operation,
          INPUT_TOKEN: "fixture-token",
          "INPUT_PRODUCER-WORKFLOW": "sniff-analysis.yml",
          ...inputs,
        },
      });
      let log = "";
      child.stdout.on("data", (chunk: Buffer) => {
        log += chunk.toString();
      });
      child.stderr.on("data", (chunk: Buffer) => {
        log += chunk.toString();
      });
      const exit = await new Promise<number | null>((resolve, reject) => {
        child.on("error", reject);
        child.on("close", resolve);
      });
      const text = readFileSync(outputs, "utf8");
      const output = (name: string) =>
        [...text.matchAll(new RegExp(`${name}<<([^\\n]+)\\n([\\s\\S]*?)\\n\\1`, "g"))].at(
          -1,
        )?.[2] ?? "";
      return { exit, log, output, summary: readFileSync(summary, "utf8") };
    }
    const binding = await execute("comment-guard");
    expect(binding.exit, binding.log).toBe(0);
    expect(binding.output("allowed")).toBe("true");
    const guardInputs = {
      "INPUT_GUARD-PR": binding.output("pr"),
      "INPUT_GUARD-HEAD": binding.output("head"),
      "INPUT_GUARD-BASE": binding.output("base-sha"),
    };
    const guard = await execute("gate-guard", { ...guardInputs, "INPUT_REQUIRE-POLICY": "true" });
    expect(guard.exit, guard.log).toBe(0);
    expect(guard.output("gate-status")).toBe("complete");
    const evidence = JSON.parse(guard.output("gate-evidence"));
    expect(evidence).toMatchObject({
      baseSha: base,
      headSha: head,
      candidateSha: candidate,
      policy: "enrolled",
    });
    expect(evidence.findings).toContainEqual(
      expect.objectContaining({ kind: "violation", surface: "policy" }),
    );
    expect(guard.summary).toContain("Coverage is incomplete; findings are advisory");
    const publish = await execute("comment-publish", {
      ...guardInputs,
      "INPUT_GUARD-RUN": binding.output("run-id"),
      "INPUT_GUARD-ATTEMPT": binding.output("run-attempt"),
      "INPUT_GUARD-EVIDENCE": guard.output("gate-evidence"),
      INPUT_SCOPES: "default",
    });
    expect(publish.exit, publish.log).toBe(0);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain("potential violation; advisory");
    expect(comments[0]).toContain("lowers the minimum mutation threshold");
    expect(comments[0]).toContain("unverified PR-produced report");
    expect(comments[0]).not.toContain("forged_guard_marker");
    expect(() => readFileSync(marker)).toThrow();
    execFileSync(process.execPath, [join(repo.dir, "untrusted.cjs")]);
    expect(readFileSync(marker, "utf8")).toBe("ran");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    repo.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
