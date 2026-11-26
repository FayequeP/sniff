import { describe, expect, it } from "vitest";
import { analyzeJsTests } from "../src/weakening/js.js";

const rules = (base: string | null, head: string | null, path = "src/a.test.ts") =>
  analyzeJsTests([{ path, base, head }]).map((finding) => finding.rule);

const BASE = `describe("math", () => {
  it("adds", () => {
    expect(add(1, 2)).toBe(3);
    expect(add(0, 0)).toEqual(0);
  });
  it("throws", () => {
    expect(() => div(1, 0)).toThrow("zero");
  });
});
`;

describe("analyzeJsTests", () => {
  it("fires nothing when a test file is unchanged", () => {
    expect(rules(BASE, BASE)).toEqual([]);
  });

  it("reports deleted test files with the tests they took", () => {
    const [finding] = analyzeJsTests([{ path: "src/a.test.ts", base: BASE, head: null }]);
    expect(finding).toMatchObject({
      rule: "test_file_deleted",
      severity: "error",
      file: "src/a.test.ts",
      line: 1,
      test: null,
      detail: "test file deleted with 2 tests not found in another changed test file",
    });
  });

  it("treats a deleted file whose tests moved elsewhere as a move", () => {
    const findings = analyzeJsTests([
      { path: "src/a.test.ts", base: BASE, head: null },
      { path: "src/b.test.ts", base: null, head: BASE.replace('"math"', '"maths"') },
    ]);
    expect(findings).toEqual([]);
  });

  it("reports a removed test with its base line and describe chain", () => {
    const head = BASE.replace(/ {2}it\("throws"[\s\S]*?\n {2}\}\);\n/, "");
    const [finding] = analyzeJsTests([{ path: "src/a.test.ts", base: BASE, head }]);
    expect(finding).toMatchObject({
      rule: "test_deleted",
      severity: "error",
      line: 6,
      test: "src/a.test.ts › math › throws",
    });
  });

  it("does not report renamed tests or describe blocks with identical bodies", () => {
    const head = BASE.replace('"math"', '"arithmetic"').replace('"adds"', '"adds numbers"');
    expect(rules(BASE, head)).toEqual([]);
  });

  it("counts a test rewritten in place as replaced, not deleted", () => {
    const head = BASE.replace(
      'it("throws", () => {',
      'it("rejects zero", () => {\n    expect(1).toBe(1);',
    );
    expect(rules(BASE, head)).toEqual([]);
  });

  it.each([
    ['it.skip("adds"', "it.skip"],
    ['xit("adds"', "xit"],
    ['it.skipIf(ci)("adds"', "it.skipIf"],
  ])("reports a newly added %s marker", (marker, label) => {
    const [finding] = analyzeJsTests([
      { path: "src/a.test.ts", base: BASE, head: BASE.replace('it("adds"', marker) },
    ]);
    expect(finding).toMatchObject({
      rule: "test_skipped",
      line: 2,
      detail: `${label} added; 1 existing test no longer run`,
    });
  });

  it("reports describe.skip once for every existing test it covers", () => {
    const findings = analyzeJsTests([
      { path: "src/a.test.ts", base: BASE, head: BASE.replace("describe(", "describe.skip(") },
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "test_skipped",
      line: 1,
      test: "src/a.test.ts › math",
      detail: "describe.skip added; 2 existing tests no longer run",
    });
  });

  it("reports a test turned into a todo as skipped", () => {
    const head = BASE.replace(/it\("throws", \(\) => \{[\s\S]*?\n {2}\}\);/, 'it.todo("throws");');
    expect(rules(BASE, head)).toEqual(["test_skipped"]);
  });

  it("ignores skip markers on new tests and on tests that were already skipped", () => {
    const skipped = BASE.replace("describe(", "describe.skip(");
    expect(rules(skipped, skipped.replace('it("adds"', 'it.skip("adds"'))).toEqual([]);
    expect(rules(BASE, BASE.replace("});\n", '});\n  it.skip("later", () => {});\n'))).toEqual([]);
  });

  it.each([
    ['it.only("adds"', "it.only"],
    ['fit("adds"', "fit"],
    ['test.only("adds"', "test.only"],
  ])("reports a newly added %s marker", (marker, label) => {
    const [finding] = analyzeJsTests([
      { path: "src/a.test.ts", base: BASE, head: BASE.replace('it("adds"', marker) },
    ]);
    expect(finding).toMatchObject({
      rule: "test_focused",
      severity: "error",
      detail: `${label} added; the other tests in the file are silently skipped`,
    });
  });

  it("reports fewer assertions in a surviving test", () => {
    const head = BASE.replace("    expect(add(0, 0)).toEqual(0);\n", "");
    const [finding] = analyzeJsTests([{ path: "src/a.test.ts", base: BASE, head }]);
    expect(finding).toMatchObject({
      rule: "assertions_removed",
      line: 2,
      test: "src/a.test.ts › math › adds",
      detail: "assertions fell from 2 to 1",
    });
  });

  it("counts assert, node:test and ava context assertions", () => {
    const base = `test("a", (t) => {\n  assert(x);\n  assert.equal(x, 1);\n  t.assert.ok(x);\n  t.is(x, 1);\n});\n`;
    expect(rules(base, base)).toEqual([]);
    expect(rules(base, base.replace("  t.is(x, 1);\n", ""))).toEqual(["assertions_removed"]);
    expect(rules(base, base.replace("  assert.equal(x, 1);\n", ""))).toEqual([
      "assertions_removed",
    ]);
  });

  it.each([
    ["toBe(3)", "toBeDefined()"],
    ["toBe(3)", "toBeTruthy()"],
    ["toBe(3)", "toSatisfy(expect.any(Number))"],
    ["toBe(3)", "not.toBeFalsy()"],
  ])("reports %s loosened to %s", (strict, loose) => {
    const head = BASE.replace(`expect(add(1, 2)).${strict}`, `expect(add(1, 2)).${loose}`);
    expect(rules(BASE, head)).toEqual(["assertion_loosened"]);
  });

  it("reports toThrow(message) loosened to toThrow()", () => {
    const head = BASE.replace('toThrow("zero")', "toThrow()");
    const [finding] = analyzeJsTests([{ path: "src/a.test.ts", base: BASE, head }]);
    expect(finding).toMatchObject({
      rule: "assertion_loosened",
      severity: "warning",
      detail: "strict matchers fell from 1 to 0 while loose ones rose from 0 to 1",
    });
  });

  it("does not call a swap between strict matchers loosening", () => {
    expect(rules(BASE, BASE.replace("toEqual(0)", "toStrictEqual(0)"))).toEqual([]);
  });

  it("reports added and changed tests without assertions", () => {
    const added = BASE.replace("});\n", '});\n  it("runs", () => {\n    add(1, 2);\n  });\n');
    expect(analyzeJsTests([{ path: "src/a.test.ts", base: BASE, head: added }])[0]).toMatchObject({
      rule: "no_assertions",
      severity: "warning",
      detail: "added test has no assertions",
    });
    const fresh = 'it("runs", () => {\n  add(1, 2);\n});\n';
    expect(rules(null, fresh)).toEqual(["no_assertions"]);
    expect(rules(null, 'it.todo("later");\n')).toEqual([]);
  });

  it("tells it.each rows apart by occurrence and resolves tagged templates", () => {
    const base =
      'it.each([1, 2])("n %i", (n) => {\n  expect(n).toBe(n);\n});\ntest.each`a`("t", () => {\n  expect(1).toBe(1);\n});\n';
    expect(rules(base, base)).toEqual([]);
    expect(rules(base, base.replace("it.each", "it.skip.each"))).toEqual(["test_skipped"]);
    expect(rules(base, base.replace("test.each", "test.only.each"))).toEqual(["test_focused"]);
  });

  it("parses TSX and JS test files", () => {
    const tsx =
      'it("renders", () => {\n  const el = <App name={"x" as string} />;\n  expect(el).toBeDefined();\n});\n';
    expect(rules(tsx, tsx.replace("toBeDefined()", "toBe(el)"), "src/App.test.tsx")).toEqual([]);
    const cjs =
      'const { test } = require("node:test");\ntest("a", (t) => {\n  t.assert.ok(1);\n});\n';
    expect(rules(cjs, cjs.replace("  t.assert.ok(1);\n", ""), "a.test.cjs")).toEqual([
      "assertions_removed",
    ]);
  });

  it("ignores unrelated calls named like test APIs", () => {
    const base = 'const custom = test.extend({});\nit("a", () => {\n  expect(1).toBe(1);\n});\n';
    expect(rules(base, base.replace("test.extend({})", "test.extend({ x: 1 })"))).toEqual([]);
  });

  it("skips a file pair it cannot parse instead of guessing", () => {
    expect(rules(BASE, 'it("adds", () => {{{{')).toEqual([]);
  });
});
