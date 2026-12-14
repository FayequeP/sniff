import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BudgetExceeded } from "../src/budget.js";
import type { CensusRequest, CensusRun } from "../src/census/types.js";
import { runCheck } from "../src/check.js";
import { type Calibration, Verdict } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const runners = vi.hoisted(() => ({ js: vi.fn(), python: vi.fn() }));
vi.mock("../src/census/js.js", () => ({ runJsCensus: runners.js }));
vi.mock("../src/census/pytest.js", () => ({ runPytestCensus: runners.python }));

let repo: Repo;
let base: string;

beforeEach(() => {
  repo = createRepo();
  repo.write(".gitignore", "node_modules\n");
  repo.write("package.json", JSON.stringify({ devDependencies: { vitest: "5.1.2" } }));
  repo.write("test/a.test.js", "2\n");
  base = repo.commit("base");
  runners.js.mockReset();
  runners.python.mockReset();
  runners.js.mockImplementation(fileRun);
});

function fileRun(request: CensusRequest): CensusRun {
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

const isControl = (file: string) => /-[0-9a-f]{12}\.test\.js$/.test(file);
const censusCalls = () =>
  runners.js.mock.calls.filter(([request]) => !request.files.some(isControl));

afterEach(() => repo.cleanup());

describe("census orchestration", () => {
  it("runs affected files at both revisions and ignores dirty edits for an explicit head", () => {
    repo.write("test/a.test.js", "1\n");
    const head = repo.commit("head");
    repo.write("test/a.test.js", "3\n");
    const fixed = runCheck({ cwd: repo.dir, base, head, mutation: false });
    expect(fixed.status).toBe("pass");
    expect(fixed.weakening).toEqual([
      expect.objectContaining({ rule: "assertions_removed", severity: "warning" }),
    ]);
    expect(fixed.census?.base.tests[0]?.assertions).toBe(2);
    expect(fixed.census?.head.tests[0]?.assertions).toBe(1);
    expect(censusCalls().map(([request]) => request.files)).toEqual([
      ["test/a.test.js"],
      ["test/a.test.js"],
    ]);
    const live = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(live).toMatchObject({ status: "pass", weakening: [], error: null });
    expect(live.census?.head.tests[0]?.assertions).toBe(3);
  });

  it("runs the base of a deleted file even when the head has no added lines", () => {
    repo.remove("test/a.test.js");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result.status).toBe("fail");
    expect(result.weakening.map(({ rule, severity }) => ({ rule, severity }))).toEqual([
      { rule: "test_file_deleted", severity: "warning" },
      { rule: "test_deleted", severity: "error" },
    ]);
    expect(censusCalls()).toHaveLength(1);
  });

  it("selects both sides of a renamed test using each revision's test globs", () => {
    repo.write(
      "package.json",
      JSON.stringify({
        devDependencies: { vitest: "5.1.2" },
        sniff: { testGlobs: ["**/*.case.js"] },
      }),
    );
    repo.write("test/old.case.js", "2\n");
    const old = repo.commit("custom globs");
    repo.git("mv", "test/old.case.js", "test/new.test.js");
    repo.write("package.json", JSON.stringify({ devDependencies: { vitest: "5.1.2" } }));
    const result = runCheck({ cwd: repo.dir, base: old, mutation: false });
    expect(result).toMatchObject({ status: "pass", weakening: [], error: null });
    expect(result.census?.base.tests.map((test) => test.file)).toEqual(["test/old.case.js"]);
    expect(result.census?.head.tests.map((test) => test.file)).toEqual(["test/new.test.js"]);
  });

  it("fails closed and emits a warning when the base cannot run", () => {
    repo.write("test/a.test.js", "1\n");
    runners.js.mockReturnValueOnce({
      tests: [],
      focused: [],
      state: "failed",
      reason: "base is red",
    });
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result.status).toBe("error");
    expect(result.error?.code).toBe("census_unverified");
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
    );
  });

  it("reports head test failures separately from an unverified census", () => {
    repo.write("test/a.test.js", "1\n");
    runners.js.mockImplementationOnce(() => ({
      tests: [],
      focused: [],
      state: "ok",
      reason: null,
    }));
    runners.js.mockImplementationOnce(() => ({
      tests: [],
      focused: [],
      state: "failed",
      reason: "assertion failed",
    }));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "error",
      error: { code: "test_failed" },
      weakening: [],
    });
  });

  it("records an unobservable count without discarding outcome evidence", () => {
    repo.write("test/a.test.js", "1\n");
    runners.js.mockImplementationOnce(() => ({
      tests: [{ file: "test/a.test.js", name: "case", status: "passed", assertions: 2, line: 1 }],
      focused: [],
      state: "ok",
      reason: null,
    }));
    runners.js.mockImplementationOnce(() => ({
      tests: [
        { file: "test/a.test.js", name: "case", status: "passed", assertions: null, line: 1 },
      ],
      focused: [],
      state: "ok",
      reason: null,
    }));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "pass",
      error: null,
      weakening: [
        expect.objectContaining({
          rule: "assertion_count_unverified",
          severity: "warning",
          file: "test/a.test.js",
          test: null,
          tests: ["case"],
        }),
      ],
      census: {
        assertionContract: {
          otherAssertions: "advisory_only",
          nullCount: "unobservable",
          nullCountWarning: "per_file",
        },
        head: { tests: [{ assertions: null }] },
      },
    });
  });

  it.each(["base unverified", "head failed"] as const)(
    "reports unobservable tests when the %s census is incomplete",
    (incomplete) => {
      repo.write("test/a.test.js", "1\n");
      const test = (status: "passed" | "failed", assertions: number | null) => ({
        file: "test/a.test.js",
        name: "DYNAMIC_TITLE_k28",
        status,
        assertions,
        line: 1,
      });
      runners.js.mockReturnValueOnce({
        tests: [test("passed", incomplete === "base unverified" ? null : 2)],
        focused: [],
        state: incomplete === "base unverified" ? "unverified" : "ok",
        reason: incomplete === "base unverified" ? "partial result" : null,
      });
      runners.js.mockReturnValueOnce({
        tests: [
          test(
            incomplete === "head failed" ? "failed" : "passed",
            incomplete === "head failed" ? null : 1,
          ),
        ],
        focused: [],
        state: incomplete === "head failed" ? "failed" : "ok",
        reason: incomplete === "head failed" ? "assertion failed" : null,
      });
      const result = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(result.status).toBe("error");
      expect(result.error?.code).toBe(
        incomplete === "head failed" ? "test_failed" : "census_unverified",
      );
      const warnings = result.weakening.filter(
        (finding) => finding.rule === "assertion_count_unverified",
      );
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({
        severity: "warning",
        test: null,
        tests: ["DYNAMIC_TITLE_k28"],
      });
      expect(warnings[0]?.detail).not.toContain("DYNAMIC_TITLE_k28");
      expect(result.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "assertions_removed" }),
      );
    },
  );

  it("groups null-to-null, unmatched and failed tests on incomplete runs by file", () => {
    repo.write("test/a.test.js", "1\n");
    const test = (name: string, status: "passed" | "failed" | "skipped", assertions: null) => ({
      file: "test/a.test.js",
      name,
      status,
      assertions,
      line: 1,
    });
    const title = "<script>alert('title')</script>\nDYNAMIC_TITLE";
    runners.js.mockReturnValueOnce({
      tests: [
        test(title, "passed", null),
        test("duplicate", "failed", null),
        test("duplicate", "passed", null),
        test("base only", "passed", null),
        test("ignored", "skipped", null),
      ],
      focused: [],
      state: "unverified",
      reason: "partial result",
    });
    runners.js.mockReturnValueOnce({
      tests: [
        test(title, "passed", null),
        test("duplicate", "failed", null),
        test("head only", "failed", null),
        test("ignored", "skipped", null),
      ],
      focused: [],
      state: "failed",
      reason: "assertion failed",
    });
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "test_failed" } });
    const warnings = result.weakening.filter(
      (finding) => finding.rule === "assertion_count_unverified",
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ file: "test/a.test.js", test: null });
    expect(warnings[0]?.tests?.sort()).toEqual([title, "base only", "duplicate", "head only"]);
    expect(warnings[0]?.detail).toContain("on the base and head sides");
    expect(warnings[0]?.detail).not.toContain(title);
    expect(warnings[0]?.detail).not.toContain("base only");
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
    );
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed" }),
    );
    const schema = JSON.parse(
      readFileSync(new URL("../../../schema/verdict.v1.json", import.meta.url), "utf8"),
    );
    const validate = new Ajv2020().compile(schema);
    expect(validate(JSON.parse(JSON.stringify(result))), JSON.stringify(validate.errors)).toBe(
      true,
    );
    expect(validate({ ...result, weakening: [{ ...warnings[0], tests: [42] }] })).toBe(false);
  });

  it("reports observed focus even when the head run is incomplete", () => {
    repo.write("test/a.test.js", "1\n");
    runners.js.mockReturnValueOnce({ tests: [], focused: [], state: "ok", reason: null });
    runners.js.mockReturnValueOnce({
      tests: [],
      focused: [{ file: "test/a.test.js", name: "case", line: 1 }],
      state: "unverified",
      reason: "focused collection deselected tests",
    });
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result.status).toBe("error");
    expect(result.weakening).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rule: "test_focused", severity: "error" }),
        expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
      ]),
    );
  });

  it("fails closed when duplicate identities cannot be paired across files", () => {
    repo.write("test/b.test.js", "2\n");
    const previous = repo.commit("two files");
    repo.remove("test/a.test.js");
    repo.write("test/b.test.js", "3\n");
    const test = (file: string) => ({
      file,
      name: "same",
      status: "passed" as const,
      assertions: 1,
      line: 1,
    });
    runners.js.mockReturnValueOnce({
      tests: [test("test/a.test.js"), test("test/b.test.js")],
      focused: [],
      state: "ok",
      reason: null,
    });
    runners.js.mockReturnValueOnce({
      tests: [test("test/b.test.js"), test("test/b.test.js")],
      focused: [],
      state: "ok",
      reason: null,
    });
    const result = runCheck({ cwd: repo.dir, base: previous, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
    );
  });

  describe("shadow control calibration", () => {
    const strip = (verdict: ReturnType<typeof runCheck>) => ({
      ...verdict,
      durationMs: 0,
      census: verdict.census && { ...verdict.census, calibration: undefined },
    });

    it.skipIf(process.platform === "win32")(
      "records calibration in a separate run without changing the verdict",
      () => {
        repo.write("test/a.test.js", "1\n");
        const head = repo.commit("head");
        const without = runCheck({ cwd: repo.dir, base, head, mutation: false, calibrate: false });
        runners.js.mockClear();
        const shadow = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(strip(shadow)).toEqual(strip(without));
        const entry = {
          runner: "vitest",
          project: ".",
          held: false,
          detail: expect.stringMatching(/must-fail control was missing$/),
          durationMs: expect.any(Number),
        };
        expect(shadow.census?.calibration).toEqual({
          mode: "shadow",
          base: [entry],
          head: [entry],
        });
        expect(censusCalls().map(([request]) => request.files)).toEqual([
          ["test/a.test.js"],
          ["test/a.test.js"],
        ]);
        const calibrations = runners.js.mock.calls.filter(([request]) =>
          request.files.some(isControl),
        );
        expect(calibrations).toHaveLength(2);
        for (const [request] of calibrations) {
          expect(request.files).toEqual([
            expect.stringMatching(/^test\/a-[0-9a-f]{12}\.test\.js$/),
          ]);
          expect(request.root).not.toBe(repo.dir);
        }
        expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe("");
      },
    );

    it.skipIf(process.platform === "win32")(
      "leaves the verdict identical when calibration runs out of time",
      () => {
        repo.write("test/a.test.js", "1\n");
        const head = repo.commit("head");
        const without = runCheck({ cwd: repo.dir, base, head, mutation: false, calibrate: false });
        runners.js.mockImplementation((request: CensusRequest) => {
          if (request.files.some(isControl)) throw new BudgetExceeded();
          return fileRun(request);
        });
        const shadow = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(strip(shadow)).toEqual(strip(without));
        const entry = {
          runner: "vitest",
          project: ".",
          held: null,
          detail: "the calibration time slice ran out",
          durationMs: 0,
        };
        expect(shadow.census?.calibration).toEqual({
          mode: "shadow",
          base: [entry],
          head: [entry],
        });
      },
    );

    it.skipIf(process.platform === "win32")(
      "gives both sides one shared calibration budget of at most a tenth of what remains",
      () => {
        repo.write("test/a.test.js", "1\n");
        const head = repo.commit("head");
        runCheck({ cwd: repo.dir, base, head, mutation: false, maxMinutes: 10 });
        const budgets = runners.js.mock.calls
          .filter(([request]) => request.files.some(isControl))
          .map(([request]) => request.budget);
        expect(budgets).toHaveLength(2);
        expect(budgets[1]).toBe(budgets[0]);
        const left = Number((budgets[0].deadline - process.hrtime.bigint()) / 1_000_000n);
        expect(left).toBeLessThanOrEqual(60_000);
      },
    );

    it.skipIf(process.platform === "win32")(
      "records held: null when a held sample's snapshot cannot be cleaned up",
      () => {
        repo.write("test/a.test.js", "1\n");
        const head = repo.commit("head");
        runners.js.mockImplementation((request: CensusRequest) => {
          if (!request.files.some(isControl)) return fileRun(request);
          const control = request.files[0] as string;
          const source = readFileSync(join(request.root, control), "utf8");
          const [pass, fail] = [...source.matchAll(/test_[0-9a-f]{12}/g)].map((match) => match[0]);
          rmSync(join(request.root, control));
          mkdirSync(join(request.root, control));
          writeFileSync(join(request.root, control, "keep"), "");
          return {
            tests: [
              { file: control, name: pass, status: "passed", assertions: null, line: 1 },
              { file: control, name: fail, status: "failed", assertions: null, line: 2 },
            ],
            focused: [],
            state: "failed",
            reason: "control failed",
          };
        });
        const shadow = runCheck({ cwd: repo.dir, base, head, mutation: false });
        const entry = expect.objectContaining({
          held: null,
          detail: "calibration did not complete, or its snapshot could not be cleaned up",
        });
        expect(shadow.census?.calibration).toEqual({
          mode: "shadow",
          base: [entry],
          head: [entry],
        });
        expect(shadow.status).toBe("pass");
      },
    );

    it.skipIf(process.platform === "win32")(
      "plants pytest controls only where the real run's discovery reached",
      () => {
        repo.write(
          "pyproject.toml",
          '[tool.pytest.ini_options]\ntestpaths = ["lfs"]\npython_files = ["tests.py", "test_*.py"]\n',
        );
        repo.write("lfs/cart/tests/test_cart.py", "def test_cart():\n    assert True\n");
        repo.write("tests/test_settings.py", "def test_settings():\n    assert True\n");
        const pyBase = repo.commit("python base");
        repo.write("lfs/cart/tests/test_cart.py", "def test_cart():\n    assert 1\n");
        repo.write("tests/test_settings.py", "def test_settings():\n    assert 1\n");
        const head = repo.commit("python head");
        runners.python.mockImplementation((request: CensusRequest) => {
          const discovered = request.files.filter((file) => file.startsWith("lfs/"));
          const tests = discovered.flatMap((file) => {
            const names = [
              ...readFileSync(join(request.root, file), "utf8").matchAll(/def (test_\w+)/g),
            ].map((match) => match[1] as string);
            return names.map((name) => ({
              file,
              name,
              status: name === names[1] ? ("failed" as const) : ("passed" as const),
              assertions: null,
              line: 1,
            }));
          });
          const failed = tests.some((test) => test.status === "failed");
          return {
            tests,
            focused: [],
            state: failed ? "failed" : "ok",
            reason: failed ? "pytest reported a test failure" : null,
            consideredFiles: discovered,
          };
        });
        const verdict = runCheck({ cwd: repo.dir, base: pyBase, head, mutation: false });
        const calibrations = runners.python.mock.calls.filter(([request]) =>
          request.files.some((file: string) => /_[0-9a-f]{12}\.py$/.test(file)),
        );
        expect(calibrations).toHaveLength(2);
        for (const [request] of calibrations)
          expect(request.files).toEqual([expect.stringMatching(/^lfs\/cart\/tests\//)]);
        const held = expect.objectContaining({ runner: "pytest", held: true, detail: null });
        expect(verdict.census?.calibration).toEqual({ mode: "shadow", base: [held], head: [held] });
      },
    );

    it("accepts a verdict whose calibration field holds a foreign value", () => {
      repo.write("test/a.test.js", "1\n");
      const head = repo.commit("head");
      const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false, calibrate: false });
      const schema = JSON.parse(
        readFileSync(new URL("../../../schema/verdict.v1.json", import.meta.url), "utf8"),
      );
      const validate = new Ajv2020().compile(schema);
      for (const calibration of ["legacy", 3, { mode: "other", runs: [] }, null]) {
        const foreign = JSON.parse(
          JSON.stringify({ ...verdict, census: { ...verdict.census, calibration } }),
        );
        expect(validate(foreign), JSON.stringify(validate.errors)).toBe(true);
        expect(Verdict.safeParse(foreign).success).toBe(true);
      }
    });

    it.skipIf(process.platform === "win32")(
      "skips calibration when too little of the budget remains",
      () => {
        repo.write("test/a.test.js", "1\n");
        const head = repo.commit("head");
        const shadow = runCheck({ cwd: repo.dir, base, head, mutation: false, maxMinutes: 0.2 });
        expect((shadow.census?.calibration as Calibration | undefined)?.head).toEqual([
          {
            runner: "vitest",
            project: ".",
            held: null,
            detail: "not enough of the run budget remained",
            durationMs: 0,
          },
        ]);
        expect(runners.js.mock.calls.some(([request]) => request.files.some(isControl))).toBe(
          false,
        );
      },
    );
  });
});
