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
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { BudgetExceeded, type RunBudget, spawnWithBudget } from "../budget.js";
import { launchEnvironment } from "./environment.js";
import { isPlainScript, resolveTestScript } from "./script.js";
import type { CensusRequest, CensusRun } from "./types.js";

const mochaReport = z.object({
  tests: z.array(
    z.object({
      file: z.string(),
      name: z.string(),
      identity: z.string(),
      status: z.enum(["passed", "failed", "skipped"]),
      assertions: z.null(),
      line: z.null(),
    }),
  ),
  focused: z.array(
    z.object({ file: z.string(), name: z.string(), identity: z.string(), line: z.null() }),
  ),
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

function selection(root: string, cwd: string, budget?: RunBudget, originRoot?: string) {
  budget?.check();
  root = realpathSync(root);
  cwd = realpathSync(cwd);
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
  if (manifest.mocha !== undefined) {
    throw new Error("Mocha configuration in package.json cannot be verified");
  }
  if (manifest.scripts?.pretest !== undefined || manifest.scripts?.posttest !== undefined) {
    throw new Error("Mocha pretest or posttest scripts cannot be verified");
  }
  const script = resolveTestScript(manifest.scripts);
  if (!script) throw new Error("The project has no Mocha test script");
  if ("reason" in script) throw new Error(script.reason);
  if (script.runner !== "mocha")
    throw new Error(`The test script runs ${script.runner}, not mocha.`);
  if (!isPlainScript(script)) {
    throw new Error(
      "The Mocha test script selects files or options Sniff's Mocha census does not model",
    );
  }
  const env = launchEnvironment(root, cwd, script);
  for (const start of [cwd, ...(originRoot ? [dirname(realpathSync(originRoot))] : [])]) {
    for (let dir = start; ; dir = dirname(dir)) {
      budget?.check();
      if (
        ["js", "cjs", "mjs", "json", "jsonc", "yaml", "yml"].some((extension) =>
          present(join(dir, `.mocharc.${extension}`)),
        ) ||
        present(join(dir, "mocha.opts"))
      ) {
        throw new Error("Mocha configuration cannot be verified");
      }
      if (dir === dirname(dir)) break;
    }
  }
  let dependencyDir = cwd;
  while (!existsSync(join(dependencyDir, "node_modules", "mocha", "package.json"))) {
    if (dependencyDir === root || !inside(root, dependencyDir)) {
      throw new Error("The Mocha dependency is not installed in the repository");
    }
    dependencyDir = dirname(dependencyDir);
  }
  const require = createRequire(manifestPath);
  const metadata = z
    .object({ version: z.string() })
    .parse(JSON.parse(readFileSync(require.resolve("mocha/package.json"), "utf8")));
  if (!/^11\./.test(metadata.version))
    throw new Error("Unsupported Mocha version; Mocha 11 is required");
  const testDir = join(cwd, "test");
  if (!lstatSync(testDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("Mocha default test directory could not be verified");
  }
  const files = readdirSync(testDir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith(".") && /\.(?:js|cjs|mjs)$/.test(entry.name))
    .map((entry) => {
      const file = join(testDir, entry.name);
      if (!entry.isFile() || realpathSync(file) !== file)
        throw new Error("Mocha test files must be regular files inside the snapshot");
      return file;
    });
  if (!files.length) throw new Error("Mocha did not discover any test files");
  return { root, files, runner: require.resolve("mocha"), env };
}

export function discoverMochaFiles(request: CensusRequest): string[] {
  const { root, files } = selection(request.root, request.cwd, request.budget, request.originRoot);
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
  const { root, files } = selection(request.root, request.cwd, request.budget, request.originRoot);
  return files.map((file) => relative(root, file).split(sep).join("/"));
}

export function verifyMochaMutationSelection(
  request: CensusRequest,
  { checkNested = true }: { checkNested?: boolean } = {},
): string[] {
  const { root, files } = selection(request.root, request.cwd, request.budget, request.originRoot);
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
  try {
    const selected = selection(request.root, request.cwd, request.budget, request.originRoot);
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
    directory = mkdtempSync(join(tmpdir(), "sniff-mocha-census-"));
    const output = join(directory, "census.json");
    const driver = fileURLToPath(new URL("../../census/mocha-driver.cjs", import.meta.url));
    const result = spawnWithBudget(
      process.execPath,
      [driver],
      {
        cwd: request.cwd,
        env: {
          ...selected.env,
          SNIFF_MOCHA_CENSUS: JSON.stringify({
            runner: selected.runner,
            files: selected.files,
            wanted: [...wanted.keys()],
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
      report.data.focused.some((focus) => !allFiles.has(focus.file))
    ) {
      return unverified("Mocha returned invalid file evidence");
    }
    return {
      ...report.data,
      tests: report.data.tests.map((test) => ({ ...test, file: wanted.get(test.file) as string })),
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
