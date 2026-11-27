import { describe, expect, it } from "vitest";
import { analyzeJsTests } from "../src/weakening/js.js";
import { checkStaticJs } from "./helpers/js-weakening.js";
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
const expectAdvisory = (findings: string[], rule: string) => {
  expect(errors(findings)).toEqual([]);
  expect(findings).toContain(rule);
};

describe("round-fourteen weakening regressions", () => {
  it("detects known literal row and assertion losses for unsupported formats", () => {
    for (const api of ["each", "for"]) {
      const before = anchor + table(api, "[1,2]", "o");
      const skipped = anchor + table(api, "[3,4]", "o", two, true);
      expect(errors(scan(before, skipped))).toContain("test_deleted:error");
      expectAdvisory(
        scan(before, anchor + table(api, "[3,4]", "o")),
        "weakening_unverified:warning",
      );
      expect(errors(scan(before, anchor + table(api, "[1]", "o")))).toContain("test_deleted:error");
    }
    const before = anchor + table("each", "[1,2]", "o");
    const after = anchor + table("each", "[[1],[2]]", "o", one);
    expectAdvisory(scan(before, after), "assertions_removed:warning");
    const objects = (rows: string, body = two, skip = false) =>
      `test${skip ? ".skip" : ""}.each(${rows})('case %o',v=>{${body}});`;
    const objectsBefore = anchor + objects("[{value:1},{value:2}]");
    expect(
      errors(scan(objectsBefore, anchor + objects("[{value:3},{value:4}]", two, true))),
    ).toContain("test_deleted:error");
    const tagged = `test.each\`\nvalue\n\${1}\n\${2}\n\`('case %o',v=>{${two}});`;
    expectAdvisory(
      scan(anchor + tagged, anchor + objects("[{value:1},{value:2}]", one)),
      "assertions_removed:warning",
    );
  });

  it("reserves identical bodies before pairing duplicate titles in order", () => {
    const before = anchor + literal("same", two);
    expectAdvisory(
      scan(before, anchor + literal("same", one) + literal("same", two)),
      "weakening_unverified:warning",
    );
    expectAdvisory(scan(before, before + literal("same", one)), "weakening_unverified:warning");
    const twoDuplicates = anchor + literal("same", two) + literal("same", one);
    expectAdvisory(
      scan(twoDuplicates, anchor + literal("same", one) + literal("same", two)),
      "weakening_unverified:warning",
    );
    expectAdvisory(scan(before, anchor + literal("same", one)), "assertions_removed:warning");
    const tagged = `test.each([1,2])('same',()=>{${one}});`;
    expectAdvisory(
      scan(before, anchor + tagged + literal("same", two)),
      "weakening_unverified:warning",
    );
  });

  it("recognizes a literal row moved to or from a standalone test", () => {
    for (const api of ["each", "for"]) {
      for (const format of ["d", "o"]) {
        const before = anchor + table(api, "[1,2]", format);
        const moved = anchor + table(api, "[1]", format) + literal("case 2", two);
        expectAdvisory(scan(before, moved), "weakening_unverified:warning");
        expect(errors(scan(before, anchor + table(api, "[1]", format)))).toContain(
          "test_deleted:error",
        );
      }
    }
    const before = anchor + table("each", "[1,2]", "o");
    const changedApi = anchor + table("for", "[1,2]", "o");
    expectAdvisory(scan(before, changedApi), "weakening_unverified:warning");
    const tagged = `test.each\`\nvalue\n\${1}\n\${2}\n\`('case $value',()=>{${two}});`;
    expectAdvisory(
      scan(anchor + literal("case 1", two) + literal("case 2", two), anchor + tagged),
      "weakening_unverified:warning",
    );
    const objects = (rows: string) => `test.each(${rows})('case %o',v=>{${two}});`;
    const objectsBefore = anchor + objects("[{value:1},{value:2}]");
    const objectMoved = anchor + objects("[{value:1}]") + literal("case { value: 2 }", two);
    expectAdvisory(scan(objectsBefore, objectMoved), "weakening_unverified:warning");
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
    expectAdvisory(result("[{value:1},{value:2}]"), "weakening_unverified:warning");
    expectAdvisory(result("[{value:1},{value:2},{value:3}]"), "test_deleted:warning");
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
          const verdict = checkStaticJs({ cwd: repo.dir, base, head });
          const findings = verdict.weakening.map(({ rule, severity }) => `${rule}:${severity}`);
          if (["row loss", "skip rows"].includes(scenario)) {
            expect(verdict.status).toBe("fail");
            expect(findings).toContain("test_deleted:error");
          } else {
            expect(verdict.status).toBe("pass");
            expect(errors(findings)).toEqual([]);
            expect(findings).toContain(
              scenario === "assertion loss"
                ? "assertions_removed:warning"
                : "weakening_unverified:warning",
            );
          }
        }
      } finally {
        repo.cleanup();
      }
    },
  );
});
