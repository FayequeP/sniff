import { spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildFixtureRepo,
  FIXTURES_DIR,
  installFixtureDependencies,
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
    errorMarker?: string;
  } = {},
) {
  const fixture =
    name === "synthetic-120"
      ? (() => {
          const repo = createRepo();
          repo.write("package.json", '{"type":"module"}');
          repo.write("src/example.ts", "export const before = 0;\n");
          const base = repo.commit("base");
          const source = Array.from(
            { length: 120 },
            (_, i) => `export const value${i} = ${i};`,
          ).join("\n");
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
          return { repo, base, head };
        })()
      : buildFixtureRepo(name);
  directories.push(fixture.repo.dir);
  if (options.errorMarker) {
    const test = join(fixture.repo.dir, "tests/test_subtotal.py");
    appendFileSync(
      test,
      '\nimport os\ndef test_private_diagnostic():\n    assert os.environ["SNIFF_TEST_SYNTHETIC_VALUE"] == "different"\n',
    );
    fixture.head = fixture.repo.commit("add a failing pytest baseline");
  }
  let suiteMs = 0;
  const manifest = join(FIXTURES_DIR, name, "base", "package.json");
  if (
    install &&
    existsSync(manifest) &&
    readFileSync(manifest, "utf8").includes('"@stryker-mutator/core"')
  ) {
    installFixtureDependencies(
      fixture.repo.dir,
      join(FIXTURES_DIR, name, "base", "package-lock.json"),
    );
  }
  if (name === "ts-vitest-weak") {
    const started = performance.now();
    const suite = spawnSync("npm", ["test"], { cwd: fixture.repo.dir, stdio: "ignore" });
    suiteMs = Math.round(performance.now() - started);
    if (suite.status !== 0) throw new Error("Fixture suite failed");
  }
  const dir = mkdtempSync(join(tmpdir(), "sniff-action-test-"));
  directories.push(dir);
  cpSync(sourceDist, join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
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
      INPUT_TOKEN: token,
      INPUT_MODE: mode,
      INPUT_BASE: eventName === "push" ? fixture.base : "",
      GITHUB_TOKEN: token,
      GH_TOKEN: token,
      CUSTOM_TOKEN: token,
      ACTIONS_RUNTIME_TOKEN: token,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: token,
      RUNNER_TEMP: dir,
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
      const result = await execute(false, "weakening-clean-refactor", "gate", false, true, {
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

  it("uses the workflow SHA for non-PR events", { timeout: 30_000 }, async () => {
    const result = await execute(false, "weakening-clean-refactor", "gate", false, true, {
      eventName: "push",
    });
    expect(result.exit).toBe(0);
    expect(result.calls[0]?.body).toMatchObject({ head_sha: result.fixture.head });
    expect(result.calls.at(-1)?.body).toMatchObject({ status: "completed", conclusion: "neutral" });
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
    expect(JSON.parse(readFileSync(verdictPath, "utf8"))).toMatchObject({
      status: "fail",
      head: result.fixture.head,
    });
  });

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
      const verdict = JSON.parse(readFileSync(output(result.outputs, "verdict-path"), "utf8")) as {
        status: string;
        head: string;
        error: unknown;
        weakening: { rule: string }[];
        mutants: { file: string; line: number; mutator: string }[];
      };
      expect(verdict).toMatchObject({
        status: expected.status,
        head: result.fixture.head,
        error: null,
      });
      expect(ruleSet(verdict.weakening)).toEqual([...expected.rules].sort());
      const key = ({ file, line, mutator }: { file: string; line: number; mutator: string }) =>
        `${file}:${line}:${mutator}`;
      if (expected.survivors) {
        const actualKeys = verdict.mutants.map(key);
        const expectedKeys = expected.survivors.map(key);
        expect(
          name.startsWith("ts-") ? [...new Set(actualKeys)].sort() : actualKeys.sort(),
        ).toEqual(name.startsWith("ts-") ? [...new Set(expectedKeys)].sort() : expectedKeys.sort());
      }
      expect(result.exit).toBe(expected.status === "fail" ? 1 : 0);
      expect(result.calls[0]?.body).toMatchObject({ name: "Sniff", head_sha: result.fixture.head });
      expect(result.calls.at(-1)?.body).toMatchObject({
        status: "completed",
        conclusion:
          expected.status === "fail"
            ? "failure"
            : expected.status === "skipped"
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
