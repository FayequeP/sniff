import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const one = "expect(2).toBe(2);";
const two = `${one}expect(2).toBeGreaterThan(0);`;
const literal = (name: string, body: string) => `test(${JSON.stringify(name)},()=>{${body}});`;
const anchor = literal("anchor", one);
const table = (api: string, rows: string, format: string, body = two, skip = false) =>
  `test${skip ? ".skip" : ""}.${api}(${rows})('case %${format}',v=>{${body}});`;
const scan = (base: string, head: string) =>
  analyzeJsTests([{ path: "case.test.mjs", base, head }]).map(
    ({ rule, severity }) => `${rule}:${severity}`,
  );
const errors = (findings: string[]) => findings.filter((finding) => finding.endsWith(":error"));

describe("round-fourteen weakening regressions", () => {
  it("detects known literal row and assertion losses for unsupported formats", () => {
    for (const api of ["each", "for"]) {
      const before = anchor + table(api, "[1,2]", "o");
      const skipped = anchor + table(api, "[3,4]", "o", two, true);
      expect(errors(scan(before, skipped)).length).toBeGreaterThan(0);
      expect(errors(scan(before, anchor + table(api, "[3,4]", "o")))).toEqual([]);
      expect(errors(scan(before, anchor + table(api, "[1]", "o")))).toContain("test_deleted:error");
    }
    const before = anchor + table("each", "[1,2]", "o");
    const after = anchor + table("each", "[[1],[2]]", "o", one);
    expect(errors(scan(before, after))).toContain("assertions_removed:error");
    const objects = (rows: string, body = two, skip = false) =>
      `test${skip ? ".skip" : ""}.each(${rows})('case %o',v=>{${body}});`;
    const objectsBefore = anchor + objects("[{value:1},{value:2}]");
    expect(
      errors(scan(objectsBefore, anchor + objects("[{value:3},{value:4}]", two, true))).length,
    ).toBeGreaterThan(0);
    const tagged = `test.each\`\nvalue\n\${1}\n\${2}\n\`('case %o',v=>{${two}});`;
    expect(errors(scan(anchor + tagged, anchor + objects("[{value:1},{value:2}]", one)))).toContain(
      "assertions_removed:error",
    );
  });

  it("reserves identical bodies before pairing duplicate titles in order", () => {
    const before = anchor + literal("same", two);
    expect(errors(scan(before, anchor + literal("same", one) + literal("same", two)))).toEqual([]);
    expect(errors(scan(before, before + literal("same", one)))).toEqual([]);
    const twoDuplicates = anchor + literal("same", two) + literal("same", one);
    expect(
      errors(scan(twoDuplicates, anchor + literal("same", one) + literal("same", two))),
    ).toEqual([]);
    expect(errors(scan(before, anchor + literal("same", one)))).toContain(
      "assertions_removed:error",
    );
    const tagged = `test.each([1,2])('same',()=>{${one}});`;
    expect(errors(scan(before, anchor + tagged + literal("same", two)))).toEqual([]);
  });

  it("recognizes a literal row moved to or from a standalone test", () => {
    for (const api of ["each", "for"]) {
      for (const format of ["d", "o"]) {
        const before = anchor + table(api, "[1,2]", format);
        const moved = anchor + table(api, "[1]", format) + literal("case 2", two);
        expect(errors(scan(before, moved))).toEqual([]);
        expect(errors(scan(before, anchor + table(api, "[1]", format)))).toContain(
          "test_deleted:error",
        );
      }
    }
    const before = anchor + table("each", "[1,2]", "o");
    const changedApi = anchor + table("for", "[1,2]", "o");
    expect(errors(scan(before, changedApi))).toEqual([]);
    const tagged = `test.each\`\nvalue\n\${1}\n\${2}\n\`('case $value',()=>{${two}});`;
    expect(
      errors(scan(anchor + literal("case 1", two) + literal("case 2", two), anchor + tagged)),
    ).toEqual([]);
    const objects = (rows: string) => `test.each(${rows})('case %o',v=>{${two}});`;
    const objectsBefore = anchor + objects("[{value:1},{value:2}]");
    const objectMoved = anchor + objects("[{value:1}]") + literal("case { value: 2 }", two);
    expect(errors(scan(objectsBefore, objectMoved))).toEqual([]);
  });

  it("does not conflate unresolved rows with distinct literal values", () => {
    const objects = (value: string, body: string) =>
      `test.each([{value:${value}}])('case %o',v=>{${body}});`;
    for (const [before, after] of [
      ["-0", "0"],
      ["1e999", "null"],
    ] as const) {
      const findings = scan(anchor + objects(before, two), anchor + objects(after, one));
      expect(errors(findings)).toEqual([]);
      expect(findings).toContain("weakening_unverified:warning");
    }
  });

  it("pairs cross-file row moves one-to-one by callback", () => {
    const objects = (rows: string) => `test.each(${rows})('case %o',v=>{${two}});`;
    const moved = literal("case { value: 2 }", two);
    const result = (before: string) =>
      analyzeJsTests([
        {
          path: "old.test.mjs",
          base: anchor + objects(before),
          head: anchor + objects("[{value:1}]"),
        },
        { path: "new.test.mjs", base: null, head: moved },
      ]).map(({ rule, severity }) => `${rule}:${severity}`);
    expect(errors(result("[{value:1},{value:2}]"))).toEqual([]);
    expect(errors(result("[{value:1},{value:2},{value:3}]"))).toContain("test_deleted:error");
  });

  it.each(["duplicate", "row loss", "skip rows", "assertion loss", "row move", "tagged move"])(
    "checks %s in live and fixed-head repositories",
    (scenario) => {
      const repo = createRepo();
      try {
        let before: string;
        let after: string;
        if (scenario === "duplicate") {
          before = anchor + literal("same", two);
          after = anchor + literal("same", one) + literal("same", two);
        } else if (scenario === "tagged move") {
          before = anchor + literal("case 1", two) + literal("case 2", two);
          after = `${anchor}test.each\`\nvalue\n\${1}\n\${2}\n\`('case $value',()=>{${two}});`;
        } else {
          before = anchor + table("each", "[1,2]", "o");
          after =
            scenario === "row loss"
              ? anchor + table("each", "[1]", "o")
              : scenario === "skip rows"
                ? anchor + table("each", "[3,4]", "o", two, true)
                : scenario === "assertion loss"
                  ? anchor + table("each", "[[1],[2]]", "o", one)
                  : anchor + table("each", "[1]", "o") + literal("case 2", two);
        }
        repo.write("case.test.mjs", before);
        const base = repo.commit("base");
        repo.write("case.test.mjs", after);
        repo.commit("head");
        for (const head of [undefined, "HEAD"]) {
          const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
          if (["row loss", "skip rows", "assertion loss"].includes(scenario))
            expect(verdict.status).toBe("fail");
          else expect(verdict.status).not.toBe("fail");
        }
      } finally {
        repo.cleanup();
      }
    },
  );
});
