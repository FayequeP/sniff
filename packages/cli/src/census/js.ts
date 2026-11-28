import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { safeJestTransform } from "./jest-transform.js";
import { assertionEvidence, matchAssertionEvidence } from "./js-attribution.js";
import type { CensusRequest, CensusRun } from "./types.js";

const helper = (name: string) => fileURLToPath(new URL(`../../census/${name}`, import.meta.url));
const nonnegative = z.number().int().nonnegative().safe();
const location = z.object({ line: z.number().int().positive() }).nullable().optional();
const vitestReport = z.object({
  suiteAssertionFailed: z.boolean(),
  tests: z.array(
    z.object({
      file: z.string(),
      name: z.string(),
      identity: z.string(),
      status: z.enum(["passed", "failed", "skipped", "todo"]),
      assertions: nonnegative.nullable(),
      line: z.number().int().positive().nullable(),
      fileUnobservable: z.boolean(),
      nativeAssertionDuringTest: z.boolean().optional(),
      unattributedNativeAssertion: z.boolean().optional(),
    }),
  ),
  focused: z.array(
    z.object({
      file: z.string(),
      name: z.string().nullable(),
      identity: z.string(),
      line: z.number().int().positive().nullable(),
    }),
  ),
});
const jestReport = z.object({
  success: z.boolean(),
  wasInterrupted: z.boolean(),
  numRuntimeErrorTestSuites: nonnegative,
  testResults: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      message: z.string().optional(),
      assertionResults: z.array(
        z.object({
          ancestorTitles: z.array(z.string()),
          title: z.string(),
          fullName: z.string(),
          status: z.enum(["passed", "failed", "pending", "todo"]),
          numPassingAsserts: nonnegative.optional(),
          location,
        }),
      ),
    }),
  ),
});
const jestObservation = z.object({
  file: z.string(),
  hasFocusedTests: z.boolean(),
  focused: z.array(z.object({ name: z.string(), identity: z.string() })),
  cases: z.array(z.object({ identity: z.string(), failing: z.boolean() })),
  concurrent: z.boolean(),
  beforeAll: z.boolean(),
  hookFailed: z.boolean(),
  hookAssertionFailures: z.array(z.string()),
  suiteAssertionFailed: z.boolean(),
  afterAllAssertionFailed: z.boolean(),
  nativeAssertion: z.boolean(),
  nativeAssertionTests: z.array(z.string()),
  nativeInstrumentation: z.boolean(),
});
const jestConfig = z.object({
  version: z.string(),
  configs: z.array(
    z.object({
      testEnvironment: z.string(),
      testRunner: z.string(),
      runner: z.string(),
      cacheDirectory: z.string(),
      setupFiles: z.unknown().optional(),
      setupFilesAfterEnv: z.array(z.string()),
      moduleNameMapper: z.unknown().optional(),
      transform: z.unknown().optional(),
      globals: z.unknown().optional(),
      resolver: z.string().nullable().optional(),
    }),
  ),
  globalConfig: z.object({
    testNamePattern: z.unknown().optional(),
    shard: z.unknown().optional(),
    onlyChanged: z.unknown().optional(),
    onlyFailures: z.unknown().optional(),
    testResultsProcessor: z.unknown().optional(),
  }),
});

function unverified(reason: string): CensusRun {
  return { tests: [], focused: [], state: "unverified", reason };
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) {
  return spawnSync(process.execPath, [command, ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
    killSignal: "SIGKILL",
  });
}

function within(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  );
}

function sourceUnchanged(file: string, source: string): boolean {
  try {
    return readFileSync(file, "utf8") === source;
  } catch {
    return false;
  }
}

function canonicalWriteTarget(target: string): string | null {
  const missing: string[] = [];
  let current = target;
  for (;;) {
    try {
      return path.resolve(realpathSync(current), ...missing);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return null;
      try {
        lstatSync(current);
        return null;
      } catch (statError) {
        if ((statError as NodeJS.ErrnoException).code !== "ENOENT") return null;
      }
      const parent = path.dirname(current);
      if (parent === current) return null;
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

function sourceEvidence(file: string, cwd: string) {
  const fallback = assertionEvidence(file, cwd);
  let writes: string[] | null = fallback?.sourceWrites === null ? null : [];
  for (const target of fallback?.sourceWrites ?? []) {
    const resolved = canonicalWriteTarget(target);
    if (!resolved) {
      writes = null;
      break;
    }
    writes?.push(resolved);
  }
  return { fallback, writes, realFile: realpathSync(file), source: readFileSync(file, "utf8") };
}

function mayWriteSource(
  evidence: ReturnType<typeof sourceEvidence> | undefined,
  file: string,
): boolean {
  return Boolean(evidence && (evidence.writes === null || evidence.writes.includes(file)));
}

function runVitest(cwd: string, files: Map<string, string>, directory: string): CensusRun {
  const require = createRequire(path.join(cwd, "package.json"));
  const pkgPath = require.resolve("vitest/package.json");
  const pkg = z.object({ version: z.string() }).parse(readJson(pkgPath));
  if (!/^5\./.test(pkg.version))
    return unverified("Unsupported Vitest major version; Vitest 5 is required");
  const output = path.join(directory, "vitest.json");
  const driver = helper("vitest-driver.mjs");
  const setup = helper("vitest-setup.mjs");
  if (!existsSync(driver) || !existsSync(setup))
    return unverified("Vitest census helpers are missing");
  const evidence = new Map([...files.keys()].map((file) => [file, sourceEvidence(file, cwd)]));
  const result = run(driver, [], cwd, {
    ...process.env,
    SNIFF_CENSUS_INPUT: JSON.stringify({
      runner: require.resolve("vitest/node"),
      files: [...files.keys()],
      output,
    }),
    SNIFF_CENSUS_VITEST_API: path.join(path.dirname(pkgPath), "dist/index.js"),
  });
  if (result.error || result.status !== 0 || !existsSync(output)) {
    return unverified("Vitest could not complete census collection");
  }
  const raw = readJson(output);
  const parsed = vitestReport.safeParse(raw);
  if (!parsed.success) {
    const message = z.object({ error: z.string() }).safeParse(raw);
    const known = new Set([
      "A Vitest suite or hook failed",
      "Incomplete Vitest task tree",
      "Unexpected Vitest task",
      "Vitest did not finish a collected test",
      "A Vitest test hook failed",
      "Vitest focus collection failed",
      "Incomplete Vitest focus collection",
      "Vitest selection or setup configuration cannot be observed safely",
      "Vitest could not uniquely select every requested test file",
      "Vitest reported an unhandled error",
      "Vitest returned incomplete file or focus evidence",
      "Vitest focus collection was incomplete",
      "Vitest did not identify the focused task",
      "Vitest caches could not be isolated",
    ]);
    return unverified(
      message.success && known.has(message.data.error)
        ? message.data.error
        : "Vitest returned incomplete census evidence",
    );
  }
  if (
    parsed.data.tests.some((test) => !files.has(test.file)) ||
    parsed.data.focused.some((item) => !files.has(item.file))
  ) {
    return unverified("Vitest returned invalid file or assertion evidence");
  }
  const tests: CensusRun["tests"] = [];
  for (const file of files.keys()) {
    const fileTests = parsed.data.tests.filter((test) => test.file === file);
    const source = evidence.get(file);
    const realFile = source?.realFile ?? file;
    const masks = matchAssertionEvidence(
      source?.fallback ?? null,
      fileTests.map((test) => ({
        identity: test.identity,
        status: test.status,
        unsupported:
          test.nativeAssertionDuringTest || (test.status === "passed" && test.assertions === null),
      })),
      "vitest",
    );
    const runtimeOwners = new Set(
      fileTests
        .filter(
          (test) =>
            test.nativeAssertionDuringTest ||
            (test.status === "passed" && test.assertions === null),
        )
        .map((test) => test.identity),
    );
    const unobservable =
      fileTests.some((test) => test.fileUnobservable) ||
      !source ||
      !sourceUnchanged(file, source.source) ||
      mayWriteSource(source, realFile) ||
      (fileTests.some((test) => test.unattributedNativeAssertion) &&
        !source?.fallback?.collectionUnsupported) ||
      [...evidence.entries()].some(
        ([other, item]) =>
          other !== file &&
          (item.fallback?.crossFileSafe === false || mayWriteSource(item, realFile)),
      );
    for (const [index, test] of fileTests.entries()) {
      tests.push({
        file: files.get(file) as string,
        name: test.name,
        identity: test.identity,
        status: test.status,
        assertions:
          unobservable ||
          masks.owners.has(index) ||
          masks.unreliable.has(index) ||
          runtimeOwners.has(test.identity) ||
          test.status !== "passed"
            ? null
            : test.assertions,
        line: test.line,
      });
    }
  }
  const focused = parsed.data.focused.map((item) => ({
    ...item,
    file: files.get(item.file) as string,
  }));
  const failed = parsed.data.suiteAssertionFailed || tests.some((test) => test.status === "failed");
  return {
    tests,
    focused,
    state: failed ? "failed" : "ok",
    reason: failed ? "Vitest tests failed" : null,
  };
}

function runJest(cwd: string, files: Map<string, string>, directory: string): CensusRun {
  const require = createRequire(path.join(cwd, "package.json"));
  const binary = require.resolve("jest/bin/jest");
  const jestRequire = createRequire(binary);
  let standardEnvironment: string | undefined;
  try {
    standardEnvironment = jestRequire.resolve("jest-environment-node");
  } catch {}
  const evidence = new Map([...files.keys()].map((file) => [file, sourceEvidence(file, cwd)]));
  const cacheDirectory = path.join(directory, "jest-cache");
  const cacheOptions = ["--no-cache", `--cacheDirectory=${cacheDirectory}`];
  const configResult = run(binary, ["--showConfig", "--runInBand", ...cacheOptions], cwd);
  if (configResult.error || configResult.status !== 0)
    return unverified("Jest configuration could not be loaded");
  const config = jestConfig.safeParse(JSON.parse(configResult.stdout) as unknown);
  if (!config.success || config.data.configs.length !== 1)
    return unverified("Jest project configuration is unsupported");
  if (!/^(?:29|30)\./.test(config.data.version))
    return unverified("Unsupported Jest major version; Jest 29 or 30 is required");
  const project = config.data.configs[0];
  if (
    !project?.testRunner.replaceAll("\\", "/").includes("/jest-circus/") ||
    !project.runner.replaceAll("\\", "/").includes("/jest-runner/") ||
    path.resolve(project.cacheDirectory) !== cacheDirectory ||
    Object.values(config.data.globalConfig).some(Boolean)
  ) {
    return unverified("Jest runner or selection configuration cannot be observed safely");
  }
  const transformSafe = (file: string) =>
    safeJestTransform({
      cwd,
      file,
      transform: project.transform,
      globals: project.globals,
      jestBinary: binary,
    });
  const initialTransforms = new Map([...files.keys()].map((file) => [file, transformSafe(file)]));
  let assertionCountsSupported = false;
  try {
    const circusRequire = createRequire(project.testRunner);
    const circus = z
      .object({ version: z.string() })
      .parse(readJson(circusRequire.resolve("jest-circus/package.json")));
    const version = /^(\d+)\.(\d+)\.(\d+)(?:$|[+-])/.exec(circus.version);
    if (version) {
      const major = Number(version[1]);
      const minor = Number(version[2]);
      const patch = Number(version[3]);
      assertionCountsSupported =
        major === 30 || (major === 29 && (minor > 4 || (minor === 4 && patch >= 1)));
    }
  } catch {}
  const environment = helper("jest-environment.cjs");
  const setup = helper("jest-setup.cjs");
  const resolver = helper("jest-resolver.cjs");
  if (!existsSync(environment) || !existsSync(setup) || !existsSync(resolver))
    return unverified("Jest census helper is missing");
  const output = path.join(directory, "jest.json");
  const result = run(
    binary,
    [
      "--runInBand",
      ...cacheOptions,
      "--runTestsByPath",
      "--testLocationInResults",
      "--bail=0",
      "--json",
      `--outputFile=${output}`,
      `--env=${environment}`,
      ...(!project.resolver ? [`--resolver=${resolver}`] : []),
      ...[setup, ...project.setupFilesAfterEnv].map((file) => `--setupFilesAfterEnv=${file}`),
      "--",
      ...files.keys(),
    ],
    cwd,
    {
      ...process.env,
      SNIFF_CENSUS_ENVIRONMENT: project.testEnvironment,
      SNIFF_CENSUS_OUTPUT: directory,
      SNIFF_CENSUS_ACTIVE_FILE: undefined,
    },
  );
  if (result.error || !existsSync(output))
    return unverified("Jest could not complete census collection");
  const report = jestReport.safeParse(readJson(output));
  if (!report.success || report.data.wasInterrupted) {
    return unverified("Jest returned incomplete or invalid test results");
  }
  if (
    report.data.testResults.length !== files.size ||
    new Set(report.data.testResults.map((file) => file.name)).size !== files.size ||
    report.data.testResults.some((file) => !files.has(file.name))
  ) {
    return unverified("Jest did not report exactly the requested test files");
  }
  const tests: CensusRun["tests"] = [];
  const focused: CensusRun["focused"] = [];
  let emptyFiles = 0;
  let afterAllFailures = 0;
  let suiteAssertionFailed = false;
  for (const file of report.data.testResults) {
    const key = createHash("sha256").update(file.name).digest("hex");
    const observationPath = path.join(directory, `${key}.json`);
    if (!existsSync(observationPath))
      return unverified("Jest Circus focus instrumentation did not run");
    const observation = jestObservation.safeParse(readJson(observationPath));
    if (
      !observation.success ||
      observation.data.file !== file.name ||
      observation.data.hasFocusedTests !== observation.data.focused.length > 0
    ) {
      return unverified("Jest Circus focus evidence was incomplete");
    }
    if (observation.data.hookFailed) return unverified("A Jest test hook failed");
    if (
      observation.data.cases.length !== file.assertionResults.length ||
      file.assertionResults.some(
        (test, index) =>
          observation.data.cases[index]?.identity !==
          JSON.stringify([...test.ancestorTitles, test.title]),
      )
    ) {
      return unverified("Jest Circus case evidence was incomplete");
    }
    if (observation.data.afterAllAssertionFailed) afterAllFailures++;
    suiteAssertionFailed ||= observation.data.suiteAssertionFailed;
    if (
      observation.data.hookAssertionFailures.some(
        (name) =>
          !file.assertionResults.some((test) => test.fullName === name && test.status === "failed"),
      )
    ) {
      return unverified("Jest hook assertion failure evidence was incomplete");
    }
    const repoFile = files.get(file.name) as string;
    const fileEvidence = evidence.get(file.name);
    if (!fileEvidence) return unverified("Jest source attribution evidence was incomplete");
    const { fallback } = fileEvidence;
    const otherSourcesSafe = [...evidence.entries()].every(
      ([name, item]) =>
        name === file.name ||
        (item.fallback?.crossFileSafe !== false &&
          !mayWriteSource(item, fileEvidence.realFile) &&
          initialTransforms.get(name) &&
          transformSafe(name) &&
          sourceUnchanged(name, item.source)),
    );
    const attributable =
      otherSourcesSafe &&
      Array.isArray(project.setupFiles) &&
      project.setupFiles.length === 0 &&
      project.setupFilesAfterEnv.length === 0 &&
      Array.isArray(project.moduleNameMapper) &&
      project.moduleNameMapper.length === 0 &&
      initialTransforms.get(file.name) &&
      transformSafe(file.name) &&
      sourceUnchanged(file.name, fileEvidence.source) &&
      !mayWriteSource(fileEvidence, fileEvidence.realFile) &&
      standardEnvironment !== undefined &&
      project.testEnvironment === standardEnvironment &&
      (!observation.data.nativeAssertion || fallback?.collectionUnsupported === true) &&
      !observation.data.concurrent &&
      !project.resolver &&
      !existsSync(path.join(directory, "unsupported-all")) &&
      !existsSync(path.join(directory, `unsupported-${key}`));
    const masks = matchAssertionEvidence(
      fallback,
      file.assertionResults.map((test) => ({
        identity: JSON.stringify([...test.ancestorTitles, test.title]),
        status: test.status === "pending" ? "skipped" : test.status,
        unsupported:
          observation.data.nativeAssertionTests.includes(
            JSON.stringify([...test.ancestorTitles, test.title]),
          ) ||
          (test.status === "passed" && test.numPassingAsserts === undefined),
      })),
      "jest",
    );
    for (const item of observation.data.focused)
      focused.push({ file: repoFile, ...item, line: null });
    for (const [index, test] of file.assertionResults.entries()) {
      const expectedFailure = observation.data.cases[index]?.failing;
      const status =
        test.status === "pending" || (test.status === "passed" && expectedFailure)
          ? "skipped"
          : test.status;
      tests.push({
        file: repoFile,
        name: test.fullName,
        identity: JSON.stringify([...test.ancestorTitles, test.title]),
        status,
        assertions:
          assertionCountsSupported &&
          observation.data.nativeInstrumentation &&
          attributable &&
          !masks.owners.has(index) &&
          !masks.unreliable.has(index) &&
          !observation.data.nativeAssertionTests.includes(
            JSON.stringify([...test.ancestorTitles, test.title]),
          ) &&
          !observation.data.concurrent &&
          !observation.data.hookAssertionFailures.includes(test.fullName) &&
          !project.resolver &&
          !existsSync(path.join(directory, "unsupported-all")) &&
          !existsSync(path.join(directory, `unsupported-${key}`)) &&
          status === "passed"
            ? (test.numPassingAsserts ?? null)
            : null,
        line: test.location?.line ?? null,
      });
    }
    if (
      file.status === "failed" &&
      !file.assertionResults.some((test) => test.status === "failed")
    ) {
      if (observation.data.afterAllAssertionFailed) {
        continue;
      }
      if (
        file.assertionResults.length === 0 &&
        file.message?.includes("Your test suite must contain at least one test.") &&
        !observation.data.hasFocusedTests
      ) {
        emptyFiles++;
      } else {
        return unverified("A Jest suite failed without a test failure");
      }
    }
  }
  if (report.data.numRuntimeErrorTestSuites !== emptyFiles + afterAllFailures)
    return unverified("A Jest suite failed during collection");
  const failed = suiteAssertionFailed || tests.some((test) => test.status === "failed");
  if ((result.status !== 0 || !report.data.success) && !failed && !emptyFiles)
    return unverified("Jest did not finish successfully");
  if (result.status === 0 && failed)
    return unverified("Jest returned inconsistent failure evidence");
  return {
    tests,
    focused,
    state: failed ? "failed" : "ok",
    reason: failed ? "Jest tests failed" : null,
  };
}

export function runJsCensus(request: CensusRequest & { runner: "vitest" | "jest" }): CensusRun {
  let directory: string | undefined;
  try {
    const root = realpathSync(request.root);
    const cwd = realpathSync(request.cwd);
    if (!within(root, cwd) || !statSync(cwd).isDirectory())
      return unverified("Project directory is outside the repository");
    const manifestPath = path.join(cwd, "package.json");
    if (existsSync(manifestPath)) {
      const manifest = z
        .object({ scripts: z.object({ test: z.string().optional() }).optional() })
        .parse(readJson(manifestPath));
      const script = manifest.scripts?.test;
      if (
        script !== undefined &&
        !(
          request.runner === "vitest"
            ? /^vitest(?:\s+(?:run|--run))?$/
            : /^jest(?:\s+--runInBand)?$/
        ).test(script.trim())
      ) {
        return unverified("The project test script cannot be preserved safely");
      }
    }
    const files = new Map<string, string>();
    for (const file of request.files) {
      if (
        !file ||
        file.includes("\\") ||
        path.posix.isAbsolute(file) ||
        path.posix.normalize(file) !== file ||
        file === ".." ||
        file.startsWith("../")
      ) {
        return unverified("Test file paths must be repository-relative POSIX paths");
      }
      const absolute = path.resolve(root, file);
      if (
        !within(root, absolute) ||
        !within(root, realpathSync(absolute)) ||
        !statSync(absolute).isFile() ||
        files.has(absolute)
      ) {
        return unverified("Test files must be unique existing files inside the repository");
      }
      files.set(absolute, file);
    }
    if (!files.size) return { tests: [], focused: [], state: "ok", reason: null };
    directory = mkdtempSync(path.join(tmpdir(), "sniff-js-census-"));
    return request.runner === "vitest"
      ? runVitest(cwd, files, directory)
      : runJest(cwd, files, directory);
  } catch {
    return unverified("Runner, configuration, files, or census evidence could not be accessed");
  } finally {
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
}
