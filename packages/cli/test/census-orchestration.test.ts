import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CensusRequest, CensusRun } from "../src/census/types.js";
import { runCheck } from "../src/check.js";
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
  runners.js.mockImplementation(
    (request: CensusRequest): CensusRun => ({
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
    }),
  );
});

afterEach(() => repo.cleanup());

describe("census orchestration", () => {
  it("runs affected files at both revisions and ignores dirty edits for an explicit head", () => {
    repo.write("test/a.test.js", "1\n");
    const head = repo.commit("head");
    repo.write("test/a.test.js", "3\n");
    const fixed = runCheck({ cwd: repo.dir, base, head, mutation: false });
    expect(fixed.status).toBe("fail");
    expect(fixed.weakening.map((finding) => finding.rule)).toEqual(["assertions_removed"]);
    expect(fixed.census?.base.tests[0]?.assertions).toBe(2);
    expect(fixed.census?.head.tests[0]?.assertions).toBe(1);
    expect(runners.js.mock.calls.map(([request]) => request.files)).toEqual([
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
    expect(runners.js).toHaveBeenCalledTimes(1);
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
        expect.objectContaining({ rule: "assertion_count_unverified", severity: "warning" }),
      ],
      census: {
        assertionContract: { otherAssertions: "advisory_only", nullCount: "unobservable" },
        head: { tests: [{ assertions: null }] },
      },
    });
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
});
