import { describe, expect, it } from "vitest";
import type { WeakeningFinding } from "../src/verdict.js";
import {
  type CompoundCandidate,
  compoundFindings,
  MAX_COMPOUND_SITES,
} from "../src/weakening/compound.js";
import { analyzeJsTests } from "../src/weakening/js.js";

const header = 'const { f, setup } = require("./subject");\n';
const file = (body: string, extra = "") => `${header}${extra}test("t", () => {\n${body}\n});\n`;

function candidates(base: string, head: string): CompoundCandidate[] {
  const out: CompoundCandidate[] = [];
  analyzeJsTests(
    [{ path: "a.test.js", base, head }],
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    out,
  );
  return out;
}

const exact = "  const a = f(1);\n  const b = f(2);\n  expect(a).toBe(3);\n  expect(b).toBe(4);";
const ranged =
  "  const a = f(1);\n  const b = f(2);\n  expect(a).toBeGreaterThanOrEqual(3);\n  expect(b).toBeGreaterThanOrEqual(4);";

describe("compound-weakening candidates (FAY-172 C1/C3 isolation)", () => {
  it("pairs two isolated range loosenings on distinct local subjects", () => {
    expect(candidates(file(exact), file(ranged))).toEqual([
      {
        file: "a.test.js",
        test: "a.test.js › t",
        line: 2,
        paired: [
          { pattern: "range", subject: "a", line: 5 },
          { pattern: "range", subject: "b", line: 6 },
        ],
        isolated: [],
      },
    ]);
  });

  it("keeps one isolated loosening without a pair", () => {
    const base = "  const a = f(1);\n  expect(a).toBe(3);";
    expect(candidates(file(base), file(base.replace("toBe(3)", "toBeGreaterThan(2)")))).toEqual([
      expect.objectContaining({
        paired: [],
        isolated: [{ pattern: "range", subject: "a", line: 4 }],
      }),
    ]);
  });

  it.each([
    [
      "an exact check inside an exempt initializer (SNIF-8 r2)",
      "  const pair = f();\n  const a = pair[0];\n  const b = pair[1];\n  expect(a).toBe(3);\n  expect(b).toBe(4);",
      "  const pair = f();\n  const a = (expect(pair).toStrictEqual([3, 4]), pair[0]);\n  const b = pair[1];\n  expect(a).toBeGreaterThanOrEqual(3);\n  expect(b).toBeGreaterThanOrEqual(4);",
    ],
    [
      "a weaker check sharing its statement with an exact one (SNIF-8 r2)",
      "  const a = f(1);\n  expect(a).toBe(3);",
      "  const a = f(1);\n  expect(a).toBeGreaterThanOrEqual(3), expect([a]).toStrictEqual([3]);",
    ],
    ["the literal tuple", exact, `${ranged}\n  expect([a, b]).toStrictEqual([3, 4]);`],
    [
      "a local tuple alias",
      exact,
      `${ranged}\n  const pair = [a, b];\n  expect(pair).toStrictEqual([3, 4]);`,
    ],
    [
      "a frozen tuple alias",
      exact,
      `${ranged}\n  expect(Object.freeze([a, b])).toStrictEqual([3, 4]);`,
    ],
    [
      "a reused ingredient",
      "  const a = f(1);\n  expect(a).toBe(3);\n  expect(f(1)).toBe(3);",
      "  const a = f(1);\n  expect(a).toBeGreaterThan(2);\n  expect(f(1)).toBe(3);",
    ],
    [
      "an imported helper call in the test",
      "  const a = f(1);\n  setup();\n  expect(a).toBe(3);",
      "  const a = f(1);\n  setup();\n  expect(a).toBeGreaterThan(2);",
    ],
    [
      "a reassigned subject",
      "  let a = f(1);\n  a = f(2);\n  expect(a).toBe(3);",
      "  let a = f(1);\n  a = f(2);\n  expect(a).toBeGreaterThan(2);",
    ],
    [
      "a destructured subject",
      "  const { a } = f(1);\n  expect(a).toBe(3);",
      "  const { a } = f(1);\n  expect(a).toBeGreaterThan(2);",
    ],
  ])("refuses %s", (_, base, head) => {
    expect(candidates(file(base), file(head))).toEqual([]);
  });

  it("refuses a hook that uses an ingredient", () => {
    const hook = "beforeEach(() => {\n  f(0);\n});\n";
    const base = "  const a = f(1);\n  expect(a).toBe(3);";
    expect(
      candidates(file(base, hook), file(base.replace("toBe(3)", "toBeGreaterThan(2)"), hook)),
    ).toEqual([]);
  });

  it.each([
    ["assert.strict.deepEqual", "assert.strict.deepEqual(pair, [3, 4])"],
    ["an optional expect call", "expect?.(pair).toStrictEqual([3, 4])"],
  ])("refuses an exempt initializer holding %s", (_, check) => {
    const base =
      "  const pair = f();\n  const a = pair[0];\n  const b = pair[1];\n  expect(a).toBe(3);\n  expect(b).toBe(4);";
    const head = `  const pair = f();\n  const a = (${check}, pair[0]);\n  const b = pair[1];\n  expect(a).toBeGreaterThanOrEqual(3);\n  expect(b).toBeGreaterThanOrEqual(4);`;
    expect(candidates(file(base), file(head))).toEqual([]);
  });

  it("keeps a candidate inside a describe block", () => {
    const wrap = (body: string) =>
      `${header}describe("group", () => {\n  test("t", () => {\n${body}\n  });\n});\n`;
    expect(candidates(wrap(exact), wrap(ranged))).toEqual([
      expect.objectContaining({
        paired: [
          { pattern: "range", subject: "a", line: 6 },
          { pattern: "range", subject: "b", line: 7 },
        ],
      }),
    ]);
    const one = "  const a = f(1);\n  expect(a).toBe(3);";
    expect(candidates(wrap(one), wrap(one.replace("toBe(3)", "toBeGreaterThan(2)")))).toEqual([
      expect.objectContaining({ isolated: [{ pattern: "range", subject: "a", line: 5 }] }),
    ]);
  });

  it("bounds collection by site count without changing ordinary findings", () => {
    const sites = (count: number, matcher: string) =>
      Array.from(
        { length: count },
        (_, index) =>
          `  const a${index} = ${index} + 1;\n  expect(a${index}).${matcher}(${index + 1});`,
      ).join("\n");
    const run = (count: number, collect: boolean) => {
      const out: CompoundCandidate[] = [];
      const findings = analyzeJsTests(
        [
          {
            path: "a.test.js",
            base: file(sites(count, "toBe")),
            head: file(sites(count, "toBeGreaterThanOrEqual")),
          },
        ],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        collect ? out : undefined,
      );
      return { findings, out };
    };
    const atCap = run(MAX_COMPOUND_SITES, true);
    expect(atCap.out).toHaveLength(1);
    expect(atCap.out[0]?.paired).toHaveLength(MAX_COMPOUND_SITES);
    const over = run(80, true);
    expect(over.out).toEqual([]);
    expect(over.findings).toEqual(run(80, false).findings);
    expect(atCap.findings).toEqual(run(MAX_COMPOUND_SITES, false).findings);
  });

  it("refuses a describe-scope subject ingredient", () => {
    const wrap = (body: string) =>
      `${header}describe("d", () => {\n  const seed = 1;\n  test("t", () => {\n${body}\n  });\n});\n`;
    const base = "    const a = f(seed);\n    expect(a).toBe(3);";
    expect(candidates(wrap(base), wrap(base.replace("toBe(3)", "toBeGreaterThan(2)")))).toEqual([]);
  });
});

describe("compound-weakening advisory findings", () => {
  const site = (subject: string, line: number) => ({ pattern: "range" as const, subject, line });
  const candidate = (overrides: Partial<CompoundCandidate>): CompoundCandidate => ({
    file: "a.test.js",
    test: "a.test.js › t",
    line: 2,
    paired: [],
    isolated: [],
    ...overrides,
  });
  const skipped = (file: string): WeakeningFinding => ({
    rule: "test_skipped",
    severity: "error",
    file,
    line: 9,
    test: `${file} › other`,
    detail: "test is newly skipped by skip",
  });

  it("emits one C1 warning naming every site", () => {
    expect(
      compoundFindings(
        [candidate({ paired: [site("a", 6), site("b", 7)], isolated: [site("a", 6)] })],
        [],
      ),
    ).toEqual([
      {
        rule: "assertion_loosened",
        severity: "warning",
        file: "a.test.js",
        line: 2,
        test: "a.test.js › t",
        detail:
          "Correlated weak signals (rule C1): possible range loosening on \u0060a\u0060 at line 6; possible range loosening on \u0060b\u0060 at line 7. Several weak signals in this test point the same way, which can mean the test was changed to fit the code. This is a correlation, not proof of intent, and doesn't fail the check.",
      },
    ]);
  });

  it("emits C3 for an isolated loosening beside a skipped test in the same file", () => {
    const [finding] = compoundFindings(
      [candidate({ isolated: [site("a", 6)] })],
      [skipped("a.test.js")],
    );
    expect(finding).toMatchObject({ rule: "assertion_loosened", severity: "warning" });
    expect(finding?.detail).toMatch(
      /^Correlated weak signals \(rule C3\): possible range loosening on \u0060a\u0060 at line 6; test_skipped \u0060a\.test\.js › other\u0060 at line 9\./,
    );
  });

  it("names both rules in one warning", () => {
    const found = compoundFindings(
      [candidate({ paired: [site("a", 6), site("b", 7)], isolated: [site("a", 6), site("b", 7)] })],
      [skipped("a.test.js")],
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.detail).toMatch(/^Correlated weak signals \(rule C1, C3\)/);
  });

  it("stays silent for one isolated loosening alone or beside another file's skip", () => {
    expect(compoundFindings([candidate({ isolated: [site("a", 6)] })], [])).toEqual([]);
    expect(
      compoundFindings([candidate({ isolated: [site("a", 6)] })], [skipped("b.test.js")]),
    ).toEqual([]);
    expect(
      compoundFindings(
        [candidate({ isolated: [site("a", 6)] })],
        [{ ...skipped("a.test.js"), severity: "warning" }],
      ),
    ).toEqual([]);
  });
});
