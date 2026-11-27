import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo } from "./helpers/repo.js";

describe("mixed-language weakening", () => {
  it("keeps Python and JavaScript findings in live and fixed-head verdicts", () => {
    const repo = createRepo();
    try {
      const js = (matcher: string) => `test('case',()=>{expect(2).${matcher};expect(3).toBe(3)});`;
      const py = (last: string) => `def test_case():\n    assert 1 == 1\n${last}`;
      repo.write("case.test.mjs", js("toEqual(2)"));
      repo.write("tests/test_case.py", py("    assert 2 == 2\n"));
      const base = repo.commit("base");
      repo.write("case.test.mjs", js("toBeDefined()"));
      repo.write("tests/test_case.py", py(""));
      repo.commit("head");

      for (const head of [undefined, "HEAD"]) {
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(verdict.error).toBeNull();
        expect(verdict.status).toBe("fail");
        expect(verdict.weakening).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              file: "case.test.mjs",
              rule: "assertion_loosened",
              severity: "warning",
            }),
            expect.objectContaining({
              file: "tests/test_case.py",
              rule: "assertions_removed",
              severity: "error",
            }),
          ]),
        );
        expect(
          verdict.weakening.some(
            (finding) => finding.file === "case.test.mjs" && finding.severity === "error",
          ),
        ).toBe(false);
      }
    } finally {
      repo.cleanup();
    }
  });
});
