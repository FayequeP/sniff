import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BudgetExceeded, RunBudget } from "../src/budget.js";
import { type CensusOptions, runCensus } from "../src/census/index.js";
import * as jsCensus from "../src/census/js.js";
import { runPytestCensus } from "../src/census/pytest.js";
import { runCheck } from "../src/check.js";
import { createClassifier } from "../src/classify.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const cleanupFailure = vi.hoisted(() => ({ prefix: "" }));
vi.mock(import("node:fs"), async (importOriginal) => {
  const fs = await importOriginal();
  return {
    ...fs,
    rmSync: (path: Parameters<typeof fs.rmSync>[0], options?: Parameters<typeof fs.rmSync>[1]) => {
      if (cleanupFailure.prefix && String(path).includes(cleanupFailure.prefix)) {
        throw new Error("simulated cleanup failure");
      }
      return fs.rmSync(path, options);
    },
  };
});

const originalTmp = process.env.TMPDIR;
const originalPath = process.env.PATH;
const vitestPackage = dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
const hasPytest = spawnSync("python3", ["-c", "import pytest"], { encoding: "utf8" }).status === 0;
let root: string;
let scratch: string;
let marker: string;
let repo: Repo;

function pids(): number[] {
  if (!existsSync(marker)) return [];
  return JSON.parse(readFileSync(marker, "utf8")) as number[];
}

function expectDead(expected: number): void {
  const processes = pids();
  expect(processes).toHaveLength(expected);
  for (const pid of processes) {
    expect(Number.isInteger(pid) && pid > 1).toBe(true);
    const result = spawnSync("/bin/ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" });
    expect(result.status !== 0 || /^\s*Z/.test(result.stdout), `process ${pid} is alive`).toBe(
      true,
    );
  }
}

function expectScratchRemoved(): void {
  expect(
    readdirSync(scratch).filter((name) =>
      /^sniff-(?:head|js-census|pytest-census|discovery|jest-discovery)-/.test(name),
    ),
  ).toEqual([]);
}

function sleeper(): string {
  return `const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
require('node:fs').writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, child.pid]));
setInterval(() => {}, 1000);`;
}

function options(base: string, file: string, budget: RunBudget): CensusOptions {
  const classify = createClassifier();
  return {
    root: repo.dir,
    cwd: repo.dir,
    base,
    head: base,
    workingTree: true,
    files: [{ path: file, status: "M", ranges: [{ start: 1, end: 1 }] }],
    classifyBase: classify,
    classifyHead: classify,
    discoverJsBase: true,
    discoverJsHead: true,
    budget,
  };
}

function installVitest(): void {
  repo.write(".gitignore", "node_modules\n");
  repo.write(
    "package.json",
    JSON.stringify({
      type: "module",
      scripts: { test: "vitest run" },
      devDependencies: { vitest: "5.1.2" },
    }),
  );
  mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
  symlinkSync(vitestPackage, join(repo.dir, "node_modules/vitest"), "dir");
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sniff-census-budget-test-"));
  scratch = join(root, "tmp");
  marker = join(root, "pids.json");
  mkdirSync(scratch);
  process.env.TMPDIR = scratch;
  repo = createRepo();
});

afterEach(() => {
  cleanupFailure.prefix = "";
  vi.restoreAllMocks();
  for (const pid of pids().filter((value) => Number.isInteger(value) && value > 1)) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {}
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  if (originalTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = originalTmp;
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  repo.cleanup();
  rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("shared census budget", { timeout: 30_000 }, () => {
  it("passes the same budget to both census sides", () => {
    repo.write("package.json", JSON.stringify({ devDependencies: { vitest: "5.1.2" } }));
    repo.write("example.test.js", "test('example', () => {});\n");
    const base = repo.commit("base");
    repo.write("example.test.js", "test('example', () => { expect(1).toBe(1); });\n");
    const budget = new RunBudget(1);
    const runner = vi.spyOn(jsCensus, "runJsCensus").mockReturnValue({
      tests: [],
      focused: [],
      state: "ok",
      reason: null,
    });
    runCensus(options(base, "example.test.js", budget));
    expect(runner).toHaveBeenCalledTimes(2);
    expect(runner.mock.calls.map(([request]) => request.budget)).toEqual([budget, budget]);
    expectScratchRemoved();
  });

  it("preserves successful real Vitest results with and without a budget", () => {
    installVitest();
    repo.write(
      "example.test.js",
      "import { expect, test } from 'vitest'; test('works', () => expect(1).toBe(1));\n",
    );
    const request = {
      root: repo.dir,
      cwd: repo.dir,
      files: ["example.test.js"],
      runner: "vitest" as const,
    };
    const withoutBudget = jsCensus.runJsCensus(request);
    const withBudget = jsCensus.runJsCensus({ ...request, budget: new RunBudget(1) });
    expect(withoutBudget).toMatchObject({
      state: "ok",
      tests: [{ name: "works", status: "passed" }],
    });
    expect(withBudget).toEqual(withoutBudget);
    expectScratchRemoved();
  });

  it.each(["discovery", "js-census", "pytest-census"])(
    "preserves the deadline diagnostic if %s scratch cleanup fails",
    (kind) => {
      const budget = new RunBudget(1);
      const prefix = `sniff-${kind}-`;
      let run: () => unknown;
      if (kind === "pytest-census") {
        repo.write("test_example.py", "def test_example(): pass\n");
        run = () =>
          runPytestCensus({ root: repo.dir, cwd: repo.dir, files: ["test_example.py"], budget });
      } else {
        installVitest();
        if (kind === "discovery") {
          repo.write("vitest.config.mjs", "export default {};\n");
          repo.write("example.integration.js", "export const a = 1;\n");
          const base = repo.commit("base");
          run = () => runCensus(options(base, "example.integration.js", budget));
        } else {
          repo.write("example.test.js", "test('example', () => {});\n");
          run = () =>
            jsCensus.runJsCensus({
              root: repo.dir,
              cwd: repo.dir,
              files: ["example.test.js"],
              runner: "vitest",
              budget,
            });
        }
      }
      cleanupFailure.prefix = prefix;
      vi.spyOn(budget, "check").mockImplementation(() => {
        if (readdirSync(scratch).some((name) => name.startsWith(prefix))) {
          throw new BudgetExceeded();
        }
      });
      let failure: unknown;
      try {
        run();
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeInstanceOf(BudgetExceeded);
      expect((failure as Error).message).toContain("Cleanup failed: simulated cleanup failure");
    },
  );

  it.each(["ls-tree", "show"])("propagates a timeout from discovery git %s", (command) => {
    repo.write("package.json", JSON.stringify({ scripts: { test: "custom test" } }));
    repo.write("src/example.js", "export const a = 1;\n");
    const base = repo.commit("base");
    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    const bin = join(root, "bin");
    mkdirSync(bin);
    const shim = join(bin, "git");
    const trace = join(root, "git-commands.jsonl");
    writeFileSync(
      shim,
      `#!${process.execPath}\nconst args = process.argv.slice(2);\nrequire('node:fs').appendFileSync(${JSON.stringify(trace)}, JSON.stringify(args) + '\\n');\nif (args.includes(${JSON.stringify(command)})) { ${sleeper()} } else { const result = require('node:child_process').spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit', env: { ...process.env, PATH: ${JSON.stringify(originalPath ?? "")} } }); process.exit(result.status ?? 1); }\n`,
    );
    chmodSync(shim, 0o755);
    process.env.PATH = `${bin}${delimiter}${originalPath ?? ""}`;
    expect(() => runCensus(options(base, "src/example.js", new RunBudget(0.05)))).toThrow(
      BudgetExceeded,
    );
    expect(existsSync(marker), readFileSync(trace, "utf8")).toBe(true);
    expectDead(2);
    expectScratchRemoved();
  });

  it("propagates a timeout while inspecting embedded pytest configuration", () => {
    repo.write("pyproject.toml", '[tool.pytest.ini_options]\naddopts = "-q"\n');
    const base = repo.commit("base");
    repo.write("pyproject.toml", '[tool.pytest.ini_options]\naddopts = "-v"\n');
    const bin = join(root, "bin");
    mkdirSync(bin);
    const python = join(bin, "python3");
    writeFileSync(python, `#!${process.execPath}\n${sleeper()}\n`);
    chmodSync(python, 0o755);
    process.env.PATH = `${bin}${delimiter}${originalPath ?? ""}`;
    expect(() => runCensus(options(base, "pyproject.toml", new RunBudget(0.05)))).toThrow(
      BudgetExceeded,
    );
    expectDead(2);
    expectScratchRemoved();
  });

  it("propagates a timeout from Vitest discovery and removes worktrees", () => {
    installVitest();
    repo.write(
      "vitest.config.mjs",
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid]));\nwhile (true) {}\nexport default { test: { include: ['**/*.integration.js'] } };\n`,
    );
    repo.write("example.integration.js", "export const a = 1;\n");
    const base = repo.commit("base");
    const worktrees = repo.git("worktree", "list", "--porcelain");
    expect(() => runCensus(options(base, "example.integration.js", new RunBudget(0.13)))).toThrow(
      BudgetExceeded,
    );
    expectDead(1);
    expect(repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
    expectScratchRemoved();
  });

  it.each(["configuration", "list"])("propagates a timeout from Jest discovery %s", (stage) => {
    repo.write(".gitignore", "node_modules\n");
    repo.write(
      "package.json",
      JSON.stringify({ scripts: { test: "jest" }, devDependencies: { jest: "30.0.0" } }),
    );
    repo.write("jest.config.cjs", "module.exports = {};\n");
    repo.write("example.integration.js", "export const a = 1;\n");
    repo.write(
      "node_modules/jest/package.json",
      JSON.stringify({
        name: "jest",
        version: "30.0.0",
        exports: { "./package.json": "./package.json", "./bin/jest": "./bin/jest.cjs" },
      }),
    );
    repo.write(
      "node_modules/jest/bin/jest.cjs",
      `const args = process.argv.slice(2);
if (${JSON.stringify(stage)} === 'configuration' || !args.includes('--showConfig')) { ${sleeper()} }
else console.log(JSON.stringify({ configs: [{ testRunner: '/node_modules/jest-circus/index.js', runner: '/node_modules/jest-runner/index.js', cacheDirectory: args.find(arg => arg.startsWith('--cacheDirectory=')).slice('--cacheDirectory='.length) }], globalConfig: { testSequencer: '/node_modules/@jest/test-sequencer/index.js' } }));`,
    );
    const base = repo.commit("base");
    const worktrees = repo.git("worktree", "list", "--porcelain");
    expect(() => runCensus(options(base, "example.integration.js", new RunBudget(0.1)))).toThrow(
      BudgetExceeded,
    );
    expectDead(2);
    expect(repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
    expectScratchRemoved();
  });

  it.each(["configuration", "run"])("propagates a timeout from Jest %s", (stage) => {
    repo.write("package.json", "{}\n");
    repo.write("example.test.js", "test('example', () => {});\n");
    repo.write(
      "node_modules/jest/package.json",
      JSON.stringify({
        name: "jest",
        version: "30.0.0",
        exports: { "./bin/jest": "./bin/jest.cjs" },
      }),
    );
    repo.write(
      "node_modules/jest/bin/jest.cjs",
      `const args = process.argv.slice(2);
if (${JSON.stringify(stage)} === 'configuration' || !args.includes('--showConfig')) { ${sleeper()} }
else console.log(JSON.stringify({ version: '30.0.0', configs: [{ testEnvironment: 'node', testRunner: '/node_modules/jest-circus/index.js', runner: '/node_modules/jest-runner/index.js', cacheDirectory: args.find(arg => arg.startsWith('--cacheDirectory=')).slice('--cacheDirectory='.length), setupFilesAfterEnv: [] }], globalConfig: {} }));`,
    );
    expect(() =>
      jsCensus.runJsCensus({
        root: repo.dir,
        cwd: repo.dir,
        files: ["example.test.js"],
        runner: "jest",
        budget: new RunBudget(0.05),
      }),
    ).toThrow(BudgetExceeded);
    expectDead(2);
    expectScratchRemoved();
  });

  it("propagates a timeout from pytest and removes its scratch directory", () => {
    repo.write("test_example.py", "def test_example(): pass\n");
    repo.write(".venv/bin/python", `#!${process.execPath}\n${sleeper()}\n`);
    chmodSync(join(repo.dir, ".venv/bin/python"), 0o755);
    expect(() =>
      runPytestCensus({
        root: repo.dir,
        cwd: repo.dir,
        files: ["test_example.py"],
        budget: new RunBudget(0.05),
      }),
    ).toThrow(BudgetExceeded);
    expectDead(2);
    expectScratchRemoved();
  });

  it.skipIf(!hasPytest)("terminates a hanging real pytest test and its child", () => {
    repo.write(
      "test_hang.py",
      `import json, os, subprocess, sys, time
def test_hang():
    child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(600)'], start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    with open(${JSON.stringify(marker)}, 'w') as marker:
        json.dump([os.getpid(), child.pid], marker)
    while True:
        time.sleep(1)
`,
    );
    expect(() =>
      runPytestCensus({
        root: repo.dir,
        cwd: repo.dir,
        files: ["test_hang.py"],
        budget: new RunBudget(0.1),
      }),
    ).toThrow(BudgetExceeded);
    expectDead(2);
    expectScratchRemoved();
  });

  it("reports budget_exceeded for a hanging real Vitest run and kills its process tree", () => {
    installVitest();
    const source = `import { test } from 'vitest';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
test('hang', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, child.pid]));
  await new Promise(() => {});
}, 60000);
`;
    repo.write("example.test.js", source);
    const base = repo.commit("base");
    repo.write("example.test.js", `${source}\n`);
    const worktrees = repo.git("worktree", "list", "--porcelain");
    const verdict = runCheck({ cwd: repo.dir, base, mutation: false, maxMinutes: 0.18 });
    expect(verdict).toMatchObject({
      status: "budget_exceeded",
      error: { code: "budget_exceeded", message: expect.stringContaining("--max-minutes") },
    });
    expect(verdict.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "census_unverified" }),
    );
    expectDead(2);
    expect(repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
    expectScratchRemoved();
  });
});
