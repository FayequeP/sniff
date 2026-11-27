import { mkdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo } from "./helpers/repo.js";

describe("mixed-language weakening", () => {
  it("keeps Python and JavaScript findings in live and fixed-head verdicts", {
    timeout: 60_000,
  }, () => {
    const repo = createRepo();
    try {
      const js = (matcher: string) => `test('case',()=>{expect(2).${matcher};expect(3).toBe(3)});`;
      const py = (last: string) => `def test_case():\n    assert 1 == 1\n${last}`;
      repo.write(".gitignore", "node_modules\n");
      repo.write("package.json", JSON.stringify({ devDependencies: { vitest: "*" } }));
      repo.write("vitest.config.mjs", "export default { test: { globals: true } };\n");
      mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
      symlinkSync(
        dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
        join(repo.dir, "node_modules/vitest"),
      );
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
        expect(verdict.census).toMatchObject({
          base: {
            state: "ok",
            tests: [
              {
                file: "case.test.mjs",
                name: "case",
                runner: "vitest",
                status: "passed",
                assertions: 2,
              },
              {
                file: "tests/test_case.py",
                name: "test_case",
                runner: "pytest",
                status: "passed",
                assertions: 2,
              },
            ],
          },
          head: {
            state: "ok",
            tests: [
              {
                file: "case.test.mjs",
                name: "case",
                runner: "vitest",
                status: "passed",
                assertions: 2,
              },
              {
                file: "tests/test_case.py",
                name: "test_case",
                runner: "pytest",
                status: "passed",
                assertions: 1,
              },
            ],
          },
        });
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
