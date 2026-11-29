import { describe, expect, it } from "vitest";
import { analyzeJsTests } from "../src/weakening/js.js";
import { checkStaticJs } from "./helpers/js-weakening.js";
import { createRepo } from "./helpers/repo.js";

const rules = (findings: ReturnType<typeof analyzeJsTests>) =>
  findings.map(({ rule, severity }) => `${rule}:${severity}`);
const table = (rows: number[], api = "test") =>
  `for(const n of ${JSON.stringify(rows)})${api}('case '+n,()=>{expect.assertions(1);expect(n).toBe(n)});`;
const each = (rows: number[]) =>
  `${JSON.stringify(rows)}.forEach(n=>test('case '+n,()=>{expect.assertions(1);expect(n).toBe(n)}));`;
const literal = (n: number) =>
  `test('case ${n}',()=>{expect.assertions(1);expect(${n}).toBe(${n})});`;
const row = "test('row',()=>expect(1).toBe(1));";
const anchor = "test('anchor',()=>expect(1).toBe(1));";
const destination = (rows: string) => `${anchor}${rows}.forEach(()=>{${row}});`;
const helper = (source: string, declaration = "import * as checks from") =>
  `${declaration} './${source}.mjs';test('case',async()=>{const cb=checks.verify;await Promise.resolve(2).then(cb);expect(2).toBe(2)});`;
const lookup = (_from: string, specifier: string) => ({
  path: specifier,
  source: "export const verify=n=>n;export default {verify};",
});
const expectGeneratedSkips = (findings: string[], count: number) => {
  expect(findings.reduce((total, rule) => total + Number(rule === "test_skipped:warning"), 0)).toBe(
    count,
  );
  expect(findings).toContain("weakening_unverified:warning");
  expect(findings.some((rule) => rule.endsWith(":error"))).toBe(false);
};

describe("round-ten weakening regressions", () => {
  it("counts literal forEach registrations and preserves genuine moves", () => {
    const removed = (count: number) => ({
      path: "old.test.mjs",
      base: row.repeat(count),
      head: null,
    });
    const dest = (rows: string) => ({
      path: "table.test.mjs",
      base: anchor,
      head: destination(rows),
    });
    for (const [count, rows] of [
      [1, "[]"],
      [2, "[2]"],
      [2, "[,2]"],
    ] as const) {
      const findings = analyzeJsTests([removed(count), dest(rows)]);
      expect(rules(findings)).toContain(
        count === 1 ? "test_file_deleted:error" : "test_file_deleted:warning",
      );
      if (count !== 1) {
        expect(rules(findings)).toContain("weakening_unverified:warning");
        expect(findings.some((finding) => finding.severity === "error")).toBe(false);
      }
    }
    for (const [count, rows] of [
      [1, "[2]"],
      [2, "[1,2]"],
      [1, "[unknown]"],
    ] as const) {
      const findings = analyzeJsTests([removed(count), dest(rows)]);
      expect(rules(findings)).toContain("weakening_unverified:warning");
      expect(findings.some((finding) => finding.severity === "error")).toBe(false);
    }
    const moved = analyzeJsTests([
      { path: "old.test.mjs", base: literal(2), head: null },
      { path: "table.test.mjs", base: each([1]), head: each([1, 2]) },
    ]);
    expect(rules(moved)).toContain("weakening_unverified:warning");
    expect(moved.some((finding) => finding.severity === "error")).toBe(false);
    const unchanged = analyzeJsTests([
      { path: "old.test.mjs", base: literal(1), head: null },
      { path: "table.test.mjs", base: each([1]), head: each([1, 2]) },
    ]);
    expect(rules(unchanged)).toContain("test_file_deleted:warning");
    expect(rules(unchanged)).toContain("weakening_unverified:warning");
    expect(unchanged.some((finding) => finding.severity === "error")).toBe(false);
    const unknownTitle = (rows: string) =>
      `${anchor}${rows}.forEach(n=>test(name(n),()=>expect(n).toBe(n)));`;
    const bounded = analyzeJsTests([
      { path: "table.test.mjs", base: `${anchor}${row}${row}`, head: unknownTitle("[1]") },
    ]);
    expect(rules(bounded)).toContain("test_deleted:warning");
    expect(rules(bounded)).toContain("weakening_unverified:warning");
    expect(bounded.some((finding) => finding.severity === "error")).toBe(false);
    const constantTable = (rows: number[]) =>
      `const rows=${JSON.stringify(rows)};rows.forEach(n=>test('case '+n,()=>expect(n).toBe(n)));`;
    const movedToConstant = analyzeJsTests([
      { path: "old.test.mjs", base: literal(2), head: null },
      { path: "table.test.mjs", base: constantTable([1]), head: constantTable([1, 2]) },
    ]);
    expect(rules(movedToConstant)).toContain("weakening_unverified:warning");
    expect(movedToConstant.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("reports each existing generated row made unconditionally skipped", () => {
    const base = table([1, 2]);
    const variants = [
      table([1, 2], "test.skip"),
      table([1, 2]).replace("'case '+n,", "'case '+n,{skip:true},"),
      table([1, 2], "test.skipIf(true)"),
      table([1, 2]).replace("()=>{expect", "(ctx)=>{ctx.skip();expect"),
    ];
    for (const head of variants) {
      const findings = analyzeJsTests([{ path: "table.test.mjs", base, head }]);
      expectGeneratedSkips(rules(findings), 2);
    }
    const suite = (api: string) => `${api}('group',()=>{${base}});`;
    const parent = analyzeJsTests([
      { path: "table.test.mjs", base: suite("describe"), head: suite("describe.skip") },
    ]);
    expectGeneratedSkips(rules(parent), 2);
    const forEachSkipped = analyzeJsTests([
      {
        path: "table.test.mjs",
        base: each([1, 2]),
        head: each([1, 2]).replace("test(", "test.skip("),
      },
    ]);
    expectGeneratedSkips(rules(forEachSkipped), 2);
  });

  it("compares generated skip transitions by title and multiplicity", () => {
    const fixed = (rows: number[], api = "test") =>
      `for(const n of ${JSON.stringify(rows)})${api}('row',()=>expect(n).toBe(n));`;
    const check = (base: string, head: string) =>
      rules(analyzeJsTests([{ path: "table.test.mjs", base, head }]));
    expectGeneratedSkips(check(fixed([1, 2]), fixed([1, 2], "test.skip")), 2);
    expectGeneratedSkips(check(fixed([1], "test.skip"), fixed([1, 2], "test.skip")), 0);
    expectGeneratedSkips(check(fixed([1]), fixed([1, 2], "test.skip")), 1);
    expectGeneratedSkips(check(fixed([1, 2]), fixed([1, 2], "test.skipIf(flag)")), 0);
    expectGeneratedSkips(check(fixed([1, 2]), fixed([1, 2], "test.skipIf(false)")), 0);
    expectGeneratedSkips(
      check(fixed([1, 2]), fixed([1, 2], "test.skip").replace("'row',", "'row',{skip:false},")),
      0,
    );
    expectGeneratedSkips(check(table([1, 2]), table([2, 3], "test.skip")), 1);
  });

  it("follows namespace and default-object member aliases without leaking lexical bindings", () => {
    for (const declaration of ["import * as checks from", "import checks from"]) {
      const before = helper("checks", declaration);
      const after = helper("values", declaration);
      expect(
        rules(analyzeJsTests([{ path: "alias.test.mjs", base: before, head: after }], lookup)),
      ).toContain("weakening_unverified:warning");
      expect(
        rules(
          analyzeJsTests(
            [{ path: "alias.test.mjs", base: before, head: `${before}// keep` }],
            lookup,
          ),
        ),
      ).toEqual([]);
    }
    const multiple = (source: string) =>
      `import * as checks from './${source}.mjs';${["a", "b"].map((name) => `test('${name}',async()=>{const cb=checks.verify;await Promise.resolve(2).then(cb);expect(2).toBe(2)});`).join("")}`;
    const warnings = analyzeJsTests(
      [{ path: "alias.test.mjs", base: multiple("checks"), head: multiple("values") }],
      lookup,
    );
    expect(rules(warnings).filter((rule) => rule === "weakening_unverified:warning")).toHaveLength(
      2,
    );
    const shadowed = (source: string) =>
      `import * as checks from './${source}.mjs';test('case',async(checks)=>{const cb=checks.verify;await Promise.resolve(2).then(cb);expect(2).toBe(2)});`;
    expect(
      rules(
        analyzeJsTests(
          [{ path: "alias.test.mjs", base: shadowed("checks"), head: shadowed("values") }],
          lookup,
        ),
      ),
    ).toEqual([]);
    const before = helper("checks");
    const otherMember = before.replace("checks.verify", "checks.other");
    expect(
      rules(analyzeJsTests([{ path: "alias.test.mjs", base: before, head: otherMember }], lookup)),
    ).toContain("weakening_unverified:warning");
    const topLevel = (source: string) =>
      `import * as checks from './${source}.mjs';const cb=checks.verify;test('case',async()=>{await Promise.resolve(2).then(cb);expect(2).toBe(2)});`;
    expect(
      rules(
        analyzeJsTests(
          [{ path: "alias.test.mjs", base: topLevel("checks"), head: topLevel("values") }],
          lookup,
        ),
      ),
    ).toContain("weakening_unverified:warning");
  });

  it.each(["move", "zero", "one", "skip", "alias"])(
    "checks %s in live and fixed-head repositories",
    (scenario) => {
      const repo = createRepo();
      try {
        if (scenario === "move") {
          repo.write("old.test.mjs", literal(2));
          repo.write("table.test.mjs", each([1]));
        } else if (scenario === "zero" || scenario === "one") {
          repo.write("old.test.mjs", row.repeat(scenario === "zero" ? 1 : 2));
          repo.write("table.test.mjs", anchor);
        } else if (scenario === "skip") repo.write("table.test.mjs", table([1, 2]));
        else {
          repo.write("checks.mjs", "export const verify=n=>n;");
          repo.write("values.mjs", "export const verify=n=>n;");
          repo.write("alias.test.mjs", helper("checks"));
        }
        const base = repo.commit("base");
        if (scenario === "move" || scenario === "zero" || scenario === "one") {
          repo.remove("old.test.mjs");
          repo.write(
            "table.test.mjs",
            scenario === "move" ? each([1, 2]) : destination(scenario === "zero" ? "[]" : "[1]"),
          );
        } else if (scenario === "skip") repo.write("table.test.mjs", table([1, 2], "test.skip"));
        else repo.write("alias.test.mjs", helper("values"));
        repo.commit("head");
        for (const head of [undefined, "HEAD"]) {
          const verdict = checkStaticJs({ cwd: repo.dir, base, head });
          if (scenario === "zero") {
            expect(verdict.status).toBe("fail");
            expect(rules(verdict.weakening)).toContain("test_file_deleted:error");
          } else {
            expect(verdict.status).toBe("pass");
            expect(rules(verdict.weakening)).toContain("weakening_unverified:warning");
            expect(verdict.weakening.some((finding) => finding.severity === "error")).toBe(false);
            if (scenario === "one")
              expect(rules(verdict.weakening)).toContain("test_file_deleted:warning");
            if (scenario === "skip")
              expect(rules(verdict.weakening)).toContain("test_skipped:warning");
          }
        }
      } finally {
        repo.cleanup();
      }
    },
  );
});
