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
        if (head) {
          repo.write("case.test.mjs", "throw new Error('the live tree must not be used');\n");
          repo.write("tests/test_case.py", py("    assert 2 == 2\n"));
        }
        const workingStatus = repo.git("status", "--porcelain", "--untracked-files=all");
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(verdict.error).toBeNull();
        expect(verdict.status).toBe("pass");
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
              test: "tests/test_case.py::test_case",
            }),
            expect.objectContaining({
              file: "tests/test_case.py",
              rule: "assertions_removed",
              severity: "warning",
              test: "test_case",
              detail:
                "Executed assertions fell from 2 to 1. Static assertion loss could not be verified.",
            }),
          ]),
        );
        expect(
          verdict.weakening.some(
            (finding) => finding.file === "case.test.mjs" && finding.severity === "error",
          ),
        ).toBe(false);
        expect(verdict.weakening.some((finding) => finding.severity === "error")).toBe(false);
        expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(workingStatus);
      }
    } finally {
      repo.cleanup();
    }
  });

  it.each(["working", "fixed"] as const)(
    "blocks a corroborated Python loss with unchanged JavaScript (%s)",
    { timeout: 60_000 },
    (mode) => {
      const repo = createRepo();
      try {
        const file = "tests/test_case.py";
        const strong = "def test_case():\n    assert 1 == 1\n    assert 2 == 2\n";
        repo.write(".gitignore", "node_modules\n");
        repo.write("package.json", JSON.stringify({ devDependencies: { vitest: "*" } }));
        repo.write("vitest.config.mjs", "export default { test: { globals: true } };\n");
        repo.write("case.test.mjs", "test('case', () => expect(2).toBe(2));\n");
        repo.write(file, strong);
        mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
        symlinkSync(
          dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
          join(repo.dir, "node_modules/vitest"),
        );
        const base = repo.commit("base");
        repo.write(file, "def test_case():\n    assert 1 == 1\n");
        const head = mode === "fixed" ? repo.commit("head") : undefined;
        if (head) {
          repo.write("case.test.mjs", "throw new Error('the live tree must not be used');\n");
          repo.write(file, strong);
        }
        const workingStatus = repo.git("status", "--porcelain", "--untracked-files=all");

        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(verdict).toMatchObject({
          status: "fail",
          error: null,
          census: {
            base: { state: "ok", tests: [{ file, name: "test_case", assertions: 2 }] },
            head: { state: "ok", tests: [{ file, name: "test_case", assertions: 1 }] },
          },
        });
        expect(verdict.weakening).toEqual([
          expect.objectContaining({
            file,
            rule: "assertions_removed",
            severity: "warning",
            test: `${file}::test_case`,
          }),
          expect.objectContaining({
            file,
            rule: "assertions_removed",
            severity: "error",
            test: "test_case",
            detail:
              "Executed assertions fell from 2 to 1. The test's static assertion loss is corroborated.",
          }),
        ]);
        expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(workingStatus);
        expect(repo.git("worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
      } finally {
        repo.cleanup();
      }
    },
  );
});
