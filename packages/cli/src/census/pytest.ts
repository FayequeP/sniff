import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { BudgetExceeded, spawnWithBudget } from "../budget.js";
import type { CensusRequest, CensusRun } from "./types.js";

const HELPER = fileURLToPath(new URL("../../py/sniff_census.py", import.meta.url));
const reportSchema = z.object({
  tests: z.array(
    z.object({
      file: z.string(),
      name: z.string().min(1),
      status: z.enum(["passed", "failed", "skipped", "todo"]),
      assertions: z.number().int().nonnegative().nullable(),
      line: z.number().int().positive().nullable(),
      sites: z.array(z.string()).nullable().optional(),
    }),
  ),
  focused: z.array(
    z.object({
      file: z.string(),
      name: z.string().nullable(),
      line: z.number().int().positive().nullable(),
    }),
  ),
  collectedFiles: z.array(z.string()),
  consideredFiles: z.array(z.string()),
  state: z.enum(["ok", "failed", "unverified"]),
  reason: z.string().nullable(),
});

function unverified(reason: string): CensusRun {
  return { tests: [], focused: [], state: "unverified", reason };
}

function removeScratch(directory: string, expired?: BudgetExceeded): void {
  try {
    rmSync(directory, { recursive: true, force: true });
  } catch (error) {
    if (expired)
      throw new BudgetExceeded(`${expired.message} Cleanup failed: ${(error as Error).message}`);
    throw error;
  }
}

function inside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`));
}

export function runPytestCensus(
  request: CensusRequest,
): CensusRun & { consideredFiles?: string[] } {
  request.budget?.check();
  if (request.files.length === 0) return { tests: [], focused: [], state: "ok", reason: null };

  let root: string;
  let cwd: string;
  let originRoot: string;
  let files: string[];
  try {
    root = realpathSync(request.root);
    cwd = realpathSync(request.cwd);
    originRoot = realpathSync(request.originRoot ?? root);
    if (!inside(root, cwd) || !statSync(cwd).isDirectory()) {
      return unverified("pytest project directory is outside the repository");
    }
    if (new Set(request.files).size !== request.files.length) {
      return unverified("pytest selected files contain duplicates");
    }
    files = request.files.map((path) => {
      if (
        path === "" ||
        path.includes("\\") ||
        path.includes("\0") ||
        path.includes("::") ||
        isAbsolute(path) ||
        path.split("/").some((part) => part === "" || part === "." || part === "..")
      ) {
        throw new Error("invalid selected file");
      }
      const absolute = resolve(root, path);
      const real = realpathSync(absolute);
      if (
        !inside(cwd, real) ||
        !inside(root, real) ||
        !statSync(real).isFile() ||
        real !== absolute
      ) {
        throw new Error("unsafe selected file");
      }
      return absolute;
    });
  } catch {
    return unverified("pytest selected files or project directory are invalid or unavailable");
  }

  let scratch: string | undefined;
  let expired: BudgetExceeded | undefined;
  try {
    scratch = mkdtempSync(join(tmpdir(), "sniff-pytest-census-"));
    const output = join(scratch, "report.json");
    const venvExecutable = process.platform === "win32" ? "Scripts/python.exe" : "bin/python";
    const venvs: string[] = [];
    for (let directory = cwd; inside(root, directory); directory = dirname(directory)) {
      venvs.push(join(originRoot, relative(root, directory), ".venv"));
      if (originRoot !== root) venvs.push(join(directory, ".venv"));
      if (directory === root) break;
    }
    const venv = venvs.find((path) => lstatSync(path, { throwIfNoEntry: false }));
    const python = venv
      ? join(venv, venvExecutable)
      : process.platform === "win32"
        ? "python"
        : "python3";
    if (venv && !existsSync(python)) {
      return unverified("pytest virtual environment has no usable Python interpreter");
    }
    const result = spawnWithBudget(
      python,
      [HELPER, output, root, originRoot, scratch, ...files],
      {
        cwd,
        encoding: "utf8",
        env: { ...process.env, PYTHONPYCACHEPREFIX: join(scratch, "bytecode") },
        timeout: 300_000,
        killSignal: "SIGKILL",
        maxBuffer: 16 * 1024 * 1024,
      },
      request.budget,
    );
    if (result.error || result.signal || result.status !== 0) {
      return unverified(
        "pytest could not start or complete; check the project's Python environment",
      );
    }
    const parsed = reportSchema.safeParse(JSON.parse(readFileSync(output, "utf8")) as unknown);
    request.budget?.check();
    if (!parsed.success) return unverified("pytest returned an invalid census report");
    const report = parsed.data;
    const selected = new Set(request.files);
    if (
      report.tests.some((test) => !selected.has(test.file)) ||
      report.focused.some((focus) => !selected.has(focus.file)) ||
      report.collectedFiles.some((file) => !selected.has(file)) ||
      report.consideredFiles.some((file) => !selected.has(file)) ||
      report.collectedFiles.some((file) => !report.consideredFiles.includes(file)) ||
      report.tests.some((test) => !report.collectedFiles.includes(test.file)) ||
      (report.state === "failed" && !report.tests.some((test) => test.status === "failed")) ||
      (report.state === "ok" && report.tests.some((test) => test.status === "failed")) ||
      (report.state !== "ok" && !report.reason)
    ) {
      return unverified("pytest returned inconsistent census evidence");
    }
    return report;
  } catch (error) {
    if (error instanceof BudgetExceeded) {
      expired = error;
      throw error;
    }
    return unverified("pytest census report could not be read");
  } finally {
    if (scratch) removeScratch(scratch, expired);
  }
}
