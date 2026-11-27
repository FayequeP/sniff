import { describe, expect, it } from "vitest";
import { analyzeJsTests } from "../src/weakening/js.js";
import { checkStaticJs } from "./helpers/js-weakening.js";
import { createRepo } from "./helpers/repo.js";

const anchor = "test('anchor',()=>expect(1).toBe(1));";
const subject = (assertions: string, alias = false) =>
  `${anchor}test('invoice',()=>{const price=Number(process.env.PRICE),tax=3;${alias ? "const same=price;" : ""}${assertions}});`;
const findings = (base: string, head: string) =>
  analyzeJsTests([{ path: "invoice.test.mjs", base, head }]).map(
    ({ rule, severity }) => `${rule}:${severity}`,
  );
const equality = "expect(price).toEqual(2);";
const defined = "expect(price).toBeDefined();";

describe("round-eighteen matcher identity boundary", () => {
  it("normalizes literal diagnostic messages in retained matchers in both orders", () => {
    for (const message of ["'invoice price'", "`invoice price`"]) {
      const retained = `expect(price,${message}).toBe(2);`;
      for (const after of [defined + retained, retained + defined]) {
        const result = findings(subject(equality), subject(after));
        expect(result.filter((item) => item.startsWith("assertion_loosened:"))).toEqual([]);
      }
      const sameMatcher = `expect(price,${message}).toEqual(2);`;
      expect(findings(subject(equality), subject(sameMatcher))).toEqual([]);
      expect(findings(subject(sameMatcher), subject(equality))).toEqual([]);
    }
  });

  it("warns when a message-bearing loss accompanies another changed assertion", () => {
    const before = "expect(price,'invoice').toEqual(2);expect(tax,'tax').toBeDefined();";
    const after = "expect(price,'new message').toBeDefined();expect(tax,'other').toBe(3);";
    expect(findings(subject(before), subject(after))).toContain("assertion_loosened:warning");
    expect(
      findings(subject(equality), subject("expect(price,'invoice').toBeDefined();")),
    ).toContain("assertion_loosened:error");
  });

  it("warns when an opaque same-subject matcher also changes its message", () => {
    const before = `${equality}expect(price).not.toBe(3);`;
    const after = `${defined}expect(price,'context').not.toBe(3);`;
    expect(findings(subject(before), subject(after))).toContain("assertion_loosened:warning");
  });

  it("warns when a diagnostic message cannot be verified", () => {
    const result = findings(
      subject(equality),
      subject("expect(price,makeMessage()).toBeDefined();"),
    );
    expect(result.some((item) => item.endsWith(":warning"))).toBe(true);
    expect(result.some((item) => item.endsWith(":error"))).toBe(false);
  });

  it.each(["same", "price+0"])(
    "warns when another assertion may retain the subject through %s",
    (other) => {
      const candidate = `expect(${other}).toBe(2);`;
      for (const after of [defined + candidate, candidate + defined]) {
        const result = findings(
          subject(equality, other === "same"),
          subject(after, other === "same"),
        );
        expect(result.some((item) => item.endsWith(":warning"))).toBe(true);
        expect(result.some((item) => item.endsWith(":error"))).toBe(false);
      }
    },
  );

  it.each(["same", "price+0"])(
    "warns when an unchanged assertion may retain the subject through %s",
    (other) => {
      const retained = `expect(${other}).toBe(2);`;
      const result = findings(
        subject(equality + retained, other === "same"),
        subject(defined + retained, other === "same"),
      );
      expect(result.some((item) => item.endsWith(":warning"))).toBe(true);
      expect(result.some((item) => item.endsWith(":error"))).toBe(false);
    },
  );

  it("warns when an unchanged opaque assertion may retain an alias", () => {
    const prefix = "import assert from 'node:assert/strict';";
    const retained = "assert.strictEqual(same,2);";
    const result = findings(
      prefix + subject(equality + retained, true),
      prefix + subject(defined + retained, true),
    );
    expect(result.some((item) => item.endsWith(":warning"))).toBe(true);
    expect(result.some((item) => item.endsWith(":error"))).toBe(false);
  });

  it("treats differently written equal literals as a possible retained alias", () => {
    const retained = "expect(same).toBe(+0);";
    const result = findings(
      subject(`expect(price).toEqual(0);${retained}`, true),
      subject(`${defined}${retained}`, true),
    );
    expect(result.some((item) => item.endsWith(":warning"))).toBe(true);
    expect(result.some((item) => item.endsWith(":error"))).toBe(false);
  });

  it("blocks an unchanged alias subject but warns for a renamed subject", () => {
    for (const [before, after, severity] of [
      ["expect(same).toEqual(2);", "expect(same).toBeDefined();", "error"],
      [equality, "expect(same).toBeDefined();", "warning"],
      [equality, "expect(same).toBe(2);", "warning"],
      [equality, "expect(price+0).toBe(2);", "warning"],
      [
        `${equality}expect(tax).toBeDefined();`,
        "expect(same).toBeDefined();expect(tax).toBe(3);",
        "warning",
      ],
    ] as const) {
      const result = findings(subject(before, true), subject(after, true));
      expect(result).toContain(`assertion_loosened:${severity}`);
      expect(
        result.some((item) => item.endsWith(severity === "error" ? ":warning" : ":error")),
      ).toBe(false);
    }
  });

  it("warns when multiple removed matchers could pair with one head matcher", () => {
    const result = findings(
      subject("expect(price).toEqual(2);expect(price).toEqual(3);"),
      subject(defined),
    );
    expect(result.some((item) => item.endsWith(":warning"))).toBe(true);
    expect(result.some((item) => item.endsWith(":error"))).toBe(false);
  });

  it("warns for a loss next to an added or changed unrelated assertion", () => {
    expect(findings(subject(equality), subject(`${defined}expect(tax).toBe(2);`))).toContain(
      "assertion_loosened:warning",
    );
    expect(
      findings(
        subject(`${equality}expect(tax).toBeDefined();`),
        subject(`${defined}expect(tax).toBe(3);`),
      ),
    ).toContain("assertion_loosened:warning");
  });

  it.each([
    "message retained",
    "message loss",
    "alias",
    "expression",
    "unchanged alias",
    "unchanged expression",
  ])("checks %s in live and fixed-head repositories", (scenario) => {
    const repo = createRepo();
    try {
      let before = equality;
      let after = `${defined}expect(price,'invoice').toBe(2);`;
      if (scenario === "message loss") {
        before = "expect(price,'invoice').toEqual(2);expect(tax).toBeDefined();";
        after = "expect(price,'invoice').toBeDefined();expect(tax).toBe(3);";
      } else if (scenario === "alias") after = `${defined}expect(same).toBe(2);`;
      else if (scenario === "expression") after = `${defined}expect(price+0).toBe(2);`;
      else if (scenario === "unchanged alias") {
        before += "expect(same).toBe(2);";
        after = `${defined}expect(same).toBe(2);`;
      } else if (scenario === "unchanged expression") {
        before += "expect(price+0).toBe(2);";
        after = `${defined}expect(price+0).toBe(2);`;
      }
      const alias = scenario === "alias" || scenario === "unchanged alias";
      repo.write("invoice.test.mjs", subject(before, alias));
      const base = repo.commit("base");
      repo.write("invoice.test.mjs", subject(after, alias));
      repo.commit("head");
      for (const head of [undefined, "HEAD"]) {
        const verdict = checkStaticJs({ cwd: repo.dir, base, head });
        expect(verdict.error).toBeNull();
        if (scenario === "message loss") {
          expect(verdict.status).not.toBe("fail");
          expect(verdict.weakening).toContainEqual(
            expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
          );
          expect(verdict.weakening.some((item) => item.severity === "error")).toBe(false);
        } else if (scenario === "message retained") {
          expect(verdict.status).not.toBe("fail");
          expect(verdict.weakening.some((item) => item.rule === "assertion_loosened")).toBe(false);
        } else {
          expect(verdict.status).not.toBe("fail");
          expect(verdict.weakening.some((item) => item.severity === "warning")).toBe(true);
          expect(verdict.weakening.some((item) => item.severity === "error")).toBe(false);
        }
      }
    } finally {
      repo.cleanup();
    }
  });
});
