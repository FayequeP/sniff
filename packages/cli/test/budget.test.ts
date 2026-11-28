import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BudgetExceeded, RunBudget, spawnWithBudget } from "../src/budget.js";
import { runCheck } from "../src/check.js";
import { runMutmut } from "../src/engines/mutmut.js";
import { Verdict } from "../src/verdict.js";
import { cannedReport, installFakeStryker } from "./helpers/fake-stryker.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const posix = process.platform !== "win32";
const originalTmp = process.env.TMPDIR;
const originalPath = process.env.PATH;
let scratch: string;
let repo: Repo;
let marker: string;

function sleeper(path: string, detached = false, grandchild = false): string {
  const child = grandchild
    ? `const { spawn } = require('node:child_process');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
require('node:fs').writeFileSync(${JSON.stringify(`${path}.grandchild`)}, String(child.pid));
setInterval(() => {}, 1000);`
    : "setInterval(() => {}, 1000)";
  return `const fs = require('node:fs');
const { spawn } = require('node:child_process');
const child = spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'ignore', detached: ${detached} });
fs.writeFileSync(${JSON.stringify(path)}, JSON.stringify([process.pid, child.pid]));
process.on('SIGTERM', () => fs.writeFileSync(${JSON.stringify(`${path}.term`)}, 'SIGTERM'));
setInterval(() => {}, 1000);`;
}

function fakePython(path: string, sleepy: string, realPython?: string): string {
  return `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const code = args[1] || '';
if (args[0] === '-I' && code.endsWith('sniff_pyscan.py')) {
  process.exit(spawnSync(${JSON.stringify(realPython ?? "python3")}, args, { stdio: 'inherit' }).status ?? 1);
}
let stage = args[0] === '-I' ? args[2]
  : code.includes('m.version') ? 'version'
  : code.includes('walk_mutatable_files') ? 'source'
  : 'run';
if (stage === ${JSON.stringify(sleepy)}) { ${sleeper(path)} }
else if (stage === 'version') console.log('3.8.1');
else if (stage === 'scan') console.log(JSON.stringify({ functions: [{ file: 'src/a.py', class: null, name: 'f', lines: [1] }], skipped: [] }));
else if (stage === 'source') console.log(JSON.stringify(['src/a.py']));
else if (stage === 'map') console.log(JSON.stringify({ meta_files: 0, matched: 0, mutants: [] }));
`;
}

function processes(path = marker): number[] {
  let pids: number[] = [];
  try {
    pids = JSON.parse(readFileSync(path, "utf8")) as number[];
  } catch {}
  try {
    pids.push(Number(readFileSync(`${path}.grandchild`, "utf8")));
  } catch {}
  return pids;
}

function expectDead(pids: number[], expected = 2): void {
  expect(pids).toHaveLength(expected);
  for (const pid of pids) {
    expect(Number.isInteger(pid) && pid > 1).toBe(true);
    const ps = spawnSync("/bin/ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" });
    expect(
      ps.status !== 0 || /^\s*Z/.test(ps.stdout),
      `process ${pid} is alive: ${ps.stdout}`,
    ).toBe(true);
  }
  rmSync(marker, { force: true });
  rmSync(`${marker}.grandchild`, { force: true });
}

function assertCleanup(before: string): void {
  expect(repo.git("worktree", "list", "--porcelain")).toBe(before);
  expect(readdirSync(scratch).filter((name) => /^sniff-(head|stryker)-/.test(name))).toEqual([]);
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "sniff-budget-test-"));
  process.env.TMPDIR = scratch;
  repo = createRepo();
  marker = join(scratch, "pids.json");
});

afterEach(() => {
  if (existsSync(marker) || existsSync(`${marker}.grandchild`)) {
    const pids = processes().filter((pid) => Number.isInteger(pid) && pid > 1);
    for (const pid of pids) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {}
    }
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
  }
  if (originalTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = originalTmp;
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  repo.cleanup();
  rmSync(scratch, { recursive: true, force: true });
});

describe("Windows budget compatibility", () => {
  it("keeps default runs working and rejects an explicit unsupported budget", () => {
    repo.write("base.ts", "const x = 1;\n");
    const base = repo.commit("base");
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      expect(runCheck({ cwd: repo.dir, base, mutation: false }).status).toBe("skipped");
      const diagnostics: string[] = [];
      expect(
        runCheck({
          cwd: repo.dir,
          base,
          maxMinutes: 1,
          onDiagnostic: (text) => diagnostics.push(text),
        }),
      ).toMatchObject({
        status: "error",
        error: {
          code: "engine_failed",
          message: "Inspect the local engine logs, then rerun Sniff.",
        },
      });
      expect(diagnostics).toEqual([expect.stringContaining("not supported on Windows")]);
    } finally {
      if (platform) Object.defineProperty(process, "platform", platform);
    }
  });
});

describe.skipIf(!posix)("run budgets", () => {
  it("rejects invalid budgets and preserves ordinary subprocess results", () => {
    for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RunBudget(value)).toThrow(RangeError);
    }
    const run = spawnWithBudget(
      process.execPath,
      ["-e", "process.stdout.write('ok'); process.stderr.write('warning')"],
      { encoding: "utf8" },
      new RunBudget(1),
    );
    expect(run).toMatchObject({ status: 0, stdout: "ok", stderr: "warning" });
    const binary = spawnWithBudget(
      process.execPath,
      ["-e", "process.stdin.pipe(process.stdout)"],
      { encoding: "latin1", input: "é🐶" },
      new RunBudget(1),
    );
    expect(Buffer.from(binary.stdout, "latin1").toString("utf8")).toBe("é🐶");
    const missing = spawnWithBudget(
      "sniff-nonexistent-command",
      [],
      { encoding: "utf8" },
      new RunBudget(1),
    );
    expect((missing.error as NodeJS.ErrnoException).code).toBe("ENOENT");
  });

  it("defaults runCheck to ten minutes and gives an actionable expiry hint", () => {
    const now = process.hrtime.bigint();
    const clock = vi.spyOn(process.hrtime, "bigint");
    clock.mockReturnValueOnce(now - 600_000_000_001n).mockReturnValue(now);
    try {
      const verdict = runCheck({ cwd: repo.dir, base: "HEAD" });
      expect(verdict).toMatchObject({
        status: "budget_exceeded",
        error: { code: "budget_exceeded", message: expect.stringContaining("raise --max-minutes") },
      });
    } finally {
      clock.mockRestore();
    }
  });

  it("kills the whole group and waits for descendants before returning", () => {
    const start = performance.now();
    expect(() =>
      spawnWithBudget(
        process.execPath,
        ["-e", sleeper(marker, false, true)],
        { encoding: "utf8" },
        new RunBudget(0.02),
      ),
    ).toThrow(BudgetExceeded);
    expect(performance.now() - start).toBeLessThan(10_000);
    expect(readFileSync(`${marker}.term`, "utf8")).toBe("SIGTERM");
    expectDead(processes(), 3);
  }, 15_000);

  it("still enforces the deadline when the group leader exits first", () => {
    const script = `${sleeper(marker)}\nprocess.exit(0);`;
    expect(() =>
      spawnWithBudget(process.execPath, ["-e", script], { encoding: "utf8" }, new RunBudget(0.02)),
    ).toThrow(BudgetExceeded);
    expectDead(processes());
  }, 15_000);

  it("kills a detached descendant outside the engine process group", () => {
    expect(() =>
      spawnWithBudget(
        process.execPath,
        ["-e", sleeper(marker, true)],
        { encoding: "utf8" },
        new RunBudget(0.025),
      ),
    ).toThrow(BudgetExceeded);
    expectDead(processes());
  }, 15_000);

  it("tracks a detached descendant after its parent exits", () => {
    const script = `${sleeper(marker, true)}\nsetTimeout(() => process.exit(0), 300);`;
    expect(() =>
      spawnWithBudget(process.execPath, ["-e", script], { encoding: "utf8" }, new RunBudget(0.025)),
    ).toThrow(BudgetExceeded);
    expectDead(processes());
  }, 15_000);

  it("cleans a running process group if output exceeds maxBuffer", () => {
    const script = `${sleeper(marker)}\nprocess.stdout.write('x'.repeat(100_000));`;
    const run = spawnWithBudget(
      process.execPath,
      ["-e", script],
      { encoding: "utf8", maxBuffer: 1024 },
      new RunBudget(1),
    );
    expect((run.error as NodeJS.ErrnoException).code).toBe("ENOBUFS");
    expectDead(processes());
  }, 15_000);

  it("classifies a shared supervisor that cannot start", () => {
    const executable = Object.getOwnPropertyDescriptor(process, "execPath");
    Object.defineProperty(process, "execPath", { value: join(scratch, "missing-node") });
    try {
      const options = { encoding: "utf8" as const };
      const budget = new RunBudget(1);
      const shared = spawnWithBudget("ignored", [], options, budget, process.pid);
      expect(shared.error).toMatchObject({ code: "ESUPERVISOR" });
      const ordinary = spawnWithBudget("ignored", [], options, budget);
      expect(ordinary.error).toMatchObject({ code: "ENOENT" });
    } finally {
      if (executable) Object.defineProperty(process, "execPath", executable);
    }
  });

  it("rejects an unrelated shared process group", () => {
    const early = spawnWithBudget(
      process.execPath,
      ["-e", ""],
      { encoding: "utf8" },
      new RunBudget(0.05),
      process.pid + 1,
    );
    expect(early.error).toMatchObject({
      code: "ESUPERVISOR",
      message: "The analyzer process group is unavailable.",
    });
    expect(() =>
      spawnWithBudget(
        process.execPath,
        ["-e", "setInterval(() => {}, 1000)"],
        { encoding: "utf8" },
        new RunBudget(0.005),
        process.pid + 1,
      ),
    ).toThrow("The analyzer process group is unavailable");
  }, 15_000);

  it("enforces the deadline during git preflight", () => {
    repo.write("base.ts", "const x = 1;\n");
    const base = repo.commit("base");
    const bin = join(scratch, "bin");
    const git = join(bin, "git");
    mkdirSync(bin);
    writeFileSync(git, `#!${process.execPath}\n${sleeper(marker)}\n`);
    chmodSync(git, 0o755);
    process.env.PATH = `${bin}:${originalPath}`;
    const verdict = runCheck({ cwd: repo.dir, base, maxMinutes: 0.02 });
    expect(verdict).toMatchObject({
      status: "budget_exceeded",
      error: { code: "budget_exceeded" },
      base: null,
      head: null,
    });
    expect(Verdict.safeParse(verdict).success).toBe(true);
    expectDead(processes());
  }, 15_000);

  it("removes a locked worktree if snapshot creation times out", () => {
    repo.write("src/a.ts", "export const a = 1;\n");
    const base = repo.commit("base");
    repo.write("src/a.ts", "export const a = 2;\n");
    const head = repo.commit("head");
    const before = repo.git("worktree", "list", "--porcelain");
    const bin = join(scratch, "bin");
    mkdirSync(bin);
    const git = join(bin, "git");
    writeFileSync(
      git,
      `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const result = spawnSync('/usr/bin/git', args, { stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);
if (args.includes('worktree') && args.includes('add')) {
  const locked = spawnSync('/usr/bin/git', ['-C', ${JSON.stringify(repo.dir)}, 'worktree', 'lock', args.at(-2)], { stdio: 'inherit' });
  if (locked.status !== 0) process.exit(locked.status ?? 1);
  ${sleeper(marker)}
}
`,
    );
    chmodSync(git, 0o755);
    process.env.PATH = `${bin}:${originalPath}`;
    const verdict = runCheck({ cwd: repo.dir, base, head, maxMinutes: 0.075 });
    expect(verdict).toMatchObject({
      status: "budget_exceeded",
      error: { code: "budget_exceeded" },
    });
    expectDead(processes());
    assertCleanup(before);
  }, 20_000);

  it("stops a slow Python weakening scanner before snapshot cleanup", () => {
    repo.write("src/a.py", "def f(): return 1\n");
    const base = repo.commit("base");
    repo.write("src/a.py", "def f(): return 2\n");
    const head = repo.commit("head");
    const before = repo.git("worktree", "list", "--porcelain");
    const bin = join(scratch, "bin");
    mkdirSync(bin);
    const python = join(bin, "python3");
    writeFileSync(python, `#!${process.execPath}\n${sleeper(marker)}\n`);
    chmodSync(python, 0o755);
    process.env.PATH = `${bin}:${originalPath}`;
    const verdict = runCheck({ cwd: repo.dir, base, head, maxMinutes: 0.09 });
    expect(verdict).toMatchObject({
      status: "budget_exceeded",
      error: { code: "budget_exceeded" },
    });
    expectDead(processes());
    assertCleanup(before);
  }, 20_000);

  it("stops a sleepy Stryker in a snapshot before removing the worktree", () => {
    repo.write("src/a.ts", "export const a = 1;\n");
    const base = repo.commit("base");
    repo.write("src/a.ts", "export const a = 2;\n");
    const head = repo.commit("head");
    installFakeStryker(repo.dir);
    writeFileSync(
      join(repo.dir, "node_modules/@stryker-mutator/core/bin/stryker.mjs"),
      `import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\n${sleeper(marker, true)}\n`,
    );
    const before = repo.git("worktree", "list", "--porcelain");
    const verdict = runCheck({ cwd: repo.dir, base, head, maxMinutes: 0.06 });
    expect(verdict).toMatchObject({
      status: "budget_exceeded",
      error: { code: "budget_exceeded" },
      base,
      head,
    });
    expect(verdict.durationMs).toBeGreaterThanOrEqual(3500);
    expectDead(processes());
    assertCleanup(before);
  }, 20_000);

  it.each(["version", "scan", "source", "run", "map"])(
    "times out in mutmut %s and restores pre-existing files",
    (stage) => {
      repo.write("src/a.py", "def f(): return 1\n");
      repo.write("mutants/original.txt", "keep me");
      const python = join(scratch, "fake-python");
      writeFileSync(python, fakePython(marker, stage));
      chmodSync(python, 0o755);
      expect(() =>
        runMutmut({
          root: repo.dir,
          projectDir: repo.dir,
          python,
          files: [{ path: "src/a.py", status: "M", ranges: [{ start: 1, end: 1 }] }],
          budget: new RunBudget(0.035),
        }),
      ).toThrow(BudgetExceeded);
      expectDead(processes());
      expect(readFileSync(join(repo.dir, "mutants/original.txt"), "utf8")).toBe("keep me");
      expect(existsSync(join(repo.dir, "mutants.sniff-bak"))).toBe(false);
    },
    15_000,
  );
});

describe.skipIf(!posix)("--max-minutes CLI", () => {
  let build: string;
  let bin: string;
  beforeAll(() => {
    build = mkdtempSync(join(tmpdir(), "sniff-budget-build-"));
    const root = resolve(
      dirname(fileURLToPath(new URL("../package.json", import.meta.url))),
      "../..",
    );
    execFileSync(join(root, "node_modules/.bin/tsc"), [
      "-p",
      join(root, "packages/cli/tsconfig.json"),
      "--outDir",
      join(build, "dist"),
      "--declaration",
      "false",
      "--sourceMap",
      "false",
    ]);
    writeFileSync(join(build, "package.json"), '{"type":"module"}');
    symlinkSync(join(root, "packages/cli/node_modules"), join(build, "node_modules"), "dir");
    cpSync(join(root, "packages/cli/py"), join(build, "py"), { recursive: true });
    bin = join(build, "dist/main.js");
  });
  afterAll(() => rmSync(build, { recursive: true, force: true }));

  it("rejects invalid values and exits 2 with a budget verdict on expiry", () => {
    for (const raw of ["", " ", "0", "-1", "Infinity", "NaN"]) {
      const result = spawnSync(process.execPath, [bin, "check", `--max-minutes=${raw}`], {
        cwd: repo.dir,
        encoding: "utf8",
      });
      expect(result.status, raw).toBe(2);
      expect(result.stderr).toContain("--max-minutes must be a positive finite number");
    }
    repo.write("src/a.ts", "const a = 1;\n");
    const base = repo.commit("base");
    const result = spawnSync(
      process.execPath,
      [bin, "check", "--base", base, "--max-minutes", "0.000000001"],
      { cwd: repo.dir, encoding: "utf8" },
    );
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: "budget_exceeded",
      error: { code: "budget_exceeded" },
    });
  }, 15_000);

  it("exits 2 with completed Stryker results when mutmut times out", () => {
    const realPython = execFileSync("which", ["python3"], { encoding: "utf8" }).trim();
    repo.write("src/a.ts", "export const a = 1;\n");
    repo.write("src/a.py", "def f(): return 1\n");
    const base = repo.commit("base");
    repo.write("src/a.ts", "export const a = 2;\n");
    repo.write("src/a.py", "def f(): return 2\n");
    repo.write(
      "canned.json",
      cannedReport("src/a.ts", "export const a = 2;\n", [
        {
          mutatorName: "NumberLiteral",
          replacement: "0",
          status: "Survived",
          location: { start: { line: 1, column: 18 }, end: { line: 1, column: 19 } },
        },
      ]),
    );
    const head = repo.commit("head");
    installFakeStryker(repo.dir);
    const fakeBin = join(scratch, "bin");
    mkdirSync(fakeBin);
    const python = join(fakeBin, "python3");
    writeFileSync(python, fakePython(marker, "run", realPython));
    chmodSync(python, 0o755);
    const before = repo.git("worktree", "list", "--porcelain");
    process.env.PATH = `${fakeBin}:${originalPath}`;
    const result = spawnSync(
      process.execPath,
      [bin, "check", "--base", base, "--head", head, "--max-minutes", "0.12"],
      { cwd: repo.dir, encoding: "utf8" },
    );
    expect(result.status, result.stderr).toBe(2);
    const verdict = JSON.parse(result.stdout);
    expect(verdict).toMatchObject({
      status: "budget_exceeded",
      error: { code: "budget_exceeded" },
      score: { survived: 1 },
      tool: { engines: { stryker: "10.1.1" } },
    });
    expect(verdict.mutants).toHaveLength(1);
    expectDead(processes());
    assertCleanup(before);
  }, 25_000);

  it.each([
    ["local", "running"],
    ["local", "exited"],
    ["global", "running"],
  ])(
    "enforces the %s resolver deadline when the resolver is %s through the compiled CLI",
    (deadline, resolver) => {
      repo.write(".gitignore", "node_modules/\n");
      repo.write("package.json", "{}\n");
      repo.write("node_modules/example-package/package.json", '{"main":"index.cjs"}\n');
      repo.write("node_modules/example-package/index.cjs", "exports.reading=2;\n");
      const test = (matcher: string) =>
        `const {reading}=require('example-package');test('case',()=>expect(reading).${matcher});\n`;
      repo.write("case.test.mjs", test("toEqual(2)"));
      const base = repo.commit("base");
      repo.write("case.test.mjs", test("toBeTruthy()"));
      const head = repo.commit("head");
      const preload = join(scratch, "resolver-preload.cjs");
      writeFileSync(
        preload,
        `if (process.execArgv.includes('--experimental-import-meta-resolve')) {
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
  require('node:fs').writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, child.pid]));
  ${resolver === "exited" ? "process.exit(0);" : "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);"}
}\n`,
      );
      const result = spawnSync(
        process.execPath,
        [
          bin,
          "check",
          "--base",
          base,
          "--head",
          head,
          "--no-mutation",
          "--max-minutes",
          deadline === "local" ? "0.16" : "0.04",
        ],
        {
          cwd: repo.dir,
          encoding: "utf8",
          env: {
            ...process.env,
            NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=${preload}`.trim(),
          },
          timeout: 20_000,
        },
      );
      const verdict = JSON.parse(result.stdout);
      if (deadline === "local") {
        expect(result.status, result.stderr).toBe(0);
        expect(verdict).toMatchObject({ status: "pass", error: null });
        expect(verdict.weakening).toEqual(
          expect.arrayContaining([expect.objectContaining({ severity: "warning" })]),
        );
      } else {
        expect(result.status, result.stderr).toBe(2);
        expect(verdict).toMatchObject({
          status: "budget_exceeded",
          error: { code: "budget_exceeded" },
        });
      }
      expectDead(processes());
    },
    25_000,
  );

  it("reports a shared-group supervisor failure as an engine error, not a deadline", () => {
    repo.write(".gitignore", "node_modules/\n");
    repo.write("package.json", "{}\n");
    repo.write("node_modules/example-package/package.json", '{"main":"index.cjs"}\n');
    repo.write("node_modules/example-package/index.cjs", "exports.reading=2;\n");
    const test = (matcher: string) =>
      `const {reading}=require('example-package');test('case',()=>expect(reading).${matcher});\n`;
    repo.write("case.test.mjs", test("toEqual(2)"));
    const base = repo.commit("base");
    repo.write("case.test.mjs", test("toBeTruthy()"));
    const head = repo.commit("head");
    const preload = join(scratch, "invalid-group-preload.cjs");
    writeFileSync(
      preload,
      `if (process.execArgv.some((arg) => arg.includes("const { jsWeakening } = await import"))) {
  Object.defineProperty(process, 'pid', { value: process.pid + 1 });
}\n`,
    );
    const result = spawnSync(
      process.execPath,
      [bin, "check", "--base", base, "--head", head, "--no-mutation", "--max-minutes", "0.16"],
      {
        cwd: repo.dir,
        encoding: "utf8",
        env: {
          ...process.env,
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=${preload}`.trim(),
        },
        timeout: 15_000,
      },
    );
    expect(result.status, result.stderr).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: "error",
      error: { code: "engine_failed" },
    });
  }, 20_000);

  it("fails when the resolver supervisor crashes before startup but keeps real timeouts advisory", () => {
    repo.write(".gitignore", "node_modules/\n");
    repo.write("package.json", "{}\n");
    repo.write("node_modules/example-package/package.json", '{"main":"index.cjs"}\n');
    repo.write("node_modules/example-package/index.cjs", "exports.reading=2;\n");
    const test = (matcher: string) =>
      `const {reading}=require('example-package');test('case',()=>expect(reading).${matcher});\n`;
    repo.write("case.test.mjs", test("toEqual(2)"));
    const base = repo.commit("base");
    repo.write("case.test.mjs", test("toBeTruthy()"));
    const head = repo.commit("head");
    const preload = join(scratch, "supervisor-crash-preload.cjs");
    const crashed = join(scratch, "supervisor-crashed");
    const resolverStarted = join(scratch, "resolver-started");
    writeFileSync(
      preload,
      `const fs = require('node:fs');
if (process.env.SNIFF_TEST_RESOLVER === 'crash' && process.execArgv.some((arg) => arg.includes('config.groupLeader !== process.ppid'))) {
  fs.writeFileSync(${JSON.stringify(crashed)}, 'crashed');
  process.exit(31);
}
if (process.execArgv.includes('--experimental-import-meta-resolve')) {
  fs.writeFileSync(${JSON.stringify(resolverStarted)}, 'started');
  if (process.env.SNIFF_TEST_RESOLVER === 'timeout') {
    fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid]));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
}\n`,
    );
    const run = (mode: string) =>
      spawnSync(
        process.execPath,
        [bin, "check", "--base", base, "--head", head, "--no-mutation", "--max-minutes", "0.16"],
        {
          cwd: repo.dir,
          encoding: "utf8",
          env: {
            ...process.env,
            NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=${preload}`.trim(),
            SNIFF_TEST_RESOLVER: mode,
          },
          timeout: 20_000,
        },
      );

    const healthy = run("healthy");
    expect(healthy.status, healthy.stderr).toBe(1);
    expect(JSON.parse(healthy.stdout)).toMatchObject({
      status: "fail",
      weakening: expect.arrayContaining([
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      ]),
    });
    expect(existsSync(resolverStarted)).toBe(true);
    rmSync(resolverStarted);

    const failed = run("crash");
    expect(existsSync(crashed)).toBe(true);
    expect(existsSync(resolverStarted)).toBe(false);
    expect(failed.status, failed.stderr).toBe(2);
    expect(JSON.parse(failed.stdout)).toMatchObject({
      status: "error",
      error: { code: "engine_failed" },
    });

    const timeout = run("timeout");
    expect(existsSync(resolverStarted)).toBe(true);
    expect(timeout.status, timeout.stderr).toBe(0);
    expect(JSON.parse(timeout.stdout)).toMatchObject({
      status: "pass",
      error: null,
      weakening: expect.arrayContaining([
        expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
      ]),
    });
    expectDead(processes(), 1);
  }, 30_000);

  it.each(["json", "text"])(
    "returns an error verdict with completed results when the JS worker fails (%s)",
    (format) => {
      const source = "export const a = 2;\n";
      repo.write(".gitignore", "node_modules/\n");
      repo.write("src/a.ts", "export const a = 1;\n");
      repo.write("case.test.mjs", "test('case',()=>expect(1).toBe(1));\n");
      repo.write(
        "canned.json",
        cannedReport("src/a.ts", source, [
          {
            mutatorName: "NumberLiteral",
            replacement: "0",
            status: "Survived",
            location: { start: { line: 1, column: 18 }, end: { line: 1, column: 19 } },
          },
        ]),
      );
      const base = repo.commit("base");
      repo.write("src/a.ts", source);
      repo.remove("case.test.mjs");
      symlinkSync("missing-test-source.mjs", join(repo.dir, "case.test.mjs"));
      installFakeStryker(repo.dir);
      const result = spawnSync(
        process.execPath,
        [bin, "check", "--base", base, "--format", format],
        {
          cwd: repo.dir,
          encoding: "utf8",
        },
      );
      expect(result.status, result.stderr).toBe(2);
      expect(result.stderr).toBe("JavaScript weakening analysis failed.\n");
      if (format === "json") {
        const verdict = JSON.parse(result.stdout);
        expect(verdict).toMatchObject({
          status: "error",
          error: { code: "engine_failed" },
          score: { survived: 1 },
          tool: { engines: { stryker: "10.1.1" } },
        });
        expect(verdict.mutants).toHaveLength(1);
        expect(Verdict.safeParse(verdict).success).toBe(true);
      } else {
        expect(result.stdout).toContain("Sniff: error");
        expect(result.stdout).toContain("Survived: 1");
        expect(result.stdout).toContain("Inspect the local engine logs, then rerun Sniff.");
        expect(result.stdout).not.toContain("missing-test-source.mjs");
      }
    },
    25_000,
  );
});
