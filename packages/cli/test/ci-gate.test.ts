import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRepo, type Repo } from "./helpers/repo.js";

type Core = { setFailed(message: string): void; notice(message: string, props: object): void };
type Args = { github: unknown; context: unknown; core: Core };
type Gate = ((args: Args) => Promise<void>) & { checkBase: (args: Args) => Promise<void> };

const root = resolve(import.meta.dirname, "../../..");
const gate = createRequire(import.meta.url)(join(root, ".github/scripts/ci-gate.cjs")) as Gate;
const repoContext = { owner: "o", repo: "r" };

function fakeCore() {
  const failures: string[] = [];
  const notices: { message: string; props: object }[] = [];
  const core: Core = {
    setFailed: (message) => failures.push(message),
    notice: (message, props) => notices.push({ message, props }),
  };
  return { core, failures, notices };
}

function sha(seed: string) {
  return seed.repeat(40).slice(0, 40);
}

describe.skipIf(process.platform === "win32")("PR gate", { timeout: 30_000 }, () => {
  let repo: Repo;
  let output: string;
  let base: string;
  const cwd = process.cwd();

  function merge(path: string) {
    repo.git("checkout", "-q", "-b", "feature", base);
    repo.write(path, "changed\n");
    const head = repo.commit("change");
    repo.git("checkout", "-q", "--detach", base);
    repo.git("merge", "-q", "--no-ff", "feature", "-m", "merge");
    return { head, merge: repo.git("rev-parse", "HEAD").trim() };
  }

  async function run(pull: Record<string, unknown> | Error, event: Record<string, unknown>) {
    const fake = fakeCore();
    let calls = 0;
    const github = {
      rest: {
        pulls: {
          get: async () => {
            calls++;
            if (pull instanceof Error) throw pull;
            return { data: pull };
          },
        },
      },
    };
    const context = {
      eventName: "pull_request",
      repo: repoContext,
      payload: { pull_request: event },
    };
    await gate({ github, context, core: fake.core });
    return { ...fake, calls, output: readFileSync(output, "utf8") };
  }

  beforeEach(() => {
    repo = createRepo();
    repo.write("src/a.ts", "export const a = 1;\n");
    base = repo.commit("base");
    output = join(repo.dir, ".git", "github-output");
    writeFileSync(output, "");
    vi.stubEnv("GITHUB_OUTPUT", output);
    vi.stubEnv("GITHUB_EVENT_NAME", "pull_request");
    process.chdir(repo.dir);
  });

  afterEach(() => {
    process.chdir(cwd);
    vi.unstubAllEnvs();
    repo.cleanup();
  });

  function pullFor(head: string, mergeSha: string, extra: Record<string, unknown> = {}) {
    return {
      mergeable: true,
      draft: false,
      base: { ref: "main", sha: base },
      head: { sha: head },
      merge_commit_sha: mergeSha,
      ...extra,
    };
  }
  const eventFor = (head: string, draft = false) => ({
    number: 7,
    draft,
    base: { ref: "main" },
    head: { sha: head },
  });

  it("records the verified base, head and merge commit and skips docs-only changes", async () => {
    const { head, merge: mergeSha } = merge("README.md");
    vi.stubEnv("GITHUB_SHA", mergeSha);
    const result = await run(pullFor(head, mergeSha), eventFor(head));
    expect(result.failures).toEqual([]);
    expect(result.notices).toEqual([
      { message: `base=${base} head=${head} merge=${mergeSha}`, props: { title: "PR gate" } },
    ]);
    expect(result.output).toBe("run=false\n");
  });

  it("runs the tests for a code change", async () => {
    const { head, merge: mergeSha } = merge("src/b.ts");
    vi.stubEnv("GITHUB_SHA", mergeSha);
    const result = await run(pullFor(head, mergeSha), eventFor(head));
    expect(result.failures).toEqual([]);
    expect(result.output).toBe("run=true\n");
  });

  it.each([
    ["a stale merge commit", { merge_commit_sha: sha("e") }],
    ["a retargeted base", { base: { ref: "release", sha: sha("b") } }],
    ["a moved head", { head: { sha: sha("c") } }],
    ["a conflict", { mergeable: false }],
  ])("fails closed on %s without recording anything", async (_name, change) => {
    const { head, merge: mergeSha } = merge("src/b.ts");
    vi.stubEnv("GITHUB_SHA", mergeSha);
    const result = await run(pullFor(head, mergeSha, change), eventFor(head));
    expect(result.failures).toEqual([
      "The PR snapshot is stale or unverified; rerun the workflow or update the PR.",
    ]);
    expect(result.notices).toEqual([]);
    expect(result.output).toBe("");
  });

  it("fails when the draft state changed after the run started", async () => {
    const { head, merge: mergeSha } = merge("src/b.ts");
    vi.stubEnv("GITHUB_SHA", mergeSha);
    const result = await run(pullFor(head, mergeSha), eventFor(head, true));
    expect(result.failures).toEqual([
      "The PR draft state changed after this run started; rerun the workflow.",
    ]);
    expect(result.notices).toEqual([]);
  });

  it.each([
    [
      "an unknown mergeability",
      (head: string, mergeSha: string) => pullFor(head, mergeSha, { mergeable: null }),
    ],
    ["an API error", (_head: string, _merge: string) => new Error("unavailable")],
  ])("retries three times and fails closed on %s", async (_name, pull) => {
    const { head, merge: mergeSha } = merge("src/b.ts");
    vi.stubEnv("GITHUB_SHA", mergeSha);
    const result = await run(pull(head, mergeSha), eventFor(head));
    expect(result.calls).toBe(3);
    expect(result.failures).toHaveLength(1);
    expect(result.notices).toEqual([]);
  });
});

describe("PR base check", () => {
  const baseSha = sha("a");
  const oldBase = sha("b");
  const head = sha("c");

  type Run = { id: number; head_sha: string; run_started_at: string; created_at: string };
  type Job = { id: number; conclusion: string | null };

  function fakeGithub(
    runs: Record<string, Run[]>,
    jobs: Record<number, Job[]>,
    notes: Record<number, string[]>,
  ) {
    const listJobsForWorkflowRun = async () => ({ data: [] });
    const listAnnotations = async () => ({ data: [] });
    return {
      paginate: async (method: unknown, params: { run_id?: number; check_run_id?: number }) =>
        method === listJobsForWorkflowRun
          ? (jobs[params.run_id ?? -1] ?? [])
          : (notes[params.check_run_id ?? -1] ?? []).map((message) => ({
              title: "PR gate",
              message,
            })),
      rest: {
        pulls: {
          get: async () => ({ data: { base: { ref: "main", sha: baseSha }, head: { sha: head } } }),
        },
        actions: {
          listWorkflowRuns: async ({ workflow_id }: { workflow_id: string }) => ({
            data: { workflow_runs: runs[workflow_id] ?? [] },
          }),
          listJobsForWorkflowRun,
        },
        checks: { listAnnotations },
      },
    };
  }

  const record = (base: string) => `base=${base} head=${head} merge=${sha("d")}`;
  const runAt = (id: number, time: string): Run => ({
    id,
    head_sha: head,
    run_started_at: time,
    created_at: "2026-12-07T10:00:00Z",
  });

  async function check(github: unknown) {
    const fake = fakeCore();
    await gate.checkBase({
      github,
      context: { repo: repoContext, payload: { pull_request: { number: 7 } } },
      core: fake.core,
    });
    return fake.failures;
  }

  it("passes when the latest gated runs verified the current base and head", async () => {
    const github = fakeGithub(
      {
        "ci.yml": [runAt(1, "2026-12-07T10:00:00Z")],
        "python.yml": [runAt(2, "2026-12-07T10:00:00Z")],
      },
      {
        1: [
          { id: 11, conclusion: "success" },
          { id: 12, conclusion: "skipped" },
        ],
        2: [{ id: 21, conclusion: "success" }],
      },
      { 11: [record(baseSha)], 21: [record(baseSha)] },
    );
    expect(await check(github)).toEqual([]);
  });

  it("fails after a retarget until a run verifies the new base, however often the PR is edited", async () => {
    const github = fakeGithub(
      {
        "ci.yml": [runAt(1, "2026-12-07T10:00:00Z")],
        "python.yml": [runAt(2, "2026-12-07T10:00:00Z")],
      },
      { 1: [{ id: 11, conclusion: "success" }], 2: [{ id: 21, conclusion: "success" }] },
      { 11: [record(oldBase)], 21: [record(oldBase)] },
    );
    for (let edit = 0; edit < 3; edit++) {
      const failures = await check(github);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toContain(`but the PR base is now ${baseSha}`);
    }
  });

  it("judges only the most recently started run for the head", async () => {
    const newer = fakeGithub(
      {
        "ci.yml": [runAt(1, "2026-12-07T10:00:00Z"), runAt(3, "2026-12-07T11:00:00Z")],
        "python.yml": [runAt(2, "2026-12-07T10:00:00Z")],
      },
      {
        1: [{ id: 11, conclusion: "success" }],
        2: [{ id: 21, conclusion: "success" }],
        3: [{ id: 31, conclusion: "success" }],
      },
      { 11: [record(oldBase)], 21: [record(baseSha)], 31: [record(baseSha)] },
    );
    expect(await check(newer)).toEqual([]);
    const rerunOfOld = fakeGithub(
      {
        "ci.yml": [runAt(1, "2026-12-07T12:00:00Z"), runAt(3, "2026-12-07T11:00:00Z")],
        "python.yml": [runAt(2, "2026-12-07T10:00:00Z")],
      },
      {
        1: [{ id: 11, conclusion: "failure" }],
        2: [{ id: 21, conclusion: "success" }],
        3: [{ id: 31, conclusion: "success" }],
      },
      { 21: [record(baseSha)], 31: [record(baseSha)] },
    );
    expect(await check(rerunOfOld)).toEqual([
      `CI has not passed its PR gate for the current base and head. Push a commit (merge main) to rerun CI. ci.yml: no verified PR gate on head ${head} yet`,
    ]);
  });

  it("fails when a gated workflow has no run, or one run recorded two bases", async () => {
    const missing = fakeGithub(
      { "ci.yml": [runAt(1, "2026-12-07T10:00:00Z")] },
      { 1: [{ id: 11, conclusion: "success" }] },
      { 11: [record(baseSha)] },
    );
    expect(await check(missing)).toHaveLength(1);
    const mixed = fakeGithub(
      {
        "ci.yml": [runAt(1, "2026-12-07T10:00:00Z")],
        "python.yml": [runAt(2, "2026-12-07T10:00:00Z")],
      },
      {
        1: [
          { id: 11, conclusion: "success" },
          { id: 12, conclusion: "success" },
        ],
        2: [{ id: 21, conclusion: "success" }],
      },
      { 11: [record(baseSha)], 12: [record(oldBase)], 21: [record(baseSha)] },
    );
    expect(await check(mixed)).toHaveLength(1);
  });
});

function loaderScript(workflow: string) {
  const text = readFileSync(join(root, ".github/workflows", workflow), "utf8");
  const start = text.indexOf(
    "name: Load the PR gate from the base branch\n        shell: bash\n        run: |\n",
  );
  expect(start).toBeGreaterThan(-1);
  const lines = text.slice(start).split("\n").slice(3);
  const body = lines.slice(
    0,
    lines.findIndex((line) => line.trim() !== "" && !line.startsWith("          ")),
  );
  return `${body.map((line) => line.slice(10)).join("\n")}\n`;
}

describe("PR gate loader", () => {
  it("is identical in every workflow that runs the gate", () => {
    const script = loaderScript("ci.yml");
    expect(loaderScript("python.yml")).toBe(script);
    expect(loaderScript("pr-base.yml")).toBe(script);
  });
});

describe.skipIf(process.platform === "win32")("PR gate loader", { timeout: 30_000 }, () => {
  let repo: Repo;
  let temp: string;
  const script = loaderScript("ci.yml");

  beforeEach(() => {
    repo = createRepo();
    temp = mkdtempSync(join(tmpdir(), "sniff-gate-"));
  });

  afterEach(() => {
    repo.cleanup();
    rmSync(temp, { recursive: true, force: true });
  });

  function baseWith(files: Record<string, string>) {
    for (const [name, content] of Object.entries(files))
      repo.write(`.github/scripts/${name}`, content);
    const commit = repo.commit("base");
    repo.git("update-ref", "refs/remotes/origin/main", commit);
    repo.write(".github/scripts/ci-gate.cjs", "pr gate\n");
    repo.write(".github/scripts/ci-paths.sh", "pr paths\n");
    repo.commit("pr");
    return commit;
  }

  function load(event = "pull_request", baseRef = "main") {
    const result = spawnSync("bash", ["-eo", "pipefail", "-c", script], {
      cwd: repo.dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: event,
        GITHUB_BASE_REF: baseRef,
        RUNNER_TEMP: temp,
      },
    });
    const read = (name: string) => {
      try {
        return readFileSync(join(temp, "ci-gate", name), "utf8");
      } catch {
        return undefined;
      }
    };
    return {
      status: result.status,
      stdout: result.stdout,
      gate: read("ci-gate.cjs"),
      paths: read("ci-paths.sh"),
    };
  }

  it("uses the base commit's copies on pull requests", () => {
    baseWith({ "ci-gate.cjs": "base gate\n", "ci-paths.sh": "base paths\n" });
    expect(load()).toMatchObject({ status: 0, gate: "base gate\n", paths: "base paths\n" });
  });

  it("uses the checkout on pushes", () => {
    baseWith({ "ci-gate.cjs": "base gate\n", "ci-paths.sh": "base paths\n" });
    expect(load("push")).toMatchObject({ status: 0, gate: "pr gate\n", paths: "pr paths\n" });
  });

  it("falls back to the PR's ci-gate.cjs only while the base has none", () => {
    baseWith({ "ci-paths.sh": "base paths\n" });
    const result = load();
    expect(result).toMatchObject({ status: 0, gate: "pr gate\n", paths: "base paths\n" });
    expect(result.stdout).toContain(
      "::warning::.github/scripts/ci-gate.cjs is not in the base commit",
    );
  });

  it("fails when the base has no ci-paths.sh", () => {
    baseWith({ "ci-gate.cjs": "base gate\n" });
    const result = load();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(
      "::error::.github/scripts/ci-paths.sh is missing from the base commit",
    );
  });

  it("fails when the base branch cannot be resolved", () => {
    baseWith({ "ci-gate.cjs": "base gate\n", "ci-paths.sh": "base paths\n" });
    const result = load("pull_request", "missing");
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("::error::Cannot read the base branch missing.");
  });

  it("fails instead of falling back when the base tree cannot be read", () => {
    const commit = baseWith({ "ci-paths.sh": "base paths\n" });
    const tree = repo.git("rev-parse", `${commit}^{tree}`).trim();
    unlinkSync(join(repo.dir, ".git/objects", tree.slice(0, 2), tree.slice(2)));
    const result = load();
    expect(result.status).toBe(1);
    expect(result.gate).toBeUndefined();
  });

  it("fails instead of falling back when a scripts tree cannot be read", () => {
    const commit = baseWith({ "ci-paths.sh": "base paths\n" });
    const scripts = repo.git("rev-parse", `${commit}:.github/scripts`).trim();
    unlinkSync(join(repo.dir, ".git/objects", scripts.slice(0, 2), scripts.slice(2)));
    const result = load();
    expect(result.status).toBe(1);
    expect(result.gate).toBeUndefined();
  });
});
