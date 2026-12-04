import { describe, expect, it } from "vitest";
import { assertionCountWarnings, compareCensus, matchCensus } from "../src/census/compare.js";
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

  it("reuses the original pairing when adding static loss evidence", () => {
    const before = run([
      { ...test("less", 2), identity: '["less"]', runner: "jest" },
      test("gone", 1),
      test("unknown", null),
    ]);
    const after = run(
      [{ ...test("less", 1), identity: '["less"]', runner: "jest" }, test("unknown", null)],
      [{ file: "test/a.test.ts", name: "less", line: 4 }],
    );
    const losses = [
      {
        baseFile: "test/a.test.ts",
        file: "test/a.test.ts",
        language: "js" as const,
        identity: '["less"]',
      },
    ];
    const matches = matchCensus(before, after, []);
    const initial = compareCensus(before, after, [], [], matches);
    const result = compareCensus(before, after, [], losses, matches);
    expect(initial.find((finding) => finding.rule === "assertions_removed")?.severity).toBe(
      "warning",
    );
    expect(result.find((finding) => finding.rule === "assertions_removed")?.severity).toBe("error");
    expect(result).toEqual(compareCensus(before, after, [], losses));
    expect(result.map((finding) => finding.rule).sort()).toEqual([
      "assertion_count_unverified",
      "assertions_removed",
      "test_deleted",
      "test_focused",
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

  it("downgrades a pytest test replaced by passing parametrized cases of the same function", () => {
    const file = "tests/test_commands.py";
    const py = (name: string, status: CensusCase["status"] = "passed"): CensusCase => ({
      ...test(name, null, status, file),
      runner: "pytest",
    });
    const before = run([py("test_other_command_invoke_with_defaults")]);
    const after = run([
      py("test_other_command_invoke_with_defaults[opt_params0-42]"),
      py("test_other_command_invoke_with_defaults[opt_params1-15]"),
      py("test_other_command_invoke_with_defaults[opt_params2-expected2]"),
    ]);
    const deleted = compareCensus(before, after, []).filter(
      (finding) => finding.rule === "test_deleted",
    );
    expect(deleted).toEqual([
      expect.objectContaining({
        severity: "warning",
        file,
        test: "test_other_command_invoke_with_defaults",
        detail: expect.stringContaining("parametrized at head into 3 passing cases"),
      }),
    ]);
  });

  it("still blocks a pytest deletion without a passing parametrized successor", () => {
    const file = "tests/test_commands.py";
    const py = (name: string, status: CensusCase["status"] = "passed", at = file): CensusCase => ({
      ...test(name, 1, status, at),
      runner: "pytest",
    });
    const severity = (after: CensusCase[]) =>
      compareCensus(run([py("test_defaults")]), run(after), [])
        .filter((finding) => finding.rule === "test_deleted")
        .map((finding) => finding.severity);
    expect(severity([])).toEqual(["error"]);
    expect(severity([py("test_defaults_extra[a]")])).toEqual(["error"]);
    expect(severity([py("test_defaults[a]"), py("test_defaults[b]", "failed")])).toEqual(["error"]);
    expect(severity([py("test_defaults[a]", "passed", "tests/test_other.py")])).toEqual(["error"]);
    expect(
      compareCensus(
        run([{ ...test("defaults", 1), runner: "jest" }]),
        run([{ ...test("defaults[a]", 1), runner: "jest" }]),
        [],
      ).map((finding) => [finding.rule, finding.severity]),
    ).toEqual([["test_deleted", "error"]]);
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
    expect(rules(run([test("case", 0)]), run([test("case", null)]))).toEqual([
      "assertion_count_unverified",
    ]);
    expect(rules(run([test("case", 2)]), run([test("case", null)]))).toEqual([
      "assertion_count_unverified",
    ]);
    expect(rules(run([test("case", null)]), run([test("case", 0)]))).toEqual([
      "assertion_count_unverified",
    ]);
    expect(rules(run([test("case", null)]), run([test("case", null, "skipped")]))).toEqual([
      "assertion_count_unverified",
      "test_skipped",
    ]);
    expect(rules(run([test("case", null)]), run([]))).toEqual([
      "assertion_count_unverified",
      "test_deleted",
    ]);
    expect(rules(run([test("case", 2)]), run([test("case", 1)]))).toEqual(["assertions_removed"]);
  });

  it("pairs observable duplicate counts before unobservable copies", () => {
    const before = run([test("same", 1), test("same", 2)]);
    const after = run([test("same", null), test("same", 2)]);
    expect(compareCensus(before, after, [])).toEqual([
      expect.objectContaining({ rule: "assertion_count_unverified", severity: "warning" }),
    ]);
  });

  it("coalesces duplicate owners without losing side-specific evidence", () => {
    const before = run([
      { ...test("same", null), line: 2 },
      { ...test("same", 2), line: 3 },
    ]);
    const after = run([
      { ...test("same", 2), line: 2 },
      { ...test("same", null), line: 3 },
    ]);
    const warnings = assertionCountWarnings(before, after, []);
    expect(warnings).toEqual([
      expect.objectContaining({
        line: 3,
        test: null,
        tests: ["same"],
        detail: expect.stringContaining("on the base and head sides"),
      }),
    ]);
    expect(warnings[0]?.detail).not.toContain("All observed tests");
    expect(rules(before, after)).not.toContain("assertions_removed");
  });

  it.each([
    [0, null, "head"],
    [2, null, "head"],
    [null, 0, "base"],
    [null, 2, "base"],
    [null, null, "base and head"],
  ] as const)("warns once for a %s to %s count", (before, after, side) => {
    const findings = compareCensus(run([test("case", before)]), run([test("case", after)]), []);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "assertion_count_unverified",
      severity: "warning",
      file: "test/a.test.ts",
      line: 4,
      test: null,
      tests: ["case"],
    });
    expect(findings[0]?.detail).toContain(`on the ${side} side`);
    expect(findings[0]?.detail).toContain("unsupported assertion access");
    expect(findings[0]?.detail).toContain("uncertain ownership");
    expect(findings[0]?.detail).toContain("runner count limitations");
    expect(findings[0]?.detail).toContain("source-integrity barriers");
  });

  it("uses fixed detail and keeps runtime titles only in the structured tests field", () => {
    const titles = ["secret-title-123", "<img src=x onerror=alert(1)>", "secret %s\nnext line"];
    const warnings = titles.map(
      (title) => compareCensus(run([test(title, null)]), run([test(title, null)]), [])[0],
    );
    expect(warnings.map((warning) => warning?.test)).toEqual([null, null, null]);
    expect(warnings.map((warning) => warning?.tests)).toEqual(titles.map((title) => [title]));
    expect(warnings[0]?.detail).toEqual(warnings[1]?.detail);
    expect(warnings[0]?.detail).toEqual(warnings[2]?.detail);
    const combined = assertionCountWarnings(
      run(titles.map((title) => test(title, null))),
      run(titles.map((title) => test(title, null))),
      [],
    );
    expect(combined).toHaveLength(1);
    expect(combined[0]?.tests).toEqual(titles);
    expect(combined[0]?.detail).toEqual(warnings[0]?.detail);
    for (const title of titles) expect(combined[0]?.detail).not.toContain(title);
  });

  it("retains distinct unobservable names for a shared identity across revisions", () => {
    const before = { ...test("old title", null), identity: "stable-identity" };
    const after = { ...test("new title", null), identity: "stable-identity" };
    const warnings = assertionCountWarnings(run([before]), run([after]), []);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.tests).toEqual(["old title", "new title"]);
    expect(warnings[0]?.detail).not.toContain("old title");
    expect(warnings[0]?.detail).not.toContain("new title");
  });

  it("calls out all-null files separately for each census side", () => {
    const before = run([
      test("first", null),
      test("second", null),
      test("skip", null, "skipped"),
      test("other", 1, "passed", "test/b.test.ts"),
    ]);
    const after = run([
      test("first", null),
      test("second", 1),
      test("skip", null, "skipped"),
      test("other", null, "passed", "test/b.test.ts"),
    ]);
    const findings = assertionCountWarnings(before, after, []);
    expect(findings.map((finding) => finding.tests)).toEqual([["first", "second"], ["other"]]);
    expect(findings.every((finding) => finding.test === null)).toBe(true);
    expect(findings[0]?.detail).toContain(
      "All observed tests in at least one contributing base file have null assertion counts.",
    );
    expect(findings[0]?.detail).not.toContain(
      "All observed tests in the head file have null assertion counts.",
    );
    expect(findings[1]?.detail).toContain(
      "All observed tests in the head file have null assertion counts.",
    );
    expect(findings[1]?.detail).not.toContain(
      "All observed tests in at least one contributing base file have null assertion counts.",
    );
  });

  it("scopes an all-null caveat to a contributing base file after multiple moves", () => {
    const before = run([
      test("first", null, "passed", "test/old-a.test.ts"),
      test("second", null, "passed", "test/old-b.test.ts"),
      test("independent", 2, "passed", "test/old-b.test.ts"),
    ]);
    const after = run([
      test("first", 1, "passed", "test/new.test.ts"),
      test("second", 1, "passed", "test/new.test.ts"),
      test("independent", 2, "passed", "test/old-b.test.ts"),
    ]);
    const warnings = assertionCountWarnings(before, after, []);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      file: "test/new.test.ts",
      test: null,
      tests: ["first", "second"],
    });
    expect(warnings[0]?.detail).toContain("on the base side");
    expect(warnings[0]?.detail).toContain(
      "All observed tests in at least one contributing base file have null assertion counts.",
    );
    expect(warnings[0]?.detail).not.toContain("in the head file");
  });

  it("does not warn for null counts on skipped or todo tests alone", () => {
    const before = run([test("skip", null, "skipped"), test("todo", null, "todo")]);
    const after = run([
      test("skip", null, "skipped"),
      test("todo", null, "todo"),
      test("new", null, "skipped"),
    ]);
    expect(assertionCountWarnings(before, after, [])).toEqual([]);
    expect(rules(before, after)).toEqual(["test_skipped"]);
  });

  it("retains other findings when null counts share a file with observable tests", () => {
    const before = run([
      test("opaque a", null),
      test("opaque b", 1),
      test("numeric loss", 2),
      test("new skip", 1),
      test("independent", 2, "passed", "test/b.test.ts"),
    ]);
    const after = run(
      [
        test("opaque a", null),
        test("opaque b", null),
        test("numeric loss", 1),
        test("new skip", null, "skipped"),
        test("independent", 2, "passed", "test/b.test.ts"),
      ],
      [{ file: "test/a.test.ts", name: "numeric loss", line: 4 }],
    );
    const findings = compareCensus(before, after, []);
    const warnings = findings.filter((finding) => finding.rule === "assertion_count_unverified");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      file: "test/a.test.ts",
      test: null,
    });
    expect(warnings[0]?.tests?.sort()).toEqual(["opaque a", "opaque b"]);
    expect(findings.map((finding) => finding.rule).sort()).toEqual([
      "assertion_count_unverified",
      "assertions_removed",
      "test_focused",
      "test_skipped",
    ]);
    expect(findings).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", test: "numeric loss" }),
    );
  });

  it("warns when an executed side is paired with a skipped or todo side", () => {
    const before = run([test("skip", null, "skipped"), test("passed", null)]);
    const after = run([test("skip", null), test("passed", null, "todo")]);
    const warnings = assertionCountWarnings(before, after, []);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.tests?.sort()).toEqual(["passed", "skip"]);
    expect(warnings[0]?.detail).toContain("on the base and head sides");
  });

  it("returns only count warnings for failed and unmatched tests on incomplete runs", () => {
    const before = {
      ...run([test("broken", null, "failed"), test("deleted", 2), test("base only", null)]),
      state: "failed" as const,
    };
    const after = {
      ...run([test("broken", null, "failed"), test("head only", null), test("new", null, "todo")]),
      state: "unverified" as const,
    };
    const warnings = assertionCountWarnings(before, after, []);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.tests?.sort()).toEqual(["base only", "broken", "head only"]);
    expect(warnings.every((warning) => warning.rule === "assertion_count_unverified")).toBe(true);
    expect(warnings[0]?.detail).toContain("on the base and head sides");
  });

  it("pairs moved tests and reports ambiguous unmatched cases without assertion-loss errors", () => {
    const before = run([test("moved", null, "passed", "test/old.test.ts")]);
    const after = run([test("moved", null, "passed", "test/new.test.ts")]);
    const files: ChangedFile[] = [
      { status: "R", oldPath: "test/old.test.ts", path: "test/new.test.ts", ranges: [] },
    ];
    expect(assertionCountWarnings(before, after, files)).toEqual([
      expect.objectContaining({ file: "test/new.test.ts", test: null, tests: ["moved"] }),
    ]);

    const ambiguousBefore = run([
      test("same", null, "passed", "test/a.test.ts"),
      test("same", 2, "passed", "test/b.test.ts"),
    ]);
    const ambiguousAfter = run([
      test("same", null, "passed", "test/c.test.ts"),
      test("same", 1, "passed", "test/d.test.ts"),
    ]);
    const findings = compareCensus(ambiguousBefore, ambiguousAfter, []);
    expect(findings.filter((finding) => finding.rule === "assertion_count_unverified")).toEqual([
      expect.objectContaining({ file: "test/a.test.ts", test: null, tests: ["same"] }),
      expect.objectContaining({ file: "test/c.test.ts", test: null, tests: ["same"] }),
    ]);
    expect(findings.map((finding) => finding.rule)).toContain("census_unverified");
    expect(findings.map((finding) => finding.rule)).not.toContain("assertions_removed");
  });

  it("aggregates renamed, moved and unmatched records into their destination files", () => {
    const before = run([
      test("renamed", null, "passed", "test/old.test.ts"),
      test("removed", null, "failed", "test/old.test.ts"),
      test("moved", null, "passed", "test/from.test.ts"),
    ]);
    const after = run([
      test("renamed", null, "passed", "test/new.test.ts"),
      test("added", null, "passed", "test/new.test.ts"),
      test("moved", 1, "passed", "test/new.test.ts"),
    ]);
    const files: ChangedFile[] = [
      { status: "R", oldPath: "test/old.test.ts", path: "test/new.test.ts", ranges: [] },
    ];
    const warnings = assertionCountWarnings(before, after, files);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ file: "test/new.test.ts", test: null });
    expect(warnings[0]?.tests?.sort()).toEqual(["added", "moved", "removed", "renamed"]);
    expect(warnings[0]?.detail).toContain("on the base and head sides");
    expect(warnings[0]?.detail).not.toContain("in the head file");
  });

  it("retains every ambiguous null owner in its own file while deduplicating names", () => {
    const before = run([
      test("same", null, "passed", "test/a.test.ts"),
      test("same", null, "passed", "test/b.test.ts"),
      test("same", null, "passed", "test/b.test.ts"),
    ]);
    const after = run([
      test("same", null, "passed", "test/c.test.ts"),
      test("same", null, "passed", "test/c.test.ts"),
      test("same", null, "failed", "test/d.test.ts"),
    ]);
    const warnings = assertionCountWarnings(before, after, []);
    expect(warnings.map(({ file, test: name, tests }) => ({ file, name, tests }))).toEqual([
      { file: "test/a.test.ts", name: null, tests: ["same"] },
      { file: "test/b.test.ts", name: null, tests: ["same"] },
      { file: "test/c.test.ts", name: null, tests: ["same"] },
      { file: "test/d.test.ts", name: null, tests: ["same"] },
    ]);
    for (const warning of warnings.slice(0, 2)) {
      expect(warning.detail).toContain("on the base side");
      expect(warning.detail).not.toContain("on the head side");
    }
    for (const warning of warnings.slice(2)) {
      expect(warning.detail).toContain("on the head side");
      expect(warning.detail).not.toContain("contributing base file");
    }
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
