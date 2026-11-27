import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { buildVerdict } from "../src/verdict.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

function check(base: string, head: string) {
  const weakening = analyzeJsTests([{ path: "sample.test.js", base, head }]);
  const verdict = buildVerdict({ base: null, head: null, weakening, durationMs: 0 });
  return {
    status: verdict.status,
    findings: weakening.map(({ rule, severity }) => `${rule}:${severity}`),
  };
}

const test = "test('case',()=>expect(1).toBe(1));";

describe("roundtable JS weakening regressions", () => {
  it("fails when a running test gets a literal skip option", () => {
    expect(check(test, test.replace("'case',", "'case',{skip:true},"))).toEqual({
      status: "fail",
      findings: ["test_skipped:error"],
    });
    expect(check(test, test.replace("'case',", "'case',{skip:false},")).findings).toEqual([]);
    expect(
      check(test, test.replace("test(", "test.skip(").replace("'case',", "'case',{skip:false},"))
        .findings,
    ).toEqual([]);
  });

  it.each([
    "test.todo('later')",
    "test('later')",
    "test.skip('other',()=>expect(2).toBe(2));",
    "test.each([])('other',()=>expect(2).toBe(2));",
  ])("does not let a non-running registration replace a deleted test: %s", (replacement) => {
    expect(check(test, replacement)).toEqual({
      status: "fail",
      findings: ["test_deleted:error"],
    });
  });

  it.each([
    test.replace("'case',", "'case',{skip:true},"),
    "test.todo('later')",
    "test.skip('other',()=>expect(2).toBe(2));",
  ])("fails the real check for lost execution: %s", (head) => {
    const repo = createRepo();
    try {
      repo.write("sample.test.js", test);
      const base = repo.commit("base");
      repo.write("sample.test.js", head);
      repo.commit("head");
      expect(runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false }).status).toBe("fail");
    } finally {
      repo.cleanup();
    }
  });

  it("keeps a running replacement ambiguous rather than failing", () => {
    expect(check(test, "test('other',()=>expect(2).toBe(2));")).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
  });

  it.each([
    [
      "import assert from 'node:assert/strict';test('x',()=>assert.strictEqual(1,1))",
      "import {strictEqual} from 'node:assert/strict';test('x',()=>strictEqual(1,1))",
    ],
    [test, "test('case',(t)=>t.expect(1).toBe(1));"],
    [
      `import {expect,test} from 'vitest';${test}`,
      `import {expect as check,test} from 'vitest';${test.replace("expect(1)", "check(1)")}`,
    ],
  ])("recognizes the equivalent assertion binding in case %#", (base, head) => {
    expect(check(base, head).findings).toEqual([]);
  });

  it("keeps assertion counts when moving a check to a local helper", () => {
    const head = "const verify = () => expect(1).toBe(1);test('case',()=>verify());";
    expect(check(test, head)).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
    expect(check(test, head.replace("toBe(1)", "toBeDefined()"))).toEqual({
      status: "pass",
      findings: ["assertion_loosened:warning", "weakening_unverified:warning"],
    });
    expect(check(test, head.replace("expect(1).toBe(1)", "doWork()"))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning", "weakening_unverified:warning"],
    });
  });

  it("recognizes namespace-imported tests and expectations", () => {
    const base = "import * as v from 'vitest';v.test('case',()=>v.expect(1).toBe(1));";
    expect(check(base, base.replace("v.test(", "v.test.skip("))).toEqual({
      status: "pass",
      findings: ["test_skipped:warning", "weakening_unverified:warning"],
    });
    expect(check(base, base.replace(".toBe(1)", ""))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning", "weakening_unverified:warning"],
    });
    const assert = "import * as v from 'vitest';v.test('case',()=>v.assert.equal(1,1));";
    expect(check(assert, assert.replace("v.assert.equal(1,1)", "work()"))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning", "weakening_unverified:warning"],
    });
  });

  it("reports a context skip added to an existing test", () => {
    const base = "test('case',(ctx)=>{expect(1).toBe(1)});";
    expect(check(base, base.replace("{expect", "{ctx.skip();expect"))).toEqual({
      status: "pass",
      findings: ["test_skipped:warning", "weakening_unverified:warning"],
    });
    expect(check(base, base.replace("{expect", "{ctx.skip(false);expect")).findings).toEqual([]);
    expect(
      check(base, base.replace("{expect", "{if (condition) ctx.skip();expect")).findings,
    ).toEqual(["weakening_unverified:warning"]);
    const destructured = "test('case',({skip})=>{expect(1).toBe(1)});";
    expect(check(destructured, destructured.replace("{expect", "{skip();expect"))).toEqual({
      status: "pass",
      findings: ["test_skipped:warning", "weakening_unverified:warning"],
    });
  });

  it("detects a literal parameterized test collapsed into one case", () => {
    const base = "test.each([1,2,3])('case',n=>expect(n).toBeGreaterThan(0));";
    expect(check(base, test)).toEqual({
      status: "pass",
      findings: [
        "test_deleted:warning",
        "weakening_unverified:warning",
        "weakening_unverified:warning",
      ],
    });
  });

  it("detects lost rows in a tagged parameterized suite", () => {
    const table = (rows: number[]) =>
      `describe.each\`\nn\n${rows.map((n) => ` \${${n}}\n`).join("")}\`('case $n',({n})=>{test('ok',()=>expect(n).toBeGreaterThan(0))});`;
    expect(check(table([1, 2]), table([1]))).toEqual({
      status: "fail",
      findings: ["test_deleted:error"],
    });
  });

  it("detects lost rows in a constant-backed table", () => {
    const file = (rows: string) =>
      `const rows = ${rows}; test.each(rows)('case',n=>expect(n).toBeGreaterThan(0));`;
    expect(check(file("[1,2,3]"), file("[1]"))).toEqual({
      status: "pass",
      findings: ["test_deleted:warning", "weakening_unverified:warning"],
    });
  });

  it("matches reordered suites with equal titles by their literal rows", () => {
    const suite = (rows: number[]) =>
      `describe.each(${JSON.stringify(rows)})('number %i',n=>{test('ok',()=>expect(n).toBeGreaterThan(0))});`;
    expect(check(suite([1, 2]) + suite([3]), suite([3]) + suite([1, 2]))).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
    expect(check(suite([1, 2]) + suite([3]), suite([3]) + suite([1]))).toEqual({
      status: "pass",
      findings: ["test_deleted:warning", "weakening_unverified:warning"],
    });
  });

  it("compares the right child after suites with the same title reorder", () => {
    const suite = (rows: number[], value: number) =>
      `describe.each(${JSON.stringify(rows)})('n %i',n=>{test('ok',()=>{expect(n).toBe(${value})})});`;
    const base = suite([1, 2], 2) + suite([3], 3);
    expect(check(base, suite([3], 3) + suite([1, 2], 2))).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
    expect(
      check(base, suite([3], 3) + suite([1, 2], 2).replace("expect(n).toBe(2)", "work()")),
    ).toMatchObject({
      status: "pass",
      findings: ["assertions_removed:warning", "weakening_unverified:warning"],
    });
  });
});

describe("roundtable JS weakening round-two regressions", () => {
  const target = (body: string) => `test('target', (t) => {${body}});`;
  const assertion = "expect(2).toBe(2);";
  const callback = "[2].forEach(n=>expect(n).toBe(2));";
  const guard = "if (process.platform === 'win32') t.skip();";

  it("preserves an assertion moved into an invoked inline callback", () => {
    expect(
      check(
        target(`expect.assertions(1);${assertion}`),
        target(`expect.assertions(1);${callback}`),
      ),
    ).toEqual({ status: "pass", findings: ["weakening_unverified:warning"] });
  });

  it("detects removal of an assertion inside an invoked inline callback", () => {
    expect(check(target(callback + assertion), target(assertion))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning", "weakening_unverified:warning"],
    });
  });

  it("does not count a nested function which is never called", () => {
    const unused = "const unused=()=>expect(2).toBe(2);";
    expect(check(target(unused + assertion), target(unused))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning"],
    });
  });

  it("does not count callbacks on an empty literal array", () => {
    const empty = "[].forEach(n=>expect(n).toBe(2));";
    expect(check(target(empty + assertion), target(empty))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning"],
    });
  });

  it("still detects assertion loss when a skip might not run", () => {
    expect(check(target(guard + assertion + assertion), target(guard + assertion))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning", "weakening_unverified:warning"],
    });
    expect(check(target(assertion + assertion), target(guard + assertion))).toEqual({
      status: "pass",
      findings: ["assertions_removed:warning", "weakening_unverified:warning"],
    });
  });

  it("does not treat an unresolved callback factory as a missing callback", () => {
    const factory = "const makeTest=()=>()=>{expect(2).toBe(2)};";
    expect(
      check(
        `${factory}const fn=makeTest();test('target',fn);`,
        `${factory}test('target',makeTest());`,
      ),
    ).toEqual({ status: "pass", findings: ["weakening_unverified:warning"] });
    expect(check(target(assertion), "test('target');").findings).toEqual(["test_skipped:error"]);
  });

  it("recognizes a literal push before registering the parameter table", () => {
    const body = "test.each(rows)('row %i',n=>expect(n).toBeGreaterThan(0));";
    expect(check(`const rows=[1,2];${body}`, `const rows=[1];rows.push(2);${body}`)).toEqual({
      status: "pass",
      findings: ["weakening_unverified:warning"],
    });
    expect(check(`const rows=[1,2];${body}`, `const rows=[1];${body}rows.push(2);`)).toEqual({
      status: "pass",
      findings: ["test_deleted:warning", "weakening_unverified:warning"],
    });
    expect(
      check(`const rows=[1,2];${body}`, `const rows=[1,2];rows.pop();${body}`).findings,
    ).toEqual(["weakening_unverified:warning"]);
    expect(
      check(`const rows=[1,2];${body}`, `const rows=[1];append(rows);${body}`).findings,
    ).toEqual(["weakening_unverified:warning"]);
    expect(
      check(`const rows=[1,2];${body}`, `const rows=[1];const other=rows;other.push(2);${body}`)
        .findings,
    ).toEqual(["weakening_unverified:warning"]);
  });

  it("preserves a suite skip even when its options say skip false", () => {
    const base = `describe('suite',{skip:false},()=>{${target(assertion)}});`;
    expect(check(base, base.replace("describe(", "describe.skip("))).toEqual({
      status: "fail",
      findings: ["test_skipped:error"],
    });
    expect(
      check(
        target(assertion),
        target(assertion)
          .replace("test(", "test.skip(")
          .replace("'target',", "'target',{skip:false},"),
      ).findings,
    ).toEqual([]);
  });
});
