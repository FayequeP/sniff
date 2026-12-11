import { describe, expect, it } from "vitest";
import { buildVerdict } from "../src/verdict.js";
import { analyzeJsTests } from "../src/weakening/js.js";

const rules = (base: string | null, head: string | null, path = "src/a.test.ts") =>
  analyzeJsTests([{ path, base, head }]).map((finding) => finding.rule);

const check = (
  base: string | null,
  head: string | null,
  path = "src/a.test.ts",
  readModule?: Parameters<typeof analyzeJsTests>[1],
) => {
  const weakening = analyzeJsTests([{ path, base, head }], readModule);
  return {
    status: buildVerdict({ base: null, head: null, weakening, durationMs: 0 }).status,
    findings: weakening.map(({ rule, severity }) => `${rule}:${severity}`),
  };
};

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
const mathModule = () => ({
  path: "src/math.ts",
  source:
    "export const add=(a,b)=>a+b;export const div=(a,b)=>{if(b===0)throw new Error('zero');return a/b;};",
});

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

  it("warns instead of failing when a removed test may have been rewritten under a new name", () => {
    const head = BASE.replace(
      'it("throws", () => {',
      'it("rejects zero", () => {\n    expect(1).toBe(1);',
    );
    const [finding, ...rest] = analyzeJsTests([{ path: "src/a.test.ts", base: BASE, head }]);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      rule: "weakening_unverified",
      severity: "warning",
      test: null,
      detail: "could not verify test replacement identity statically",
    });
  });

  it.each([
    ['it.skip("adds"', "test_skipped", "error", "it.skip added; 1 existing test no longer run"],
    ['xit("adds"', "test_skipped", "error", "xit added; 1 existing test no longer run"],
    [
      'it.skipIf(ci)("adds"',
      "weakening_unverified",
      "warning",
      "could not verify test identity or execution, conditional skip statically",
    ],
  ])("reports a newly added %s marker", (marker, rule, severity, detail) => {
    const [finding] = analyzeJsTests([
      { path: "src/a.test.ts", base: BASE, head: BASE.replace('it("adds"', marker) },
    ]);
    expect(finding).toMatchObject({
      rule,
      severity,
      line: 2,
      detail,
    });
  });

  it("reports describe.skip once for every existing test it covers", () => {
    const findings = analyzeJsTests([
      { path: "src/a.test.ts", base: BASE, head: BASE.replace("describe(", "describe.skip(") },
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "test_skipped",
      severity: "error",
      line: 1,
      test: "src/a.test.ts › math",
      detail: "describe.skip added; 2 existing tests no longer run",
    });
  });

  it("reports a test turned into a todo as skipped", () => {
    const head = BASE.replace(/it\("throws", \(\) => \{[\s\S]*?\n {2}\}\);/, 'it.todo("throws");');
    expect(check(BASE, head)).toEqual({ status: "fail", findings: ["test_skipped:error"] });
  });

  it("ignores skip markers on new tests and on tests that were already skipped", () => {
    const skipped = BASE.replace("describe(", "describe.skip(");
    expect(rules(skipped, skipped.replace('it("adds"', 'it.skip("adds"'))).toEqual([]);
    expect(rules(BASE, BASE.replace("});\n", '});\n  it.skip("later", () => {});\n'))).toEqual([]);
  });

  it("treats a looser matcher in a newly enabled test as advisory", () => {
    const base = 'test.skip("value", () => expect(4).toBe(4));';
    const head = 'test("value", () => expect(4).toBeDefined());';
    expect(check(base, head)).toEqual({ status: "pass", findings: ["assertion_loosened:warning"] });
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
      severity: "warning",
      line: 2,
      test: "src/a.test.ts › math › adds",
      detail: "assertions fell from 2 to 1",
    });
    expect(check(BASE, head)).toEqual({ status: "pass", findings: ["assertions_removed:warning"] });
  });

  it("counts assert, node:test and ava context assertions", () => {
    const base = `test("a", (t) => {\n  assert(x);\n  assert.equal(x, 1);\n  t.assert.ok(x);\n  t.is(x, 1);\n});\n`;
    expect(rules(base, base)).toEqual([]);
    expect(check(base, base.replace("  t.is(x, 1);\n", ""))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning"],
    });
    expect(check(base, base.replace("  assert.equal(x, 1);\n", ""))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning"],
    });
  });

  it.each([
    ["toBe(3)", "toBeDefined()", false],
    ["toBe(3)", "toBeTruthy()", false],
    ["toBe(3)", "toSatisfy(expect.any(Number))", true],
    ["toBe(3)", "not.toBeFalsy()", true],
  ])("warns when %s is loosened to %s alongside another assertion", (strict, loose, unverified) => {
    const base = `import {add,div} from './math';\n${BASE}`;
    const head = base.replace(`expect(add(1, 2)).${strict}`, `expect(add(1, 2)).${loose}`);
    expect(check(base, head, undefined, mathModule)).toEqual({
      status: "pass",
      findings: [
        "assertion_loosened:warning",
        ...(unverified ? ["weakening_unverified:warning"] : []),
      ],
    });
  });

  it("reports toThrow(message) loosened to toThrow()", () => {
    const base = `import {add,div} from './math';\n${BASE}`;
    const head = base.replace('toThrow("zero")', "toThrow()");
    const [finding] = analyzeJsTests([{ path: "src/a.test.ts", base, head }], mathModule);
    expect(finding).toMatchObject({
      rule: "assertion_loosened",
      severity: "error",
      detail: "strict matchers fell from 1 to 0 while loose ones rose from 0 to 1",
    });
    expect(check(base, head, undefined, mathModule)).toEqual({
      status: "fail",
      findings: ["assertion_loosened:error"],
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
    const base = `it.each([1, 2])("n %i", (n) => {\n  expect(n).toBe(n);\n});\ntest.each\`a\n\${1}\`("t", () => {\n  expect(1).toBe(1);\n});\n`;
    expect(rules(base, base)).toEqual([]);
    expect(check(base, base.replace("it.each", "it.skip.each"))).toEqual({
      status: "fail",
      findings: ["test_skipped:error"],
    });
    expect(check(base, base.replace("test.each", "test.only.each"))).toEqual({
      status: "fail",
      findings: ["test_focused:error"],
    });
  });

  it("parses TSX and JS test files", () => {
    const tsx =
      'it("renders", () => {\n  const el = <App name={"x" as string} />;\n  expect(el).toBeDefined();\n});\n';
    expect(rules(tsx, tsx.replace("toBeDefined()", "toBe(el)"), "src/App.test.tsx")).toEqual([
      "weakening_unverified",
    ]);
    const cjs =
      'const { test } = require("node:test");\ntest("a", (t) => {\n  t.assert.ok(1);\n});\n';
    expect(check(cjs, cjs.replace("  t.assert.ok(1);\n", ""), "a.test.cjs")).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning"],
    });
  });

  it("ignores unrelated calls named like test APIs", () => {
    const base = 'const custom = test.extend({});\nit("a", () => {\n  expect(1).toBe(1);\n});\n';
    expect(rules(base, base.replace("test.extend({})", "test.extend({ x: 1 })"))).toEqual([]);
  });

  it("reports a file it cannot parse instead of inferring deletions from it", () => {
    const [finding, ...rest] = analyzeJsTests([
      { path: "src/a.test.ts", base: BASE, head: 'it("adds", () => {{{{' },
    ]);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      rule: "test_parse_failed",
      severity: "warning",
      line: 1,
      test: null,
    });
    expect(finding?.detail).toMatch(
      /^could not parse head: .+; 2 base tests could not be verified$/,
    );
    expect(rules('it("adds", () => {{{{', BASE)).toEqual(["test_parse_failed"]);
  });

  it("treats recovered parser errors as an incomplete scan", () => {
    const head = BASE.replace("describe(", "const x = 1;\nconst x = 2;\ndescribe(");
    expect(rules(BASE, head)).toEqual(["test_parse_failed"]);
  });

  it("parses decorators, so skipping a test next to a decorated class is reported", () => {
    const base = BASE.replace(
      "describe(",
      "class Fixture {\n  @inject() service!: unknown;\n}\ndescribe(",
    );
    expect(rules(base, base)).toEqual([]);
    expect(check(base, base.replace('it("adds"', 'it.skip("adds"'))).toEqual({
      status: "fail",
      findings: ["test_skipped:error"],
    });
  });

  it("reports a test replaced by an unrelated one", () => {
    const head = BASE.replace(
      /it\("throws", \(\) => \{[\s\S]*?\n {2}\}\);/,
      'it("formats currency", () => {\n    expect(format(12.5, "EUR")).toEqual("€12.50");\n  });',
    );
    expect(rules(BASE, head)).toEqual(["weakening_unverified"]);
  });

  it("compares a test that keeps its title under a renamed describe against its original", () => {
    const head = BASE.replace('describe("math"', 'describe("arithmetic"').replace(
      "    expect(add(0, 0)).toEqual(0);\n",
      "    add(0, 0);\n",
    );
    expect(check(BASE, head)).toEqual({ status: "pass", findings: ["assertions_removed:warning"] });
  });

  it("does not take shared matcher syntax as evidence of a rename", () => {
    const base =
      'it("normalizes names", () => {\n  expect(normalize(" Ann ")).toBe("ann");\n});\nit("keeps ids", () => {\n  expect(id(1)).toBe(1);\n});\n';
    const replaced = base.replace(
      'it("normalizes names", () => {\n  expect(normalize(" Ann ")).toBe("ann");',
      'it("counts orders", () => {\n  expect(count(orders)).toBe(2);',
    );
    expect(analyzeJsTests([{ path: "a.test.ts", base, head: replaced }])).toMatchObject([
      { rule: "weakening_unverified", severity: "warning", test: null },
    ]);
    const removed = base.replace(/it\("normalizes names"[\s\S]*?\n\}\);\n/, "");
    expect(analyzeJsTests([{ path: "a.test.ts", base, head: removed }])).toMatchObject([
      { rule: "test_deleted", severity: "error" },
    ]);
  });

  it("fails on the net loss when more tests are removed than added", () => {
    const base = ["a", "b", "c", "d"]
      .map((n) => `it("${n}", () => {\n  expect(${n}()).toBe(1);\n});\n`)
      .join("");
    const head =
      base.split("});\n").slice(0, 1).join("") +
      '});\nit("e", () => {\n  expect(other()).toEqual(2);\n});\n';
    const findings = analyzeJsTests([{ path: "a.test.ts", base, head }]);
    expect(findings.map((finding) => [finding.test, finding.rule, finding.severity])).toEqual([
      [null, "test_deleted", "warning"],
      [null, "test_deleted", "warning"],
      [null, "weakening_unverified", "warning"],
    ]);
    expect(
      buildVerdict({ base: null, head: null, weakening: findings, durationMs: 0 }).status,
    ).toBe("pass");
    expect(findings[0]?.detail).toBe(
      "3 tests removed and only 1 added in this file, so at least 2 were lost",
    );
  });

  it("pairs describe.each registrations that share a title template one to one", () => {
    const base =
      'describe.each([[1], [2]])("n %i", (n) => {\n  it("runs", () => {\n    expect(n).toBe(n);\n  });\n});\ndescribe.each([[3]])("n %i", (n) => {\n  it("runs", () => {\n    expect(n).toBe(n);\n  });\n});\n';
    expect(
      check(base, base.replace("describe.each([[3]])", "// third\ndescribe.each([[3]])")),
    ).toEqual({ status: "pass", findings: ["weakening_unverified:warning"] });
    expect(check(base, base.replace("[[1], [2]]", "[[1]]"))).toEqual({
      status: "pass",
      findings: ["test_deleted:warning", "weakening_unverified:warning"],
    });
  });

  it("collects aliases only from test runner imports and requires", () => {
    const base =
      'const opts = { test: log };\nlog("not a test");\nit("a", () => {\n  expect(1).toBe(1);\n});\n';
    expect(rules(base, base.replace('log("not a test");\n', ""))).toEqual([]);
    const required =
      'const { test: check } = require("node:test");\ncheck("a", (t) => {\n  t.assert.ok(1);\n});\n';
    expect(check(required, required.replace("check(", "check.skip("))).toEqual({
      status: "pass",
      findings: ["test_skipped:warning", "weakening_unverified:warning"],
    });
  });

  it("counts a test in a named suite callback once, so inlining it changes nothing", () => {
    const named =
      'const body = () => {\n  it("a", () => {\n    expect(1).toBe(1);\n  });\n};\ndescribe("s", body);\n';
    const inline = 'describe("s", () => {\n  it("a", () => {\n    expect(1).toBe(1);\n  });\n});\n';
    expect(check(named, inline)).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
    expect(check(inline, named)).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
  });

  it("counts Chai terminal property assertions but not a bare expectation", () => {
    const base = 'it("a", () => {\n  expect(ok()).toBe(true);\n});\n';
    expect(rules(base, base.replace("toBe(true)", "to.be.true"))).toEqual([]);
    expect(check(base, base.replace(".toBe(true)", ".to.be"))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning"],
    });
  });

  it("recognizes aliased test functions, also in a deleted file", () => {
    const base =
      'import { it as check } from "vitest";\ncheck("a", () => {\n  expect(1).toBe(1);\n});\n';
    expect(check(base, base.replace("check(", "check.skip("))).toEqual({
      status: "pass",
      findings: ["test_skipped:warning", "weakening_unverified:warning"],
    });
    const [finding] = analyzeJsTests([{ path: "src/a.test.ts", base, head: null }]);
    expect(finding).toMatchObject({
      rule: "test_file_deleted",
      severity: "error",
      detail: "test file deleted with 1 test not found in another changed test file",
    });
  });

  it("reports a deleted test file even when no test call was recognized", () => {
    const [finding] = analyzeJsTests([
      { path: "src/a.test.ts", base: 'runCases(require("./cases"));\n', head: null },
    ]);
    expect(finding).toMatchObject({
      rule: "test_file_deleted",
      severity: "error",
      detail: "test file deleted; its base version has no recognizable tests",
    });
  });

  it("resolves a callback extracted into a local function", () => {
    const base = 'it("adds", () => {\n  expect(add(1, 2)).toBe(3);\n});\n';
    const extracted = 'const adds = () => {\n  expect(add(1, 2)).toBe(3);\n};\nit("adds", adds);\n';
    const declared = 'function adds() {\n  expect(add(1, 2)).toBe(3);\n}\nit("adds", adds);\n';
    expect(check(base, extracted)).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
    expect(check(base, declared)).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
    expect(check(base, extracted.replace("toBe(3)", "toBeDefined()"))).toEqual({
      status: "pass",
      findings: ["assertion_loosened:warning", "weakening_unverified:warning"],
    });
  });

  it("treats an unresolvable callback as unknown, not as zero assertions", () => {
    const head = 'import { adds } from "./cases";\nit("adds", adds);\n';
    expect(rules('it("adds", () => {\n  expect(add(1, 2)).toBe(3);\n});\n', head)).toEqual([
      "weakening_unverified",
    ]);
    expect(rules(null, head)).toEqual(["weakening_unverified"]);
  });

  it("reports fewer literal .each rows", () => {
    const base =
      'describe.each([[1], [2], [3]])("n %i", (n) => {\n  it("runs", () => {\n    expect(n).toBe(n);\n  });\n});\n';
    const [finding, ...rest] = analyzeJsTests([
      { path: "src/a.test.ts", base, head: base.replace("[[1], [2], [3]]", "[[1]]") },
    ]);
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      rule: "test_deleted",
      severity: "error",
      line: 1,
      detail: "describe.each rows fell from 3 to 1",
    });
    expect(check(base, base.replace("[[1], [2], [3]]", "[[1]]"))).toEqual({
      status: "fail",
      findings: ["test_deleted:error"],
    });
    expect(rules(base, base.replace("[[1], [2], [3]]", "[[1], [2], [3], [4]]"))).toEqual([]);
    expect(
      analyzeJsTests([
        { path: "src/a.test.ts", base, head: base.replace("[[1], [2], [3]]", "rows") },
      ]),
    ).toMatchObject([
      { rule: "weakening_unverified", severity: "warning" },
      { rule: "weakening_unverified", severity: "warning" },
    ]);
  });

  it("reads literal skipIf and runIf conditions", () => {
    expect(check(BASE, BASE.replace('it("adds"', 'it.skipIf(false)("adds"'))).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
    expect(check(BASE, BASE.replace('it("adds"', 'it.runIf(true)("adds"'))).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
    expect(check(BASE, BASE.replace('it("adds"', 'it.skipIf(true)("adds"'))).toEqual({
      status: "pass",
      findings: ["test_skipped:warning", "weakening_unverified:warning"],
    });
    expect(check(BASE, BASE.replace('it("adds"', 'it.runIf(false)("adds"'))).toEqual({
      status: "pass",
      findings: ["test_skipped:warning", "weakening_unverified:warning"],
    });
  });

  it("serializes BigInt literals in generated test registrations", () => {
    const generated = (factor: string) =>
      `${BASE}const sizes = () => [1, 2];\nfor (const size of sizes()) {\n  it(\`scales \${size}\`, () => {\n    expect(BigInt(size) * ${factor}).toBeGreaterThan(0n);\n  });\n}\n`;
    expect(check(generated("10n"), generated("20n"))).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
  });

  it("counts only completed expect chains as assertions", () => {
    const head = BASE.replace("expect(add(0, 0)).toEqual(0);", "expect(add(0, 0));");
    expect(check(BASE, head)).toEqual({ status: "pass", findings: ["assertions_removed:warning"] });
  });
});
