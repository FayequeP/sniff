import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const body = (matcher: string) => `test('invoice',()=>expect(run).${matcher});`;
const scan = (before: string, after: string, setup = "function run(){throw Error('message')}") =>
  analyzeJsTests([
    { path: "invoice.test.mjs", base: setup + body(before), head: setup + body(after) },
  ]);

describe("round-twenty-three toThrow expectations", () => {
  it.each([
    ["toThrow(undefined)", "toThrow()"],
    ["toThrow()", "toThrow(undefined)"],
    ["toThrow(void 0)", "toThrow()"],
    ["toThrow(undefined)", "toThrow(void 0)"],
    ["toThrowError(undefined)", "toThrowError()"],
    ["not.toThrow(undefined)", "not.toThrow()"],
    ["rejects.toThrow(undefined)", "rejects.toThrow()"],
    ["toThrow(undefined)", "toThrow('message')"],
  ])("keeps equivalent or stronger throw expectations clean: %s to %s", (before, after) => {
    expect(scan(before, after)).toEqual([]);
  });

  it.each([
    ["toThrow('message')", "toThrow()"],
    ["toThrow('message')", "toThrow(undefined)"],
    ["toThrow(TypeError)", "toThrow()"],
    ["toThrow(/message/)", "toThrow()"],
    ["toThrow(new Error('message'))", "toThrow()"],
    ["toThrowError('message')", "toThrowError()"],
  ])("blocks removal of a specific throw expectation: %s to %s", (before, after) => {
    expect(scan(before, after)).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("blocks removal of a locally declared error class", () => {
    const result = scan(
      "toThrow(CustomError)",
      "toThrow()",
      "class CustomError extends Error {} function run(){throw new CustomError()}",
    );
    expect(result).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("warns for a class with custom instance checking", () => {
    const result = scan(
      "toThrow(CustomError)",
      "toThrow()",
      "class CustomError extends Error {static [Symbol.hasInstance](){return true}} function run(){throw new Error('message')}",
    );
    expect(result.some((finding) => finding.severity === "warning")).toBe(true);
    expect(result.some((finding) => finding.severity === "error")).toBe(false);
  });

  it.each(["expected", "undefined", "void effect()", "''", "/.*/", "TypeError"])(
    "warns rather than proving a loss for an uncertain argument: %s",
    (expected) => {
      const declaration =
        expected === "undefined"
          ? "undefined='message'"
          : expected === "TypeError"
            ? "TypeError=undefined"
            : "expected=undefined";
      const setup = `const ${declaration};function effect(){return 0}function run(){throw Error('message')}`;
      const result = scan(`toThrow(${expected})`, "toThrow()", setup);
      expect(result.some((finding) => finding.severity === "warning")).toBe(true);
      expect(result.some((finding) => finding.severity === "error")).toBe(false);
    },
  );

  it("does not infer omitted-argument semantics for a customized matcher", () => {
    const setup =
      "expect.extend({toThrow:(...args)=>({pass:args.length>0,message:()=>''})});function run(){}";
    const result = scan("toThrow(undefined)", "toThrow()", setup);
    expect(result.some((finding) => finding.severity === "warning")).toBe(true);
    expect(result.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("warns when undefined is a destructured local binding", () => {
    const setup =
      "const {value:undefined}={value:'message'};function run(){throw Error('message')}";
    const result = scan("toThrow(undefined)", "toThrow()", setup);
    expect(result.some((finding) => finding.severity === "warning")).toBe(true);
    expect(result.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("warns when undefined is a test callback parameter", () => {
    const base = "test('invoice',(undefined)=>expect(run).toThrow(undefined));";
    const head = "test('invoice',(undefined)=>expect(run).toThrow());";
    const result = analyzeJsTests([{ path: "invoice.test.mjs", base, head }]);
    expect(result.some((finding) => finding.severity === "warning")).toBe(true);
    expect(result.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("warns when dynamic scope can shadow undefined", () => {
    const before =
      "function run(){} test('invoice',()=>{eval(\"var undefined='message'\");expect(run).toThrow(undefined)});";
    const after = before.replace("toThrow(undefined)", "toThrow()");
    const result = analyzeJsTests([{ path: "invoice.test.cjs", base: before, head: after }]);
    expect(
      result.some(
        (finding) =>
          ["assertion_loosened", "weakening_unverified"].includes(finding.rule) &&
          finding.severity === "warning",
      ),
    ).toBe(true);
    expect(result.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("warns when a built-in error constructor was reassigned", () => {
    const result = scan(
      "toThrow(Error)",
      "toThrow()",
      "Error=undefined;function run(){throw 'message'}",
    );
    expect(result.some((finding) => finding.severity === "warning")).toBe(true);
    expect(result.some((finding) => finding.severity === "error")).toBe(false);
  });

  it("warns when equivalent throw arguments accompany changed input setup", () => {
    const base =
      "test('invoice',()=>{const run=()=>{throw Error('message')};expect(run).toThrow(undefined)});";
    const head = "test('invoice',()=>{const run=()=>{};expect(run).toThrow()});";
    const result = analyzeJsTests([{ path: "invoice.test.mjs", base, head }]);
    expect(result.some((finding) => finding.severity === "warning")).toBe(true);
    expect(result.some((finding) => finding.severity === "error")).toBe(false);
  });

  it.each(["toThrow(undefined)", "toThrow(void 0)"])(
    "checks %s against omitted arguments in live and fixed-head modes",
    (before) => {
      const repo = createRepo();
      try {
        const setup = "function run(){throw Error('message')}";
        repo.write("invoice.test.mjs", setup + body(before));
        const base = repo.commit("base");
        repo.write("invoice.test.mjs", setup + body("toThrow()"));
        for (const fixed of [false, true]) {
          if (fixed) repo.commit("head");
          const verdict = runCheck({
            cwd: repo.dir,
            base,
            head: fixed ? "HEAD" : undefined,
            mutation: false,
          });
          expect(verdict.weakening).toEqual([]);
        }
      } finally {
        repo.cleanup();
      }
    },
  );

  it.each(["toThrow('message')", "toThrow(TypeError)"])(
    "keeps %s to an omitted expectation blocking in both modes",
    (before) => {
      const repo = createRepo();
      try {
        const setup = "function run(){throw new TypeError('message')}";
        repo.write("invoice.test.mjs", setup + body(before));
        const base = repo.commit("base");
        repo.write("invoice.test.mjs", setup + body("toThrow()"));
        for (const fixed of [false, true]) {
          if (fixed) repo.commit("head");
          const verdict = runCheck({
            cwd: repo.dir,
            base,
            head: fixed ? "HEAD" : undefined,
            mutation: false,
          });
          expect(verdict.weakening).toContainEqual(
            expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
          );
        }
      } finally {
        repo.cleanup();
      }
    },
  );
});

describe("round-twenty-three workspace symlink routes", () => {
  it.each(["import", "require"])("warns for a tracked intermediate link through %s", (mode) => {
    const repo = createRepo();
    try {
      repo.write(".gitignore", "node_modules/\n");
      repo.write("package.json", '{"name":"root","type":"module"}');
      for (const [name, value] of [
        ["number", "Number(process.env.PRICE??2)"],
        ["predicate", "Number(process.env.PRICE??2)===2"],
      ]) {
        repo.write(
          `packages/${name}/package.json`,
          JSON.stringify({
            name,
            type: "module",
            exports: { import: "./reading.mjs", require: "./reading.cjs" },
          }),
        );
        repo.write(`packages/${name}/reading.mjs`, `export const reading=${value};`);
        repo.write(`packages/${name}/reading.cjs`, `exports.reading=${value};`);
      }
      symlinkSync("number", join(repo.dir, "packages", "public"), "dir");
      mkdirSync(join(repo.dir, "node_modules", "@review"), { recursive: true });
      symlinkSync(
        "../../packages/public",
        join(repo.dir, "node_modules", "@review", "shared"),
        "dir",
      );
      const prefix =
        mode === "import"
          ? "import {reading} from '@review/shared';"
          : "const {reading}=require('@review/shared');";
      const file = mode === "import" ? "invoice.test.mjs" : "invoice.test.cjs";
      const test = (matcher: string) => `${prefix}test('invoice',()=>expect(reading).${matcher});`;
      repo.write(file, test("toEqual(2)"));
      const base = repo.commit("base");
      rmSync(join(repo.dir, "packages", "public"));
      symlinkSync("predicate", join(repo.dir, "packages", "public"), "dir");
      repo.write(file, test("toBeTruthy()"));
      for (const fixed of [false, true]) {
        if (fixed) repo.commit("head");
        const verdict = runCheck({
          cwd: repo.dir,
          base,
          head: fixed ? "HEAD" : undefined,
          mutation: false,
        });
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
        );
        expect(verdict.weakening.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("warns for a symlinked external dependency even when its source is unchanged", () => {
    const repo = createRepo();
    const external = mkdtempSync(join(tmpdir(), "sniff-r23-external-"));
    try {
      writeFileSync(join(external, "package.json"), '{"main":"index.js"}');
      writeFileSync(join(external, "index.js"), "exports.reading=2;");
      repo.write(".gitignore", "node_modules/\n");
      repo.write("package.json", '{"name":"root","type":"module"}');
      mkdirSync(join(repo.dir, "node_modules"));
      symlinkSync(external, join(repo.dir, "node_modules", "external-package"), "dir");
      const test = (matcher: string) =>
        `import {reading} from 'external-package';test('invoice',()=>expect(reading).${matcher});`;
      repo.write("invoice.test.mjs", test("toEqual(2)"));
      const base = repo.commit("base");
      repo.write("invoice.test.mjs", test("toBeTruthy()"));
      for (const fixed of [false, true]) {
        if (fixed) repo.commit("head");
        const verdict = runCheck({
          cwd: repo.dir,
          base,
          head: fixed ? "HEAD" : undefined,
          mutation: false,
        });
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
        );
      }
    } finally {
      repo.cleanup();
      rmSync(external, { recursive: true, force: true });
    }
  });

  it.each(["import", "require"])("warns when %s resolution reads a symlinked manifest", (mode) => {
    const repo = createRepo();
    try {
      repo.write(".gitignore", "node_modules/\n");
      repo.write("package.json", '{"name":"root","type":"module"}');
      const manifest = (target: string) =>
        JSON.stringify({
          name: "external-package",
          type: "module",
          exports: { import: `./${target}.mjs`, require: `./${target}.cjs` },
        });
      repo.write("metadata.json", manifest("number"));
      repo.write(
        "node_modules/external-package/number.mjs",
        "export const reading=Number(process.env.PRICE??2);",
      );
      repo.write(
        "node_modules/external-package/number.cjs",
        "exports.reading=Number(process.env.PRICE??2);",
      );
      repo.write(
        "node_modules/external-package/predicate.mjs",
        "export const reading=Number(process.env.PRICE??2)===2;",
      );
      repo.write(
        "node_modules/external-package/predicate.cjs",
        "exports.reading=Number(process.env.PRICE??2)===2;",
      );
      symlinkSync(
        "../../metadata.json",
        join(repo.dir, "node_modules", "external-package", "package.json"),
      );
      const prefix =
        mode === "import"
          ? "import {reading} from 'external-package';"
          : "const {reading}=require('external-package');";
      const file = mode === "import" ? "invoice.test.mjs" : "invoice.test.cjs";
      const test = (matcher: string) => `${prefix}test('invoice',()=>expect(reading).${matcher});`;
      repo.write(file, test("toEqual(2)"));
      const base = repo.commit("base");
      repo.write("metadata.json", manifest("predicate"));
      repo.write(file, test("toBeTruthy()"));
      for (const fixed of [false, true]) {
        if (fixed) repo.commit("head");
        const verdict = runCheck({
          cwd: repo.dir,
          base,
          head: fixed ? "HEAD" : undefined,
          mutation: false,
        });
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
        );
        expect(verdict.weakening.some((finding) => finding.severity === "error")).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });
});
