import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildVerdict, type Verdict } from "../../cli/src/verdict.js";
import {
  censusExpectations,
  unobservableFixtures,
} from "../../cli/test/fixtures/census-expectations.js";
import {
  addFailingPytestBaseline,
  buildFixtureRepo,
  FIXTURES_DIR,
  type FixtureRepo,
  installFixtureRunner,
  listFixtures,
  ruleSet,
} from "../../cli/test/fixtures/harness.js";
import { cannedReport, installFakeStryker } from "../../cli/test/helpers/fake-stryker.js";
import { createRepo } from "../../cli/test/helpers/repo.js";

const sourceDist = fileURLToPath(new URL("../../../dist", import.meta.url));
const directories: string[] = [];
const servers: Server[] = [];
const hasMutmut =
  spawnSync("python3", ["-I", "-c", "import mutmut"], { encoding: "utf8" }).status === 0;

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))),
  );
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function output(contents: string, name: string): string {
  const match = contents.match(new RegExp(`${name}<<([^\\n]+)\\n([\\s\\S]*?)\\n\\1`));
  return match?.[2] ?? "";
}

async function execute(
  fork: boolean,
  name = "weakening-py-assertions-removed",
  mode = "gate",
  denied = false,
  install = true,
  options: {
    prHead?: "missing" | "null" | "invalid" | "no-payload";
    eventName?: "pull_request" | "push";
    omitAsset?: string;
    errorMarker?: string;
    reporting?: "checks" | "summary";
    emptyToken?: boolean;
    overridePrBase?: boolean;
    fakeReport?: { bytes: number; fail: boolean };
    denyReportWrite?: boolean;
    threshold?: string;
    deletions?: "inline" | "separate";
  } = {},
) {
  let fixture: Pick<FixtureRepo, "repo" | "base" | "head">;
  if (name === "synthetic-jest" || name === "synthetic-jest-setup") {
    const setup = name === "synthetic-jest-setup";
    const repo = createRepo();
    repo.write(".gitignore", "node_modules/\n");
    repo.write(
      "package.json",
      JSON.stringify({
        private: true,
        devDependencies: { jest: "30.5.2" },
        ...(setup ? { jest: { setupFilesAfterEnv: ["<rootDir>/setup.js"] } } : {}),
      }),
    );
    if (setup) repo.write("setup.js", 'process.env.READY = "1";\n');
    repo.write(
      "math.test.js",
      'test("adds", () => { expect(2 + 3).toBe(5); expect(-1 + 1).toBe(0); });\n',
    );
    const base = repo.commit("base");
    repo.write("math.test.js", 'test("adds", () => { expect(2 + 3).toBe(5); });\n');
    const head = repo.commit("head");
    fixture = { repo, base, head };
  } else if (name === "synthetic-mocha") {
    const repo = createRepo();
    cpSync(
      fileURLToPath(new URL("../../../fixtures/census-mocha/base/", import.meta.url)),
      repo.dir,
      {
        recursive: true,
      },
    );
    const base = repo.commit("base");
    const source = readFileSync(join(repo.dir, "src/add.js"), "utf8");
    if (!source.includes("return left + right;")) throw new Error("Unexpected Mocha fixture");
    repo.write("src/add.js", source.replace("return left + right;", "return left + right + 0;"));
    const head = repo.commit("head");
    fixture = { repo, base, head };
  } else if (name === "synthetic-120") {
    const repo = createRepo();
    repo.write("package.json", '{"type":"module"}');
    repo.write("src/example.ts", "export const before = 0;\n");
    const base = repo.commit("base");
    const source = Array.from({ length: 120 }, (_, i) => `export const value${i} = ${i};`).join(
      "\n",
    );
    const fakeSecret = `ghp_${"Z".repeat(36)}`;
    repo.write("src/example.ts", source);
    repo.write(
      "canned.json",
      cannedReport(
        "src/example.ts",
        source,
        Array.from({ length: 120 }, (_, i) => ({
          mutatorName: "NumberLiteral",
          replacement: fakeSecret,
          status: "Survived",
          location: { start: { line: i + 1, column: 1 }, end: { line: i + 1, column: 2 } },
        })),
      ),
    );
    const head = repo.commit("head");
    installFakeStryker(repo.dir);
    appendFileSync(
      join(repo.dir, "node_modules/@stryker-mutator/core/bin/stryker.mjs"),
      `\nfs.writeFileSync(${JSON.stringify(join(repo.dir, "token-probe.json"))}, JSON.stringify(["INPUT_TOKEN", "GITHUB_TOKEN", "GH_TOKEN", "CUSTOM_TOKEN", "ACTIONS_RUNTIME_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_TOKEN"].filter((key) => process.env[key] !== undefined)));\nprocess.stderr.write(${JSON.stringify(fakeSecret)});\n`,
    );
    fixture = { repo, base, head };
  } else {
    fixture = buildFixtureRepo(name);
  }
  directories.push(fixture.repo.dir);
  if (options.errorMarker) addFailingPytestBaseline(fixture);
  let suiteMs = 0;
  if (install && name !== "synthetic-120") installFixtureRunner(fixture.repo.dir);
  if (name === "ts-vitest-weak") {
    const started = performance.now();
    const suite = spawnSync("npm", ["test"], { cwd: fixture.repo.dir, stdio: "ignore" });
    suiteMs = Math.round(performance.now() - started);
    if (suite.status !== 0) throw new Error("Fixture suite failed");
  }
  const dir = mkdtempSync(join(tmpdir(), "sniff-action-test-"));
  directories.push(dir);
  cpSync(sourceDist, join(dir, "dist"), { recursive: true });
  if (options.omitAsset) rmSync(join(dir, "dist", options.omitAsset));
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  if (options.fakeReport) {
    const fake = buildVerdict({
      base: fixture.base,
      head: fixture.head,
      counts: {
        killed: options.fakeReport.fail ? 0 : 5,
        survived: options.fakeReport.fail ? 5 : 0,
        noCoverage: 0,
        excluded: 0,
      },
      durationMs: 1,
    });
    const envelope = {
      schema: "sniff.comment/v1",
      runId: "12345",
      attempt: "2",
      base: fixture.base,
      head: fixture.head,
      verdict: fake,
    };
    let remaining = options.fakeReport.bytes - Buffer.byteLength(`${JSON.stringify(envelope)}\n`);
    while (remaining > 0) {
      const item = { file: "src/example.ts", lines: [1], reason: "" };
      const overhead = Buffer.byteLength(JSON.stringify(item)) + (fake.skipped.length ? 1 : 0);
      const nextOverhead = Buffer.byteLength(JSON.stringify(item)) + 1;
      let content = Math.min(2000, remaining - overhead);
      const rest = remaining - overhead - content;
      if (rest > 0 && rest < nextOverhead) content -= nextOverhead - rest;
      if (content < 0) throw new Error("Invalid synthetic report size");
      item.reason = "🐕".repeat(Math.floor(content / 4)) + "x".repeat(content % 4);
      fake.skipped.push(item);
      remaining -= overhead + content;
    }
    if (Buffer.byteLength(`${JSON.stringify(envelope)}\n`) !== options.fakeReport.bytes)
      throw new Error("Synthetic report size mismatch");
    writeFileSync(
      join(dir, "dist/cli/dist/main.js"),
      `process.stdout.write(${JSON.stringify(JSON.stringify(fake))}); process.exitCode = ${options.fakeReport.fail ? 1 : 0};`,
    );
  }
  if (options.denyReportWrite) {
    writeFileSync(
      join(dir, "deny-report.cjs"),
      `const fs = require('node:fs'); const write = fs.writeFileSync; fs.writeFileSync = function(path, ...args) { if (typeof path === 'string' && path.endsWith('/report.json')) throw new Error('simulated optional report write failure'); return write.call(this, path, ...args); }; require('node:module').syncBuiltinESMExports();`,
    );
  }
  const calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      calls.push({ method: request.method ?? "", path: request.url ?? "", body });
      response.setHeader("content-type", "application/json");
      response.statusCode = fork || denied ? 403 : request.method === "POST" ? 201 : 200;
      response.end(
        JSON.stringify(
          fork || denied ? { message: "Resource not accessible by integration" } : { id: 456 },
        ),
      );
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No server address");
  const event = join(dir, "event.json");
  const eventName = options.eventName ?? "pull_request";
  const prHeadSha =
    options.prHead === "null" ? null : options.prHead === "invalid" ? "invalid" : fixture.head;
  const workflowSha = options.prHead
    ? fixture.repo
        .git(
          "commit-tree",
          `${fixture.head}^{tree}`,
          "-p",
          fixture.base,
          "-p",
          fixture.head,
          "-m",
          "synthetic merge",
        )
        .trim()
    : eventName === "push"
      ? fixture.head
      : "a".repeat(40);
  writeFileSync(
    event,
    JSON.stringify(
      eventName === "push" || options.prHead === "no-payload"
        ? {}
        : {
            pull_request: {
              head: {
                ...(options.prHead === "missing" ? {} : { sha: prHeadSha }),
                repo: { full_name: fork ? "fork/repo" : "owner/repo" },
              },
              base: { sha: fixture.base, repo: { full_name: "owner/repo" } },
            },
          },
    ),
  );
  const outputs = join(dir, "outputs");
  const summary = join(dir, "summary");
  writeFileSync(outputs, "");
  writeFileSync(summary, "");
  const token = "ghs_mock_fixture_token_012345678901234567890";
  const started = performance.now();
  const child = spawn(process.execPath, [join(dir, "dist", "index.js")], {
    cwd: fixture.repo.dir,
    env: {
      ...process.env,
      GITHUB_API_URL: `http://127.0.0.1:${address.port}`,
      GITHUB_EVENT_NAME: eventName,
      GITHUB_EVENT_PATH: event,
      GITHUB_OUTPUT: outputs,
      GITHUB_REPOSITORY: "owner/repo",
      GITHUB_SHA: workflowSha,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_WORKSPACE: fixture.repo.dir,
      INPUT_TOKEN: options.emptyToken ? "" : token,
      INPUT_MODE: mode,
      INPUT_REPORTING: options.reporting ?? "checks",
      ...(options.threshold === undefined ? {} : { INPUT_THRESHOLD: options.threshold }),
      ...(options.deletions === undefined ? {} : { INPUT_DELETIONS: options.deletions }),
      INPUT_BASE: eventName === "push" ? fixture.base : options.overridePrBase ? fixture.head : "",
      GITHUB_TOKEN: token,
      GH_TOKEN: token,
      CUSTOM_TOKEN: token,
      ACTIONS_RUNTIME_TOKEN: token,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: token,
      RUNNER_TEMP: dir,
      GITHUB_RUN_ID: "12345",
      GITHUB_RUN_ATTEMPT: "2",
      ...(options.denyReportWrite
        ? {
            NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=${join(dir, "deny-report.cjs")}`,
          }
        : {}),
      ...(options.errorMarker ? { SNIFF_TEST_SYNTHETIC_VALUE: options.errorMarker } : {}),
    },
  });
  let log = "";
  child.stdout.on("data", (data: Buffer) => {
    log += data.toString();
  });
  child.stderr.on("data", (data: Buffer) => {
    log += data.toString();
  });
  const exit = await new Promise<number | null>((done, fail) => {
    child.on("error", fail);
    child.on("close", done);
  });
  return {
    calls,
    exit,
    fixture,
    log,
    outputs: readFileSync(outputs, "utf8"),
    summary: readFileSync(summary, "utf8"),
    suiteMs,
    actionMs: Math.round(performance.now() - started),
    token,
  };
}

describe("isolated Action bundle integration", () => {
  it("does not duplicate Babel traversal in the Action wrapper", () => {
    const action = readFileSync(join(sourceDist, "action.js"), "utf8");
    expect(action).not.toContain("@babel/traverse");
  });

  it.runIf(hasMutmut)(
    "keeps failing pytest diagnostics out of all Action outputs",
    { timeout: 120_000 },
    async () => {
      const marker = "synthetic_runtime_marker_8f54c70e";
      const result = await execute(false, "py-pytest-strong", "gate", false, true, {
        errorMarker: marker,
      });
      expect(result.exit).not.toBe(0);
      expect(output(result.outputs, "status")).toBe("error");
      const verdict = readFileSync(output(result.outputs, "verdict-path"), "utf8");
      expect(JSON.parse(verdict)).toMatchObject({
        status: "error",
        error: {
          code: "engine_failed",
          message: "Inspect the local engine logs, then rerun Sniff.",
        },
      });
      expect(
        verdict + result.log + result.outputs + result.summary + JSON.stringify(result.calls),
      ).not.toContain(marker);
    },
  );
  it.each(["missing", "null", "invalid", "no-payload"] as const)(
    "fails before creating a check when the PR head is %s",
    { timeout: 30_000 },
    async (prHead) => {
      const result = await execute(false, "weakening-clean-refactor", "gate", false, false, {
        prHead,
      });
      expect(result.exit).toBe(1);
      expect(result.calls).toEqual([]);
      expect(result.log).toContain(
        "Pull request head SHA is missing or invalid; no check was created.",
      );
      expect(output(result.outputs, "status")).toBe("error");
      expect(output(result.outputs, "check-run-id")).toBe("");
      expect(output(result.outputs, "verdict-path")).toBe("");
    },
  );

  it("uses the workflow SHA for non-PR events", { timeout: 120_000 }, async () => {
    const result = await execute(false, "weakening-clean-refactor", "gate", false, true, {
      eventName: "push",
    });
    expect(result.exit).toBe(1);
    expect(result.calls[0]?.body).toMatchObject({ head_sha: result.fixture.head });
    expect(result.calls.at(-1)?.body).toMatchObject({ status: "completed", conclusion: "failure" });
    const verdict = JSON.parse(
      readFileSync(output(result.outputs, "verdict-path"), "utf8"),
    ) as Verdict;
    expect(verdict.census?.base.state).toBe("ok");
    expect(verdict.census?.head.state).toBe("ok");
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_deleted", severity: "error", test: "math > adds" }),
    );
  });

  it("runs a real fixture and reports the PR head, outputs and annotations", {
    timeout: 30_000,
  }, async () => {
    const result = await execute(false);
    expect(result.exit).toBe(1);
    expect(result.log).not.toContain(result.token);
    expect(JSON.stringify(result.calls)).not.toContain(result.token);
    expect(result.calls.map(({ method }) => method)).toEqual(["POST", "PATCH"]);
    expect(result.calls[0]?.body).toMatchObject({
      name: "Sniff",
      head_sha: result.fixture.head,
      status: "in_progress",
    });
    expect(result.calls[1]?.body).toMatchObject({ status: "completed", conclusion: "failure" });
    const body = result.calls[1]?.body as {
      output: { annotations: { path: string; start_line: number }[] };
    };
    expect(body.output.annotations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "tests/test_calc.py", start_line: 8 }),
      ]),
    );
    expect(output(result.outputs, "status")).toBe("fail");
    expect(output(result.outputs, "kill-rate")).toBe("");
    expect(output(result.outputs, "check-run-id")).toBe("456");
    const verdictPath = output(result.outputs, "verdict-path");
    const verdict = JSON.parse(readFileSync(verdictPath, "utf8")) as Verdict;
    expect(verdict).toMatchObject({
      status: "fail",
      head: result.fixture.head,
    });
    expect(verdict.census?.base.state).toBe("ok");
    expect(verdict.census?.head.state).toBe("ok");
    expect(verdict.census?.base.tests).toContainEqual(
      expect.objectContaining({ name: "test_add", runner: "pytest", assertions: 2 }),
    );
    expect(verdict.census?.head.tests).toContainEqual(
      expect.objectContaining({ name: "test_add", runner: "pytest", assertions: 1 }),
    );
  });

  it.each([
    ["Vitest", "weakening-js-assertions-removed", "math > adds", "vitest"],
    ["Jest", "synthetic-jest", "adds", "jest"],
  ])(
    "runs a supervised %s census from the copied bundle",
    {
      timeout: 180_000,
    },
    async (_label, fixture, test, runner) => {
      const result = await execute(false, fixture);
      expect(result.exit, result.log).toBe(1);
      expect(output(result.outputs, "status")).toBe("fail");
      const verdict = JSON.parse(
        readFileSync(output(result.outputs, "verdict-path"), "utf8"),
      ) as Verdict;
      expect(verdict.head).toBe(result.fixture.head);
      expect(result.calls[0]?.body).toMatchObject({ head_sha: result.fixture.head });
      expect(result.calls.at(-1)?.body).toMatchObject({
        status: "completed",
        conclusion: "failure",
      });
      expect(verdict.census?.base.state).toBe("ok");
      expect(verdict.census?.head.state).toBe("ok");
      expect(verdict.census?.base.tests).toContainEqual(
        expect.objectContaining({ name: test, runner, assertions: 2 }),
      );
      expect(verdict.census?.head.tests).toContainEqual(
        expect.objectContaining({ name: test, runner, assertions: 1 }),
      );
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", severity: "error", test }),
      );
    },
  );

  it.each(["inline", "separate"] as const)(
    "keeps a removal-rule sign-off block in the analysis check in %s deletions mode",
    { timeout: 180_000 },
    async (deletions) => {
      const result = await execute(false, "synthetic-jest-setup", "gate", false, true, {
        deletions,
      });
      expect(result.exit, result.log).toBe(1);
      expect(output(result.outputs, "status")).toBe("fail");
      expect(output(result.outputs, "deletion-count")).toBe("0");
      expect(result.calls.at(-1)?.body).toMatchObject({
        status: "completed",
        conclusion: "failure",
      });
      const verdict = JSON.parse(
        readFileSync(output(result.outputs, "verdict-path"), "utf8"),
      ) as Verdict;
      expect(verdict.census?.base.state).toBe("ok");
      expect(verdict.census?.head.state).toBe("ok");
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "error",
          test: "adds",
          detail: expect.stringContaining("(base line 1 `expect(-1 + 1).toBe(0);`)"),
        }),
      );
      expect(
        verdict.weakening
          .filter((finding) => finding.severity === "error")
          .map((finding) => finding.rule),
      ).toEqual(["assertions_removed"]);
    },
  );

  it("marks a removal-rule sign-off block neutral in advisory mode", {
    timeout: 180_000,
  }, async () => {
    const result = await execute(false, "synthetic-jest-setup", "advisory");
    expect(result.exit, result.log).toBe(0);
    expect(output(result.outputs, "status")).toBe("fail");
    expect(result.calls.at(-1)?.body).toMatchObject({ conclusion: "neutral", status: "completed" });
  });

  it("runs a supervised Mocha census and mutation from the copied bundle", {
    timeout: 180_000,
  }, async () => {
    const result = await execute(false, "synthetic-mocha", "gate", false, true, {
      reporting: "summary",
      threshold: "0",
    });
    expect(result.exit, result.log).toBe(0);
    const verdict = JSON.parse(
      readFileSync(output(result.outputs, "verdict-path"), "utf8"),
    ) as Verdict;
    expect(verdict).toMatchObject({
      status: "pass",
      head: result.fixture.head,
      tool: { engines: { stryker: "10.1.1" } },
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.score.killed).toBeGreaterThan(0);
    expect(verdict.census?.head.tests).toContainEqual(
      expect.objectContaining({
        name: expect.stringContaining("adds positive numbers"),
        assertions: null,
      }),
    );
  });

  it("fails closed if the bundled census worker is missing", {
    timeout: 180_000,
  }, async () => {
    const result = await execute(false, "weakening-js-assertions-removed", "gate", false, true, {
      omitAsset: "dist/census/js-attribution.js",
    });
    expect(result.exit).toBe(1);
    expect(output(result.outputs, "status")).toBe("error");
    const verdict = JSON.parse(
      readFileSync(output(result.outputs, "verdict-path"), "utf8"),
    ) as Verdict;
    expect(verdict.error?.code).toBe("census_unverified");
    expect(verdict.census?.base.state).toBe("unverified");
    expect(result.calls.at(-1)?.body).toMatchObject({ conclusion: "failure", status: "completed" });
  });

  it.each([false, true])(
    "preserves a fail=%s verdict when the optional report cannot be written",
    {
      timeout: 30_000,
    },
    async (fail) => {
      const result = await execute(false, "synthetic-120", "gate", false, false, {
        reporting: "summary",
        fakeReport: { bytes: 1024, fail },
        denyReportWrite: true,
      });
      expect(result.exit).toBe(fail ? 1 : 0);
      expect(output(result.outputs, "status")).toBe(fail ? "fail" : "pass");
      expect(output(result.outputs, "comment-path")).toBe("");
      expect(result.log).toContain("could not create the optional PR report");
      expect(readFileSync(output(result.outputs, "verdict-path"), "utf8")).toContain('"skipped"');
    },
  );

  it("falls back to the job summary on a read-only fork token", { timeout: 30_000 }, async () => {
    const result = await execute(true);
    expect(result.exit).toBe(1);
    expect(result.calls.map(({ method }) => method)).toEqual(["POST"]);
    expect(result.summary).toContain("assertions\\_removed");
    expect(result.log).toContain("using the job summary");
    expect(result.log).not.toContain(result.token);
    expect(output(result.outputs, "status")).toBe("fail");
    expect(output(result.outputs, "check-run-id")).toBe("");
  });

  it.each([false, true])(
    "uses summary-only reporting without a Checks API call for fork=%s",
    { timeout: 30_000 },
    async (fork) => {
      const result = await execute(fork, "synthetic-120", "gate", false, false, {
        reporting: "summary",
      });
      expect(result.exit).toBe(1);
      expect(result.calls).toEqual([]);
      expect(output(result.outputs, "status")).toBe("fail");
      expect(output(result.outputs, "check-run-id")).toBe("");
      expect(result.summary).toContain("src/example.ts");
      const report = JSON.parse(readFileSync(output(result.outputs, "comment-path"), "utf8"));
      expect(report).toMatchObject({
        schema: "sniff.comment/v1",
        runId: "12345",
        attempt: "2",
        base: result.fixture.base,
        head: result.fixture.head,
        verdict: { status: "fail", head: result.fixture.head },
      });
      expect(JSON.stringify(report)).not.toContain(result.token);
    },
  );

  it("allows summary-only analysis without a token", { timeout: 30_000 }, async () => {
    const result = await execute(false, "synthetic-120", "gate", false, false, {
      reporting: "summary",
      emptyToken: true,
    });
    expect(result.exit).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.summary).toContain("src/example.ts");
    expect(output(result.outputs, "status")).toBe("fail");
  });

  it("does not create a comment envelope for a different PR base", {
    timeout: 30_000,
  }, async () => {
    const result = await execute(false, "synthetic-120", "gate", false, false, {
      reporting: "summary",
      overridePrBase: true,
    });
    expect(result.calls).toEqual([]);
    expect(output(result.outputs, "comment-path")).toBe("");
  });

  it.each([
    { bytes: 1024 * 1024, fail: false, uploaded: true },
    { bytes: 1024 * 1024 + 1, fail: false, uploaded: false },
    { bytes: 1024 * 1024 + 1, fail: true, uploaded: false },
  ])(
    "bounds optional UTF-8 reports without changing a $fail verdict",
    {
      timeout: 60_000,
    },
    async ({ bytes, fail, uploaded }) => {
      const result = await execute(false, "synthetic-120", "gate", false, false, {
        reporting: "summary",
        fakeReport: { bytes, fail },
      });
      expect(result.exit).toBe(fail ? 1 : 0);
      expect(output(result.outputs, "status")).toBe(fail ? "fail" : "pass");
      expect(result.calls).toEqual([]);
      const path = output(result.outputs, "comment-path");
      expect(Boolean(path)).toBe(uploaded);
      if (uploaded) expect(Buffer.byteLength(readFileSync(path, "utf8"))).toBe(bytes);
      expect(readFileSync(output(result.outputs, "verdict-path"), "utf8")).toContain('"skipped"');
    },
  );

  it("marks ordinary failures neutral in advisory mode", { timeout: 30_000 }, async () => {
    const result = await execute(false, undefined, "advisory");
    expect(result.exit).toBe(0);
    expect(output(result.outputs, "status")).toBe("fail");
    expect(result.calls.at(-1)?.body).toMatchObject({ conclusion: "neutral", status: "completed" });
  });

  it("keeps engine errors failing in advisory mode", { timeout: 30_000 }, async () => {
    const result = await execute(false, "ts-jest-strong", "advisory", false, false);
    expect(result.exit).toBe(1);
    expect(output(result.outputs, "status")).toBe("error");
    expect(result.calls.at(-1)?.body).toMatchObject({ conclusion: "failure", status: "completed" });
  });

  it("fails closed when check creation is denied on a non-fork PR", {
    timeout: 30_000,
  }, async () => {
    const result = await execute(false, undefined, "gate", true);
    expect(result.exit).toBe(1);
    expect(result.calls.map(({ method }) => method)).toEqual(["POST"]);
    expect(result.summary).toBe("");
    expect(output(result.outputs, "status")).toBe("error");
    expect(result.log).not.toContain(result.token);
  });

  it("sends a 120-survivor CLI result in three real bundle updates", {
    timeout: 30_000,
  }, async () => {
    const result = await execute(false, "synthetic-120");
    expect(result.exit).toBe(1);
    expect(output(result.outputs, "status")).toBe("fail");
    const fakeSecret = `ghp_${"Z".repeat(36)}`;
    expect(result.log).not.toContain(fakeSecret);
    expect(JSON.stringify(result.calls)).not.toContain(fakeSecret);
    expect(readFileSync(output(result.outputs, "verdict-path"), "utf8")).not.toContain(fakeSecret);
    expect(result.calls.map(({ method }) => method)).toEqual(["POST", "PATCH", "PATCH", "PATCH"]);
    const updates = result.calls.slice(1).map(
      ({ body }) =>
        body as {
          status: string;
          output: { annotations: { path: string; start_line: number }[] };
        },
    );
    expect(updates.map(({ output }) => output.annotations.length)).toEqual([50, 50, 20]);
    expect(updates.map(({ status }) => status)).toEqual([
      "in_progress",
      "in_progress",
      "completed",
    ]);
    expect(
      updates.flatMap(({ output }) => output.annotations.map(({ start_line }) => start_line)),
    ).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
    expect(
      updates.every(({ output }) =>
        output.annotations.every(({ path }) => path === "src/example.ts"),
      ),
    ).toBe(true);
    expect(
      JSON.parse(readFileSync(join(result.fixture.repo.dir, "token-probe.json"), "utf8")),
    ).toEqual([]);
  });

  it.runIf(process.env.SNIFF_ALL_ACTION_FIXTURES === "1").each(listFixtures())(
    "runs the %s fixture through the packaged Action",
    { timeout: 300_000 },
    async (name) => {
      const result = await execute(false, name);
      const expected = JSON.parse(
        readFileSync(join(FIXTURES_DIR, name, "expected.json"), "utf8"),
      ) as {
        status: string;
        rules: string[];
        survivors?: { file: string; line: number; mutator: string }[];
      };
      const verdict = JSON.parse(
        readFileSync(output(result.outputs, "verdict-path"), "utf8"),
      ) as Verdict;
      const census = censusExpectations[name];
      const hasMutation = name.startsWith("ts-") || name.startsWith("py-pytest-");
      const status = hasMutation ? expected.status : (census?.status ?? expected.status);
      expect(verdict).toMatchObject({
        status,
        head: result.fixture.head,
      });
      expect(verdict.error?.code ?? null).toBe(census?.errorCode ?? null);
      expect(ruleSet(verdict.weakening)).toEqual(
        [
          ...new Set([
            ...expected.rules,
            ...(census?.rules ?? []),
            ...(unobservableFixtures.has(name) ? ["assertion_count_unverified"] : []),
          ]),
        ].sort(),
      );
      if (census) {
        expect(verdict.census?.base.state).toBe("ok");
        expect(verdict.census?.head.state).toBe(census.headState ?? "ok");
        for (const [rule, tests] of [
          ["test_deleted", census.deleted],
          ["test_skipped", census.skipped],
          ["test_focused", census.focused],
        ] as const) {
          if (tests) {
            expect(
              verdict.weakening
                .filter((finding) => finding.rule === rule && finding.severity === "error")
                .map((finding) => finding.test)
                .sort(),
            ).toEqual([...tests].sort());
          }
        }
        if (census.assertionDrop) {
          const { test, base, head } = census.assertionDrop;
          expect(verdict.census?.base.tests).toContainEqual(
            expect.objectContaining({ name: test, assertions: base }),
          );
          expect(verdict.census?.head.tests).toContainEqual(
            expect.objectContaining({ name: test, assertions: head }),
          );
          expect(verdict.weakening).toContainEqual(
            expect.objectContaining({ rule: "assertions_removed", severity: "error", test }),
          );
        }
      }
      const key = ({ file, line, mutator }: { file: string; line: number; mutator: string }) =>
        `${file}:${line}:${mutator}`;
      if (expected.survivors) {
        const actualKeys = verdict.mutants.map(key);
        const expectedKeys = expected.survivors.map(key);
        expect(
          name.startsWith("ts-") ? [...new Set(actualKeys)].sort() : actualKeys.sort(),
        ).toEqual(name.startsWith("ts-") ? [...new Set(expectedKeys)].sort() : expectedKeys.sort());
      }
      if (hasMutation && expected.status === "pass" && expected.survivors?.length === 0) {
        const javascript = name.startsWith("ts-");
        expect(verdict.tool.engines[javascript ? "stryker" : "mutmut"]).toBe(
          javascript ? "10.1.1" : "3.8.1",
        );
        expect(verdict.score.killed).toBeGreaterThan(0);
        expect(verdict.score).toMatchObject({ survived: 0, noCoverage: 0, killRate: 1 });
        expect(output(result.outputs, "kill-rate")).toBe("1");
      }
      expect(result.exit).toBe(status === "fail" || status === "error" ? 1 : 0);
      expect(result.calls[0]?.body).toMatchObject({ name: "Sniff", head_sha: result.fixture.head });
      expect(result.calls.at(-1)?.body).toMatchObject({
        status: "completed",
        conclusion:
          status === "fail" || status === "error"
            ? "failure"
            : status === "skipped"
              ? "neutral"
              : "success",
      });
      const annotated = result.calls
        .slice(1)
        .flatMap(
          ({ body }) =>
            (body as { output: { annotations: { path: string; start_line: number }[] } }).output
              .annotations,
        );
      for (const mutant of verdict.mutants) {
        expect(annotated).toContainEqual(
          expect.objectContaining({ path: mutant.file, start_line: mutant.line }),
        );
      }
    },
  );

  it.runIf(process.env.SNIFF_ACTION_BENCHMARK === "1")(
    "measures the bundled Action on a qualifying fixture",
    { timeout: 600_000 },
    async () => {
      const samples = [];
      for (let i = 0; i < 3; i++) {
        const result = await execute(false, "ts-vitest-weak");
        const diff = result.fixture.repo.git(
          "diff",
          "--numstat",
          result.fixture.base,
          result.fixture.head,
        );
        const changed = diff
          .trim()
          .split("\n")
          .reduce((total, row) => {
            const [added, removed] = row.split("\t").map(Number);
            return total + (added ?? 0) + (removed ?? 0);
          }, 0);
        expect(changed).toBeLessThanOrEqual(100);
        expect(result.suiteMs).toBeLessThanOrEqual(60_000);
        expect(result.exit).toBe(1);
        expect(output(result.outputs, "status")).toBe("fail");
        samples.push(result.actionMs);
        console.info(
          `Action benchmark run ${i + 1}: ${result.actionMs} ms; suite ${result.suiteMs} ms; changed lines ${changed}`,
        );
      }
      const median = [...samples].sort((a, b) => a - b)[1];
      console.info(`Action benchmark p50: ${median} ms (target <= 300000 ms)`);
      expect(median).toBeLessThanOrEqual(300_000);
    },
  );
});
