import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import type { ChangedFile, LineRange } from "../diff.js";
import type { Mutant, MutantCounts, VerdictError } from "../verdict.js";

export const REPORT_PATH = "reports/mutation/mutation.json";

const CONFIG_FILES = ["stryker.conf", ".stryker.conf", "stryker.config", ".stryker.config"].flatMap(
  (name) => ["json", "js", "mjs", "cjs"].map((ext) => `${name}.${ext}`),
);
const RUNNERS = ["vitest", "jest", "mocha"] as const;
const CORE = "@stryker-mutator/core";

const Position = z.object({ line: z.int().positive(), column: z.int().positive() });

const Report = z.object({
  files: z.record(
    z.string(),
    z.object({
      source: z.string(),
      mutants: z.array(
        z.object({
          mutatorName: z.string(),
          replacement: z.string().optional(),
          status: z.enum([
            "Killed",
            "Survived",
            "NoCoverage",
            "Timeout",
            "CompileError",
            "RuntimeError",
            "Ignored",
          ]),
          location: z.object({ start: Position, end: Position }),
          coveredBy: z.array(z.string()).optional(),
          testsCompleted: z.number().optional(),
        }),
      ),
    }),
  ),
  testFiles: z
    .record(
      z.string(),
      z.object({ tests: z.array(z.object({ id: z.string(), name: z.string() })) }),
    )
    .optional(),
});

const PackageJson = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

export interface StrykerOptions {
  root: string;
  cwd: string;
  files: readonly ChangedFile[];
}

export interface StrykerResult {
  version: string | null;
  counts: MutantCounts;
  mutants: Mutant[];
  error: VerdictError | null;
}

export function runStryker({ root, cwd, files }: StrykerOptions): StrykerResult {
  const counts: MutantCounts = { killed: 0, survived: 0, noCoverage: 0, excluded: 0 };
  const fail = (code: VerdictError["code"], message: string, version: string | null = null) => ({
    version,
    counts,
    mutants: [],
    error: { code, message },
  });

  const rangesByPath = new Map<string, readonly LineRange[]>();
  const mutate: string[] = [];
  for (const file of files) {
    const local = relative(cwd, resolve(root, file.path));
    if (local.startsWith("..") || isAbsolute(local) || file.ranges.length === 0) continue;
    rangesByPath.set(resolve(root, file.path), file.ranges);
    const posix = local.split(sep).join("/");
    for (const { start, end } of file.ranges) mutate.push(`${posix}:${start}-${end}`);
  }
  if (mutate.length === 0) return { version: null, counts, mutants: [], error: null };

  const deps = readDependencies(cwd);
  const runner = CONFIG_FILES.some((name) => existsSync(join(cwd, name)))
    ? undefined
    : RUNNERS.find((name) => name in deps);
  const require = createRequire(join(cwd, "package.json"));
  const missing = [CORE, ...(runner ? [`@stryker-mutator/${runner}-runner`] : [])].filter(
    (name) => !resolves(require, `${name}/package.json`),
  );
  if (missing.length > 0) {
    return fail(
      "engine_missing",
      `StrykerJS is not installed in ${cwd}; install it with: ${installCommand(root, cwd, missing)}`,
    );
  }

  const corePath = require.resolve(`${CORE}/package.json`);
  const core = JSON.parse(readFileSync(corePath, "utf8")) as {
    version: string;
    bin: { stryker: string };
  };
  const reportFile = join(cwd, REPORT_PATH);
  rmSync(reportFile, { force: true });
  const run = spawnSync(
    process.execPath,
    [
      join(dirname(corePath), core.bin.stryker),
      "run",
      "--mutate",
      mutate.join(","),
      "--reporters",
      "json,clear-text",
      ...(runner ? ["--testRunner", runner] : []),
    ],
    { cwd, stdio: ["ignore", 2, 2] },
  );
  if (!existsSync(reportFile)) {
    const reason = run.error ? run.error.message : `exit code ${run.status ?? run.signal}`;
    return fail(
      "engine_failed",
      `Stryker ${core.version} wrote no ${REPORT_PATH} (${reason}); see its output above.`,
      core.version,
    );
  }

  const parsed = Report.safeParse(JSON.parse(readFileSync(reportFile, "utf8")));
  if (!parsed.success) {
    return fail(
      "engine_failed",
      `Unrecognized Stryker report ${REPORT_PATH}: ${z.prettifyError(parsed.error)}`,
      core.version,
    );
  }

  const testNames = new Map(
    Object.entries(parsed.data.testFiles ?? {}).flatMap(([file, { tests }]) =>
      tests.map((test) => [test.id, file ? `${file} › ${test.name}` : test.name] as const),
    ),
  );
  const mutants: Mutant[] = [];
  let untested = 0;
  for (const [reportPath, { source, mutants: results }] of Object.entries(parsed.data.files)) {
    const absolute = resolve(cwd, reportPath);
    const ranges = rangesByPath.get(absolute);
    if (!ranges) continue;
    const lineStarts = [0];
    for (let i = source.indexOf("\n"); i !== -1; i = source.indexOf("\n", i + 1)) {
      lineStarts.push(i + 1);
    }
    const offset = ({ line, column }: z.infer<typeof Position>) =>
      (lineStarts[line - 1] ?? source.length) + column - 1;
    for (const result of results) {
      const { start, end } = result.location;
      if (!ranges.some((range) => start.line >= range.start && start.line <= range.end)) continue;
      if (result.status === "Killed" || result.status === "Timeout") {
        counts.killed++;
        continue;
      }
      if (result.status !== "Survived" && result.status !== "NoCoverage") {
        counts.excluded++;
        continue;
      }
      const covered = result.coveredBy ?? [];
      if (result.status === "Survived") {
        counts.survived++;
        if (covered.length > 0 && result.testsCompleted === 0) untested++;
      } else {
        counts.noCoverage++;
      }
      mutants.push({
        file: relative(root, absolute).split(sep).join("/"),
        line: start.line,
        endLine: end.line,
        status: result.status === "Survived" ? "survived" : "no_coverage",
        mutator: result.mutatorName,
        original: source.slice(offset(start), offset(end)),
        replacement: result.replacement ?? "",
        tests: covered.map((id) => testNames.get(id) ?? id),
      });
    }
  }
  if (untested > 0) {
    return fail(
      "engine_failed",
      `Stryker ${core.version} reported ${untested} surviving mutant(s) that were covered by tests but ran none; the test runner selected no tests, so the result is not trusted.`,
      core.version,
    );
  }

  mutants.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { version: core.version, counts, mutants, error: null };
}

function readDependencies(cwd: string): Record<string, string> {
  try {
    const parsed = PackageJson.safeParse(
      JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")),
    );
    return parsed.success ? { ...parsed.data.dependencies, ...parsed.data.devDependencies } : {};
  } catch {
    return {};
  }
}

function resolves(require: NodeJS.Require, id: string): boolean {
  try {
    require.resolve(id);
    return true;
  } catch {
    return false;
  }
}

function installCommand(root: string, cwd: string, packages: string[]): string {
  const has = (file: string) => existsSync(join(cwd, file)) || existsSync(join(root, file));
  const prefix = has("pnpm-lock.yaml")
    ? "pnpm add -D"
    : has("yarn.lock")
      ? "yarn add -D"
      : has("bun.lock") || has("bun.lockb")
        ? "bun add -d"
        : "npm install --save-dev";
  return `${prefix} ${packages.join(" ")}`;
}
