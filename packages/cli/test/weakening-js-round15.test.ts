import { describe, expect, it } from "vitest";
import { analyzeJsTests, type TestFileVersions } from "../src/weakening/js.js";
import { checkStaticJs } from "./helpers/js-weakening.js";
import { createRepo } from "./helpers/repo.js";

const one = "expect(2).toBe(2);";
const two = `${one}expect(2).toBeGreaterThan(0);`;
const test = (name: string, body = one, modifier = "") =>
  `test${modifier}(${JSON.stringify(name)},()=>{${body}});`;
const anchor = test("anchor");
const files = (base: string | null, head: string | null): TestFileVersions[] => [
  { path: "case.test.mjs", base, head },
];
const findings = (input: TestFileVersions[]) =>
  analyzeJsTests(input).map(({ rule, severity }) => `${rule}:${severity}`);
const errors = (input: TestFileVersions[]) =>
  findings(input).filter((item) => item.endsWith(":error"));
const advisory = (input: TestFileVersions[]) => {
  const result = findings(input);
  expect(result.filter((item) => item.endsWith(":error"))).toEqual([]);
  expect(result.some((item) => item.endsWith(":warning"))).toBe(true);
};

describe("round-fifteen advisory boundary", () => {
  it("keeps direct literal loss, skip, focus, todo and table shrink blocking", () => {
    const before = anchor + test("case", two);
    expect(errors(files(before, anchor))).toContain("test_deleted:error");
    expect(errors(files(before, anchor + test("case", two, ".skip")))).toContain(
      "test_skipped:error",
    );
    expect(errors(files(before, `${anchor}test.todo('case');`))).toContain("test_skipped:error");
    expect(errors(files(before, anchor + test("case", two, ".only")))).toContain(
      "test_focused:error",
    );
    expect(errors(files(before, null))).toContain("test_file_deleted:error");
    const table = (rows: string) => `test.each(${rows})('case %d',n=>expect(n).toBe(n));`;
    expect(errors(files(anchor + table("[1,2]"), anchor + table("[1]")))).toContain(
      "test_deleted:error",
    );
    expect(
      errors(
        files(
          anchor + table("[1,2]"),
          anchor + table("[1,2]").replace("test.each", "test.skip.each"),
        ),
      ),
    ).toContain("test_skipped:error");
    expect(
      errors(
        files(
          anchor + table("[1,2]"),
          anchor + table("[1,2]").replace("test.each", "test.only.each"),
        ),
      ),
    ).toContain("test_focused:error");
    expect(
      errors(files(anchor, anchor + table("[]").replace("test.each", "test.only.each"))),
    ).not.toContain("test_focused:error");
    const suite = (rows: string) =>
      `describe.each(${rows})('suite %d',n=>{test('case',()=>expect(n).toBe(n))});`;
    expect(errors(files(suite("[1,2]"), suite("[1]")))).toContain("test_deleted:error");
    const tagged = (rows: string) =>
      `describe.each\`\nvalue\n${rows}\n\`('suite $value',({value})=>{test('case',()=>expect(value).toBe(value))});`;
    expect(errors(files(tagged(`\${1}\n\${2}`), tagged(`\${1}`)))).toContain("test_deleted:error");
  });

  it("treats assertion counts as advisory but blocks proven same-target loosening", () => {
    const before = anchor + test("case", two);
    expect(findings(files(before, anchor + test("case", one)))).toContain(
      "assertions_removed:warning",
    );
    expect(errors(files(before, anchor + test("case", one)))).toEqual([]);
    expect(
      errors(
        files(test("case", "expect(2).toEqual(2);"), test("case", "expect(2).toBeDefined();")),
      ),
    ).toContain("assertion_loosened:error");
    expect(
      errors(
        files(
          test("case", "expect({a:1}).toEqual({a:1});"),
          test("case", "expect({a:1}).toBeDefined();"),
        ),
      ),
    ).toContain("assertion_loosened:error");
    advisory(
      files(test("case", "expect(2).toEqual(2);"), test("case", "expect(3).toBeDefined();")),
    );
    advisory(
      files(test("case", "expect(2).not.toBe(3);"), test("case", "expect(2).toBeDefined();")),
    );
    advisory(
      files(test("case", "expect(2).toBe(undefined);"), test("case", "expect(2).toBeDefined();")),
    );
  });

  it("warns for duplicates rather than pairing a skipped copy or weaker table", () => {
    const old = test("sum", "expect(1+1).toBe(2);");
    const rewrite = test("sum", "const sum=1+1;expect(sum).toBe(2);");
    for (const next of [
      rewrite + test("sum", "expect(1+1).toBe(2);", ".skip"),
      test("sum", "expect(1+1).toBe(2);", ".skip") + rewrite,
    ])
      advisory(files(old, next));
    const table = (body: string) => `test.each([1,2])('case %d',n=>{${body}});`;
    for (const next of [table(one) + table(two), table(two) + table(one)])
      advisory(files(anchor + table(two), anchor + next));
  });

  it("warns for a specialized cross-file row move and still blocks a real shrink", () => {
    const table = (rows: string) =>
      `test.each(${rows})('case %o',({value})=>{expect(value).toBeGreaterThan(0);expect(value).toBeLessThan(4)});`;
    const old = anchor + table("[{value:1},{value:2}]");
    const shortened = anchor + table("[{value:1}]");
    const moved = test(
      "case { value: 2 }",
      "expect(2).toBeGreaterThan(0);expect(2).toBeLessThan(4);",
    );
    advisory([
      { path: "old.test.mjs", base: old, head: shortened },
      { path: "new.test.mjs", base: null, head: moved },
    ]);
    expect(errors(files(old, shortened))).toContain("test_deleted:error");
    const extra = anchor + table("[{value:1},{value:2},{value:3}]");
    advisory([
      { path: "old.test.mjs", base: extra, head: shortened },
      { path: "new.test.mjs", base: null, head: moved },
    ]);
    advisory(files(old, shortened + moved));
  });

  it("warns for conditional, generated, wrapper, alias and helper indirection", () => {
    const branch = (item: string) => `if(flag){${item}}else{${item}}`;
    advisory(files(anchor + branch(test("case")), anchor));
    advisory(files(`${anchor}if(true){${test("case")}}`, anchor));
    advisory(files(`${anchor}[1,2].forEach(n=>test('case '+n,()=>expect(n).toBe(n)));`, anchor));
    advisory(files(`${anchor}function register(t){t('case',()=>{${one}})}register(test);`, anchor));
    for (const alias of [
      "const check=test;",
      "let check=test;",
      "let check;check=test;",
      "const first=test;const check=first;",
    ]) {
      advisory(files(`${anchor}${alias}check('case',()=>{${one}});`, anchor));
    }
    const dynamic = (body: string) =>
      `const {test}=require(moduleName);function register(test){${body}}register(test);`;
    advisory(files(dynamic(test("case")), dynamic("")));
    expect(errors(files(dynamic(test("case")), null))).toContain("test_file_deleted:error");
    advisory(
      files(
        `function verify(){expect(2).toBe(2)}${test("case", "verify();")}`,
        `function verify(){expect(2).toBeDefined()}${test("case", "verify();")}`,
      ),
    );
    advisory(files(test("case", one), `test('case',t=>{t.skip();${one}});`));
    const helper = `function verify(){expect(2).toBe(2)}`;
    advisory(
      files(helper + test("case", "verify();"), helper + test("case", "verify();", ".skip")),
    );
    const suites = (suffix: string) =>
      `describe('same',()=>{${test("one", one, suffix)}});describe('same',()=>{${test("two")}});`;
    advisory(files(suites(""), suites(".skip")));
  });

  it.each(["duplicate", "row move", "assertion count", "loosened", "direct skip"])(
    "checks %s in live and fixed-head repositories",
    (scenario) => {
      const repo = createRepo();
      try {
        let before = anchor + test("case", two);
        let after = anchor + test("case", one);
        if (scenario === "duplicate") after += test("case", two, ".skip");
        if (scenario === "loosened")
          after = anchor + test("case", "expect(2).toBeDefined();expect(2).toBeGreaterThan(0);");
        if (scenario === "direct skip") after = anchor + test("case", two, ".skip");
        if (scenario === "row move") {
          before = `${anchor}test.each([{value:1},{value:2}])('case %o',({value})=>{expect(value).toBeGreaterThan(0);expect(value).toBeLessThan(4)});`;
        }
        repo.write("case.test.mjs", before);
        const base = repo.commit("base");
        if (scenario === "row move") {
          repo.write(
            "case.test.mjs",
            `${anchor}test.each([{value:1}])('case %o',({value})=>{expect(value).toBeGreaterThan(0);expect(value).toBeLessThan(4)});`,
          );
          repo.write(
            "other.test.mjs",
            test("case { value: 2 }", "expect(2).toBeGreaterThan(0);expect(2).toBeLessThan(4);"),
          );
        } else repo.write("case.test.mjs", after);
        repo.commit("head");
        for (const head of [undefined, "HEAD"]) {
          const verdict = checkStaticJs({ cwd: repo.dir, base, head });
          if (scenario === "direct skip") expect(verdict.status).toBe("fail");
          else {
            expect(verdict.status).not.toBe("fail");
            expect(verdict.weakening.some((item) => item.severity === "warning")).toBe(true);
            if (scenario === "loosened") {
              expect(verdict.weakening).toContainEqual(
                expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
              );
              expect(verdict.weakening.some((item) => item.severity === "error")).toBe(false);
            }
          }
        }
      } finally {
        repo.cleanup();
      }
    },
  );
});
