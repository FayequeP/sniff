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

const PROCESS_INSPECTION = String.raw`
function readProcStat(path, pid) {
  const data = fs.readFileSync(path, 'utf8');
  const end = data.lastIndexOf(')');
  const values = data.slice(end + 1).trim().split(/\s+/);
  if (!data.startsWith(pid + ' (') || end < String(pid).length + 2 ||
      !/^\s/.test(data.slice(end + 1)) || !/^[A-Za-z]$/.test(values[0] || '') ||
      !/^\d+$/.test(values[1] || '') || !/^\d+$/.test(values[2] || '') ||
      !/^\d+$/.test(values[19] || '')) throw new Error('invalid process stat for PID ' + pid);
  return { pid: Number(pid), ppid: Number(values[1]), pgid: Number(values[2]), stat: values[0], start: values[19] };
}

function inspectProcesses(shared) {
  if (process.platform === 'linux') {
    const fail = (reason) => {
      throw new Error('Cannot safely inspect the process tree via /proc: ' + reason + '. Mount a readable procfs without hidepid restrictions and rerun.');
    };
    let mounts;
    try { mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8'); }
    catch (err) { fail('cannot read /proc/self/mountinfo (' + err.code + ')'); }
    const mount = mounts.trim().split('\n').map((line) => line.split(' - '))
      .filter((parts) => parts.length === 2 && parts[0].split(' ')[4] === '/proc').pop();
    const fields = mount && mount[0].split(' ');
    const filesystem = mount && mount[1].split(' ');
    if (!fields || fields.length < 6 || fields[3] !== '/' || !filesystem || filesystem.length < 3 || filesystem[0] !== 'proc') fail('/proc is not a complete procfs mount');
    const options = (fields[5] + ',' + filesystem[2]).split(',');
    if (options.some((option) => option.startsWith('hidepid=') && !['hidepid=0', 'hidepid=off'].includes(option))) fail('/proc restricts process visibility with hidepid');

    let self, names;
    try {
      self = readProcStat('/proc/self/stat', process.pid);
      names = fs.readdirSync('/proc');
    } catch (err) {
      fail(err.code ? 'cannot read /proc (' + err.code + ')' : err.message);
    }
    const entries = [];
    for (const pid of names) {
      if (!/^\d+$/.test(pid)) continue;
      try { entries.push(readProcStat('/proc/' + pid + '/stat', pid)); }
      catch (err) {
        if (err.code === 'ENOENT' || err.code === 'ESRCH') continue;
        try { fs.statSync('/proc/' + pid); }
        catch (missing) { if (missing.code === 'ENOENT' || missing.code === 'ESRCH') continue; }
        fail(err.code ? 'cannot read process stat for PID ' + pid + ' (' + err.code + ')' : err.message);
      }
    }
    if (!entries.some((entry) => entry.pid === process.pid && entry.start === self.start)) fail('the supervisor is missing from /proc');
    return entries;
  }
  const args = shared
    ? ['-A', '-o', 'pid=', '-o', 'pgid=', '-o', 'stat=']
    : ['-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'pgid=', '-o', 'stat=', '-o', 'lstart='];
  const list = (timeout) => spawnSync('/bin/ps', args, { encoding: 'utf8', maxBuffer: 16777216, timeout, killSignal: 'SIGKILL', env: { ...process.env, LC_ALL: 'C' } });
  const left = () => Number((deadline - process.hrtime.bigint()) / 1000000n);
  const attempt = () => {
    const time = expired ? 3000 : left();
    if (time <= 0) expired = true;
    if (expired) return child ? list(3000) : null;
    const ps = list(Math.min(3000, time));
    if (ps.error && ps.error.code === 'ETIMEDOUT' && left() <= 0) {
      expired = true;
      return child ? list(3000) : null;
    }
    return ps;
  };
  let ps = attempt();
  if (ps && ps.status !== 0 && !expired && left() > 0) ps = attempt();
  if (!ps) throw new Error('The run budget expired before the command started.');
  if (ps.status !== 0) throw new Error('Cannot inspect the process tree with /bin/ps (' + (ps.error ? ps.error.code : ps.signal ? 'signal ' + ps.signal : 'exit status ' + ps.status) + '). Install a working /bin/ps and rerun.');
  const entries = ps.stdout.split('\n').filter((line) => line.trim()).map((line) => {
    const match = shared
      ? /^\s*(\d+)\s+(\d+)\s+(\S+)\s*$/.exec(line)
      : /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (!match) throw new Error('Cannot parse the process tree from /bin/ps. Ensure /bin/ps supports the required output fields and rerun.');
    return shared
      ? { pid: Number(match[1]), pgid: Number(match[2]), stat: match[3] }
      : { pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), stat: match[4], start: match[5] };
  }).filter((entry) => entry.pid !== ps.pid);
  if (!entries.some((entry) => entry.pid === process.pid)) throw new Error('Cannot inspect the supervisor with /bin/ps. Ensure it can list the process tree and rerun.');
  return entries;
}

function signalEntries(entries, sig) {
  for (const entry of entries || []) {
    if (process.platform === 'linux') {
      try {
        const current = readProcStat('/proc/' + entry.pid + '/stat', entry.pid);
        if (current.start !== entry.start || current.stat.startsWith('Z')) continue;
      } catch (err) {
        if (err.code === 'ENOENT' || err.code === 'ESRCH') continue;
        try { fs.statSync('/proc/' + entry.pid); }
        catch (missing) { if (missing.code === 'ENOENT' || missing.code === 'ESRCH') continue; }
        if (!error || error.code !== 'ESUPERVISOR') error = { code: 'ESUPERVISOR', message: 'Cannot safely verify PID ' + entry.pid + ' via /proc. Ensure procfs is readable and rerun. Process cleanup may be incomplete.' };
        continue;
      }
    }
    try { process.kill(entry.pid, sig); }
    catch (err) { if (err.code !== 'ESRCH' && (!error || error.code !== 'ESUPERVISOR')) error = { code: err.code, message: err.message }; }
  }
}
`;

const SUPERVISOR = String.raw`
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const config = JSON.parse(fs.readFileSync(0, 'utf8'));
const deadline = BigInt(config.deadline);
let child, exited = false, closed = false, expired = false, overflow = false;
let status = null, signal = null, error = null, timer, poll, escalation, finished = false;
let terminating = false, escalated = false;
const known = new Map();
${PROCESS_INSPECTION}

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
  try { inspectProcesses(false); }
  catch (err) { error = { code: 'ESUPERVISOR', message: err.message }; }
  if (error && !expired) finish();
  else if (expired || process.hrtime.bigint() >= deadline) { expired = true; error = null; finish(); }
  else {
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
    catch (err) { if (err.code !== 'ESRCH' && (!error || error.code !== 'ESUPERVISOR')) error = { code: err.code, message: err.message }; }
  }
  function snapshot() {
    if (!child.pid) return [];
    let entries;
    try { entries = inspectProcesses(false); }
    catch (err) {
      error = { code: 'ESUPERVISOR', message: err.message + ' Process cleanup may be incomplete.' };
      if (!exited) signalGroup('SIGKILL');
      const verified = [];
      for (const [pid, start] of known) {
        if (process.platform === 'linux') {
          try {
            const entry = readProcStat('/proc/' + pid + '/stat', pid);
            if (entry.start === start && !entry.stat.startsWith('Z')) verified.push(entry);
          } catch {}
        } else {
          const ps = spawnSync('/bin/ps', ['-p', String(pid), '-o', 'pid=', '-o', 'stat=', '-o', 'lstart='], { encoding: 'utf8', timeout: 1000, killSignal: 'SIGKILL', env: { ...process.env, LC_ALL: 'C' } });
          const match = ps.status === 0 && /^\s*(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(ps.stdout);
          if (match && Number(match[1]) === pid && !match[2].startsWith('Z') && match[3] === start) verified.push({ pid });
        }
      }
      signalEntries(verified, 'SIGKILL');
      return null;
    }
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
  function terminateTree() {
    if (terminating) return;
    terminating = true;
    const entries = snapshot();
    if (!exited || (entries && entries.some((entry) => entry.pgid === child.pid))) signalGroup('SIGTERM');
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
}
`;

const SHARED_GROUP_SUPERVISOR = `
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const config = JSON.parse(fs.readFileSync(0, 'utf8'));
const deadline = BigInt(config.deadline);
let child, exited = false, closed = false, expired = false, overflow = false;
let status = null, signal = null, error = null, timer, poll, escalation, finished = false;
let terminating = false, escalated = false;
${PROCESS_INSPECTION}

function inspectGroup() {
  const entries = inspectProcesses(true);
  if (config.groupLeader !== process.ppid ||
      !entries.some((entry) => entry.pid === config.groupLeader && entry.pgid === config.groupLeader) ||
      !entries.some((entry) => entry.pid === process.pid && entry.pgid === config.groupLeader)) {
    throw new Error('The analyzer process group is unavailable. Run the analyzer as its process-group leader and rerun.');
  }
  return entries.filter((entry) => entry.pgid === config.groupLeader && entry.pid !== config.groupLeader && entry.pid !== process.pid && !entry.stat.startsWith('Z'));
}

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
  try { inspectGroup(); }
  catch (err) { error = { code: 'ESUPERVISOR', message: err.message }; }
  if (error && !expired) finish();
  else if (expired || process.hrtime.bigint() >= deadline) { expired = true; error = null; finish(); }
  else {
  child = spawn(config.command, config.args, {
    stdio: [config.ignoreInput ? 'ignore' : 'pipe', config.captureOut ? 'pipe' : 'inherit', config.captureErr ? 'pipe' : 'inherit'],
  });
  if (child.stdin) {
    child.stdin.on('error', () => {});
    child.stdin.end(config.input);
  }
  function snapshot() {
    if (!child.pid) return [];
    try { return inspectGroup(); }
    catch (err) {
      error = { code: 'ESUPERVISOR', message: err.message.startsWith('Cannot safely inspect') ? err.message + ' Process cleanup may be incomplete.' : err.message };
      try { child.kill('SIGKILL'); } catch {}
      return null;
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
