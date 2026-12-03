import { mkdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createClassifier } from "../src/classify.js";
import type { Verdict } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

type Runner = "vitest" | "jest";
type Mode = "working" | "fixed";

const require = createRequire(import.meta.url);
const vitestPackage =
  process.env.SNIFF_TEST_VITEST ?? dirname(require.resolve("vitest/package.json"));
let jestPackage = process.env.SNIFF_TEST_JEST;
if (!jestPackage) {
  try {
    jestPackage = dirname(require.resolve("jest/package.json"));
  } catch {}
}

const packages: Record<Runner, string | undefined> = { vitest: vitestPackage, jest: jestPackage };
const standard = "cases/ordinary.test.js";
const custom = "cases/custom.specimen.js";
const padding =
  'const snapshotMetadata = "unchanged fixture data keeps git rename detection stable across the matcher replacement";\n';
const anchor = 'test("anchor", () => { expect(1).toBe(1); });\n';
const strict = 'test("subject", () => { expect(2 + 2).toBe(4); });\n';
const loose = strict.replace(".toBe(4)", ".toBeDefined()");
const twoStrict =
  'test("subject", () => { expect(2 + 2).toBe(4); expect(2 + 2).toBeGreaterThan(0); });\n';
const twoLoose = twoStrict.replace(".toBe(4)", ".toBeDefined()");
const skippedStrict = strict.replace('test("subject"', 'test.skip("subject"');

let repo: Repo | undefined;

afterEach(() => {
  repo?.cleanup();
  repo = undefined;
});

function project(runner: Runner, file: string, before: string, customConfig = false) {
  repo = createRepo();
  repo.write(".gitignore", "node_modules/\n");
  repo.write(
    "package.json",
    JSON.stringify({
      private: true,
      type: runner === "vitest" ? "module" : "commonjs",
      scripts: { test: runner },
      devDependencies: { [runner]: "*" },
    }),
  );
  if (runner === "vitest") {
    repo.write(
      "vitest.config.mjs",
      customConfig
        ? 'export default { test: { globals: true, include: ["cases/**/*.test.js", "cases/**/*.specimen.js"] } };\n'
        : "export default { test: { globals: true } };\n",
    );
  } else if (customConfig) {
    repo.write(
      "jest.config.cjs",
      'module.exports = { testEnvironment: "node", testMatch: ["**/cases/**/*.test.js", "**/cases/**/*.specimen.js"] };\n',
    );
  }
  repo.write(file, padding + before);
  const base = repo.commit("base");
  const packageDirectory = packages[runner];
  if (!packageDirectory) throw new Error(`${runner} is not installed for the integration test`);
  mkdirSync(join(repo.dir, "node_modules"));
  symlinkSync(packageDirectory, join(repo.dir, "node_modules", runner), "dir");
  return { repo, base };
}

function check(
  fixture: ReturnType<typeof project>,
  mode: Mode,
  beforeFile: string,
  afterFile: string,
  after: string,
) {
  if (beforeFile !== afterFile) fixture.repo.git("mv", beforeFile, afterFile);
  fixture.repo.write(afterFile, padding + after);
  const head = mode === "fixed" ? fixture.repo.commit("head") : undefined;
  if (beforeFile !== afterFile) {
    const diff = fixture.repo.git(
      "diff",
      "--name-status",
      "-M",
      fixture.base,
      ...(head ? [head] : []),
    );
    expect(diff).toMatch(new RegExp(`^R\\d+\\t${beforeFile}\\t${afterFile}$`, "m"));
  }
  const before = fixture.repo.git("status", "--porcelain", "--untracked-files=all");
  const worktrees = fixture.repo.git("worktree", "list", "--porcelain");
  const verdict = runCheck({ cwd: fixture.repo.dir, base: fixture.base, head, mutation: false });
  expect(fixture.repo.git("status", "--porcelain", "--untracked-files=all")).toBe(before);
  expect(fixture.repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
  expect(verdict).toMatchObject({
    base: fixture.base,
    status: expect.any(String),
    error: null,
    census: { base: { state: "ok" }, head: { state: "ok" } },
  });
  return verdict;
}

function testCase(verdict: Verdict, side: "base" | "head", file: string, name = "subject") {
  const item = verdict.census?.[side].tests.find(
    (entry) => entry.file === file && entry.name === name,
  );
  expect(item, `${side}: ${file} ${name}`).toBeDefined();
  return item;
}

function findings(verdict: Verdict, rule: string, severity: "warning" | "error") {
  return verdict.weakening.filter(
    (finding) => finding.rule === rule && finding.severity === severity,
  );
}

describe.each<Runner>(["vitest", "jest"])("%s static and runtime integration", (runner) => {
  describe.skipIf(!packages[runner])("real runner", { timeout: 120_000 }, () => {
    it.each<Mode>(["working", "fixed"])(
      "keeps a proven matcher loosening advisory without site evidence at 1 → 1 (%s)",
      (mode) => {
        const fixture = project(runner, standard, strict);
        const verdict = check(fixture, mode, standard, standard, loose);
        expect(verdict.status, JSON.stringify(verdict)).toBe("pass");
        expect(testCase(verdict, "base", standard)).toMatchObject({
          status: "passed",
          assertions: 1,
        });
        expect(testCase(verdict, "head", standard)).toMatchObject({
          status: "passed",
          assertions: 1,
        });
        expect(findings(verdict, "assertion_loosened", "warning")).toContainEqual(
          expect.objectContaining({ file: standard, test: expect.stringContaining("subject") }),
        );
        expect(findings(verdict, "assertion_loosened", "error")).toEqual([]);
        expect(verdict.weakening.some((finding) => finding.rule === "assertions_removed")).toBe(
          false,
        );
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "keeps the two-assertion matcher case advisory with 2 → 2 counts (%s)",
      (mode) => {
        const verdict = check(
          project(runner, standard, twoStrict),
          mode,
          standard,
          standard,
          twoLoose,
        );
        expect(verdict.status).toBe("pass");
        expect(testCase(verdict, "base", standard)?.assertions).toBe(2);
        expect(testCase(verdict, "head", standard)?.assertions).toBe(2);
        expect(findings(verdict, "assertion_loosened", "warning")).toContainEqual(
          expect.objectContaining({ file: standard, test: expect.stringContaining("subject") }),
        );
        expect(findings(verdict, "assertion_loosened", "error")).toEqual([]);
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "does not block a matcher on a previously skipped test (%s)",
      (mode) => {
        const verdict = check(
          project(runner, standard, anchor + skippedStrict),
          mode,
          standard,
          standard,
          anchor + loose,
        );
        expect(verdict.status).toBe("pass");
        expect(testCase(verdict, "base", standard)?.status).toBe("skipped");
        expect(testCase(verdict, "head", standard)).toMatchObject({
          status: "passed",
          assertions: 1,
        });
        expect(findings(verdict, "assertion_loosened", "warning")).toContainEqual(
          expect.objectContaining({ file: standard, test: expect.stringContaining("subject") }),
        );
        expect(findings(verdict, "assertion_loosened", "error")).toEqual([]);
      },
    );

    it.each([
      ["base", custom, standard],
      ["head", standard, custom],
    ] as const)(
      "uses the %s-only custom discovered test path through a rename",
      (_side, oldPath, newPath) => {
        const classify = createClassifier();
        expect(classify(custom)?.role).toBe("source");
        expect(classify(standard)?.role).toBe("test");
        for (const mode of ["working", "fixed"] as const) {
          const fixture = project(runner, oldPath, strict, true);
          try {
            const verdict = check(fixture, mode, oldPath, newPath, loose);
            expect(verdict.status).toBe("pass");
            expect(testCase(verdict, "base", oldPath)?.assertions).toBe(1);
            expect(testCase(verdict, "head", newPath)?.assertions).toBe(1);
            expect(findings(verdict, "assertion_loosened", "warning")).toContainEqual(
              expect.objectContaining({ file: newPath, test: expect.stringContaining("subject") }),
            );
            expect(findings(verdict, "assertion_loosened", "error")).toEqual([]);
          } finally {
            fixture.repo.cleanup();
            repo = undefined;
          }
        }
      },
    );

    it.each([
      ["test_deleted", anchor],
      ["test_skipped", anchor + skippedStrict],
    ] as const)("keeps static %s advisory while runtime evidence blocks", (rule, after) => {
      for (const mode of ["working", "fixed"] as const) {
        const fixture = project(runner, standard, anchor + strict);
        try {
          const verdict = check(fixture, mode, standard, standard, after);
          expect(verdict.status).toBe("fail");
          expect(testCase(verdict, "base", standard)?.status).toBe("passed");
          if (rule === "test_deleted") {
            expect(verdict.census?.head.tests.some((entry) => entry.name === "subject")).toBe(
              false,
            );
          } else {
            expect(testCase(verdict, "head", standard)?.status).toBe("skipped");
          }
          for (const severity of ["warning", "error"] as const) {
            expect(findings(verdict, rule, severity)).toContainEqual(
              expect.objectContaining({ file: standard, test: expect.stringContaining("subject") }),
            );
          }
        } finally {
          fixture.repo.cleanup();
          repo = undefined;
        }
      }
    });

    it.each<Mode>(["working", "fixed"])("keeps a static-only deletion advisory (%s)", (mode) => {
      const condition = 'process.platform !== "sniff-never"';
      const before = `${anchor}if (${condition}) { ${strict} } else { ${strict} }\n`;
      const after = `${anchor}(0, test)("subject", () => { expect(2 + 2).toBe(4); });\n`;
      const verdict = check(project(runner, standard, before), mode, standard, standard, after);
      expect(verdict.status).toBe("pass");
      expect(testCase(verdict, "base", standard)?.status).toBe("passed");
      expect(testCase(verdict, "head", standard)?.status).toBe("passed");
      expect(findings(verdict, "test_deleted", "warning")).not.toEqual([]);
      expect(findings(verdict, "test_deleted", "error")).toEqual([]);
    });

    if (runner === "jest") {
      it.each<Mode>(["working", "fixed"])("keeps a static-only skip advisory (%s)", (mode) => {
        const after = `${anchor}test.skip = test;\n${skippedStrict}`;
        const verdict = check(
          project(runner, standard, anchor + strict),
          mode,
          standard,
          standard,
          after,
        );
        expect(verdict.status).toBe("pass");
        expect(testCase(verdict, "base", standard)?.status).toBe("passed");
        expect(testCase(verdict, "head", standard)?.status).toBe("passed");
        expect(findings(verdict, "test_skipped", "warning")).toContainEqual(
          expect.objectContaining({ file: standard, test: expect.stringContaining("subject") }),
        );
        expect(findings(verdict, "test_skipped", "error")).toEqual([]);
      });
    }
  });
});
