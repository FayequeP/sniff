import { describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import type { AnyCensusCase, AnyCensusRun } from "../src/census/types.js";
import { createClassifier } from "../src/classify.js";
import { computeDiff } from "../src/diff.js";
import type { AssertionRemovalProof } from "../src/weakening/assertion-loss.js";
import { jsWeakening } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

type Files = Record<string, string>;

const spec = "src/sum.test.js";
const jestFile = (body: string, extra = "") =>
  `const { sum } = require("./sum");\n${extra}describe("sum", () => {\n  it("adds", () => {\n${body}\n  });\n  it("keeps", () => {\n    expect(sum(0, 0)).toBe(0);\n  });\n});\n`;
const two =
  "    const total = sum(1, 2);\n    expect(total).toBe(3);\n    expect(total).toBeGreaterThan(2);";
const one = "    const total = sum(1, 2);\n    expect(total).toBe(3);";

function removals(
  before: Files,
  after: Files,
  identity?: { base: Record<string, boolean>; head: Record<string, boolean> },
  setupFiles?: { base: string[] | null; head: string[] | null },
) {
  const repo = createRepo();
  try {
    repo.write("package.json", JSON.stringify({ private: true, scripts: { test: "jest" } }));
    repo.write("src/sum.js", "exports.sum = (a, b) => a + b;\n");
    for (const [name, source] of Object.entries(before)) repo.write(name, source);
    const base = repo.commit("base");
    for (const [name, source] of Object.entries(after)) {
      if (source === "") repo.remove(name);
      else repo.write(name, source);
    }
    const head = repo.commit("head");
    const diff = computeDiff({ cwd: repo.dir, base, head });
    const proofs: AssertionRemovalProof[] = [];
    jsWeakening(
      diff,
      createClassifier(),
      false,
      undefined,
      undefined,
      [],
      identity,
      proofs,
      setupFiles,
    );
    return proofs;
  } finally {
    repo.cleanup();
  }
}

const removal = (overrides: Partial<AssertionRemovalProof> = {}) =>
  expect.objectContaining({
    baseFile: spec,
    file: spec,
    identity: JSON.stringify(["sum", "adds"]),
    removed: 1,
    ...overrides,
  });

describe("rule S: syntactic assertion removal", () => {
  it("proves a pure removal of a global expect statement for Jest and Vitest", () => {
    expect(removals({ [spec]: jestFile(two) }, { [spec]: jestFile(one) })).toEqual([
      removal({ runners: ["vitest", "jest"] }),
    ]);
  });

  it("counts every removed statement and ignores comments and whitespace", () => {
    const head = jestFile("    // trimmed\n    const total   = sum(1, 2);");
    expect(removals({ [spec]: jestFile(two) }, { [spec]: head })).toEqual([
      removal({ removed: 2 }),
    ]);
  });

  it("accepts Vitest's expect only when the runner identity is verified on both sides", () => {
    const vitest = (body: string) =>
      jestFile(body, 'import { describe, expect, it } from "vitest";\n').replace(
        'const { sum } = require("./sum");',
        'import { sum } from "./sum";',
      );
    const files = [{ [spec]: vitest(two) }, { [spec]: vitest(one) }] as const;
    expect(removals(...files)).toEqual([]);
    expect(removals(...files, { base: { [spec]: true }, head: { [spec]: false } })).toEqual([]);
    expect(removals(...files, { base: { [spec]: true }, head: { [spec]: true } })).toEqual([
      removal({ runners: ["vitest"] }),
    ]);
  });

  it("accepts expect imported from @jest/globals for Jest only", () => {
    const extra = 'const { describe, expect, it } = require("@jest/globals");\n';
    expect(removals({ [spec]: jestFile(two, extra) }, { [spec]: jestFile(one, extra) })).toEqual(
      [],
    );
    const esm = 'import { describe, expect, it } from "@jest/globals";\n';
    expect(removals({ [spec]: jestFile(two, esm) }, { [spec]: jestFile(one, esm) })).toEqual([
      removal({ runners: ["jest"] }),
    ]);
  });

  it.each([
    ['const assert = require("node:assert");\n', "    assert.strictEqual(total, 3);"],
    ['const assert = require("assert");\n', "    assert(total > 2);"],
    ['const { strictEqual } = require("node:assert/strict");\n', "    strictEqual(total, 3);"],
    ['import assert from "node:assert";\n', "    assert.equal(total, 3);"],
    ['import { strict as assert } from "node:assert";\n', "    assert.equal(total, 3);"],
    ['const { assert } = require("chai");\n', "    assert.equal(total, 3);"],
    ['import { assert } from "chai";\n', "    assert.isAbove(total, 2);"],
  ])("accepts a verified node:assert or chai assert call (S4′) with %s", (extra, line) => {
    const before = jestFile(
      `    const total = sum(1, 2);\n${line}\n    expect(total).toBe(3);`,
      extra,
    );
    const after = jestFile("    const total = sum(1, 2);\n    expect(total).toBe(3);", extra);
    expect(removals({ [spec]: before }, { [spec]: after })).toEqual([
      removal({ runners: ["vitest", "jest", "mocha"] }),
    ]);
  });

  it.each([
    [
      "an assertion moved to afterEach",
      jestFile(one, "afterEach(() => expect(sum(1, 2)).toBe(3));\n"),
    ],
    ["an extra edit in the same test", jestFile(one.replace("sum(1, 2)", "sum(2, 1)"))],
    ["a different assertion style", jestFile(`${one}\n    require("node:assert").ok(total > 2);`)],
    [
      "an assertion moved to a sibling test",
      jestFile(one).replace(
        "expect(sum(0, 0)).toBe(0);",
        "expect(sum(0, 0)).toBe(0);\n    expect(sum(1, 2)).toBeGreaterThan(2);",
      ),
    ],
    ["a renamed test", jestFile(one).replace('"adds"', '"sums"')],
    ["an added test", jestFile(one).replace("});\n", '});\n  it("new", () => {});\n')],
  ])("refuses %s", (_name, head) => {
    expect(removals({ [spec]: jestFile(two) }, { [spec]: head })).toEqual([]);
  });

  it.each([
    ["a top-level return in the base body (S5)", `${two}\n    return;`, one + "\n    return;"],
    [
      "a removed statement duplicated by a kept one (S6)",
      `${one}\n    expect(total).toBe(3);`,
      one,
    ],
    ["a bare expect", `${one}\n    expect(total);`, one],
    ["expect.assertions", `    expect.assertions(1);\n${one}`, one],
    ["a Chai expect chain", `${one}\n    expect(total).to.equal(3);`, one],
    ["a conditional assertion", `${one}\n    if (total) expect(total).toBe(3);`, one],
    [
      "two assertion calls in one statement",
      `${one}\n    expect(total).toBe(expect(1).toBe(1));`,
      one,
    ],
    ["an unrelated call", `${one}\n    console.log(total);`, one],
  ])("refuses %s", (_name, before, after) => {
    expect(removals({ [spec]: jestFile(before) }, { [spec]: jestFile(after) })).toEqual([]);
  });

  it("refuses a locally declared or reassigned assertion binding", () => {
    const local = "const expect = (value) => ({ toBe() {} });\n";
    expect(removals({ [spec]: jestFile(two, local) }, { [spec]: jestFile(one, local) })).toEqual(
      [],
    );
    const reassigned = 'let assert = require("node:assert");\nassert = () => {};\n';
    const before = jestFile(`${one}\n    assert(total);`, reassigned);
    expect(removals({ [spec]: before }, { [spec]: jestFile(one, reassigned) })).toEqual([]);
  });

  it("proves pure removals in two tests of the same file", () => {
    const before = jestFile(two).replace(
      "expect(sum(0, 0)).toBe(0);",
      "expect(sum(0, 0)).toBe(0);\n    expect(sum(0, 1)).toBe(1);",
    );
    const after = jestFile(one);
    expect(removals({ [spec]: before }, { [spec]: after })).toEqual([
      removal(),
      removal({ identity: JSON.stringify(["sum", "keeps"]) }),
    ]);
  });

  it("proves a removal in a parameterized test by its registration", () => {
    const table = (body: string) =>
      `describe("sum", () => {\n  it.each([[1, 2], [2, 3]])("adds %i", (a, b) => {\n    const total = a + b;\n${body}\n  });\n});\n`;
    expect(
      removals(
        { [spec]: table("    expect(total).toBe(a + b);\n    expect(total).toBeGreaterThan(0);") },
        { [spec]: table("    expect(total).toBe(a + b);") },
      ),
    ).toEqual([expect.objectContaining({ parameterized: true, removed: 1 })]);
  });
});

describe("PR-scope guard", () => {
  const base = {
    [spec]: jestFile(two),
    "src/other.test.js": 'it("x", () => expect(1).toBe(1));\n',
  };
  const head = { [spec]: jestFile(one) };

  it.each([
    [
      "another test file",
      { "src/other.test.js": 'it("x", () => { expect(1).toBe(1); expect(2).toBe(2); });\n' },
    ],
    ["a deleted test file", { "src/other.test.js": "" }],
    [
      "a setup file that gains an assertion",
      { "jest.setup.js": "afterEach(() => expect(1).toBe(1));\n" },
    ],
    ["a setup file that gains a hook", { "test/setup.js": "afterEach(() => check());\n" }],
    ["a module imported by the test", { "src/sum.js": "exports.sum = (a, b) => a + b + 0;\n" }],
    ["a mock", { "src/__mocks__/sum.js": "exports.sum = () => 3;\n" }],
    ["the runner configuration", { "jest.config.js": "module.exports = {};\n" }],
    [
      "package.json",
      { "package.json": JSON.stringify({ private: true, scripts: { test: "jest --ci" } }) },
    ],
    ["a TypeScript configuration", { "tsconfig.json": "{}\n" }],
    ["an unparseable module", { "src/broken.js": "export const = ;\n" }],
  ])("refuses when the PR also changes %s", (_name, extra) => {
    expect(removals(base, { ...head, ...extra })).toEqual([]);
  });

  it("refuses a change to a module imported through an alias", () => {
    const aliased = jestFile(two).replace('require("./sum")', 'require("@/sum")');
    expect(
      removals(
        { [spec]: aliased },
        {
          [spec]: jestFile(one).replace('require("./sum")', 'require("@/sum")'),
          "src/sum.js": "exports.sum = (a, b) => b + a;\n",
        },
      ),
    ).toEqual([]);
  });

  it.each([
    ["an unrelated source module", { "src/other.js": "exports.other = () => 1;\n" }],
    ["documentation", { "README.md": "# docs\n" }],
    ["a helper that only loses assertions", { "src/helper.js": "exports.check = () => {};\n" }],
  ])("still proves the removal beside %s", (_name, extra) => {
    const before = {
      ...base,
      "src/helper.js": 'exports.check = () => { require("node:assert").ok(true); };\n',
    };
    expect(removals(before, { ...head, ...extra })).toEqual([removal()]);
  });
});

describe("round-1 false-block regressions", () => {
  it("refuses a removal after a conditional early exit", () => {
    const exit = "    const total = sum(1, 2);\n    if (process.env.SKIP) return;";
    expect(
      removals(
        { [spec]: jestFile(`${exit}\n    expect(total).toBe(3);`) },
        { [spec]: jestFile(exit) },
      ),
    ).toEqual([]);
  });

  it("refuses a non-asserting member of a verified assertion function", () => {
    const check = 'const check = require("node:assert/strict");\n';
    expect(
      removals(
        { [spec]: jestFile(`${one}\n    check.bind(null, false);`, check) },
        { [spec]: jestFile(one, check) },
      ),
    ).toEqual([]);
  });

  it("refuses an added function-body directive", () => {
    expect(
      removals({ [spec]: jestFile(two) }, { [spec]: jestFile(`    "use strict";\n${one}`) }),
    ).toEqual([]);
  });

  it("refuses an outside edit that changes meaning only through ASI", () => {
    const helper = (body: string) => `function four() {\n  return${body};\n}\n`;
    expect(
      removals({ [spec]: jestFile(two, helper(" 4")) }, { [spec]: jestFile(one, helper("\n  4")) }),
    ).toEqual([]);
  });

  it("refuses a change to a workspace package the test imports", () => {
    const uses = (name: string) => (body: string) =>
      jestFile(body, `const { check } = require("${name}");\n`);
    const files = (name: string) =>
      [
        {
          [spec]: uses(name)(two),
          "packages/assertions/package.json": JSON.stringify({
            name: "@acme/check",
            main: "lib/main.js",
          }),
          "packages/assertions/lib/main.js": "exports.check = () => {};\n",
        },
        {
          [spec]: uses(name)(one),
          "packages/assertions/lib/main.js":
            'exports.check = (value) => require("node:assert").ok(value);\n',
        },
      ] as const;
    expect(removals(...files("@acme/check"))).toEqual([]);
    expect(removals(...files("@acme/other"))).toEqual([removal()]);
  });

  it("refuses a computed import beside a changed module", () => {
    const load = "const load = () => require(process.env.HELPER);\n";
    const before = { [spec]: jestFile(two, load), "src/helper.js": "exports.check = () => {};\n" };
    const after = { [spec]: jestFile(one, load) };
    expect(removals(before, after)).toEqual([removal()]);
    expect(
      removals(before, { ...after, "src/helper.js": "exports.check = (value) => value;\n" }),
    ).toEqual([]);
  });

  it("refuses a change to a configured setup file and an unresolved setup", () => {
    const lifecycle = (body: string) => `function auditTotal() {${body}}\nafterEach(auditTotal);\n`;
    const before = { [spec]: jestFile(two), "support/lifecycle.cjs": lifecycle("") };
    const after = { [spec]: jestFile(one), "support/lifecycle.cjs": lifecycle(" verify(); ") };
    const configured = ["support/lifecycle.cjs", "node_modules/jest-environment-node/index.js"];
    expect(removals(before, after, undefined, { base: configured, head: configured })).toEqual([]);
    expect(removals(before, after, undefined, { base: [], head: [] })).toEqual([removal()]);
    expect(removals(before, after, undefined, { base: [], head: null })).toEqual([]);
  });
});

describe("runtime identity and the count veto", () => {
  const proof: AssertionRemovalProof = {
    baseFile: spec,
    file: spec,
    language: "js",
    identity: JSON.stringify(["sum", "adds"]),
    removed: 1,
    runners: ["vitest", "jest", "mocha"],
  };
  const test = (overrides: Partial<AnyCensusCase> = {}): AnyCensusCase => ({
    file: spec,
    name: "sum adds",
    identity: JSON.stringify(["sum", "adds"]),
    runner: "jest",
    status: "passed",
    assertions: null,
    line: 4,
    ...overrides,
  });
  const run = (tests: AnyCensusCase[]): AnyCensusRun => ({
    tests,
    focused: [],
    state: "ok",
    reason: null,
  });
  const compare = (before: AnyCensusCase, after: AnyCensusCase, proofs = [proof]) =>
    compareCensus(run([before]), run([after]), [], [], undefined, proofs).filter((finding) =>
      ["assertions_removed", "test_skipped"].includes(finding.rule),
    );

  it.each(["jest", "vitest", "mocha"] as const)(
    "blocks a %s removal when counts are unobservable",
    (runner) => {
      expect(compare(test({ runner }), test({ runner }))).toEqual([
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "error",
          test: "sum adds",
        }),
      ]);
    },
  );

  it("blocks when observable counts drop by exactly the removed calls", () => {
    expect(compare(test({ assertions: 3 }), test({ assertions: 2 }))).toEqual([
      expect.objectContaining({
        severity: "error",
        detail: expect.stringContaining("Executed assertions fell from 3 to 2."),
      }),
    ]);
  });

  it.each([
    [3, 1],
    [3, 3],
    [2, 4],
  ])("vetoes the block when observable counts go from %i to %i", (before, after) => {
    expect(compare(test({ assertions: before }), test({ assertions: after }))).toEqual([
      expect.objectContaining({ rule: "assertions_removed", severity: "warning" }),
    ]);
  });

  it("blocks when only one side's count is observable", () => {
    expect(compare(test({ assertions: 3 }), test())).toEqual([
      expect.objectContaining({ severity: "error" }),
    ]);
  });

  it("does not block a test that failed at either side", () => {
    expect(compare(test({ status: "failed" }), test())).toEqual([]);
    expect(compare(test(), test({ status: "failed" }))).toEqual([]);
  });

  it("leaves a skipped head test to test_skipped", () => {
    expect(compare(test(), test({ status: "skipped" }))).toEqual([
      expect.objectContaining({ rule: "test_skipped", severity: "error" }),
    ]);
  });

  it("does not block on a runner the proof does not verify", () => {
    expect(
      compare(test({ runner: "mocha" }), test({ runner: "mocha" }), [
        { ...proof, runners: ["jest"] },
      ]),
    ).toEqual([]);
  });

  it("does not block ambiguous identities", () => {
    const before = run([test(), test()]);
    const after = run([test(), test()]);
    expect(
      compareCensus(before, after, [], [], undefined, [proof]).filter(
        (finding) => finding.severity === "error",
      ),
    ).toEqual([]);
  });
});
