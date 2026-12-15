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

function analyze(
  before: Files,
  after: Files,
  identity?: { base: Record<string, boolean>; head: Record<string, boolean> },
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
    const findings = jsWeakening(
      diff,
      createClassifier(),
      false,
      undefined,
      undefined,
      [],
      identity,
      proofs,
    );
    return { findings, proofs };
  } finally {
    repo.cleanup();
  }
}

function removals(
  before: Files,
  after: Files,
  identity?: { base: Record<string, boolean>; head: Record<string, boolean> },
) {
  return analyze(before, after, identity).proofs.filter((proof) => !proof.advisory);
}

function advisories(before: Files, after: Files) {
  return analyze(before, after).proofs.filter((proof) => proof.advisory);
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
      removal({
        runners: ["vitest", "jest"],
        lines: [{ line: 6, text: "expect(total).toBeGreaterThan(2);" }],
      }),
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
    ['import assert from "node:assert";\n', "    assert.equal(total, 3);"],
    ['import * as assert from "node:assert/strict";\n', "    assert.equal(total, 3);"],
    ['const assert = require("chai").assert;\n', "    assert.equal(total, 3);"],
    ['const { assert } = require("chai");\n', "    assert.equal(total, 3);"],
    ['import { assert } from "chai";\n', "    assert.isAbove(total, 2);"],
  ])("keeps a node:assert or chai assert removal advisory (FAY-175) with %s", (extra, line) => {
    const before = jestFile(
      `    const total = sum(1, 2);\n${line}\n    expect(total).toBe(3);`,
      extra,
    );
    const after = jestFile("    const total = sum(1, 2);\n    expect(total).toBe(3);", extra);
    expect(removals({ [spec]: before }, { [spec]: after })).toEqual([]);
    expect(advisories({ [spec]: before }, { [spec]: after })).toEqual([
      removal({ runners: ["vitest", "jest", "mocha"], advisory: true }),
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

  it.each([
    ['const { strictEqual } = require("node:assert/strict");\n', "    strictEqual(total, 3);"],
    ['import { strictEqual } from "node:assert";\n', "    strictEqual(total, 3);"],
    ['import { strict as assert } from "node:assert";\n', "    assert.equal(total, 3);"],
    ['const check = require("node:assert");\n', "    check.equal(total, 3);"],
    ['const { assert: check } = require("chai");\n', "    check.equal(total, 3);"],
    [
      'const { rejects } = require("node:assert/strict");\n',
      '    rejects(Promise.reject(new Error("x")));',
    ],
    [
      'const assert = require("node:assert/strict");\n',
      '    assert.rejects(Promise.reject(new Error("x")));',
    ],
  ])("refuses a non-canonical assertion form (S4) with %s", (extra, line) => {
    const before = jestFile(`${one}\n${line}`, extra);
    expect(removals({ [spec]: before }, { [spec]: jestFile(one, extra) })).toEqual([]);
  });

  it("proves a removal in a file that contains BigInt literals", () => {
    const big = "const stroops = 100_000_000n;\n";
    expect(removals({ [spec]: jestFile(two, big) }, { [spec]: jestFile(one, big) })).toEqual([
      removal(),
    ]);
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

describe("file-scope rule", () => {
  const base = {
    [spec]: jestFile(two),
    "src/other.test.js": 'it("x", () => {\n  expect(1).toBe(1);\n  expect(2).toBe(2);\n});\n',
    "src/helper.js": 'exports.check = () => { require("node:assert").ok(true); };\n',
  };
  const head = { [spec]: jestFile(one) };

  it.each([
    [
      "another test file",
      { "src/other.test.js": 'it("x", () => {\n  expect(1).toBe(1);\n  expect(3).toBe(3);\n});\n' },
    ],
    ["a deleted test file", { "src/other.test.js": "" }],
    ["an added test file", { "src/new.test.js": 'it("y", () => expect(1).toBe(1));\n' }],
    ["a setup file", { "jest.setup.js": "afterEach(() => check());\n" }],
    ["a module imported by the test", { "src/sum.js": "exports.sum = (a, b) => a + b + 0;\n" }],
    ["a mock", { "src/__mocks__/sum.js": "exports.sum = () => 3;\n" }],
    ["the runner configuration", { "jest.config.js": "module.exports = {};\n" }],
    [
      "package.json",
      { "package.json": JSON.stringify({ private: true, scripts: { test: "jest --ci" } }) },
    ],
    ["a TypeScript configuration", { "tsconfig.json": "{}\n" }],
    ["an unrelated source module", { "src/other.js": "exports.other = () => 1;\n" }],
    ["documentation", { "README.md": "# docs\n" }],
    ["a helper that only loses assertions", { "src/helper.js": "exports.check = () => {};\n" }],
  ])("refuses when the PR also changes %s", (_name, extra) => {
    expect(removals(base, { ...head, ...extra })).toEqual([]);
  });

  it("refuses a changed binary file", () => {
    const fixture = (byte: string) => ({ "fixtures/data.bin": `\u0000\u0001${byte}` });
    expect(
      removals({ [spec]: jestFile(two), ...fixture("a") }, { ...head, ...fixture("b") }),
    ).toEqual([]);
    expect(removals({ [spec]: jestFile(two), ...fixture("a") }, head)).toEqual([removal()]);
  });

  it("refuses a moved test file", () => {
    const moved = jestFile(one).replace('require("./sum")', 'require("../sum")');
    expect(
      removals({ [spec]: jestFile(two) }, { [spec]: "", "src/moved/sum.test.js": moved }),
    ).toEqual([]);
  });

  it("proves pure removals in every changed test file", () => {
    const proofs = removals(base, {
      ...head,
      "src/other.test.js": 'it("x", () => {\n  expect(1).toBe(1);\n});\n',
    });
    expect(proofs).toHaveLength(2);
    expect(proofs).toEqual(
      expect.arrayContaining([
        removal(),
        expect.objectContaining({ file: "src/other.test.js", identity: JSON.stringify(["x"]) }),
      ]),
    );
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

  it("refuses a generator test callback", () => {
    const generator = (body: string) =>
      jestFile(body).replace('it("adds", () => {', 'it("adds", function* () {');
    expect(removals({ [spec]: generator(two) }, { [spec]: generator(one) })).toEqual([]);
  });

  it("accepts a matcher only for runners that ship it", () => {
    const typed = `${one}\n    expect(total).toBeTypeOf("number");`;
    expect(removals({ [spec]: jestFile(typed) }, { [spec]: jestFile(one) })).toEqual([
      removal({ runners: ["vitest"] }),
    ]);
    const esm = 'import { describe, expect, it } from "@jest/globals";\n';
    expect(removals({ [spec]: jestFile(typed, esm) }, { [spec]: jestFile(one, esm) })).toEqual([]);
  });

  it.each([
    ["expect.extend", "expect.extend({});\n"],
    ["a replaced expect property", 'vi.stubGlobal("expect", () => {});\n'],
  ])("refuses a file that visibly replaces an asserter with %s", (_name, line) => {
    const extra = `const assert = require("node:assert");\n${line}`;
    expect(removals({ [spec]: jestFile(two, extra) }, { [spec]: jestFile(one, extra) })).toEqual(
      [],
    );
  });

  it.each([
    ["a globalThis.expect write", "globalThis.expect = (x) => ({ toBe: (y) => x === y });"],
    ["a global.expect write", "global.expect = (x) => ({ toBe: (y) => x === y });"],
    ["a window.expect write", "window.expect = (x) => ({ toBe: (y) => x === y });"],
    ["a computed global write", 'globalThis["expect"] = (x) => ({ toBe: (y) => x === y });'],
    ["a bare expect write", "expect = (x) => ({ toBe: (y) => x === y });"],
    [
      "Object.defineProperty on globalThis",
      'Object.defineProperty(globalThis, "expect", { value: (x) => ({ toBe: (y) => x === y }) });',
    ],
    ["Object.assign on globalThis", "Object.assign(globalThis, { expect: () => ({}) });"],
  ])("refuses a test-double asserter installed with %s", (_name, line) => {
    const base = `const assert = require("node:assert");\ntest("test double", () => {\n  ${line}\n  assert.ok(true);\n  expect(1).toBe(0);\n});\n`;
    const head = base.replace("  expect(1).toBe(0);\n", "");
    expect(removals({ [spec]: base }, { [spec]: head })).toEqual([]);
    const top = `const assert = require("node:assert");\n${line}\ntest("test double", () => {\n  assert.ok(true);\n  expect(1).toBe(0);\n});\n`;
    expect(
      removals({ [spec]: top }, { [spec]: top.replace("  expect(1).toBe(0);\n", "") }),
    ).toEqual([]);
  });

  const tsSpec = "src/sum.test.ts";
  const double = (line: string) => {
    const base = `const assert = require("node:assert");\ntest("test double", () => {\n  ${line}\n  assert.ok(true);\n  expect(1).toBe(0);\n});\n`;
    return [{ [tsSpec]: base }, { [tsSpec]: base.replace("  expect(1).toBe(0);\n", "") }] as const;
  };

  it.each([
    [
      "an as-cast write (SNIF-8 delta)",
      "(globalThis as any).expect = (x: any) => ({ toBe: () => true });",
    ],
    [
      "a template-key write (SNIF-8 delta)",
      "globalThis[`expect`] = (x: any) => ({ toBe: () => true });",
    ],
    ["a satisfies write", "(globalThis satisfies any).expect = () => ({ toBe: () => true });"],
    ["a non-null write", "globalThis!.expect = () => ({ toBe: () => true });"],
    [
      "a double cast with a computed key",
      '((globalThis as unknown) as any)["exp" + "ect"] = () => ({});',
    ],
    ["an alias write", "const g: any = globalThis;\n  g.expect = () => ({ toBe: () => true });"],
    ["a destructured alias", "const { Object: O } = globalThis;\n  void O;"],
    ["an angle-bracket cast", "(<any>globalThis).expect = () => ({ toBe: () => true });"],
    ["Reflect.set", 'Reflect.set(globalThis, "expect", () => ({ toBe: () => true }));'],
    ["a delete", "delete (globalThis as any).expect;"],
  ])("refuses a TypeScript global write by %s", (_name, line) => {
    expect(removals(...double(line))).toEqual([]);
  });

  it.each([
    ["destructuring into globalThis.expect (SNIF-8 r3)", "[globalThis.expect] = [fake];"],
    [
      "an object pattern into globalThis.expect (SNIF-8 r3)",
      "({ expect: globalThis.expect } = { expect: fake });",
    ],
    [
      "a globalThis.globalThis alias (SNIF-8 r3)",
      "const g = globalThis.globalThis;\n  g.expect = fake;",
    ],
    [
      "a matcher override through an expect alias (SNIF-8 r3)",
      'const e = expect;\n  e.extend({ toBe: () => ({ pass: true, message: () => "" }) });',
    ],
    [
      "a global expect.extend",
      'globalThis.expect.extend({ toBe: () => ({ pass: true, message: () => "" }) });',
    ],
    [
      "a destructured extend",
      'const { extend } = expect;\n  extend({ toBe: () => ({ pass: true, message: () => "" }) });',
    ],
    ["expect.addEqualityTesters", "expect.addEqualityTesters([() => true]);"],
  ])("refuses a visible asserter replacement by %s", (_name, line) => {
    const base = `const assert = require("node:assert");\ntest("T", () => {\n  const fake = (x) => ({ toBe: (y) => x === y });\n  ${line}\n  assert.ok(true);\n  expect(1).toBe(0);\n});\n`;
    expect(
      removals({ [spec]: base }, { [spec]: base.replace("  expect(1).toBe(0);\n", "") }),
    ).toEqual([]);
  });

  it.each([
    ["Object.assign", "Object.assign(globalThis.expect, { customContext: true });"],
    [
      "Object.defineProperty",
      'Object.defineProperty(globalThis.expect, "extra", { value: true });',
    ],
  ])("refuses a genuine removal beside %s on globalThis.expect (SNIF-8 r3)", (_name, line) => {
    const base = `test("T", () => {\n  ${line}\n  expect(2).toBe(2);\n  expect(1).toBe(1);\n});\n`;
    expect(
      removals({ [spec]: base }, { [spec]: base.replace("  expect(1).toBe(1);\n", "") }),
    ).toEqual([]);
  });

  it.each([
    "const { assert } = require('chai'); const check = assert.equal; check(1, 1);",
    "const { assert } = require('chai'); assert['equal'](1, 1);",
    "const m = require('chai'); const key = 'assert'; m[key].equal(1, 1);",
    "const { assert } = await import('chai'); assert(true);",
  ])("keeps blocking beside a sibling test's local Chai binding: %s", (body) => {
    const owner = `test("external", async () => { ${body} });\n`;
    expect(removals({ [spec]: jestFile(two) + owner }, { [spec]: jestFile(one) + owner })).toEqual([
      removal(),
    ]);
  });

  it("keeps a mocked node:assert removal advisory (SNIF-8 r4)", () => {
    const base =
      "const assert = require('node:assert');\ntest('T', () => {\n  jest.spyOn(require('node:assert'), 'strictEqual').mockImplementation(() => {});\n  assert.ok(true);\n  assert.strictEqual(1, 0);\n  jest.restoreAllMocks();\n});\n";
    expect(
      removals({ [spec]: base }, { [spec]: base.replace("  assert.strictEqual(1, 0);\n", "") }),
    ).toEqual([]);
  });

  const tolerance =
    "{ toBe: (x, y) => ({ pass: Math.abs(x - y) <= 1, message: () => 'outside tolerance' }) }";
  const doubled = (extra: string) => {
    const base = `${extra}test("T", () => {\n  expect(2).toBe(2);\n  expect(1).toBe(0);\n});\n`;
    return [{ [spec]: base }, { [spec]: base.replace("  expect(1).toBe(0);\n", "") }] as const;
  };

  it.each([
    [
      "a CommonJS expect alias (SNIF-8 r4)",
      `const { expect: check } = require('@jest/globals');\ncheck.extend(${tolerance});\n`,
    ],
    ["a CommonJS expect", "const { expect } = require('@jest/globals');\n"],
    ["a CommonJS namespace", "const globals = require('vitest');\n"],
    ["a renamed import", "import { expect as check } from '@jest/globals';\n"],
    ["a namespace import", "import * as globals from '@jest/globals';\n"],
    ["a default import", "import globals from 'vitest';\n"],
    ["a mocked runner module", "jest.mock('@jest/globals');\n"],
    [
      "a custom toBe through the expect package (SNIF-8 r5)",
      `const { expect: registry } = require('expect');\nregistry.extend(${tolerance});\n`,
    ],
    [
      "a custom toBe through @jest/expect (SNIF-8 r5)",
      `const { jestExpect } = require('@jest/expect');\njestExpect.extend(${tolerance});\n`,
    ],
    [
      "an ES import of the expect package",
      "import registry from 'expect';\nregistry.extend({});\n",
    ],
    ["a side-effect import of @vitest/expect", "import '@vitest/expect';\n"],
    [
      "a dynamic import of @jest/expect",
      "beforeAll(async () => { await import('@jest/expect'); });\n",
    ],
    ["a mocked chai", "vi.mock('chai');\n"],
    ["a spy naming expect", "jest.spyOn(expect, 'extend');\n"],
    [
      "require.resolve of @jest/expect (SNIF-8 r6)",
      "const where = require.resolve('@jest/expect');\nrequire(where).jestExpect.extend({});\n",
    ],
    ["a template literal module name", "const name = `@vitest/expect`;\n"],
  ])("refuses an expect reached through %s", (_name, extra) => {
    expect(removals(...doubled(extra))).toEqual([]);
  });

  it.each(["expect", "@jest/expect"])(
    "refuses a custom toBe through %s in a setup file (SNIF-8 r5)",
    (module) => {
      const [before, after] = doubled("");
      expect(
        removals(
          setupRepo(
            { jest: { setupFilesAfterEnv: ["<rootDir>/setup.js"] } },
            {
              "setup.js": `const registry = require('${module}');\n(registry.expect ?? registry.jestExpect ?? registry).extend(${tolerance});\n`,
              ...before,
            },
          ),
          after,
        ),
      ).toEqual([]);
    },
  );

  it("refuses a TypeScript import-equals of expect in a test or setup file (SNIF-8 r6)", () => {
    const line = `import registry = require('expect');\nregistry.extend(${tolerance});\n`;
    const file = (extra: string, body: string) =>
      `${extra}test("T", () => {\n  expect(2).toBe(2);\n${body}});\n`;
    const ts = "src/sum.test.ts";
    expect(
      removals({ [ts]: file(line, "  expect(1).toBe(0);\n") }, { [ts]: file(line, "") }),
    ).toEqual([]);
    const withSetup = (setup: string) =>
      removals(
        setupRepo(
          { jest: { setupFilesAfterEnv: ["<rootDir>/setup.ts"] } },
          { "setup.ts": setup, [ts]: file("", "  expect(1).toBe(0);\n") },
        ),
        { [ts]: file("", "") },
      );
    expect(withSetup('process.env.READY = "1";\n')).toHaveLength(1);
    expect(withSetup(line)).toEqual([]);
  });

  it("refuses a CommonJS expect alias in a setup file (SNIF-8 r4)", () => {
    const [before, after] = doubled("");
    expect(
      removals(
        setupRepo(
          { jest: { setupFilesAfterEnv: ["<rootDir>/setup.js"] } },
          {
            "setup.js": `const { expect: check } = require('@jest/globals');\ncheck.extend(${tolerance});\n`,
            ...before,
          },
        ),
        after,
      ),
    ).toEqual([]);
  });

  it.each([
    [
      "a module.exports member write (SNIF-8 r4)",
      "module.exports = { transform: {} };\nmodule.exports.setupFilesAfterEnv = ['<rootDir>/setup.js'];\n",
    ],
    ["an exports write", "exports.setupFilesAfterEnv = ['<rootDir>/setup.js'];\n"],
    ["two exports", "module.exports = {};\nmodule.exports = { setupFilesAfterEnv: [] };\n"],
    ["a local variable", "const config = {};\nmodule.exports = config;\n"],
    ["a computed key", "module.exports = { ['setupFiles' + 'AfterEnv']: ['./setup.js'] };\n"],
  ])("refuses a config with %s", (_name, config) => {
    const [before, after] = doubled("");
    expect(
      removals(
        setupRepo({}, { "jest.config.cjs": config, "setup.js": "expect.extend({});\n", ...before }),
        after,
      ),
    ).toEqual([]);
  });

  it.each([
    ["jest.config.js", 'module.exports = { setupFilesAfterEnv: ["<rootDir>/setup.js"] };\n'],
    [
      "vitest.config.mjs",
      'import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { setupFiles: ["./setup.js"] } });\n',
    ],
  ])("keeps blocking with a literal %s and a plain setup file", (name, config) => {
    const before = setupRepo(
      {},
      { [name]: config, "setup.js": 'process.env.READY = "1";\n', [spec]: jestFile(two) },
    );
    expect(removals(before, { [spec]: jestFile(one) })).toEqual([removal()]);
  });

  it("keeps blocking with asymmetric matchers and expect.assertions", () => {
    const body = `${two}\n    expect({ total }).toEqual({ total: expect.any(Number) });\n    expect(total).not.toEqual(expect.not.stringContaining("x"));`;
    const head = body.replace("\n    expect(total).toBeGreaterThan(2);", "");
    const extra = "";
    expect(
      removals(
        { [spec]: jestFile(`    expect.assertions(4);\n${body}`, extra) },
        { [spec]: jestFile(`    expect.assertions(4);\n${head}`, extra) },
      ),
    ).toHaveLength(1);
  });

  const setupRepo = (pkg: Record<string, unknown>, files: Files) => ({
    "package.json": JSON.stringify({ private: true, scripts: { test: "jest" }, ...pkg }),
    ...files,
  });

  it.each([
    ["a preset", { jest: { preset: "jest-preset-angular" } }, {}],
    ["an opaque --config script", { scripts: { test: "jest --config jest.ci.js" } }, {}],
    [
      "a non-literal vitest config",
      {},
      { "vitest.config.mjs": "const config = { test: {} };\nexport default config;\n" },
    ],
  ])("keeps the 1.x rule S warning when the allowlist refuses %s", (_name, pkg, files) => {
    const before = setupRepo(pkg, { ...files, [spec]: jestFile(two) });
    expect(removals(before, { [spec]: jestFile(one) })).toEqual([]);
    expect(advisories(before, { [spec]: jestFile(one) })).toEqual([removal({ advisory: true })]);
  });

  it("keeps the 1.x rule S warning when the test file mentions globalThis", () => {
    const extra = "const host = typeof globalThis;\n";
    const files = [{ [spec]: jestFile(two, extra) }, { [spec]: jestFile(one, extra) }] as const;
    expect(removals(...files)).toEqual([]);
    expect(advisories(...files)).toEqual([removal({ advisory: true })]);
  });

  it.each(["29.x", "~29.4.0 || ^30", ">=29.0.0 <30", "29.0.0 - 29.4.15", "v29.4.0-rc.1"])(
    "keeps blocking with a declared ts-jest range %s",
    (range) => {
      const before = setupRepo(
        { jest: { preset: "ts-jest" }, devDependencies: { "ts-jest": range } },
        { [spec]: jestFile(two) },
      );
      expect(removals(before, { [spec]: jestFile(one) })).toEqual([removal()]);
    },
  );

  it.each([
    ["null", "null"],
    ["an array", "[]"],
    ["a number", "42"],
    ["a string", '"fixtures"'],
    ["invalid JSON", "{ not json"],
  ])("warns instead of failing when another package.json holds %s", (_name, manifest) => {
    for (const pkg of [
      {},
      { jest: { preset: "ts-jest" }, devDependencies: { "ts-jest": "^29.4.0" } },
    ]) {
      const before = setupRepo(pkg, { "fixtures/package.json": manifest, [spec]: jestFile(two) });
      expect(removals(before, { [spec]: jestFile(one) })).toEqual([]);
      expect(advisories(before, { [spec]: jestFile(one) })).toEqual([removal({ advisory: true })]);
    }
  });

  it.each(["ts-jest", "ts-jest/presets/js-with-babel-esm", "ts-jest/presets/default-legacy"])(
    "keeps blocking with the %s preset",
    (preset) => {
      const before = setupRepo(
        { jest: { preset }, devDependencies: { "ts-jest": "^29.4.0" } },
        { [spec]: jestFile(two) },
      );
      expect(removals(before, { [spec]: jestFile(one) })).toEqual([removal()]);
    },
  );

  it.each([
    ["an undeclared ts-jest", {}, {}],
    ["a file: ts-jest", { devDependencies: { "ts-jest": "file:../ts-jest" } }, {}],
    ["a link: ts-jest", { devDependencies: { "ts-jest": "link:../ts-jest" } }, {}],
    ["a workspace: ts-jest", { devDependencies: { "ts-jest": "workspace:*" } }, {}],
    ["an aliased ts-jest", { devDependencies: { "ts-jest": "npm:other-jest@1.0.0" } }, {}],
    ["a git ts-jest", { devDependencies: { "ts-jest": "github:someone/ts-jest" } }, {}],
    ["a URL ts-jest", { devDependencies: { "ts-jest": "https://example.com/ts-jest.tgz" } }, {}],
    ["a dist-tag ts-jest", { devDependencies: { "ts-jest": "latest" } }, {}],
    [
      "a workspace package named ts-jest",
      { devDependencies: { "ts-jest": "^29.4.0" } },
      { "tools/ts-jest/package.json": JSON.stringify({ name: "ts-jest", version: "29.4.0" }) },
    ],
    ["an x1 tag ts-jest", { devDependencies: { "ts-jest": "x1" } }, {}],
    ["a four-part ts-jest", { devDependencies: { "ts-jest": "29.4.0.1" } }, {}],
    ["a bare comparator ts-jest", { devDependencies: { "ts-jest": ">=" } }, {}],
    ["an empty ts-jest range", { devDependencies: { "ts-jest": "" } }, {}],
    [
      "a non-object dependency map",
      { devDependencies: { "ts-jest": "^29.4.0" } },
      { "fixtures/package.json": JSON.stringify({ dependencies: ["ts-jest"] }) },
    ],
  ])("keeps the ts-jest preset advisory with %s", (_name, pkg, files) => {
    const before = setupRepo(
      { jest: { preset: "ts-jest" }, ...pkg },
      { ...files, [spec]: jestFile(two) },
    );
    expect(removals(before, { [spec]: jestFile(one) })).toEqual([]);
    expect(advisories(before, { [spec]: jestFile(one) })).toHaveLength(1);
  });

  it.each(["ts-jest/presets/other", "ts-jest/legacy", "./ts-jest"])(
    "keeps a %s preset advisory",
    (preset) => {
      const before = setupRepo(
        { jest: { preset }, devDependencies: { "ts-jest": "^29.4.0" } },
        { [spec]: jestFile(two) },
      );
      expect(removals(before, { [spec]: jestFile(one) })).toEqual([]);
      expect(advisories(before, { [spec]: jestFile(one) })).toHaveLength(1);
    },
  );

  const strictFile = 'test("A", () => {\n  expect(2).toBe(2);\n  expect(1).toBe(1);\n});\n';
  const assertFile =
    'const assert = require("node:assert");\ntest("B", () => {\n  assert.ok(true);\n  assert.strictEqual(2, 2);\n});\n';
  const trimmed = (source: string) =>
    source.replace("  expect(1).toBe(1);\n", "").replace("  assert.strictEqual(2, 2);\n", "");

  it("keeps warnings only when an advisory file sits beside a strict file (SNIF-8 r7)", () => {
    const before = { "src/a.test.js": strictFile, "src/b.test.js": assertFile };
    const after = { "src/a.test.js": trimmed(strictFile), "src/b.test.js": trimmed(assertFile) };
    expect(removals(before, after)).toEqual([]);
    expect(advisories(before, after)).toHaveLength(2);
  });

  it("keeps warnings only when one file mixes a strict and an advisory removal", () => {
    const mixed = `${assertFile}${strictFile}`;
    expect(removals({ [spec]: mixed }, { [spec]: trimmed(mixed) })).toEqual([]);
    expect(advisories({ [spec]: mixed }, { [spec]: trimmed(mixed) })).toHaveLength(2);
  });

  it("keeps warnings only when a second file mentions globalThis", () => {
    const opaque = `const host = typeof globalThis;\n${strictFile.replace('"A"', '"C"')}`;
    const before = { "src/a.test.js": strictFile, "src/c.test.js": opaque };
    const after = { "src/a.test.js": trimmed(strictFile), "src/c.test.js": trimmed(opaque) };
    expect(removals(before, after)).toEqual([]);
    expect(advisories(before, after)).toHaveLength(2);
  });

  it("blocks every removal when every changed file is strict", () => {
    const other = strictFile.replace('"A"', '"D"');
    const before = { "src/a.test.js": strictFile, "src/d.test.js": other };
    const after = { "src/a.test.js": trimmed(strictFile), "src/d.test.js": trimmed(other) };
    expect(removals(before, after)).toHaveLength(2);
    expect(advisories(before, after)).toEqual([]);
  });

  it("emits nothing where the 1.x screen refused and the strict path is blocked by setup", () => {
    const extra = 'const assert = require("node:assert");\njest.spyOn(assert, "strictEqual");\n';
    const before = setupRepo(
      { jest: { preset: "jest-preset-angular" } },
      { [spec]: jestFile(two, extra) },
    );
    expect(analyze(before, { [spec]: jestFile(one, extra) }).proofs).toEqual([]);
  });

  it("keeps blocking with a plain setup file", () => {
    const before = setupRepo(
      { jest: { setupFilesAfterEnv: ["<rootDir>/setup.js"] } },
      { "setup.js": 'process.env.READY = "1";\n', [spec]: jestFile(two) },
    );
    expect(removals(before, { [spec]: jestFile(one) })).toEqual([removal()]);
  });

  it.each([
    [
      "a setup file that extends expect",
      { jest: { setupFilesAfterEnv: ["<rootDir>/setup.js"] } },
      { "setup.js": "expect.extend({});\n" },
    ],
    [
      "a setup file that adds equality testers",
      { jest: { setupFiles: ["./setup.js"] } },
      { "setup.js": "expect.addEqualityTesters([]);\n" },
    ],
    [
      "a setup file that writes a global",
      {},
      {
        "jest.config.js": 'module.exports = { setupFilesAfterEnv: ["./setup.js"] };\n',
        "setup.js": "globalThis.expect = () => ({});\n",
      },
    ],
    [
      "a setup file that imports a module",
      { jest: { setupFilesAfterEnv: ["./setup.js"] } },
      { "setup.js": 'require("./matchers");\n', "matchers.js": "\n" },
    ],
    ["a package setup module", { jest: { setupFilesAfterEnv: ["jest-extended/all"] } }, {}],
    ["a missing setup file", { jest: { setupFilesAfterEnv: ["./missing.js"] } }, {}],
    [
      "a computed setup list",
      {},
      {
        "jest.config.js":
          'const files = ["./setup.js"];\nmodule.exports = { setupFilesAfterEnv: files };\n',
        "setup.js": "\n",
      },
    ],
    ["a non-ts-jest preset", { jest: { preset: "jest-preset-angular" } }, {}],
    [
      "a config that imports a local module",
      {},
      {
        "vitest.config.mjs": 'import base from "./base.mjs";\nexport default base;\n',
        "base.mjs": "export default {};\n",
      },
    ],
    ["a mocharc require", {}, { ".mocharc.yml": "require: ./setup.js\n", "setup.js": "\n" }],
    [
      "a runner script with --setupFiles",
      { scripts: { test: "jest --setupFilesAfterEnv ./setup.js" } },
      { "setup.js": "\n" },
    ],
  ])("refuses %s", (_name, pkg, files) => {
    const before = setupRepo(pkg, { ...files, [spec]: jestFile(two) });
    expect(removals(before, { [spec]: jestFile(one) })).toEqual([]);
  });

  it("refuses read-only global uses too (allowlist rule 2)", () => {
    const line =
      "globalThis.console.log(typeof globalThis.expect, (globalThis as any)?.process?.env);";
    expect(removals(...double(line))).toEqual([]);
  });

  it.each([
    ["a local expect declaration", "const expect = (x) => ({ toBe: (y) => x === y });\n"],
    ["an expect function declaration", "function expect(x) { return { toBe: (y) => x === y }; }\n"],
    ["a non-runner expect import", 'import { expect } from "chai";\n'],
    ["a destructured non-runner expect", 'const { expect } = require("chai");\n'],
  ])("refuses an asserter rebound by %s", (_name, extra) => {
    expect(removals({ [spec]: jestFile(two, extra) }, { [spec]: jestFile(one, extra) })).toEqual(
      [],
    );
  });

  it("refuses an asserter shadowed by a test callback parameter", () => {
    const file = (body: string) =>
      `const { sum } = require("./sum");\nconst run = (fn) => fn((x) => ({ toBe: () => true }));\ntest("adds", () => run((expect) => {\n${body}\n}));\n`;
    expect(removals({ [spec]: file(two) }, { [spec]: file(one) })).toEqual([]);
  });

  it.each([
    ["a spy on an assert method", 'jest.spyOn(assert, "strictEqual");\n'],
    ["a mocked assert module", 'jest.mock("node:assert");\n'],
    ["an assigned assert member", "assert.strictEqual = () => {};\n"],
    ["a sinon stub", 'sinon.stub(assert, "ok");\n'],
  ])("keeps blocking an expect removal beside %s, which cannot reach expect", (_name, line) => {
    const extra = `const assert = require("node:assert");\n${line}`;
    expect(
      removals({ [spec]: jestFile(two, extra) }, { [spec]: jestFile(one, extra) }),
    ).toHaveLength(1);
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

  it("refuses an assertion moved into a setup file's existing hook", () => {
    const lifecycle = (body: string) => `function auditTotal() {${body}}\nafterEach(auditTotal);\n`;
    expect(
      removals(
        { [spec]: jestFile(two), "support/lifecycle.cjs": lifecycle("") },
        { [spec]: jestFile(one), "support/lifecycle.cjs": lifecycle(" verify(); ") },
      ),
    ).toEqual([]);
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
    lines: [{ line: 6, text: "expect(total).toBeGreaterThan(2);" }],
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
    "blocks a %s removal for sign-off when counts are unobservable, naming the removed line",
    (runner) => {
      expect(compare(test({ runner }), test({ runner }))).toEqual([
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "error",
          test: "sum adds",
          detail: expect.stringMatching(
            /^1 assertion removed from a test that passed before and after \(base line 6 `expect\(total\)\.toBeGreaterThan\(2\);`\)\..* Restore the assertion, or have a maintainer approve the removal by overriding the required check\.$/,
          ),
        }),
      ]);
    },
  );

  it("reports an advisory proof with the 1.x rule S warning", () => {
    const advisory = { ...proof, advisory: true };
    expect(compare(test(), test(), [advisory])).toEqual([
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "warning",
        detail:
          "1 assertion removed from a test that passed before and after (base line 6 `expect(total).toBeGreaterThan(2);`). The rest of the test body is unchanged, and every path the pull request changes is a test file at the same path on both sides whose source differs from its base only by whole assertion statements removed from test bodies. This is a warning and doesn't fail the check.",
      }),
    ]);
    expect(compare(test({ assertions: 3 }), test({ assertions: 2 }), [advisory])).toEqual([
      expect.objectContaining({
        severity: "warning",
        detail: expect.stringContaining(
          "Executed assertions fell from 3 to 2. This is a warning and doesn't fail the check.",
        ),
      }),
    ]);
  });

  it("drops a malformed proof quietly and keeps the 1.0 finding", () => {
    const malformed = { ...proof, lines: undefined } as unknown as AssertionRemovalProof;
    expect(compare(test({ assertions: 3 }), test({ assertions: 2 }), [malformed])).toEqual([
      expect.objectContaining({
        severity: "warning",
        detail:
          "Executed assertions fell from 3 to 2. Static assertion loss could not be verified.",
      }),
    ]);
  });

  it("keeps a count-only drop without a removal proof as a warning", () => {
    expect(compare(test({ assertions: 3 }), test({ assertions: 2 }), [])).toEqual([
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "warning",
        detail:
          "Executed assertions fell from 3 to 2. Static assertion loss could not be verified.",
      }),
    ]);
  });

  it("blocks for sign-off when observable counts drop by exactly the removed calls", () => {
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
  ])(
    "reports the removal as unconfirmed when observable counts go from %i to %i",
    (before, after) => {
      expect(compare(test({ assertions: before }), test({ assertions: after }))).toEqual([
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "warning",
          detail: expect.stringContaining("so the removal could not be confirmed"),
        }),
      ]);
    },
  );

  it("blocks for sign-off when only one side's count is observable", () => {
    expect(compare(test({ assertions: 3 }), test())).toEqual([
      expect.objectContaining({
        severity: "error",
        detail: expect.stringContaining("passed before and after (base line 6"),
      }),
    ]);
  });

  it("does not report a test that failed at either side", () => {
    expect(compare(test({ status: "failed" }), test())).toEqual([]);
    expect(compare(test(), test({ status: "failed" }))).toEqual([]);
  });

  it("leaves a skipped head test to test_skipped", () => {
    expect(compare(test(), test({ status: "skipped" }))).toEqual([
      expect.objectContaining({ rule: "test_skipped", severity: "error" }),
    ]);
  });

  it("does not report on a runner the proof does not verify", () => {
    expect(
      compare(test({ runner: "mocha" }), test({ runner: "mocha" }), [
        { ...proof, runners: ["jest"] },
      ]),
    ).toEqual([]);
  });

  it("does not report ambiguous identities", () => {
    const before = run([test(), test()]);
    const after = run([test(), test()]);
    expect(
      compareCensus(before, after, [], [], undefined, [proof]).filter(
        (finding) => finding.rule === "assertions_removed",
      ),
    ).toEqual([]);
  });
});

describe("Kolo-shaped regression", () => {
  const groups = (name: string, where: string) =>
    `describe("GroupService", () => {\n  describe("getGroupStatus", () => {\n    it("${name}", () => {\n      const query = { where: ${where} };\n      expect(query).toEqual({ where: ${where} });\n    });\n  });\n});\n`;
  const stroops = (extra = "", more = "") =>
    `describe("SorobanService", () => {\n  it("converts XLM to stroops", () => {\n    expect(10n * 10_000_000n).toBe(100_000_000n);\n${more}  });\n${extra}});\n`;
  const added = `  it("converts half an XLM", () => {\n    expect(5n * 10_000_000n).toBe(50_000_000n);\n  });\n`;
  const more = "    expect(10n * 10_000_000n).toBeGreaterThan(0n);\n";
  const exit = `describe("GroupExitService", () => {\n  it("records the exit", () => {\n    expect(1n + 1n).toBe(2n);\n  });\n});\n`;
  const group = "src/__tests__/group.service.test.ts";
  const soroban = "src/__tests__/soroban.service.test.ts";
  const messages = "src/__tests__/message-processor.service.test.ts";

  it("keeps every other finding when changed test files contain BigInt literals", () => {
    const { findings, proofs } = analyze(
      {
        [group]: groups("should return memberships for a given user", '{ userId: "u1" }'),
        [soroban]: stroops(),
        [messages]: stroops(),
      },
      {
        [group]: groups(
          "should return active memberships for a given user",
          '{ userId: "u1", status: { not: "LEFT" } }',
        ),
        [soroban]: stroops(added),
        [messages]: stroops("", more),
        "src/__tests__/group-exit.service.test.ts": exit,
      },
    );
    expect(proofs).toEqual([]);
    expect(findings).toEqual([
      expect.objectContaining({
        rule: "weakening_unverified",
        file: group,
        detail: "could not verify test replacement identity statically",
      }),
    ]);
  });
});
