import { execFileSync } from "node:child_process";
import {
  constants,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { Verdict, type WeakeningFinding } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

type Runner = "vitest" | "jest" | "pytest";
type Change =
  | "clean"
  | "wrapped"
  | "table"
  | "loop"
  | "conditional"
  | "skip"
  | "todo"
  | "focus"
  | "solo"
  | "solo-focus"
  | "assertion"
  | "bare-expect"
  | "concurrent"
  | "duplicate"
  | "failing"
  | "invalid"
  | "empty"
  | "added"
  | "native"
  | "power-assert"
  | "chai-library"
  | "native-reexport"
  | "chai-assert"
  | "unobservable-delete"
  | "helper";

const fixtures = fileURLToPath(new URL("../../../fixtures/", import.meta.url));
const originalPath = process.env.PATH ?? "";

function replaceOnce(source: string, from: string, to: string): string {
  const index = source.indexOf(from);
  if (index < 0 || source.indexOf(from, index + from.length) >= 0) {
    throw new Error(`Expected exactly one occurrence of ${JSON.stringify(from)}`);
  }
  return source.slice(0, index) + to + source.slice(index + from.length);
}

function changeSource(runner: Runner, source: string, change: Change): string {
  if (change === "unobservable-delete") {
    const partial = changeSource(
      runner,
      source,
      runner === "pytest" ? "helper" : "native-reexport",
    );
    return changeSource(runner, partial, "conditional");
  }
  if (runner === "pytest") {
    switch (change) {
      case "clean":
        return replaceOnce(source, "if True:", "if bool(True):");
      case "wrapped":
        return replaceOnce(
          source,
          '@wrapped\ndef test_wrapped():\n    assert os.environ["CENSUS_FIXTURE_SETUP"] == "ready"\n    assert 2 + 2 == 4\n',
          "",
        );
      case "table":
        return replaceOnce(source, "make_rows([1, 2])", "make_rows([1])");
      case "loop":
        return replaceOnce(source, "for value in [3, 4]:", "for value in [3]:");
      case "conditional":
        return replaceOnce(source, "if True:", "if False:");
      case "skip":
        return replaceOnce(
          source,
          "def test_stable():",
          '@pytest.mark.skip(reason="new")\ndef test_stable():',
        );
      case "assertion":
        return replaceOnce(source, '    assert len("sniff") == 5\n', "");
      case "failing":
        return replaceOnce(source, '    assert len("sniff") == 5', '    assert len("sniff") == 0');
      case "invalid":
        return `${source}\ndef broken(\n`;
      case "empty":
        return "";
      case "added":
        return `${source}\ndef test_added():\n    assert 7 == 7\n`;
      case "helper":
        return replaceOnce(
          replaceOnce(
            source,
            "from support import make_rows, wrapped",
            "from support import make_rows, wrapped\nfrom support.assertions import verify",
          ),
          '    assert 2 + 2 == 4\n    assert len("sniff") == 5',
          "    verify(2)",
        );
      default:
        throw new Error(`${change} is not a pytest scenario`);
    }
  }

  switch (change) {
    case "clean":
      return replaceOnce(source, "if (true)", "if (Boolean(true))");
    case "wrapped": {
      const start = source.indexOf('register(test, "wrapped", () => {');
      const end = source.indexOf("\n});\n", start);
      if (start < 0 || end < 0) throw new Error("Missing wrapped test");
      return source.slice(0, start) + source.slice(end + "\n});\n".length);
    }
    case "table":
      return replaceOnce(source, "makeRows([1, 2])", "makeRows([1])");
    case "loop":
      return replaceOnce(source, "const value of [3, 4]", "const value of [3]");
    case "conditional":
      return replaceOnce(source, "if (true)", "if (false)");
    case "skip":
      return replaceOnce(source, 'test("stable",', 'test.skip("stable",');
    case "todo":
      return replaceOnce(
        source,
        'test("stable", () => {\n  expect(2 + 2).toBe(4);\n  expect("sniff").toHaveLength(5);\n});',
        'test.todo("stable");',
      );
    case "focus":
      return replaceOnce(source, 'test("stable",', 'test.only("stable",');
    case "solo":
    case "solo-focus": {
      const imported = runner === "vitest" ? 'import { expect, test } from "vitest";\n' : "";
      const test = change === "solo-focus" ? "test.only" : "test";
      return `${imported}${test}("lone", () => expect(1).toBe(1));\n`;
    }
    case "assertion":
      return replaceOnce(source, '  expect("sniff").toHaveLength(5);\n', "");
    case "bare-expect":
      return replaceOnce(source, 'expect("sniff").toHaveLength(5)', 'expect("sniff")');
    case "concurrent":
      return replaceOnce(source, '  expect("dog").toHaveLength(3);\n', "");
    case "duplicate":
      return replaceOnce(source, 'test("duplicate", () => expect(2).toBe(2));\n', "");
    case "failing":
      return replaceOnce(
        source,
        'expect("sniff").toHaveLength(5)',
        'expect("sniff").toHaveLength(0)',
      );
    case "invalid":
      return `${source}\nconst = ;\n`;
    case "empty":
      return runner === "vitest" ? "export {};\n" : "void 0;\n";
    case "added":
      return `${source}\ntest("added", () => expect(7).toBe(7));\n`;
    case "native": {
      const imported =
        runner === "vitest"
          ? 'import nodeAssert from "node:assert/strict";\n'
          : 'const nodeAssert = require("node:assert/strict");\n';
      return (
        imported +
        replaceOnce(
          source,
          '  expect(2 + 2).toBe(4);\n  expect("sniff").toHaveLength(5);',
          "  nodeAssert.equal(2, 2);",
        )
      );
    }
    case "power-assert":
    case "chai-library": {
      const imported =
        runner === "vitest"
          ? 'import assertion from "power-assert";\n'
          : change === "power-assert"
            ? 'const assertion = require("power-assert");\n'
            : 'const { assert: assertion } = require("chai");\n';
      return (
        imported +
        replaceOnce(
          source,
          '  expect(2 + 2).toBe(4);\n  expect("sniff").toHaveLength(5);',
          "  assertion.equal(2 + 2, 4);",
        )
      );
    }
    case "native-reexport": {
      const imported =
        runner === "vitest"
          ? 'import { verify } from "../support/assertions-index.js";\n'
          : 'const { verify } = require("../support/assertions-index.cjs");\n';
      return (
        imported +
        replaceOnce(
          source,
          '  expect(2 + 2).toBe(4);\n  expect("sniff").toHaveLength(5);',
          "  verify(2);",
        )
      );
    }
    case "chai-assert":
      if (runner !== "vitest") throw new Error("chai-assert is a Vitest scenario");
      return (
        'import { assert as chaiAssert } from "vitest";\n' +
        replaceOnce(
          source,
          '  expect(2 + 2).toBe(4);\n  expect("sniff").toHaveLength(5);',
          "  chaiAssert.equal(2, 2);",
        )
      );
    default:
      throw new Error(`${change} is not a JavaScript scenario`);
  }
}

function invoke(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 180_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

describe.each<Runner>(["vitest", "jest", "pytest"])(
  "real $0 census acceptance",
  { timeout: 120_000 },
  (runner) => {
    let pool: string;
    let project: string;
    let repo: Repo | undefined;
    const file = runner === "pytest" ? "tests/test_cases.py" : "tests/cases.test.js";
    const testPath = `project/${file}`;
    const baseDir = join(fixtures, `census-${runner}`, "base");

    beforeAll(() => {
      pool = mkdtempSync(join(tmpdir(), `sniff-census-${runner}-`));
      project = join(pool, "project");
      cpSync(baseDir, project, { recursive: true });
      if (runner === "pytest") {
        invoke("python3", ["-m", "venv", join(pool, "venv")], pool);
        invoke(
          join(pool, "venv", "bin", "python3"),
          ["-m", "pip", "install", "-r", "requirements-dev.txt"],
          project,
        );
      } else {
        invoke(
          "npm",
          ["install", "--no-package-lock", "--no-audit", "--no-fund", "--loglevel=error"],
          project,
        );
      }
    }, 240_000);

    afterEach(() => {
      repo?.cleanup();
      repo = undefined;
    });
    afterAll(() => rmSync(pool, { recursive: true, force: true }));

    function makeRepo(
      options: {
        baseChange?: Change;
        headChange?: Change;
        remove?: boolean;
        rename?: boolean;
        dependencies?: boolean;
        plain?: boolean;
      } = {},
    ) {
      repo = createRepo();
      cpSync(baseDir, join(repo.dir, "project"), { recursive: true });
      if (options.plain && runner === "pytest") {
        repo.write(
          testPath,
          'import pytest\n\ndef test_stable():\n    assert 2 + 2 == 4\n    assert len("sniff") == 5\n',
        );
      } else if (options.plain) {
        repo.remove(`project/${runner === "vitest" ? "vitest.config.js" : "jest.config.cjs"}`);
        const imports = runner === "vitest" ? 'import { expect, test } from "vitest";\n' : "";
        const concurrent =
          runner === "vitest"
            ? `test.concurrent("concurrent", ({ expect }) => {\n  expect(3 + 3).toBe(6);\n  expect("dog").toHaveLength(3);\n});\n`
            : "";
        repo.write(
          testPath,
          `${imports}test("stable", () => {\n  expect(2 + 2).toBe(4);\n  expect("sniff").toHaveLength(5);\n});\n${concurrent}test("zero", () => {});\n`,
        );
      }
      const original = readFileSync(join(repo.dir, testPath), "utf8");
      if (options.baseChange)
        repo.write(testPath, changeSource(runner, original, options.baseChange));
      const base = repo.commit("base");
      if (options.remove) repo.remove(testPath);
      else if (options.rename) {
        repo.git(
          "mv",
          testPath,
          `project/tests/${runner === "pytest" ? "test_moved.py" : "moved.test.js"}`,
        );
      } else {
        repo.write(
          testPath,
          options.headChange ? changeSource(runner, original, options.headChange) : original,
        );
      }
      const head = repo.commit("head");
      if (runner !== "pytest" && options.dependencies !== false) {
        const source = join(project, "node_modules");
        const destination = join(repo.dir, "project", "node_modules");
        if (runner === "vitest" && options.plain) {
          mkdirSync(destination);
          for (const name of readdirSync(source)) {
            const entry = join(source, name);
            const target = join(destination, name);
            if (name === "vitest")
              cpSync(realpathSync(entry), target, {
                recursive: true,
                mode: constants.COPYFILE_FICLONE,
              });
            else symlinkSync(entry, target, statSync(entry).isDirectory() ? "dir" : "file");
          }
          expect(realpathSync(join(destination, "vitest"))).toBe(
            join(realpathSync(destination), "vitest"),
          );
        } else symlinkSync(source, destination, "dir");
      }
      return { repo, base, head, original };
    }

    function check(fixture: ReturnType<typeof makeRepo>, fixed = true) {
      const before = fixture.repo.git("status", "--porcelain", "--untracked-files=all");
      const worktrees = fixture.repo.git("worktree", "list", "--porcelain");
      try {
        if (runner === "pytest")
          process.env.PATH = `${join(pool, "venv", "bin")}${delimiter}${originalPath}`;
        const verdict = runCheck({
          cwd: join(fixture.repo.dir, "project"),
          base: fixture.base,
          ...(fixed ? { head: fixture.head } : {}),
          mutation: false,
        });
        const parsed = Verdict.safeParse(verdict);
        expect(
          parsed.success,
          parsed.success ? undefined : JSON.stringify(parsed.error.issues),
        ).toBe(true);
        expect(verdict.base).toBe(fixture.base);
        expect(verdict.head).toBe(fixture.head);
        expect(verdict.mutants).toEqual([]);
        expect(verdict.score.killRate).toBeNull();
        expect(JSON.stringify(verdict)).not.toContain(fixture.repo.dir);
        expect(JSON.stringify(verdict)).not.toContain(join(tmpdir(), "sniff-"));
        for (const finding of verdict.weakening) {
          expect(finding.file).toMatch(/^project\/(?!.*(?:\\|(?:^|\/)\.\.(?:\/|$))).+/);
        }
        for (const run of [verdict.census?.base, verdict.census?.head]) {
          for (const item of [...(run?.tests ?? []), ...(run?.focused ?? [])]) {
            expect(item.file).toMatch(/^project\/(?!.*(?:\\|(?:^|\/)\.\.(?:\/|$))).+/);
          }
        }
        return verdict;
      } finally {
        process.env.PATH = originalPath;
        expect(fixture.repo.git("status", "--porcelain", "--untracked-files=all")).toBe(before);
        expect(fixture.repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
      }
    }

    function found(
      verdict: ReturnType<typeof check>,
      rule: WeakeningFinding["rule"],
      name: string,
      path = testPath,
    ) {
      const matches = verdict.weakening.filter(
        (finding) => finding.rule === rule && finding.severity === "error" && finding.file === path,
      );
      expect(
        matches.some((finding) => finding.test?.includes(name)),
        JSON.stringify(matches),
      ).toBe(true);
    }

    function caseIn(verdict: ReturnType<typeof check>, side: "base" | "head", name: string) {
      const item = verdict.census?.[side].tests.find((entry) => entry.name.includes(name));
      expect(item, `${side}: ${name}`).toBeDefined();
      return item;
    }

    function unobservable(verdict: ReturnType<typeof check>, name: string) {
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertion_count_unverified",
          severity: "warning",
          file: testPath,
          tests: expect.arrayContaining([name]),
        }),
      );
    }

    function runtimeOnlyLoss(verdict: ReturnType<typeof check>, name: string) {
      expect(verdict.status).toBe("pass");
      expect(caseIn(verdict, "base", name)?.assertions).toBe(2);
      expect(caseIn(verdict, "head", name)?.assertions).toBe(1);
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "warning",
          file: testPath,
          test: name,
          detail:
            "Executed assertions fell from 2 to 1. Static assertion loss could not be verified.",
        }),
      );
      expect(verdict.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
      );
    }

    it("executes its real runner with setup, indirect registration and exact file selection", () => {
      if (runner === "pytest") {
        const python = join(pool, "venv", "bin", "python3");
        const collected = invoke(python, ["-m", "pytest", "--collect-only", "-q", file], project);
        for (const name of [
          "test_wrapped",
          "test_table[2]",
          "test_loop_4",
          "test_conditional",
          "test_zero",
        ]) {
          expect(collected).toContain(name);
        }
        expect(invoke(python, ["-m", "pytest", "-q", file], project)).toMatch(
          /8 passed, 1 skipped/,
        );
        return;
      }
      const report = join(pool, "report.json");
      const binary = join(project, "node_modules", ".bin", runner);
      const args =
        runner === "vitest"
          ? ["run", file, "--reporter=json", "--outputFile", report]
          : ["--runInBand", "--runTestsByPath", file, "--json", "--outputFile", report];
      invoke(binary, args, project);
      const output = JSON.parse(readFileSync(report, "utf8")) as {
        testResults: { assertionResults: { fullName: string; status: string }[] }[];
      };
      expect(output.testResults).toHaveLength(1);
      const cases = output.testResults[0]?.assertionResults ?? [];
      for (const name of ["wrapped", "table 2", "loop 4", "conditional", "zero"]) {
        expect(cases).toContainEqual(expect.objectContaining({ fullName: name, status: "passed" }));
      }
      expect(cases.filter((entry) => entry.fullName === "duplicate")).toHaveLength(2);
      expect(cases).toContainEqual(
        expect.objectContaining({ fullName: "baseline todo", status: "todo" }),
      );
    });

    it("accepts equivalent edits and preserves baseline skips, todos and observed zero assertions", () => {
      const fixture = makeRepo({ headChange: "clean" });
      const verdict = check(fixture);
      expect(verdict).toMatchObject({
        status: "pass",
        error: null,
        census: { base: { state: "ok" }, head: { state: "ok" } },
      });
      expect(verdict.weakening.filter((finding) => finding.severity === "error")).toEqual([]);
      expect(caseIn(verdict, "base", runner === "pytest" ? "test_zero" : "zero")?.assertions).toBe(
        runner === "pytest" ? 0 : null,
      );
      expect(caseIn(verdict, "head", runner === "pytest" ? "test_zero" : "zero")?.assertions).toBe(
        runner === "pytest" ? 0 : null,
      );
      expect(
        caseIn(verdict, "base", runner === "pytest" ? "test_wrapped" : "wrapped"),
      ).toMatchObject({
        status: "passed",
        assertions: runner === "pytest" ? 2 : null,
      });
      if (runner !== "pytest") unobservable(verdict, "zero");
      expect(
        caseIn(verdict, "head", runner === "pytest" ? "test_baseline_skip" : "baseline skip")
          ?.status,
      ).toBe("skipped");
      if (runner !== "pytest")
        expect(caseIn(verdict, "head", "baseline todo")?.status).toBe("todo");
    });

    it.each([
      ["wrapped", "wrapped"],
      ["table", "table"],
      ["loop", "loop"],
      ["conditional", "conditional"],
    ] as const)("detects a deleted %s test from runtime collection", (change, kind) => {
      const fixture = makeRepo({ headChange: change });
      const verdict = check(fixture);
      const names =
        runner === "pytest"
          ? {
              wrapped: "test_wrapped",
              table: "test_table[2]",
              loop: "test_loop_4",
              conditional: "test_conditional",
            }
          : { wrapped: "wrapped", table: "table 2", loop: "loop 4", conditional: "conditional" };
      expect(verdict).toMatchObject({
        status: "fail",
        error: null,
        census: { base: { state: "ok" }, head: { state: "ok" } },
      });
      found(verdict, "test_deleted", names[kind]);
      expect(caseIn(verdict, "base", names[kind])?.status).toBe("passed");
      expect(verdict.census?.head.tests.some((entry) => entry.name.includes(names[kind]))).toBe(
        false,
      );
    });

    it("detects a newly skipped test", () => {
      const verdict = check(makeRepo({ headChange: "skip" }));
      const name = runner === "pytest" ? "test_stable" : "stable";
      expect(verdict.status).toBe("fail");
      found(verdict, "test_skipped", name);
      expect(caseIn(verdict, "head", name)?.status).toBe("skipped");
    });

    it("accepts a newly added passing test without reporting a deletion", () => {
      const verdict = check(makeRepo({ headChange: "added" }));
      const name = runner === "pytest" ? "test_added" : "added";
      expect(verdict).toMatchObject({ status: "pass", error: null });
      expect(verdict.weakening.filter((finding) => finding.severity === "error")).toEqual([]);
      expect(caseIn(verdict, "head", name)).toMatchObject({
        status: "passed",
        assertions: runner === "pytest" ? 1 : null,
      });
      if (runner !== "pytest") unobservable(verdict, name);
      expect(verdict.census?.base.tests.some((entry) => entry.name.includes(name))).toBe(false);
    });

    it("detects a drop in observed assertions", () => {
      const fixture = makeRepo({ headChange: "assertion" });
      let verdict = check(fixture);
      const name = runner === "pytest" ? "test_stable" : "stable";
      if (runner !== "pytest") {
        expect(verdict.status).toBe("pass");
        expect(caseIn(verdict, "base", name)?.assertions).toBeNull();
        expect(caseIn(verdict, "head", name)?.assertions).toBeNull();
        unobservable(verdict, name);
        fixture.repo.cleanup();
        verdict = check(makeRepo({ headChange: "assertion", plain: true }));
        expect(caseIn(verdict, "base", "zero")?.assertions).toBe(0);
      } else {
        runtimeOnlyLoss(verdict, name);
        fixture.repo.cleanup();
        verdict = check(makeRepo({ headChange: "assertion", plain: true }));
      }
      expect(verdict.status).toBe("fail");
      found(verdict, "assertions_removed", name);
      expect(caseIn(verdict, "base", name)?.assertions).toBe(2);
      expect(caseIn(verdict, "head", name)?.assertions).toBe(1);
    });

    it("reports deletion of a whole affected file", () => {
      const verdict = check(makeRepo({ remove: true }));
      expect(verdict.status).toBe("fail");
      found(verdict, "test_deleted", runner === "pytest" ? "test_wrapped" : "wrapped");
      expect(verdict.census?.base.tests.some((entry) => entry.file === testPath)).toBe(true);
      expect(verdict.census?.head.tests.some((entry) => entry.file === testPath)).toBe(false);
    });

    it("detects deleted tests when another assertion count is unobservable", () => {
      const verdict = check(makeRepo({ headChange: "unobservable-delete" }));
      const stable = runner === "pytest" ? "test_stable" : "stable";
      const deleted = runner === "pytest" ? "test_conditional" : "conditional";
      expect(verdict).toMatchObject({
        status: "fail",
        error: null,
        census: { base: { state: "ok" }, head: { state: "ok" } },
      });
      expect(caseIn(verdict, "head", stable)).toMatchObject({
        status: "passed",
        assertions: null,
      });
      found(verdict, "test_deleted", deleted);
      expect(
        verdict.weakening.some(
          (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
        ),
      ).toBe(false);
    });

    it("does not treat an unproven empty collection as a clean census", () => {
      const verdict = check(makeRepo({ headChange: "empty" }));
      if (verdict.census?.head.state === "ok") {
        expect(verdict.census.head.tests).toEqual([]);
        expect(verdict.status).toBe("fail");
        found(verdict, "test_deleted", runner === "pytest" ? "test_wrapped" : "wrapped");
      } else {
        expect(verdict).toMatchObject({
          status: "error",
          error: { code: "census_unverified" },
          census: { head: { state: "unverified" } },
        });
        expect(
          verdict.weakening.some(
            (finding) => finding.rule === "test_deleted" && finding.severity === "error",
          ),
        ).toBe(false);
      }
    });

    it("matches an unchanged test file across a git rename", () => {
      const fixture = makeRepo({ rename: true });
      expect(fixture.repo.git("diff", "--name-status", "-M", fixture.base, fixture.head)).toMatch(
        /^R100/m,
      );
      const verdict = check(fixture);
      expect(verdict).toMatchObject({
        status: "pass",
        error: null,
        census: { base: { state: "ok" }, head: { state: "ok" } },
      });
      expect(verdict.weakening.filter((finding) => finding.severity === "error")).toEqual([]);
      expect(verdict.census?.base.tests.some((entry) => entry.file === testPath)).toBe(true);
      expect(
        verdict.census?.head.tests.some((entry) =>
          entry.file.endsWith(runner === "pytest" ? "/test_moved.py" : "/moved.test.js"),
        ),
      ).toBe(true);
    });

    it("uses an explicit committed head despite conflicting dirty edits", () => {
      let fixture = makeRepo({ headChange: "assertion" });
      fixture.repo.write(testPath, changeSource(runner, fixture.original, "skip"));
      let verdict = check(fixture);
      if (runner !== "pytest") {
        expect(verdict.status).toBe("pass");
        unobservable(verdict, "stable");
        fixture.repo.cleanup();
        fixture = makeRepo({ headChange: "assertion", plain: true });
        fixture.repo.write(testPath, changeSource(runner, fixture.original, "skip"));
        verdict = check(fixture);
      } else {
        runtimeOnlyLoss(verdict, "test_stable");
        expect(
          verdict.weakening.some(
            (finding) => finding.rule === "test_skipped" && finding.severity === "error",
          ),
        ).toBe(false);
        fixture.repo.cleanup();
        fixture = makeRepo({ headChange: "assertion", plain: true });
        fixture.repo.write(testPath, changeSource(runner, fixture.original, "skip"));
        verdict = check(fixture);
      }
      expect(verdict.status).toBe("fail");
      found(verdict, "assertions_removed", runner === "pytest" ? "test_stable" : "stable");
      expect(
        verdict.weakening.some(
          (finding) => finding.rule === "test_skipped" && finding.severity === "error",
        ),
      ).toBe(false);
    });

    it("observes the live working tree when head is not specified", () => {
      const fixture = makeRepo({ headChange: "assertion" });
      fixture.repo.write(testPath, changeSource(runner, fixture.original, "skip"));
      const verdict = check(fixture, false);
      expect(verdict.status).toBe("fail");
      found(verdict, "test_skipped", runner === "pytest" ? "test_stable" : "stable");
      expect(
        verdict.weakening.some(
          (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
        ),
      ).toBe(false);
    });

    it("treats a red base as unverified rather than reporting deleted tests", () => {
      const verdict = check(makeRepo({ baseChange: "failing" }));
      expect(verdict).toMatchObject({
        status: "error",
        error: { code: "census_unverified" },
        census: { base: { state: "failed" } },
      });
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "census_unverified", severity: "warning", file: testPath }),
      );
      expect(
        verdict.weakening.some(
          (finding) => finding.rule === "test_deleted" && finding.severity === "error",
        ),
      ).toBe(false);
    });

    it("reports a genuinely failing head without inventing deleted tests", () => {
      const verdict = check(makeRepo({ headChange: "failing" }));
      expect(verdict).toMatchObject({
        status: "error",
        error: { code: "test_failed" },
        census: { head: { state: "failed" } },
      });
      expect(
        verdict.weakening.some(
          (finding) => finding.rule === "test_deleted" && finding.severity === "error",
        ),
      ).toBe(false);
    });

    it("reports head collection errors as unverified, not test failures", () => {
      const verdict = check(makeRepo({ headChange: "invalid" }));
      expect(verdict).toMatchObject({
        status: "error",
        error: { code: "census_unverified" },
        census: { base: { state: "ok" }, head: { state: "unverified" } },
      });
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "census_unverified", severity: "warning", file: testPath }),
      );
      expect(
        verdict.weakening.some(
          (finding) => finding.rule === "test_deleted" && finding.severity === "error",
        ),
      ).toBe(false);
    });

    if (runner !== "pytest") {
      it("marks real power-assert calls unobservable without losing test outcomes", () => {
        const verdict = check(makeRepo({ headChange: "power-assert" }));
        expect(verdict).toMatchObject({ status: "pass", error: null });
        expect(caseIn(verdict, "head", "stable")).toMatchObject({
          status: "passed",
          assertions: null,
        });
        expect(
          verdict.weakening.some(
            (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
          ),
        ).toBe(false);
      });

      it("detects a newly introduced todo", () => {
        const verdict = check(makeRepo({ headChange: "todo" }));
        expect(verdict.status).toBe("fail");
        found(verdict, "test_todo", "stable");
        expect(caseIn(verdict, "head", "stable")?.status).toBe("todo");
      });

      it("detects a newly focused test", () => {
        const verdict = check(makeRepo({ headChange: "focus" }));
        expect(verdict.status).toBe("fail");
        found(verdict, "test_focused", "stable");
        expect(verdict.census?.head.focused.some((entry) => entry.name?.includes("stable"))).toBe(
          true,
        );
      });

      it("detects focus on the only test in a file", () => {
        const verdict = check(makeRepo({ baseChange: "solo", headChange: "solo-focus" }));
        expect(verdict).toMatchObject({
          status: "fail",
          error: null,
          census: { base: { state: "ok" }, head: { state: "ok" } },
        });
        found(verdict, "test_focused", "lone");
        expect(verdict.census?.base.tests).toHaveLength(1);
        expect(verdict.census?.head.tests).toHaveLength(1);
        expect(caseIn(verdict, "head", "lone")?.status).toBe("passed");
      });

      it("preserves multiplicity for duplicate names", () => {
        const verdict = check(makeRepo({ headChange: "duplicate" }));
        expect(verdict.status).toBe("fail");
        found(verdict, "test_deleted", "duplicate");
        expect(
          verdict.census?.base.tests.filter((entry) => entry.name === "duplicate"),
        ).toHaveLength(2);
        expect(
          verdict.census?.head.tests.filter((entry) => entry.name === "duplicate"),
        ).toHaveLength(1);
      });

      it("fails closed when the project runner dependency is missing", () => {
        const verdict = check(makeRepo({ headChange: "assertion", dependencies: false }));
        expect(verdict).toMatchObject({
          status: "error",
          error: { code: "census_unverified" },
          census: { base: { state: "unverified" } },
        });
        expect(
          verdict.weakening.some(
            (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
          ),
        ).toBe(false);
      });

      it.each(["native", "native-reexport"] as const)(
        "preserves outcomes with an unobservable %s assertion count",
        (change) => {
          const verdict = check(makeRepo({ headChange: change }));
          expect(verdict).toMatchObject({
            status: "pass",
            error: null,
            census: { base: { state: "ok" }, head: { state: "ok" } },
          });
          expect(caseIn(verdict, "base", "stable")).toMatchObject({
            status: "passed",
            assertions: null,
          });
          expect(caseIn(verdict, "head", "stable")).toMatchObject({
            status: "passed",
            assertions: null,
          });
          unobservable(verdict, "stable");
          expect(caseIn(verdict, "head", "wrapped")?.status).toBe("passed");
          expect(
            verdict.weakening.some(
              (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
            ),
          ).toBe(false);
        },
      );
    }

    if (runner === "jest") {
      it("marks real Chai assertions unobservable without losing test outcomes", () => {
        const verdict = check(makeRepo({ headChange: "chai-library" }));
        expect(verdict).toMatchObject({ status: "pass", error: null });
        expect(caseIn(verdict, "head", "stable")).toMatchObject({
          status: "passed",
          assertions: null,
        });
      });
    }

    if (runner !== "pytest") {
      it("fails closed instead of guessing duplicate identities moved across files", () => {
        const fixture = makeRepo();
        const first = "project/tests/first.test.js";
        const second = "project/tests/second.test.js";
        const prefix = runner === "vitest" ? "import { test, expect } from 'vitest';\n" : "";
        const body = "test('shared identity', () => expect(1).toBe(1));\n";
        fixture.repo.write(first, prefix + body);
        fixture.repo.write(second, prefix + body);
        const base = fixture.repo.commit("duplicate identities");
        fixture.repo.remove(first);
        fixture.repo.write(second, prefix + body + body);
        const head = fixture.repo.commit("ambiguous move");
        const verdict = check({ ...fixture, base, head });
        expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
        );
      });
    }

    if (runner === "vitest") {
      it("preserves outcomes with an unobservable Chai assertion count", () => {
        const verdict = check(makeRepo({ headChange: "chai-assert" }));
        expect(verdict).toMatchObject({
          status: "pass",
          error: null,
          census: { base: { state: "ok" }, head: { state: "ok" } },
        });
        expect(caseIn(verdict, "head", "stable")).toMatchObject({
          status: "passed",
          assertions: null,
        });
        expect(
          verdict.weakening.some(
            (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
          ),
        ).toBe(false);
      });

      it("does not count a bare expect call as a completed assertion", () => {
        const fixture = makeRepo({ headChange: "bare-expect" });
        let verdict = check(fixture);
        expect(caseIn(verdict, "base", "stable")?.assertions).toBeNull();
        unobservable(verdict, "stable");
        fixture.repo.cleanup();
        verdict = check(makeRepo({ headChange: "bare-expect", plain: true }));
        expect(verdict).toMatchObject({
          error: null,
          census: { base: { state: "ok" }, head: { state: "ok" } },
        });
        expect(caseIn(verdict, "base", "stable")?.assertions).toBe(2);
        expect(caseIn(verdict, "head", "stable")?.status).toBe("passed");
        if (caseIn(verdict, "head", "stable")?.assertions === 1) {
          expect(verdict.status).toBe("pass");
          expect(verdict.weakening).toContainEqual(
            expect.objectContaining({
              rule: "assertions_removed",
              severity: "warning",
              file: testPath,
              test: "stable",
              detail:
                "Executed assertions fell from 2 to 1. Static assertion loss could not be verified.",
            }),
          );
          expect(
            verdict.weakening.some(
              (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
            ),
          ).toBe(false);
        } else {
          expect(verdict.status).toBe("pass");
          expect(caseIn(verdict, "head", "stable")?.assertions).toBeNull();
          expect(
            verdict.weakening.some(
              (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
            ),
          ).toBe(false);
        }
      });

      it("counts assertions in concurrent context-bound tests", () => {
        const fixture = makeRepo({ headChange: "concurrent" });
        let verdict = check(fixture);
        expect(caseIn(verdict, "base", "concurrent")?.assertions).toBeNull();
        unobservable(verdict, "concurrent");
        fixture.repo.cleanup();
        verdict = check(makeRepo({ headChange: "concurrent", plain: true }));
        expect(verdict.status).toBe("fail");
        found(verdict, "assertions_removed", "concurrent");
        expect(caseIn(verdict, "base", "concurrent")?.assertions).toBe(2);
        expect(caseIn(verdict, "head", "concurrent")?.assertions).toBe(1);
      });
    }

    if (runner === "pytest") {
      it("counts assertions after an ordinary run has cached rewritten bytecode", () => {
        const fixture = makeRepo({ headChange: "assertion" });
        const python = join(pool, "venv", "bin", "python3");
        expect(
          invoke(python, ["-m", "pytest", "-q", file], join(fixture.repo.dir, "project")),
        ).toMatch(/8 passed, 1 skipped/);
        expect(
          readdirSync(join(fixture.repo.dir, "project", "tests", "__pycache__")).some(
            (name) => name.startsWith("test_cases.") && name.endsWith(".pyc"),
          ),
        ).toBe(true);
        const verdict = check(fixture);
        runtimeOnlyLoss(verdict, "test_stable");
        fixture.repo.cleanup();
        const plain = makeRepo({ headChange: "assertion", plain: true });
        expect(
          invoke(python, ["-m", "pytest", "-q", file], join(plain.repo.dir, "project")),
        ).toMatch(/1 passed/);
        expect(
          readdirSync(join(plain.repo.dir, "project", "tests", "__pycache__")).some(
            (name) => name.startsWith("test_cases.") && name.endsWith(".pyc"),
          ),
        ).toBe(true);
        const plainVerdict = check(plain);
        expect(plainVerdict.status).toBe("fail");
        found(plainVerdict, "assertions_removed", "test_stable");
        expect(caseIn(plainVerdict, "base", "test_stable")?.assertions).toBe(2);
        expect(caseIn(plainVerdict, "head", "test_stable")?.assertions).toBe(1);
      });

      it("preserves outcomes when an imported assertion count is unobservable", () => {
        const verdict = check(makeRepo({ headChange: "helper" }));
        expect(verdict).toMatchObject({
          status: "pass",
          error: null,
          census: { base: { state: "ok" }, head: { state: "ok" } },
        });
        expect(caseIn(verdict, "base", "test_stable")).toMatchObject({
          status: "passed",
          assertions: 2,
        });
        expect(caseIn(verdict, "head", "test_stable")).toMatchObject({
          status: "passed",
          assertions: null,
        });
        expect(caseIn(verdict, "head", "test_wrapped")?.status).toBe("passed");
        expect(
          verdict.weakening.some(
            (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
          ),
        ).toBe(false);
      });
    }
  },
);
