import { describe, expect, it, vi } from "vitest";
import { createClassifier } from "../src/classify.js";
import { computeDiff } from "../src/diff.js";
import type { AssertionRemovalProof } from "../src/weakening/assertion-loss.js";
import { jsWeakening } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

vi.mock("../src/weakening/js-removal.js", async (original) => ({
  ...(await original<typeof import("../src/weakening/js-removal.js")>()),
  removedAssertions: () => {
    throw new Error("injected rule S failure");
  },
}));

const sum = (body: string, extra = "") =>
  `const { sum } = require("./sum");\ndescribe("sum", () => {\n  it("adds", () => {\n${body}\n  });\n${extra}});\n`;
const throws = `  it("throws", () => {\n    expect(() => sum()).toThrow();\n  });\n`;

describe("rule S fails soft", () => {
  it("drops only rule S when its analysis throws", () => {
    const repo = createRepo();
    try {
      repo.write("package.json", JSON.stringify({ private: true, scripts: { test: "jest" } }));
      repo.write("src/sum.js", "exports.sum = (a, b) => a + b;\n");
      repo.write(
        "src/sum.test.js",
        sum("    expect(sum(1, 2)).toBe(3);\n    expect(sum(2, 2)).toBe(4);"),
      );
      repo.write("src/other.test.js", sum("    expect(sum(0, 0)).toBe(0);", throws));
      const base = repo.commit("base");
      repo.write("src/sum.test.js", sum("    expect(sum(1, 2)).toBe(3);"));
      repo.write("src/other.test.js", sum("    expect(sum(0, 0)).toBe(0);"));
      const head = repo.commit("head");
      const proofs: AssertionRemovalProof[] = [];
      const findings = jsWeakening(
        computeDiff({ cwd: repo.dir, base, head }),
        createClassifier(),
        false,
        undefined,
        undefined,
        [],
        undefined,
        proofs,
      );
      expect(proofs).toEqual([]);
      expect(findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            rule: "test_deleted",
            severity: "error",
            test: "src/other.test.js › sum › throws",
          }),
        ]),
      );
    } finally {
      repo.cleanup();
    }
  });
});
