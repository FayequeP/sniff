import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { buildVerdict } from "../src/verdict.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const rules = (findings: ReturnType<typeof analyzeJsTests>) =>
  findings.map(({ rule, severity }) => ({ rule, severity }));
const check = (weakening: ReturnType<typeof analyzeJsTests>) => ({
  status: buildVerdict({ base: null, head: null, weakening, durationMs: 0 }).status,
  findings: rules(weakening),
});
const warning = { rule: "weakening_unverified", severity: "warning" };
const deletion = { rule: "test_deleted", severity: "warning" };

describe("round-seven weakening regressions", () => {
  it("preserves the kind of a default-exported suite", () => {
    const lookup = (_from: string, specifier: string) =>
      specifier === "./suite.mjs"
        ? { path: specifier, source: "export {describe as default} from 'vitest';" }
        : null;
    const prefix = "import {describe as group,test,expect} from 'vitest';";
    const local = "import group from './suite.mjs';import {test,expect} from 'vitest';";
    const cases =
      "group('g',()=>{test('a',()=>expect(1).toBe(1));test('b',()=>expect(2).toBe(2))});";
    const one = "group('g',()=>{test('a',()=>expect(1).toBe(1))});";
    expect(
      check(
        analyzeJsTests(
          [{ path: "case.test.mjs", base: prefix + cases, head: local + cases }],
          lookup,
        ),
      ),
    ).toEqual({ status: "pass", findings: [warning, warning] });
    expect(
      check(
        analyzeJsTests([{ path: "case.test.mjs", base: local + cases, head: local + one }], lookup),
      ),
    ).toEqual({ status: "pass", findings: [deletion, warning, warning] });
    expect(
      check(
        analyzeJsTests(
          [
            {
              path: "case.test.mjs",
              base: local + cases,
              head: local + cases.replace("group(", "group.skip("),
            },
          ],
          lookup,
        ),
      ),
    ).toEqual({
      status: "pass",
      findings: [{ rule: "test_skipped", severity: "warning" }, warning, warning],
    });
  });

  it.each(["it", "test"])("preserves a default-exported %s test runner", (runner) => {
    const lookup = (_from: string, specifier: string) => ({
      path: specifier,
      source: `export {${runner} as default} from 'vitest';`,
    });
    const direct = `import {${runner} as spec,expect} from 'vitest';`;
    const local = "import spec from './runner.mjs';import {expect} from 'vitest';";
    const cases = "spec('a',()=>expect(1).toBe(1));spec('b',()=>expect(2).toBe(2));";
    const one = "spec('a',()=>expect(1).toBe(1));";
    expect(
      check(
        analyzeJsTests(
          [{ path: "case.test.mjs", base: direct + cases, head: local + cases }],
          lookup,
        ),
      ),
    ).toEqual({ status: "pass", findings: [warning, warning] });
    expect(
      check(
        analyzeJsTests([{ path: "case.test.mjs", base: local + cases, head: local + one }], lookup),
      ),
    ).toEqual({ status: "pass", findings: [deletion, warning, warning] });
  });

  it("does not infer a deleted file from generated registrations moved across files", () => {
    const loop = "for(const n of [1])test('row',()=>expect(n).toBe(1));";
    const anchor = "test('anchor',()=>expect(2).toBe(2));";
    const moved = analyzeJsTests([
      { path: "old.test.mjs", base: loop, head: null },
      { path: "other.test.mjs", base: anchor, head: anchor + loop },
    ]);
    expect(rules(moved)).toContainEqual(warning);
    expect(moved.some((finding) => finding.severity === "error")).toBe(false);

    const literal = "test('row',()=>expect(1).toBe(1));";
    expect(
      rules(
        analyzeJsTests([
          { path: "old.test.mjs", base: literal, head: null },
          { path: "other.test.mjs", base: anchor, head: anchor + literal },
        ]),
      ),
    ).toEqual([]);
    const generated = analyzeJsTests([
      { path: "old.test.mjs", base: literal, head: null },
      { path: "other.test.mjs", base: anchor, head: anchor + loop },
    ]);
    expect(rules(generated)).toContainEqual(warning);
    expect(generated.some((finding) => finding.severity === "error")).toBe(false);
    expect(
      rules(analyzeJsTests([{ path: "old.test.mjs", base: literal, head: null }])),
    ).toContainEqual({ rule: "test_file_deleted", severity: "error" });
  });

  it("warns for an unresolved package-local runner binding", () => {
    const prefix = "import {test} from '#fixtures';import {expect} from 'vitest';";
    const one = "test('a',()=>expect(1).toBe(1));";
    const findings = analyzeJsTests([
      { path: "case.test.mjs", base: prefix + one + one, head: prefix + one },
    ]);
    expect(rules(findings)).toContainEqual(warning);
    expect(findings.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("recognizes namespace and require aliases and warns when they cannot be resolved", () => {
    const lookup = (_from: string, specifier: string) =>
      specifier === "#fixtures"
        ? { path: "fixtures.mjs", source: "export {test} from 'vitest';" }
        : null;
    for (const [prefix, test] of [
      ["import * as fixtures from '#fixtures';", "fixtures.test"],
      ["const {test: spec} = require('#fixtures');", "spec"],
    ]) {
      const first = `${test}('a',()=>expect(1).toBe(1));`;
      const second = `${test}('b',()=>expect(2).toBe(2));`;
      const versions = [
        { path: "case.test.mjs", base: prefix + first + second, head: prefix + first },
      ];
      expect(check(analyzeJsTests(versions, lookup))).toEqual({
        status: "pass",
        findings: [deletion, warning, warning],
      });
      const unresolved = analyzeJsTests(versions);
      expect(rules(unresolved)).toContainEqual(warning);
      expect(unresolved.some((finding) => finding.severity === "error")).toBe(false);
    }
  });

  it.each(["#fixtures", "#runner/fixtures"])(
    "resolves package import %s in both snapshots",
    (specifier) => {
      const repo = createRepo();
      try {
        const packageJson = JSON.stringify({
          type: "module",
          imports: { "#fixtures": "./fixtures.mjs", "#runner/*": "./*.mjs" },
        });
        repo.write("package.json", packageJson);
        repo.write("fixtures.mjs", "export {test} from 'vitest';");
        const prefix = `import {test} from '${specifier}';import {expect} from 'vitest';`;
        const one = "test('a',()=>expect(1).toBe(1));";
        repo.write("case.test.mjs", `${prefix}${one}test('b',()=>expect(2).toBe(2));`);
        const base = repo.commit("base");
        repo.write("case.test.mjs", prefix + one);
        repo.commit("head");
        for (const head of [undefined, "HEAD"]) {
          const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
          expect(verdict.status).toBe("pass");
          expect(rules(verdict.weakening)).toEqual([deletion, warning, warning]);
        }
        repo.write(
          "package.json",
          JSON.stringify({
            type: "module",
            imports: { "#fixtures": "./missing.mjs", "#runner/*": "./missing/*.mjs" },
          }),
        );
        const fixedHead = runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false });
        expect(fixedHead.status).toBe("pass");
        expect(rules(fixedHead.weakening)).toEqual([deletion, warning, warning]);
        const live = runCheck({ cwd: repo.dir, base, mutation: false }).weakening;
        expect(rules(live)).toContainEqual(warning);
        expect(live.some((finding) => finding.severity === "error")).toBe(false);
      } finally {
        repo.cleanup();
      }
    },
  );

  it("warns when a called assertion helper's imported binding changes", () => {
    const modules: Record<string, string> = {
      "./checks.mjs": "import {expect} from 'vitest';export const verify=n=>expect(n).toBe(2);",
      "./values.mjs": "export const verify=n=>n;",
    };
    const lookup = (_from: string, specifier: string) =>
      modules[specifier] ? { path: specifier, source: modules[specifier] } : null;
    const helper = (source: string) =>
      `import {verify} from './${source}.mjs';import {test,expect} from 'vitest';test('target',()=>{verify(2);expect(2).toBe(2)});`;
    const before = helper("checks");
    const after = helper("values");
    expect(
      rules(analyzeJsTests([{ path: "case.test.mjs", base: before, head: after }], lookup)),
    ).toContainEqual(warning);
    const nested = (source: string, matcher: string) =>
      `import {verify} from './${source}.mjs';import {test,expect} from 'vitest';test('target',()=>expect(verify(2)).${matcher}(2));`;
    expect(
      rules(
        analyzeJsTests(
          [
            {
              path: "case.test.mjs",
              base: nested("checks", "toBe"),
              head: nested("values", "toEqual"),
            },
          ],
          lookup,
        ),
      ),
    ).toContainEqual(warning);
    expect(
      rules(
        analyzeJsTests(
          [{ path: "case.test.mjs", base: before, head: `${before} // comment` }],
          lookup,
        ),
      ),
    ).toEqual([]);
    expect(
      rules(
        analyzeJsTests(
          [
            {
              path: "case.test.mjs",
              base: `${before} import x from './a.js';`,
              head: `${before} import x from './b.js';`,
            },
          ],
          lookup,
        ),
      ),
    ).toEqual([]);
  });

  it("checks a default-exported suite in live and fixed-head repositories", () => {
    const repo = createRepo();
    try {
      repo.write("suite.mjs", "export {describe as default} from 'vitest';");
      const before = "import {describe as group,test,expect} from 'vitest';";
      const after = "import group from './suite.mjs';import {test,expect} from 'vitest';";
      const cases =
        "group('g',()=>{test('a',()=>expect(1).toBe(1));test('b',()=>expect(2).toBe(2))});";
      repo.write("case.test.mjs", before + cases);
      const base = repo.commit("base");
      repo.write("case.test.mjs", after + cases);
      const changedImport = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(changedImport.status).toBe("pass");
      expect(rules(changedImport.weakening)).toEqual([warning, warning]);
      repo.write("case.test.mjs", `${after}group('g',()=>{test('a',()=>expect(1).toBe(1))});`);
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(verdict.status).toBe("pass");
        expect(rules(verdict.weakening)).toEqual([deletion, warning, warning]);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("checks a generated cross-file move in live and fixed-head repositories", () => {
    const repo = createRepo();
    try {
      const loop = "for(const n of [1])test('row',()=>expect(n).toBe(1));";
      const anchor = "test('anchor',()=>expect(2).toBe(2));";
      repo.write("old.test.mjs", loop);
      repo.write("other.test.mjs", anchor);
      const base = repo.commit("base");
      repo.remove("old.test.mjs");
      repo.write("other.test.mjs", anchor + loop);
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const findings = runCheck({ cwd: repo.dir, base, head, mutation: false }).weakening;
        expect(rules(findings)).toContainEqual(warning);
        expect(findings.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("uses the nearest package scope and warns for conditional mappings", () => {
    const repo = createRepo();
    try {
      repo.write("package.json", JSON.stringify({ imports: { "#fixtures": "./wrong.mjs" } }));
      repo.write(
        "nested/package.json",
        JSON.stringify({ imports: { "#fixtures": "./fixtures.mjs" } }),
      );
      repo.write("nested/fixtures.mjs", "export {test} from 'vitest';");
      const prefix = "import {test} from '#fixtures';";
      const one = "test('a',()=>expect(1).toBe(1));";
      repo.write("nested/case.test.mjs", `${prefix}${one}test('b',()=>expect(2).toBe(2));`);
      const base = repo.commit("base");
      repo.write("nested/case.test.mjs", prefix + one);
      repo.commit("head");
      const fixedHead = runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false });
      expect(fixedHead.status).toBe("pass");
      expect(rules(fixedHead.weakening)).toEqual([deletion, warning, warning]);
      repo.write(
        "nested/package.json",
        JSON.stringify({
          imports: { "#fixtures": { development: "./fixtures.mjs", default: "./other.mjs" } },
        }),
      );
      const findings = runCheck({ cwd: repo.dir, base, mutation: false }).weakening;
      expect(rules(findings)).toContainEqual(warning);
      expect(findings.some((finding) => finding.severity === "error")).toBe(false);
    } finally {
      repo.cleanup();
    }
  });

  it.each([
    ["#runner/", { "#runner/*": "./*.mjs" }, ".mjs"],
    ["#fixtures/", { "#fixtures/": "./fixtures.mjs" }, "fixtures.mjs"],
  ])("does not resolve an invalid package import %s", (specifier, imports, file) => {
    const repo = createRepo();
    try {
      repo.write("package.json", JSON.stringify({ imports }));
      repo.write(file, "export {test} from 'vitest';");
      const prefix = `import {test} from '${specifier}';`;
      const one = "test('a',()=>expect(1).toBe(1));";
      repo.write("case.test.mjs", `${prefix}${one}test('b',()=>expect(2).toBe(2));`);
      const base = repo.commit("base");
      repo.write("case.test.mjs", prefix + one);
      const findings = runCheck({ cwd: repo.dir, base, mutation: false }).weakening;
      expect(rules(findings)).toContainEqual(warning);
      expect(findings.some((finding) => finding.severity === "error")).toBe(false);
    } finally {
      repo.cleanup();
    }
  });

  it("checks helper import changes in live and fixed-head repositories", () => {
    const repo = createRepo();
    try {
      repo.write(
        "checks.mjs",
        "import {expect} from 'vitest';export const verify=n=>expect(n).toBe(2);",
      );
      repo.write("values.mjs", "export const verify=n=>n;");
      const helper = (source: string) =>
        `import {verify} from './${source}.mjs';import {test,expect} from 'vitest';test('target',()=>{verify(2);expect(2).toBe(2)});`;
      repo.write("case.test.mjs", helper("checks"));
      const base = repo.commit("base");
      repo.write("case.test.mjs", helper("values"));
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const findings = runCheck({ cwd: repo.dir, base, head, mutation: false }).weakening;
        expect(rules(findings)).toContainEqual(warning);
        expect(findings.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("keeps a moved test clean when its relative import resolves to the same module", () => {
    const lookup = (_from: string, specifier: string) => ({
      path: specifier.endsWith("other") ? "src/other.ts" : "src/math.ts",
      source: "export const add=(a,b)=>a+b;",
    });
    const test = (specifier: string) =>
      `import {add} from '${specifier}';test('add',()=>expect(add(2,3)).toBe(5));`;
    const versions = (specifier: string) => [
      { path: "src/math.test.ts", base: test("./math"), head: null },
      { path: "src/tests/math.test.ts", base: null, head: test(specifier) },
    ];
    expect(rules(analyzeJsTests(versions("../math"), lookup))).toEqual([]);
    expect(rules(analyzeJsTests(versions("../other"), lookup))).toContainEqual(warning);
  });
});
