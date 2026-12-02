import { lstatSync, mkdirSync, realpathSync, renameSync, rmSync } from "node:fs";
import { availableParallelism } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { BudgetExceeded, type RunBudget, spawnWithBudget } from "../budget.js";
import type { ChangedFile, LineRange } from "../diff.js";
import type { Mutant, MutantCounts, Skipped, VerdictError } from "../verdict.js";

export const MUTMUT_INSTALL = 'pip install "mutmut==3.8.*"';
const HELPER = fileURLToPath(new URL("../../py/sniff_mutmut.py", import.meta.url));
const BACKUP = "mutants.sniff-bak";
const MAX_BUFFER = 1 << 28;
const VERSION_PROBE = "import importlib.metadata as m; print(m.version('mutmut'))";
const MUTMUT_CLI =
  "import sys; from mutmut.__main__ import cli; sys.argv[0] = 'mutmut'; sys.exit(cli())";
const SOURCE_PROBE =
  "import json, os; from mutmut.utils.file_utils import walk_mutatable_files; print(json.dumps([os.path.relpath(p).replace(os.sep, '/') for p in walk_mutatable_files()]))";
const NO_MATCH = "Filtered for specific mutants, but nothing matches";

export interface MutmutOptions {
  root: string;
  projectDir: string;
  files: readonly ChangedFile[];
  python?: string;
  concurrency?: number;
  budget?: RunBudget;
}

export interface EngineResult {
  version: string | null;
  counts: MutantCounts;
  mutants: Mutant[];
  skipped: Skipped[];
  error: VerdictError | null;
}

interface TouchedFunction {
  file: string;
  class: string | null;
  name: string;
  lines: number[];
}

interface Scan {
  functions: TouchedFunction[];
  skipped: Skipped[];
}

interface MutantMap {
  meta_files: number;
  matched: number;
  mutants: MutantRecord[];
}

interface MutantRecord {
  key: string;
  file: string;
  function: string;
  status: string;
  tests: string[];
  line?: number;
  end_line?: number;
  original?: string;
  replacement?: string;
  error?: string;
}

const KILLED = new Set(["killed", "timeout", "caught_by_type_check"]);

export function mutmutModule(path: string): string {
  let module = path.replace(/\.py$/, "").split("/").join(".");
  if (module.startsWith("src.")) module = module.slice(4);
  return module === "__init__" ? "" : module.replace(/\.__init__$/, "");
}

export function mutmutGlob(path: string, name: string, cls: string | null): string {
  const mangled = cls ? `xǁ${cls}ǁ${name}` : `x_${name}`;
  const module = mutmutModule(path);
  return `${module ? `${module}.` : ""}${mangled}__mutmut_*`;
}

export function runMutmut(options: MutmutOptions): EngineResult {
  options.budget?.check();
  const python = options.python ?? "python3";
  const result: EngineResult = {
    version: null,
    counts: { killed: 0, survived: 0, noCoverage: 0, excluded: 0 },
    mutants: [],
    skipped: [],
    error: null,
  };
  const fail = (code: VerdictError["code"], message: string): EngineResult => ({
    ...result,
    error: { code, message },
  });

  const root = realpathSync(options.root);
  const projectDir = realpathSync(options.projectDir);
  const version = spawnWithBudget(
    python,
    ["-c", VERSION_PROBE],
    { cwd: projectDir, encoding: "utf8" },
    options.budget,
  );
  if (version.status !== 0) {
    return fail(
      "engine_missing",
      `mutmut is not installed for ${python}. Install it in the project's Python environment: ${MUTMUT_INSTALL}`,
    );
  }
  result.version = version.stdout.trim();
  if (!/^3\.8\./.test(result.version)) {
    return fail(
      "engine_missing",
      `mutmut ${result.version} is not supported; sniff needs mutmut 3.8.x: ${MUTMUT_INSTALL}`,
    );
  }

  const toProject = (path: string) => relative(projectDir, join(root, path)).split("\\").join("/");
  const toRoot = (path: string) => relative(root, join(projectDir, path)).split("\\").join("/");
  const rangesByFile = new Map<string, readonly LineRange[]>();
  for (const file of options.files) {
    const path = toProject(file.path);
    if (path.startsWith("../") || isAbsolute(path)) {
      result.skipped.push({
        file: file.path,
        lines: lineList(file.ranges),
        reason: "outside_project",
      });
    } else {
      rangesByFile.set(path, file.ranges);
    }
  }
  if (rangesByFile.size === 0) return result;

  const scanRun = helper(
    python,
    ["scan", projectDir],
    { files: [...rangesByFile].map(([path, ranges]) => ({ path, ranges })) },
    options.budget,
  );
  if (scanRun.status !== 0)
    return fail(
      "engine_failed",
      `sniff could not parse the changed Python files:\n${tail(scanRun)}`,
    );
  const scan = JSON.parse(scanRun.stdout) as Scan;
  result.skipped.push(...scan.skipped.map((entry) => ({ ...entry, file: toRoot(entry.file) })));
  if (scan.functions.length === 0) return result;

  const probe = spawnWithBudget(
    python,
    ["-c", SOURCE_PROBE],
    { cwd: projectDir, encoding: "utf8", maxBuffer: MAX_BUFFER },
    options.budget,
  );
  if (probe.status !== 0) {
    return fail("engine_failed", `sniff could not read mutmut's source selection:\n${tail(probe)}`);
  }
  let selected: Set<string>;
  try {
    const paths: unknown = JSON.parse(probe.stdout);
    if (!Array.isArray(paths) || paths.some((path) => typeof path !== "string")) {
      throw new Error("invalid source selection");
    }
    selected = new Set(paths);
  } catch {
    return fail("engine_failed", "sniff could not read mutmut's source selection");
  }
  const functions = scan.functions.filter((fn) => {
    if (selected.has(fn.file)) return true;
    result.skipped.push({ file: toRoot(fn.file), lines: fn.lines, reason: "no_mutants" });
    return false;
  });
  if (functions.length === 0) return result;

  const globs = [...new Set(functions.map((fn) => mutmutGlob(fn.file, fn.name, fn.class)))];
  const selectedFiles = [...new Set(functions.map((fn) => fn.file))];
  const mutants = join(projectDir, "mutants");
  const backup = join(projectDir, BACKUP);
  if (lstatSync(backup, { throwIfNoEntry: false })) {
    return fail(
      "engine_failed",
      `${BACKUP} exists from an interrupted sniff run; restore it to mutants/ or delete it.`,
    );
  }
  const hadMutants = Boolean(lstatSync(mutants, { throwIfNoEntry: false }));
  let backedUp = false;
  let owned: { dev: number; ino: number } | undefined;
  let records: MutantRecord[] = [];
  let failure: string | undefined;
  let expired: BudgetExceeded | undefined;
  try {
    if (hadMutants) {
      renameSync(mutants, backup);
      backedUp = true;
    }
    mkdirSync(mutants);
    const stat = lstatSync(mutants);
    owned = { dev: stat.dev, ino: stat.ino };
    const run = spawnWithBudget(
      python,
      [
        "-c",
        MUTMUT_CLI,
        "run",
        "--max-children",
        String(options.concurrency ?? availableParallelism()),
        ...globs,
      ],
      { cwd: projectDir, encoding: "utf8", maxBuffer: MAX_BUFFER },
      options.budget,
    );
    if (run.error) throw new Error(`could not start mutmut: ${run.error.message}`);
    const noMatch = run.status === 1 && `${run.stdout}${run.stderr}`.includes(NO_MATCH);
    if (run.status !== 0 && !noMatch) {
      throw new Error(`mutmut run exited with ${run.status ?? run.signal}:\n${tail(run)}`);
    }
    const mapRun = helper(
      python,
      ["map", projectDir],
      {
        files: selectedFiles,
        modules: Object.fromEntries(selectedFiles.map((path) => [path, mutmutModule(path)])),
        globs,
      },
      options.budget,
    );
    if (mapRun.status !== 0)
      throw new Error(`sniff could not read mutmut's results:\n${tail(mapRun)}`);
    const mapped = JSON.parse(mapRun.stdout) as MutantMap;
    if (noMatch && mapped.matched !== 0) {
      throw new Error(`mutmut run exited with ${run.status ?? run.signal}:\n${tail(run)}`);
    }
    if (mapped.meta_files !== selectedFiles.length) {
      throw new Error(
        `mutmut did not write metadata for every selected file (found ${mapped.meta_files} of ${selectedFiles.length}; selected: ${selectedFiles.join(", ")})`,
      );
    }
    if (mapped.matched !== mapped.mutants.length) {
      throw new Error("mutmut did not report results for every selected mutant");
    }
    records = mapped.mutants;
  } catch (error) {
    if (error instanceof BudgetExceeded) expired = error;
    else failure = (error as Error).message;
  } finally {
    try {
      const current = lstatSync(mutants, { throwIfNoEntry: false });
      if (
        current &&
        owned &&
        current.isDirectory() &&
        current.dev === owned.dev &&
        current.ino === owned.ino
      ) {
        rmSync(mutants, { recursive: true, force: true });
      } else if (current && owned) {
        failure = `mutants/ changed during the run and was not removed${backedUp ? `; the original is at ${BACKUP}` : ""}`;
      }
      if (backedUp) {
        if (lstatSync(mutants, { throwIfNoEntry: false })) {
          failure = `mutants/ was not removed; the original is at ${BACKUP}${failure ? `: ${failure}` : ""}`;
        } else {
          renameSync(backup, mutants);
        }
      }
    } catch (error) {
      failure = `could not clean up mutmut files: ${(error as Error).message}`;
    }
  }
  if (expired) {
    if (failure) throw new BudgetExceeded(`${expired.message} Cleanup failed: ${failure}`);
    throw expired;
  }
  if (failure) return fail("engine_failed", failure);

  for (const fn of functions) {
    const ranges = rangesByFile.get(fn.file) ?? [];
    const own = records.filter(
      (record) =>
        record.file === fn.file &&
        record.function === (fn.class ? `${fn.class}.${fn.name}` : fn.name),
    );
    const failed = own.find((record) => record.error);
    const inRange = own.filter(
      (record) =>
        !record.error &&
        ranges.some(
          (range) => (record.line ?? 0) <= range.end && (record.end_line ?? 0) >= range.start,
        ),
    );
    if (failed) {
      result.skipped.push({
        file: toRoot(fn.file),
        lines: fn.lines,
        reason: failed.error ?? "no_mutants",
      });
    }
    if (inRange.length === 0 && !failed) {
      result.skipped.push({ file: toRoot(fn.file), lines: fn.lines, reason: "no_mutants" });
    }
    for (const record of inRange) {
      if (KILLED.has(record.status)) result.counts.killed++;
      else if (record.status === "survived" || record.status === "no_tests") {
        const survived = record.status === "survived";
        if (survived) result.counts.survived++;
        else result.counts.noCoverage++;
        result.mutants.push({
          file: toRoot(record.file),
          line: record.line as number,
          endLine: record.end_line as number,
          status: survived ? "survived" : "no_coverage",
          mutator: "mutmut",
          original: record.original ?? "",
          replacement: record.replacement ?? "",
          tests: record.tests,
        });
      } else result.counts.excluded++;
    }
  }
  return result;
}

function helper(python: string, args: string[], input?: unknown, budget?: RunBudget) {
  return spawnWithBudget(
    python,
    ["-I", HELPER, ...args],
    {
      encoding: "utf8",
      maxBuffer: MAX_BUFFER,
      input: input === undefined ? "" : JSON.stringify(input),
    },
    budget,
  );
}

function lineList(ranges: readonly LineRange[]): number[] {
  return ranges.flatMap((range) =>
    Array.from({ length: range.end - range.start + 1 }, (_, index) => range.start + index),
  );
}

function tail(run: { stdout?: string | null; stderr?: string | null }): string {
  return `${run.stdout ?? ""}${run.stderr ?? ""}`.trim().split("\n").slice(-20).join("\n");
}
