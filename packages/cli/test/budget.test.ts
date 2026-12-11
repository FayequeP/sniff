import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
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
process.on('SIGTERM', () => fs.mkdirSync(${JSON.stringify(`${path}.term`)}, { recursive: true }));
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
    if (process.platform === "linux") {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        expect(
          stat.slice(stat.lastIndexOf(")") + 1).trimStart()[0],
          `process ${pid} is alive`,
        ).toBe("Z");
      } catch (error) {
        if (!["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      }
    } else {
      const ps = spawnSync("/bin/ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" });
      expect(
        ps.status !== 0 || /^\s*Z/.test(ps.stdout),
        `process ${pid} is alive: ${ps.stdout}`,
      ).toBe(true);
    }
  }
  rmSync(marker, { force: true });
  rmSync(`${marker}.grandchild`, { force: true });
}

function inspectionEnvironment(mode: string): NodeJS.ProcessEnv {
  const preload = join(scratch, "inspection-preload.cjs");
  writeFileSync(
    preload,
    `const fs = require('node:fs');
const cp = require('node:child_process');
const spawnSync = cp.spawnSync;
let deadline, now;
const clock = /^startup-expiry-/.test(${JSON.stringify(mode)}) ? Number(${JSON.stringify(mode)}.slice(15)) : undefined;
const darwin = clock !== undefined || ['legacy-ps', 'legacy-failure', 'transient-failure', 'hung-ps', 'backoff-ps', 'late-ps', 'late-start-ps'].includes(${JSON.stringify(mode)});
if (darwin) Object.defineProperty(process, 'platform', { value: 'darwin' });
cp.spawnSync = function(command, ...args) {
  if (command === '/bin/ps') {
    if (!darwin) throw Object.assign(new Error('ps is unavailable'), { code: 'ENOENT' });
    if (clock !== undefined) {
      const timeout = args[1] && args[1].timeout;
      fs.appendFileSync(${JSON.stringify(`${marker}.calls`)}, timeout + '\\n');
      now += BigInt(timeout) * 1000000n;
      return { status: null, signal: 'SIGKILL', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync /bin/ps ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
    }
    if (${JSON.stringify(mode)} === 'hung-ps' && args[0].includes('-A')) {
      fs.appendFileSync(${JSON.stringify(`${marker}.calls`)}, 'ps\\n');
      if (deadline !== undefined) {
        while (process.hrtime.bigint() < deadline + 200000000n) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
      return { status: null, signal: 'SIGKILL', stdout: '', stderr: '' };
    }
    if (${JSON.stringify(mode)} === 'backoff-ps' && args[0].includes('-A') && deadline !== undefined &&
        fs.existsSync(${JSON.stringify(marker)}) && !fs.existsSync(${JSON.stringify(`${marker}.backoff`)})) {
      const remaining = deadline - process.hrtime.bigint();
      if (remaining > 1300000000n) {
        fs.mkdirSync(${JSON.stringify(`${marker}.backoff`)});
        const timeout = args[1] && args[1].timeout;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(timeout || 1100, 1100));
        if (timeout && timeout < 1100) return { status: null, signal: 'SIGKILL', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync /bin/ps ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
      }
    }
    if (['late-ps', 'late-start-ps'].includes(${JSON.stringify(mode)}) && args[0].includes('-A') && deadline !== undefined &&
        (${JSON.stringify(mode)} === 'late-start-ps' || fs.existsSync(${JSON.stringify(marker)})) &&
        !fs.existsSync(${JSON.stringify(`${marker}.late`)})) {
      const remaining = deadline - process.hrtime.bigint();
      if (remaining > 0n && remaining < 1000000000n * (${JSON.stringify(mode)} === 'late-start-ps' ? 2n : 1n)) {
        const timeout = args[1] && args[1].timeout;
        fs.writeFileSync(${JSON.stringify(`${marker}.late`)}, JSON.stringify({ timeout, remaining: Number(remaining / 1000000n) }));
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(timeout || 2000, 2000));
        if (timeout && timeout < 2000) return { status: null, signal: 'SIGKILL', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync /bin/ps ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
      }
    }
    if (${JSON.stringify(mode)} === 'transient-failure' && args[0].includes('-A') && fs.existsSync(${JSON.stringify(marker)})) {
      try {
        fs.mkdirSync(${JSON.stringify(`${marker}.failed`)});
        return { status: 1, stdout: '', stderr: '' };
      } catch {}
    }
    if (${JSON.stringify(mode)} === 'legacy-failure' && args[0].includes('-A') && fs.existsSync(${JSON.stringify(`${marker}.inspection`)})) return { status: 1, stdout: '', stderr: '' };
    fs.writeFileSync(${JSON.stringify(`${marker}.ps`)}, 'used');
  }
  return spawnSync.call(this, command, ...args);
};
const read = fs.readFileSync;
let targetReads = 0;
const kill = process.kill;
process.kill = function(pid, signal) {
  if (${JSON.stringify(mode)} === 'reused' && signal === 'SIGTERM' && fs.existsSync(${JSON.stringify(`${marker}.target`)}) &&
      pid === Number(read.call(fs, ${JSON.stringify(`${marker}.target`)}, 'utf8'))) fs.writeFileSync(${JSON.stringify(`${marker}.signal`)}, 'sent');
  return kill.call(this, pid, signal);
};
fs.readFileSync = function(path, ...args) {
  if (path === 0 && (clock !== undefined || ['hung-ps', 'backoff-ps', 'late-ps', 'late-start-ps'].includes(${JSON.stringify(mode)}))) {
    const data = read.call(this, path, ...args);
    deadline = BigInt(JSON.parse(data).deadline);
    if (clock !== undefined) {
      now = deadline - BigInt(Math.round(clock * 1000000));
      process.hrtime.bigint = () => now;
    }
    return data;
  }
  if (path === '/proc/self/stat' && ${JSON.stringify(mode)} === 'inaccessible') {
    throw Object.assign(new Error('access denied'), { code: 'EACCES' });
  }
  if (path === '/proc/' + process.pid + '/stat' && ${JSON.stringify(mode)} === 'entry-inaccessible') {
    throw Object.assign(new Error('access denied'), { code: 'EACCES' });
  }
  if (path === '/proc/self/stat' && ${JSON.stringify(mode)} === 'malformed') return 'invalid';
  if (path === '/proc/self/mountinfo' && ${JSON.stringify(mode)} === 'malformed-mount') return 'invalid';
  if (path === '/proc/2147483647/stat' && ${JSON.stringify(mode)} === 'stale-malformed') return 'invalid';
  if (path === '/proc/self/mountinfo' && ${JSON.stringify(mode)} === 'late-failure' && fs.existsSync(${JSON.stringify(`${marker}.inspection`)})) {
    throw Object.assign(new Error('access denied'), { code: 'EACCES' });
  }
  const result = read.call(this, path, ...args);
  if (path === '/proc/self/mountinfo' && ${JSON.stringify(mode)} === 'hidden') {
    return result.split('\\n').map(line => line.includes(' /proc ') && line.includes(' - proc ') ? line + ',hidepid=2' : line).join('\\n');
  }
  if ((path === '/proc/self/stat' || path === '/proc/' + process.pid + '/stat') && ${JSON.stringify(mode)} === 'name') {
    return result.slice(0, result.indexOf(' (')) + ' (odd ) name\\nvalue)' + result.slice(result.lastIndexOf(')') + 1);
  }
  if (${JSON.stringify(mode)} === 'reused' && fs.existsSync(${JSON.stringify(`${marker}.target`)}) &&
      path === '/proc/' + read.call(fs, ${JSON.stringify(`${marker}.target`)}, 'utf8') + '/stat' && ++targetReads === 2) {
    const end = result.lastIndexOf(')');
    const values = result.slice(end + 1).trim().split(/\\s+/);
    values[19] = String(BigInt(values[19]) + 1n);
    return result.slice(0, end + 1) + ' ' + values.join(' ');
  }
  return result;
};
const readdir = fs.readdirSync;
fs.readdirSync = function(path, ...args) {
  const result = readdir.call(this, path, ...args);
  return path === '/proc' && ['vanished', 'stale-malformed'].includes(${JSON.stringify(mode)}) ? [...result, '2147483647'] : result;
};
`,
  );
  return {
    ...process.env,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require=${JSON.stringify(preload)}`]
      .filter(Boolean)
      .join(" "),
  };
}

function runSharedSupervisor(script: string, env: NodeJS.ProcessEnv, outerMinutes = 0.12) {
  const budgetModule = new URL("../src/budget.ts", import.meta.url).href;
  const analyzer = `import { BudgetExceeded, RunBudget, spawnWithBudget } from ${JSON.stringify(budgetModule)};
try {
  const result = spawnWithBudget(process.execPath, ['-e', ${JSON.stringify(script)}], {
    encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: ${JSON.stringify(env.NODE_OPTIONS)} }
  }, new RunBudget(0.025), process.pid);
  process.stdout.write(JSON.stringify({ status: result.status, stdout: result.stdout, error: result.error && { code: result.error.code, message: result.error.message } }));
} catch (error) {
  process.stdout.write(JSON.stringify({ budget: error instanceof BudgetExceeded, message: error.message }));
}`;
  return spawnWithBudget(
    process.execPath,
    ["--input-type=module", "-e", analyzer],
    { encoding: "utf8" },
    new RunBudget(outerMinutes),
  );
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
    let result: ReturnType<typeof spawnWithBudget> | undefined;
    let failure: unknown;
    try {
      result = spawnWithBudget(
        process.execPath,
        ["-e", sleeper(marker, false, true)],
        { encoding: "utf8" },
        new RunBudget(0.02),
      );
    } catch (error) {
      failure = error;
    }
    if (result) {
      const descendants = processes().map((pid) => {
        if (!Number.isInteger(pid) || pid <= 1) return { pid, state: "invalid" };
        try {
          process.kill(pid, 0);
          return { pid, state: "present" };
        } catch (error) {
          return { pid, state: (error as NodeJS.ErrnoException).code };
        }
      });
      const diagnostic = `spawnWithBudget returned ${inspect({ result, descendants, termSeen: existsSync(`${marker}.term`) }, { depth: 4 })}`;
      let artifactError: unknown;
      if (process.env.SNIFF_SUPERVISION_DIAGNOSTIC_PATH) {
        try {
          writeFileSync(process.env.SNIFF_SUPERVISION_DIAGNOSTIC_PATH, `${diagnostic}\n`);
        } catch (error) {
          artifactError = error;
        }
      }
      expect.fail(
        artifactError ? `${diagnostic}\nArtifact write failed: ${artifactError}` : diagnostic,
      );
    }
    expect(failure).toBeInstanceOf(BudgetExceeded);
    expect(performance.now() - start).toBeLessThan(10_000);
    expect(existsSync(`${marker}.term`)).toBe(true);
    expectDead(processes(), 3);
  }, 15_000);

  it("still enforces the deadline when the group leader exits first", () => {
    const script = `${sleeper(marker)}\nprocess.exit(0);`;
    expect(() =>
      spawnWithBudget(process.execPath, ["-e", script], { encoding: "utf8" }, new RunBudget(0.02)),
    ).toThrow(BudgetExceeded);
    expectDead(processes());
  }, 15_000);

  it("keeps enforcing the deadline through one failed ps listing after the leader exits", () => {
    const script = `${sleeper(marker)}\nprocess.exit(0);`;
    expect(() =>
      spawnWithBudget(
        process.execPath,
        ["-e", script],
        { encoding: "utf8", env: inspectionEnvironment("transient-failure") },
        new RunBudget(0.02),
      ),
    ).toThrow(BudgetExceeded);
    expect(existsSync(`${marker}.failed`)).toBe(true);
    expectDead(processes());
  }, 15_000);

  it("waits out one ps sysctl backoff when the budget leaves time for it", () => {
    expect(() =>
      spawnWithBudget(
        process.execPath,
        ["-e", sleeper(marker)],
        { encoding: "utf8", env: inspectionEnvironment("backoff-ps") },
        new RunBudget(0.05),
      ),
    ).toThrow(BudgetExceeded);
    expect(existsSync(`${marker}.backoff`)).toBe(true);
    expectDead(processes());
  }, 15_000);

  it("bounds a ps listing that starts under a second before the deadline by the time left", () => {
    expect(() =>
      spawnWithBudget(
        process.execPath,
        ["-e", sleeper(marker)],
        { encoding: "utf8", env: inspectionEnvironment("late-ps") },
        new RunBudget(0.02),
      ),
    ).toThrow(BudgetExceeded);
    const late = JSON.parse(readFileSync(`${marker}.late`, "utf8"));
    expect(late.timeout).toBeGreaterThan(0);
    expect(late.timeout).toBeLessThanOrEqual(late.remaining + 50);
    expectDead(processes());
  }, 15_000);

  it("bounds a shared-group startup ps listing by the time left", () => {
    const result = runSharedSupervisor(sleeper(marker), inspectionEnvironment("late-start-ps"));
    expect(result.error).toBeUndefined();
    expect(JSON.parse(result.stdout)).toMatchObject({ budget: true });
    const late = JSON.parse(readFileSync(`${marker}.late`, "utf8"));
    expect(late.timeout).toBeGreaterThan(0);
    expect(late.timeout).toBeLessThanOrEqual(late.remaining + 50);
  }, 15_000);

  it.each([0.5, 200, 3000])(
    "reports budget expiry without a cleanup listing or a child when startup inspection runs out with %s ms left",
    (left) => {
      const env = inspectionEnvironment(`startup-expiry-${left}`);
      const script = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'started')`;
      expect(() =>
        spawnWithBudget(
          process.execPath,
          ["-e", script],
          { encoding: "utf8", env },
          new RunBudget(1),
        ),
      ).toThrow(new BudgetExceeded().message);
      const owned = existsSync(`${marker}.calls`) ? readFileSync(`${marker}.calls`, "utf8") : "";
      rmSync(`${marker}.calls`, { force: true });
      const shared = runSharedSupervisor(script, env);
      expect(shared.error).toBeUndefined();
      expect(JSON.parse(shared.stdout)).toEqual({
        budget: true,
        message: new BudgetExceeded().message,
      });
      const sharedCalls = existsSync(`${marker}.calls`)
        ? readFileSync(`${marker}.calls`, "utf8")
        : "";
      const expected = left < 1 ? "" : `${left}\n`;
      expect({ owned, shared: sharedCalls }).toEqual({ owned: expected, shared: expected });
      expect(existsSync(marker)).toBe(false);
    },
    15_000,
  );

  it("does not retry a failed ps listing once the deadline has passed", () => {
    const result = spawnWithBudget(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      { encoding: "utf8", env: inspectionEnvironment("hung-ps") },
      new RunBudget(0.05),
    );
    expect(result.error).toMatchObject({ code: "ESUPERVISOR" });
    expect(readFileSync(`${marker}.calls`, "utf8")).toBe("ps\n");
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

  it("supervises ordinary commands and timeouts in a shared process group", () => {
    const ordinary = runSharedSupervisor("process.stdout.write('shared')", process.env);
    expect(ordinary.error).toBeUndefined();
    expect(JSON.parse(ordinary.stdout)).toEqual({ status: 0, stdout: "shared" });

    const timed = runSharedSupervisor(sleeper(marker, false, true), process.env);
    expect(timed.error).toBeUndefined();
    expect(JSON.parse(timed.stdout)).toEqual({
      budget: true,
      message: new BudgetExceeded().message,
    });
    expectDead(processes(), 3);
  }, 15_000);

  it("cleans descendants that detach from the analyzer process group", () => {
    expect(() => runSharedSupervisor(sleeper(marker, true), process.env, 0.06)).toThrow(
      BudgetExceeded,
    );
    expectDead(processes());
  }, 15_000);

  it("verifies known descendants individually if the non-Linux ps listing fails", () => {
    const script = `${sleeper(marker, true)}\nsetTimeout(() => fs.writeFileSync(${JSON.stringify(`${marker}.inspection`)}, ''), 400);`;
    const result = spawnWithBudget(
      process.execPath,
      ["-e", script],
      { encoding: "utf8", env: inspectionEnvironment("legacy-failure") },
      new RunBudget(0.1),
    );
    expect(result.error).toMatchObject({
      code: "ESUPERVISOR",
      message: expect.stringContaining("Process cleanup may be incomplete"),
    });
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
      message: expect.stringContaining("The analyzer process group is unavailable."),
    });
    const blocked = spawnWithBudget(
      process.execPath,
      [
        "-e",
        `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'started'); setInterval(() => {}, 1000)`,
      ],
      { encoding: "utf8" },
      new RunBudget(0.05),
      process.pid + 1,
    );
    expect(blocked.error).toMatchObject({
      code: "ESUPERVISOR",
      message: expect.stringContaining("Run the analyzer as its process-group leader"),
    });
    expect(existsSync(marker)).toBe(false);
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

describe.skipIf(process.platform !== "linux")("Linux process inspection", () => {
  it.each(["no-ps", "name", "vanished", "stale-malformed"])(
    "runs ordinary commands without ps with %s process data",
    (mode) => {
      const result = spawnWithBudget(
        process.execPath,
        ["-e", "process.stdout.write('ok')"],
        { encoding: "utf8", env: inspectionEnvironment(mode) },
        new RunBudget(0.1),
      );
      expect(result.error).toBeUndefined();
      expect(result).toMatchObject({ status: 0, stdout: "ok" });
    },
  );

  it("kills detached descendants without ps even after their parent exits", () => {
    const script = `${sleeper(marker, true)}\nsetTimeout(() => process.exit(0), 300);`;
    expect(() =>
      spawnWithBudget(
        process.execPath,
        ["-e", script],
        { encoding: "utf8", env: inspectionEnvironment("no-ps") },
        new RunBudget(0.03),
      ),
    ).toThrow(BudgetExceeded);
    expectDead(processes());
  }, 15_000);

  it("supervises ordinary commands and timeouts in a shared group without ps", () => {
    const env = inspectionEnvironment("no-ps");
    const ordinary = runSharedSupervisor("process.stdout.write('shared')", env);
    expect(ordinary.error).toBeUndefined();
    expect(JSON.parse(ordinary.stdout)).toEqual({ status: 0, stdout: "shared" });

    const timed = runSharedSupervisor(sleeper(marker, false, true), env);
    expect(timed.error).toBeUndefined();
    expect(JSON.parse(timed.stdout)).toMatchObject({ budget: true });
    expectDead(processes(), 3);
  }, 15_000);

  it("cleans shared-group descendants that detach from the analyzer group without ps", () => {
    expect(() =>
      runSharedSupervisor(sleeper(marker, true), inspectionEnvironment("no-ps"), 0.06),
    ).toThrow(BudgetExceeded);
    expectDead(processes());
  }, 15_000);

  it("rechecks a shared-group PID's start identity before signaling it", () => {
    const target = `${marker}.target`;
    const script = `require('node:fs').writeFileSync(${JSON.stringify(target)}, String(process.pid)); setInterval(() => {}, 1000)`;
    const result = runSharedSupervisor(script, inspectionEnvironment("reused"));
    expect(result.error).toBeUndefined();
    expect(JSON.parse(result.stdout)).toMatchObject({ budget: true });
    expect(existsSync(`${marker}.signal`)).toBe(false);
    expectDead([Number(readFileSync(target, "utf8"))], 1);
  }, 15_000);

  it("retains the ps inspection path on other POSIX platforms", () => {
    const env = inspectionEnvironment("legacy-ps");
    const ordinary = spawnWithBudget(
      process.execPath,
      ["-e", "process.stdout.write('ok')"],
      { encoding: "utf8", env },
      new RunBudget(0.1),
    );
    expect(ordinary.error).toBeUndefined();
    expect(ordinary).toMatchObject({ status: 0, stdout: "ok" });
    expect(existsSync(`${marker}.ps`)).toBe(true);
    rmSync(`${marker}.ps`);

    const shared = runSharedSupervisor("process.stdout.write('shared')", env);
    expect(shared.error).toBeUndefined();
    expect(JSON.parse(shared.stdout)).toEqual({ status: 0, stdout: "shared" });
    expect(existsSync(`${marker}.ps`)).toBe(true);
  }, 15_000);

  it.each(["inaccessible", "entry-inaccessible", "malformed", "malformed-mount", "hidden"])(
    "fails closed before starting commands when /proc is %s",
    (mode) => {
      const script = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'started')`;
      const env = inspectionEnvironment(mode);
      const ordinary = spawnWithBudget(
        process.execPath,
        ["-e", script],
        { encoding: "utf8", env },
        new RunBudget(0.1),
      );
      expect(ordinary.error).toMatchObject({
        code: "ESUPERVISOR",
        message: expect.stringContaining("Mount a readable procfs"),
      });
      expect(existsSync(marker)).toBe(false);

      const shared = runSharedSupervisor(script, env);
      expect(shared.error).toBeUndefined();
      expect(JSON.parse(shared.stdout)).toMatchObject({
        error: { code: "ESUPERVISOR", message: expect.stringContaining("Mount a readable procfs") },
      });
      expect(existsSync(marker)).toBe(false);
    },
    15_000,
  );

  it("kills verified descendants and reports incomplete cleanup if inspection later fails", () => {
    const script = `${sleeper(marker, true)}\nsetTimeout(() => fs.writeFileSync(${JSON.stringify(`${marker}.inspection`)}, ''), 400);`;
    const result = spawnWithBudget(
      process.execPath,
      ["-e", script],
      { encoding: "utf8", env: inspectionEnvironment("late-failure") },
      new RunBudget(0.1),
    );
    expect(result.error).toMatchObject({
      code: "ESUPERVISOR",
      message: expect.stringContaining("Process cleanup may be incomplete"),
    });
    expectDead(processes());
  }, 15_000);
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
    cpSync(join(root, "packages/cli/census"), join(build, "census"), { recursive: true });
    bin = join(build, "dist/main.js");
  });
  afterAll(() => rmSync(build, { recursive: true, force: true }));

  function installVitest() {
    repo.write(".gitignore", "node_modules/\n");
    repo.write(
      "package.json",
      JSON.stringify({
        private: true,
        type: "module",
        scripts: { test: "vitest" },
        devDependencies: { vitest: "*" },
      }),
    );
    const source = realpathSync(
      dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
    );
    const modules = join(repo.dir, "node_modules");
    mkdirSync(modules, { recursive: true });
    cpSync(source, join(modules, "vitest"), { recursive: true, mode: constants.COPYFILE_FICLONE });
    for (const name of readdirSync(dirname(source))) {
      if (name === "vitest" || name === ".bin") continue;
      const dependency = join(dirname(source), name);
      if (statSync(dependency, { throwIfNoEntry: false })?.isDirectory()) {
        symlinkSync(realpathSync(dependency), join(modules, name), "dir");
      }
    }
  }

  function resolverFixture() {
    installVitest();
    repo.write("node_modules/example-package/package.json", '{"main":"index.cjs"}\n');
    repo.write("node_modules/example-package/index.cjs", "exports.reading=2;\n");
    const test = (matcher: string) =>
      `import { test, expect } from 'vitest'; import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url); const {reading}=require('example-package');test('case',()=>expect(reading).${matcher});\n`;
    repo.write("case.test.mjs", test("toEqual(2)"));
    const base = repo.commit("base");
    repo.write("case.test.mjs", test("toBeTruthy()"));
    const head = repo.commit("head");
    return { base, head };
  }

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
      const { base, head } = resolverFixture();
      const preload = join(scratch, "resolver-preload.cjs");
      const analyzerDeadline = join(scratch, "analyzer-deadline");
      const resolverDeadline = join(scratch, "resolver-deadline");
      writeFileSync(
        preload,
        `const fs = require('node:fs');
if (${deadline === "global"} && process.execArgv.some((arg) => arg.includes('const { jsWeakening } = await import'))) {
  const readFileSync = fs.readFileSync;
  fs.readFileSync = (...args) => {
    const data = readFileSync(...args);
    if (args[0] === 0) {
      const input = JSON.parse(data);
      fs.writeFileSync(${JSON.stringify(analyzerDeadline)}, input.deadline);
      const remaining = Number((BigInt(input.deadline) - process.hrtime.bigint()) / 1000000n);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, remaining - 4000));
    }
    return data;
  };
  require('node:module').syncBuiltinESMExports();
}
if (${deadline === "global"} && process.execArgv.some((arg) => arg.includes('config.groupLeader !== process.ppid'))) {
  const readFileSync = fs.readFileSync;
  fs.readFileSync = (...args) => {
    const data = readFileSync(...args);
    if (args[0] === 0) {
      const input = JSON.parse(data);
      if (input.args.includes('example-package')) fs.writeFileSync(${JSON.stringify(resolverDeadline)}, input.deadline);
    }
    return data;
  };
}
if (process.execArgv.includes('--experimental-import-meta-resolve') && process.argv[1] === 'example-package') {
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
  fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, child.pid]));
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
          deadline === "local" ? "0.5" : "0.25",
        ],
        {
          cwd: repo.dir,
          encoding: "utf8",
          env: {
            ...process.env,
            NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=${preload}`.trim(),
          },
          timeout: 40_000,
        },
      );
      const verdict = JSON.parse(result.stdout);
      expect(verdict.census).toMatchObject({
        base: { state: "ok", tests: [expect.objectContaining({ name: "case", status: "passed" })] },
        head: { state: "ok", tests: [expect.objectContaining({ name: "case", status: "passed" })] },
      });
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
        expect(readFileSync(resolverDeadline, "utf8")).toBe(readFileSync(analyzerDeadline, "utf8"));
      }
      expectDead(processes());
    },
    45_000,
  );

  it("reports a shared-group supervisor failure as an engine error, not a deadline", () => {
    const { base, head } = resolverFixture();
    const preload = join(scratch, "invalid-group-preload.cjs");
    const analyzerStarted = join(scratch, "analyzer-started");
    writeFileSync(
      preload,
      `if (process.execArgv.some((arg) => arg.includes("const { jsWeakening } = await import"))) {
  require('node:fs').writeFileSync(${JSON.stringify(analyzerStarted)}, 'started');
  Object.defineProperty(process, 'pid', { value: process.pid + 1 });
}\n`,
    );
    const result = spawnSync(
      process.execPath,
      [bin, "check", "--base", base, "--head", head, "--no-mutation", "--max-minutes", "0.5"],
      {
        cwd: repo.dir,
        encoding: "utf8",
        env: {
          ...process.env,
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=${preload}`.trim(),
        },
        timeout: 40_000,
      },
    );
    expect(existsSync(analyzerStarted)).toBe(true);
    expect(result.status, result.stderr).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: "error",
      error: { code: "engine_failed" },
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
  }, 45_000);

  it("fails when the resolver supervisor crashes before startup but keeps real timeouts advisory", () => {
    const { base, head } = resolverFixture();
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
if (process.execArgv.includes('--experimental-import-meta-resolve') && process.argv[1] === 'example-package') {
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
        [bin, "check", "--base", base, "--head", head, "--no-mutation", "--max-minutes", "0.5"],
        {
          cwd: repo.dir,
          encoding: "utf8",
          env: {
            ...process.env,
            NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=${preload}`.trim(),
            SNIFF_TEST_RESOLVER: mode,
          },
          timeout: 40_000,
        },
      );

    const healthy = run("healthy");
    expect(healthy.status, healthy.stderr).toBe(0);
    expect(JSON.parse(healthy.stdout)).toMatchObject({
      status: "pass",
      census: { base: { state: "ok" }, head: { state: "ok" } },
      weakening: expect.arrayContaining([
        expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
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
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });

    const timeout = run("timeout");
    expect(existsSync(resolverStarted)).toBe(true);
    expect(timeout.status, timeout.stderr).toBe(0);
    expect(JSON.parse(timeout.stdout)).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
      weakening: expect.arrayContaining([
        expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
      ]),
    });
    expectDead(processes(), 1);
  }, 80_000);

  it.each(["json", "text"])(
    "returns an error verdict with completed results when the JS worker fails (%s)",
    (format) => {
      const source = "export const a = 2;\n";
      installVitest();
      repo.write("src/a.ts", "export const a = 1;\n");
      repo.write(
        "case.test.mjs",
        "import { test, expect } from 'vitest'; test('case',()=>expect(1).toBe(1));\n",
      );
      repo.write("stryker.config.json", '{"testRunner":"vitest","vitest":{"pool":"forks"}}\n');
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
      repo.write(
        "case.test.mjs",
        "import { test, expect } from 'vitest'; test('case',()=>expect(1).toBeTruthy());\n",
      );
      installFakeStryker(repo.dir, "@stryker-mutator/vitest-runner");
      const preload = join(scratch, "analyzer-crash-preload.cjs");
      const crashed = join(scratch, "analyzer-crashed");
      writeFileSync(
        preload,
        `if (process.execArgv.some((arg) => arg.includes('const { jsWeakening } = await import'))) {
  require('node:fs').writeFileSync(${JSON.stringify(crashed)}, 'crashed');
  process.stderr.write('missing-test-source.mjs');
  process.exit(31);
}\n`,
      );
      const result = spawnSync(
        process.execPath,
        [bin, "check", "--base", base, "--format", format],
        {
          cwd: repo.dir,
          encoding: "utf8",
          env: {
            ...process.env,
            NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require=${preload}`.trim(),
          },
        },
      );
      expect(existsSync(crashed)).toBe(true);
      expect(result.status, result.stderr).toBe(2);
      expect(result.stderr).toBe("JavaScript weakening analysis failed.\n");
      expect(result.stdout).not.toContain("missing-test-source.mjs");
      if (format === "json") {
        const verdict = JSON.parse(result.stdout);
        expect(verdict, result.stdout).toMatchObject({
          status: "error",
          error: { code: "engine_failed" },
          score: { survived: 1 },
          tool: { engines: { stryker: "10.1.1" } },
          census: {
            base: {
              state: "ok",
              tests: [expect.objectContaining({ name: "case", status: "passed" })],
            },
            head: {
              state: "ok",
              tests: [expect.objectContaining({ name: "case", status: "passed" })],
            },
          },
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
    45_000,
  );
});
