import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { BudgetExceeded, type RunBudget, spawnWithBudget } from "../budget.js";
import { resolveTestScript } from "./script.js";
import type { CensusRequest, CensusRun } from "./types.js";

const mochaCase = z.object({
  file: z.string(),
  name: z.string(),
  identity: z.string(),
  status: z.enum(["passed", "failed", "skipped"]),
  assertions: z.null(),
  line: z.null(),
});
const mochaReport = z.object({
  tests: z.array(mochaCase),
  controls: z.array(mochaCase),
  focused: z.array(
    z.object({ file: z.string(), name: z.string(), identity: z.string(), line: z.null() }),
  ),
  loaded: z.array(z.string()),
  mutationSafe: z.boolean(),
  state: z.enum(["ok", "failed", "unverified"]),
  reason: z.string().nullable(),
});

function inside(root: string, file: string): boolean {
  const local = relative(root, file);
  return local === "" || (local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local));
}

function present(file: string): boolean {
  return lstatSync(file, { throwIfNoEntry: false }) !== undefined;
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

const STATIC_CONFIG = /\.(?:jsonc?|ya?ml)$/;
const CONFIGS = ["cjs", "js", "yaml", "yml", "jsonc", "json"].map((ext) => `.mocharc.${ext}`);
const selectionReport = z.union([
  z.object({ reason: z.string() }),
  z.object({
    files: z.array(z.string()),
    options: z.record(z.string(), z.unknown()),
    exit: z.boolean(),
  }),
]);

function staticConfig(root: string, file: string): void {
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    throw new Error("The Mocha configuration file could not be resolved");
  }
  if (!inside(root, real) || !lstatSync(real).isFile())
    throw new Error("Mocha configuration outside the repository cannot be verified");
}

function configArgs(root: string, cwd: string, args: string[]): boolean {
  let explicit = false;
  for (let index = 0; index < args.length; index++) {
    const [flag = "", inline] = (args[index] as string).split(/=(.*)/s);
    if (/^--(?:no-)?package$/.test(flag) || flag === "--no-config") {
      throw new Error(`The Mocha test script passes \`${flag}\`, which Sniff does not model`);
    }
    if (flag !== "--config") continue;
    const value = inline ?? args[++index];
    if (!value || !STATIC_CONFIG.test(value)) {
      throw new Error("Mocha --config must name a JSON or YAML file to be verified");
    }
    staticConfig(root, resolve(cwd, value));
    explicit = true;
  }
  return explicit;
}

function configFiles(
  root: string,
  cwd: string,
  explicit: boolean,
  budget?: RunBudget,
  originRoot?: string,
): boolean {
  let found = explicit;
  for (let dir = cwd; ; dir = dirname(dir)) {
    budget?.check();
    if (present(join(dir, "mocha.opts"))) throw new Error("Mocha configuration cannot be verified");
    if (!found) {
      if (present(join(dir, ".mocharc.mjs")))
        throw new Error("JavaScript Mocha configuration cannot be verified");
      const name = CONFIGS.find((candidate) => present(join(dir, candidate)));
      if (name) {
        if (!STATIC_CONFIG.test(name))
          throw new Error("JavaScript Mocha configuration cannot be verified");
        if (!inside(root, dir))
          throw new Error("Mocha configuration outside the repository cannot be verified");
        staticConfig(root, join(dir, name));
        found = true;
      }
    }
    if (dir === dirname(dir)) break;
  }
  if (found || !originRoot) return found;
  for (let dir = dirname(realpathSync(originRoot)); ; dir = dirname(dir)) {
    budget?.check();
    if (
      [...CONFIGS, ".mocharc.mjs"].some((name) => present(join(dir, name))) ||
      present(join(dir, "mocha.opts"))
    )
      throw new Error("Mocha configuration cannot be verified");
    if (dir === dirname(dir)) break;
  }
  return found;
}

function selection(request: CensusRequest) {
  const { budget, originRoot } = request;
  budget?.check();
  const root = realpathSync(request.root);
  const cwd = realpathSync(request.cwd);
  if (!inside(root, cwd)) throw new Error("Mocha project directory is outside the repository");
  if (process.env.MOCHA_OPTIONS?.trim())
    throw new Error("Mocha environment options cannot be verified");

  const manifestPath = join(cwd, "package.json");
  const manifest = z
    .object({
      mocha: z.unknown().optional(),
      scripts: z.record(z.string(), z.unknown()).optional(),
    })
    .parse(JSON.parse(readFileSync(manifestPath, "utf8")));
  const script = resolveTestScript(manifest.scripts, request.equivalence, cwd);
  if (
    !(script && "witness" in script && script.witness) &&
    (manifest.scripts?.pretest !== undefined || manifest.scripts?.posttest !== undefined)
  ) {
    throw new Error("Mocha pretest or posttest scripts cannot be verified");
  }
  if (!script) throw new Error("The project has no Mocha test script");
  if ("reason" in script) throw new Error(script.reason);
  if (script.runner !== "mocha")
    throw new Error(`The test script runs ${script.runner}, not mocha.`);
  const args = script.args ?? [];
  const configured = configFiles(root, cwd, configArgs(root, cwd, args), budget, originRoot);
  let dependencyDir = cwd;
  while (!existsSync(join(dependencyDir, "node_modules", "mocha", "package.json"))) {
    if (dependencyDir === root || !inside(root, dependencyDir)) {
      throw new Error("The Mocha dependency is not installed in the repository");
    }
    dependencyDir = dirname(dependencyDir);
  }
  const require = createRequire(manifestPath);
  const metadataPath = require.resolve("mocha/package.json");
  const metadata = z
    .object({ version: z.string() })
    .parse(JSON.parse(readFileSync(metadataPath, "utf8")));
  if (!/^1[01]\./.test(metadata.version))
    throw new Error("Unsupported Mocha version; Mocha 10 or 11 is required");
  const runner = require.resolve("mocha");
  const directory = mkdtempSync(join(tmpdir(), "sniff-mocha-select-"));
  let expired: BudgetExceeded | undefined;
  try {
    const output = join(directory, "selection.json");
    const result = spawnWithBudget(
      process.execPath,
      [driverPath()],
      {
        cwd,
        env: {
          ...process.env,
          SNIFF_MOCHA_CENSUS: JSON.stringify({
            mode: "select",
            runner,
            mochaDir: dirname(metadataPath),
            args,
            witness: script.witness === true,
            output,
          }),
        },
        encoding: "utf8",
        timeout: 60_000,
        maxBuffer: 16 * 1024 * 1024,
        killSignal: "SIGKILL",
      },
      budget,
    );
    if (result.error || result.status !== 0 || !existsSync(output)) {
      throw new Error("Mocha could not resolve its test selection");
    }
    const report = selectionReport.parse(JSON.parse(readFileSync(output, "utf8")));
    if ("reason" in report)
      throw new Error(`The Mocha configuration ${report.reason}, which Sniff cannot verify`);
    const files = report.files.map((file) => {
      if (
        !isAbsolute(file) ||
        !inside(root, file) ||
        !lstatSync(file, { throwIfNoEntry: false })?.isFile() ||
        realpathSync(file) !== file
      )
        throw new Error("Mocha test files must be regular files inside the snapshot");
      return file;
    });
    if (!files.length) throw new Error("Mocha did not discover any test files");
    if (new Set(files).size !== files.length)
      throw new Error("Mocha selected a test file more than once");
    const plain = !args.length && !configured && manifest.mocha === undefined;
    return {
      root,
      files,
      runner,
      options: report.options,
      exit: report.exit,
      plain,
    };
  } catch (error) {
    if (error instanceof BudgetExceeded) expired = error;
    throw error;
  } finally {
    removeScratch(directory, expired);
  }
}

function driverPath(): string {
  return fileURLToPath(new URL("../../census/mocha-driver.cjs", import.meta.url));
}

export function discoverMochaFiles(request: CensusRequest): string[] {
  const { root, files } = selection(request);
  const selected = new Set(files);
  return request.files.filter((file) => {
    const absolute = join(root, file);
    if (!inside(root, absolute) || realpathSync(absolute) !== absolute) {
      throw new Error("Affected files must resolve to their snapshot paths");
    }
    return selected.has(absolute);
  });
}

export function listMochaFiles(request: CensusRequest): string[] {
  const { root, files } = selection(request);
  return files.map((file) => relative(root, file).split(sep).join("/"));
}

export function verifyMochaMutationSelection(
  request: CensusRequest,
  { checkNested = true }: { checkNested?: boolean } = {},
): string[] {
  const { root, files, plain } = selection(request);
  if (!plain) {
    throw new Error("Stryker mutation selection is verified only for Mocha's default discovery");
  }
  const require = createRequire(join(request.cwd, "package.json"));
  for (const name of ["@stryker-mutator/core", "@stryker-mutator/mocha-runner"]) {
    let metadata: string;
    try {
      metadata = require.resolve(`${name}/package.json`);
    } catch {
      continue;
    }
    const version = z
      .object({ version: z.string() })
      .parse(JSON.parse(readFileSync(metadata, "utf8")));
    if (version.version !== "10.1.1") {
      throw new Error("Unsupported Stryker or Mocha runner version for verified selection");
    }
  }
  const configNames = ["stryker.conf", ".stryker.conf", "stryker.config", ".stryker.config"];
  if (
    configNames.some((name) =>
      ["json", "js", "mjs", "cjs"].some((extension) =>
        present(join(request.cwd, `${name}.${extension}`)),
      ),
    ) ||
    present(join(request.cwd, "test", "mocha.opts"))
  ) {
    throw new Error("Stryker or Mocha options cannot be verified");
  }
  if (files.some((file) => !file.endsWith(".js"))) {
    throw new Error("Mocha and Stryker select different test extensions");
  }
  const selected = files.map((file) => relative(root, file).split(sep).join("/"));
  if (!checkNested) return selected;
  const visit = (dir: string) => {
    request.budget?.check();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const file = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error("Stryker test selection contains a symlink");
      }
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && entry.name.endsWith(".js")) {
        throw new Error("Mocha and Stryker select different test files");
      }
    }
  };
  for (const entry of readdirSync(join(request.cwd, "test"), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isSymbolicLink()) throw new Error("Stryker test selection contains a symlink");
    if (entry.isDirectory()) visit(join(request.cwd, "test", entry.name));
  }
  return selected;
}

export function runMochaCensus(request: CensusRequest): CensusRun & { mutationSafe: boolean } {
  const unverified = (reason: string): CensusRun & { mutationSafe: boolean } => ({
    tests: [],
    focused: [],
    mutationSafe: false,
    state: "unverified",
    reason,
  });
  let directory: string | undefined;
  let expired: BudgetExceeded | undefined;
  let selected: ReturnType<typeof selection>;
  try {
    selected = selection(request);
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return unverified((error as Error).message);
  }
  try {
    const wanted = new Map(
      request.files.map((file) => {
        if (!file || file.includes("\\") || isAbsolute(file) || file.split("/").includes("..")) {
          throw new Error("Mocha test paths must be repository-relative");
        }
        return [join(selected.root, file), file];
      }),
    );
    if (
      wanted.size !== request.files.length ||
      [...wanted.keys()].some((file) => !selected.files.includes(file))
    ) {
      return unverified("Affected files are not uniquely selected by Mocha");
    }
    const controls = new Map(
      (request.controls ?? []).map((file) => [join(selected.root, file), file] as const),
    );
    directory = mkdtempSync(join(tmpdir(), "sniff-mocha-census-"));
    const output = join(directory, "census.json");
    const result = spawnWithBudget(
      process.execPath,
      [driverPath()],
      {
        cwd: request.cwd,
        env: {
          ...process.env,
          SNIFF_MOCHA_CENSUS: JSON.stringify({
            runner: selected.runner,
            files: controls.size ? [] : selected.files,
            options: selected.options,
            exit: selected.exit,
            wanted: [...wanted.keys()],
            controls: [...controls.keys()],
            output,
          }),
        },
        encoding: "utf8",
        timeout: 120_000,
        maxBuffer: 16 * 1024 * 1024,
        killSignal: "SIGKILL",
      },
      request.budget,
    );
    if (result.error || result.status !== 0 || !existsSync(output)) {
      return unverified("Mocha census did not complete");
    }
    const report = mochaReport.safeParse(JSON.parse(readFileSync(output, "utf8")));
    if (!report.success) return unverified("Mocha returned invalid census evidence");
    const allFiles = new Set(selected.files);
    if (
      report.data.tests.some((test) => !wanted.has(test.file)) ||
      report.data.controls.some((test) => !controls.has(test.file)) ||
      report.data.focused.some((focus) => !allFiles.has(focus.file))
    ) {
      return unverified("Mocha returned invalid file evidence");
    }
    const { loaded, ...run } = report.data;
    // `loaded` lists the paths in Mocha's successful load batch; a cached module still counts once.
    if (
      run.state !== "unverified" &&
      !controls.size &&
      (loaded.length !== selected.files.length ||
        selected.files.some((file) => loaded.filter((item) => item === file).length !== 1))
    ) {
      return unverified("Mocha did not confirm loading every selected file exactly once");
    }
    return {
      ...run,
      tests: report.data.tests.map((test) => ({ ...test, file: wanted.get(test.file) as string })),
      controls: report.data.controls.map((test) => ({
        ...test,
        file: controls.get(test.file) as string,
      })),
      focused: report.data.focused.map((focus) => ({
        ...focus,
        file: relative(selected.root, focus.file).split(sep).join("/"),
      })),
    };
  } catch (error) {
    if (error instanceof BudgetExceeded) {
      expired = error;
      throw error;
    }
    return unverified("Mocha runner, selection, or census evidence could not be verified");
  } finally {
    if (directory) removeScratch(directory, expired);
  }
}
