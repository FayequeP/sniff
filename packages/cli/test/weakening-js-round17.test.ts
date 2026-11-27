import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const anchor = "test('anchor',()=>expect(1).toBe(1));";
const test = (assertions: string) =>
  `${anchor}test('invoice',()=>{const price=Number(process.env.PRICE),tax=3;${assertions}});`;
const findings = (base: string, head: string) =>
  analyzeJsTests([{ path: "invoice.test.mjs", base, head }]).map(
    ({ rule, severity }) => `${rule}:${severity}`,
  );
const original = "expect(price).toEqual(2);";
const defined = "expect(price).toBeDefined();";

describe("round-seventeen retained matcher constraints", () => {
  it.each([
    ["toEqual(2)", "toBe(2)"],
    ["toEqual(2)", "toStrictEqual(2)"],
    ["toBe(2)", "toEqual(2)"],
    ["toBe(2)", "toStrictEqual(2)"],
    ["toStrictEqual(2)", "toBe(2)"],
    ["toStrictEqual(2)", "toEqual(2)"],
  ])("does not report %s weakened when %s survives in either order", (before, retained) => {
    const old = test(`expect(price).${before};`);
    const strict = `expect(price).${retained};`;
    for (const head of [defined + strict, strict + defined]) {
      expect(
        findings(old, test(head)).filter((item) => item.startsWith("assertion_loosened:")),
      ).toEqual([]);
    }
  });

  it("keeps a stronger matching literal object constraint", () => {
    const make = (body: string) => `test('object',()=>{const value={x:2};${body}});`;
    const old = make("expect(value).toEqual({x:2});");
    for (const head of [
      "expect(value).toBeDefined();expect(value).toStrictEqual({x:2});",
      "expect(value).toStrictEqual({x:2});expect(value).toBeDefined();",
    ]) {
      expect(
        findings(old, make(head)).filter((item) => item.startsWith("assertion_loosened:")),
      ).toEqual([]);
    }
  });

  it("does not net duplicate retained constraints into a matcher warning", () => {
    const before = test(original + original);
    const head = test(`${defined}expect(price).toBe(2);`);
    expect(findings(before, head).filter((item) => item.startsWith("assertion_loosened:"))).toEqual(
      [],
    );
  });

  it.each([
    "expect(price).toBe(3);",
    "expect(price).toBe(expected);",
    "expect(price).toBeGreaterThan(0);",
    "expect(price).not.toBe(3);",
  ])("warns instead of guessing when another same-subject assertion is %s", (other) => {
    const result = findings(test(original), test(defined + other));
    expect(result).toContain("assertion_loosened:warning");
    expect(result).not.toContain("assertion_loosened:error");
  });

  it("warns for a new or unchanged same-subject assert call", () => {
    const prefix = "import assert from 'node:assert/strict';";
    const check = "assert.strictEqual(price,2);";
    const added = findings(prefix + test(original), prefix + test(defined + check));
    expect(added).toContain("assertion_loosened:warning");
    expect(added).not.toContain("assertion_loosened:error");
    expect(findings(prefix + test(original + check), prefix + test(defined + check))).toContain(
      "assertion_loosened:warning",
    );
  });

  it("warns when the same subject can change between assertions", () => {
    const mutable = (assertions: string) =>
      `test('invoice',()=>{let price=Number(process.env.PRICE);${assertions}});`;
    const result = findings(mutable(original), mutable(`${defined}price=2;expect(price).toBe(2);`));
    expect(result).toContain("assertion_loosened:warning");
    expect(result).not.toContain("assertion_loosened:error");
  });

  it("blocks a single-assertion loss but warns when another assertion changes or is added", () => {
    expect(findings(test(original), test(defined))).toContain("assertion_loosened:error");
    expect(
      findings(
        test(`${original}expect(tax).toBeDefined();`),
        test(`${defined}expect(tax).toBe(3);`),
      ),
    ).toContain("assertion_loosened:warning");
    expect(findings(test(original), test(`${defined}expect(tax).toBe(2);`))).toContain(
      "assertion_loosened:warning",
    );
  });

  it.each(["expect(price).toBeGreaterThan(0);", "expect(price).not.toBe(3);"])(
    "warns for a loss alongside an unchanged same-subject assertion: %s",
    (unchanged) => {
      expect(findings(test(original + unchanged), test(defined + unchanged))).toContain(
        "assertion_loosened:warning",
      );
    },
  );

  it.each(["loose first", "strict first", "actual loss"])(
    "checks %s in live, dirty-worktree and fixed-head modes",
    (scenario) => {
      const repo = createRepo();
      try {
        const strong = "expect(price).toBe(2);";
        const after =
          scenario === "loose first"
            ? defined + strong
            : scenario === "strict first"
              ? strong + defined
              : defined;
        repo.write("invoice.test.mjs", test(original));
        const base = repo.commit("base");
        repo.write("invoice.test.mjs", test(after));
        repo.commit("head");
        for (const head of [undefined, "HEAD"]) {
          const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
          expect(verdict.error).toBeNull();
          if (scenario === "actual loss") {
            expect(verdict.status).toBe("fail");
            expect(verdict.weakening).toContainEqual(
              expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
            );
          } else {
            expect(verdict.status).not.toBe("fail");
            expect(verdict.weakening.some((item) => item.rule === "assertion_loosened")).toBe(
              false,
            );
          }
        }
        repo.write("invoice.test.mjs", test(original));
        expect(runCheck({ cwd: repo.dir, base, mutation: false }).status).not.toBe("fail");
        expect(
          runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false }).status === "fail",
        ).toBe(scenario === "actual loss");
      } finally {
        repo.cleanup();
      }
    },
  );
});
