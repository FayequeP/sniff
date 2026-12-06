import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { BudgetExceeded, RunBudget, spawnWithBudget } from "../budget.js";
import type { NativeObservation, NativeTest } from "./equivalence.js";

const PRELOAD = fileURLToPath(new URL("../../census/witness-preload.cjs", import.meta.url));
const REPORT_LIMIT = 16 * 1024 * 1024;
const LOCKFILES = {
  npm: ["package-lock.json", "npm-shrinkwrap.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
  bun: ["bun.lock", "bun.lockb"],
} as const;
type PackageManager = keyof typeof LOCKFILES;

const location = z.object({ line: z.number().int() }).nullish();
const jestReport = z.object({
  testResults: z.array(
    z.object({
      name: z.string(),
      testExecError: z.unknown().optional(),
      assertionResults: z.array(
        z.object({
          ancestorTitles: z.array(z.string()),
          title: z.string(),
          status: z.string(),
          numPassingAsserts: z.number().int().nonnegative().optional(),
          location,
        }),
      ),
    }),
  ),
});
const vitestReport = z.object({
  testResults: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      message: z.string().optional(),
      assertionResults: z.array(
        z.object({
          ancestorTitles: z.array(z.string()),
          title: z.string(),
          status: z.string(),
          location,
        }),
      ),
    }),
  ),
});
const mochaEntry = z.object({
  fullTitle: z.string(),
  file: z.string().optional(),
  currentRetry: z.number().int().nonnegative(),
});
const mochaReport = z.object({
  tests: z.array(mochaEntry),
  passes: z.array(mochaEntry),
  pending: z.array(mochaEntry),
  failures: z.array(mochaEntry),
});
const logLine = z.union([
  z.object({
    event: z.literal("start"),
    pid: z.number().int(),
    runner: z.enum(["jest", "vitest", "mocha"]),
    version: z.string(),
    report: z.string().nullable(),
  }),
  z.object({ event: z.literal("exit"), pid: z.number().int(), code: z.number().int().nullable() }),
  z.object({ event: z.literal("files"), pid: z.number().int(), files: z.array(z.string()) }),
  z.object({ event: z.literal("load-error"), pid: z.number().int() }),
]);

export interface NativeRequest {
  root: string;
  cwd: string;
  runner: "vitest" | "jest" | "mocha";
  budget?: RunBudget;
  diagnostics?: string;
}

export type NativeResult = NativeObservation | { reason: string };

class Retried extends Error {}

function yarnClassicPnp(root: string, cwd: string): boolean {
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    if ([".pnp.cjs", ".pnp.js"].some((name) => existsSync(path.join(dir, name)))) return true;
    try {
      const manifest: unknown = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
      if ((manifest as { installConfig?: { pnp?: unknown } } | null)?.installConfig?.pnp === true)
        return true;
    } catch {}
    if (dir === root || path.dirname(dir) === dir) return false;
  }
}

function yarnLinkerRefusal(
  request: NativeRequest,
  query: (args: string[]) => string | undefined,
): string | undefined {
  const major = /^(\d+)\.\d+\.\d+(?:[-+][\w.+-]*)?$/.exec(query(["--version"]) ?? "")?.[1];
  if (!major) return "Sniff could not determine the project's Yarn version";
  if (major === "1")
    return yarnClassicPnp(request.root, request.cwd)
      ? "Sniff runs Yarn test scripts natively only with the node-modules linker, not pnp"
      : undefined;
  const linker = query(["config", "get", "nodeLinker"]);
  if (linker === "node-modules") return undefined;
  if (linker && /^[a-z][a-z-]*$/.test(linker))
    return `Sniff runs Yarn test scripts natively only with the node-modules linker, not ${linker}`;
  return "Sniff could not determine the project's Yarn linker";
}

function packageManager(
  root: string,
  cwd: string,
): { manager: PackageManager } | { reason: string } {
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    const locked = (Object.keys(LOCKFILES) as PackageManager[]).filter((manager) =>
      LOCKFILES[manager].some((name) => existsSync(path.join(dir, name))),
    );
    let manifest: Record<string, unknown> = {};
    try {
      const value: unknown = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
      if (value && typeof value === "object") manifest = value as Record<string, unknown>;
    } catch {}
    const declared =
      typeof manifest.packageManager === "string" ? manifest.packageManager.split("@")[0] : "";
    const managers = new Set<string>([...locked, ...(declared ? [declared] : [])]);
    if (managers.size > 1)
      return { reason: "Sniff cannot tell which package manager runs the project's test script" };
    const [manager] = managers;
    if (manager) {
      if (!Object.hasOwn(LOCKFILES, manager))
        return { reason: `Sniff does not run ${manager} test scripts natively` };
      return { manager: manager as PackageManager };
    }
    if (dir === root || path.dirname(dir) === dir) return { manager: "npm" };
  }
}

function sliceBudget(budget: RunBudget | undefined, share: number): RunBudget | undefined {
  if (!budget) return undefined;
  const remaining = Number(budget.deadline - process.hrtime.bigint()) / 60_000_000_000;
  if (remaining <= 0) budget.check();
  return new RunBudget(Math.max(remaining * share, 1 / 60_000));
}

function launchEnvironment(directory: string, manager: PackageManager): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^npm_(?:lifecycle_|package_)|^npm_command$|^SNIFF_WITNESS_/i.test(key)) continue;
    env[key] = value;
  }
  const preload = `--require "${PRELOAD.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  env.NODE_OPTIONS = [process.env.NODE_OPTIONS, preload].filter(Boolean).join(" ");
  env.SNIFF_WITNESS_DIR = directory;
  if (manager === "pnpm") env.pnpm_config_verify_deps_before_run = "false";
  return env;
}

function relativeFile(roots: string[], file: string): string | undefined {
  for (const root of roots) {
    const relative = path.relative(root, file);
    if (relative && !relative.startsWith("..") && !path.isAbsolute(relative))
      return relative.split(path.sep).join("/");
  }
  return undefined;
}

function readReport(file: string): unknown {
  const text = readFileSync(file);
  if (text.length > REPORT_LIMIT) throw new Error("report too large");
  return JSON.parse(text.toString("utf8")) as unknown;
}

function normalizeStatus(status: string): NativeTest["status"] {
  if (status === "passed" || status === "failed") return status;
  if (status === "todo") return "todo";
  if (status === "pending" || status === "skipped" || status === "disabled") return "skipped";
  throw new Error(`unknown status ${status}`);
}

type FileRun = {
  name: string;
  loadError: boolean;
  tests: { identity: string; status: string; line: number | null; assertions?: number }[];
};

function fileRuns(runner: NativeRequest["runner"], report: unknown): FileRun[] {
  if (runner !== "mocha") {
    const data = (runner === "jest" ? jestReport : vitestReport).parse(report);
    return data.testResults.map((file) => ({
      name: file.name,
      loadError:
        ("testExecError" in file && file.testExecError != null) ||
        ("message" in file &&
          typeof file.message === "string" &&
          file.message !== "" &&
          !file.assertionResults.some((test) => test.status === "failed")),
      tests: file.assertionResults.map((test) => ({
        identity: JSON.stringify([...test.ancestorTitles, test.title]),
        status: test.status,
        line: test.location?.line ?? null,
        assertions: "numPassingAsserts" in test ? test.numPassingAsserts : undefined,
      })),
    }));
  }
  const data = mochaReport.parse(report);
  if (
    [data.tests, data.passes, data.pending, data.failures].some((entries) =>
      entries.some((entry) => entry.currentRetry > 0),
    )
  )
    throw new Retried();
  const key = (entry: z.infer<typeof mochaEntry>) =>
    JSON.stringify([entry.file ?? null, entry.fullTitle]);
  const ended = new Map<string, number>();
  for (const entry of data.tests) ended.set(key(entry), (ended.get(key(entry)) ?? 0) + 1);
  const files = new Map<string, FileRun>();
  const file = (name: string | undefined | null): FileRun => {
    if (typeof name !== "string") throw new Error("a Mocha result has no file");
    const run = files.get(name) ?? { name, loadError: false, tests: [] };
    files.set(name, run);
    return run;
  };
  for (const entry of data.tests) file(entry.file);
  const outcomes = [
    ["passed", data.passes],
    ["pending", data.pending],
    ["failed", data.failures],
  ] as const;
  for (const [status, entries] of outcomes) {
    for (const entry of entries) {
      const count = ended.get(key(entry)) ?? 0;
      if (count === 0) {
        file(entry.file).loadError = true;
        continue;
      }
      ended.set(key(entry), count - 1);
      file(entry.file).tests.push({
        identity: JSON.stringify([entry.fullTitle]),
        status,
        line: null,
      });
    }
  }
  for (const [entry, count] of ended)
    if (count) file((JSON.parse(entry) as [string | null])[0]).loadError = true;
  return [...files.values()];
}

function collect(request: NativeRequest, directory: string, exit: number | null): NativeResult {
  const logPath = path.join(directory, "witness.log");
  const lines = existsSync(logPath)
    ? readFileSync(logPath, "utf8").split("\n").filter(Boolean)
    : [];
  const starts = new Map<number, z.infer<typeof logLine> & { event: "start" }>();
  const exits = new Map<number, number | null>();
  const loads = new Map<number, string[]>();
  const loadErrors = new Set<number>();
  for (const line of lines) {
    const parsed = logLine.safeParse(JSON.parse(line) as unknown);
    if (!parsed.success) return { reason: "the witness log is invalid" };
    if (parsed.data.event === "start") starts.set(parsed.data.pid, parsed.data);
    else if (parsed.data.event === "files")
      loads.set(parsed.data.pid, [...(loads.get(parsed.data.pid) ?? []), ...parsed.data.files]);
    else if (parsed.data.event === "load-error") loadErrors.add(parsed.data.pid);
    else exits.set(parsed.data.pid, parsed.data.code);
  }
  const known = new Set([...starts.values()].map((start) => start.report));
  if (
    readdirSync(directory).some(
      (name) => name !== "witness.log" && !known.has(path.join(directory, name)),
    )
  )
    return { reason: "the witness directory holds a report Sniff did not request" };
  if (![...starts.values()].some((start) => start.runner === request.runner))
    return {
      reason: `the project's test command did not start ${request.runner} under Sniff's observation`,
    };
  const roots = [...new Set([request.root, realpathSync(request.root)])];
  const observation: NativeObservation = {
    tests: [],
    files: new Map(),
    fileErrors: new Set(),
    failed: false,
    exit,
  };
  for (const start of starts.values()) {
    if (!start.report)
      return { reason: `${start.runner} ${start.version} is not supported by Sniff's witness` };
    if (loadErrors.has(start.pid))
      return {
        reason: `a ${start.runner} run started by the project's test command could not load its test files`,
      };
    if (!existsSync(start.report))
      return {
        reason: `a ${start.runner} run started by the project's test command wrote no report`,
      };
    const code = exits.get(start.pid);
    let data: FileRun[];
    try {
      data = fileRuns(start.runner, readReport(start.report));
    } catch (error) {
      if (error instanceof Retried)
        return {
          reason: `a ${start.runner} run started by the project's test command retried a test`,
        };
      return {
        reason: `a ${start.runner} run started by the project's test command wrote an invalid report`,
      };
    }
    let runFailed = false;
    if (start.runner === "mocha" && request.runner === "mocha")
      for (const file of loads.get(start.pid) ?? []) {
        const relative = relativeFile(roots, file);
        if (!relative) continue;
        observation.loaded ??= new Map();
        observation.loaded.set(relative, (observation.loaded.get(relative) ?? 0) + 1);
      }
    for (const file of data) {
      const relative = relativeFile(roots, file.name);
      if (file.loadError) runFailed = true;
      if (start.runner !== request.runner || relative === undefined) {
        if (file.tests.some((test) => test.status === "failed")) runFailed = true;
        continue;
      }
      observation.files.set(relative, (observation.files.get(relative) ?? 0) + 1);
      if (file.loadError) observation.fileErrors.add(relative);
      for (const test of file.tests) {
        const status = normalizeStatus(test.status);
        if (status === "failed") runFailed = true;
        observation.tests.push({
          file: relative,
          identity: test.identity,
          status,
          line: test.line,
          assertions: status === "passed" ? (test.assertions ?? null) : null,
        });
      }
    }
    if (code !== undefined && code !== 0 && !runFailed)
      return {
        reason: `a ${start.runner} run started by the project's test command failed without a failing test`,
      };
    observation.failed ||= runFailed;
  }
  return observation;
}

export function runNativeTests(request: NativeRequest): NativeResult {
  const resolved = packageManager(request.root, request.cwd);
  if ("reason" in resolved) return resolved;
  const command = resolved.manager === "bun" ? ["bun", "run", "test"] : [resolved.manager, "test"];
  const directory = mkdtempSync(path.join(tmpdir(), "sniff-witness-"));
  const output = request.diagnostics ? openOutput(request.diagnostics) : undefined;
  const record: Record<string, unknown> = { command: command.join(" "), cwd: request.cwd };
  let expired: BudgetExceeded | undefined;
  try {
    const budget = sliceBudget(request.budget, 0.25);
    const env = launchEnvironment(directory, resolved.manager);
    const spawn = (args: string[], options: { env: NodeJS.ProcessEnv; capture: boolean }) => {
      const windows = process.platform === "win32";
      return spawnWithBudget(
        windows ? args.join(" ") : (args[0] as string),
        windows ? [] : args.slice(1),
        {
          cwd: request.cwd,
          env: options.env,
          encoding: "utf8",
          stdio: options.capture
            ? ["ignore", "pipe", "ignore"]
            : ["ignore", output?.[0] ?? "ignore", output?.[1] ?? "ignore"],
          shell: windows,
          timeout: budget ? undefined : 1_800_000,
          killSignal: "SIGKILL",
        },
        budget,
      );
    };
    let result: ReturnType<typeof spawnWithBudget>;
    try {
      if (resolved.manager === "yarn") {
        const { SNIFF_WITNESS_DIR: _, ...queryEnv } = env;
        const reason = yarnLinkerRefusal(request, (args) => {
          const answer = spawn(["yarn", ...args], { env: queryEnv, capture: true });
          return answer.status === 0 && !answer.error && typeof answer.stdout === "string"
            ? answer.stdout.trim().split(/\r?\n/).pop()?.trim()
            : undefined;
        });
        if (reason) return { reason };
      }
      result = spawn(command, { env, capture: false });
    } catch (error) {
      if (!(error instanceof BudgetExceeded)) throw error;
      record.timedOut = true;
      request.budget?.check();
      return { reason: "the project's test command did not finish within Sniff's time budget" };
    }
    Object.assign(record, {
      status: result.status,
      signal: result.signal,
      error: result.error?.message ?? null,
    });
    if (result.error)
      return { reason: `the project's test command could not run (${command.join(" ")})` };
    if (result.signal) return { reason: "the project's test command was stopped by a signal" };
    try {
      return collect(request, directory, result.status);
    } catch {
      return { reason: "the witness evidence from the project's test command could not be read" };
    }
  } catch (error) {
    if (error instanceof BudgetExceeded) expired = error;
    throw error;
  } finally {
    if (output) for (const fd of output) closeSync(fd);
    if (request.diagnostics) keepEvidence(request.diagnostics, directory, record);
    removeDirectory(directory, expired);
  }
}

function openOutput(diagnostics: string): [number, number] | undefined {
  let stdout: number | undefined;
  try {
    mkdirSync(diagnostics, { recursive: true, mode: 0o700 });
    stdout = openSync(path.join(diagnostics, "stdout.log"), "wx", 0o600);
    return [stdout, openSync(path.join(diagnostics, "stderr.log"), "wx", 0o600)];
  } catch {
    if (stdout !== undefined) closeSync(stdout);
    return undefined;
  }
}

function readEvidence(file: string): Buffer | undefined {
  let fd: number | undefined;
  try {
    if (!lstatSync(file).isFile()) return undefined;
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > REPORT_LIMIT) return undefined;
    const data = Buffer.alloc(stat.size);
    return data.subarray(0, readSync(fd, data, 0, stat.size, 0));
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function keepEvidence(diagnostics: string, directory: string, record: object): void {
  const keep = (file: string, data: string | Buffer) =>
    writeFileSync(file, data, { mode: 0o600, flag: "wx" });
  try {
    mkdirSync(path.join(diagnostics, "witness"), { recursive: true, mode: 0o700 });
    for (const name of readdirSync(directory)) {
      if (!/^(?:witness\.log|(?:jest|vitest|mocha)-\d+\.json)$/.test(name)) continue;
      const data = readEvidence(path.join(directory, name));
      if (data) keep(path.join(diagnostics, "witness", name), data);
    }
    keep(path.join(diagnostics, "command.json"), `${JSON.stringify(record, null, 2)}\n`);
  } catch {}
}

function removeDirectory(directory: string, expired?: BudgetExceeded): void {
  try {
    rmSync(directory, { recursive: true, force: true });
  } catch (error) {
    if (expired)
      throw new BudgetExceeded(`${expired.message} Cleanup failed: ${(error as Error).message}`);
  }
}
