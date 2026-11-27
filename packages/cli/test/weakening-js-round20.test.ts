import { describe, expect, it } from "vitest";
import { analyzeJsTests } from "../src/weakening/js.js";
import { checkStaticJs } from "./helpers/js-weakening.js";
import { createRepo } from "./helpers/repo.js";

const anchor = "test('anchor',()=>expect(1).toBe(1));";
const test = (body: string) => `${anchor}test('invoice',()=>{${body}});`;
const price = "const price=Number(process.env.PRICE);";
const analyze = (base: string, head: string) =>
  analyzeJsTests([{ path: "invoice.test.mjs", base, head }]);
const warning = (before: string, after: string) => {
  const result = analyze(before, after);
  expect(result.some((item) => item.severity === "warning")).toBe(true);
  expect(result.some((item) => item.severity === "error")).toBe(false);
};
const error = (before: string, after: string) => {
  expect(analyze(before, after)).toContainEqual(
    expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
  );
};

describe("round-twenty unchanged-context proof", () => {
  it("warns when an unchanged initializer reads a changed object", () => {
    warning(
      test(
        `${price}const reading={value:price};const checked=reading.value;expect(checked).toEqual(2);`,
      ),
      test(
        `${price}const reading={value:price===2};const checked=reading.value;expect(checked).toBeTruthy();`,
      ),
    );
  });

  it("warns when a preceding assignment changes a local initializer's input", () => {
    warning(
      test(
        `${price}let reading;reading=price;const checked=Number(reading);expect(checked).toEqual(2);`,
      ),
      test(
        `${price}let reading;reading=price===2;const checked=Number(reading);expect(checked).toBeTruthy();`,
      ),
    );
  });

  it("keeps earlier alias changes advisory", () => {
    warning(
      test(`${price}const same=price;expect(price).toEqual(2);`),
      test(`${price}const same=price;expect(price).toBeDefined();expect(same).toBe(2);`),
    );
    warning(
      test(`${price}const same=price;expect(price).toEqual(2);expect(same).toBe(2);`),
      test(`${price}const same=price;expect(price).toBeDefined();expect(same).toBe(2);`),
    );
    warning(
      test(`${price}expect(price).toEqual(2);`),
      test(`${price}expect(price).toBeDefined();expect(price+0).toBe(2);`),
    );
    warning(
      test(`${price}let checked;checked=price;expect(checked).toEqual(2);`),
      test(`${price}let checked;checked=price===2;expect(checked).toBeTruthy();`),
    );
  });

  it("blocks when only the matcher call changes and the subject is identical", () => {
    const before = test(`${price}expect(price).toEqual(2);`);
    const after = test(`${price}expect(price).toBeDefined();`);
    error(before, after);
    error(
      test(`${price}let checked;checked=price;expect(checked).toEqual(2);`),
      test(`${price}let checked;checked=price;expect(checked).toBeTruthy();`),
    );
    warning(
      test(`${price}expect(price).toEqual(2);expect(1).toBe(1);`),
      test(`${price}expect(price).toBeDefined();expect(1).toBe(1);`),
    );
  });

  it("warns if another assertion is strengthened at the same time", () => {
    warning(
      test(`${price}const tax=3;expect(price).toEqual(2);expect(tax).toBeDefined();`),
      test(`${price}const tax=3;expect(price).toBeDefined();expect(tax).toBe(3);`),
    );
  });

  it("ignores whitespace and comments but preserves literal contents", () => {
    error(
      test(`${price}const note='a b';// before\nexpect(price).toEqual(2);`),
      test(
        "const price = Number( process.env.PRICE ); const note = 'a b'; /* after */ expect( price ).toBeDefined();",
      ),
    );
    warning(
      test(`${price}const note='a b';expect(price).toEqual(2);`),
      test(`${price}const note='ab';expect(price).toBeDefined();`),
    );
    warning(
      test(`${price}const note='https://example.test/a';expect(price).toEqual(2);`),
      test(`${price}const note='https://example.test/b';expect(price).toBeDefined();`),
    );
  });

  it("preserves newline-sensitive JavaScript syntax", () => {
    warning(
      test(`${price}const helper=()=>{return\n{x:1};};expect(price).toEqual(2);`),
      test(`${price}const helper=()=>{return {x:1};};expect(price).toBeDefined();`),
    );
  });

  it("ignores changes inside a separate test body", () => {
    const before = `test('other',()=>expect(1).toBe(1));test('invoice',()=>{${price}expect(price).toEqual(2);});`;
    const after = `test('other',()=>expect(2).toBe(2));test('invoice',()=>{${price}expect(price).toBeDefined();});`;
    error(before, after);
    const renamed = after.replace("'other'", "'renamed'");
    error(before, renamed);
  });

  it("warns when a subject's source text or surrounding expression changes", () => {
    warning(
      test(`${price}expect(price).toEqual(2);`),
      test(`${price}expect((price)).toBeDefined();`),
    );
    warning(
      test("let checked=Number(process.env.PRICE);expect(checked).toEqual(2);"),
      test(
        "let checked=Number(process.env.PRICE);(checked=checked===2,expect(checked).toBeTruthy());",
      ),
    );
  });

  it("warns when module or enclosing suite setup changes", () => {
    warning(
      `const reading=2;${test("expect(reading).toEqual(2);")}`,
      `const reading=true;${test("expect(reading).toBeTruthy();")}`,
    );
    warning(
      `describe('outer',()=>{const reading=2;${test("expect(reading).toEqual(2);")}});`,
      `describe('outer',()=>{const reading=true;${test("expect(reading).toBeTruthy();")}});`,
    );
  });

  it("warns when a referenced local module changes", () => {
    const before = `import {checked} from './checked';${test("expect(checked).toEqual(2);")}`;
    const after = `import {checked} from './checked';${test("expect(checked).toBeTruthy();")}`;
    const result = analyzeJsTests(
      [{ path: "invoice.test.mjs", base: before, head: after }],
      (_from, _specifier, side) => ({
        path: "checked.mjs",
        source: side === "base" ? "export const checked=2;" : "export const checked=true;",
      }),
    );
    expect(result.some((item) => item.severity === "warning")).toBe(true);
    expect(result.some((item) => item.severity === "error")).toBe(false);
    const formattingOnly = analyzeJsTests(
      [{ path: "invoice.test.mjs", base: before, head: after }],
      (_from, _specifier, side) => ({
        path: "checked.mjs",
        source:
          side === "base" ? "export const checked=2;" : "export /* note */ const checked = 2;",
      }),
    );
    expect(formattingOnly).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    for (const source of [
      "export {checked} from './other';",
      "import {checked} from './other';export {checked};",
      "export const checked=import('./other');",
      "export const checked=module.require('./other');",
    ]) {
      const dependent = analyzeJsTests(
        [{ path: "invoice.test.mjs", base: before, head: after }],
        () => ({ path: "checked.mjs", source }),
      );
      expect(dependent.some((item) => item.severity === "warning")).toBe(true);
      expect(dependent.some((item) => item.severity === "error")).toBe(false);
    }
  });

  it("warns when CommonJS or dynamic loading prevents a module proof", () => {
    for (const loader of [
      "require('./checked.cjs')",
      "module.require('./checked.cjs')",
      "module['require']('./checked.cjs')",
      "require(moduleName)",
      "import('./checked.cjs')",
    ]) {
      warning(
        `const checked=${loader};${test("expect(checked).toEqual(2);")}`,
        `const checked=${loader};${test("expect(checked).toBeTruthy();")}`,
      );
    }
    const before = `require('vitest');${test("expect(2).toEqual(2);")}`;
    const after = `require('vitest');${test("expect(2).toBeTruthy();")}`;
    warning(before, after);
    expect(
      analyzeJsTests(
        [{ path: "invoice.test.mjs", base: before, head: after }],
        undefined,
        (_from, specifier) => (specifier === "vitest" ? "external" : null),
      ),
    ).toContainEqual(expect.objectContaining({ rule: "assertion_loosened", severity: "error" }));
  });

  it.each(["changed object", "changed alias", "changed commonjs", "single loss"])(
    "checks %s in live and fixed-head repositories",
    (scenario) => {
      const repo = createRepo();
      try {
        let before = `${price}const reading={value:price};const checked=reading.value;expect(checked).toEqual(2);`;
        let after = `${price}const reading={value:price===2};const checked=reading.value;expect(checked).toBeTruthy();`;
        if (scenario === "changed alias") {
          before = `${price}let checked;checked=price;expect(checked).toEqual(2);`;
          after = `${price}let checked;checked=price===2;expect(checked).toBeTruthy();`;
        } else if (scenario === "changed commonjs") {
          before = "const checked=require('./checked.cjs').checked;expect(checked).toEqual(2);";
          after = "const checked=require('./checked.cjs').checked;expect(checked).toBeTruthy();";
          repo.write("checked.cjs", "exports.checked=2;");
        } else if (scenario === "single loss") {
          before = `${price}expect(price).toEqual(2);`;
          after = `${price}expect(price).toBeDefined();`;
        }
        const file = scenario === "changed commonjs" ? "invoice.test.cjs" : "invoice.test.mjs";
        repo.write(file, test(before));
        const base = repo.commit("base");
        repo.write(file, test(after));
        if (scenario === "changed commonjs") repo.write("checked.cjs", "exports.checked=true;");
        repo.commit("head");
        for (const head of [undefined, "HEAD"]) {
          const verdict = checkStaticJs({ cwd: repo.dir, base, head });
          expect(verdict.error).toBeNull();
          if (scenario === "single loss") {
            expect(verdict.status).toBe("fail");
            expect(verdict.weakening).toContainEqual(
              expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
            );
          } else {
            expect(verdict.status).not.toBe("fail");
            expect(verdict.weakening.some((item) => item.severity === "warning")).toBe(true);
            expect(verdict.weakening.some((item) => item.severity === "error")).toBe(false);
          }
        }
      } finally {
        repo.cleanup();
      }
    },
  );
});
