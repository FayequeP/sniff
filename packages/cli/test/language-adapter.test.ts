import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BudgetExceeded } from "../src/budget.js";
import type { CensusRequest, CensusRun } from "../src/census/types.js";
import { runCheck } from "../src/check.js";
import { createClassifier, isTestRunnerConfig } from "../src/classify.js";
import { ADAPTERS } from "../src/languages/index.js";
import type { AdapterRunner, LanguageAdapter, TestFacts } from "../src/languages/types.js";
import type { Verdict } from "../src/verdict.js";
import type { LooseningFact } from "../src/weakening/loosening.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const runners = vi.hoisted(() => ({ js: vi.fn(), python: vi.fn() }));
vi.mock("../src/census/js.js", () => ({ runJsCensus: runners.js }));
vi.mock("../src/census/pytest.js", () => ({ runPytestCensus: runners.python }));

interface FakeTest {
  name: string;
  status: "passed" | "failed" | "skipped";
  assertions?: number;
  skips?: string[];
  rows?: string[];
  patterns?: LooseningFact[];
}

const parse = (source: string): FakeTest[] => (JSON.parse(source) as { tests: FakeTest[] }).tests;
const fake = (...tests: FakeTest[]) => JSON.stringify({ tests });

function scanFake(source: string): TestFacts[] | string {
  try {
    return parse(source).map((test, index) => ({
      name: test.name,
      line: index + 1,
      hash: test.name,
      assertions: test.assertions ?? 1,
      skips: test.skips ?? [],
      params: test.rows
        ? [{ group: "case", rows: test.rows.map((key) => ({ key, skips: [] })) }]
        : [],
      patterns: test.patterns ?? [],
    }));
  } catch {
    return "invalid fake source";
  }
}

const mutate = vi.fn();
const fakeAdapter: LanguageAdapter = {
  id: "rust",
  runner: "nextest",
  engine: "fake-mutants",
  extensions: ["fk"],
  classify: (path) => (/(^|\/)tests\//.test(path) ? "test" : "source"),
  isRunnerConfig: (path) => path.split("/").at(-1) === "fake-runner.toml",
  findProject: (at) => ({ cwd: at.root }),
  census(request: CensusRequest): CensusRun<AdapterRunner> {
    const tests = request.files.flatMap((file) =>
      parse(readFileSync(join(request.root, file), "utf8")).map((test, index) => ({
        file,
        name: test.name,
        identity: `fake::${test.name}`,
        status: test.status,
        assertions: null,
        line: index + 1,
      })),
    );
    const failed = tests.some((test) => test.status === "failed");
    return {
      tests,
      focused: [],
      state: failed ? "failed" : "ok",
      reason: failed ? "a test failed" : null,
    };
  },
  scan: (files) => files.map(({ source }) => scanFake(source)),
  config: {
    matches: (path) => path.split("/").at(-1) === "fake-project.toml",
    findings: (path) => [
      {
        rule: "test_config_changed",
        severity: "warning",
        file: path,
        line: 1,
        test: null,
        detail: "fake project test settings changed",
      },
    ],
  },
  mutate: (options) => mutate(options),
};

let repo: Repo;
let base: string;

const schema = JSON.parse(
  readFileSync(new URL("../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020().compile(schema);

function check(): Verdict {
  const head = repo.commit("head");
  const verdict = runCheck({ cwd: repo.dir, base, head, calibrate: false });
  expect(validate(JSON.parse(JSON.stringify(verdict))), JSON.stringify(validate.errors)).toBe(true);
  return verdict;
}

function jsRun(request: CensusRequest): CensusRun {
  return {
    tests: request.files.map((file) => ({
      file,
      name: "case",
      status: "passed",
      assertions: Number(readFileSync(join(request.root, file), "utf8")),
      line: 1,
    })),
    focused: [],
    state: "ok",
    reason: null,
  };
}

beforeEach(() => {
  repo = createRepo();
  runners.js.mockReset();
  runners.js.mockImplementation(jsRun);
  runners.python.mockReset();
  runners.python.mockImplementation((request: CensusRequest) => ({
    ...jsRun(request),
    tests: request.files.map((file) => ({
      file,
      name: "test_a",
      status: "passed",
      assertions: null,
      line: 1,
    })),
    consideredFiles: request.files,
  }));
  mutate.mockReset();
});

const registered = [...ADAPTERS];

afterEach(() => {
  ADAPTERS.splice(0, ADAPTERS.length, ...registered);
  repo.cleanup();
});

describe("language adapter seam", () => {
  it("classifies adapter files only while an adapter is registered", () => {
    expect(createClassifier()("tests/api.fk")).toBeUndefined();
    expect(isTestRunnerConfig("fake-runner.toml")).toBe(false);
    ADAPTERS.push(fakeAdapter);
    const classify = createClassifier();
    expect(classify("tests/api.fk")).toEqual({ language: "rust", role: "test" });
    expect(classify("src/lib.fk")).toEqual({ language: "rust", role: "source" });
    expect(classify("src/a.test.ts")).toEqual({ language: "ts", role: "test" });
    expect(isTestRunnerConfig("crates/a/fake-runner.toml")).toBe(true);
  });

  describe("with a registered adapter", () => {
    beforeEach(() => {
      ADAPTERS.splice(0, ADAPTERS.length, fakeAdapter);
      repo.write(
        "tests/api.fk",
        fake({ name: "alpha", status: "passed" }, { name: "beta", status: "passed" }),
      );
      base = repo.commit("base");
    });

    it("blocks a deleted test through the shared census comparison", () => {
      repo.write("tests/api.fk", fake({ name: "alpha", status: "passed" }));
      const verdict = check();
      expect(runners.js).not.toHaveBeenCalled();
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "test_deleted", severity: "error", file: "tests/api.fk" }),
      );
      expect(
        verdict.weakening.filter(
          (finding) => finding.rule === "test_deleted" && finding.test === "tests/api.fk::beta",
        ),
      ).toEqual([expect.objectContaining({ severity: "warning" })]);
      expect(verdict.status).toBe("fail");
    });

    it("blocks a newly skipped test and keeps the static skip a warning", () => {
      repo.write(
        "tests/api.fk",
        fake(
          { name: "alpha", status: "passed" },
          { name: "beta", status: "skipped", skips: ["#[ignore]"] },
        ),
      );
      const verdict = check();
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "test_skipped", severity: "error" }),
      );
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "test_skipped",
          severity: "warning",
          test: "tests/api.fk::beta",
          detail: "test is newly skipped by #[ignore]",
        }),
      );
    });

    it("omits runner and reports framework on the wire", () => {
      repo.write(
        "tests/api.fk",
        fake({ name: "alpha", status: "passed" }, { name: "beta", status: "failed" }),
      );
      const verdict = check();
      const tests = verdict.census?.head.tests ?? [];
      expect(tests).toHaveLength(2);
      for (const test of [...tests, ...(verdict.census?.base.tests ?? [])]) {
        expect(test).not.toHaveProperty("runner");
        expect(test).toMatchObject({ framework: "nextest", assertions: null });
      }
      expect(verdict.error?.code).toBe("test_failed");
    });

    it("keeps removed assertions, loosening, row removal and config changes advisory", () => {
      const eq: LooseningFact = {
        kind: "eq",
        a: "v",
        b: "1",
        aConst: false,
        bConst: true,
        bLit: { elems: ["1"] },
      };
      const member: LooseningFact = { kind: "member", a: "v", b: "1", mode: "element" };
      repo.write(
        "tests/api.fk",
        fake(
          { name: "alpha", status: "passed", assertions: 3, patterns: [eq], rows: ["a", "b"] },
          { name: "beta", status: "passed" },
        ),
      );
      repo.write("fake-project.toml", "a = 1\n");
      base = repo.commit("base");
      repo.write(
        "tests/api.fk",
        fake(
          { name: "alpha", status: "passed", assertions: 1, patterns: [member], rows: ["a"] },
          { name: "beta", status: "passed" },
        ),
      );
      repo.write("fake-project.toml", "a = 2\n");
      const verdict = check();
      const rules = verdict.weakening.map(({ rule, severity }) => `${rule}:${severity}`);
      expect(rules).toEqual(
        expect.arrayContaining([
          "assertions_removed:warning",
          "assertion_loosened:warning",
          "test_deleted:warning",
          "test_config_changed:warning",
        ]),
      );
      expect(rules.filter((rule) => rule.endsWith(":error"))).toEqual([]);
    });

    it("reports an unparsable adapter test file as a parse warning", () => {
      repo.write("tests/api.fk", "{");
      const verdict = check();
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "test_parse_failed",
          severity: "warning",
          file: "tests/api.fk",
        }),
      );
    });

    it("treats a changed adapter runner config as an unverified census", () => {
      repo.write("fake-runner.toml", "retries = 2\n");
      const verdict = check();
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "census_unverified", file: "fake-runner.toml" }),
      );
    });

    it.each([
      { to: "src/api.js", scanned: ["tests/api.fk"] },
      { to: "tests/api.js", scanned: ["tests/api.fk"] },
      { to: "tests/moved.fk", scanned: ["tests/api.fk", "tests/moved.fk"] },
    ])("scans and reports a rename to $to from each side's own path", ({ to, scanned }) => {
      const scan = vi.spyOn(fakeAdapter, "scan");
      repo.write(to, readFileSync(join(repo.dir, "tests/api.fk"), "utf8"));
      repo.remove("tests/api.fk");
      const verdict = check();
      expect(scan.mock.calls.flatMap(([files]) => files.map((file) => file.path))).toEqual(scanned);
      const deleted = verdict.weakening
        .filter((finding) => finding.rule === "test_file_deleted")
        .map((finding) => finding.file);
      expect(deleted).toEqual(to.endsWith(".fk") ? [] : ["tests/api.fk"]);
      expect(
        verdict.weakening.filter(
          (finding) => finding.file === to && finding.rule === "test_file_deleted",
        ),
      ).toEqual([]);
      scan.mockRestore();
    });

    it("reports a throwing scanner as a parse warning instead of escaping", () => {
      const scan = vi.spyOn(fakeAdapter, "scan").mockImplementation(() => {
        throw new Error("scanner unavailable");
      });
      repo.write(
        "tests/api.fk",
        fake(
          { name: "alpha", status: "passed" },
          { name: "beta", status: "passed" },
          { name: "gamma", status: "passed" },
        ),
      );
      const verdict = check();
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "test_parse_failed",
          severity: "warning",
          file: "tests/api.fk",
          detail: expect.stringContaining("the rust scanner failed"),
        }),
      );
      expect(JSON.stringify(verdict)).not.toContain("scanner unavailable");
      scan.mockRestore();
    });

    it("reports a throwing config hook as an advisory config change", () => {
      const findings = vi
        .spyOn(fakeAdapter.config as NonNullable<LanguageAdapter["config"]>, "findings")
        .mockImplementation(() => {
          throw new Error("config parser crashed");
        });
      repo.write("fake-project.toml", "x = 1\n");
      const verdict = check();
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "test_config_changed",
          severity: "warning",
          file: "fake-project.toml",
        }),
      );
      findings.mockRestore();
    });

    it("reports a throwing source hook as an unverified file", () => {
      fakeAdapter.sourceFindings = () => {
        throw new Error("source hook crashed");
      };
      mutate.mockReturnValue({
        version: null,
        counts: { killed: 0, survived: 0, noCoverage: 0, excluded: 0 },
        mutants: [],
        skipped: [],
        error: null,
      });
      try {
        repo.write("src/lib.fk", "1\n");
        const verdict = check();
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "census_unverified",
            severity: "warning",
            file: "src/lib.fk",
          }),
        );
        expect(JSON.stringify(verdict)).not.toContain("source hook crashed");
      } finally {
        delete fakeAdapter.sourceFindings;
      }
    });

    it("reports a throwing mutation engine as engine_failed and keeps budget errors", () => {
      repo.write("src/lib.fk", "1\n");
      base = repo.commit("base");
      mutate.mockImplementation(() => {
        throw new Error("engine crashed");
      });
      repo.write("src/lib.fk", "2\n");
      const verdict = check();
      expect(verdict.error).toEqual({ code: "engine_failed", message: expect.any(String) });
      expect(JSON.stringify(verdict)).not.toContain("engine crashed");
      expect(verdict.tool.engines).toEqual({});

      mutate.mockImplementation(() => {
        throw new BudgetExceeded("budget spent");
      });
      repo.write("src/lib.fk", "3\n");
      expect(check().error?.code).toBe("budget_exceeded");
    });

    it("merges adapter mutation results into counts and engines", () => {
      repo.write("src/lib.fk", "1\n");
      base = repo.commit("base");
      mutate.mockReturnValue({
        version: "1.0.0",
        counts: { killed: 1, survived: 1, noCoverage: 0, excluded: 2 },
        mutants: [
          {
            file: "src/lib.fk",
            line: 1,
            endLine: 1,
            status: "survived",
            mutator: "replace",
            original: "1",
            replacement: "0",
            tests: [],
          },
        ],
        skipped: [],
        error: null,
      });
      repo.write("src/lib.fk", "2\n");
      const verdict = check();
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(mutate.mock.calls[0]?.[0].files.map((file: { path: string }) => file.path)).toEqual([
        "src/lib.fk",
      ]);
      expect(verdict.tool.engines).toEqual({ "fake-mutants": "1.0.0" });
      expect(verdict.score).toMatchObject({ killed: 1, survived: 1, excluded: 2, killRate: 0.5 });
      expect(verdict.mutants).toHaveLength(1);
    });
  });

  it.each([
    {
      language: "JavaScript",
      files: { "package.json": JSON.stringify({ devDependencies: { vitest: "5.1.2" } }) },
      test: "test/a.test.js",
      before: "2\n",
      after: "1\n",
      runner: "vitest",
    },
    {
      language: "Python",
      files: { "pytest.ini": "[pytest]\n" },
      test: "tests/test_a.py",
      before: "def test_a():\n    assert 1 == 1\n    assert 2 == 2\n",
      after: "def test_a():\n    assert 1 == 1\n",
      runner: "pytest",
    },
  ])(
    "leaves a $language-only verdict identical with an adapter registered",
    ({ files, test, before, after, runner }) => {
      for (const [path, content] of Object.entries(files)) repo.write(path, content);
      repo.write(test, before);
      base = repo.commit("base");
      repo.write(test, after);
      const head = repo.commit("head");
      const run = () => {
        const { durationMs: _, ...rest } = runCheck({
          cwd: repo.dir,
          base,
          head,
          mutation: false,
          calibrate: false,
        });
        return JSON.stringify(rest);
      };
      const without = run();
      ADAPTERS.push(fakeAdapter);
      expect(run()).toBe(without);
      if (process.platform !== "win32") expect(without).toContain(`"runner":"${runner}"`);
      expect(without).not.toContain("framework");
    },
  );
});
