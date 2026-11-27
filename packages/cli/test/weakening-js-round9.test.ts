import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const rules = (findings: ReturnType<typeof analyzeJsTests>) =>
  findings.map(({ rule, severity }) => ({ rule, severity }));
const warning = { rule: "weakening_unverified", severity: "warning" };
const deletion = { rule: "test_deleted", severity: "error" };
const fileDeletion = { rule: "test_file_deleted", severity: "error" };
const possibleFileDeletion = { rule: "test_file_deleted", severity: "warning" };
const table = (rows: number[]) =>
  `for(const n of ${JSON.stringify(rows)})test('case '+n,()=>{expect.assertions(1);expect(n).toBe(n)});`;
const literal = (n: number) =>
  `test('case ${n}',()=>{expect.assertions(1);expect(${n}).toBe(${n})});`;

describe("round-nine weakening regressions", () => {
  it("pairs a removed literal with a new generated title but not an unchanged row", () => {
    const removed = { path: "old.test.js", base: literal(2), head: null };
    const unchanged = { path: "table.test.js", base: table([1]), head: `${table([1])}// keep` };
    const moved = { ...unchanged, head: table([1, 2]) };
    expect(rules(analyzeJsTests([removed, unchanged]))).toContainEqual(fileDeletion);
    const findings = analyzeJsTests([removed, moved]);
    expect(rules(findings)).toContainEqual(warning);
    expect(findings.some((finding) => finding.severity === "error")).toBe(false);

    const unrelated = { ...removed, base: literal(9) };
    const existing = { ...removed, base: literal(1) };
    const duplicate = { path: "old.test.js", base: literal(2) + literal(2), head: null };
    for (const old of [unrelated, existing, duplicate]) {
      const uncertain = analyzeJsTests([old, moved]);
      expect(rules(uncertain)).toContainEqual(possibleFileDeletion);
      expect(rules(uncertain)).toContainEqual(warning);
      expect(uncertain.some((finding) => finding.severity === "error")).toBe(false);
    }
  });

  it("compares const-backed generator inputs as well as inline arrays", () => {
    const source = (rows: number[]) =>
      `const rows=${JSON.stringify(rows)};for(const n of rows)test('case '+n,()=>expect(n).toBe(n));`;
    const removed = { path: "old.test.js", base: literal(2), head: null };
    const loop = { path: "table.test.js", base: source([1]), head: source([1, 2]) };
    const moved = analyzeJsTests([removed, loop]);
    expect(rules(moved)).toContainEqual(warning);
    expect(moved.some((finding) => finding.severity === "error")).toBe(false);
    const same = analyzeJsTests([
      { path: "table.test.js", base: literal(2) + source([1]), head: `${source([1])} // comment` },
    ]);
    expect(rules(same)).toContainEqual(deletion);
  });

  it("matches added object-table titles without absorbing unchanged rows", () => {
    const source = (names: string[]) =>
      `for(const c of ${JSON.stringify(names.map((name) => ({ name })))})test(c.name,()=>expect(c.name).toBeTruthy());`;
    const loop = {
      path: "table.test.js",
      base: source(["case 1"]),
      head: source(["case 1", "case 2"]),
    };
    const moved = analyzeJsTests([{ path: "old.test.js", base: literal(2), head: null }, loop]);
    expect(rules(moved)).toContainEqual(warning);
    expect(moved.some((finding) => finding.severity === "error")).toBe(false);
    const existing = analyzeJsTests([{ path: "old.test.js", base: literal(1), head: null }, loop]);
    expect(rules(existing)).toContainEqual(possibleFileDeletion);
    expect(rules(existing)).toContainEqual(warning);
    expect(existing.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("does not match a removed literal to a skipped generated registration", () => {
    const removed = { path: "old.test.js", base: literal(2), head: null };
    for (const head of [
      table([1, 2]).replace("test(", "test.skip("),
      table([1, 2])
        .replace("test(", "test.skip(")
        .replace("'case '+n,", "'case '+n,{timeout:1000},"),
      table([1, 2]).replace("'case '+n,", "'case '+n,{skip:true},"),
      table([1, 2]).replace("'case '+n,", "'case '+n,{todo:true},"),
      `describe.skip('group',()=>{${table([1, 2])}});`,
      table([1, 2]).replace("()=>{expect.assertions(1)", "(ctx)=>{ctx.skip();expect.assertions(1)"),
    ]) {
      expect(
        rules(analyzeJsTests([removed, { path: "table.test.js", base: table([1]), head }])),
      ).toContainEqual(fileDeletion);
    }
    const overridden = table([1, 2])
      .replace("test(", "test.skip(")
      .replace("'case '+n,", "'case '+n,{skip:false},");
    const findings = analyzeJsTests([
      removed,
      { path: "table.test.js", base: table([1]), head: overridden },
    ]);
    expect(rules(findings)).toContainEqual(warning);
    expect(findings.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("recognizes changed imported table bindings as uncertain replacements", () => {
    const source = (module: string) =>
      `import {rows} from './${module}.js';for(const n of rows)test('row',()=>expect(n).toBe(n));`;
    const lost = "test('row',()=>expect(1).toBe(1));";
    const findings = analyzeJsTests([
      { path: "table.test.js", base: lost + source("before"), head: source("after") },
    ]);
    expect(rules(findings)).toContainEqual(warning);
    expect(findings.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("reports a literal deletion beside an unchanged generator in the same file", () => {
    const lost = "test('lost',()=>expect(1).toBe(1));";
    const same = analyzeJsTests([
      { path: "table.test.js", base: lost + table([1]), head: table([1]) },
    ]);
    expect(rules(same)).toContainEqual(deletion);
    expect(rules(same)).toContainEqual(warning);
    const moved = analyzeJsTests([
      { path: "table.test.js", base: literal(2) + table([1]), head: table([1, 2]) },
    ]);
    expect(rules(moved)).toContainEqual(warning);
    expect(moved.some((finding) => finding.severity === "error")).toBe(false);
  });

  it.each(["cross-file move", "same-file loss", "unrelated comment"])(
    "checks %s in live and fixed-head repositories",
    (scenario) => {
      const repo = createRepo();
      try {
        if (scenario === "same-file loss") repo.write("table.test.js", literal(2) + table([1]));
        else {
          repo.write("old.test.js", literal(2));
          repo.write("table.test.js", table([1]));
        }
        const base = repo.commit("base");
        if (scenario === "same-file loss") repo.write("table.test.js", table([1]));
        else {
          repo.remove("old.test.js");
          repo.write(
            "table.test.js",
            scenario === "cross-file move" ? table([1, 2]) : `${table([1])}// keep`,
          );
        }
        repo.commit("head");
        for (const head of [undefined, "HEAD"]) {
          const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
          expect(rules(verdict.weakening)).toContainEqual(warning);
          if (scenario === "cross-file move") {
            expect(verdict.status).toBe("pass");
            expect(verdict.weakening.some((finding) => finding.severity === "error")).toBe(false);
          } else {
            expect(verdict.status).toBe("fail");
            expect(rules(verdict.weakening)).toContainEqual(
              scenario === "same-file loss" ? deletion : fileDeletion,
            );
          }
        }
      } finally {
        repo.cleanup();
      }
    },
  );

  it("follows a one-hop const helper alias passed to a Promise", () => {
    const helper = (source: string) =>
      `import {verify,expected} from './${source}.mjs';import {afterEach,expect,test} from 'vitest';afterEach(()=>expect.assertions(expected));test('x',async()=>{const cb=verify;await Promise.resolve(2).then(cb);expect(2).toBe(2)});`;
    const lookup = (_from: string, specifier: string) => ({
      path: specifier,
      source:
        specifier === "./checks.mjs"
          ? "import {expect} from 'vitest';export const verify=n=>expect(n).toBe(2);export const expected=2;"
          : "export const verify=n=>n;export const expected=1;",
    });
    const before = helper("checks");
    const after = helper("values");
    expect(
      rules(analyzeJsTests([{ path: "alias.test.mjs", base: before, head: after }], lookup)),
    ).toContainEqual(warning);
    expect(
      rules(
        analyzeJsTests(
          [{ path: "alias.test.mjs", base: before, head: `${before} // comment` }],
          lookup,
        ),
      ),
    ).toEqual([]);
    const shadowed = (source: string) =>
      `import {verify} from './${source}.mjs';test('x',async({verify})=>{const cb=verify;await Promise.resolve(2).then(cb);expect(2).toBe(2)});`;
    expect(
      rules(
        analyzeJsTests(
          [{ path: "alias.test.mjs", base: shadowed("checks"), head: shadowed("values") }],
          lookup,
        ),
      ),
    ).toEqual([]);
    const topLevel = (source: string) =>
      `import {verify} from './${source}.mjs';const cb=verify;test('x',async()=>{await Promise.resolve(2).then(cb);expect(2).toBe(2)});`;
    expect(
      rules(
        analyzeJsTests(
          [{ path: "alias.test.mjs", base: topLevel("checks"), head: topLevel("values") }],
          lookup,
        ),
      ),
    ).toContainEqual(warning);
  });

  it("checks a const callback alias in live and fixed-head repositories", () => {
    const repo = createRepo();
    try {
      repo.write(
        "checks.mjs",
        "import {expect} from 'vitest';export const verify=n=>expect(n).toBe(2);export const expected=2;",
      );
      repo.write("values.mjs", "export const verify=n=>n;export const expected=1;");
      const helper = (source: string) =>
        `import {verify,expected} from './${source}.mjs';import {afterEach,expect,test} from 'vitest';afterEach(()=>expect.assertions(expected));test('x',async()=>{const cb=verify;await Promise.resolve(2).then(cb);expect(2).toBe(2)});`;
      repo.write("alias.test.mjs", helper("checks"));
      const base = repo.commit("base");
      repo.write("alias.test.mjs", helper("values"));
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(rules(verdict.weakening)).toContainEqual(warning);
        expect(verdict.weakening.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("resolves same-named const aliases independently in separate tests", () => {
    const source = (module: string) =>
      `import {verify} from './${module}.mjs';${["a", "b"].map((name) => `test('${name}',async()=>{const cb=verify;await Promise.resolve(2).then(cb);expect(2).toBe(2)});`).join("")}`;
    const lookup = (_from: string, specifier: string) => ({
      path: specifier,
      source: "export const verify=n=>n;",
    });
    const findings = analyzeJsTests(
      [{ path: "alias.test.mjs", base: source("before"), head: source("after") }],
      lookup,
    );
    expect(findings.filter((finding) => finding.rule === "weakening_unverified")).toHaveLength(2);
  });
});
