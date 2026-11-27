import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const test = (assertion: string) => `test('invoice',()=>{${assertion};});`;
const findings = (before: string, after: string) =>
  analyzeJsTests([{ path: "invoice.test.mjs", base: before, head: after }]);

describe("round-twenty-one import and matcher proof", () => {
  it.each([
    ["toStrictEqual({price:2})", "toEqual({price:2})"],
    ["toStrictEqual({price:2})", "toMatchObject({price:2})"],
    ["toEqual({price:2})", "toMatchObject({price:2})"],
    ["toStrictEqual([{price:2}])", "toEqual([{price:2}])"],
    ["toStrictEqual([1])", "toEqual([1])"],
    ["toEqual([{price:2}])", "toMatchObject([{price:2}])"],
    ["toBe({price:2})", "toEqual({price:2})"],
    ["toBe({price:2})", "toStrictEqual({price:2})"],
    ["toHaveBeenCalledTimes(1)", "toHaveBeenCalled()"],
    ["toHaveReturnedTimes(1)", "toHaveReturned()"],
    ["toHaveReturnedWith(2)", "toHaveReturned()"],
    ["toBeNull()", "toBeDefined()"],
    ["toBeNull()", "toBeFalsy()"],
    ["toBeUndefined()", "toBeFalsy()"],
    ["toBeNaN()", "toBeFalsy()"],
    ["toBeTruthy()", "toBeDefined()"],
  ])("blocks a direct documented loss from %s to %s", (before, after) => {
    expect(findings(test(`expect(received).${before}`), test(`expect(received).${after}`))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      ]),
    );
  });

  it.each([
    ["toEqual({price:2})", "toStrictEqual({price:2})"],
    ["toMatchObject({price:2})", "toEqual({price:2})"],
    ["toStrictEqual(2)", "toEqual(2)"],
    ["toBe(2)", "toEqual(2)"],
    ["toEqual(2)", "toBe(2)"],
    ["toStrictEqual(1n)", "toEqual(1n)"],
    ["toStrictEqual(void 0)", "toEqual(void 0)"],
    ["toStrictEqual(!true)", "toEqual(!true)"],
    ["toStrictEqual(1===1)", "toEqual(1===1)"],
    ["toStrictEqual(`value`)", "toEqual(`value`)"],
  ])("keeps strengthening or primitive equivalence clean: %s to %s", (before, after) => {
    expect(findings(test(`expect(received).${before}`), test(`expect(received).${after}`))).toEqual(
      [],
    );
  });

  it("warns instead of proving a loss when another statement changes", () => {
    const result = findings(
      test("const received={price:2};expect(received).toStrictEqual({price:2})"),
      test("const received={price:2,note:undefined};expect(received).toEqual({price:2})"),
    );
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.some((item) => item.severity === "error")).toBe(false);
  });

  it.each([
    ["toStrictEqual(expected)", "toEqual(expected)"],
    ["toStrictEqual({price:2})", "toEqual({price:3})"],
    ["toStrictEqual({})", "toEqual([])"],
    ["toStrictEqual([{}])", "toEqual([[]])"],
    ["toEqual({})", "toStrictEqual([])"],
    ["toEqual([1])", "toMatchObject([1])"],
    ["toHaveBeenCalledTimes(0)", "toHaveBeenCalled()"],
    ["toHaveReturnedTimes(0)", "toHaveReturned()"],
    ["toEqual({price:2,updated:undefined})", "toMatchObject({price:2,updated:undefined})"],
  ])("warns for an unproven matcher relationship: %s to %s", (before, after) => {
    const result = findings(test(`expect(received).${before}`), test(`expect(received).${after}`));
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.some((item) => item.severity === "error")).toBe(false);
  });

  it("keeps negated matcher changes advisory", () => {
    const result = findings(
      test("expect(received).not.toStrictEqual({price:2})"),
      test("expect(received).not.toEqual({price:2})"),
    );
    expect(result.some((item) => item.severity === "error")).toBe(false);
  });

  it.each([
    "expect.addEqualityTesters([()=>true]);",
    "expect.extend({toEqual:()=>({pass:true,message:()=>''})});",
  ])("warns when assertion semantics are customized: %s", (setup) => {
    const result = findings(
      `${setup}${test("expect(received).toStrictEqual({price:2})")}`,
      `${setup}${test("expect(received).toEqual({price:2})")}`,
    );
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.some((item) => item.severity === "error")).toBe(false);
  });

  it("treats TypeScript import-equals as unverified module loading", () => {
    const before = `import checked = require('./reading');${test("expect(checked).toEqual(2)")}`;
    const after = `import checked = require('./reading');${test("expect(checked).toBeTruthy()")}`;
    const result = analyzeJsTests([{ path: "invoice.test.ts", base: before, head: after }]);
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.some((item) => item.severity === "error")).toBe(false);
  });

  it("distinguishes external require targets from a package's local import target", () => {
    const repo = createRepo();
    try {
      repo.write(".gitignore", "node_modules/\n");
      repo.write("package.json", JSON.stringify({ name: "root" }));
      repo.write("reading.mjs", "export const reading=2;");
      repo.write(
        "node_modules/external-package/package.json",
        JSON.stringify({ exports: { import: "./import.mjs", require: "./require.cjs" } }),
      );
      repo.write("node_modules/external-package/require.cjs", "exports.reading=2;");
      symlinkSync(
        "../../reading.mjs",
        join(repo.dir, "node_modules", "external-package", "import.mjs"),
      );
      const prefix = "const {reading}=require('external-package');";
      repo.write("invoice.test.cjs", `${prefix}${test("expect(reading).toEqual(2)")}`);
      const base = repo.commit("base");
      repo.write("reading.mjs", "export const reading=true;");
      repo.write("invoice.test.cjs", `${prefix}${test("expect(reading).toBeTruthy()")}`);
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(verdict.error).toBeNull();
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
        );
      }
    } finally {
      repo.cleanup();
    }
  });

  it.each([
    "self",
    "self subpath",
    "self re-export",
    "workspace",
    "linked alias",
    "conditional symlink",
    "package imports",
    "tsconfig paths",
    "tsconfig wildcard",
    "conditional exports",
    "ignored tsconfig",
    "unresolved",
  ])("warns for changed repository inputs through %s in both repository modes", (kind) => {
    const repo = createRepo();
    try {
      let specifier = "review-local";
      let file = "reading.mjs";
      let manifest: unknown = { name: "review-local", type: "module", exports: "./reading.mjs" };
      if (kind === "self subpath") {
        specifier = "review-local/reading";
        manifest = {
          name: "review-local",
          type: "module",
          exports: { "./reading": "./reading.mjs" },
        };
      } else if (kind === "workspace") {
        specifier = "@review/shared";
        file = "packages/shared/reading.mjs";
        manifest = { name: "root", private: true, workspaces: ["packages/*"] };
        repo.write(
          "packages/shared/package.json",
          JSON.stringify({ name: "@review/shared", exports: "./reading.mjs" }),
        );
        repo.write(".gitignore", "node_modules/\n");
        mkdirSync(join(repo.dir, "node_modules", "@review"), { recursive: true });
        symlinkSync("../../packages/shared", join(repo.dir, "node_modules", "@review", "shared"));
      } else if (kind === "linked alias") {
        specifier = "external-package";
        file = "packages/shared/reading.mjs";
        manifest = { name: "root", dependencies: { "external-package": "1.0.0" } };
        repo.write(".gitignore", "node_modules/\n");
        repo.write(
          "packages/shared/package.json",
          JSON.stringify({ name: "different-name", main: "reading.mjs" }),
        );
        mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
        symlinkSync("../packages/shared", join(repo.dir, "node_modules", "external-package"));
      } else if (kind === "conditional symlink") {
        specifier = "external-package";
        manifest = { name: "root", type: "module" };
        repo.write(".gitignore", "node_modules/\n");
        repo.write(
          "node_modules/external-package/package.json",
          JSON.stringify({ exports: { import: "./import.mjs", require: "./require.cjs" } }),
        );
        repo.write("node_modules/external-package/require.cjs", "exports.reading=2;");
        symlinkSync(
          "../../reading.mjs",
          join(repo.dir, "node_modules", "external-package", "import.mjs"),
        );
      } else if (kind === "package imports") {
        specifier = "#reading";
        manifest = { name: "root", type: "module", imports: { "#reading": "./reading.mjs" } };
      } else if (kind === "tsconfig paths") {
        specifier = "@reading";
        manifest = { name: "root", type: "module" };
        repo.write(
          "tsconfig.json",
          JSON.stringify({ compilerOptions: { paths: { "@reading": ["./reading.mjs"] } } }),
        );
      } else if (kind === "tsconfig wildcard") {
        specifier = "@review/reading";
        manifest = { name: "root", type: "module" };
        repo.write(
          "tsconfig.json",
          JSON.stringify({ compilerOptions: { paths: { "@review/*": ["./*.mjs"] } } }),
        );
      } else if (kind === "conditional exports") {
        manifest = {
          name: "review-local",
          type: "module",
          exports: { ".": { import: "./reading.mjs", default: "./reading.mjs" } },
        };
      } else if (kind === "ignored tsconfig") {
        specifier = "external-package";
        manifest = { name: "root", dependencies: { "external-package": "1.0.0" } };
        repo.write(".gitignore", "node_modules/\ntsconfig.json\n");
        repo.write(
          "node_modules/external-package/package.json",
          JSON.stringify({ main: "index.js" }),
        );
        repo.write("node_modules/external-package/index.js", "exports.reading=2;");
        repo.write(
          "tsconfig.json",
          JSON.stringify({ compilerOptions: { paths: { "external-package": ["./reading.mjs"] } } }),
        );
      } else if (kind === "unresolved") {
        specifier = "unknown-alias";
        manifest = { name: "root", type: "module" };
      }
      repo.write("package.json", JSON.stringify(manifest));
      repo.write(
        file,
        kind === "self re-export"
          ? "globalThis.reading=Number(process.env.PRICE);export const reading=globalThis.reading;"
          : "export const reading=Number(process.env.PRICE);",
      );
      const script = (matcher: string) =>
        kind === "self re-export"
          ? `export {reading} from '${specifier}';${test(`expect(globalThis.reading).${matcher}`)}`
          : `import {reading} from '${specifier}';${test(`expect(reading).${matcher}`)}`;
      repo.write("invoice.test.mjs", script("toEqual(2)"));
      const base = repo.commit("base");
      repo.write(
        file,
        kind === "self re-export"
          ? "globalThis.reading=Number(process.env.PRICE)===2;export const reading=globalThis.reading;"
          : "export const reading=Number(process.env.PRICE)===2;",
      );
      repo.write("invoice.test.mjs", script("toBeTruthy()"));
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(verdict.error).toBeNull();
        if (kind === "ignored tsconfig" && head === "HEAD") {
          expect(verdict.weakening).toContainEqual(
            expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
          );
          continue;
        }
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
        );
        expect(verdict.weakening.some((item) => item.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });

  it.each(["self", "workspace", "package imports", "third-party"])(
    "checks a direct loss when %s resolves to unchanged context",
    (kind) => {
      const repo = createRepo();
      try {
        let specifier = "review-local";
        let file = "reading.mjs";
        let manifest: unknown = { name: "review-local", type: "module", exports: "./reading.mjs" };
        if (kind === "workspace") {
          specifier = "@review/shared";
          file = "packages/shared/reading.mjs";
          manifest = { name: "root", workspaces: ["packages/*"] };
          repo.write(
            "packages/shared/package.json",
            JSON.stringify({ name: "@review/shared", exports: "./reading.mjs" }),
          );
          repo.write(".gitignore", "node_modules/\n");
          mkdirSync(join(repo.dir, "node_modules", "@review"), { recursive: true });
          symlinkSync("../../packages/shared", join(repo.dir, "node_modules", "@review", "shared"));
        } else if (kind === "package imports") {
          specifier = "#reading";
          manifest = { name: "root", imports: { "#reading": "./reading.mjs" } };
        } else if (kind === "third-party") {
          specifier = "external-package";
          manifest = { name: "root", dependencies: { "external-package": "1.0.0" } };
          repo.write(".gitignore", "node_modules/\n");
          repo.write(
            "node_modules/external-package/package.json",
            JSON.stringify({ main: "index.js" }),
          );
          repo.write("node_modules/external-package/index.js", "exports.reading=2;");
        }
        repo.write("package.json", JSON.stringify(manifest));
        if (kind !== "third-party")
          repo.write(file, "export const reading=Number(process.env.PRICE);");
        const script = (matcher: string) =>
          `import {reading} from '${specifier}';${test(`expect(reading).${matcher}`)}`;
        repo.write("invoice.test.mjs", script("toEqual(2)"));
        const base = repo.commit("base");
        repo.write("invoice.test.mjs", script("toBeDefined()"));
        repo.commit("head");
        for (const head of [undefined, "HEAD"]) {
          const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
          expect(verdict.error).toBeNull();
          expect(verdict.weakening).toContainEqual(
            expect.objectContaining({
              rule: "assertion_loosened",
              severity: kind === "workspace" ? "warning" : "error",
            }),
          );
        }
      } finally {
        repo.cleanup();
      }
    },
  );
});
