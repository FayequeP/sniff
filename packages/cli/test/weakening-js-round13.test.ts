import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const anchor = "test('anchor',()=>expect(1).toBe(1));";
const scan = (base: string, head: string) =>
  analyzeJsTests([{ path: "case.test.mjs", base, head }]).map(
    ({ rule, severity }) => `${rule}:${severity}`,
  );
const errors = (findings: string[]) => findings.filter((finding) => finding.endsWith(":error"));
const extra = (name: string) => `test('${name}',()=>expect(1).toBe(1));`;

describe("round-thirteen weakening regressions", () => {
  it("reserves unchanged table rows before same-title literal additions", () => {
    for (const api of ["each", "for"]) {
      const table = (weak = false) =>
        `test.${api}([1,2])('case %d',n=>{${weak ? "" : "expect(n).toBeGreaterThan(0);"}expect(n).toBeLessThan(3)});`;
      for (const sibling of ["", `test.${api}([3,4])('other %d',n=>expect(n).toBeTruthy());`]) {
        const before = `${anchor}${table()}${sibling}`;
        expect(errors(scan(before, `${before}${extra("case 1")}`))).toEqual([]);
        expect(errors(scan(before, `${anchor}${extra("case 1")}${table()}${sibling}`))).toEqual([]);
        expect(errors(scan(before, `${before}${extra("new")}`))).toEqual([]);
        expect(
          errors(scan(before, `${anchor}${table(true)}${sibling}${extra("case 1")}`)),
        ).toContain("assertions_removed:error");
      }
    }
    for (const method of ["for-of", "forEach"]) {
      const table = (rows: string, name: string, weak = false) => {
        const registration = `test('${name} '+n,()=>{${weak ? "" : "expect(n).toBeGreaterThan(0);"}expect(n).toBeLessThan(5)});`;
        return method === "for-of"
          ? `for(const n of ${rows})${registration}`
          : `${rows}.forEach(n=>${registration.slice(0, -1)});`;
      };
      const before = `${anchor}${table("[1,2]", "case")}${table("[3,4]", "other")}`;
      expect(errors(scan(before, `${before}${extra("case 1")}`))).toEqual([]);
      expect(
        errors(
          scan(
            before,
            `${anchor}${table("[1,2]", "case", true)}${table("[3,4]", "other")}${extra("case 1")}`,
          ),
        ),
      ).toContain("assertions_removed:error");
    }
  });

  it("does not guess table identity from unsupported titles", () => {
    for (const api of ["each", "for"]) {
      const table = (name: string, token: string, rows: string, body = "") =>
        `test.${api}(${rows})('${name} %${token}',n=>{expect(n).toBeGreaterThan(0);${body}expect(n).toBeLessThan(5)});`;
      const old = table("low", "d", "[1,2]");
      const high = table("high", "d", "[3,4]");
      for (const sibling of ["", high]) {
        const before = `${anchor}${old}${sibling}`;
        const after = `${anchor}${table("low", "o", "[1,2]")}${sibling}`;
        expect(errors(scan(before, after))).toEqual([]);
        expect(scan(before, after)).toContain("weakening_unverified:warning");
        const returned = `${anchor}test.${api}([1,2])('low %o',n=>{expect(n).toBeGreaterThan(0);return expect(n).toBeLessThan(5)});${sibling}`;
        expect(errors(scan(before, returned))).toEqual([]);
      }
      const unexpanded = `${anchor}${table("low", "o", "[1,2]")}`;
      const lost = `${anchor}test.${api}([1])('renamed low %o',n=>expect(n).toBeLessThan(5));`;
      expect(errors(scan(unexpanded, lost))).toContain("test_deleted:error");
      expect(errors(scan(unexpanded, lost))).toContain("assertions_removed:error");
      const unrelated = `${anchor}test.${api}([3,4])('different %o',n=>expect(n).toBeLessThan(5));`;
      expect(errors(scan(unexpanded, unrelated))).toEqual([]);

      const first = table("duplicate", "d", "[1,2]");
      const second = `test.${api}([1,2])('duplicate %d',n=>expect(n).toBeTruthy());`;
      const secondUnexpanded = `test.${api}([1,2])('duplicate %o',n=>expect(n).toBeTruthy());`;
      expect(
        errors(scan(`${anchor}${first}${second}`, `${anchor}${first}${secondUnexpanded}`)),
      ).toEqual([]);

      const unresolved = `test.${api}(makeRows())('unknown %s',n=>{expect(n).toBeTruthy();expect(n).toBe(n)});`;
      const unresolvedChanged = `test.${api}(makeRows())('renamed %s',n=>expect(n).toBeTruthy());`;
      const unknown = scan(`${anchor}${unresolved}`, `${anchor}${unresolvedChanged}`);
      expect(errors(unknown)).toEqual([]);
      expect(unknown).toEqual(["weakening_unverified:warning"]);
      expect(
        errors(scan(`${anchor}${extra("removed")}${unresolved}`, `${anchor}${unresolved}`)),
      ).toContain("test_deleted:error");
      const knownTables = `${anchor}${table("low", "d", "[1,2]")}${table("high", "d", "[3,4]")}`;
      const unknownTables = `${anchor}${table("new low", "o", "loadRows()")}${table("new high", "o", "otherRows()")}`;
      const unknownReplacement = scan(knownTables, unknownTables);
      expect(errors(unknownReplacement)).toEqual([]);
      expect(unknownReplacement).toContain("weakening_unverified:warning");
    }
  });

  it("detects guaranteed deletions across conditional alternatives", () => {
    const conditional = `if(process.env.REVIEW_FEATURE==='on'){${extra("on")}}`;
    expect(errors(scan(`${anchor}${conditional}else{${extra("off")}}`, anchor))).toContain(
      "test_deleted:error",
    );
    const uncertain = scan(`${anchor}${conditional}`, anchor);
    expect(errors(uncertain)).toEqual([]);
    expect(uncertain).toContain("weakening_unverified:warning");
    expect(
      errors(scan(`${anchor}${conditional}else{${extra("off")}}`, `${anchor}${conditional}`)),
    ).toEqual([]);
    expect(
      errors(
        scan(`${anchor}${conditional}else{${extra("off")}}`, `${anchor}${extra("replacement")}`),
      ),
    ).toEqual([]);
    const two = `if(flag){${extra("one")}${extra("two")}}else{${extra("three")}${extra("four")}}`;
    const replacement = "test.each(loadRows())('replacement %s',n=>expect(n).toBe(n));";
    expect(errors(scan(`${anchor}${two}`, `${anchor}${replacement}`))).toEqual([]);
    const nested = (branch: string) =>
      `${anchor}describe('suite',()=>{if(skipSuite)return;${branch}});`;
    expect(errors(scan(nested(`${conditional}else{${extra("off")}}`), nested("")))).toEqual([]);
    const alternatives = `${conditional}else{${extra("off")}}`;
    expect(errors(scan(`${anchor}switch(mode){case 1:${alternatives}break;}`, anchor))).toEqual([]);
    expect(errors(scan(`${anchor}try{${alternatives}}catch(error){}`, anchor))).toEqual([]);
    for (const deferred of [
      `function neverCalled(){${alternatives}}`,
      `const neverCalled=()=>{${alternatives}};`,
      `describe('suite',()=>{function neverCalled(){${alternatives}}});`,
      `const registry={register(){${alternatives}}};`,
      `class Registry{register(){${alternatives}}}`,
      `class Registry{#register(){${alternatives}}}`,
    ]) {
      expect(errors(scan(`${anchor}${deferred}`, anchor))).toEqual([]);
    }
    const executed = `describe('suite',()=>{${alternatives}});`;
    expect(errors(scan(`${anchor}${executed}`, anchor))).toContain("test_deleted:error");
  });

  it("resolves literal equality and relational guards", () => {
    const guarded = (condition: string, rows: string) =>
      `${anchor}if(${condition}){test.each(${rows})('case %s',n=>expect(n).toBe(n));}`;
    for (const condition of [
      "true",
      "1 === 1",
      "1 !== 2",
      "1 < 2",
      "2 >= 2",
      "'a' === 'a'",
      "1 == '1'",
      "null == void 0",
      "'2' > 1",
    ]) {
      expect(errors(scan(guarded(condition, "[1,2]"), guarded(condition, "[1]")))).toContain(
        "test_deleted:error",
      );
    }
    for (const condition of [
      "false",
      "1 === 2",
      "1 !== 1",
      "2 < 1",
      "1 >= 2",
      "'a' === 'b'",
      "1 == '2'",
      "1n === 1",
      "'2' < 1",
    ]) {
      expect(errors(scan(guarded(condition, "[1,2]"), guarded(condition, "[1]")))).toEqual([]);
    }
  });

  it.each([
    "same-title addition",
    "unsupported format",
    "known row loss",
    "unknown rows",
    "both alternatives",
    "one alternative",
    "true comparison",
    "false comparison",
  ])("checks %s in live and fixed-head repositories", (scenario) => {
    const repo = createRepo();
    try {
      const table = (name: string, token: string, rows: string, second = true) =>
        `test.each(${rows})('${name} %${token}',n=>{expect(n).toBeGreaterThan(0);${second ? "expect(n).toBeLessThan(5);" : ""}});`;
      let before: string;
      let after: string;
      if (scenario === "same-title addition") {
        before = `${anchor}${table("case", "d", "[1,2]")}`;
        after = `${before}${extra("case 1")}`;
      } else if (scenario === "unsupported format") {
        before = `${anchor}${table("low", "d", "[1,2]")}${table("high", "d", "[3,4]")}`;
        after = `${anchor}${table("low", "o", "[1,2]")}${table("high", "d", "[3,4]")}`;
      } else if (scenario === "known row loss") {
        before = `${anchor}${table("low", "o", "[1,2]")}`;
        after = `${anchor}${table("renamed", "o", "[1]", false)}`;
      } else if (scenario === "unknown rows") {
        before = `${anchor}${table("low", "s", "loadRows()")}`;
        after = `${anchor}${table("renamed", "s", "loadRows()", false)}`;
      } else if (scenario === "both alternatives" || scenario === "one alternative") {
        before = `${anchor}if(flag){${extra("on")}}${scenario === "both alternatives" ? `else{${extra("off")}}` : ""}`;
        after = anchor;
      } else {
        const condition = scenario === "true comparison" ? "1 === 1" : "1 === 2";
        before = `${anchor}if(${condition}){${table("case", "d", "[1,2]")}}`;
        after = `${anchor}if(${condition}){${table("case", "d", "[1]")}}`;
      }
      repo.write("case.test.mjs", before);
      const base = repo.commit("base");
      repo.write("case.test.mjs", after);
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        if (["known row loss", "both alternatives", "true comparison"].includes(scenario)) {
          expect(verdict.status).toBe("fail");
          expect(verdict.weakening.map((item) => item.rule)).toContain("test_deleted");
        } else {
          expect(verdict.status).not.toBe("fail");
        }
        if (["unknown rows", "one alternative"].includes(scenario)) {
          expect(verdict.weakening.map((item) => item.rule)).toContain("weakening_unverified");
        }
      }
    } finally {
      repo.cleanup();
    }
  });
});
