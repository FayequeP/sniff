import { describe, expect, it } from "vitest";
import { analyzeJsTests } from "../src/weakening/js.js";
import { checkStaticJs } from "./helpers/js-weakening.js";
import { createRepo } from "./helpers/repo.js";

const anchor = "test('anchor',()=>expect(1).toBe(1));";
const rules = (findings: ReturnType<typeof analyzeJsTests>) =>
  findings.map(({ rule, severity }) => `${rule}:${severity}`);
const scan = (base: string, head: string) =>
  rules(analyzeJsTests([{ path: "case.test.mjs", base, head }]));
const errors = (findings: string[]) => findings.filter((rule) => rule.endsWith(":error"));
const expectAdvisory = (findings: string[], rule: string, count?: number) => {
  expect(errors(findings)).toEqual([]);
  expect(findings).toContain(rule);
  if (count !== undefined)
    expect(findings.reduce((total, finding) => total + Number(finding === rule), 0)).toBe(count);
};
const returns = (api: string, extra: string, end: string) =>
  `${anchor}test.${api}([1,2])('case %s',n=>{${extra}${end}});`;
const formatted = (api: string, rows: string, token: string) =>
  `${anchor}test.${api}(${rows})('case %${token}',n=>{expect(n).toBeGreaterThan(0);expect(n).toBeLessThan(3)});`;
const gated = (flag: string, rows: string, kind: string) =>
  `${anchor}if(${flag}){${kind === "forEach" ? `${rows}.forEach(n=>test('case '+n,()=>expect(n).toBe(n)));` : `test.each(${rows})('case %s',n=>expect(n).toBe(n));`}}`;

describe("round-twelve weakening regressions", () => {
  it("counts a terminal returned assertion and detects loss before it", () => {
    for (const api of ["each", "for"]) {
      for (const end of [
        "return expect(n).toBe(n)",
        "return expect(Promise.resolve(n)).resolves.toBe(n)",
        "return expect(Promise.reject(n)).rejects.toBe(n)",
      ]) {
        const before = returns(api, "expect(n).toBeGreaterThan(0);", end);
        const after = returns(api, "", end);
        expectAdvisory(scan(before, after), "assertions_removed:warning", 1);
        expect(errors(scan(before, `${before}// comment`))).toEqual([]);
      }
    }
    const loop = (extra: string) =>
      `for(const n of [1,2])test('case '+n,()=>{${extra}return expect(n).toBe(n)});`;
    expectAdvisory(
      scan(loop("expect(n).toBeGreaterThan(0);"), loop("")),
      "assertions_removed:warning",
      2,
    );
    const early =
      "for(const n of [1,2])test('case '+n,()=>{expect(n).toBe(n);return;expect(n).toBeTruthy()});";
    const after = "for(const n of [1,2])test('case '+n,()=>{expect(n).toBe(n)});";
    expect(errors(scan(early, after))).toEqual([]);
    expect(scan(early, after)).toContain("weakening_unverified:warning");
  });

  it("pairs the same literal rows across title format changes", () => {
    for (const api of ["each", "for"]) {
      const before = formatted(api, "[1,2]", "d");
      for (const token of ["s", "j"]) {
        expect(errors(scan(before, formatted(api, "[1,2]", token)))).toEqual([]);
        expect(errors(scan(before, formatted(api, "[1]", token)))).toContain("test_deleted:error");
      }
      const stringRows = (token: string) =>
        `test.${api}(['a','b'])('case %${token}',n=>expect(n).toBeTruthy());`;
      expect(errors(scan(stringRows("s"), stringRows("j")))).toEqual([]);
      const beforeShift = `test.${api}(['a','b'])('case %s',n=>{expect(n).toBeTruthy();expect(n.length).toBe(1)});`;
      const afterShift = `test.${api}(['b'])('case %j',n=>{expect(n).toBeTruthy()});`;
      const shifted = scan(beforeShift, afterShift);
      expect(errors(shifted)).toEqual(["test_deleted:error"]);
      expect(shifted).toContain("assertions_removed:warning");
      expect(errors(scan(before, formatted(api, "[1,2]", "o")))).toEqual([]);
      expect(errors(scan(before, formatted(api, "[1]", "o")))).toContain("test_deleted:error");
    }
  });

  it("warns instead of inferring a loss when a table moves to an import", () => {
    const lookup = (_from: string, path: string) => ({ path, source: "export const rows=[1,2];" });
    for (const api of ["each", "for"]) {
      const before = formatted(api, "[1,2]", "d");
      const after = `import {rows} from './rows.mjs';${formatted(api, "rows", "s")}`;
      const findings = rules(
        analyzeJsTests([{ path: "case.test.mjs", base: before, head: after }], lookup),
      );
      expect(errors(findings)).toEqual([]);
      expect(findings).toContain("weakening_unverified:warning");
    }
  });

  it("ignores statically dead branches and warns for unknown guards", () => {
    for (const kind of ["forEach", "each"]) {
      for (const flag of ["false", "0", "-0", "0n", "''", "null", "``", "!true", "void 0"]) {
        expect(errors(scan(gated(flag, "[1,2]", kind), gated(flag, "[1]", kind)))).toEqual([]);
      }
      expectAdvisory(
        scan(gated("true", "[1,2]", kind), gated("true", "[1]", kind)),
        "weakening_unverified:warning",
      );
      const maybe = scan(gated("condition", "[1,2]", kind), gated("condition", "[1]", kind));
      expect(errors(maybe)).toEqual([]);
      expect(maybe).toContain("weakening_unverified:warning");
      expectAdvisory(
        scan(gated("true", "[1,2]", kind), gated("false", "[1,2]", kind)),
        "weakening_unverified:warning",
      );
    }
    const otherwise = (flag: string, rows: string) =>
      `${anchor}if(${flag}){}else{${rows}.forEach(n=>test('case '+n,()=>expect(n).toBe(n)))};`;
    expect(errors(scan(otherwise("true", "[1,2]"), otherwise("true", "[1]")))).toEqual([]);
    expectAdvisory(
      scan(otherwise("false", "[1,2]"), otherwise("false", "[1]")),
      "weakening_unverified:warning",
    );
  });

  it.each([
    "terminal return",
    "format preserved",
    "format loss",
    "imported table",
    "dead guard",
    "live guard",
    "unknown guard",
  ])("checks %s in live and fixed-head repositories", (scenario) => {
    const repo = createRepo();
    try {
      let before: string;
      let after: string;
      if (scenario === "terminal return") {
        before = returns("each", "expect(n).toBeGreaterThan(0);", "return expect(n).toBe(n)");
        after = returns("each", "", "return expect(n).toBe(n)");
      } else if (scenario === "format preserved" || scenario === "format loss") {
        before = formatted("each", "[1,2]", "d");
        after = formatted("each", scenario === "format loss" ? "[1]" : "[1,2]", "j");
      } else if (scenario === "imported table") {
        repo.write("rows.mjs", "export const rows=[1,2];");
        before = formatted("each", "[1,2]", "d");
        after = `import {rows} from './rows.mjs';${formatted("each", "rows", "s")}`;
      } else {
        const flag =
          scenario === "dead guard" ? "false" : scenario === "live guard" ? "true" : "condition";
        before = gated(flag, "[1,2]", "forEach");
        after = gated(flag, "[1]", "forEach");
      }
      repo.write("case.test.mjs", before);
      const base = repo.commit("base");
      repo.write("case.test.mjs", after);
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = checkStaticJs({ cwd: repo.dir, base, head });
        if (scenario === "format loss") {
          expect(verdict.status).toBe("fail");
          expect(rules(verdict.weakening)).toContain("test_deleted:error");
        } else {
          expect(verdict.status).toBe(
            ["dead guard", "format preserved"].includes(scenario) ? "skipped" : "pass",
          );
          expect(errors(rules(verdict.weakening))).toEqual([]);
          if (scenario === "terminal return")
            expect(rules(verdict.weakening)).toContain("assertions_removed:warning");
          if (["imported table", "live guard", "unknown guard"].includes(scenario))
            expect(rules(verdict.weakening)).toContain("weakening_unverified:warning");
        }
      }
    } finally {
      repo.cleanup();
    }
  });
});
