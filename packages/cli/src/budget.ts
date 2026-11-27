import {
  type SpawnSyncOptionsWithStringEncoding,
  type SpawnSyncReturns,
  type StdioOptions,
  spawnSync,
} from "node:child_process";

export class BudgetExceeded extends Error {
  constructor(
    message = "The run exceeded its time budget. Narrow the diff or raise --max-minutes.",
  ) {
    super(message);
  }
}

export const DEFAULT_MAX_MINUTES = 10;

export class RunBudget {
  readonly deadline: bigint;

  constructor(minutes: number) {
    if (!Number.isFinite(minutes) || minutes <= 0) {
      throw new RangeError("maxMinutes must be a positive finite number");
    }
    const milliseconds = Math.min(minutes * 60_000, Number.MAX_SAFE_INTEGER);
    this.deadline = process.hrtime.bigint() + BigInt(Math.ceil(milliseconds * 1_000_000));
  }

  check(): void {
    if (process.hrtime.bigint() >= this.deadline) throw new BudgetExceeded();
  }
}

const SUPERVISOR = String.raw`
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const config = JSON.parse(fs.readFileSync(0, 'utf8'));
const deadline = BigInt(config.deadline);
let child, exited = false, closed = false, expired = false, overflow = false;
let status = null, signal = null, error = null, timer, poll, escalation, finished = false;
let terminating = false, escalated = false;
const known = new Map();

function finish() {
  if (finished) return;
  finished = true;
  clearTimeout(timer);
  clearTimeout(poll);
  clearTimeout(escalation);
  process.stdout.write('', () => process.stderr.write('', () => {
    fs.writeSync(3, JSON.stringify({ status, signal, error, expired, overflow }));
  }));
}

if (process.hrtime.bigint() >= deadline) {
  expired = true;
  finish();
} else {
  child = spawn(config.command, config.args, {
    detached: true,
    stdio: [config.ignoreInput ? 'ignore' : 'pipe', config.captureOut ? 'pipe' : 'inherit', config.captureErr ? 'pipe' : 'inherit'],
  });
  if (child.stdin) {
    child.stdin.on('error', () => {});
    child.stdin.end(config.input);
  }
  function signalGroup(sig) {
    if (!child.pid) return;
    try { process.kill(-child.pid, sig); }
    catch (err) { if (err.code !== 'ESRCH') error = { code: err.code, message: err.message }; }
  }
  function snapshot() {
    if (!child.pid) return [];
    const ps = spawnSync('/bin/ps', ['-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'pgid=', '-o', 'stat=', '-o', 'lstart='], { encoding: 'utf8', maxBuffer: 16777216, timeout: 1000, killSignal: 'SIGKILL', env: { ...process.env, LC_ALL: 'C' } });
    if (ps.status !== 0) {
      error = { code: 'ESUPERVISOR', message: 'Cannot inspect the process tree with ps.' };
      signalGroup('SIGKILL');
      signalEntries([...known.keys()].map((pid) => ({ pid })), 'SIGKILL');
      return null;
    }
    const entries = ps.stdout.split('\n').flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), stat: match[4], start: match[5] }] : [];
    });
    const byPid = new Map(entries.map((entry) => [entry.pid, entry]));
    for (const [pid, start] of known) {
      const entry = byPid.get(pid);
      if (!entry || entry.start !== start || entry.stat.startsWith('Z')) known.delete(pid);
    }
    if (!exited) {
      const root = byPid.get(child.pid);
      if (root && !root.stat.startsWith('Z')) known.set(root.pid, root.start);
    }
    let changed;
    do {
      changed = false;
      for (const entry of entries) {
        if (!entry.stat.startsWith('Z') && !known.has(entry.pid) && (entry.pgid === child.pid || known.has(entry.ppid))) {
          known.set(entry.pid, entry.start);
          changed = true;
        }
      }
    } while (changed);
    return entries.filter((entry) => known.get(entry.pid) === entry.start && !entry.stat.startsWith('Z'));
  }
  function signalEntries(entries, sig) {
    for (const entry of entries || []) {
      try { process.kill(entry.pid, sig); }
      catch (err) { if (err.code !== 'ESRCH') error = { code: err.code, message: err.message }; }
    }
  }
  function terminateTree() {
    if (terminating) return;
    terminating = true;
    const entries = snapshot();
    signalGroup('SIGTERM');
    signalEntries(entries?.filter((entry) => entry.pgid !== child.pid), 'SIGTERM');
    escalation = setTimeout(() => {
      escalated = true;
      const remaining = snapshot();
      if (remaining && remaining.some((entry) => entry.pgid === child.pid)) signalGroup('SIGKILL');
      signalEntries(remaining, 'SIGKILL');
      checkTree();
    }, 100);
  }
  function checkTree() {
    clearTimeout(poll);
    poll = null;
    if (exited && closed && !terminating && [...known.keys()].every((pid) => pid === child.pid)) {
      if (!child.pid) { finish(); return; }
      try { process.kill(-child.pid, 0); }
      catch (err) { if (err.code === 'ESRCH') { finish(); return; } }
    }
    const live = snapshot();
    if (escalated) signalEntries(live, 'SIGKILL');
    if (!exited || !closed || (live && live.length > 0)) {
      poll = setTimeout(checkTree, 50);
    } else finish();
  }
  function deadlineReached() {
    const remaining = deadline - process.hrtime.bigint();
    if (remaining > 0n) {
      timer = setTimeout(deadlineReached, Math.min(Number((remaining + 999999n) / 1000000n), 2147483647));
      return;
    }
    expired = true;
    terminateTree();
    checkTree();
  }
  function forward(stream, output) {
    let size = 0;
    stream.on('data', (chunk) => {
      const available = Math.max(0, config.maxBuffer - size);
      size += chunk.length;
      if (available) output.write(chunk.subarray(0, available));
      if (size > config.maxBuffer && !overflow) {
        overflow = true;
        terminateTree();
      }
    });
  }
  if (child.stdout) forward(child.stdout, process.stdout);
  if (child.stderr) forward(child.stderr, process.stderr);
  child.on('error', (err) => {
    error = { code: err.code, message: err.message };
    exited = true;
  });
  child.on('exit', (code, sig) => { status = code; signal = sig; exited = true; });
  child.on('close', () => { closed = true; checkTree(); });
  deadlineReached();
  if (!expired) poll = setTimeout(checkTree, 50);
}
`;

const SHARED_GROUP_SUPERVISOR = String.raw`
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const config = JSON.parse(fs.readFileSync(0, 'utf8'));
const deadline = BigInt(config.deadline);
let child, exited = false, closed = false, expired = false, overflow = false;
let status = null, signal = null, error = null, timer, poll, escalation, finished = false;
let terminating = false, escalated = false;

function finish() {
  if (finished) return;
  finished = true;
  clearTimeout(timer);
  clearTimeout(poll);
  clearTimeout(escalation);
  process.stdout.write('', () => process.stderr.write('', () => {
    fs.writeSync(3, JSON.stringify({ status, signal, error, expired, overflow }));
  }));
}

if (process.hrtime.bigint() >= deadline) {
  expired = true;
  finish();
} else {
  child = spawn(config.command, config.args, {
    stdio: [config.ignoreInput ? 'ignore' : 'pipe', config.captureOut ? 'pipe' : 'inherit', config.captureErr ? 'pipe' : 'inherit'],
  });
  if (child.stdin) {
    child.stdin.on('error', () => {});
    child.stdin.end(config.input);
  }
  function snapshot() {
    if (!child.pid) return [];
    const ps = spawnSync('/bin/ps', ['-A', '-o', 'pid=', '-o', 'pgid=', '-o', 'stat='], { encoding: 'utf8', maxBuffer: 16777216, timeout: 1000, killSignal: 'SIGKILL', env: { ...process.env, LC_ALL: 'C' } });
    if (ps.status !== 0) {
      error = { code: 'ESUPERVISOR', message: 'Cannot inspect the process tree with ps.' };
      try { child.kill('SIGKILL'); } catch {}
      return null;
    }
    const entries = ps.stdout.split('\n').flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s*$/.exec(line);
      return match ? [{ pid: Number(match[1]), pgid: Number(match[2]), stat: match[3] }] : [];
    });
    if (config.groupLeader !== process.ppid ||
        !entries.some((entry) => entry.pid === config.groupLeader && entry.pgid === config.groupLeader) ||
        !entries.some((entry) => entry.pid === process.pid && entry.pgid === config.groupLeader)) {
      error = { code: 'ESUPERVISOR', message: 'The analyzer process group is unavailable.' };
      try { child.kill('SIGKILL'); } catch {}
      return null;
    }
    return entries.filter((entry) => entry.pgid === config.groupLeader && entry.pid !== config.groupLeader && entry.pid !== process.pid && entry.pid !== ps.pid && !entry.stat.startsWith('Z'));
  }
  function signalEntries(entries, sig) {
    for (const entry of entries || []) {
      try { process.kill(entry.pid, sig); }
      catch (err) { if (err.code !== 'ESRCH') error = { code: err.code, message: err.message }; }
    }
  }
  function terminateTree() {
    if (terminating) return;
    terminating = true;
    signalEntries(snapshot(), 'SIGTERM');
    escalation = setTimeout(() => {
      escalated = true;
      signalEntries(snapshot(), 'SIGKILL');
      checkTree();
    }, 100);
  }
  function checkTree() {
    clearTimeout(poll);
    poll = null;
    const live = snapshot();
    if (escalated) signalEntries(live, 'SIGKILL');
    if (!exited || !closed || (live && live.length > 0)) poll = setTimeout(checkTree, 50);
    else finish();
  }
  function deadlineReached() {
    const remaining = deadline - process.hrtime.bigint();
    if (remaining > 0n) {
      timer = setTimeout(deadlineReached, Math.min(Number((remaining + 999999n) / 1000000n), 2147483647));
      return;
    }
    expired = true;
    terminateTree();
    checkTree();
  }
  function forward(stream, output) {
    let size = 0;
    stream.on('data', (chunk) => {
      const available = Math.max(0, config.maxBuffer - size);
      size += chunk.length;
      if (available) output.write(chunk.subarray(0, available));
      if (size > config.maxBuffer && !overflow) {
        overflow = true;
        terminateTree();
      }
    });
  }
  if (child.stdout) forward(child.stdout, process.stdout);
  if (child.stderr) forward(child.stderr, process.stderr);
  child.on('error', (err) => { error = { code: err.code, message: err.message }; exited = true; });
  child.on('exit', (code, sig) => { status = code; signal = sig; exited = true; });
  child.on('close', () => { closed = true; checkTree(); });
  deadlineReached();
}
`;

export function spawnWithBudget(
  command: string,
  args: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding,
  budget?: RunBudget,
  sharedGroup?: number,
): SpawnSyncReturns<string> {
  if (!budget) return spawnSync(command, args, options);
  budget.check();
  if (process.platform === "win32") {
    throw new Error("Run budgets require POSIX process groups and are not supported on Windows.");
  }
  const stdio: Exclude<StdioOptions, string> = Array.isArray(options.stdio)
    ? options.stdio
    : [options.stdio ?? "pipe", options.stdio ?? "pipe", options.stdio ?? "pipe"];
  const maxBuffer = options.maxBuffer ?? 1024 * 1024;
  const result = spawnSync(
    process.execPath,
    ["-e", sharedGroup ? SHARED_GROUP_SUPERVISOR : SUPERVISOR],
    {
      cwd: options.cwd,
      env: options.env,
      encoding: options.encoding,
      maxBuffer: Math.max(maxBuffer * 2, 1024 * 1024),
      stdio: ["pipe", stdio[1] ?? "pipe", stdio[2] ?? "pipe", "pipe"],
      input: Buffer.from(
        JSON.stringify({
          command,
          args,
          deadline: String(budget.deadline),
          input: options.input ?? "",
          ignoreInput: stdio[0] === "ignore",
          captureOut: stdio[1] === "pipe" || stdio[1] === undefined,
          captureErr: stdio[2] === "pipe" || stdio[2] === undefined,
          maxBuffer,
          ...(sharedGroup ? { groupLeader: sharedGroup } : {}),
        }),
        "utf8",
      ),
    },
  );
  if (result.error && !sharedGroup) return result;
  const metadata = result.output?.[3];
  if (result.error || typeof metadata !== "string" || !metadata) {
    const error = new Error("The process supervisor failed.");
    return {
      ...result,
      error: sharedGroup ? Object.assign(error, { code: "ESUPERVISOR" }) : error,
    };
  }
  const outcome = JSON.parse(metadata) as {
    status: number | null;
    signal: NodeJS.Signals | null;
    error: { code?: string; message: string } | null;
    expired: boolean;
    overflow: boolean;
  };
  if (outcome.expired) {
    if (outcome.error) {
      throw new BudgetExceeded(
        `${new BudgetExceeded().message} Process cleanup error: ${outcome.error.message}`,
      );
    }
    throw new BudgetExceeded();
  }
  const error = outcome.overflow
    ? Object.assign(new Error("Process output exceeded maxBuffer"), { code: "ENOBUFS" })
    : outcome.error
      ? Object.assign(new Error(outcome.error.message), { code: outcome.error.code })
      : undefined;
  return { ...result, status: outcome.status, signal: outcome.signal, error };
}
