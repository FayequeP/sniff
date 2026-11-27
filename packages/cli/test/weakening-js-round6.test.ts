import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { buildVerdict } from "../src/verdict.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const target = (body: string) => `test('target',()=>{${body}});`;
const check = (base: string, head: string) => {
  const weakening = analyzeJsTests([{ path: "example.test.js", base, head }]);
  return {
    status: buildVerdict({ base: null, head: null, weakening, durationMs: 0 }).status,
    findings: weakening.map(({ rule, severity }) => ({ rule, severity })),
  };
};
const analyze = (base: string, head: string) => check(base, head).findings;
const warning = { rule: "weakening_unverified", severity: "warning" };
const deletion = { rule: "test_deleted", severity: "warning" };

describe("round-six weakening regressions", () => {
  it.each([
    "export {test} from 'vitest';",
    "import {test as base} from 'vitest';export const test=base.extend({});",
    "import {test as base} from 'vitest';export let test=base.extend({});",
  ])("recognizes a local runner fixture in live and fixed-head checks: %s", (fixture) => {
    const repo = createRepo();
    try {
      repo.write("package.json", '{"type":"module"}');
      repo.write("fixtures.mjs", fixture);
      repo.write(
        "sample.test.mjs",
        "import {test} from './fixtures.mjs';test('kept',()=>expect(1).toBe(1));test('removed',()=>expect(2).toBe(2));",
      );
      const base = repo.commit("base");
      repo.write(
        "sample.test.mjs",
        "import {test} from './fixtures.mjs';test('kept',()=>expect(1).toBe(1));",
      );
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(verdict.status).toBe("pass");
        expect(verdict.weakening.map(({ rule, severity }) => ({ rule, severity }))).toEqual([
          deletion,
          warning,
          warning,
        ]);
      }
      repo.write(
        "sample.test.mjs",
        "import {test} from './fixtures.mjs';test.skip('kept',()=>expect(1).toBe(1));test('removed',()=>expect(2).toBe(2));",
      );
      const skipped = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(skipped.status).toBe("pass");
      expect(skipped.weakening.map(({ rule, severity }) => ({ rule, severity }))).toEqual([
        { rule: "test_skipped", severity: "warning" },
        warning,
        warning,
      ]);
      repo.write(
        "sample.test.mjs",
        "import {test} from './fixtures.mjs';test('kept',()=>expect(1).toBe(1));test('removed',()=>expect(2).toBe(2)); // comment",
      );
      const commented = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(commented.status).toBe("pass");
      expect(commented.weakening.map(({ rule, severity }) => ({ rule, severity }))).toEqual([
        warning,
        warning,
      ]);
      repo.write(
        "sample.test.mjs",
        "import {test} from './fixtures.mjs';test('kept',()=>expect(1).toBe(1));",
      );
      for (const unknown of [
        "export const test = getTest();",
        "import {test as base} from 'vitest';export let test=base.extend({});test=other;",
      ]) {
        repo.write("fixtures.mjs", unknown);
        const fixedHead = runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false });
        expect(fixedHead.status).toBe("pass");
        expect(fixedHead.weakening.map(({ rule, severity }) => ({ rule, severity }))).toEqual([
          deletion,
          warning,
          warning,
        ]);
        const live = runCheck({ cwd: repo.dir, base, mutation: false });
        expect(live.status).toBe("pass");
        expect(live.weakening.map(({ rule, severity }) => ({ rule, severity }))).toEqual([
          warning,
          warning,
          warning,
        ]);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("warns when a runner-like local module binding cannot be resolved", () => {
    const before =
      "import {test} from './missing.js';test('a',()=>expect(1).toBe(1));test('b',()=>expect(2).toBe(2));";
    const head = "import {test} from './missing.js';test('a',()=>expect(1).toBe(1));";
    expect(analyze(before, head)).toEqual([{ rule: "weakening_unverified", severity: "warning" }]);
    const namespace =
      "import * as fixtures from './missing.js';fixtures.test('a',()=>expect(1).toBe(1));";
    expect(analyze(namespace, namespace)).toEqual([
      { rule: "weakening_unverified", severity: "warning" },
    ]);
  });

  it("recognizes a local runner exported through a namespace", () => {
    const repo = createRepo();
    try {
      repo.write("fixtures.mjs", "export {test} from 'vitest';");
      const prefix = "import * as fixtures from './fixtures.mjs';";
      repo.write(
        "sample.test.mjs",
        `${prefix}fixtures.test('a',()=>expect(1).toBe(1));fixtures.test('b',()=>expect(2).toBe(2));`,
      );
      const base = repo.commit("base");
      repo.write("sample.test.mjs", `${prefix}fixtures.test('a',()=>expect(1).toBe(1));`);
      const verdict = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(verdict.status).toBe("pass");
      expect(verdict.weakening.map(({ rule, severity }) => ({ rule, severity }))).toEqual([
        deletion,
        warning,
        warning,
      ]);
    } finally {
      repo.cleanup();
    }
  });

  it("recognizes a renamed local runner export", () => {
    const repo = createRepo();
    try {
      repo.write("fixtures.mjs", "export {test as scenario} from 'vitest';");
      const prefix = "import {scenario} from './fixtures.mjs';";
      repo.write(
        "sample.test.mjs",
        `${prefix}scenario('a',()=>expect(1).toBe(1));scenario('b',()=>expect(2).toBe(2));`,
      );
      const base = repo.commit("base");
      repo.write("sample.test.mjs", `${prefix}scenario('a',()=>expect(1).toBe(1));`);
      const verdict = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(verdict.status).toBe("pass");
      expect(verdict.weakening.map(({ rule, severity }) => ({ rule, severity }))).toEqual([
        deletion,
        warning,
        warning,
      ]);
    } finally {
      repo.cleanup();
    }
  });

  it("still reports a known deletion when an unresolved runner-like import is unused", () => {
    const repo = createRepo();
    try {
      repo.write("fixtures.mjs", "export {test} from 'vitest';export function describe(){};");
      const prefix = "import {test,describe} from './fixtures.mjs';";
      repo.write(
        "sample.test.mjs",
        `${prefix}test('a',()=>expect(1).toBe(1));test('b',()=>expect(2).toBe(2));`,
      );
      const base = repo.commit("base");
      repo.write("sample.test.mjs", `${prefix}test('a',()=>expect(1).toBe(1));`);
      const verdict = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(verdict.status).toBe("pass");
      expect(verdict.weakening.map(({ rule, severity }) => ({ rule, severity }))).toEqual([
        deletion,
        warning,
        warning,
        warning,
      ]);
    } finally {
      repo.cleanup();
    }
  });

  it("detects literal todo and only options", () => {
    const anchor = "test('other',()=>expect(2).toBe(2));";
    const before = anchor + target("expect(1).toBe(1)");
    expect(analyze(before, `${anchor}test('target',{todo:true},()=>expect(1).toBe(1));`)).toEqual([
      { rule: "test_skipped", severity: "error" },
    ]);
    expect(analyze(before, `${anchor}test('target',{only:true},()=>expect(1).toBe(1));`)).toEqual([
      { rule: "test_focused", severity: "error" },
    ]);
    for (const options of ["{todo:true,skip:false}", "{skip:false,todo:true}"]) {
      expect(analyze(before, `${anchor}test('target',${options},()=>expect(1).toBe(1));`)).toEqual([
        { rule: "test_skipped", severity: "error" },
      ]);
    }
    expect(
      analyze(before, `${anchor}test('target',{todo:false,only:false},()=>expect(1).toBe(1));`),
    ).toEqual([]);
  });

  it("recognizes assertions and skips from the second test.for context parameter", () => {
    const each = (body: string) => `test.for([1,2])('row %i',${body});`;
    const before = each("n=>expect(n).toBeGreaterThan(0)");
    expect(analyze(before, each("(n,ctx)=>ctx.expect(n).toBeGreaterThan(0)"))).toEqual([]);
    expect(analyze(before, each("(n,{expect})=>expect(n).toBeGreaterThan(0)"))).toEqual([]);
    expect(check(before, each("(n,ctx)=>{ctx.skip();expect(n).toBeGreaterThan(0)}"))).toEqual({
      status: "pass",
      findings: [{ rule: "test_skipped", severity: "warning" }, warning],
    });
    expect(check(before, each("(n,{skip})=>{skip();expect(n).toBeGreaterThan(0)}"))).toEqual({
      status: "pass",
      findings: [{ rule: "test_skipped", severity: "warning" }, warning],
    });
  });

  it("warns instead of guessing assertions in an imported helper", () => {
    const before = target("expect.assertions(1);expect(2).toBe(2)");
    const head = "import {verify} from './helper.js';" + target("expect.assertions(1);verify(2)");
    expect(analyze(before, head)).toEqual([{ rule: "weakening_unverified", severity: "warning" }]);
    expect(analyze(head, head)).toEqual([]);
    const two = target("expect(1).toBe(1);expect(2).toBe(2)");
    const nested = "import {verify} from './helper.js';" + target("expect(verify(2)).toBe(2)");
    expect(analyze(two, nested)).toEqual([{ rule: "weakening_unverified", severity: "warning" }]);
    const weakening = analyzeJsTests([
      { path: "example.test.js", base: before, head: target("expect.assertions(0)") },
    ]);
    expect(buildVerdict({ base: null, head: null, weakening, durationMs: 0 }).status).toBe("pass");
    expect(weakening.map(({ rule, severity }) => ({ rule, severity }))).toEqual([
      { rule: "assertions_removed", severity: "warning" },
    ]);
  });

  it.each([
    ["import {expect} from 'vitest';export const verify=n=>expect(n).toBe(2);", "verify(2)"],
    ["export function verify(n){if(n!==2)throw new Error('bad');}", "verify(2)"],
    ["export const verify=n=>n+1;", "verify(value)"],
    ["const other={};export const verify=n=>n+other;", "verify(2)"],
    ["export const verify=n=>({...n});", "verify(2)"],
  ])("warns for imported helpers unless their behavior is provable: %s", (helper, call) => {
    const repo = createRepo();
    try {
      repo.write("helper.js", helper);
      repo.write("sample.test.js", target("expect.assertions(1);expect(2).toBe(2)"));
      const base = repo.commit("base");
      repo.write(
        "sample.test.js",
        `import {verify} from './helper.js';${target(`expect.assertions(1);${call}`)}`,
      );
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const findings = runCheck({ cwd: repo.dir, base, head, mutation: false }).weakening;
        expect(findings).toContainEqual(
          expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
        );
        expect(findings.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("does not use a pure import when a context parameter shadows it", () => {
    const repo = createRepo();
    try {
      repo.write("helper.js", "export const verify=n=>n+1;");
      repo.write("sample.test.js", target("expect(2).toBe(2)"));
      const base = repo.commit("base");
      repo.write(
        "sample.test.js",
        "import {verify} from './helper.js';test('target',({verify})=>verify(2));",
      );
      const findings = runCheck({ cwd: repo.dir, base, mutation: false }).weakening;
      expect(findings).toContainEqual(
        expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
      );
      expect(findings.some((finding) => finding.severity === "error")).toBe(false);
    } finally {
      repo.cleanup();
    }
  });

  it("warns instead of guessing the count of generated registrations", () => {
    const anchor = "test('other',()=>expect(2).toBe(2));";
    const before = `${anchor}test('a',()=>expect(1).toBe(1));test('b',()=>expect(2).toBe(2));`;
    const head = `${anchor}for(const c of [{name:'a',v:1},{name:'b',v:2}])test(c.name,()=>expect(c.v).toBe(c.v));`;
    expect(check(before, head)).toEqual({ status: "pass", findings: [warning] });
    const forEach = `${anchor}[{name:'a',v:1},{name:'b',v:2}].forEach(c=>test(c.name,()=>expect(c.v).toBe(c.v)));`;
    expect(check(before, forEach)).toEqual({ status: "pass", findings: [warning] });
    expect(analyze(before, anchor)).toContainEqual({ rule: "test_deleted", severity: "error" });
  });
});
