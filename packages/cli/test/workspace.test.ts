import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { GitError } from "../src/diff.js";
import { withWorkspace } from "../src/workspace.js";
import { cannedReport, installFakeStryker } from "./helpers/fake-stryker.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const hasMutmut =
  spawnSync("python3", ["-I", "-c", "import mutmut"], { encoding: "utf8" }).status === 0;
const vitestPackage = dirname(createRequire(import.meta.url).resolve("vitest/package.json"));

let repo: Repo;
let base: string;

beforeEach(() => {
  repo = createRepo();
  repo.write(".gitignore", "node_modules\n");
  repo.write("pkg/src/f.ts", "export const f = 1;\n");
  base = repo.commit("base");
});

afterEach(() => repo.cleanup());

const root = () => realpathSync(repo.dir);
const worktrees = () => repo.git("worktree", "list", "--porcelain").match(/^worktree /gm)?.length;

describe("withWorkspace", () => {
  it("uses the live tree when no head is given", () => {
    expect(withWorkspace(root(), join(repo.dir, "pkg"), undefined, (at) => at)).toEqual({
      root: root(),
      cwd: join(root(), "pkg"),
    });
  });

  it("runs on a detached checkout of the head with the live node_modules mirrored", () => {
    repo.write("pkg/src/f.ts", "export const f = 2;\n");
    repo.write("other/index.js", "");
    const head = repo.commit("head");
    repo.write("pkg/src/f.ts", "export const f = 3;\n");
    repo.write("node_modules/a/index.js", "");
    repo.write("pkg/node_modules/b/index.js", "");
    repo.write("other/node_modules/c/index.js", "");
    let seen = "";
    withWorkspace(root(), join(repo.dir, "pkg"), head, (at) => {
      seen = at.root;
      expect(at.cwd).toBe(join(at.root, "pkg"));
      expect(readFileSync(join(at.cwd, "src/f.ts"), "utf8")).toBe("export const f = 2;\n");
      expect(lstatSync(join(at.root, "node_modules/a")).isSymbolicLink()).toBe(true);
      expect(realpathSync(join(at.root, "node_modules/a"))).toBe(join(root(), "node_modules/a"));
      expect(existsSync(join(at.cwd, "node_modules/b/index.js"))).toBe(true);
      expect(existsSync(join(at.root, "other/node_modules/c/index.js"))).toBe(true);
      expect(worktrees()).toBe(2);
    });
    expect(existsSync(seen)).toBe(false);
    expect(worktrees()).toBe(1);
    expect(repo.git("status", "--porcelain")).toBe(" M pkg/src/f.ts\n");
  });

  it("points workspace package links at the snapshot and keeps third-party links live", () => {
    repo.write("packages/lib/index.js", "committed\n");
    repo.write("packages/lib/bin.js", "");
    const head = repo.commit("head");
    repo.write("packages/lib/index.js", "live edit\n");
    repo.write("node_modules/.pnpm/ext@1/node_modules/ext/index.js", "");
    mkdirSync(join(repo.dir, "node_modules/@acme"), { recursive: true });
    mkdirSync(join(repo.dir, "node_modules/.bin"), { recursive: true });
    symlinkSync("../../packages/lib", join(repo.dir, "node_modules/@acme/lib"));
    symlinkSync(".pnpm/ext@1/node_modules/ext", join(repo.dir, "node_modules/ext"));
    symlinkSync("../@acme/lib/bin.js", join(repo.dir, "node_modules/.bin/lib"));
    withWorkspace(root(), repo.dir, head, (at) => {
      expect(readFileSync(join(at.root, "node_modules/@acme/lib/index.js"), "utf8")).toBe(
        "committed\n",
      );
      expect(realpathSync(join(at.root, "node_modules/@acme/lib"))).toBe(
        realpathSync(join(at.root, "packages/lib")),
      );
      expect(realpathSync(join(at.root, "node_modules/.bin/lib"))).toBe(
        realpathSync(join(at.root, "packages/lib/bin.js")),
      );
      expect(realpathSync(join(at.root, "node_modules/ext"))).toBe(
        join(root(), "node_modules/.pnpm/ext@1/node_modules/ext"),
      );
    });
  });

  it("refuses to write through a symlinked directory in the snapshot and cleans up", () => {
    const outside = mkdtempSync(join(tmpdir(), "sniff-outside-"));
    try {
      repo.write("pkg/node_modules/a/index.js", "");
      repo.remove("pkg");
      symlinkSync(outside, join(repo.dir, "pkg"));
      const head = repo.commit("pkg becomes a symlink");
      repo.git("checkout", "-q", base);
      repo.write("pkg/node_modules/a/index.js", "");
      expect(() => withWorkspace(root(), repo.dir, head, () => 1)).toThrow(
        /Cannot create a snapshot .*pkg is not a directory in the snapshot/,
      );
      expect(readdirSync(outside)).toEqual([]);
      expect(worktrees()).toBe(1);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("keeps a node_modules entry the snapshot already tracks", () => {
    repo.write("node_modules/vendored/index.js", "tracked\n");
    repo.git("add", "-f", "node_modules/vendored/index.js");
    const head = repo.commit("vendored");
    repo.git("checkout", "-q", base);
    repo.write("node_modules/vendored/index.js", "live\n");
    repo.write("node_modules/other/index.js", "");
    withWorkspace(root(), repo.dir, head, (at) => {
      expect(lstatSync(join(at.root, "node_modules/vendored")).isSymbolicLink()).toBe(false);
      expect(readFileSync(join(at.root, "node_modules/vendored/index.js"), "utf8")).toBe(
        "tracked\n",
      );
      expect(lstatSync(join(at.root, "node_modules/other")).isSymbolicLink()).toBe(true);
    });
  });

  it("reports an unusable temp directory as a GitError", () => {
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = join(repo.dir, "missing");
    try {
      expect(() => withWorkspace(root(), repo.dir, base, () => 1)).toThrow(GitError);
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    }
  });

  it("removes the checkout when the callback throws", () => {
    expect(() =>
      withWorkspace(root(), repo.dir, base, () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(worktrees()).toBe(1);
  });
});

describe("a fixed-ref verdict", { timeout: 120_000 }, () => {
  const SOURCE = "export const f = (a: number) => a > 1;\n";
  const testFile = (strength: string) =>
    `import { expect, test } from 'vitest';\nimport { f } from './f';\ntest('compares', () => expect(f('${strength}'.length)).toBe(true));\n`;

  beforeEach(() => {
    repo.write("package.json", JSON.stringify({ devDependencies: { vitest: "*" } }));
    repo.write("stryker.config.json", "{}");
    repo.write(
      "pyproject.toml",
      '[tool.mutmut]\nsource_paths = ["app"]\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\npythonpath = ["."]\n',
    );
    repo.write(
      "canned.json",
      cannedReport("src/f.ts", SOURCE, [
        {
          id: "1",
          mutatorName: "EqualityOperator",
          replacement: "a >= 1",
          status: "$STATUS",
          coveredBy: ["0"],
          testsCompleted: 1,
          location: { start: { line: 1, column: 33 }, end: { line: 1, column: 38 } },
        },
      ]),
    );
    base = repo.commit("base");
    installFakeStryker(repo.dir);
    symlinkSync(vitestPackage, join(repo.dir, "node_modules/vitest"));
    repo.write("src/f.ts", SOURCE);
    repo.write("src/f.test.ts", testFile("weak"));
    repo.commit("head");
  });

  it("cannot be flipped by uncommitted TS/JS tests", () => {
    repo.write("src/f.test.ts", testFile("strong"));
    expect(runCheck({ cwd: repo.dir, base, head: "HEAD" })).toMatchObject({
      status: "fail",
      error: null,
      score: { killed: 0, survived: 1 },
      census: {
        base: { state: "ok", tests: [] },
        head: { state: "ok", tests: [{ name: "compares", status: "passed", assertions: 1 }] },
      },
    });
    expect(runCheck({ cwd: repo.dir, base })).toMatchObject({
      status: "pass",
      error: null,
      score: { killed: 1, survived: 0 },
      census: {
        base: { state: "ok", tests: [] },
        head: { state: "ok", tests: [{ name: "compares", status: "passed", assertions: 1 }] },
      },
    });
  });

  it("combines Python weakening and Stryker results from the same fixed snapshot", () => {
    const file = "tests/test_cart.py";
    const strong = "def test_cart():\n    assert 1 == 1\n    assert 2 == 2\n";
    repo.write(file, strong);
    base = repo.commit("python base");
    repo.write(file, "def test_cart():\n    assert 1 == 1\n");
    repo.write("src/f.ts", SOURCE.replace("> 1", "> 2"));
    const head = repo.commit("weakened head");
    repo.write(file, strong);
    repo.write("src/f.test.ts", testFile("strong"));

    const fixed = runCheck({ cwd: repo.dir, base, head });
    expect(fixed).toMatchObject({
      status: "fail",
      error: null,
      score: { killed: 0, survived: 1 },
      tool: { engines: { stryker: "10.1.1" } },
      census: {
        base: { state: "ok", tests: [{ file, name: "test_cart", assertions: 2 }] },
        head: { state: "ok", tests: [{ file, name: "test_cart", assertions: 1 }] },
      },
    });
    expect(fixed.weakening).toEqual([
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "warning",
        test: `${file}::test_cart`,
      }),
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "warning",
        test: "test_cart",
        detail:
          "Executed assertions fell from 2 to 1. Static assertion loss could not be verified.",
      }),
    ]);
    const live = runCheck({ cwd: repo.dir, base });
    expect(live).toMatchObject({
      status: "pass",
      error: null,
      score: { killed: 1, survived: 0 },
      weakening: [
        expect.objectContaining({
          rule: "weakening_unverified",
          severity: "warning",
          file: "src/f.test.ts",
        }),
      ],
    });
    expect(worktrees()).toBe(1);
  });

  it.each([
    ["unchanged", "fail", "error"],
    ["changed", "pass", "warning"],
  ] as const)(
    "checks a fixed Python assertion loss when the imported dependency is %s",
    (dependency, status, severity) => {
      const file = "tests/test_pricing.py";
      const strong =
        "from app.pricing import price\n\n\ndef test_price():\n    assert price(0) == 0\n    assert price(2) == 2\n";
      repo.write("app/__init__.py", "");
      repo.write("app/pricing.py", "def price(value):\n    return value\n");
      repo.write(file, strong);
      const pythonBase = repo.commit("python proof base");
      if (dependency === "changed") {
        repo.write("app/pricing.py", "def price(value):\n    return value + 0\n");
      }
      repo.write(file, strong.replace("    assert price(2) == 2\n", ""));
      const head = repo.commit("python proof head");
      repo.write(file, strong);
      repo.write("src/f.test.ts", testFile("strong"));
      const workingStatus = repo.git("status", "--porcelain", "--untracked-files=all");

      const fixed = runCheck({ cwd: repo.dir, base: pythonBase, head, mutation: false });
      expect(fixed).toMatchObject({
        status,
        error: null,
        census: {
          base: { state: "ok", tests: [{ file, name: "test_price", assertions: 2 }] },
          head: { state: "ok", tests: [{ file, name: "test_price", assertions: 1 }] },
        },
      });
      expect(fixed.weakening).toEqual([
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "warning",
          test: `${file}::test_price`,
        }),
        expect.objectContaining({
          rule: "assertions_removed",
          severity,
          test: "test_price",
          detail:
            dependency === "unchanged"
              ? "Executed assertions fell from 2 to 1. The test's static assertion loss is corroborated."
              : "Executed assertions fell from 2 to 1. Static assertion loss could not be verified.",
        }),
      ]);
      expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(workingStatus);
      expect(worktrees()).toBe(1);
    },
  );

  it("cannot be flipped by an uncommitted change in a workspace package", () => {
    repo.write("packages/flags/flag", "weak\n");
    repo.write("src/f.test.ts", testFile("tests"));
    repo.commit("workspace package");
    mkdirSync(join(repo.dir, "node_modules/@acme"), { recursive: true });
    symlinkSync("../../packages/flags", join(repo.dir, "node_modules/@acme/flags"));
    repo.write("packages/flags/flag", "strong\n");
    expect(repo.git("status", "--porcelain")).toBe(" M packages/flags/flag\n");
    expect(runCheck({ cwd: repo.dir, base, head: "HEAD" })).toMatchObject({
      status: "fail",
      error: null,
      score: { killed: 0, survived: 1 },
      census: {
        base: { state: "ok", tests: [] },
        head: { state: "ok", tests: [{ name: "compares", status: "passed", assertions: 1 }] },
      },
    });
    expect(runCheck({ cwd: repo.dir, base })).toMatchObject({
      status: "pass",
      error: null,
      score: { killed: 1, survived: 0 },
      census: {
        base: { state: "ok", tests: [] },
        head: { state: "ok", tests: [{ name: "compares", status: "passed", assertions: 1 }] },
      },
    });
  });

  it("needs no snapshot without engine work, and reports a failed snapshot as a verdict", () => {
    const sourceBase = repo.git("rev-parse", "HEAD").trim();
    repo.write("src/other.ts", "export const other = true;\n");
    const sourceHead = repo.commit("source only");
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = join(repo.dir, "missing");
    try {
      expect(
        runCheck({ cwd: repo.dir, base: sourceBase, head: sourceHead, mutation: false }),
      ).toMatchObject({
        status: "skipped",
        error: null,
      });
      const diagnostics: string[] = [];
      expect(
        runCheck({
          cwd: repo.dir,
          base: sourceBase,
          head: sourceHead,
          onDiagnostic: (text) => diagnostics.push(text),
        }),
      ).toMatchObject({
        status: "error",
        error: { code: "git", message: "Check the repository and refs, then rerun Sniff." },
      });
      expect(diagnostics).toEqual([expect.stringContaining("Cannot create a snapshot")]);
      diagnostics.length = 0;
      expect(
        runCheck({
          cwd: repo.dir,
          base,
          head: "HEAD",
          mutation: false,
          onDiagnostic: (text) => diagnostics.push(text),
        }),
      ).toMatchObject({
        status: "error",
        error: { code: "git", message: "Check the repository and refs, then rerun Sniff." },
        weakening: [expect.objectContaining({ rule: "census_unverified", severity: "warning" })],
      });
      expect(diagnostics).toEqual([expect.stringContaining("Cannot create a snapshot")]);
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    }
  });

  it.skipIf(!hasMutmut)(
    "keeps Python weakening alongside both mutation engines on a fixed head",
    { timeout: 120_000 },
    () => {
      repo.write("app/__init__.py", "");
      repo.write("app/pricing.py", "def price(value):\n    return value\n");
      const strong =
        "from app.pricing import price\n\n\ndef test_price():\n    assert price(0) == 0\n    assert price(2) == 2\n";
      repo.write("tests/test_pricing.py", strong);
      base = repo.commit("python base");
      repo.write("app/pricing.py", "def price(value):\n    return value + 0\n");
      repo.write("tests/test_pricing.py", strong.replace("    assert price(2) == 2\n", ""));
      repo.write("src/f.ts", SOURCE.replace("> 1", "> 2"));
      const head = repo.commit("weakened head");
      repo.write("tests/test_pricing.py", strong);
      repo.write("src/f.test.ts", testFile("strong"));

      const fixed = runCheck({ cwd: repo.dir, base, head });
      expect(fixed).toMatchObject({
        status: "fail",
        error: null,
        tool: { engines: { stryker: "10.1.1", mutmut: "3.8.1" } },
        census: {
          base: { state: "ok", tests: [{ name: "test_price", assertions: 2 }] },
          head: { state: "ok", tests: [{ name: "test_price", assertions: 1 }] },
        },
      });
      expect(fixed.weakening).toEqual([
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "warning",
          test: "tests/test_pricing.py::test_price",
        }),
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "warning",
          test: "test_price",
          detail:
            "Executed assertions fell from 2 to 1. Static assertion loss could not be verified.",
        }),
      ]);
      expect(fixed.mutants.some((mutant) => mutant.file === "src/f.ts")).toBe(true);
      expect(fixed.mutants.some((mutant) => mutant.file === "app/pricing.py")).toBe(true);
      expect(worktrees()).toBe(1);
    },
  );

  it.skipIf(!hasMutmut)(
    "cannot be flipped by uncommitted Python tests",
    { timeout: 120_000 },
    () => {
      repo.write("app/__init__.py", "");
      repo.write(
        "app/pricing.py",
        "def discount(total):\n    if total >= 100:\n        return 10\n    return 0\n",
      );
      repo.write(
        "tests/test_pricing.py",
        "from app.pricing import discount\n\n\ndef test_discount():\n    assert discount(150) is not None\n",
      );
      repo.commit("python");
      repo.write(
        "tests/test_pricing.py",
        "from app.pricing import discount\n\n\ndef test_discount():\n    assert discount(100) == 10\n    assert discount(99) == 0\n",
      );
      const python = (verdict: ReturnType<typeof runCheck>) =>
        verdict.mutants.filter((mutant) => mutant.file === "app/pricing.py").length;
      const fixed = runCheck({ cwd: repo.dir, base, head: "HEAD" });
      expect(fixed).toMatchObject({ status: "fail", error: null });
      expect(fixed.census?.head.tests).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            file: "src/f.test.ts",
            name: "compares",
            status: "passed",
            assertions: 1,
          }),
          expect.objectContaining({
            file: "tests/test_pricing.py",
            name: "test_discount",
            status: "passed",
            assertions: 1,
          }),
        ]),
      );
      expect(fixed.tool.engines).toMatchObject({ stryker: "10.1.1", mutmut: expect.any(String) });
      expect(fixed.mutants.some((mutant) => mutant.file === "src/f.ts")).toBe(true);
      expect(python(fixed)).toBeGreaterThan(0);
      expect(fixed.score.survived).toBe(fixed.mutants.length);
      expect(worktrees()).toBe(1);
      const live = runCheck({ cwd: repo.dir, base });
      expect(live).toMatchObject({ status: "pass", error: null });
      expect(live.census?.head.tests).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            file: "src/f.test.ts",
            name: "compares",
            status: "passed",
            assertions: 1,
          }),
          expect.objectContaining({
            file: "tests/test_pricing.py",
            name: "test_discount",
            status: "passed",
            assertions: 2,
          }),
        ]),
      );
      expect(python(live)).toBe(0);
      expect(worktrees()).toBe(1);
      expect(existsSync(join(repo.dir, "mutants"))).toBe(false);
    },
  );
});
