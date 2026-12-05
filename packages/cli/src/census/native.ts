import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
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
const logLine = z.union([
  z.object({
    event: z.literal("start"),
    pid: z.number().int(),
    runner: z.enum(["jest", "vitest"]),
    version: z.string(),
    report: z.string().nullable(),
  }),
  z.object({ event: z.literal("exit"), pid: z.number().int(), code: z.number().int().nullable() }),
]);

export interface NativeRequest {
  root: string;
  cwd: string;
  runner: "vitest" | "jest";
  budget?: RunBudget;
  diagnostics?: string;
}

export type NativeResult = NativeObservation | { reason: string };

function packageManager(root: string, cwd: string): PackageManager | string {
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    const locked = (Object.keys(LOCKFILES) as PackageManager[]).filter((manager) =>
      LOCKFILES[manager].some((name) => existsSync(path.join(dir, name))),
    );
    let declared: string | undefined;
    try {
      const field: unknown = JSON.parse(
        readFileSync(path.join(dir, "package.json"), "utf8"),
      )?.packageManager;
      if (typeof field === "string") declared = field.split("@")[0];
    } catch {}
    const managers = new Set<string>([...locked, ...(declared ? [declared] : [])]);
    if (managers.size > 1)
      return "Sniff cannot tell which package manager runs the project's test script";
    const [manager] = managers;
    if (manager) {
      if (manager === "npm" || manager === "pnpm") return manager;
      return `Sniff does not run ${manager} test scripts natively yet`;
    }
    if (dir === root || path.dirname(dir) === dir) return "npm";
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

function collect(request: NativeRequest, directory: string, exit: number | null): NativeResult {
  const logPath = path.join(directory, "witness.log");
  const lines = existsSync(logPath)
    ? readFileSync(logPath, "utf8").split("\n").filter(Boolean)
    : [];
  const starts = new Map<number, z.infer<typeof logLine> & { event: "start" }>();
  const exits = new Map<number, number | null>();
  for (const line of lines) {
    const parsed = logLine.safeParse(JSON.parse(line) as unknown);
    if (!parsed.success) return { reason: "the witness log is invalid" };
    if (parsed.data.event === "start") starts.set(parsed.data.pid, parsed.data);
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
    if (!existsSync(start.report))
      return {
        reason: `a ${start.runner} run started by the project's test command wrote no report`,
      };
    const code = exits.get(start.pid);
    let data: z.infer<typeof jestReport>;
    try {
      data = (start.runner === "jest" ? jestReport : vitestReport).parse(readReport(start.report));
    } catch {
      return {
        reason: `a ${start.runner} run started by the project's test command wrote an invalid report`,
      };
    }
    let runFailed = false;
    for (const file of data.testResults) {
      const relative = relativeFile(roots, file.name);
      const loadError =
        ("testExecError" in file && file.testExecError != null) ||
        ("message" in file &&
          typeof file.message === "string" &&
          file.message !== "" &&
          !file.assertionResults.some((test) => test.status === "failed"));
      if (loadError) runFailed = true;
      if (start.runner !== request.runner || relative === undefined) {
        if (file.assertionResults.some((test) => test.status === "failed")) runFailed = true;
        continue;
      }
      observation.files.set(relative, (observation.files.get(relative) ?? 0) + 1);
      if (loadError) observation.fileErrors.add(relative);
      for (const test of file.assertionResults) {
        const status = normalizeStatus(test.status);
        if (status === "failed") runFailed = true;
        observation.tests.push({
          file: relative,
          identity: JSON.stringify([...test.ancestorTitles, test.title]),
          status,
          line: test.location?.line ?? null,
          assertions:
            status === "passed" &&
            "numPassingAsserts" in test &&
            test.numPassingAsserts !== undefined
              ? test.numPassingAsserts
              : null,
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
  const manager = packageManager(request.root, request.cwd);
  if (manager !== "npm" && manager !== "pnpm") return { reason: manager };
  const directory = mkdtempSync(path.join(tmpdir(), "sniff-witness-"));
  const output = request.diagnostics ? openOutput(request.diagnostics) : undefined;
  const record: Record<string, unknown> = { command: `${manager} test`, cwd: request.cwd };
  let expired: BudgetExceeded | undefined;
  try {
    const budget = sliceBudget(request.budget, 0.25);
    let result: ReturnType<typeof spawnWithBudget>;
    try {
      const windows = process.platform === "win32";
      result = spawnWithBudget(
        windows ? `${manager} test` : manager,
        windows ? [] : ["test"],
        {
          cwd: request.cwd,
          env: launchEnvironment(directory, manager),
          encoding: "utf8",
          stdio: ["ignore", output?.[0] ?? "ignore", output?.[1] ?? "ignore"],
          shell: windows,
          timeout: budget ? undefined : 1_800_000,
          killSignal: "SIGKILL",
        },
        budget,
      );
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
      return { reason: `the project's test command could not run (${manager} test)` };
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

function keepEvidence(diagnostics: string, directory: string, record: object): void {
  const keep = (file: string, data: string | Buffer) =>
    writeFileSync(file, data, { mode: 0o600, flag: "wx" });
  try {
    mkdirSync(path.join(diagnostics, "witness"), { recursive: true, mode: 0o700 });
    for (const name of readdirSync(directory))
      keep(path.join(diagnostics, "witness", name), readFileSync(path.join(directory, name)));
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
