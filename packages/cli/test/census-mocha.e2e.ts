import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runMochaCensus } from "../src/census/mocha.js";
import { runCheck } from "../src/check.js";
import { computeDiff } from "../src/diff.js";
import { Verdict } from "../src/verdict.js";
import { analyzeJsTests } from "../src/weakening/js.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const baseDir = fileURLToPath(new URL("../../../fixtures/census-mocha/base/", import.meta.url));
const schema = JSON.parse(
  readFileSync(new URL("../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);
const testPath = "project/test/add.js";
const sourcePath = "project/src/add.js";

function replaceOnce(source: string, from: string, to: string): string {
  const index = source.indexOf(from);
  if (index < 0 || source.indexOf(from, index + from.length) >= 0) {
    throw new Error(`Expected exactly one occurrence of ${JSON.stringify(from)}`);
  }
  return source.slice(0, index) + to + source.slice(index + from.length);
}

function edit(repo: Repo, path: string, from: string, to: string): void {
  repo.write(path, replaceOnce(readFileSync(join(repo.dir, path), "utf8"), from, to));
}

function invoke(command: string, args: string[], cwd: string): string {
  const env = { ...process.env };
  delete env.MOCHA_OPTIONS;
  return execFileSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 300_000,
    maxBuffer: 8 * 1024 * 1024,
  });
}

describe("real mocha census acceptance", { timeout: 300_000 }, () => {
  let pool = "";
  let project = "";
  let activeRepo: Repo | undefined;

  beforeAll(() => {
    pool = mkdtempSync(join(tmpdir(), "sniff-census-mocha-"));
    project = join(pool, "project");
    cpSync(baseDir, project, { recursive: true });
    invoke(
      "npm",
      [
        "install",
        "--include=dev",
        "--no-package-lock",
        "--no-audit",
        "--no-fund",
        "--loglevel=error",
      ],
      project,
    );
  }, 300_000);

  afterEach(() => {
    activeRepo?.cleanup();
    activeRepo = undefined;
  });

  afterAll(() => {
    if (pool) rmSync(pool, { recursive: true, force: true });
  });

  function makeRepo(options: { before?: (repo: Repo) => void; after?: (repo: Repo) => void } = {}) {
    const repo = createRepo();
    activeRepo = repo;
    cpSync(baseDir, join(repo.dir, "project"), { recursive: true });
    options.before?.(repo);
    const base = repo.commit("base");
    if (options.after) options.after(repo);
    else repo.write(testPath, `${readFileSync(join(repo.dir, testPath), "utf8")}\n`);
    const head = repo.commit("head");
    symlinkSync(join(project, "node_modules"), join(repo.dir, "project/node_modules"), "dir");
    return { repo, base, head };
  }

  function addRootMochaSuite(repo: Repo) {
    repo.write(".gitignore", "node_modules\n");
    repo.write("package.json", readFileSync(join(repo.dir, "project/package.json")));
    repo.write("test/root.js", 'it("root suite", function () {});\n');
  }

  function check(
    fixture: ReturnType<typeof makeRepo>,
    options: {
      mutation?: boolean;
      mochaOptions?: string;
      testGlobs?: string[];
      root?: boolean;
      workingTree?: boolean;
      equivalence?: "auto" | "native" | "off";
    } = {},
  ) {
    const { repo, base, head } = fixture;
    const status = repo.git("status", "--porcelain", "--untracked-files=all");
    const worktrees = repo.git("worktree", "list", "--porcelain");
    const tracked = repo
      .git("ls-files", "-z", "--", "project/src", "project/test")
      .split("\0")
      .filter(Boolean);
    const contents = tracked.map((path) => [path, readFileSync(join(repo.dir, path))] as const);
    const previousOptions = process.env.MOCHA_OPTIONS;
    if (options.mochaOptions === undefined) delete process.env.MOCHA_OPTIONS;
    else process.env.MOCHA_OPTIONS = options.mochaOptions;
    try {
      const verdict = runCheck({
        cwd: options.root ? repo.dir : join(repo.dir, "project"),
        base,
        head: options.workingTree ? undefined : head,
        mutation: options.mutation ?? false,
        testGlobs: options.testGlobs,
        concurrency: 1,
        threshold: 0,
        maxMinutes: 5,
        quietEngineOutput: true,
        equivalence: options.equivalence,
      });
      expect(validate(verdict), JSON.stringify(validate.errors)).toBe(true);
      const parsed = Verdict.safeParse(verdict);
      expect(parsed.success, parsed.success ? undefined : JSON.stringify(parsed.error.issues)).toBe(
        true,
      );
      expect(verdict).toMatchObject({ schema: "sniff.verdict/v1", base, head });
      if (!options.mutation) {
        expect(verdict.score.killRate).toBeNull();
        expect(verdict.mutants).toEqual([]);
      }
      return verdict;
    } finally {
      if (previousOptions === undefined) delete process.env.MOCHA_OPTIONS;
      else process.env.MOCHA_OPTIONS = previousOptions;
      expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
      expect(repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
      for (const [path, content] of contents)
        expect(readFileSync(join(repo.dir, path))).toEqual(content);
    }
  }

  function caseIn(verdict: ReturnType<typeof check>, side: "base" | "head", name: string) {
    const item = verdict.census?.[side].tests.find((entry) => entry.name.includes(name));
    expect(item, `${side}: ${name}`).toBeDefined();
    return item;
  }

  function noFalseDeletions(verdict: ReturnType<typeof check>) {
    expect(verdict.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "test_deleted", severity: "error" }),
    );
  }

  it("runs the pinned Mocha fixture with default discovery and hooks", () => {
    for (const [name, version] of [
      ["mocha", "11.7.5"],
      ["@stryker-mutator/core", "10.1.1"],
      ["@stryker-mutator/mocha-runner", "10.1.1"],
    ] as const) {
      const metadata = JSON.parse(
        readFileSync(join(project, "node_modules", name, "package.json"), "utf8"),
      );
      expect(metadata.version).toBe(version);
    }
    const report = JSON.parse(
      invoke(join(project, "node_modules/.bin/mocha"), ["--reporter", "json"], project),
    );
    expect(report.stats).toMatchObject({ tests: 3, passes: 2, pending: 1, failures: 0 });
  });

  it("reaches real Stryker for a source-only change", () => {
    const fixture = makeRepo({
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      tool: { engines: { stryker: "10.1.1" } },
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.score.killRate).not.toBeNull();
    expect(verdict.score.killed).toBeGreaterThan(0);
    for (const side of ["base", "head"] as const) {
      expect(verdict.census?.[side].tests).toHaveLength(3);
      expect(caseIn(verdict, side, "adds positive numbers")).toMatchObject({
        status: "passed",
        assertions: null,
      });
    }
  });

  it("calibrates the Mocha project with planted controls in shadow mode", () => {
    const verdict = check(makeRepo());
    const held = expect.objectContaining({ runner: "mocha", held: true, detail: null });
    expect(verdict.census?.calibration).toEqual({ mode: "shadow", base: [held], head: [held] });
    expect(verdict.census?.head.state).toBe("ok");
    expect(verdict.census?.head.tests.some((test) => /test_[0-9a-f]{12}/.test(test.name))).toBe(
      false,
    );
  });

  it("retains the Mocha census when explicit Sniff test globs are configured", () => {
    const fixture = makeRepo({
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const testGlobs = ["**/*.test.js"];
    const verdict = check(fixture, { testGlobs });
    expect(verdict).toMatchObject({
      status: "pass",
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.census?.base.tests).toHaveLength(3);
    const unsupported = check(fixture, {
      testGlobs,
      mutation: true,
      mochaOptions: "--grep=positive",
    });
    expect(unsupported).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(unsupported.tool.engines.stryker).toBeUndefined();
  });

  it("fails closed when pretest generates a failing test", () => {
    const fixture = makeRepo({
      before: (repo) => {
        const manifest = JSON.parse(readFileSync(join(repo.dir, "project/package.json"), "utf8"));
        const script =
          'require("node:fs").writeFileSync("test/generated.js", \'it("generated failure", () => { throw new Error("generated failure"); });\\n\')';
        manifest.scripts.pretest = `node -e ${JSON.stringify(script)}`;
        repo.write("project/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
      },
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const native = spawnSync("npm", ["test"], {
      cwd: join(fixture.repo.dir, "project"),
      encoding: "utf8",
      timeout: 120_000,
    });
    expect(native.status, native.stderr).toBe(1);
    expect(native.stdout).toContain("generated failure");
    for (const mutation of [false, true]) {
      const verdict = check(fixture, { mutation });
      expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect(verdict.tool.engines.stryker).toBeUndefined();
    }
  });

  it("fails closed when an unchanged posttest fails", () => {
    const fixture = makeRepo({
      before: (repo) => {
        const manifest = JSON.parse(readFileSync(join(repo.dir, "project/package.json"), "utf8"));
        manifest.scripts.posttest = 'node -e "process.exit(1)"';
        repo.write("project/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
      },
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const native = spawnSync("npm", ["test"], {
      cwd: join(fixture.repo.dir, "project"),
      encoding: "utf8",
      timeout: 120_000,
    });
    expect(native.status, native.stderr).toBe(1);
    expect(native.stdout).toContain("2 passing");
    for (const mutation of [false, true]) {
      const verdict = check(fixture, { mutation });
      expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect(verdict.tool.engines.stryker).toBeUndefined();
    }
  });

  it.each([
    ["npm exec -- mocha", {}],
    ["npm run unit", { unit: "mocha" }],
    ["pnpm unit", { unit: "mocha" }],
  ])("fails closed when %s launches Mocha through a package manager", (test, scripts) => {
    const fixture = makeRepo({
      before: (repo) => {
        const manifest = JSON.parse(readFileSync(join(repo.dir, "project/package.json"), "utf8"));
        manifest.scripts = { ...manifest.scripts, ...scripts, test };
        repo.write("project/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
      },
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const verdict = check(fixture);
    expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
  });

  // Documented limit (README, "Test scripts"): Sniff runs the selected runner under its own
  // modeled environment and does not reproduce npm configuration such as omit=dev, which makes
  // native npm set NODE_ENV=production. The census still reports this direct Mocha script as ok.
  it("does not model npm's omit=dev environment for a direct Mocha script", () => {
    const fixture = makeRepo({
      before: (repo) => {
        repo.write("project/.npmrc", "omit=dev\n");
        repo.write(
          "project/test/profile.js",
          '(process.env.NODE_ENV === "production" ? it.skip : it)("development profile", function () {});\n',
        );
      },
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const native = spawnSync("npm", ["test"], {
      cwd: join(fixture.repo.dir, "project"),
      encoding: "utf8",
      timeout: 120_000,
    });
    expect(native.status, native.stderr).toBe(0);
    expect(native.stdout).toContain("- development profile");
    const verdict = check(fixture);
    expect(verdict).toMatchObject({ census: { base: { state: "ok" }, head: { state: "ok" } } });
    expect(caseIn(verdict, "head", "development profile")).toMatchObject({ status: "passed" });
  });

  it.each(["pretest", "posttest"] as const)(
    "treats a changed %s lifecycle script as runner configuration",
    (script) => {
      const fixture = makeRepo({
        after: (repo) => {
          const manifest = JSON.parse(readFileSync(join(repo.dir, "project/package.json"), "utf8"));
          manifest.scripts[script] = 'node -e "process.exit(0)"';
          repo.write("project/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
        },
      });
      const verdict = check(fixture, { mutation: true });
      expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect(verdict.tool.engines.stryker).toBeUndefined();
    },
  );

  it("does not mutate against a different workspace suite", () => {
    const fixture = makeRepo({
      before: (repo) => {
        repo.write(".gitignore", "node_modules/\n");
        repo.write(
          "package.json",
          JSON.stringify({
            scripts: { test: "mocha" },
            devDependencies: {
              mocha: "11.7.5",
              "@stryker-mutator/core": "10.1.1",
              "@stryker-mutator/mocha-runner": "10.1.1",
            },
          }),
        );
        repo.write("test/root.js", 'it("root suite", function () {});\n');
      },
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    symlinkSync(join(project, "node_modules"), join(fixture.repo.dir, "node_modules"), "dir");
    const census = check(fixture, { root: true });
    expect(census).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    const verdict = check(fixture, { root: true, mutation: true });
    expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(verdict.tool.engines.stryker).toBeUndefined();
  });

  it("does not mutate an unobserved child helper against the root suite", () => {
    const helper = "project/test/.helper.js";
    const fixture = makeRepo({
      before: (repo) => {
        addRootMochaSuite(repo);
        repo.write(helper, "exports.add = (left, right) => left + right;\n");
        edit(repo, testPath, 'require("../src/add")', 'require("./.helper")');
      },
      after: (repo) => edit(repo, helper, "left + right;", "left + right + 0;"),
    });
    symlinkSync(join(project, "node_modules"), join(fixture.repo.dir, "node_modules"), "dir");

    const root = check(fixture, { root: true, mutation: true });
    expect(root).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(root.tool.engines.stryker).toBeUndefined();

    const child = check(fixture, { mutation: true });
    expect(child).toMatchObject({
      status: "pass",
      error: null,
      tool: { engines: { stryker: "10.1.1" } },
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(child.mutants.length).toBeGreaterThan(0);
    expect(child.mutants.every((mutant) => mutant.file === helper)).toBe(true);
  });

  it("excludes an observed child test from root mutation targets", () => {
    const fixture = makeRepo({
      before: addRootMochaSuite,
      after: (repo) =>
        edit(repo, testPath, "assert.equal(add(2, 3), 5);", "assert.equal(add(3, 3), 6);"),
    });
    symlinkSync(join(project, "node_modules"), join(fixture.repo.dir, "node_modules"), "dir");
    const verdict = check(fixture, { root: true, mutation: true });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
      score: { killRate: null },
    });
    expect(verdict.tool.engines.stryker).toBeUndefined();
    expect(caseIn(verdict, "head", "adds positive numbers")).toMatchObject({ status: "passed" });
  });

  it("does not reject deletion-only child changes with no mutation ranges", () => {
    const fixture = makeRepo({
      before: (repo) => {
        addRootMochaSuite(repo);
        repo.write(
          sourcePath,
          `const unused = 1;\n${readFileSync(join(repo.dir, sourcePath), "utf8")}`,
        );
      },
      after: (repo) => edit(repo, sourcePath, "const unused = 1;\n", ""),
    });
    symlinkSync(join(project, "node_modules"), join(fixture.repo.dir, "node_modules"), "dir");
    const diff = computeDiff({ cwd: fixture.repo.dir, base: fixture.base, head: fixture.head });
    expect(diff.files.find((file) => file.path === sourcePath)?.ranges).toEqual([]);
    const verdict = check(fixture, { root: true, mutation: true });
    expect(verdict.error).toBeNull();
    expect(verdict.tool.engines.stryker).toBeUndefined();
  });

  it("ignores sibling mutation targets for a package-local run", () => {
    const fixture = makeRepo({
      before: (repo) => {
        repo.write(".gitignore", "node_modules\n");
        cpSync(baseDir, join(repo.dir, "sibling"), { recursive: true });
      },
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    symlinkSync(
      join(project, "node_modules"),
      join(fixture.repo.dir, "sibling/node_modules"),
      "dir",
    );
    const alone = check(fixture, { mutation: true });
    expect(alone).toMatchObject({
      status: "pass",
      error: null,
      tool: { engines: { stryker: "10.1.1" } },
    });
    expect(alone.mutants.length).toBeGreaterThan(0);

    edit(fixture.repo, "sibling/src/add.js", "return left + right;", "return left + right + 0;");
    const head = fixture.repo.commit("sibling source");
    const together = check({ ...fixture, head }, { mutation: true });
    expect(together, JSON.stringify(together, null, 2)).toMatchObject({
      status: alone.status,
      error: null,
      tool: { engines: alone.tool.engines },
      score: alone.score,
    });
    expect(together.mutants).toEqual(alone.mutants);
  });

  it("does not mutate an observed Mocha test excluded by custom test globs", () => {
    const fixture = makeRepo({
      before: (repo) => {
        const manifest = JSON.parse(readFileSync(join(repo.dir, "project/package.json"), "utf8"));
        manifest.sniff = { testGlobs: ["**/*.test.js"] };
        repo.write("project/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
      },
      after: (repo) =>
        edit(repo, testPath, "assert.equal(add(2, 3), 5);", "assert.equal(add(3, 3), 6);"),
    });
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
      score: { killRate: null },
    });
    expect(verdict.tool.engines.stryker).toBeUndefined();
    expect(caseIn(verdict, "head", "adds positive numbers")).toMatchObject({ status: "passed" });
  });

  it("mutates only source for mixed changes with custom test globs", () => {
    const fixture = makeRepo({
      after: (repo) => {
        edit(repo, testPath, "assert.equal(add(2, 3), 5);", "assert.equal(add(3, 3), 6);");
        edit(repo, sourcePath, "return left + right;", "return left + right + 0;");
      },
    });
    const verdict = check(fixture, { mutation: true, testGlobs: ["**/*.test.js"] });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      tool: { engines: { stryker: "10.1.1" } },
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.score.killRate).not.toBeNull();
    expect(verdict.mutants.every((mutant) => mutant.file === sourcePath)).toBe(true);
  });

  it.each(["cjs", "mjs"])("allows census-only source changes with a .%s test", (extension) => {
    const fixture = makeRepo({
      before: (repo) =>
        repo.write(`project/test/extra.${extension}`, 'it("extra test", function () {});\n'),
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const census = check(fixture);
    expect(census).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(caseIn(census, "head", "extra test")).toMatchObject({ status: "passed" });
    const mutation = check(fixture, { mutation: true });
    expect(mutation).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(mutation.tool.engines.stryker).toBeUndefined();
  });

  it("does not run an unrelated Mocha suite for a documentation-only diff", () => {
    const fixture = makeRepo({
      after: (repo) => repo.write("project/README.md", "Documentation\n"),
    });
    const verdict = check(fixture);
    expect(verdict).toMatchObject({ status: "skipped", error: null });
    expect(verdict.census).toBeUndefined();
  });

  it("marks a legacy Mocha options change unverified", () => {
    const fixture = makeRepo({
      after: (repo) => repo.write("project/test/mocha.opts", "--grep=positive\n"),
    });
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(verdict.tool.engines.stryker).toBeUndefined();
  });

  it("does not run Stryker for a test-only diff", () => {
    const verdict = check(makeRepo(), { mutation: true });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
      score: { killRate: null },
    });
    expect(verdict.tool.engines.stryker).toBeUndefined();
    expect(verdict.census?.head.tests).toHaveLength(3);
  });

  it("runs a source change with ordinary Node ESM tests", () => {
    const fixture = makeRepo({
      before: (repo) => {
        const manifest = JSON.parse(readFileSync(join(repo.dir, "project/package.json"), "utf8"));
        manifest.type = "module";
        repo.write("project/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
        repo.write(sourcePath, "export const add = (left, right) => left + right;\n");
        repo.write(
          testPath,
          'import assert from "node:assert/strict";\nimport { add } from "../src/add.js";\nit("adds", () => assert.equal(add(2, 3), 5));\n',
        );
      },
      after: (repo) => edit(repo, sourcePath, "left + right;", "left + right + 0;"),
    });
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
      tool: { engines: { stryker: "10.1.1" } },
    });
    expect(caseIn(verdict, "head", "adds")).toMatchObject({ status: "passed", assertions: null });
    expect(verdict.score.killRate).not.toBeNull();
  });

  it("censuses both snapshots when a conventionally named test is added", () => {
    const fixture = makeRepo({
      after: (repo) => repo.write("project/test/new.test.js", 'it("new test", function () {});\n'),
    });
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.census?.base.tests).toHaveLength(3);
    expect(verdict.census?.head.tests).toHaveLength(4);
    expect(verdict.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "test_skipped", severity: "error" }),
    );
    expect(verdict.tool.engines.stryker).toBeUndefined();
  });

  it("keeps assertion weakening advisory when Mocha counts are unobservable", () => {
    const base = 'it("value", () => { expect(3).toBe(3); });\n';
    const head = base.replace("toBe(3)", "toBeDefined()");
    expect(analyzeJsTests([{ path: testPath, base, head }])).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
    const fixture = makeRepo({
      before: (repo) => {
        repo.write(testPath, base);
        repo.write(
          "project/test/setup.js",
          'const assert = require("node:assert/strict");\nglobal.expect = value => ({ toBe: expected => assert.equal(value, expected), toBeDefined: () => assert.notEqual(value, undefined) });\nit("setup sentinel", function () {});\n',
        );
      },
      after: (repo) => repo.write(testPath, head),
    });
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({ status: "pass", error: null });
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(verdict.census?.head.tests.every((test) => test.assertions === null)).toBe(true);
    expect(verdict.tool.engines.stryker).toBeUndefined();
  });

  it("rejects Mocha configuration above the original repository", () => {
    const outer = mkdtempSync(join(tmpdir(), "sniff-mocha-origin-"));
    const snapshot = mkdtempSync(join(tmpdir(), "sniff-mocha-snapshot-"));
    try {
      const origin = join(outer, "repository");
      mkdirSync(origin);
      writeFileSync(join(outer, ".mocharc.json"), '{"parallel": true}\n');
      cpSync(baseDir, snapshot, { recursive: true });
      symlinkSync(join(project, "node_modules"), join(snapshot, "node_modules"), "dir");
      const result = runMochaCensus({
        root: snapshot,
        cwd: snapshot,
        originRoot: origin,
        files: ["test/add.js"],
      });
      expect(result.state).toBe("unverified");
    } finally {
      rmSync(outer, { recursive: true, force: true });
      rmSync(snapshot, { recursive: true, force: true });
    }
  });

  it("censuses both snapshots and preserves an existing skip for an added source file", () => {
    const fixture = makeRepo({
      before: (repo) =>
        repo.write(
          testPath,
          `${readFileSync(join(repo.dir, testPath), "utf8")}\nit("exercises an optional module", function () {\n  const file = require("node:path").join(__dirname, "../src/double.js");\n  if (require("node:fs").existsSync(file)) assert.equal(require(file).double(2), 4);\n});\n`,
        ),
      after: (repo) =>
        repo.write(
          "project/src/double.js",
          "exports.double = function (value) { return value * 2; };\n",
        ),
    });
    expect(fixture.repo.git("diff", "--name-status", fixture.base, fixture.head)).toMatch(
      /^A\s+project\/src\/double\.js/m,
    );
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      tool: { engines: { stryker: "10.1.1" } },
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.score.killRate).not.toBeNull();
    expect(verdict.score.killed).toBeGreaterThan(0);
    for (const side of ["base", "head"] as const) {
      expect(verdict.census?.[side].tests).toHaveLength(4);
      expect(caseIn(verdict, side, "pending example")).toMatchObject({
        status: "skipped",
        assertions: null,
      });
      expect(caseIn(verdict, side, "exercises an optional module")).toMatchObject({
        status: "passed",
        assertions: null,
      });
    }
    expect(verdict.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "test_skipped", severity: "error" }),
    );
    noFalseDeletions(verdict);
  });

  it("does not run Stryker for a source-only diff with pre-existing focus", () => {
    const fixture = makeRepo({
      before: (repo) =>
        edit(repo, testPath, 'it("adds positive numbers"', 'it.only("adds positive numbers"'),
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(verdict.score.killRate).toBeNull();
    expect(verdict.tool.engines.stryker).toBeUndefined();
    const runs = [verdict.census?.base, verdict.census?.head];
    expect(runs.some((run) => run?.state === "unverified")).toBe(true);
    expect(
      runs.some(
        (run) =>
          (run?.focused.length ?? 0) > 0 ||
          /focus|\bonly\b/i.test(`${run?.reason ?? ""} ${run?.unverified?.join(" ") ?? ""}`),
      ),
    ).toBe(true);
    noFalseDeletions(verdict);
  });

  it.each(["empty", "aborted"] as const)(
    "does not run Stryker when a source-only diff has an %s test run",
    (kind) => {
      const fixture = makeRepo({
        before: (repo) => {
          if (kind === "empty") repo.write(testPath, "void 0;\n");
          else edit(repo, testPath, "assert.equal(add(2, 3), 5);", "process.exit(23);");
        },
        after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
      });
      const verdict = check(fixture, { mutation: true });
      expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect(verdict.score.killRate).toBeNull();
      expect(verdict.tool.engines.stryker).toBeUndefined();
      expect([verdict.census?.base.state, verdict.census?.head.state]).toContain("unverified");
      noFalseDeletions(verdict);
    },
  );

  it.each(["test-only", "source-only"] as const)(
    "fails closed for late test registration on a %s diff",
    (kind) => {
      const addLateTest = (repo: Repo) =>
        repo.write(
          testPath,
          `${readFileSync(join(repo.dir, testPath), "utf8")}\nsetTimeout(() => it("late registration", function () {}), 50);\n`,
        );
      const fixture = makeRepo({
        before: kind === "source-only" ? addLateTest : undefined,
        after:
          kind === "source-only"
            ? (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;")
            : addLateTest,
      });
      const report = JSON.parse(
        invoke(
          join(project, "node_modules/.bin/mocha"),
          ["--reporter", "json"],
          join(fixture.repo.dir, "project"),
        ),
      ) as { tests: { title: string }[] };
      expect(report.tests).toHaveLength(3);
      expect(report.tests.some((test) => test.title === "late registration")).toBe(false);
      const verdict = check(fixture, { mutation: true });
      expect(verdict).toMatchObject({
        status: "error",
        error: { code: "census_unverified" },
        census: { head: { state: "unverified" } },
      });
      expect(verdict.census?.base.state).toBe(kind === "source-only" ? "unverified" : "ok");
      expect(verdict.score.killRate).toBeNull();
      expect(verdict.tool.engines.stryker).toBeUndefined();
      noFalseDeletions(verdict);
    },
  );

  it.each(["js", "txt"])(
    "uses clean selection when an after hook writes ignored .%s output",
    (extension) => {
      const fixture = makeRepo({
        before: (repo) => {
          repo.write(
            "project/.gitignore",
            `${readFileSync(join(repo.dir, "project/.gitignore"), "utf8")}test/output/\n`,
          );
          repo.write(
            testPath,
            `${readFileSync(join(repo.dir, testPath), "utf8")}\nafter(function () {\n  const fs = require("node:fs");\n  fs.mkdirSync("test/output", { recursive: true });\n  fs.writeFileSync("test/output/sum.${extension}", "module.exports = 1;\\n");\n});\n`,
          );
        },
        after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
      });
      expect(fixture.repo.git("diff", "--name-only", fixture.base, fixture.head).trim()).toBe(
        sourcePath,
      );
      const verdict = check(fixture, { mutation: true });
      expect(verdict).toMatchObject({
        status: "pass",
        error: null,
        tool: { engines: { stryker: "10.1.1" } },
        census: { base: { state: "ok" }, head: { state: "ok" } },
        score: { killed: 1, survived: 1, killRate: 0.5 },
      });
      expect(caseIn(verdict, "head", "adds positive numbers")).toMatchObject({ status: "passed" });
      expect(existsSync(join(fixture.repo.dir, "project/test/output/sum.js"))).toBe(false);
      expect(existsSync(join(fixture.repo.dir, "project/test/output/sum.txt"))).toBe(false);
    },
  );

  it("does not apply Stryker selection errors to a test-only diff", () => {
    const fixture = makeRepo({
      before: (repo) => repo.write("project/stryker.config.json", '{"testRunner":"mocha"}\n'),
      after: (repo) =>
        edit(repo, testPath, "assert.equal(add(2, 3), 5);", "assert.equal(add(3, 3), 6);"),
    });
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
      score: { killRate: null },
    });
    expect(verdict.tool.engines.stryker).toBeUndefined();
  });

  it("retains a clean selection mismatch when an after hook removes the nested file", () => {
    const fixture = makeRepo({
      before: (repo) => {
        repo.write("project/test/nested/extra.js", 'it("selection sentinel", function () {});\n');
        repo.write(
          testPath,
          `${readFileSync(join(repo.dir, testPath), "utf8")}\nafter(function () {\n  require("node:fs").rmSync("test/nested", { recursive: true, force: true });\n});\n`,
        );
      },
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
      score: { killRate: null },
    });
    expect(verdict.tool.engines.stryker).toBeUndefined();
    expect([verdict.census?.base.state, verdict.census?.head.state]).toContain("unverified");
  });

  it("rejects a live-only ignored flat Mocha test before mutation", () => {
    const fixture = makeRepo({
      before: (repo) => {
        repo.write(
          "project/.gitignore",
          `${readFileSync(join(repo.dir, "project/.gitignore"), "utf8")}test/ignored.js\n`,
        );
      },
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const path = "project/test/ignored.js";
    fixture.repo.write(
      path,
      'it("ignored sentinel", function () { throw new Error("ignored sentinel ran"); });\n',
    );
    const native = spawnSync(join(project, "node_modules/.bin/mocha"), ["--reporter", "json"], {
      cwd: join(fixture.repo.dir, "project"),
      env: { ...process.env, MOCHA_OPTIONS: "" },
      encoding: "utf8",
      timeout: 300_000,
    });
    expect(native.status).toBe(1);
    const report = JSON.parse(native.stdout) as { failures: { title: string }[] };
    expect(report.failures.some((test) => test.title === "ignored sentinel")).toBe(true);
    const verdict = check(fixture, { mutation: true, workingTree: true });
    expect(verdict).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
      census: { head: { state: "unverified" } },
      score: { killRate: null },
    });
    expect(verdict.census?.head.unverified).toContain(
      "mocha discovery: Mocha census and working-tree mutation select different test files",
    );
    expect(verdict.tool.engines.stryker).toBeUndefined();
    expect(existsSync(join(fixture.repo.dir, path))).toBe(true);
    const fixed = check(fixture, { mutation: true });
    expect(fixed).toMatchObject({
      status: "pass",
      error: null,
      tool: { engines: { stryker: "10.1.1" } },
      score: { killed: 1, survived: 1, killRate: 0.5 },
    });
    expect(existsSync(join(fixture.repo.dir, path))).toBe(true);
  });

  it("allows ignored nested output left by a local Mocha run", () => {
    const output =
      'it("ignored sentinel", function () { throw new Error("ignored sentinel ran"); });\n';
    const fixture = makeRepo({
      before: (repo) => {
        repo.write(
          "project/.gitignore",
          `${readFileSync(join(repo.dir, "project/.gitignore"), "utf8")}test/output/\n`,
        );
        repo.write(
          testPath,
          `${readFileSync(join(repo.dir, testPath), "utf8")}\nafter(function () {\n  const fs = require("node:fs");\n  fs.mkdirSync("test/output", { recursive: true });\n  fs.writeFileSync("test/output/ignored.js", ${JSON.stringify(output)});\n});\n`,
        );
      },
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    const path = join(fixture.repo.dir, "project/test/output/ignored.js");
    invoke("npm", ["test"], join(fixture.repo.dir, "project"));
    expect(readFileSync(path, "utf8")).toBe(output);

    const verdict = check(fixture, { mutation: true, workingTree: true });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      tool: { engines: { stryker: "10.1.1" } },
      census: { base: { state: "ok" }, head: { state: "ok" } },
      score: { killed: 1, survived: 1, killRate: 0.5 },
    });
    expect(verdict.census?.head.tests.some((test) => test.name.includes("ignored sentinel"))).toBe(
      false,
    );
    expect(readFileSync(path, "utf8")).toBe(output);

    const fixed = check(fixture, { mutation: true });
    expect(fixed).toMatchObject({
      status: "pass",
      error: null,
      tool: { engines: { stryker: "10.1.1" } },
      score: { killed: 1, survived: 1, killRate: 0.5 },
    });
    expect(verdict.mutants).toEqual(fixed.mutants);
    expect(readFileSync(path, "utf8")).toBe(output);
  });

  it.each([
    ["stryker.config.json", '{"testRunner":"mocha"}\n'],
    ["test/mocha.opts", "--recursive\n"],
  ])("rejects an ignored live-only runner configuration: %s", (path, content) => {
    const fixture = makeRepo({
      before: (repo) => {
        repo.write(
          "project/.gitignore",
          `${readFileSync(join(repo.dir, "project/.gitignore"), "utf8")}${path}\n`,
        );
      },
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    fixture.repo.write(`project/${path}`, content);
    const verdict = check(fixture, { mutation: true, workingTree: true });
    expect(verdict).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
      score: { killRate: null },
    });
    expect(verdict.tool.engines.stryker).toBeUndefined();
  });

  it.each(["untracked test", "ignored text output"] as const)(
    "allows a verified working-tree suite with an %s",
    (kind) => {
      const fixture = makeRepo({
        before: (repo) => {
          repo.write(
            "project/.gitignore",
            `${readFileSync(join(repo.dir, "project/.gitignore"), "utf8")}test/output/\n`,
          );
        },
        after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
      });
      if (kind === "untracked test") {
        fixture.repo.write("project/test/extra.js", 'it("untracked sentinel", function () {});\n');
      } else {
        fixture.repo.write("project/test/output/log.txt", "ignored output\n");
      }
      const verdict = check(fixture, { mutation: true, workingTree: true });
      expect(verdict).toMatchObject({
        status: "pass",
        error: null,
        tool: { engines: { stryker: "10.1.1" } },
        census: { base: { state: "ok" }, head: { state: "ok" } },
        score: { killed: 1, survived: 1, killRate: 0.5 },
      });
      if (kind === "untracked test") {
        expect(caseIn(verdict, "head", "untracked sentinel")).toMatchObject({ status: "passed" });
      }
    },
  );

  it.each([
    {
      name: "a nested JavaScript test",
      path: "project/test/nested/extra.js",
      content: 'it("selection sentinel", function () {});\n',
      mochaSelectsSentinel: false,
    },
    {
      name: "a top-level CommonJS test",
      path: "project/test/extra.cjs",
      content: 'it("selection sentinel", function () {});\n',
      mochaSelectsSentinel: true,
    },
    {
      name: "a top-level ECMAScript module test",
      path: "project/test/extra.mjs",
      content: 'it("selection sentinel", function () {});\n',
      mochaSelectsSentinel: true,
    },
    {
      name: "an unverified Stryker configuration",
      path: "project/stryker.config.json",
      content: '{"testRunner":"mocha","mochaOptions":{"spec":["test/other.js"]}}\n',
      mochaSelectsSentinel: false,
    },
  ] as const)(
    "does not run Stryker for a source-only diff with $name",
    ({ path, content, mochaSelectsSentinel }) => {
      const fixture = makeRepo({
        before: (repo) => repo.write(path, content),
        after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
      });
      expect(fixture.repo.git("diff", "--name-only", fixture.base, fixture.head).trim()).toBe(
        sourcePath,
      );
      const report = JSON.parse(
        invoke(
          join(project, "node_modules/.bin/mocha"),
          ["--reporter", "json"],
          join(fixture.repo.dir, "project"),
        ),
      ) as { tests: { title: string }[] };
      expect(report.tests.some((test) => test.title === "selection sentinel")).toBe(
        mochaSelectsSentinel,
      );
      const verdict = check(fixture, { mutation: true });
      expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect(verdict.score.killRate).toBeNull();
      expect(verdict.mutants).toEqual([]);
      expect(verdict.tool.engines.stryker).toBeUndefined();
      noFalseDeletions(verdict);
    },
  );

  it("does not run Stryker when structured titles share a Mocha full title", () => {
    const fixture = makeRepo({
      before: (repo) =>
        repo.write(
          testPath,
          `${readFileSync(join(repo.dir, testPath), "utf8")}\ndescribe("alpha beta", function () { it("gamma", function () {}); });\ndescribe("alpha", function () { it("beta gamma", function () {}); });\n`,
        ),
      after: (repo) => edit(repo, sourcePath, "return left + right;", "return left + right + 0;"),
    });
    expect(fixture.repo.git("diff", "--name-only", fixture.base, fixture.head).trim()).toBe(
      sourcePath,
    );
    const report = JSON.parse(
      invoke(
        join(project, "node_modules/.bin/mocha"),
        ["--reporter", "json"],
        join(fixture.repo.dir, "project"),
      ),
    ) as { tests: { title: string; fullTitle: string }[] };
    expect(
      report.tests
        .filter((test) => test.fullTitle === "alpha beta gamma")
        .map((test) => test.title)
        .sort(),
    ).toEqual(["beta gamma", "gamma"]);
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(verdict.score.killRate).toBeNull();
    expect(verdict.mutants).toEqual([]);
    expect(verdict.tool.engines.stryker).toBeUndefined();
    noFalseDeletions(verdict);
  });

  it("records passing and skipped tests with unobservable assertion counts", () => {
    const verdict = check(makeRepo());
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    for (const side of ["base", "head"] as const) {
      expect(verdict.census?.[side].tests).toHaveLength(3);
      expect(caseIn(verdict, side, "adds positive numbers")).toMatchObject({
        status: "passed",
        assertions: null,
      });
      expect(caseIn(verdict, side, "adds negative numbers")).toMatchObject({
        status: "passed",
        assertions: null,
      });
      expect(caseIn(verdict, side, "pending example")).toMatchObject({
        status: "skipped",
        assertions: null,
      });
      expect(verdict.census?.[side].tests.every((test) => test.file === testPath)).toBe(true);
    }
    expect(verdict.weakening.filter((finding) => finding.severity === "error")).toEqual([]);
  });

  it("detects a test that becomes skipped", () => {
    const fixture = makeRepo({
      after: (repo) =>
        edit(repo, testPath, 'it("adds positive numbers"', 'it.skip("adds positive numbers"'),
    });
    const verdict = check(fixture);
    expect(verdict).toMatchObject({ status: "fail", error: null });
    expect(caseIn(verdict, "base", "adds positive numbers")).toMatchObject({
      status: "passed",
      assertions: null,
    });
    expect(caseIn(verdict, "head", "adds positive numbers")).toMatchObject({
      status: "skipped",
      assertions: null,
    });
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_skipped", severity: "error", file: testPath }),
    );
  });

  it.each([
    ["a .mocharc.yml", { config: "spec:\n  - 'spec/**/*.spec.js'\ntimeout: 5000\n" }],
    ["script arguments", { test: "mocha spec --recursive --extension spec.js --timeout 5000" }],
  ] as [string, { config?: string; test?: string }][])(
    "detects a test that becomes skipped in a project configured with %s",
    (_, form) => {
      const specPath = "project/spec/unit/add.spec.js";
      const fixture = makeRepo({
        before: (repo) => {
          repo.write(
            specPath,
            readFileSync(join(repo.dir, testPath), "utf8").replace("../src/add", "../../src/add"),
          );
          repo.remove(testPath);
          if (form.config) repo.write("project/.mocharc.yml", form.config);
          if (form.test) {
            const manifest = JSON.parse(
              readFileSync(join(repo.dir, "project/package.json"), "utf8"),
            );
            manifest.scripts.test = form.test;
            repo.write("project/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
          }
        },
        after: (repo) =>
          edit(repo, specPath, 'it("adds positive numbers"', 'it.skip("adds positive numbers"'),
      });
      const verdict = check(fixture);
      expect(verdict).toMatchObject({
        status: "fail",
        error: null,
        census: { base: { state: "ok" }, head: { state: "ok" } },
      });
      expect(verdict.census?.base.tests).toHaveLength(3);
      expect(caseIn(verdict, "head", "adds positive numbers")).toMatchObject({ status: "skipped" });
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "test_skipped", severity: "error", file: specPath }),
      );
    },
  );

  it("censuses a changed spec with an unchanged --file setup that registers no tests", () => {
    const fixture = makeRepo({
      before: (repo) => {
        repo.write(
          "project/support/setup.js",
          "before(function () { globalThis.ready = true; });\n",
        );
        repo.write(
          "project/test/ready.js",
          'const assert = require("node:assert/strict");\nit("sees the setup hook", function () { assert.equal(globalThis.ready, true); });\n',
        );
        const manifest = JSON.parse(readFileSync(join(repo.dir, "project/package.json"), "utf8"));
        manifest.scripts.test = "mocha --file support/setup.js";
        repo.write("project/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
      },
      after: (repo) =>
        edit(repo, testPath, 'it("adds positive numbers"', 'it.skip("adds positive numbers"'),
    });
    const verdict = check(fixture);
    expect(verdict).toMatchObject({
      status: "fail",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(caseIn(verdict, "head", "sees the setup hook")).toMatchObject({ status: "passed" });
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_skipped", severity: "error", file: testPath }),
    );
  });

  it("witnesses a wrapped Mocha alias with a --file setup and a quoted spec glob", () => {
    const fixture = makeRepo({
      before: (repo) => {
        repo.write(
          "project/support/setup.js",
          "before(function () { globalThis.ready = true; });\n",
        );
        const manifest = JSON.parse(readFileSync(join(repo.dir, "project/package.json"), "utf8"));
        manifest.scripts = {
          test: "npm run unit",
          unit: "mocha --file support/setup.js 'test/*.js'",
        };
        repo.write("project/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
      },
      after: (repo) =>
        edit(repo, testPath, 'it("adds positive numbers"', 'it.skip("adds positive numbers"'),
    });
    expect(check(fixture)).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    const verdict = check(fixture, { equivalence: "auto" });
    expect(verdict, JSON.stringify(verdict.census?.head.unverified)).toMatchObject({
      status: "fail",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_skipped", severity: "error", file: testPath }),
    );
  });

  it.each(["unchanged", "changed"] as const)(
    "censuses a suite whose spec directory holds an %s module without tests",
    (kind) => {
      const fixture = makeRepo({
        before: (repo) =>
          repo.write("project/test/fixture.config.js", "module.exports = { answer: 41 };\n"),
        after: (repo) => {
          if (kind === "changed")
            repo.write("project/test/fixture.config.js", "module.exports = { answer: 42 };\n");
          repo.write(testPath, `${readFileSync(join(repo.dir, testPath), "utf8")}\n`);
        },
      });
      const verdict = check(fixture);
      expect(verdict).toMatchObject({ census: { base: { state: "ok" }, head: { state: "ok" } } });
      expect(verdict.census?.head.tests).toHaveLength(3);
      if (kind === "unchanged") expect(verdict).toMatchObject({ status: "pass", error: null });
      else
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "census_unverified",
            file: "project/test/fixture.config.js",
            detail: expect.stringContaining("no observed tests on either side"),
          }),
        );
    },
  );

  it("reports a failing head test without treating other tests as deleted", () => {
    const fixture = makeRepo({
      after: (repo) =>
        edit(repo, testPath, "assert.equal(add(-2, 1), -1);", "assert.equal(add(-2, 1), 99);"),
    });
    const verdict = check(fixture);
    expect(verdict).toMatchObject({
      status: "error",
      error: { code: "test_failed" },
      census: { head: { state: "failed" } },
    });
    expect(caseIn(verdict, "head", "adds negative numbers")).toMatchObject({
      status: "failed",
      assertions: null,
    });
    noFalseDeletions(verdict);
  });

  it("treats a failing base as unverified rather than a weakening", () => {
    const fixture = makeRepo({
      before: (repo) =>
        edit(repo, testPath, "assert.equal(add(-2, 1), -1);", "assert.equal(add(-2, 1), 99);"),
      after: (repo) =>
        edit(repo, testPath, "assert.equal(add(-2, 1), 99);", "assert.equal(add(-2, 1), -1);"),
    });
    const verdict = check(fixture);
    expect(verdict).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
      census: { base: { state: "failed" } },
    });
    noFalseDeletions(verdict);
  });

  it("runs real Stryker and the census for a mixed source and test diff", () => {
    const fixture = makeRepo({
      after: (repo) => {
        edit(repo, sourcePath, "return left + right;", "return left + right + 0;");
        edit(
          repo,
          testPath,
          '  it.skip("pending example"',
          '  it("adds zero", function () { assert.equal(add(1, 0), 1); });\n\n  it.skip("pending example"',
        );
      },
    });
    const verdict = check(fixture, { mutation: true });
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      tool: { engines: { stryker: "10.1.1" } },
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.score.killRate).not.toBeNull();
    expect(verdict.score.killed).toBeGreaterThan(0);
    expect(caseIn(verdict, "head", "adds zero")).toMatchObject({
      status: "passed",
      assertions: null,
    });
    noFalseDeletions(verdict);
  });

  it("matches an unchanged test file across a git rename", () => {
    const destination = "project/test/moved.js";
    const fixture = makeRepo({
      after: (repo) => {
        repo.git("mv", testPath, destination);
      },
    });
    expect(fixture.repo.git("diff", "--name-status", "-M", fixture.base, fixture.head)).toMatch(
      /^R100/m,
    );
    const verdict = check(fixture);
    expect(verdict).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.census?.base.tests).toHaveLength(3);
    expect(verdict.census?.head.tests).toHaveLength(3);
    expect(verdict.census?.base.tests.every((test) => test.file === testPath)).toBe(true);
    expect(verdict.census?.head.tests.every((test) => test.file === destination)).toBe(true);
    noFalseDeletions(verdict);
  });

  it("distinguishes structured title paths even when flattened titles collide", () => {
    const cases = (flip: boolean) => `
describe("alpha beta", function () { it${flip ? ".skip" : ""}("gamma", function () {}); });
describe("alpha", function () { it${flip ? "" : ".skip"}("beta gamma", function () {}); });
describe("outer > inner", function () { it${flip ? ".skip" : ""}("leaf", function () {}); });
describe("outer", function () { describe("inner", function () { it${flip ? "" : ".skip"}("leaf", function () {}); }); });
`;
    const fixture = makeRepo({
      before: (repo) => repo.write(testPath, cases(false)),
      after: (repo) => repo.write(testPath, cases(true)),
    });
    const verdict = check(fixture);
    expect(verdict).toMatchObject({
      status: "fail",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.census?.base.tests).toHaveLength(4);
    expect(verdict.census?.head.tests).toHaveLength(4);
    expect(
      verdict.weakening.filter(
        (finding) => finding.rule === "test_skipped" && finding.severity === "error",
      ),
    ).toHaveLength(2);
    noFalseDeletions(verdict);
  });

  it("fails closed on ambiguous duplicate identities moved between files", () => {
    const first = "project/test/first.js";
    const second = "project/test/second.js";
    const body = 'it("shared identity", function () {});\n';
    const fixture = makeRepo({
      before: (repo) => {
        repo.write(first, body);
        repo.write(second, body);
      },
      after: (repo) => {
        repo.remove(first);
        repo.write(second, body + body);
      },
    });
    const verdict = check(fixture);
    expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
    );
    noFalseDeletions(verdict);
  });

  it.each([
    ['it("adds positive numbers"', 'it.only("adds positive numbers"'],
    ['describe("addition"', 'describe.only("addition"'],
  ])("detects focus before Mocha filters the suite (%s)", (from, to) => {
    const fixture = makeRepo({
      before: (repo) =>
        repo.write(
          testPath,
          `${readFileSync(join(repo.dir, testPath), "utf8")}\ndescribe("unfocused suite", function () { it("still present", function () {}); });\n`,
        ),
      after: (repo) => edit(repo, testPath, from, to),
    });
    const verdict = check(fixture);
    expect(["fail", "error"]).toContain(verdict.status);
    const focusFinding = verdict.weakening.some(
      (finding) => finding.rule === "test_focused" && finding.severity === "error",
    );
    const focusEvidence =
      (verdict.census?.head.focused.length ?? 0) > 0 ||
      focusFinding ||
      /focus|\bonly\b/i.test(
        `${verdict.census?.head.reason ?? ""} ${verdict.census?.head.unverified?.join(" ") ?? ""}`,
      );
    expect(focusEvidence).toBe(true);
    if (verdict.status === "error") {
      expect(verdict.error?.code).toBe("census_unverified");
      expect(verdict.census?.head.state).toBe("unverified");
    } else expect(focusFinding).toBe(true);
    noFalseDeletions(verdict);
  });

  it.each([
    [
      "before each",
      "  beforeEach(function () {\n    assert.equal(ready, true);\n  });",
      '  beforeEach(function () {\n    throw new Error("before each failed");\n  });',
    ],
    ["after all", "    ready = false;", '    throw new Error("after failed");'],
  ])("does not report a successful census after a failing %s hook", (_name, from, to) => {
    const fixture = makeRepo({ after: (repo) => edit(repo, testPath, from, to) });
    const verdict = check(fixture);
    expect(verdict.status).toBe("error");
    expect(["test_failed", "census_unverified"]).toContain(verdict.error?.code);
    expect(["failed", "unverified"]).toContain(verdict.census?.head.state);
    noFalseDeletions(verdict);
  });

  it("does not accept an empty collection as an unchanged passing run", () => {
    const fixture = makeRepo({ after: (repo) => repo.write(testPath, "void 0;\n") });
    const verdict = check(fixture);
    if (verdict.census?.head.state === "ok") {
      expect(verdict.census.head.tests).toEqual([]);
      expect(verdict.status).toBe("fail");
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "test_deleted", severity: "error" }),
      );
    } else {
      expect(verdict).toMatchObject({
        status: "error",
        error: { code: "census_unverified" },
        census: { head: { state: "unverified" } },
      });
      noFalseDeletions(verdict);
    }
  });

  it("fails closed when a test aborts the runner process", () => {
    const fixture = makeRepo({
      after: (repo) => edit(repo, testPath, "assert.equal(add(2, 3), 5);", "process.exit(23);"),
    });
    const verdict = check(fixture);
    expect(verdict).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
      census: { head: { state: "unverified" } },
    });
    noFalseDeletions(verdict);
  });

  it.each(["parallel", "dynamic config", "MOCHA_OPTIONS"] as const)(
    "fails closed for unsupported %s",
    (kind) => {
      const fixture = makeRepo({
        before: (repo) => {
          if (kind === "parallel") {
            const path = "project/package.json";
            const manifest = JSON.parse(readFileSync(join(repo.dir, path), "utf8"));
            manifest.scripts.test = "mocha --parallel";
            repo.write(path, `${JSON.stringify(manifest, null, 2)}\n`);
          } else if (kind === "dynamic config") {
            repo.write(
              "project/.mocharc.cjs",
              'module.exports = { spec: process.env.MOCHA_SPEC || "test/*.js" };\n',
            );
          }
        },
      });
      const verdict = check(fixture, {
        mochaOptions: kind === "MOCHA_OPTIONS" ? "--grep=positive" : undefined,
      });
      expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect([verdict.census?.base.state, verdict.census?.head.state]).toContain("unverified");
      noFalseDeletions(verdict);
    },
  );
});
