import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { BudgetExceeded, type RunBudget, spawnWithBudget } from "../budget.js";
import type { ChangedFile, LineRange } from "../diff.js";
import type { Mutant, MutantCounts, Skipped, VerdictError } from "../verdict.js";

const CONFIG_FILES = ["stryker.conf", ".stryker.conf", "stryker.config", ".stryker.config"].flatMap(
  (name) => ["json", "js", "mjs", "cjs"].map((ext) => `${name}.${ext}`),
);
const RUNNERS = ["vitest", "jest", "mocha"] as const;
const CORE = "@stryker-mutator/core";
const VITEST_RUNNER = "@stryker-mutator/vitest-runner";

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
  concurrency?: number;
  budget?: RunBudget;
  quiet?: boolean;
}

export interface StrykerResult {
  version: string | null;
  counts: MutantCounts;
  mutants: Mutant[];
  skipped: Skipped[];
  error: VerdictError | null;
}

export function strykerTargetPath(
  root: string,
  cwd: string,
  file: ChangedFile,
): string | undefined {
  const local = relative(cwd, resolve(root, file.path));
  if (local.startsWith("..") || isAbsolute(local) || file.ranges.length === 0) return undefined;
  return local;
}

export function runStryker({
  root,
  cwd,
  files,
  concurrency,
  budget,
  quiet,
}: StrykerOptions): StrykerResult {
  budget?.check();
  const counts: MutantCounts = { killed: 0, survived: 0, noCoverage: 0, excluded: 0 };
  const fail = (code: VerdictError["code"], message: string, version: string | null = null) => ({
    version,
    counts,
    mutants: [],
    skipped: [],
    error: { code, message },
  });

  const rangesByPath = new Map<string, readonly LineRange[]>();
  const mutate: string[] = [];
  for (const file of files) {
    const local = strykerTargetPath(root, cwd, file);
    if (local === undefined) continue;
    rangesByPath.set(resolve(root, file.path), file.ranges);
    mutate.push(
      local
        .split(sep)
        .join("/")
        .replace(/[*?[{(]/g, "[$&]"),
    );
  }
  if (mutate.length === 0) return { version: null, counts, mutants: [], skipped: [], error: null };

  const configName = CONFIG_FILES.find((name) => existsSync(join(cwd, name)));
  const runner = configName ? undefined : RUNNERS.find((name) => name in readDependencies(cwd));
  const require = createRequire(join(cwd, "package.json"));
  const missing = [CORE, ...(runner ? [`@stryker-mutator/${runner}-runner`] : [])].filter(
    (name) => !resolves(require, `${name}/package.json`),
  );
  if (missing.length > 0) {
    return fail(
      "engine_missing",
      `StrykerJS is not installed in this project; install it with: ${installCommand(root, cwd, missing)}${missing.includes(VITEST_RUNNER) ? ". The Vitest runner must be version 10.1.0 or newer and match @stryker-mutator/core." : ""}`,
    );
  }

  const corePath = require.resolve(`${CORE}/package.json`);
  const core = JSON.parse(readFileSync(corePath, "utf8")) as {
    version: string;
    bin: { stryker: string };
  };
  const scratch = mkdtempSync(join(tmpdir(), "sniff-stryker-"));
  let report: z.infer<typeof Report>;
  let failure: unknown;
  try {
    const reportFile = join(scratch, "mutation.json");
    const configFile = join(scratch, "stryker.config.mjs");
    const poolErrorFile = join(scratch, "vitest-pool-error");
    const customPluginsFile = join(scratch, "vitest-custom-plugins");
    let user = "const user = {};";
    if (configName?.endsWith(".json")) {
      try {
        user = `const user = ${JSON.stringify(JSON.parse(readFileSync(join(cwd, configName), "utf8")))};`;
      } catch (error) {
        return fail(
          "engine_failed",
          `Cannot read ${configName}: ${(error as Error).message}`,
          core.version,
        );
      }
    } else if (configName) {
      user = `import user from ${JSON.stringify(pathToFileURL(join(cwd, configName)).href)};`;
    }
    const overrides = {
      mutate,
      reporters: ["json", "clear-text"],
      jsonReporter: { fileName: reportFile },
      incremental: false,
      ...(concurrency === undefined ? {} : { concurrency }),
      ...(runner ? { testRunner: runner } : {}),
    };
    writeFileSync(
      configFile,
      [
        'import { readFileSync as sniffRead, writeFileSync as sniffWrite } from "node:fs";',
        'import { createRequire as sniffCreateRequire } from "node:module";',
        user,
        `const config = { ...user, ...${JSON.stringify(overrides)}, thresholds: { high: 80, low: 60, ...user.thresholds, break: null } };`,
        String.raw`if (typeof config.testRunner === "string" && config.testRunner.toLowerCase() === "vitest") {
  let version;
  try {
    const require = sniffCreateRequire(${JSON.stringify(join(cwd, "package.json"))});
    const metadata = JSON.parse(sniffRead(require.resolve(${JSON.stringify(`${VITEST_RUNNER}/package.json`)}), "utf8"));
    if (metadata.name === ${JSON.stringify(VITEST_RUNNER)}) version = metadata.version;
  } catch {}
  const match = typeof version === "string" && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(version);
  const parts = match && match.slice(1, 4).map(Number);
  const supported = parts
    && parts.every(Number.isSafeInteger)
    && (!match[4] || match[4].split(".").every((part) => !/^0\d+$/.test(part)))
    && (parts[0] > 10
      || (parts[0] === 10 && (parts[1] > 1
        || (parts[1] === 1 && (parts[2] > 0 || !match[4])))));
  if (!supported) {
    sniffWrite(${JSON.stringify(poolErrorFile)}, "unsupported");
    throw new Error("Sniff could not verify a Vitest runner that supports pool selection");
  }
  if (config.vitest?.pool === undefined) {
    process.stderr.write("Sniff: using Stryker vitest.pool=forks; this can differ from the normal Vitest pool. Set vitest.pool in the Stryker config to choose another pool.\n");
  }
  if (config.plugins !== undefined && config.plugins !== null) sniffWrite(${JSON.stringify(customPluginsFile)}, "1");
  config.vitest = { ...config.vitest, pool: config.vitest?.pool === undefined ? "forks" : config.vitest.pool, related: false };
}`,
        'if (config.testRunner === "jest") config.jest = { ...config.jest, enableFindRelatedTests: false };',
        "export default config;\n",
      ].join("\n"),
    );
    const run = spawnWithBudget(
      process.execPath,
      [join(dirname(corePath), core.bin.stryker), "run", configFile],
      { cwd, stdio: quiet ? ["ignore", "ignore", "ignore"] : ["ignore", 2, 2], encoding: "utf8" },
      budget,
    );
    if (existsSync(poolErrorFile)) {
      return fail(
        "engine_failed",
        `Cannot verify a Vitest runner that supports pool selection: ${VITEST_RUNNER} is missing, unidentifiable, or older than 10.1.0. Install matching @stryker-mutator/core and ${VITEST_RUNNER} versions 10.1.0 or newer, for example: ${installCommand(root, cwd, [`${CORE}@latest`, `${VITEST_RUNNER}@latest`])}`,
        core.version,
      );
    }
    if (run.status !== 0 || !existsSync(reportFile)) {
      const reason = run.error ? run.error.message : `exit code ${run.status ?? run.signal}`;
      return fail(
        "engine_failed",
        `Stryker ${core.version} failed (${reason}); ${quiet ? "run sniff check locally for details" : "see its output above"}.${existsSync(customPluginsFile) ? ` If Stryker loads a different Vitest runner via plugins, ensure it is ${VITEST_RUNNER} 10.1.0 or newer and matches @stryker-mutator/core.` : ""}`,
        core.version,
      );
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(reportFile, "utf8"));
    } catch (error) {
      return fail(
        "engine_failed",
        `Cannot read the Stryker report: ${(error as Error).message}`,
        core.version,
      );
    }
    const parsed = Report.safeParse(raw);
    if (!parsed.success) {
      return fail(
        "engine_failed",
        `Unrecognized Stryker report: ${z.prettifyError(parsed.error)}`,
        core.version,
      );
    }
    report = parsed.data;
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    removeScratch(scratch, failure);
  }

  const testNames = new Map(
    Object.entries(report.testFiles ?? {}).flatMap(([file, { tests }]) =>
      tests.map((test) => [test.id, file ? `${file} › ${test.name}` : test.name] as const),
    ),
  );
  const mutants: Mutant[] = [];
  const unreported = new Map(rangesByPath);
  let untested = 0;
  for (const [reportPath, { source, mutants: results }] of Object.entries(report.files)) {
    const absolute = resolve(cwd, reportPath);
    const ranges = rangesByPath.get(absolute);
    if (!ranges) continue;
    unreported.delete(absolute);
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
  const skipped = [...unreported].map(([absolute, ranges]) => ({
    file: relative(root, absolute).split(sep).join("/"),
    lines: ranges.flatMap(({ start, end }) =>
      Array.from({ length: end - start + 1 }, (_, i) => start + i),
    ),
    reason: "stryker_no_mutants",
  }));
  return { version: core.version, counts, mutants, skipped, error: null };
}

function removeScratch(scratch: string, failure: unknown): void {
  try {
    rmSync(scratch, { recursive: true, force: true });
  } catch (error) {
    if (failure instanceof BudgetExceeded) {
      throw new BudgetExceeded(`${failure.message} Cleanup failed: ${(error as Error).message}`);
    }
    throw error;
  }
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
