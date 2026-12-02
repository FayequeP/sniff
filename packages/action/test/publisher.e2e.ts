import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildVerdict } from "@sniffci/cli";
import { afterEach, describe, expect, it } from "vitest";
import { archive } from "./helpers/archive.js";

const action = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
const head = "a".repeat(40);
const base = "b".repeat(40);
const directories: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))),
  );
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function value(outputs: string, name: string): string {
  return (
    [...outputs.matchAll(new RegExp(`${name}<<([^\\n]+)\\n([\\s\\S]*?)\\n\\1`, "g"))].at(-1)?.[2] ??
    ""
  );
}

async function harness() {
  const dir = mkdtempSync(join(tmpdir(), "sniff-publisher-test-"));
  directories.push(dir);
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
  const state = {
    report: buildVerdict({ base, head, durationMs: 1 }),
    fail: 0,
    paginate: false,
    calls: [] as { method: string; path: string; body: string }[],
    comments: [] as { id: number; user: { login: string; type: string }; body: string }[],
  };
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
      const method = request.method ?? "";
      const body = Buffer.concat(chunks).toString("utf8");
      state.calls.push({ method, path: url.pathname, body });
      const path = url.pathname;
      response.setHeader("content-type", "application/json");
      let data: unknown;
      if (path.endsWith("/actions/workflows/sniff-analysis.yml")) data = { id: 30 };
      else if (path.endsWith("/actions/runs/100")) data = run;
      else if (path.endsWith("/pulls")) data = [pr];
      else if (path.endsWith("/actions/workflows/30/runs"))
        data = { total_count: 1, workflow_runs: [run] };
      else if (path.endsWith("/actions/runs/100/artifacts"))
        data = {
          total_count: 1,
          artifacts: [
            { id: 123, name: "sniff-report-2-default", expired: false, size_in_bytes: 200 },
          ],
        };
      else if (path.endsWith("/actions/artifacts/123/zip")) {
        const report = archive(
          JSON.stringify({
            schema: "sniff.comment/v1",
            runId: "100",
            attempt: "2",
            head,
            base,
            verdict: state.report,
          }),
        );
        response.setHeader("content-type", "application/zip");
        response.end(report);
        return;
      } else if (path.endsWith("/issues/12/comments") && method === "GET") {
        if (state.paginate && url.searchParams.get("page") !== "2") {
          response.setHeader(
            "link",
            `<http://127.0.0.1:${port}${path}?per_page=100&page=2>; rel="next"`,
          );
          data = state.comments.slice(0, 1);
        } else {
          data = state.paginate ? state.comments.slice(1) : state.comments;
        }
      } else if (path.endsWith("/issues/12/comments") && method === "POST") {
        if (state.fail) {
          response.statusCode = state.fail;
          response.end(JSON.stringify({ message: "denied" }));
          return;
        }
        const comment = {
          id: 10,
          user: { login: "github-actions[bot]", type: "Bot" },
          body: (JSON.parse(body) as { body: string }).body,
        };
        state.comments.push(comment);
        response.statusCode = 201;
        data = comment;
      } else if (path.endsWith("/issues/comments/10") && method === "PATCH") {
        if (state.fail) {
          response.statusCode = state.fail;
          response.end(JSON.stringify({ message: "denied" }));
          return;
        }
        const comment = state.comments.find((item) => item.id === 10);
        if (comment) comment.body = (JSON.parse(body) as { body: string }).body;
        data = comment;
      } else {
        response.statusCode = 404;
        data = { message: "unexpected route" };
      }
      response.end(JSON.stringify(data));
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing server address");
  const port = address.port;
  const event = join(dir, "event.json");
  writeFileSync(event, JSON.stringify({ action: "completed", workflow_run: run }));

  async function execute(operation: "comment-guard" | "comment-publish") {
    const outputs = join(dir, "outputs");
    const summary = join(dir, "summary");
    writeFileSync(outputs, "");
    writeFileSync(summary, "");
    const child = spawn(process.execPath, [action], {
      env: {
        ...process.env,
        GITHUB_API_URL: `http://127.0.0.1:${port}`,
        GITHUB_EVENT_NAME: "workflow_run",
        GITHUB_EVENT_PATH: event,
        GITHUB_OUTPUT: outputs,
        GITHUB_REPOSITORY: "owner/repo",
        GITHUB_STEP_SUMMARY: summary,
        INPUT_TOKEN: "fixture-token",
        INPUT_OPERATION: operation,
        "INPUT_PRODUCER-WORKFLOW": "sniff-analysis.yml",
        INPUT_SCOPES: "default",
        "INPUT_GUARD-PR": "12",
        "INPUT_GUARD-HEAD": head,
        "INPUT_GUARD-BASE": base,
        "INPUT_GUARD-RUN": "100",
        "INPUT_GUARD-ATTEMPT": "2",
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
    return {
      exit,
      log,
      outputs: readFileSync(outputs, "utf8"),
      summary: readFileSync(summary, "utf8"),
    };
  }
  return { state, execute, run, pr, event };
}

describe("packaged comment publisher", () => {
  it("guards, creates, and updates the same comment across pass, fail, and error", async () => {
    const h = await harness();
    const guard = await h.execute("comment-guard");
    expect(guard.exit).toBe(0);
    expect(value(guard.outputs, "allowed")).toBe("true");
    for (const status of ["pass", "fail", "error"] as const) {
      h.state.report = { ...h.state.report, status };
      const result = await h.execute("comment-publish");
      expect(result.exit).toBe(0);
      expect(h.state.comments).toHaveLength(1);
      expect(h.state.comments[0]?.body).toMatch(/^<!-- sniff-pr-comment:v1 -->\n/);
      expect(h.state.comments[0]?.body).toContain(`Verdict: **${status}**`);
      expect(h.state.comments[0]?.body).toContain("unverified PR-produced report");
    }
    expect(h.state.calls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect(h.state.calls.filter((call) => call.method === "PATCH")).toHaveLength(2);
  });

  it("paginates past a spoofed human marker before updating the bot comment", async () => {
    const h = await harness();
    h.state.paginate = true;
    h.state.comments.push(
      {
        id: 1,
        user: { login: "person", type: "User" },
        body: "<!-- sniff-pr-comment:v1 -->\nhuman",
      },
      {
        id: 10,
        user: { login: "github-actions[bot]", type: "Bot" },
        body: "<!-- sniff-pr-comment:v1 -->\nold",
      },
    );
    const result = await h.execute("comment-publish");
    expect(result.exit).toBe(0);
    expect(h.state.comments[0]?.body).toContain("human");
    expect(h.state.comments[1]?.body).toContain("Sniff report");
    expect(
      h.state.calls.filter(
        (call) => call.method === "GET" && call.path.endsWith("/issues/12/comments"),
      ),
    ).toHaveLength(2);
    expect(h.state.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("does not publish for forks or stale heads", async () => {
    const h = await harness();
    h.run.head_repository.full_name = "fork/repo";
    writeFileSync(h.event, JSON.stringify({ action: "completed", workflow_run: h.run }));
    expect(value((await h.execute("comment-guard")).outputs, "allowed")).toBe("false");
    expect((await h.execute("comment-publish")).summary).toContain(
      "Forks use the analysis job summary",
    );
    expect(h.state.calls).toHaveLength(0);
    h.run.head_repository.full_name = "owner/repo";
    h.pr.head.sha = "c".repeat(40);
    writeFileSync(h.event, JSON.stringify({ action: "completed", workflow_run: h.run }));
    await h.execute("comment-publish");
    expect(h.state.calls.some((call) => ["POST", "PATCH"].includes(call.method))).toBe(false);
  });

  it.each([
    { event: [], run: [] },
    { event: [{ number: 13 }], run: [] },
    { event: [{ number: 13 }], run: [{ number: 12 }] },
    { event: [{ number: 12 }], run: [{ number: 13 }] },
  ])("never grants or writes when run associations are absent or conflicting", async (sources) => {
    const h = await harness();
    h.run.pull_requests = sources.run;
    writeFileSync(
      h.event,
      JSON.stringify({
        action: "completed",
        workflow_run: { ...h.run, pull_requests: sources.event },
      }),
    );
    const guard = await h.execute("comment-guard");
    expect(value(guard.outputs, "allowed")).toBe("false");
    await h.execute("comment-publish");
    expect(h.state.calls.some((call) => ["POST", "PATCH"].includes(call.method))).toBe(false);
  });

  it.each([
    { event: [{ number: 12 }], run: [] },
    { event: [], run: [{ number: 12 }] },
  ])(
    "publishes when either trusted source associates the run to the current PR",
    async (sources) => {
      const h = await harness();
      h.run.pull_requests = sources.run;
      writeFileSync(
        h.event,
        JSON.stringify({
          action: "completed",
          workflow_run: { ...h.run, pull_requests: sources.event },
        }),
      );
      expect(value((await h.execute("comment-guard")).outputs, "allowed")).toBe("true");
      await h.execute("comment-publish");
      expect(h.state.comments).toHaveLength(1);
    },
  );

  it.each([403, 404, 429, 500])(
    "downgrades HTTP %s to a warning and job summary",
    async (status) => {
      const h = await harness();
      h.state.fail = status;
      const result = await h.execute("comment-publish");
      expect(result.exit).toBe(0);
      expect(result.log).toContain("could not publish the optional PR comment");
      expect(result.log).not.toContain("fixture-token");
      expect(result.summary).toContain("could not publish the optional comment");
      expect(h.state.calls.some((call) => call.method === "POST")).toBe(true);
    },
  );
});
