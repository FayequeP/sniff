import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const anchor = "test('anchor',()=>expect(1).toBe(1));";
const row = "test('extra',()=>expect(1).toBe(1));";
const strong = "expect(price).toEqual(2);";
const loose = "expect(price).toBeDefined();";
const taxLoose = "expect(tax).toBeDefined();";
const taxStrong = "expect(tax).toBe(3);";
const invoice = (assertions: string) =>
  `${anchor}test('invoice',()=>{const price=Number(process.env.PRICE),tax=3;${assertions}});`;
const findings = (base: string, head: string) =>
  analyzeJsTests([{ path: "case.test.mjs", base, head }]).map(
    ({ rule, severity }) => `${rule}:${severity}`,
  );

describe("round-sixteen advisory boundary", () => {
  it("blocks each same-position matcher loosening without netting against stronger assertions", () => {
    const before = invoice(strong + taxLoose);
    expect(findings(before, invoice(loose + taxStrong))).toContain("assertion_loosened:error");
    expect(findings(before, invoice(loose + taxLoose))).toContain("assertion_loosened:error");
    expect(findings(before, invoice(loose + strong + taxLoose))).not.toContain(
      "assertion_loosened:error",
    );
    expect(findings(before, invoice(strong + loose + taxLoose))).not.toContain(
      "assertion_loosened:error",
    );
    expect(findings(before, invoice(taxStrong + loose))).not.toContain("assertion_loosened:error");
    expect(findings(before, invoice(taxStrong + loose))).toContain("assertion_loosened:warning");
    expect(findings(before, invoice(`expect(other).toBeDefined();${taxLoose}`))).not.toContain(
      "assertion_loosened:error",
    );
  });

  const guarded = [
    ["if", `if(enabled){${row}}`],
    ["and", `enabled && ${row}`],
    ["or", `enabled || ${row}`],
    ["nullish", `enabled ?? ${row}`],
    ["logical assignment", `enabled &&= ${row}`],
    ["optional call", `handler?.(${row.slice(0, -1)});`],
    ["optional member", `handler?.[${row.slice(0, -1)}];`],
    ["ternary", `enabled ? ${row.slice(0, -1)} : undefined;`],
    ["suite return", `describe('group',()=>{if(!enabled)return;${row}});`],
    ["suite throw", `describe('group',()=>{if(!enabled)throw Error();${row}});`],
    ["switch", `switch(enabled){case true:${row}break;}`],
    ["try", `try{${row}}catch(error){}`],
  ] as const;

  it.each(guarded)("warns rather than blocking a %s-guarded deletion", (_name, expression) => {
    const result = findings(anchor + expression, anchor);
    expect(result.some((finding) => finding.endsWith(":warning"))).toBe(true);
    expect(result.some((finding) => finding.endsWith(":error"))).toBe(false);
  });

  it("warns when a guard remains but its registration is removed or skipped", () => {
    const before = `${anchor}describe('group',()=>{if(!enabled)return;${row}});`;
    const after = `${anchor}describe('group',()=>{if(!enabled)return;});`;
    const skipped = `${anchor}describe('group',()=>{if(!enabled)return;${row.replace("test(", "test.skip(")}});`;
    for (const head of [after, skipped]) {
      const result = findings(before, head);
      expect(result.some((finding) => finding.endsWith(":warning"))).toBe(true);
      expect(result.some((finding) => finding.endsWith(":error"))).toBe(false);
    }
  });

  it("keeps direct deletion, skip and table loss blocking", () => {
    expect(findings(anchor + row, anchor)).toContain("test_deleted:error");
    expect(findings(anchor + row, anchor + row.replace("test(", "test.skip("))).toContain(
      "test_skipped:error",
    );
    const table = (rows: string) => `test.each(${rows})('case %d',n=>expect(n).toBe(n));`;
    expect(findings(anchor + table("[1,2]"), anchor + table("[1]"))).toContain(
      "test_deleted:error",
    );
  });

  it("does not treat returns inside unrelated methods or helpers as suite guards", () => {
    const declarations =
      "const object={method(){return;}};class Example{method(){throw Error();}}function helper(){return;}";
    expect(findings(declarations + anchor + row, declarations + anchor)).toContain(
      "test_deleted:error",
    );
  });

  it.each([
    "switch(flag){case 1:break;}",
    "for(const value of values){if(value)break;}",
    "while(flag){continue;}",
  ])("keeps a test after a local loop or switch exit direct: %s", (statement) => {
    expect(findings(statement + anchor + row, statement + anchor)).toContain("test_deleted:error");
  });

  it.each([
    ["offset matcher", invoice(strong + taxLoose), invoice(loose + taxStrong), true] as const,
    ...guarded.map(([name, expression]) => [name, anchor + expression, anchor, false] as const),
  ])("checks %s in live and fixed-head repositories", (_name, before, after, blocks) => {
    const repo = createRepo();
    try {
      repo.write("case.test.mjs", before);
      const base = repo.commit("base");
      repo.write("case.test.mjs", after);
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(verdict.error).toBeNull();
        if (blocks) {
          expect(verdict.status).toBe("fail");
          expect(verdict.weakening).toContainEqual(
            expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
          );
        } else {
          expect(verdict.status).not.toBe("fail");
          expect(verdict.weakening.some((finding) => finding.severity === "warning")).toBe(true);
          expect(verdict.weakening.some((finding) => finding.severity === "error")).toBe(false);
        }
      }
    } finally {
      repo.cleanup();
    }
  });
});
