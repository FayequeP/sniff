import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const anchor = "test('anchor',()=>expect(1).toBe(1));";
const test = (body: string) => `${anchor}test('invoice',()=>{${body}});`;
const findings = (base: string, head: string) =>
  analyzeJsTests([{ path: "invoice.test.mjs", base, head }]).map(
    ({ rule, severity }) => `${rule}:${severity}`,
  );
const price = "const price=Number(process.env.PRICE);";
const warn = (before: string, after: string) => {
  const result = findings(before, after);
  expect(result.some((item) => item.endsWith(":warning"))).toBe(true);
  expect(result.some((item) => item.endsWith(":error"))).toBe(false);
};

describe("round-nineteen subject bindings", () => {
  it("warns when a late alias assignment changes to a predicate", () => {
    warn(
      test(`${price}let checked;checked=price;expect(checked).toEqual(2);`),
      test(`${price}let checked;checked=price===2;expect(checked).toBeTruthy();`),
    );
  });

  it("warns even for a real loss when a let subject is reassigned", () => {
    const setup = `${price}let checked;checked=price;`;
    warn(
      test(`${setup}expect(checked).toEqual(2);`),
      test(`${setup}expect(checked).toBeTruthy();`),
    );
  });

  it.each([
    "checked=price;",
    "checked+=0;",
    "checked++;",
    "[checked]=[price];",
    "({checked}={checked:price});",
  ])("warns when an initialized subject is written: %s", (write) => {
    const setup = `${price}let checked=price;${write}`;
    warn(
      test(`${setup}expect(checked).toEqual(2);`),
      test(`${setup}expect(checked).toBeDefined();`),
    );
    const outside = "let checked=0;eval('checked=Number(process.env.PRICE)');";
    warn(
      `${outside}${test("expect(checked).toEqual(2);")}`,
      `${outside}${test("expect(checked).toBeDefined();")}`,
    );
  });

  it("warns when a declaration initializer or kind changes", () => {
    warn(
      test(`${price}const checked=Number(process.env.PRICE);expect(checked).toEqual(2);`),
      test(`${price}const checked=Number(process.env.PRICE)===2;expect(checked).toBeTruthy();`),
    );
    warn(
      test("const checked=Number(process.env.PRICE);expect(checked).toEqual(2);"),
      test("let checked=Number(process.env.PRICE);expect(checked).toBeDefined();"),
    );
    warn(
      test("const checked=Number(process.env.PRICE);expect(checked).toEqual(2);"),
      test("const checked=Number( process.env.PRICE );expect(checked).toBeDefined();"),
    );
  });

  it("warns when an unchanged matcher resolves to a changed initializer", () => {
    warn(
      test("const checked=Number(process.env.PRICE);expect(checked).toEqual(2);"),
      test("const checked=Number(process.env.OTHER);expect(checked).toEqual(2);"),
    );
  });

  it("warns when an unchanged matcher uses a changed reassignment", () => {
    const matcher = "expect(checked).toEqual(2);";
    warn(
      test(`${price}let checked;checked=price;${matcher}`),
      test(`${price}let checked;checked=price===2?2:9;${matcher}`),
    );
  });

  it("warns when the same name resolves to a different lexical declaration", () => {
    const declaration = "const checked=Number(process.env.PRICE);";
    warn(
      test(`${declaration}{${declaration}expect(checked).toEqual(2);}`),
      test(`${declaration}{expect(checked).toBeDefined();}`),
    );
  });

  it("does not mistake a destructured shadow for the outer declaration", () => {
    const outer = "const checked=Number(process.env.PRICE);";
    warn(
      `${outer}${test("{const {checked}={checked:2};expect(checked).toEqual(2);}")}`,
      `${outer}${test("{expect(checked).toBeDefined();}")}`,
    );
  });

  it("does not mistake a function-scoped var for the outer declaration", () => {
    const outer = "const checked=Number(process.env.PRICE);";
    warn(
      `${outer}${test("{var checked=2;}expect(checked).toEqual(2);")}`,
      `${outer}${test("{}expect(checked).toBeDefined();")}`,
    );
  });

  it.each(["function checked(){}", "class checked{}"])(
    "does not mistake a %s shadow for the outer declaration",
    (declaration) => {
      const outer = "const checked=Number(process.env.PRICE);";
      warn(
        `${outer}${test(`{${declaration}expect(checked).toEqual(2);}`)}`,
        `${outer}${test("{expect(checked).toBeDefined();}")}`,
      );
    },
  );

  it("warns when a hook or direct eval may reassign the subject", () => {
    const outer = "let checked=0;beforeEach(()=>{checked=Number(process.env.PRICE);});";
    warn(
      `${outer}${test("expect(checked).toEqual(2);")}`,
      `${outer}${test("expect(checked).toBeDefined();")}`,
    );
    const setup = "let checked=Number(process.env.PRICE);eval('checked=2');";
    warn(
      test(`${setup}expect(checked).toEqual(2);`),
      test(`${setup}expect(checked).toBeDefined();`),
    );
  });

  it("checks identifiers inside compound and computed subjects", () => {
    warn(
      test(`${price}let checked;checked=price;expect(checked+0).toEqual(2);`),
      test(`${price}let checked;checked=price===2?2:9;expect(checked+0).toBeDefined();`),
    );
    const object = "const object={value:Number(process.env.PRICE)};";
    warn(
      test(`${object}let key;key='value';expect(object[key]).toEqual(2);`),
      test(`${object}let key;key='value';expect(object[key]).toBeDefined();`),
    );
  });

  it("warns when a member subject may have been mutated", () => {
    const declaration = "const object={value:Number(process.env.PRICE)};";
    warn(
      test(`${declaration}object.value=2;expect(object.value).toEqual(2);`),
      test(`${declaration}object.value=2;expect(object.value).toBeDefined();`),
    );
    const computed = `${declaration}const key='value';object[key]=2;`;
    warn(
      test(`${computed}expect(object[key]).toEqual(2);`),
      test(`${computed}expect(object[key]).toBeDefined();`),
    );
  });

  it("warns when a subject identifier has no known declaration", () => {
    warn(test("expect(missing()).toEqual(2);"), test("expect(missing()).toBeDefined();"));
  });

  it("requires imported bindings to resolve to the same unchanged declaration", () => {
    const before = `import {checked} from './checked';${test("expect(checked).toEqual(2);")}`;
    const after = `import {checked} from './checked';${test("expect(checked).toBeTruthy();")}`;
    const versions = [{ path: "invoice.test.mjs", base: before, head: after }];
    const module =
      (changed: boolean) => (_from: string, _specifier: string, side: "base" | "head") => ({
        path: "checked.mjs",
        source:
          changed && side === "head" ? "export const checked=true;" : "export const checked=2;",
      });
    const changed = analyzeJsTests(versions, module(true));
    expect(changed.some((item) => item.severity === "warning")).toBe(true);
    expect(changed.some((item) => item.severity === "error")).toBe(false);
    expect(analyzeJsTests(versions, module(false))).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
    expect(
      analyzeJsTests(versions, () => ({
        path: "checked.mjs",
        source: "export let checked=2;",
      })),
    ).toContainEqual(expect.objectContaining({ rule: "assertion_loosened", severity: "error" }));
    expect(analyzeJsTests(versions).some((item) => item.severity === "error")).toBe(false);
    for (const source of [
      "export {checked} from './other';",
      "export let checked=2;checked=3;",
      "export function checked(){return 2};eval('checked=()=>3');",
    ]) {
      const uncertain = analyzeJsTests(versions, () => ({ path: "checked.mjs", source }));
      expect(uncertain.some((item) => item.severity === "warning")).toBe(true);
      expect(uncertain.some((item) => item.severity === "error")).toBe(false);
    }
  });

  it("keeps aliases advisory when another test declares the same name", () => {
    const other = "test('other',()=>{const price=1;const same=price;expect(same).toBe(1);});";
    const alias = `${price}const same=price;`;
    warn(
      `${other}${test(`${alias}expect(same).toEqual(2);`)}`,
      `${other}${test(`${alias}expect(same).toBeDefined();`)}`,
    );
  });

  it("still blocks for unchanged, unwritten declarations and literal subjects", () => {
    for (const expression of ["price", "price+0", "object.value", "2"]) {
      const setup = `${price}const object={value:2};`;
      expect(
        findings(
          test(`${setup}expect(${expression}).toEqual(2);`),
          test(`${setup}expect(${expression}).toBeDefined();`),
        ),
      ).toContain("assertion_loosened:error");
    }
    const mutableDeclaration = "let checked=Number(process.env.PRICE);";
    expect(
      findings(
        test(`${mutableDeclaration}expect(checked).toEqual(2);`),
        test(`${mutableDeclaration}expect(checked).toBeDefined();`),
      ),
    ).toContain("assertion_loosened:error");
  });

  it.each(["changed assignment", "reassigned loss", "changed initializer", "stable control"])(
    "checks %s in live and fixed-head repositories",
    (scenario) => {
      const repo = createRepo();
      try {
        let before = `${price}let checked;checked=price;expect(checked).toEqual(2);`;
        let after = `${price}let checked;checked=price===2;expect(checked).toBeTruthy();`;
        if (scenario === "reassigned loss")
          after = `${price}let checked;checked=price;expect(checked).toBeTruthy();`;
        if (scenario === "changed initializer") {
          before = `${price}const checked=Number(process.env.PRICE);expect(checked).toEqual(2);`;
          after = `${price}const checked=Number(process.env.PRICE)===2;expect(checked).toBeTruthy();`;
        }
        if (scenario === "stable control") {
          before = `${price}expect(price).toEqual(2);`;
          after = `${price}expect(price).toBeDefined();`;
        }
        repo.write("invoice.test.mjs", test(before));
        const base = repo.commit("base");
        repo.write("invoice.test.mjs", test(after));
        repo.commit("head");
        for (const head of [undefined, "HEAD"]) {
          const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
          expect(verdict.error).toBeNull();
          if (scenario === "stable control") {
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
