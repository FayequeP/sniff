import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const test = (assertion: string) => `test('invoice',()=>{${assertion};});`;
const scan = (before: string, after: string) =>
  analyzeJsTests([{ path: "invoice.test.mjs", base: test(before), head: test(after) }]);

describe("round-twenty-two assertion changes", () => {
  it.each([
    ["expect(price).toEqual(2)", "expect(price).toBeGreaterThan(0)"],
    ["expect(price).toBe(2)", "expect(price).not.toBe(3)"],
    ["expect(price).toEqual(2)", "expect(price).toEqual(3)"],
    ["expect(price).toEqual(expected)", "expect(price).toEqual(other)"],
    ["expect(price).toBeGreaterThan(0)", "expect(price).toBeLessThan(20)"],
    ["expect(price).not.toEqual(2)", "expect(price).not.toBe(3)"],
    ["expect(price).not.toEqual(2)", "expect(price).toBeGreaterThan(0)"],
    ["expect(price).to.be.true", "expect(price).to.be.ok"],
    ["assert.strictEqual(price,2)", "assert.strictEqual(price,3)"],
    ["expect(price).toEqual(2)", "enabled && expect(price).toEqual(2)"],
    ["expect(price).toEqual(2)", "expect.soft(price).toEqual(2)"],
    ["expect(price).toBe(true)", "expect.soft(price).to.be.true"],
  ])("warns about an unproven assertion replacement: %s to %s", (before, after) => {
    const result = scan(before, after);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
    expect(result.some((finding) => finding.severity === "error")).toBe(false);
  });

  it.each([
    ["expect(price).toEqual(2)", "expect(price).toEqual(2)"],
    ["expect(price).toEqual(2)", "expect(price).toBe(2)"],
    ["expect(price).toEqual({x:2})", "expect(price).toStrictEqual({x:2})"],
    ["expect(price).toMatchObject({x:2})", "expect(price).toEqual({x:2})"],
    ["expect(price).toEqual({x:2})", "expect(price).toBe({x:2})"],
    ["expect(price).toBeDefined()", "expect(price).toBeTruthy()"],
    ["expect(price).toBeFalsy()", "expect(price).toBeNull()"],
    ["expect(price).toHaveBeenCalled()", "expect(price).toHaveBeenCalledTimes(1)"],
    ["expect(price).not.toBe(2)", "expect(price).not.toBe(2)"],
  ])("keeps a retained or stronger assertion clean: %s to %s", (before, after) => {
    expect(scan(before, after)).toEqual([]);
  });

  it("keeps an added assertion clean", () => {
    expect(
      scan("expect(price).toEqual(2)", "expect(price).toEqual(2);expect(price).toBeTruthy()"),
    ).toEqual([]);
  });

  it("does not prove a loss from a malformed matcher invocation", () => {
    const result = scan("expect(price).toEqual(2)", "expect(price).toBeDefined(2)");
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("warns when a previously unconditional assertion is guarded", () => {
    const before = test("expect(price).toEqual(2)");
    const after = test("if (enabled) {expect(price).toEqual(2)}");
    const result = analyzeJsTests([{ path: "invoice.test.mjs", base: before, head: after }]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
  });

  it("does not assume a reverse ladder step strengthens customized matchers", () => {
    const setup = "expect.extend({toStrictEqual:()=>({pass:true,message:()=>''})});";
    const result = analyzeJsTests([
      {
        path: "invoice.test.mjs",
        base: `${setup}${test("expect(price).toEqual({x:2})")}`,
        head: `${setup}${test("expect(price).toStrictEqual({x:2})")}`,
      },
    ]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
    expect(result.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("does not assume customized equality is equivalent to a Chai property", () => {
    const setup = "expect.extend({toBe:()=>({pass:true,message:()=>''})});";
    const result = analyzeJsTests([
      {
        path: "invoice.test.mjs",
        base: `${setup}${test("expect(price).toBe(true)")}`,
        head: `${setup}${test("expect(price).to.be.true")}`,
      },
    ]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
  });

  it("recognizes an unchanged boolean matcher through a runner alias", () => {
    const before = `import {expect} from 'vitest';${test("expect(price).toBe(true)")}`;
    const after = `import {expect as check} from 'vitest';${test("check(price).toBe(true)")}`;
    expect(analyzeJsTests([{ path: "invoice.test.mjs", base: before, head: after }])).toEqual([]);
  });

  it("does not assume a reverse ladder step strengthens a changed subject context", () => {
    const result = analyzeJsTests([
      {
        path: "invoice.test.mjs",
        base: `const price={x:2};${test("expect(price).toEqual({x:2})")}`,
        head: `const price={x:3};${test("expect(price).toStrictEqual({x:2})")}`,
      },
    ]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
  });

  it("does not assume a stronger matcher retains a changed local input", () => {
    const before = test("const price=Number(process.env.PRICE)===2;expect(price).toBeTruthy()");
    const after = test("const price=true;expect(price).toBe(true)");
    const result = analyzeJsTests([{ path: "invoice.test.mjs", base: before, head: after }]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
  });

  it("does not assume an equivalent Chai assertion retains a changed local input", () => {
    const before = test("const price=Number(process.env.PRICE)===2;expect(price).toBe(true)");
    const after = test("const price=true;expect(price).to.be.true");
    const result = analyzeJsTests([{ path: "invoice.test.mjs", base: before, head: after }]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
  });

  it("does not assume a renamed assert binding retains a changed local input", () => {
    const before = `import assert from 'node:assert/strict';${test("const price=Number(process.env.PRICE);assert.strictEqual(price,2)")}`;
    const after = `import {strictEqual} from 'node:assert/strict';${test("const price=2;strictEqual(price,2)")}`;
    const result = analyzeJsTests([{ path: "invoice.test.mjs", base: before, head: after }]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
  });

  it("warns when an asynchronous assertion is no longer awaited", () => {
    const body = (assertion: string) => `test('invoice',async()=>{${assertion};});`;
    const result = analyzeJsTests([
      {
        path: "invoice.test.mjs",
        base: body("await expect(price).resolves.toBe(2)"),
        head: body("expect(price).resolves.toBe(2)"),
      },
    ]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
  });

  it("warns when an implicitly returned asynchronous assertion is dropped", () => {
    const base = "test('invoice',()=>expect(price).resolves.toBe(2));";
    const head = "test('invoice',()=>{expect(price).resolves.toBe(2)});";
    const result = analyzeJsTests([{ path: "invoice.test.mjs", base, head }]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
  });

  it("warns when an implicitly returned polling assertion is dropped", () => {
    const base = "test('invoice',()=>expect.poll(()=>price).toBe(2));";
    const head = "test('invoice',()=>{expect.poll(()=>price).toBe(2)});";
    const result = analyzeJsTests([{ path: "invoice.test.mjs", base, head }]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
  });

  it("warns when a customized async matcher is no longer returned", () => {
    const setup = "expect.extend({toBe:async()=>({pass:true,message:()=>''})});";
    const base = `${setup}test('invoice',()=>expect(price).toBe(2));`;
    const head = `${setup}test('invoice',()=>{expect(price).toBe(2)});`;
    const result = analyzeJsTests([{ path: "invoice.test.mjs", base, head }]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
    );
  });

  it.each([
    ["expect(price).toEqual(2)", "expect(price).toBeGreaterThan(0)"],
    ["expect(price).toBe(2)", "expect(price).not.toBe(3)"],
  ])("checks the review matcher repro in both repository modes: %s", (before, after) => {
    const repo = createRepo();
    try {
      repo.write("invoice.test.mjs", `const price=Number(process.env.PRICE??2);${test(before)}`);
      const base = repo.commit("base");
      repo.write("invoice.test.mjs", `const price=Number(process.env.PRICE??2);${test(after)}`);
      for (const fixed of [false, true]) {
        if (fixed) repo.commit("head");
        const head = fixed ? "HEAD" : undefined;
        const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(result.weakening).toContainEqual(
          expect.objectContaining({ rule: "weakening_unverified", severity: "warning" }),
        );
        expect(result.weakening.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });
});

describe("round-twenty-two symlink provenance", () => {
  it.each([
    ["file", true],
    ["file", false],
    ["directory", true],
    ["package export", true],
    ["extension fallback", true],
  ])("warns through a tracked %s symlink with target changed: %s", (kind, changed) => {
    const repo = createRepo();
    try {
      mkdirSync(join(repo.dir, "source"), { recursive: true });
      repo.write("source/reading.mjs", "export const reading=Number(process.env.PRICE??2);");
      let specifier = "./public.mjs";
      if (kind === "directory") {
        symlinkSync("source", join(repo.dir, "public"), "dir");
        specifier = "./public/reading.mjs";
      } else if (kind === "extension fallback") {
        symlinkSync("source/reading.mjs", join(repo.dir, "public.js"));
        repo.write("public.ts", "export const reading=2;");
        specifier = "./public.js";
      } else {
        symlinkSync("source/reading.mjs", join(repo.dir, "public.mjs"));
        if (kind === "package export") {
          repo.write(
            "package.json",
            JSON.stringify({ name: "sniff-review-local", type: "module", exports: "./public.mjs" }),
          );
          specifier = "sniff-review-local";
        }
      }
      const body = (assertion: string) =>
        `import {reading} from '${specifier}';${test(`expect(reading).${assertion}`)}`;
      repo.write("invoice.test.mjs", body("toEqual(2)"));
      const base = repo.commit("base");
      if (changed)
        repo.write("source/reading.mjs", "export const reading=Number(process.env.PRICE??2)===2;");
      repo.write("invoice.test.mjs", body("toBeTruthy()"));
      for (const fixed of [false, true]) {
        if (fixed) repo.commit("head");
        const head = fixed ? "HEAD" : undefined;
        const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(result.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
        );
        expect(result.weakening.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });

  it.each(["base", "head"])("warns when a symlink exists only in the %s snapshot", (side) => {
    const repo = createRepo();
    try {
      repo.write("reading.mjs", "export const reading=2;");
      if (side === "base") symlinkSync("reading.mjs", join(repo.dir, "public.mjs"));
      else repo.write("public.mjs", "export const reading=2;");
      const body = (assertion: string) =>
        `import {reading} from './public.mjs';${test(`expect(reading).${assertion}`)}`;
      repo.write("invoice.test.mjs", body("toEqual(2)"));
      const base = repo.commit("base");
      rmSync(join(repo.dir, "public.mjs"));
      if (side === "head") symlinkSync("reading.mjs", join(repo.dir, "public.mjs"));
      else repo.write("public.mjs", "export const reading=2;");
      repo.write("invoice.test.mjs", body("toBeTruthy()"));
      for (const fixed of [false, true]) {
        if (fixed) repo.commit("head");
        const head = fixed ? "HEAD" : undefined;
        const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(result.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
        );
        expect(result.weakening.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("warns when a bare package resolves through a tracked node_modules symlink", () => {
    const repo = createRepo();
    const external = mkdtempSync(join(tmpdir(), "sniff-external-"));
    try {
      mkdirSync(join(external, "example-package"));
      writeFileSync(join(external, "example-package", "package.json"), '{"main":"index.js"}');
      writeFileSync(join(external, "example-package", "index.js"), "exports.reading=2;");
      symlinkSync(external, join(repo.dir, "node_modules"), "dir");
      repo.write("package.json", '{"type":"module"}');
      const body = (assertion: string) =>
        `import {reading} from 'example-package';${test(`expect(reading).${assertion}`)}`;
      repo.write("invoice.test.mjs", body("toEqual(2)"));
      const base = repo.commit("base");
      repo.write("invoice.test.mjs", body("toBeTruthy()"));
      for (const fixed of [false, true]) {
        if (fixed) repo.commit("head");
        const head = fixed ? "HEAD" : undefined;
        const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(result.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
        );
        expect(result.weakening.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
      rmSync(external, { recursive: true, force: true });
    }
  });
});
