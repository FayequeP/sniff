import { describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import type { CensusCase, CensusRun } from "../src/census/types.js";
import type { ChangedFile } from "../src/diff.js";

const test = (
  name: string,
  assertions: number | null,
  status: CensusCase["status"] = "passed",
  file = "test/a.test.ts",
): CensusCase => ({ file, name, status, assertions, line: 4 });
const run = (tests: CensusCase[], focused: CensusRun["focused"] = []): CensusRun => ({
  tests,
  focused,
  state: "ok",
  reason: null,
});
const rules = (before: CensusRun, after: CensusRun, files: ChangedFile[] = []) =>
  compareCensus(before, after, files).map((finding) => finding.rule);

describe("runtime census comparison", () => {
  it("recognizes deletion, skip, todo, focus and a reduced assertion count", () => {
    const before = run([test("gone", 1), test("skip", 1), test("todo", 1), test("less", 2)]);
    const after = run(
      [test("skip", null, "skipped"), test("todo", null, "todo"), test("less", 1)],
      [{ file: "test/a.test.ts", name: "less", line: 4 }],
    );
    expect(rules(before, after).sort()).toEqual([
      "assertions_removed",
      "test_deleted",
      "test_focused",
      "test_skipped",
      "test_todo",
    ]);
  });

  it("uses rename pairing and preserves identical tests moved across changed files", () => {
    const before = run([test("a", 2), test("b", 1)]);
    const after = run([
      test("a", 2, "passed", "test/new.test.ts"),
      test("b", 1, "passed", "test/other.test.ts"),
    ]);
    expect(
      rules(before, after, [
        { status: "R", oldPath: "test/a.test.ts", path: "test/new.test.ts", ranges: [] },
      ]),
    ).toEqual([]);
  });

  it("does not let an identical skipped copy displace a passing copy", () => {
    const before = run([test("same", 1)]);
    const after = run([test("same", null, "skipped"), test("same", 1)]);
    expect(rules(before, after)).toEqual(["test_skipped"]);
  });

  it("matches duplicate identities without inventing assertion loss", () => {
    const before = run([test("same", 1), test("same", 2)]);
    const after = run([test("same", 0), test("same", 2)]);
    expect(rules(before, after)).toEqual(["assertions_removed"]);
    const fewer = run([test("same", 2)]);
    expect(rules(before, fewer)).toEqual(["test_deleted"]);
  });

  it("does not silently pair ambiguous duplicate names across unrelated files", () => {
    const before = run([test("same", 1), test("same", 1, "passed", "test/b.test.ts")]);
    const after = run([
      test("same", 1, "passed", "test/b.test.ts"),
      test("same", 1, "passed", "test/b.test.ts"),
    ]);
    expect(rules(before, after)).toEqual(["census_unverified"]);
  });

  it("does not pair unrelated tests from different languages", () => {
    const before = run([test("same", 1, "passed", "tests/test_a.py")]);
    const after = run([test("same", 1, "passed", "tests/a.test.js")]);
    expect(rules(before, after)).toEqual(["test_deleted"]);
  });

  it("distinguishes flattened Jest names with different title segments", () => {
    const before = { ...test("a b c", 1), runner: "jest" as const, identity: '["a b","c"]' };
    const after = { ...test("a b c", 1), runner: "jest" as const, identity: '["a","b c"]' };
    expect(rules(run([before]), run([after]))).toEqual(["test_deleted"]);
  });

  it("distinguishes flattened focused suite identities", () => {
    const before = { file: "a.test.js", name: "a b", identity: '["a b"]', line: 1 };
    const after = { file: "a.test.js", name: "a b", identity: '["a","b"]', line: 1 };
    expect(rules(run([], [before]), run([], [after]))).toEqual(["test_focused"]);
  });

  it("only compares positive observable base counts", () => {
    expect(rules(run([test("case", 0)]), run([test("case", 0)]))).toEqual([]);
    expect(rules(run([test("case", 0)]), run([test("case", null)]))).toEqual([]);
    expect(rules(run([test("case", 2)]), run([test("case", null)]))).toEqual([
      "assertion_count_unverified",
    ]);
    expect(rules(run([test("case", null)]), run([test("case", 0)]))).toEqual([]);
    expect(rules(run([test("case", null)]), run([test("case", null, "skipped")]))).toEqual([
      "test_skipped",
    ]);
    expect(rules(run([test("case", null)]), run([]))).toEqual(["test_deleted"]);
    expect(rules(run([test("case", 2)]), run([test("case", 1)]))).toEqual(["assertions_removed"]);
  });

  it("pairs observable duplicate counts before unobservable copies", () => {
    const before = run([test("same", 1), test("same", 2)]);
    const after = run([test("same", null), test("same", 2)]);
    expect(compareCensus(before, after, [])).toEqual([
      expect.objectContaining({ rule: "assertion_count_unverified", severity: "warning" }),
    ]);
  });

  it("preserves existing skips and focus, but rejects new ones", () => {
    const focus = [{ file: "test/a.test.ts", name: "focused", line: 4 }];
    const before = run([test("skip", null, "skipped"), test("todo", null, "todo")], focus);
    expect(
      rules(before, run([test("skip", null, "skipped"), test("todo", null, "todo")], focus)),
    ).toEqual([]);
    expect(rules(run([]), run([test("new", null, "todo")]))).toEqual(["test_todo"]);
    const movedFocus = [{ file: "test/other.test.ts", name: "focused", line: 4 }];
    expect(rules(run([], focus), run([], movedFocus))).toEqual(["test_focused"]);
  });
});
