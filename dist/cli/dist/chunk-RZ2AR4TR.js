import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  createClassifier,
  createTestMatcher,
  isDefaultJsTest,
  isTestRunnerConfig,
  require_picomatch
} from "./chunk-V25L25JO.js";
import {
  matchCensusFacts,
  readCensusModule,
  resolveVitestRunnerIdentities
} from "./chunk-I7JYABWS.js";
import {
  ASSERTION_CONTRACT,
  buildVerdict
} from "./chunk-JK7DG6WK.js";
import {
  rememberSourceTitles
} from "./chunk-3XQEVZTW.js";
import {
  external_exports
} from "./chunk-EBUMQO4B.js";
import {
  jsWeakening,
  scanCensusFacts
} from "./chunk-POALWQFB.js";
import {
  parse,
  parseExpression
} from "./chunk-L7PAYJ54.js";
import {
  GitError,
  computeDiff,
  git
} from "./chunk-XQ6A5YRK.js";
import {
  BudgetExceeded,
  DEFAULT_MAX_MINUTES,
  RunBudget,
  spawnWithBudget
} from "./chunk-GDPUUGRM.js";
import {
  __toESM
} from "./chunk-WX5NAWU6.js";

// ../cli/src/check.ts
import { readFileSync as readFileSync10, statSync as statSync4 } from "node:fs";
import { join as join9, posix as posix3 } from "node:path";

// ../cli/src/census/compare.ts
var identity = (test) => test.identity ?? test.name;
var sameRunner = (a, b) => a.runner === "mocha" || b.runner === "mocha" ? a.runner === b.runner : a.runner && b.runner ? a.runner === b.runner : a.file.endsWith(".py") === b.file.endsWith(".py");
function matchCensus(base, head, files) {
  const renamed = new Map(
    files.flatMap(
      (file) => file.status === "R" && file.oldPath ? [[file.oldPath, file.path]] : []
    )
  );
  const destination = (file) => renamed.get(file) ?? file;
  const old = new Set(base.tests);
  const current = new Set(head.tests);
  const pairs = [];
  const key = (test) => `${test.runner ?? (test.file.endsWith(".py") ? "pytest" : "javascript")}\0${identity(test)}`;
  const occurrences = (tests) => {
    const counts = /* @__PURE__ */ new Map();
    for (const test of tests) counts.set(key(test), (counts.get(key(test)) ?? 0) + 1);
    return counts;
  };
  const baseCounts = occurrences(base.tests);
  const headCounts = occurrences(head.tests);
  const pair = (oldStatus, headStatus, preserveCounts = false) => {
    const sorted = [...old].filter((test) => test.status === oldStatus).sort(
      (a, b) => preserveCounts ? (b.assertions ?? 0) - (a.assertions ?? 0) : (a.assertions ?? 0) - (b.assertions ?? 0)
    );
    for (const before of sorted) {
      const candidates = [...current].filter(
        (test) => test.status === headStatus && identity(test) === identity(before) && sameRunner(test, before) && (test.file === destination(before.file) || baseCounts.get(key(before)) === 1 && headCounts.get(key(test)) === 1) && (!preserveCounts || before.assertions === null || test.assertions === null || test.assertions >= before.assertions)
      );
      candidates.sort((a, b) => {
        const counts = preserveCounts ? (a.assertions ?? 0) - (b.assertions ?? 0) : (b.assertions ?? 0) - (a.assertions ?? 0);
        return (preserveCounts ? Number(a.assertions === null) - Number(b.assertions === null) : 0) || counts || Number(b.file === destination(before.file)) - Number(a.file === destination(before.file));
      });
      const after = candidates[0];
      if (!after) continue;
      old.delete(before);
      current.delete(after);
      pairs.push([before, after]);
    }
  };
  pair("passed", "passed", true);
  pair("passed", "passed");
  pair("skipped", "skipped");
  pair("todo", "todo");
  for (const status of ["skipped", "todo"]) {
    pair("passed", status);
  }
  pair("skipped", "todo");
  pair("todo", "skipped");
  pair("skipped", "passed");
  pair("todo", "passed");
  pair("failed", "failed");
  pair("passed", "failed");
  pair("failed", "passed");
  pair("failed", "skipped");
  pair("failed", "todo");
  pair("skipped", "failed");
  pair("todo", "failed");
  const ambiguousKeys = new Set(
    [...old].filter(
      (before) => [...current].some(
        (after) => identity(before) === identity(after) && sameRunner(before, after) && destination(before.file) !== after.file
      )
    ).map(key)
  );
  const ambiguous = [];
  for (const identity2 of ambiguousKeys) {
    const before = [...old].filter((test) => key(test) === identity2);
    const after = [...current].filter((test) => key(test) === identity2);
    ambiguous.push({ before, after });
    for (const test of before) old.delete(test);
    for (const test of after) current.delete(test);
  }
  return { pairs, old, current, ambiguous, destination };
}
function countWarnings(base, head, matches) {
  const allNullFiles = (tests) => {
    const files = /* @__PURE__ */ new Map();
    for (const test of tests)
      files.set(test.file, (files.get(test.file) ?? true) && test.assertions === null);
    return files;
  };
  const baseAllNull = allNullFiles(base.tests);
  const headAllNull = allNullFiles(head.tests);
  const byFile = /* @__PURE__ */ new Map();
  const warn = (before, after) => {
    const unobservable = (test2) => test2?.assertions === null && (test2.status === "passed" || test2.status === "failed");
    const baseNull = unobservable(before);
    const headNull = unobservable(after);
    if (!baseNull && !headNull) return;
    const test = after ?? before;
    if (!test) return;
    const file = after?.file ?? matches.destination(test.file);
    const warning = byFile.get(file) ?? {
      tests: /* @__PURE__ */ new Set(),
      line: test.line ?? 1,
      baseNull: false,
      headNull: false,
      baseAllNull: false,
      headAllNull: false
    };
    warning.line = Math.min(warning.line, test.line ?? 1);
    if (baseNull && before) {
      warning.tests.add(before.name);
      warning.baseNull = true;
      warning.baseAllNull ||= baseAllNull.get(before.file) === true;
    }
    if (headNull && after) {
      warning.tests.add(after.name);
      warning.headNull = true;
      warning.headAllNull ||= headAllNull.get(after.file) === true;
    }
    byFile.set(file, warning);
  };
  for (const [before, after] of matches.pairs) warn(before, after);
  for (const group of matches.ambiguous) {
    for (const test of group.before) warn(test);
    for (const test of group.after) warn(void 0, test);
  }
  for (const test of matches.old) warn(test);
  for (const test of matches.current) warn(void 0, test);
  return [...byFile].map(([file, warning]) => {
    const side = warning.baseNull && warning.headNull ? "Unobservable assertion counts were observed on the base and head sides." : warning.baseNull ? "Unobservable assertion counts were observed on the base side." : "Unobservable assertion counts were observed on the head side.";
    return {
      rule: "assertion_count_unverified",
      severity: "warning",
      file,
      line: warning.line,
      test: null,
      tests: [...warning.tests],
      detail: [
        `ASSERTION_CONTRACT: ${side}`,
        "The listed executed tests have counts that could not be observed reliably or attributed to a test; unsupported assertion access, uncertain ownership, runner count limitations, or source-integrity barriers may be responsible. Assertion loss cannot be verified from an unobservable count.",
        ...warning.baseAllNull ? [
          "All observed tests in at least one contributing base file have null assertion counts."
        ] : [],
        ...warning.headAllNull ? ["All observed tests in the head file have null assertion counts."] : []
      ].join(" ")
    };
  });
}
function assertionCountWarnings(base, head, files) {
  return countWarnings(base, head, matchCensus(base, head, files)).sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule)
  );
}
function compareCensus(base, head, files, losses = [], matches = matchCensus(base, head, files)) {
  const { old, current, ambiguous, destination } = matches;
  const findings = countWarnings(base, head, matches);
  const finding = (rule, test, detail, file = test.file, severity = "error") => {
    findings.push({ rule, severity, file, line: test.line ?? 1, test: test.name, detail });
  };
  for (const [before, after] of matches.pairs) {
    if (before.status === "passed" && after.status === "passed") {
      const runtimeLoss = before.assertions !== null && before.assertions > 0 && after.assertions !== null && after.assertions < before.assertions;
      const unique = (run2, test) => run2.tests.filter(
        (candidate) => candidate.file === test.file && sameRunner(candidate, test) && identity(candidate) === identity(test)
      ).length === 1;
      const proofMatches = losses.filter((proof) => {
        if (proof.baseFile !== before.file || proof.file !== after.file) return false;
        if (proof.language === "js") {
          if (proof.parameterized) {
            const within2 = (line, registration) => line !== null && registration !== void 0 && line >= registration.startLine && line <= registration.endLine;
            return before.runner !== "pytest" && after.runner !== "pytest" && before.identity !== void 0 && before.identity === after.identity && within2(before.line, proof.baseRegistration) && within2(after.line, proof.registration);
          }
          return before.runner !== "pytest" && after.runner !== "pytest" && before.identity === proof.identity && after.identity === proof.identity;
        }
        if (before.runner !== "pytest" || after.runner !== "pytest") return false;
        const nameMatches = (name) => name === proof.identity || proof.parameterized === true && name.startsWith(`${proof.identity}[`) && name.endsWith("]");
        return nameMatches(before.name) && nameMatches(after.name) && before.name === after.name;
      });
      const staticLoss = proofMatches.length === 1 && unique(base, before) && unique(head, after);
      if (runtimeLoss || staticLoss) {
        const detail = runtimeLoss ? `Executed assertions fell from ${before.assertions} to ${after.assertions}.${staticLoss ? " The test's static assertion loss is corroborated." : " Static assertion loss could not be verified."}` : "The test's static assertion loss was not corroborated by an observable runtime count drop.";
        finding(
          "assertions_removed",
          after,
          detail,
          after.file,
          runtimeLoss && staticLoss ? "error" : "warning"
        );
      }
    }
    if (before.status === "passed" && (after.status === "skipped" || after.status === "todo")) {
      finding(
        after.status === "todo" ? "test_todo" : "test_skipped",
        after,
        `Previously passing test is ${after.status}.`
      );
    }
  }
  for (const { before, after } of ambiguous) {
    const file = after[0]?.file ?? destination(before[0]?.file ?? ".");
    findings.push({
      rule: "census_unverified",
      severity: "warning",
      file,
      line: after[0]?.line ?? 1,
      test: after[0]?.name ?? null,
      detail: "Duplicate test names moved between files, so their identities cannot be paired reliably."
    });
  }
  for (const test of old) {
    finding(
      "test_deleted",
      test,
      "The test was present in the base census but absent at head.",
      destination(test.file)
    );
  }
  for (const test of current) {
    if (test.status === "skipped" || test.status === "todo") {
      finding(
        test.status === "todo" ? "test_todo" : "test_skipped",
        test,
        `New test is ${test.status}.`
      );
    }
  }
  const oldFocused = new Set(base.focused);
  for (const focus of head.focused) {
    const previous = [...oldFocused].find(
      (item) => identity(item) === identity(focus) && sameRunner(item, focus) && destination(item.file) === focus.file
    );
    if (previous) {
      oldFocused.delete(previous);
      continue;
    }
    findings.push({
      rule: "test_focused",
      severity: "error",
      file: focus.file,
      line: focus.line ?? 1,
      test: focus.name,
      detail: "The test runner observed a newly focused test or suite."
    });
  }
  return findings.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule)
  );
}

// ../cli/src/census/index.ts
import { existsSync as existsSync7, mkdtempSync as mkdtempSync6, readdirSync as readdirSync4, readFileSync as readFileSync9, realpathSync as realpathSync6, rmSync as rmSync6 } from "node:fs";
import { createRequire as createRequire5 } from "node:module";
import { tmpdir as tmpdir6 } from "node:os";
import { dirname as dirname5, isAbsolute as isAbsolute5, join as join7, posix as posix2, relative as relative5, sep as sep5 } from "node:path";
import { fileURLToPath as fileURLToPath5 } from "node:url";

// ../cli/src/engines/stryker.ts
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
var CONFIG_FILES = ["stryker.conf", ".stryker.conf", "stryker.config", ".stryker.config"].flatMap(
  (name) => ["json", "js", "mjs", "cjs"].map((ext) => `${name}.${ext}`)
);
var RUNNERS = ["vitest", "jest", "mocha"];
var CORE = "@stryker-mutator/core";
var VITEST_RUNNER = "@stryker-mutator/vitest-runner";
var Position = external_exports.object({ line: external_exports.int().positive(), column: external_exports.int().positive() });
var Report = external_exports.object({
  files: external_exports.record(
    external_exports.string(),
    external_exports.object({
      source: external_exports.string(),
      mutants: external_exports.array(
        external_exports.object({
          mutatorName: external_exports.string(),
          replacement: external_exports.string().optional(),
          status: external_exports.enum([
            "Killed",
            "Survived",
            "NoCoverage",
            "Timeout",
            "CompileError",
            "RuntimeError",
            "Ignored"
          ]),
          location: external_exports.object({ start: Position, end: Position }),
          coveredBy: external_exports.array(external_exports.string()).optional(),
          testsCompleted: external_exports.number().optional()
        })
      )
    })
  ),
  testFiles: external_exports.record(
    external_exports.string(),
    external_exports.object({ tests: external_exports.array(external_exports.object({ id: external_exports.string(), name: external_exports.string() })) })
  ).optional()
});
var PackageJson = external_exports.object({
  dependencies: external_exports.record(external_exports.string(), external_exports.string()).optional(),
  devDependencies: external_exports.record(external_exports.string(), external_exports.string()).optional()
});
function strykerTargetPath(root, cwd, file) {
  const local = relative(cwd, resolve(root, file.path));
  if (local.startsWith("..") || isAbsolute(local) || file.ranges.length === 0) return void 0;
  return local;
}
function runStryker({
  root,
  cwd,
  files,
  concurrency,
  budget,
  quiet
}) {
  budget?.check();
  const counts = { killed: 0, survived: 0, noCoverage: 0, excluded: 0 };
  const fail = (code, message, version = null) => ({
    version,
    counts,
    mutants: [],
    skipped: [],
    error: { code, message }
  });
  const rangesByPath = /* @__PURE__ */ new Map();
  const mutate = [];
  for (const file of files) {
    const local = strykerTargetPath(root, cwd, file);
    if (local === void 0) continue;
    rangesByPath.set(resolve(root, file.path), file.ranges);
    mutate.push(
      local.split(sep).join("/").replace(/[*?[{(]/g, "[$&]")
    );
  }
  if (mutate.length === 0) return { version: null, counts, mutants: [], skipped: [], error: null };
  const configName = CONFIG_FILES.find((name) => existsSync(join(cwd, name)));
  const runner = configName ? void 0 : RUNNERS.find((name) => name in readDependencies(cwd));
  const require2 = createRequire(join(cwd, "package.json"));
  const missing = [CORE, ...runner ? [`@stryker-mutator/${runner}-runner`] : []].filter(
    (name) => !resolves(require2, `${name}/package.json`)
  );
  if (missing.length > 0) {
    return fail(
      "engine_missing",
      `StrykerJS is not installed in this project; install it with: ${installCommand(root, cwd, missing)}${missing.includes(VITEST_RUNNER) ? ". The Vitest runner must be version 10.1.0 or newer and match @stryker-mutator/core." : ""}`
    );
  }
  const corePath = require2.resolve(`${CORE}/package.json`);
  const core = JSON.parse(readFileSync(corePath, "utf8"));
  const scratch = mkdtempSync(join(tmpdir(), "sniff-stryker-"));
  let report;
  let failure;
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
          `Cannot read ${configName}: ${error.message}`,
          core.version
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
      ...concurrency === void 0 ? {} : { concurrency },
      ...runner ? { testRunner: runner } : {}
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
        "export default config;\n"
      ].join("\n")
    );
    const run2 = spawnWithBudget(
      process.execPath,
      [join(dirname(corePath), core.bin.stryker), "run", configFile],
      { cwd, stdio: quiet ? ["ignore", "ignore", "ignore"] : ["ignore", 2, 2], encoding: "utf8" },
      budget
    );
    if (existsSync(poolErrorFile)) {
      return fail(
        "engine_failed",
        `Cannot verify a Vitest runner that supports pool selection: ${VITEST_RUNNER} is missing, unidentifiable, or older than 10.1.0. Install matching @stryker-mutator/core and ${VITEST_RUNNER} versions 10.1.0 or newer, for example: ${installCommand(root, cwd, [`${CORE}@latest`, `${VITEST_RUNNER}@latest`])}`,
        core.version
      );
    }
    if (run2.status !== 0 || !existsSync(reportFile)) {
      const reason = run2.error ? run2.error.message : `exit code ${run2.status ?? run2.signal}`;
      return fail(
        "engine_failed",
        `Stryker ${core.version} failed (${reason}); ${quiet ? "run sniff check locally for details" : "see its output above"}.${existsSync(customPluginsFile) ? ` If Stryker loads a different Vitest runner via plugins, ensure it is ${VITEST_RUNNER} 10.1.0 or newer and matches @stryker-mutator/core.` : ""}`,
        core.version
      );
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(reportFile, "utf8"));
    } catch (error) {
      return fail(
        "engine_failed",
        `Cannot read the Stryker report: ${error.message}`,
        core.version
      );
    }
    const parsed = Report.safeParse(raw);
    if (!parsed.success) {
      return fail(
        "engine_failed",
        `Unrecognized Stryker report: ${external_exports.prettifyError(parsed.error)}`,
        core.version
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
    Object.entries(report.testFiles ?? {}).flatMap(
      ([file, { tests }]) => tests.map((test) => [test.id, file ? `${file} \u203A ${test.name}` : test.name])
    )
  );
  const mutants = [];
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
    const offset = ({ line, column }) => (lineStarts[line - 1] ?? source.length) + column - 1;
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
        tests: covered.map((id) => testNames.get(id) ?? id)
      });
    }
  }
  if (untested > 0) {
    return fail(
      "engine_failed",
      `Stryker ${core.version} reported ${untested} surviving mutant(s) that were covered by tests but ran none; the test runner selected no tests, so the result is not trusted.`,
      core.version
    );
  }
  mutants.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  const skipped = [...unreported].map(([absolute, ranges]) => ({
    file: relative(root, absolute).split(sep).join("/"),
    lines: ranges.flatMap(
      ({ start, end }) => Array.from({ length: end - start + 1 }, (_, i) => start + i)
    ),
    reason: "stryker_no_mutants"
  }));
  return { version: core.version, counts, mutants, skipped, error: null };
}
function removeScratch(scratch, failure) {
  try {
    rmSync(scratch, { recursive: true, force: true });
  } catch (error) {
    if (failure instanceof BudgetExceeded) {
      throw new BudgetExceeded(`${failure.message} Cleanup failed: ${error.message}`);
    }
    throw error;
  }
}
function readDependencies(cwd) {
  try {
    const parsed = PackageJson.safeParse(
      JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"))
    );
    return parsed.success ? { ...parsed.data.dependencies, ...parsed.data.devDependencies } : {};
  } catch {
    return {};
  }
}
function resolves(require2, id) {
  try {
    require2.resolve(id);
    return true;
  } catch {
    return false;
  }
}
function installCommand(root, cwd, packages) {
  const has = (file) => existsSync(join(cwd, file)) || existsSync(join(root, file));
  const prefix = has("pnpm-lock.yaml") ? "pnpm add -D" : has("yarn.lock") ? "yarn add -D" : has("bun.lock") || has("bun.lockb") ? "bun add -d" : "npm install --save-dev";
  return `${prefix} ${packages.join(" ")}`;
}

// ../cli/src/weakening/py.ts
var import_picomatch = __toESM(require_picomatch(), 1);
import { readFileSync as readFileSync2 } from "node:fs";
import { basename, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
var SCANNER = fileURLToPath(new URL("../../py/sniff_pyscan.py", import.meta.url));
var CONFIG_FILES2 = /* @__PURE__ */ new Set([
  "pytest.ini",
  ".pytest.ini",
  "pytest.toml",
  ".pytest.toml",
  ".coveragerc",
  "conftest.py"
]);
var CONFIG_SECTIONS = {
  "pyproject.toml": /^tool\.(pytest|mutmut|coverage)\b/,
  "setup.cfg": /^(tool:pytest|mutmut|coverage:.*)$/,
  "tox.ini": /^(pytest|coverage:.*)$/
};
var SECTION_HEADER = /^\[{1,2}\s*([\w.:\-" ]+?)\s*\]{1,2}\s*(#.*)?$/;
var DEFAULT_DISCOVERY = {
  files: ["test_*.py", "*_test.py"],
  classes: ["Test"],
  functions: ["test"],
  testpaths: []
};
var PYTEST_CONFIGS = [
  "pytest.toml",
  ".pytest.toml",
  "pytest.ini",
  ".pytest.ini",
  "pyproject.toml",
  "tox.ini",
  "setup.cfg"
];
function hasPytestConfig(configs) {
  return ["pytest.toml", ".pytest.toml", "pytest.ini", ".pytest.ini"].some((name) => name in configs) || /^\s*\[\s*["']?tool["']?\s*\.\s*["']?pytest["']?(?:\s*\.\s*["']?ini_options["']?)?\s*\]/m.test(
    configs["pyproject.toml"] ?? ""
  ) || /^\s*\[\s*pytest\s*\]/m.test(configs["tox.ini"] ?? "") || /^\s*\[\s*tool:pytest\s*\]/m.test(configs["setup.cfg"] ?? "");
}
function isPythonConfig(path3) {
  const name = basename(path3);
  return CONFIG_FILES2.has(name) || name in CONFIG_SECTIONS;
}
function pythonWeakening({
  root,
  originRoot,
  base,
  head,
  files,
  changedPaths,
  budget,
  losses
}) {
  budget?.check();
  const show = (rev, path3) => git(root, ["show", `${rev}:${path3}`], budget);
  const showBytes = (rev, path3) => {
    const result2 = spawnWithBudget(
      "git",
      ["-C", root, "show", `${rev}:${path3}`],
      { encoding: "latin1", maxBuffer: 1 << 28 },
      budget
    );
    if (result2.error || result2.status !== 0) {
      throw new GitError(`git show failed: ${result2.stderr?.trim() || result2.error}`);
    }
    return Buffer.from(result2.stdout, "latin1");
  };
  const sources = [];
  const read = (path3) => head ? show(head, path3) : readFileSync2(join2(root, path3), "utf8");
  const optional = (load) => (path3) => {
    try {
      return load(path3);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return null;
    }
  };
  const configs = (load) => Object.fromEntries(
    PYTEST_CONFIGS.flatMap((path3) => {
      const content = load(path3);
      return content === null ? [] : [[path3, content]];
    })
  );
  const configsAt = (rev) => {
    const load = optional((path3) => show(rev, path3));
    try {
      const run2 = spawnWithBudget(
        "git",
        ["-C", root, "-c", "core.quotePath=false", "cat-file", "--batch"],
        {
          encoding: "latin1",
          input: `${PYTEST_CONFIGS.map((path3) => `${rev}:${path3}`).join("\n")}
`,
          maxBuffer: 1 << 28
        },
        budget
      );
      if (run2.error || run2.status !== 0) throw new Error("git cat-file failed");
      let offset = 0;
      const result2 = {};
      for (const path3 of PYTEST_CONFIGS) {
        const end = run2.stdout.indexOf("\n", offset);
        if (end < 0) throw new Error("invalid git cat-file response");
        const header = run2.stdout.slice(offset, end);
        offset = end + 1;
        if (header.endsWith(" missing")) continue;
        const match = /^[\da-f]+ blob (\d+)$/.exec(header);
        if (!match) throw new Error("invalid git cat-file response");
        const next = offset + Number(match[1]);
        if (run2.stdout[next] !== "\n") throw new Error("invalid git cat-file response");
        result2[path3] = Buffer.from(run2.stdout.slice(offset, next), "latin1").toString("utf8");
        offset = next + 1;
      }
      return result2;
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return configs(load);
    }
  };
  const python = files.some((file) => file.path.endsWith(".py") || file.oldPath?.endsWith(".py"));
  const baseConfigs = python ? configsAt(base) : {};
  const headConfigs = python ? head ? configsAt(head) : configs(optional(read)) : {};
  const discovered = python ? discover(
    {
      base: baseConfigs,
      head: headConfigs
    },
    budget
  ) : {};
  if (isScannerError(discovered)) return { findings: [], error: discovered };
  const { base: baseDiscovery = DEFAULT_DISCOVERY, head: headDiscovery = DEFAULT_DISCOVERY } = discovered;
  const unverified3 = Boolean(baseDiscovery.warning || headDiscovery.warning);
  const paths = changedPaths ?? computeDiff({ cwd: root, base, head, budget }).changedPaths;
  for (const file of files) {
    const oldPath = file.oldPath ?? file.path;
    const firstLine = file.ranges[0]?.start ?? 1;
    if (isPythonConfig(file.path)) {
      sources.push({
        kind: "config",
        path: file.path,
        status: file.status,
        base: file.status === "A" ? null : show(base, oldPath),
        head: file.status === "D" ? null : read(file.path),
        firstLine
      });
    }
    const wasTest = file.status !== "A" && isCollected(oldPath, baseDiscovery);
    const nowTest = file.status !== "D" && isCollected(file.path, headDiscovery);
    if (!wasTest && !nowTest) continue;
    if (unverified3 && !nowTest) continue;
    const movedOut = wasTest && !nowTest && file.status === "R";
    const before = wasTest ? showBytes(base, oldPath) : null;
    const after = nowTest ? head ? showBytes(head, file.path) : readFileSync2(join2(root, file.path)) : null;
    sources.push({
      kind: "test",
      path: movedOut ? oldPath : file.path,
      oldPath: wasTest && nowTest ? file.oldPath : void 0,
      status: wasTest && nowTest ? file.status : wasTest ? "D" : "A",
      movedTo: movedOut ? file.path : void 0,
      baseDiscovery,
      headDiscovery,
      base: before?.toString("utf8") ?? null,
      head: after?.toString("utf8") ?? null,
      bytes: {
        base: before?.toString("base64"),
        head: after?.toString("base64")
      },
      firstLine
    });
  }
  const warnings = /* @__PURE__ */ new Map();
  for (const { warning, config } of [baseDiscovery, headDiscovery]) {
    if (!warning || !config) continue;
    warnings.set(warning, {
      rule: "test_parse_failed",
      severity: "warning",
      file: config,
      line: 1,
      test: null,
      detail: warning
    });
  }
  const result = analyzePython(
    sources,
    [...warnings.values()],
    { root, originRoot, base, head, paths, files },
    budget,
    unverified3 ? void 0 : losses
  );
  if (!unverified3) return result;
  return {
    ...result,
    findings: result.findings.map(
      (finding) => finding.severity === "error" ? { ...finding, severity: "warning" } : finding
    )
  };
}
function isCollected(path3, discovery) {
  if (!path3.endsWith(".py") || isPythonConfig(path3)) return false;
  const named = discovery.files.some(
    (pattern) => import_picomatch.default.isMatch(pattern.includes("/") ? path3 : basename(path3), pattern, { dot: true })
  );
  const within2 = discovery.testpaths.length === 0 || discovery.testpaths.some((dir) => {
    const prefix = dir.replace(/^\.\//, "").replace(/\/+$/, "");
    return prefix === "" || prefix === "." || import_picomatch.default.isMatch(path3, `${prefix}/**`, { dot: true });
  });
  return named && within2;
}
function discover(sides, budget) {
  return runScanner({ configs: sides }, budget);
}
function analyzePython(sources, extra = [], proofOrBudget, budget, losses) {
  const proof = proofOrBudget instanceof RunBudget ? void 0 : proofOrBudget;
  const runBudget = proofOrBudget instanceof RunBudget ? proofOrBudget : budget;
  runBudget?.check();
  const findings = [
    ...extra,
    ...sources.flatMap((source) => source.kind === "config" ? configFindings(source) : [])
  ];
  const proven = losses ? [] : void 0;
  const tests = sources.filter((source) => source.kind === "test");
  if (tests.length > 0) {
    const scanned = scan(tests, proof, runBudget, Boolean(proven));
    if ("code" in scanned) return { findings: [], error: scanned };
    findings.push(...testFindings(tests, scanned, proven));
  }
  findings.sort(
    (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)
  );
  runBudget?.check();
  if (losses && proven) losses.push(...proven);
  return { findings, error: null };
}
function scan(sources, proof, budget, losses = false) {
  const files = sources.flatMap(
    (source, index) => ["base", "head"].flatMap((side) => {
      const content = source[side];
      const discovery = (side === "base" ? source.baseDiscovery : source.headDiscovery) ?? DEFAULT_DISCOVERY;
      return content === null ? [] : [
        {
          key: `${index}:${side}`,
          path: side === "base" ? source.oldPath ?? source.path : source.path,
          source: content,
          bytes: source.bytes?.[side],
          classes: discovery.classes,
          functions: discovery.functions
        }
      ];
    })
  );
  const context = proof && {
    ...proof,
    tests: sources.flatMap((source) => [source.path, ...source.oldPath ? [source.oldPath] : []])
  };
  const scanned = runScanner({ files, proof: context, losses }, budget);
  if ("code" in scanned) return scanned;
  const results = scanned.files;
  return new Map(
    results.map((result) => [result.key, "error" in result ? result.error : result.tests])
  );
}
function testFindings(sources, scanned, losses) {
  const findings = [];
  const pairs = [];
  const gone = [];
  const added = /* @__PURE__ */ new Map();
  sources.forEach((source, index) => {
    if (source.status === "D") {
      findings.push({
        rule: "test_file_deleted",
        severity: "error",
        file: source.path,
        line: 1,
        test: null,
        detail: source.movedTo ? `test file ${source.path} was moved out of test discovery to ${source.movedTo}` : `test file ${source.path} was deleted`
      });
    }
    const baseTests = scanned.get(`${index}:base`) ?? [];
    const headTests = scanned.get(`${index}:head`) ?? [];
    if (typeof baseTests === "string" || typeof headTests === "string") {
      if (source.status === "D") return;
      const failed = [
        typeof baseTests === "string" ? `base: ${baseTests}` : null,
        typeof headTests === "string" ? `head: ${headTests}` : null
      ].filter((reason) => reason !== null);
      const count = typeof baseTests === "string" ? null : baseTests.length;
      findings.push({
        rule: "test_parse_failed",
        severity: "warning",
        file: source.path,
        line: 1,
        test: null,
        detail: `could not parse ${failed.join("; ")}; ${count === null ? "its tests" : `${count} base test${count === 1 ? "" : "s"}`} could not be verified`
      });
      return;
    }
    const baseFile = source.oldPath ?? source.path;
    const before = new Map(baseTests.map((test) => [test.name, test]));
    for (const test of headTests) {
      const old = before.get(test.name);
      const located = { file: source.path, test };
      if (old) {
        pairs.push([{ file: baseFile, test: old }, located]);
        before.delete(test.name);
      } else {
        added.set(test.hash, [...added.get(test.hash) ?? [], located]);
      }
    }
    for (const test of before.values()) gone.push({ source, located: { file: baseFile, test } });
  });
  for (const { source, located } of gone) {
    const renamed = added.get(located.test.hash)?.shift();
    if (renamed) {
      pairs.push([located, renamed]);
    } else if (source.status !== "D") {
      findings.push({
        rule: "test_deleted",
        severity: "error",
        file: located.file,
        line: located.test.line,
        test: `${located.file}::${located.test.name}`,
        detail: `test ${located.test.name} was removed and not moved to another changed test file`
      });
    }
  }
  for (const { file, test } of [...added.values()].flat()) {
    if (test.assertions === 0) findings.push(noAssertions(file, test));
  }
  for (const [before, after] of pairs) {
    const { file, test } = after;
    const oldLoss = before.test.loss;
    const newLoss = test.loss;
    if (losses && before.test.name === test.name && oldLoss && newLoss && oldLoss.context === newLoss.context && oldLoss.parameterized === newLoss.parameterized && [before.test, test].every(
      (side) => side.skips.length === 0 && side.params.every(
        ({ rows }) => rows && rows.length > 0 && rows.every((row) => row.skips.length === 0)
      )
    ) && oldLoss.assertions.length > newLoss.assertions.length) {
      let retained = 0;
      for (const assertion of oldLoss.assertions) {
        const next = newLoss.assertions[retained];
        if (next && assertion.anchor === next.anchor && assertion.expression === next.expression) {
          retained++;
        }
      }
      if (retained === newLoss.assertions.length) {
        losses.push({
          baseFile: before.file,
          file,
          language: "py",
          identity: test.name,
          ...newLoss.parameterized ? { parameterized: true } : {}
        });
      }
    }
    const id = `${file}::${test.name}`;
    const skipped = (skips, what, target) => {
      if (skips.length === 0) return;
      findings.push({
        rule: "test_skipped",
        severity: "error",
        file,
        line: test.line,
        test: target,
        detail: `${what} is newly skipped by ${[...new Set(skips)].join(", ")}`
      });
    };
    skipped(newItems(before.test.skips, test.skips), "test", id);
    for (const [old, row] of pairRows(before.test.params, test.params)) {
      if (row) {
        skipped(newItems(old.skips, row.skips), `parameter row [${row.key}]`, `${id}[${row.key}]`);
      } else {
        findings.push({
          rule: "test_deleted",
          severity: "error",
          file,
          line: test.line,
          test: `${id}[${old.key}]`,
          detail: `parameter row [${old.key}] of ${test.name} was removed`
        });
      }
    }
    if (test.assertions < before.test.assertions) {
      findings.push({
        rule: "assertions_removed",
        severity: "error",
        file,
        line: test.line,
        test: id,
        detail: `assertions fell from ${before.test.assertions} to ${test.assertions}`
      });
    }
    const directLoosening = isDirectLoosening(before, after);
    if (directLoosening || test.strict < before.test.strict && test.loose > before.test.loose) {
      findings.push({
        rule: "assertion_loosened",
        severity: directLoosening === "proven" ? "error" : "warning",
        file,
        line: test.line,
        test: id,
        detail: directLoosening === "proven" ? "an equality assertion was replaced by a weaker direct check of the same expression; this assumes unchanged pytest setup and may miss changed plugins loaded through test modules, environment or options, dynamic or non-literal declarations, transitive registrations, or entry-point aliases" : directLoosening === "possible" ? "an equality assertion may have been replaced by a weaker check, but its context or dependencies could not be verified" : `strict assertions fell from ${before.test.strict} to ${test.strict} while loose ones rose from ${before.test.loose} to ${test.loose}`
      });
    }
    if (test.hash !== before.test.hash && test.assertions === 0) {
      findings.push(noAssertions(file, test));
    }
  }
  return findings;
}
function isDirectLoosening(before, after) {
  const tests = [before.test, after.test];
  const certain = before.test.matchers.context === after.test.matchers.context && !tests.some(
    (test) => test.skips.length > 0 || test.params.some(
      ({ rows }) => !rows || rows.length === 0 || rows.some((row) => row.skips.length > 0)
    )
  );
  const bySubject = (facts) => {
    const groups = /* @__PURE__ */ new Map();
    for (const fact of facts) {
      const group = groups.get(fact.subject);
      if (group) group.push(fact);
      else groups.set(fact.subject, [fact]);
    }
    return groups;
  };
  const old = bySubject(before.test.matchers.facts);
  const current = bySubject(after.test.matchers.facts);
  let possible = false;
  const weaker = (first, second) => first.kind === "equal_truthy" && ["truthy", "not_none"].includes(second.kind) || first.kind === "equal_value" && second.kind === "not_none" || first.kind === "method_equal_truthy" && second.kind === "method_truthy";
  for (const [subject, previous] of old) {
    const next = current.get(subject);
    if (!next) continue;
    if (previous.length !== 1 || next.length !== 1) {
      if (previous.some(
        (first2) => next.some(
          (second2) => weaker(first2, second2) && (first2.position !== null && first2.position === second2.position || previous.filter((fact) => fact.kind === first2.kind).length > next.filter((fact) => fact.kind === first2.kind).length && previous.filter((fact) => fact.kind === second2.kind).length < next.filter((fact) => fact.kind === second2.kind).length)
        )
      ))
        possible = true;
      continue;
    }
    const first = previous[0];
    const second = next[0];
    if (!first || !second) continue;
    if (weaker(first, second)) {
      if (certain && first.dependencies && second.dependencies && first.context !== null && first.context === second.context && first.position !== null && first.position === second.position)
        return "proven";
      possible = true;
    }
  }
  return possible ? "possible" : null;
}
function newItems(before, after) {
  const remaining = [...before];
  return after.filter((item) => {
    const at = remaining.indexOf(item);
    if (at === -1) return true;
    remaining.splice(at, 1);
    return false;
  });
}
function pairRows(before, after) {
  const pairs = [];
  const remaining = [...after];
  for (const { group, rows } of before) {
    const at = remaining.findIndex((other) => other.group === group);
    const found = at === -1 ? [] : remaining.splice(at, 1)[0]?.rows;
    if (!rows || !found) continue;
    const pool = [...found];
    const unmatched = rows.filter((row) => {
      const match = pool.findIndex((other) => other.key === row.key);
      if (match === -1) return true;
      pairs.push([row, pool.splice(match, 1)[0]]);
      return false;
    });
    for (const row of unmatched) pairs.push([row, pool.shift()]);
  }
  return pairs;
}
function isScannerError(value) {
  return typeof value.code === "string";
}
function runScanner(request, budget) {
  const run2 = spawnWithBudget(
    "python3",
    ["-I", SCANNER],
    { input: JSON.stringify(request), encoding: "utf8", maxBuffer: 1 << 28 },
    budget
  );
  if (run2.error) {
    const missing = run2.error.code === "ENOENT";
    return {
      code: missing ? "engine_missing" : "engine_failed",
      message: missing ? "python3 is not on PATH; sniff needs Python 3.10+ to scan changed Python test files." : `sniff_pyscan.py failed to start: ${run2.error.message}`
    };
  }
  if (run2.status !== 0) {
    return {
      code: "engine_failed",
      message: `sniff_pyscan.py exited with ${run2.status}: ${run2.stderr.trim().slice(-500)}`
    };
  }
  return JSON.parse(run2.stdout);
}
function noAssertions(file, test) {
  return {
    rule: "no_assertions",
    severity: "warning",
    file,
    line: test.line,
    test: `${file}::${test.name}`,
    detail: "added or changed test has no assertions"
  };
}
function configFindings(source) {
  const finding = (line, what) => [
    {
      rule: "test_config_changed",
      severity: "info",
      file: source.path,
      line,
      test: null,
      detail: `${what} changed`
    }
  ];
  const pattern = CONFIG_SECTIONS[basename(source.path)];
  if (!pattern) return finding(source.firstLine, `test configuration ${source.path}`);
  const before = sections(source.base, pattern);
  const after = sections(source.head, pattern);
  for (const name of /* @__PURE__ */ new Set([...before.keys(), ...after.keys()])) {
    if (before.get(name)?.text !== after.get(name)?.text) {
      return finding(after.get(name)?.line ?? 1, `[${name}] in ${source.path}`);
    }
  }
  return [];
}
function sections(content, pattern) {
  const result = /* @__PURE__ */ new Map();
  let current;
  (content ?? "").split(/\r?\n/).forEach((raw, index) => {
    const header = SECTION_HEADER.exec(raw.trim());
    if (header) {
      const name = header[1] ?? "";
      current = pattern.test(name) ? { line: index + 1, text: "" } : void 0;
      if (current) result.set(name, current);
    } else if (current) {
      current.text += `${raw.trimEnd()}
`;
    }
  });
  for (const section of result.values()) section.text = section.text.trimEnd();
  return result;
}

// ../cli/src/workspace.ts
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync as mkdtempSync2,
  readdirSync,
  readFileSync as readFileSync3,
  readlinkSync,
  realpathSync,
  rmSync as rmSync2,
  symlinkSync
} from "node:fs";
import { tmpdir as tmpdir2 } from "node:os";
import { dirname as dirname2, isAbsolute as isAbsolute2, join as join3, relative as relative2, resolve as resolve2, sep as sep2 } from "node:path";
function withCensusWorkspace(root, cwd, head, workingTree, run2, budget) {
  return withWorkspace(
    root,
    cwd,
    head,
    (workspace) => {
      const modules = liveNodeModules(root, budget);
      rejectInjectedDependencies(root, workspace.root, modules, budget);
      for (const dir of modules) {
        budget?.check();
        for (const name of [".vite", ".vite-temp", ".vitest-cache", ".cache"]) {
          const cache = join3(workspace.root, dir, name);
          if (lstatSync(cache, { throwIfNoEntry: false })?.isSymbolicLink()) rmSync2(cache);
        }
      }
      if (workingTree) overlayWorkingTree(root, workspace.root, head, budget);
      budget?.check();
      return run2(workspace);
    },
    budget
  );
}
function rejectInjectedDependencies(root, tree, modules, budget) {
  const fail = () => {
    throw new Error("Cannot isolate pnpm injected workspace dependencies for the test census");
  };
  for (const dir of modules) {
    budget?.check();
    const metadata = join3(root, dir, ".modules.yaml");
    if (!lstatSync(metadata, { throwIfNoEntry: false })) continue;
    const contents = readFileSync3(metadata, "utf8");
    let injected;
    try {
      injected = JSON.parse(contents).injectedDeps;
    } catch {
      const field = /^injectedDeps:[^\r\n]*/m.exec(contents)?.[0];
      if (field && !/^injectedDeps:[ \t]*\{\s*\}[ \t]*(?:#.*)?$/.test(field)) fail();
      continue;
    }
    if (!injected || typeof injected !== "object" || Array.isArray(injected)) continue;
    for (const source of Object.keys(injected)) {
      budget?.check();
      const path3 = relative2(root, resolve2(root, dir, "..", source));
      if (path3 !== ".." && !path3.startsWith(`..${sep2}`) && !isAbsolute2(path3)) fail();
    }
  }
  const manifests = new Set(
    [root, tree].flatMap(
      (at) => git(
        at,
        [
          "ls-files",
          "--cached",
          "--others",
          "--exclude-standard",
          "-z",
          "--",
          "package.json",
          ":(glob)**/package.json"
        ],
        budget
      ).split("\0").filter((path3) => path3 && !path3.split("/").includes("node_modules"))
    )
  );
  const workspaceDirs = /* @__PURE__ */ new Set();
  for (const manifest of manifests) {
    budget?.check();
    const path3 = join3(root, dirname2(manifest));
    try {
      workspaceDirs.add(realpathSync(path3));
    } catch {
    }
  }
  for (const manifest of manifests) {
    budget?.check();
    for (const at of [root, tree]) {
      let pkg;
      try {
        pkg = JSON.parse(readFileSync3(join3(at, manifest), "utf8"));
      } catch {
        continue;
      }
      for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
        const deps = pkg?.[field];
        if (!deps || typeof deps !== "object" || Array.isArray(deps)) continue;
        for (const [name, spec] of Object.entries(deps)) {
          budget?.check();
          if (typeof spec !== "string" || !spec.startsWith("workspace:")) continue;
          if (!/^(?:@[^/\\]+\/)?[^/\\]+$/.test(name) || name.split("/").some((part) => part === "." || part === ".."))
            continue;
          let parent = join3(root, dirname2(manifest));
          while (true) {
            const installed = join3(parent, "node_modules", name);
            if (lstatSync(installed, { throwIfNoEntry: false })) {
              try {
                if (!workspaceDirs.has(realpathSync(installed))) fail();
              } catch (error) {
                if (error.code !== "ENOENT") throw error;
              }
              break;
            }
            if (parent === root) break;
            const next = dirname2(parent);
            const local = relative2(root, next);
            if (next === parent || local === ".." || local.startsWith(`..${sep2}`) || isAbsolute2(local))
              break;
            parent = next;
          }
        }
      }
    }
  }
}
var OVERLAY_PATCH = `
const { spawnSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { root, tree, head } = JSON.parse(readFileSync(0, "utf8"));
const patch = spawnSync("git", ["-C", root, "diff", "--binary", "--no-ext-diff", "--no-textconv", head, "--"], { maxBuffer: 1 << 28 });
function fail(result) {
  process.stderr.write(result.stderr?.length ? result.stderr : String(result.error ?? result.signal ?? result.status));
  process.exitCode = 1;
}
if (patch.error || patch.status !== 0) {
  fail(patch);
} else if (patch.stdout.length > 0) {
  const applied = spawnSync("git", ["-C", tree, "apply", "--binary", "--whitespace=nowarn", "-"], { input: patch.stdout, maxBuffer: 1 << 28 });
  if (applied.error || applied.status !== 0) fail(applied);
}
`;
function overlayWorkingTree(root, tree, head, budget) {
  const patch = spawnWithBudget(
    process.execPath,
    ["-e", OVERLAY_PATCH],
    { input: JSON.stringify({ root, tree, head }), encoding: "utf8", maxBuffer: 1 << 28 },
    budget
  );
  if (patch.error || patch.status !== 0) {
    throw new GitError(
      `Cannot snapshot working-tree changes: ${patch.stderr || patch.error?.message || patch.signal || patch.status}`
    );
  }
  try {
    const paths = git(root, ["ls-files", "--others", "--exclude-standard", "-z"], budget).split("\0").filter((path3) => path3 && !path3.split("/").includes("node_modules"));
    for (const path3 of paths) {
      budget?.check();
      const parts = path3.split("/");
      let parent = tree;
      for (const part of parts.slice(0, -1)) {
        if (!part || part === "." || part === "..") throw new Error(`Unsafe path: ${path3}`);
        parent = join3(parent, part);
        const stat2 = lstatSync(parent, { throwIfNoEntry: false });
        if (!stat2) mkdirSync(parent);
        else if (!stat2.isDirectory()) throw new Error(`Unsafe parent in path: ${path3}`);
      }
      const source = join3(root, path3);
      const target = join3(tree, path3);
      if (lstatSync(target, { throwIfNoEntry: false }))
        throw new Error(`Path already exists: ${path3}`);
      const stat = lstatSync(source);
      if (stat.isSymbolicLink()) symlinkSync(readlinkSync(source), target);
      else if (stat.isFile()) {
        copyFileSync(source, target);
        chmodSync(target, stat.mode);
      } else throw new Error(`Unsupported working-tree entry: ${path3}`);
    }
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    throw new GitError(`Cannot snapshot working-tree changes: ${error.message}`);
  }
}
function withWorkspace(root, cwd, head, run2, budget) {
  budget?.check();
  const local = relative2(root, realpathSync(cwd));
  if (!head) return run2({ root, cwd: join3(root, local) });
  let scratch;
  try {
    scratch = mkdtempSync2(join3(tmpdir2(), "sniff-head-"));
  } catch (error) {
    throw new GitError(`Cannot create a snapshot of ${head}: ${error.message}`);
  }
  const tree = join3(scratch, "tree");
  try {
    git(root, ["worktree", "add", "--detach", "--quiet", tree, head], budget);
    for (const dir of liveNodeModules(root, budget)) mirror(root, tree, dir, budget);
  } catch (error) {
    try {
      try {
        git(root, ["worktree", "remove", "--force", "--force", tree]);
      } catch {
        rmSync2(scratch, { recursive: true, force: true });
        git(root, ["worktree", "prune"]);
      }
      rmSync2(scratch, { recursive: true, force: true });
    } catch (cleanup) {
      if (error instanceof BudgetExceeded) {
        throw new BudgetExceeded(`${error.message} Cleanup failed: ${cleanup.message}`);
      }
      throw new GitError(`Cannot clean up the snapshot at ${tree}: ${cleanup.message}`);
    }
    if (error instanceof BudgetExceeded) throw error;
    throw new GitError(`Cannot create a snapshot of ${head}: ${error.message}`);
  }
  const remove = () => {
    try {
      git(root, ["worktree", "remove", "--force", tree]);
      rmSync2(scratch, { recursive: true, force: true });
    } catch (error) {
      throw new GitError(`Cannot remove the snapshot at ${tree}: ${error.message}`);
    }
  };
  let result;
  try {
    result = run2({ root: tree, cwd: join3(tree, local) });
  } catch (error) {
    try {
      remove();
    } catch (cleanup) {
      if (error instanceof BudgetExceeded) {
        throw new BudgetExceeded(`${error.message} Cleanup failed: ${cleanup.message}`);
      }
      throw cleanup;
    }
    throw error;
  }
  remove();
  return result;
}
function liveNodeModules(root, budget) {
  return git(root, ["ls-files", "--others", "--directory", "-z"], budget).split("\0").map((path3) => path3.replace(/\/$/, "")).filter((path3) => {
    const parts = path3.split("/");
    return parts.at(-1) === "node_modules" && parts.indexOf("node_modules") === parts.length - 1;
  });
}
function mirror(root, tree, dir, budget) {
  let current = tree;
  for (const part of dir.split("/")) {
    budget?.check();
    current = join3(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) mkdirSync(current);
    else if (!stat.isDirectory()) {
      throw new Error(`${relative2(tree, current)} is not a directory in the snapshot`);
    }
  }
  for (const name of readdirSync(join3(root, dir))) {
    budget?.check();
    const entry = join3(dir, name);
    const live = join3(root, entry);
    if ((name.startsWith("@") || name === ".bin") && !lstatSync(live).isSymbolicLink()) {
      mirror(root, tree, entry, budget);
      continue;
    }
    if (lstatSync(join3(tree, entry), { throwIfNoEntry: false })) continue;
    const target = workspaceTarget(root, live);
    symlinkSync(target === void 0 ? live : join3(tree, target), join3(tree, entry));
  }
}
function workspaceTarget(root, live) {
  if (!lstatSync(live).isSymbolicLink()) return void 0;
  let resolved;
  try {
    resolved = relative2(root, realpathSync(live));
  } catch {
    return void 0;
  }
  const inRepo = resolved !== "" && !resolved.startsWith("..") && !isAbsolute2(resolved);
  return inRepo && !resolved.split(sep2).includes("node_modules") ? resolved : void 0;
}

// ../cli/src/census/js.ts
import { createHash } from "node:crypto";
import {
  existsSync as existsSync4,
  lstatSync as lstatSync2,
  mkdtempSync as mkdtempSync3,
  readFileSync as readFileSync6,
  realpathSync as realpathSync3,
  rmSync as rmSync3,
  statSync as statSync2
} from "node:fs";
import { createRequire as createRequire3 } from "node:module";
import { tmpdir as tmpdir3 } from "node:os";
import path2 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
import { stripVTControlCharacters } from "node:util";

// ../cli/src/census/jest-transform.ts
import { existsSync as existsSync2, readdirSync as readdirSync2, readFileSync as readFileSync4, realpathSync as realpathSync2, statSync } from "node:fs";
import { createRequire as createRequire2 } from "node:module";
import path from "node:path";
var regexLiteral = /* @__PURE__ */ Symbol("babel-regex-literal");
var jestConfigNames = ["js", "cjs", "mjs", "ts", "cts", "mts", "json"].map(
  (extension) => `jest.config.${extension}`
);
var babelConfigNames = /* @__PURE__ */ new Set([
  ".babelrc",
  ...["js", "cjs", "mjs", "json", "ts", "cts", "mts"].flatMap((extension) => [
    `.babelrc.${extension}`,
    `babel.config.${extension}`
  ])
]);
function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function literal(node, allowRegex = true) {
  if (node.type === "StringLiteral" || node.type === "BooleanLiteral") return node.value;
  if (node.type === "NumericLiteral") return Number.isFinite(node.value) ? node.value : void 0;
  if (node.type === "NullLiteral") return null;
  if (node.type === "RegExpLiteral") return allowRegex ? regexLiteral : void 0;
  if (node.type === "ArrayExpression") {
    const values = [];
    for (const item of node.elements) {
      if (!item || item.type === "SpreadElement") return void 0;
      const value = literal(item, allowRegex);
      if (value === void 0) return void 0;
      values.push(value);
    }
    return values;
  }
  if (node.type !== "ObjectExpression") return void 0;
  const result = /* @__PURE__ */ Object.create(null);
  for (const property of node.properties) {
    if (property.type !== "ObjectProperty" || property.computed || property.shorthand)
      return void 0;
    const key = property.key.type === "Identifier" ? property.key.name : property.key.type === "StringLiteral" ? property.key.value : void 0;
    if (!key || key === "__proto__" || Object.hasOwn(result, key)) return void 0;
    const value = literal(property.value, allowRegex);
    if (value === void 0) return void 0;
    result[key] = value;
  }
  return result;
}
function readConfig(file) {
  const source = readFileSync4(file, "utf8");
  if (file.endsWith(".json") || path.basename(file) === ".babelrc") {
    return literal(parseExpression(source), false);
  }
  const program = parse(source, {
    sourceType: "unambiguous",
    plugins: /\.[cm]?ts$/.test(file) ? ["typescript"] : []
  }).program;
  if (program.interpreter || program.directives.some((directive) => directive.value.value !== "use strict"))
    return void 0;
  if (program.body.length !== 1) return void 0;
  const statement = program.body[0];
  if (statement?.type === "ExportDefaultDeclaration") return literal(statement.declaration);
  if (statement?.type !== "ExpressionStatement") return void 0;
  const assignment = statement.expression;
  if (assignment.type !== "AssignmentExpression" || assignment.operator !== "=" || assignment.left.type !== "MemberExpression" || assignment.left.computed || assignment.left.object.type !== "Identifier" || assignment.left.object.name !== "module" || assignment.left.property.type !== "Identifier" || assignment.left.property.name !== "exports")
    return void 0;
  return literal(assignment.right);
}
function safeVersion(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 || typeof value === "string" && /^\d+(?:\.\d+){0,2}(?:-[\da-z.-]+)?(?:\+[\da-z.-]+)?$/i.test(value);
}
function safeTargets(value) {
  if (typeof value === "string" || Array.isArray(value)) return safeBrowserQueries(value);
  if (!object(value)) return false;
  const environments = [
    "node",
    "deno",
    "chrome",
    "opera",
    "edge",
    "firefox",
    "safari",
    "ie",
    "ios",
    "android",
    "electron",
    "samsung",
    "rhino",
    "opera_mobile"
  ];
  return Object.entries(value).every(([name, target]) => {
    if (name === "browsers") return safeBrowserQueries(target);
    if (name === "esmodules") return typeof target === "boolean" || target === "intersect";
    if (!environments.includes(name)) return false;
    if (name === "node" && (target === "current" || target === true)) return true;
    if (name === "safari" && target === "tp") return true;
    return safeVersion(target);
  });
}
function safePresetOptions(name, options2) {
  if (name === "@babel/preset-typescript") {
    return Object.entries(options2).every(([key, value]) => {
      if (key === "jsxPragma" || key === "jsxPragmaFrag") return typeof value === "string";
      return [
        "allExtensions",
        "allowDeclareFields",
        "allowNamespaces",
        "disallowAmbiguousJSXLike",
        "ignoreExtensions",
        "isTSX",
        "onlyRemoveTypeImports",
        "optimizeConstEnums",
        "rewriteImportExtensions"
      ].includes(key) && typeof value === "boolean";
    });
  }
  return Object.entries(options2).every(([key, value]) => {
    if (key === "targets") return safeTargets(value);
    if (key === "configPath") return value === ".";
    if (key === "browserslistEnv") return typeof value === "string" && /^[a-z\d_.-]+$/i.test(value);
    if (key === "modules")
      return value === false || typeof value === "string" && ["auto", "amd", "umd", "systemjs", "commonjs", "cjs"].includes(value);
    if (key === "include" || key === "exclude")
      return Array.isArray(value) && value.every((item) => typeof item === "string" || item === regexLiteral);
    if (key === "useBuiltIns") return value === false || value === "entry" || value === "usage";
    if (key === "corejs") {
      if (!object(value)) return safeVersion(value);
      return Object.keys(value).every((name2) => name2 === "version" || name2 === "proposals") && safeVersion(value.version) && (value.proposals === void 0 || typeof value.proposals === "boolean");
    }
    return [
      "bugfixes",
      "debug",
      "forceAllTransforms",
      "ignoreBrowserslistConfig",
      "loose",
      "shippedProposals",
      "spec"
    ].includes(key) && typeof value === "boolean";
  });
}
function safeBabelConfig(value) {
  if (!object(value) || Object.keys(value).some((key) => key !== "presets" && key !== "plugins"))
    return false;
  if (value.plugins !== void 0 && (!Array.isArray(value.plugins) || value.plugins.length))
    return false;
  if (value.presets === void 0) return true;
  if (!Array.isArray(value.presets)) return false;
  return value.presets.every((preset) => {
    const parts = Array.isArray(preset) ? preset : [preset];
    if (parts.length < 1 || parts.length > 2) return false;
    const [name, options2] = parts;
    if (name !== "@babel/preset-env" && name !== "@babel/preset-typescript") return false;
    if (options2 === void 0) return true;
    if (!object(options2)) return false;
    return safePresetOptions(name, options2);
  });
}
function safeBabelFiles(cwd) {
  const visited = /* @__PURE__ */ new Set();
  const visit = (directory) => {
    const resolved = realpathSync2(directory);
    const relative7 = path.relative(cwd, resolved);
    if (relative7 === ".." || relative7.startsWith(`..${path.sep}`) || path.isAbsolute(relative7))
      return false;
    if (visited.has(resolved)) return true;
    visited.add(resolved);
    for (const entry of readdirSync2(directory, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory() || entry.isSymbolicLink() && statSync(file).isDirectory()) {
        if (!visit(file)) return false;
      } else if (babelConfigNames.has(entry.name)) {
        if (!safeBabelConfig(readConfig(file))) return false;
      } else if (entry.name === "package.json") {
        const manifest = JSON.parse(readFileSync4(file, "utf8"));
        if (!object(manifest)) return false;
        if (manifest.babel !== void 0 && !safeBabelConfig(manifest.babel)) return false;
      }
    }
    return true;
  };
  return visit(cwd);
}
function safeBrowserQueries(value) {
  const queries = typeof value === "string" ? [value] : value;
  if (!Array.isArray(queries)) return false;
  return queries.every(
    (query) => typeof query === "string" && query.trim().length > 0 && /^[a-z\d\s%.,_><=/+-]+$/i.test(query) && !/\bextends(?:\s|$)/i.test(query) && !/\bin\s+(?!my\s+stats\b)\S+\s+stats\b/i.test(query)
  );
}
function safeBrowserConfig(value) {
  if (typeof value === "string" || Array.isArray(value)) return safeBrowserQueries(value);
  if (!object(value)) return false;
  return Object.entries(value).every(
    ([name, queries]) => /^[a-z\d_.-]+$/i.test(name) && !["__proto__", "constructor", "prototype"].includes(name) && safeBrowserQueries(queries)
  );
}
function safeBrowserRc(source) {
  const sections2 = /* @__PURE__ */ new Map([["defaults", []]]);
  let current = ["defaults"];
  for (const line of source.replace(/#[^\n]*/g, "").split(/\n|,/)) {
    const text = line.trim();
    if (!text) continue;
    const section = /^\[(.+)\]$/.exec(text);
    if (section) {
      current = section[1]?.trim().split(" ") ?? [];
      if (!current.length || current.some(
        (name) => !/^[a-z\d_.-]+$/i.test(name) || ["__proto__", "constructor", "prototype"].includes(name) || sections2.has(name)
      ) || new Set(current).size !== current.length)
        return false;
      for (const name of current) sections2.set(name, []);
    } else {
      if (text.includes("[") || text.includes("]")) return false;
      for (const name of current) sections2.get(name)?.push(text);
    }
  }
  return [...sections2.values()].every(safeBrowserQueries);
}
function safeBrowserslist(cwd, env) {
  if (env.BROWSERSLIST_CONFIG || env.BROWSERSLIST_STATS || env.BROWSERSLIST_ROOT_PATH || env.BROWSERSLIST_DANGEROUS_EXTEND)
    return false;
  if (env.BROWSERSLIST) return safeBrowserQueries(env.BROWSERSLIST);
  let directory = cwd;
  while (true) {
    const configs = ["browserslist", ".browserslistrc"].map((name) => path.join(directory, name)).filter((file) => existsSync2(file) && statSync(file).isFile());
    if (configs.length > 1 || configs.some((file) => !safeBrowserRc(readFileSync4(file, "utf8"))))
      return false;
    const manifest = path.join(directory, "package.json");
    let hasManifestConfig = false;
    if (existsSync2(manifest)) {
      const data = JSON.parse(readFileSync4(manifest, "utf8"));
      if (!object(data) || data.browserlist !== void 0 && data.browserslist === void 0 || data.browserslist !== void 0 && (configs.length > 0 || !safeBrowserConfig(data.browserslist)))
        return false;
      hasManifestConfig = data.browserslist !== void 0;
    }
    if (configs.length || hasManifestConfig) return true;
    const parent = path.dirname(directory);
    if (parent === directory) return true;
    directory = parent;
  }
}
function safeJestOptions(options2) {
  if (!object(options2)) return false;
  return Object.entries(options2).every(([key, value]) => {
    if (key === "testEnvironment") return typeof value === "string";
    if (key === "testMatch")
      return Array.isArray(value) && value.every((item) => typeof item === "string");
    if (key === "testRegex")
      return typeof value === "string" || Array.isArray(value) && value.every((item) => typeof item === "string");
    return key === "transform" && object(value);
  });
}
function safeTsJestOptions(options2) {
  return Object.entries(options2).every(([key, value]) => {
    if (key === "babelConfig") return value === false;
    if (key === "compiler") return value === "typescript";
    if (["diagnostics", "isolatedModules", "useESM"].includes(key))
      return typeof value === "boolean";
    if (key === "tsconfig")
      return typeof value === "boolean" || typeof value === "string" || object(value);
    return false;
  });
}
function safeJestTransform({
  cwd,
  file,
  transform,
  globals,
  jestBinary,
  env = process.env
}) {
  try {
    cwd = realpathSync2(cwd);
    const relative7 = path.relative(cwd, realpathSync2(file));
    if (relative7 === ".." || relative7.startsWith(`..${path.sep}`) || path.isAbsolute(relative7))
      return false;
    const manifest = JSON.parse(readFileSync4(path.join(cwd, "package.json"), "utf8"));
    if (!object(manifest)) return false;
    const configs = jestConfigNames.map((name) => path.join(cwd, name)).filter(existsSync2);
    if (configs.length > 1 || configs.length && manifest.jest !== void 0) return false;
    const raw = configs[0] ? readConfig(configs[0]) : manifest.jest ?? {};
    if (!safeJestOptions(raw) || !object(globals) || Object.keys(globals).length) return false;
    if (!Array.isArray(transform)) return false;
    const jestRequire = createRequire2(jestBinary);
    const projectRequire = createRequire2(path.join(cwd, "package.json"));
    const resolve4 = (name, project = false) => {
      try {
        return realpathSync2((project ? projectRequire : jestRequire).resolve(name));
      } catch {
        return void 0;
      }
    };
    let babelJest = resolve4("babel-jest");
    try {
      const cliRequire = createRequire2(jestRequire.resolve("jest-cli"));
      const configRequire = createRequire2(cliRequire.resolve("jest-config"));
      babelJest = realpathSync2(configRequire.resolve("babel-jest"));
    } catch {
    }
    const tsJest = resolve4("ts-jest", true);
    const tsJestLegacy = resolve4("ts-jest/legacy", true);
    const configured = raw.transform === void 0 ? void 0 : Object.entries(raw.transform);
    if (configured && configured.length !== transform.length) return false;
    if (!configured && transform.length > 1) return false;
    let babel = false;
    for (const [index, entry] of transform.entries()) {
      if (!Array.isArray(entry) || entry.length !== 3 || typeof entry[0] !== "string" || typeof entry[1] !== "string" || !object(entry[2]))
        return false;
      const [pattern, transformer, options2] = entry;
      const actual = realpathSync2(transformer);
      const name = babelJest && actual === babelJest ? "babel-jest" : tsJest && actual === tsJest ? "ts-jest" : tsJestLegacy && actual === tsJestLegacy ? "ts-jest/legacy" : void 0;
      if (!name) return false;
      if (configured) {
        const rawEntry = configured[index];
        if (!rawEntry || rawEntry[0] !== pattern) return false;
        const value = rawEntry[1];
        const parts = Array.isArray(value) ? value : [value];
        if (parts.length < 1 || parts.length > 2 || parts[0] !== name || JSON.stringify(parts[1] ?? {}) !== JSON.stringify(options2))
          return false;
      } else if (name !== "babel-jest" || pattern !== "\\.[jt]sx?$") return false;
      if (name === "babel-jest") {
        if (Object.keys(options2).length) return false;
        babel = true;
      } else if (env.TS_JEST_HOOKS || !safeTsJestOptions(options2)) return false;
    }
    return !babel || safeBrowserslist(cwd, env) && safeBabelFiles(cwd);
  } catch {
    return false;
  }
}

// ../cli/src/census/script.ts
import { existsSync as existsSync3, readFileSync as readFileSync5 } from "node:fs";
import { join as join4, posix } from "node:path";
var MAX_DEPTH = 5;
var TYPECHECK = {
  requires: ["--noEmit"],
  booleans: ["--noEmit", "--pretty", "--skipLibCheck"],
  values: ["-p", "--project"],
  positional: false,
  tsconfig: true
};
var READ_ONLY = {
  eslint: {
    booleans: [
      "--quiet",
      "--report-unused-disable-directives",
      "--no-error-on-unmatched-pattern",
      "--color",
      "--no-color"
    ],
    values: ["--max-warnings", "--ext", "-f", "--format"],
    positional: true
  },
  tsc: TYPECHECK,
  "vue-tsc": TYPECHECK,
  prettier: {
    requires: ["--check", "-c", "--list-different", "-l"],
    booleans: [
      "--check",
      "-c",
      "--list-different",
      "-l",
      "--ignore-unknown",
      "-u",
      "--no-error-on-unmatched-pattern"
    ],
    values: ["--log-level"],
    positional: true
  },
  biome: {
    subcommands: ["check", "lint", "ci"],
    booleans: ["--error-on-warnings", "--no-errors-on-unmatched"],
    values: ["--diagnostic-level", "--max-diagnostics", "--reporter"],
    positional: true
  },
  oxlint: {
    booleans: ["--deny-warnings", "--quiet"],
    values: ["-f", "--format"],
    positional: true
  },
  oxfmt: {
    requires: ["--check", "--list-different"],
    booleans: ["--check", "--list-different"],
    values: [],
    positional: true
  }
};
var TOOLS = /* @__PURE__ */ new Set([
  ...Object.keys(READ_ONLY),
  "tsd",
  "tstyche",
  "dprint",
  "stylelint",
  "publint",
  "attw",
  "knip",
  "flow",
  "rollup",
  "tsup",
  "tsdown",
  "obuild",
  "unbuild",
  "esbuild",
  "tshy",
  "rimraf",
  "shx"
]);
var UNSUPPORTED = {
  node: "--test",
  tsx: "--test",
  bun: "test",
  deno: "test",
  vp: "test",
  playwright: "test",
  ava: null,
  tap: null,
  tape: null,
  uvu: null,
  jasmine: null,
  karma: null,
  wtr: null,
  "web-test-runner": null,
  cypress: null,
  mochify: null
};
var FLAGS = {
  vitest: {
    pass: {
      config: "config",
      c: "config",
      project: "projects",
      p: "projects",
      root: "root",
      r: "root",
      dir: "dir"
    },
    values: /* @__PURE__ */ new Set(["reporter", "outputFile", "maxWorkers", "minWorkers"]),
    booleans: /* @__PURE__ */ new Set([
      "run",
      "coverage",
      "silent",
      "passWithNoTests",
      "color",
      "hideSkippedTests",
      "fileParallelism"
    ]),
    subcommands: /* @__PURE__ */ new Set(["run"])
  },
  jest: {
    pass: { config: "config", c: "config", rootDir: "root" },
    values: /* @__PURE__ */ new Set([
      "maxWorkers",
      "w",
      "reporters",
      "coverageReporters",
      "coverageDirectory",
      "outputFile"
    ]),
    booleans: /* @__PURE__ */ new Set([
      "coverage",
      "collectCoverage",
      "verbose",
      "silent",
      "runInBand",
      "i",
      "passWithNoTests",
      "colors",
      "logHeapUsage",
      "detectOpenHandles",
      "forceExit",
      "cache",
      "watchman",
      "json"
    ]),
    subcommands: /* @__PURE__ */ new Set()
  },
  mocha: {
    pass: {},
    values: /* @__PURE__ */ new Set(["reporter", "R"]),
    booleans: /* @__PURE__ */ new Set(["color", "colors", "exit"]),
    subcommands: /* @__PURE__ */ new Set()
  }
};
var Refusal = class extends Error {
};
var refuse = (message) => {
  throw new Refusal(message);
};
function tokenizeScript(script) {
  const tokens = [];
  let current = "";
  let started = false;
  for (let index = 0; index < script.length; index++) {
    const char = script[index];
    if (char === "'" || char === '"') {
      const end = script.indexOf(char, index + 1);
      if (end < 0) refuse("has an unterminated quote");
      const quoted = script.slice(index + 1, end);
      if (char === '"' && /[\\$`]/.test(quoted)) refuse("uses shell expansion inside quotes");
      current += quoted;
      started = true;
      index = end;
    } else if (/\s/.test(char)) {
      if (started) tokens.push(current);
      current = "";
      started = false;
    } else if (char === "&" && script[index + 1] === "&") {
      if (started) tokens.push(current);
      tokens.push("&&");
      current = "";
      started = false;
      index++;
    } else if (/[|;&<>()$`\\]/.test(char)) {
      refuse(`uses shell syntax \`${char}\` that Sniff cannot classify`);
    } else {
      current += char;
      started = true;
    }
  }
  if (started) tokens.push(current);
  return tokens;
}
function steps(tokens) {
  const result = [[]];
  for (const token of tokens) {
    if (token === "&&") result.push([]);
    else result.at(-1)?.push(token);
  }
  if (result.some((step) => step.length === 0)) refuse("has an empty command");
  return result;
}
function matchScripts(scripts, pattern, style) {
  let test;
  if (style === "regex") {
    const regex = new RegExp(pattern.slice(1, -1));
    test = (name) => regex.test(name);
  } else {
    const source = pattern.split(":").map(
      (part) => part === "**" ? ".+" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^:]*")
    ).join(":");
    const regex = new RegExp(`^${source}$`);
    test = (name) => regex.test(name);
  }
  const names = Object.keys(scripts).filter(test).sort();
  if (!names.length) refuse(`refers to \`${pattern}\`, which matches no script`);
  return names;
}
function expand(scripts, names, extra, depth, seen) {
  if (extra.length && names.length !== 1) refuse("passes arguments to several scripts at once");
  return names.flatMap((name) => {
    const body = scripts[name];
    if (typeof body !== "string") refuse(`refers to script \`${name}\`, which is missing`);
    if (seen.includes(name)) refuse(`refers to script \`${name}\` recursively`);
    for (const hook of [`pre${name}`, `post${name}`]) {
      if (typeof scripts[hook] === "string")
        refuse(`has a \`${hook}\` lifecycle script, which Sniff cannot verify`);
    }
    if (depth >= MAX_DEPTH) refuse("nests scripts too deeply");
    const parsed = steps(tokenizeScript(body));
    parsed.at(-1)?.push(...extra);
    return parsed.flatMap((step) => classify(scripts, step, depth + 1, [...seen, name]));
  });
}
function npmArgs(args) {
  if (args.length && args[0] !== "--")
    refuse(`passes \`${args.join(" ")}\` to npm without \`--\`, so npm may consume it`);
  return args.slice(1);
}
function forwardedArgs(command, args) {
  if (args[0] === "--")
    refuse(`passes \`--\` to ${command}, whose forwarding of it depends on the ${command} version`);
  return args;
}
function classify(scripts, step, depth, seen) {
  const [command = "", ...args] = step;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(command))
    refuse(`sets the environment variable ${command.split("=")[0]}`);
  const reference = (name, rest) => {
    if (!name || name.startsWith("-"))
      refuse(`runs \`${step.join(" ")}\`, which Sniff cannot classify`);
    const pattern = command === "pnpm" && name?.startsWith("/") && name.endsWith("/") && (name?.length ?? 0) > 2;
    if (pattern && typeof scripts[name] === "string")
      refuse(`refers to \`${name}\`, which pnpm could read as a script name or a pattern`);
    const names = pattern ? matchScripts(scripts, name, "regex") : [name];
    return expand(scripts, names, rest, depth, seen);
  };
  const silent = (rest) => {
    const index = rest.findIndex((arg) => !["-s", "--silent", "--if-present"].includes(arg));
    return index < 0 ? [] : rest.slice(index);
  };
  if (command === "npm") {
    const [sub, ...rest] = silent(args);
    if (["run", "run-script", "rum", "urn"].includes(sub ?? "")) {
      const [name, ...more] = silent(rest);
      return reference(name, npmArgs(more));
    }
    if (["test", "t", "tst"].includes(sub ?? "")) return reference("test", npmArgs(rest));
    if (["exec", "x"].includes(sub ?? "")) {
      if (rest[0] === "--") return binary(rest.slice(1));
      if (rest.some((arg) => arg.startsWith("-")))
        refuse(`passes options to npm ${sub} without \`--\`, so npm may consume them`);
      return binary(rest);
    }
    return refuse(`runs \`${step.join(" ")}\`, which Sniff cannot classify`);
  }
  if (command === "pnpm" || command === "yarn") {
    const [sub, ...rest] = silent(args);
    if (!sub || sub.startsWith("-"))
      refuse(`runs \`${step.join(" ")}\`, which Sniff cannot classify`);
    if (sub === "run" || sub === "run-script") {
      const [name, ...more] = silent(rest);
      return reference(name, forwardedArgs(command, more));
    }
    if (sub === "test" || sub === "t") return reference("test", forwardedArgs(command, rest));
    if (sub === "exec") return binary(forwardedArgs(command, rest));
    if (typeof scripts[sub] === "string")
      return reference(sub, forwardedArgs(command, rest));
    return binary([sub, ...rest]);
  }
  if (command === "nr") return reference(args[0], forwardedArgs(command, args.slice(1)));
  if (command === "run-s" || command === "run-p" || command === "npm-run-all") {
    const names = args.filter(
      (arg) => !["-s", "-p", "--serial", "--sequential", "--parallel"].includes(arg)
    );
    if (names.some((arg) => arg.startsWith("-")))
      refuse(`passes options to ${command} that Sniff cannot classify`);
    const leaves = expand(
      scripts,
      [...new Set(names.flatMap((name) => matchScripts(scripts, name, "glob")))],
      [],
      depth,
      seen
    );
    const parallel = command === "run-p" || args.includes("-p") || args.includes("--parallel");
    const other = leaves.find((leaf) => "tool" in leaf);
    if (parallel && other && "tool" in other && leaves.some((leaf) => "runner" in leaf))
      refuse(`runs \`${other.tool}\` in parallel with the tests`);
    return leaves;
  }
  if (command === "npx") {
    const index = args.findIndex((arg) => !["-y", "--yes", "--no-install", "--no"].includes(arg));
    return binary(index < 0 ? [] : args.slice(index));
  }
  return binary(step);
  function binary(argv) {
    const [bin = "", ...rest] = argv;
    const name = bin.split("/").at(-1) ?? bin;
    if (!bin || bin.startsWith("-"))
      refuse(`runs \`${step.join(" ")}\`, which Sniff cannot classify`);
    const runner = name === "vitest" || name === "jest" || name === "mocha";
    const known = runner || name in UNSUPPORTED || TOOLS.has(name) || name === "vite";
    if (known && bin.includes("/") && !/^(?:\.\/)?node_modules\/\.bin\/[^/]+$/.test(bin))
      refuse(`runs \`${bin}\` by path, which Sniff cannot verify is the installed ${name}`);
    if (runner) return [{ runner: name, args: rest }];
    if (name in UNSUPPORTED) {
      const marker = UNSUPPORTED[name];
      if (marker === null || rest.includes(marker))
        refuse(
          `runs \`${name}${marker ? ` ${marker}` : ""}\`, which Sniff's census does not support`
        );
    }
    if (TOOLS.has(name) || name === "vite" && rest[0] === "build")
      return [{ tool: argv.join(" "), ...readOnly(READ_ONLY[name], rest) }];
    return refuse(
      `runs \`${argv.join(" ")}\`, which Sniff cannot classify as a test run or a non-test step`
    );
  }
}
function readOnly(spec, args) {
  if (!spec) return { readOnly: false };
  let index = 0;
  if (spec.subcommands) {
    if (!spec.subcommands.includes(args[0] ?? "")) return { readOnly: false };
    index = 1;
  }
  let project;
  const seen = /* @__PURE__ */ new Set();
  for (; index < args.length; index++) {
    const arg = args[index];
    if (!arg.startsWith("-")) {
      if (!spec.positional) return { readOnly: false };
      continue;
    }
    const [flag = "", inline] = arg.split(/=(.*)/s);
    seen.add(flag);
    if (spec.booleans.includes(flag) && inline === void 0) continue;
    if (!spec.values.includes(flag)) return { readOnly: false };
    const value = inline ?? args[++index];
    if (value === void 0 || value.startsWith("-")) return { readOnly: false };
    if (flag === "-p" || flag === "--project") project = value;
  }
  if (spec.requires && !spec.requires.some((flag) => seen.has(flag))) return { readOnly: false };
  if (!spec.tsconfig) return { readOnly: true };
  return {
    readOnly: true,
    tsconfig: !project ? "tsconfig.json" : project.endsWith(".json") ? project : posix.join(project, "tsconfig.json")
  };
}
function stripJsonc(text) {
  let out = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      out += char;
      if (char === "\\") out += text[++index] ?? "";
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
      out += char;
    } else if (char === "/" && text[index + 1] === "/") {
      while (index < text.length && text[index] !== "\n") index++;
      out += "\n";
    } else if (char === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      if (end < 0) throw new SyntaxError("Unterminated comment");
      index = end + 1;
    } else out += char;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}
function tsconfigReadOnly(read, file, seen = []) {
  if (!read || seen.includes(file) || seen.length > MAX_DEPTH) return false;
  const text = read(file);
  if (text === void 0) return false;
  try {
    const config = JSON.parse(stripJsonc(text));
    const options2 = config?.compilerOptions ?? {};
    if (["incremental", "composite", "tsBuildInfoFile"].some(
      (key) => options2[key] !== void 0 && options2[key] !== false
    ))
      return false;
    const parents = config?.extends === void 0 ? [] : [config.extends].flat();
    return parents.every((parent) => {
      if (typeof parent !== "string" || !parent.startsWith(".")) return false;
      const target = posix.join(posix.dirname(file), parent);
      const candidate = read(target) === void 0 ? `${target}.json` : target;
      return tsconfigReadOnly(read, candidate, [...seen, file]);
    });
  } catch {
    return false;
  }
}
function options(runner, args) {
  const table = FLAGS[runner];
  const script = { runner, projects: [] };
  let positional = 0;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (!arg.startsWith("-")) {
      if (positional++ === 0 && index === 0 && table.subcommands.has(arg)) continue;
      refuse(`passes \`${arg}\` to ${runner}, which filters the tests it runs`);
    }
    const match = /^--?([^=]+)(?:=(.*))?$/.exec(arg);
    const raw = match?.[1] ?? "";
    const inline = match?.[2];
    const name = raw.startsWith("no-") ? raw.slice(3).replace(/-([a-z])/g, (_, c) => c.toUpperCase()) : raw;
    if (runner === "vitest" && name.startsWith("coverage.")) continue;
    if (runner === "jest" && name === "ci") {
      if (inline !== void 0) refuse(`passes \`${arg}\` to jest, which Sniff cannot preserve`);
      script.ci = !raw.startsWith("no-");
      continue;
    }
    if (table.booleans.has(name)) continue;
    const value = () => {
      if (inline !== void 0) return inline;
      const next = args[index + 1];
      if (next === void 0 || next.startsWith("-"))
        refuse(`passes \`${arg}\` to ${runner} without a value`);
      index++;
      return next;
    };
    if (table.values.has(name)) {
      value();
      continue;
    }
    const key = table.pass[raw];
    if (!key) refuse(`passes \`${arg}\` to ${runner}, which Sniff cannot preserve`);
    const selected = value();
    if (key === "projects") script.projects.push(selected);
    else if (script[key] !== void 0)
      refuse(`passes \`--${raw}\` to ${runner} more than once`);
    else script[key] = selected;
  }
  return script;
}
function resolveTestScript(scripts, read) {
  const script = scripts?.test;
  if (script === void 0) return void 0;
  try {
    if (typeof script !== "string") refuse("is not a string");
    const leaves = expand({ ...scripts }, ["test"], [], 0, []);
    const runners = leaves.filter(
      (leaf2) => "runner" in leaf2
    );
    if (runners.length === 0) refuse("does not run Vitest, Jest or Mocha");
    if (runners.length > 1) refuse("runs the test runner more than once");
    const [leaf] = runners;
    for (const step of leaves.slice(0, leaves.indexOf(leaf))) {
      if (!("tool" in step)) continue;
      if (!step.readOnly)
        refuse(
          `runs \`${step.tool}\` before the tests, and Sniff cannot show it leaves their inputs unchanged`
        );
      if (step.tsconfig !== void 0 && !tsconfigReadOnly(read, step.tsconfig))
        refuse(
          `runs \`${step.tool}\` before the tests, and Sniff cannot show from ${step.tsconfig} that it writes no build information`
        );
    }
    return options(leaf?.runner, leaf?.args ?? []);
  } catch (error) {
    if (error instanceof Refusal) return { reason: `The test script ${error.message}.` };
    if (error instanceof SyntaxError)
      return { reason: "The test script uses an invalid script pattern." };
    throw error;
  }
}
function readProjectFile(cwd) {
  return (file) => {
    const path3 = join4(cwd, file);
    return existsSync3(path3) ? readFileSync5(path3, "utf8") : void 0;
  };
}
function isPlainScript(script) {
  return script.config === void 0 && script.root === void 0 && script.dir === void 0 && script.projects.length === 0;
}
function projectTestScript(cwd, runner) {
  const packagePath = join4(cwd, "package.json");
  if (!existsSync3(packagePath)) return { runner, projects: [] };
  const parsed = external_exports.object({ scripts: external_exports.record(external_exports.string(), external_exports.unknown()).optional() }).safeParse(JSON.parse(readFileSync5(packagePath, "utf8")));
  if (!parsed.success) throw new Error("Cannot read the runner's package configuration");
  const script = resolveTestScript(parsed.data.scripts, readProjectFile(cwd));
  if (!script) return { runner, projects: [] };
  if ("reason" in script) throw new Error(script.reason);
  if (script.runner !== runner)
    throw new Error(`The test script runs ${script.runner}, not ${runner}.`);
  return script;
}
function vitestOptions(script) {
  return Object.fromEntries(
    Object.entries({
      config: script.config,
      project: script.projects.length ? script.projects : void 0,
      root: script.root,
      dir: script.dir
    }).filter((entry) => entry[1] !== void 0)
  );
}
function jestOptions(script) {
  return [
    ...script.config === void 0 ? [] : [`--config=${script.config}`],
    ...script.ci === void 0 ? [] : [script.ci ? "--ci" : "--no-ci"],
    ...script.root === void 0 ? [] : [`--rootDir=${script.root}`]
  ];
}

// ../cli/src/census/js.ts
var helper = (name) => fileURLToPath2(new URL(`../../census/${name}`, import.meta.url));
var nonnegative = external_exports.number().int().nonnegative().safe();
var factSchema = external_exports.object({
  tests: external_exports.array(
    external_exports.object({
      identity: external_exports.string().nullable(),
      registration: external_exports.object({
        startLine: external_exports.number().int().positive().safe(),
        endLine: external_exports.number().int().positive().safe()
      }).refine((range) => range.startLine <= range.endLine).nullable(),
      unsupported: external_exports.boolean()
    })
  ),
  unknownRegistrations: external_exports.boolean(),
  collectionUnsupported: external_exports.boolean(),
  sourceWrites: external_exports.array(external_exports.string().refine(path2.isAbsolute)).nullable()
});
var factWorker = `
import { readFileSync } from 'node:fs';
const input = JSON.parse(readFileSync(0, 'utf8'));
const { scanCensusFacts } = await import(input.analyzer);
const { readCensusModule } = await import(input.resolver);
const facts = scanCensusFacts(input.source, input.file, input.cwd,
  specifier => readCensusModule(input.file, input.cwd, specifier));
process.stdout.write(JSON.stringify(facts));
`;
var location = external_exports.object({ line: external_exports.number().int().positive() }).nullable().optional();
var vitestReport = external_exports.object({
  suiteAssertionFailed: external_exports.boolean(),
  tests: external_exports.array(
    external_exports.object({
      file: external_exports.string(),
      name: external_exports.string(),
      identity: external_exports.string(),
      status: external_exports.enum(["passed", "failed", "skipped", "todo"]),
      assertions: nonnegative.nullable(),
      line: external_exports.number().int().positive().nullable(),
      fileUnobservable: external_exports.boolean(),
      nativeAssertionDuringTest: external_exports.boolean().optional(),
      unattributedNativeAssertion: external_exports.boolean().optional()
    })
  ),
  focused: external_exports.array(
    external_exports.object({
      file: external_exports.string(),
      name: external_exports.string().nullable(),
      identity: external_exports.string(),
      line: external_exports.number().int().positive().nullable()
    })
  )
});
var jestReport = external_exports.object({
  success: external_exports.boolean(),
  wasInterrupted: external_exports.boolean(),
  numRuntimeErrorTestSuites: nonnegative,
  testResults: external_exports.array(
    external_exports.object({
      name: external_exports.string(),
      status: external_exports.string(),
      message: external_exports.string().optional(),
      assertionResults: external_exports.array(
        external_exports.object({
          ancestorTitles: external_exports.array(external_exports.string()),
          title: external_exports.string(),
          fullName: external_exports.string(),
          status: external_exports.enum(["passed", "failed", "pending", "todo"]),
          numPassingAsserts: nonnegative.optional(),
          location
        })
      )
    })
  )
});
var jestObservation = external_exports.object({
  file: external_exports.string(),
  hasFocusedTests: external_exports.boolean(),
  focused: external_exports.array(external_exports.object({ name: external_exports.string(), identity: external_exports.string() })),
  cases: external_exports.array(external_exports.object({ identity: external_exports.string(), failing: external_exports.boolean() })),
  concurrent: external_exports.boolean(),
  beforeAll: external_exports.boolean(),
  hookFailed: external_exports.boolean(),
  hookAssertionFailures: external_exports.array(external_exports.string()),
  suiteAssertionFailed: external_exports.boolean(),
  afterAllAssertionFailed: external_exports.boolean(),
  nativeAssertion: external_exports.boolean(),
  nativeAssertionTests: external_exports.array(external_exports.string()),
  nativeInstrumentation: external_exports.boolean()
});
var jestConfig = external_exports.object({
  version: external_exports.string(),
  configs: external_exports.array(
    external_exports.object({
      testEnvironment: external_exports.string(),
      testRunner: external_exports.string(),
      runner: external_exports.string(),
      cacheDirectory: external_exports.string(),
      setupFiles: external_exports.unknown().optional(),
      setupFilesAfterEnv: external_exports.array(external_exports.string()),
      moduleNameMapper: external_exports.unknown().optional(),
      transform: external_exports.unknown().optional(),
      globals: external_exports.unknown().optional(),
      resolver: external_exports.string().nullable().optional()
    })
  ),
  globalConfig: external_exports.object({
    testNamePattern: external_exports.unknown().optional(),
    shard: external_exports.unknown().optional(),
    onlyChanged: external_exports.unknown().optional(),
    onlyFailures: external_exports.unknown().optional(),
    testResultsProcessor: external_exports.unknown().optional()
  })
});
function unverified(reason) {
  return { tests: [], focused: [], state: "unverified", reason };
}
function removeScratch2(directory, expired) {
  try {
    rmSync3(directory, { recursive: true, force: true });
  } catch (error) {
    if (expired)
      throw new BudgetExceeded(`${expired.message} Cleanup failed: ${error.message}`);
    throw error;
  }
}
function readJson(file) {
  return JSON.parse(readFileSync6(file, "utf8"));
}
function run(command, args, cwd, budget, env = process.env) {
  return spawnWithBudget(
    process.execPath,
    [command, ...args],
    {
      cwd,
      env,
      encoding: "utf8",
      timeout: 12e4,
      maxBuffer: 16 * 1024 * 1024,
      killSignal: "SIGKILL"
    },
    budget
  );
}
function within(root, file) {
  const relative7 = path2.relative(root, file);
  return relative7 === "" || !relative7.startsWith(`..${path2.sep}`) && relative7 !== ".." && !path2.isAbsolute(relative7);
}
function sourceUnchanged(file, source) {
  try {
    return readFileSync6(file, "utf8") === source;
  } catch {
    return false;
  }
}
function canonicalWriteTarget(target) {
  const missing = [];
  let current = target;
  for (; ; ) {
    try {
      return path2.resolve(realpathSync3(current), ...missing);
    } catch (error) {
      if (error.code !== "ENOENT") return null;
      try {
        lstatSync2(current);
        return null;
      } catch (statError) {
        if (statError.code !== "ENOENT") return null;
      }
      const parent = path2.dirname(current);
      if (parent === current) return null;
      missing.unshift(path2.basename(current));
      current = parent;
    }
  }
}
function scanFacts(source, file, cwd, budget) {
  const direct = () => scanCensusFacts(source, file, cwd, (specifier) => readCensusModule(file, cwd, specifier));
  if (!budget) return direct();
  budget.check();
  if (import.meta.url.endsWith(".ts")) {
    let compiled = false;
    try {
      const dependencies = [
        ["./js-attribution.ts", "../../dist/census/js-attribution.js"],
        ["../weakening/js.ts", "../../dist/weakening/js.js"],
        ["../budget.ts", "../../dist/budget.js"],
        ["../diff.ts", "../../dist/diff.js"]
      ];
      compiled = !dependencies.some(
        ([input, output]) => statSync2(new URL(input ?? "", import.meta.url)).mtimeMs > statSync2(new URL(output ?? "", import.meta.url)).mtimeMs
      );
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
    }
    if (!compiled) {
      const result2 = direct();
      budget.check();
      return result2;
    }
  }
  const result = spawnWithBudget(
    process.execPath,
    ["--input-type=module", "--eval", factWorker],
    {
      cwd,
      encoding: "utf8",
      input: JSON.stringify({
        source,
        file,
        cwd,
        analyzer: new URL("../../dist/weakening/js.js", import.meta.url).href,
        resolver: new URL("../../dist/census/js-attribution.js", import.meta.url).href
      }),
      maxBuffer: 16 * 1024 * 1024
    },
    budget
  );
  if (result.error || result.status !== 0) throw result.error ?? new Error("Census scan failed");
  const parsed = factSchema.nullable().safeParse(JSON.parse(result.stdout));
  return parsed.success ? parsed.data : null;
}
function sourceEvidence(file, cwd, budget) {
  const source = readFileSync6(file, "utf8");
  const fallback = scanFacts(source, file, cwd, budget);
  let writes = !fallback || fallback.sourceWrites === null ? null : [];
  for (const target of fallback?.sourceWrites ?? []) {
    const resolved = canonicalWriteTarget(target);
    if (!resolved) {
      writes = null;
      break;
    }
    writes?.push(resolved);
  }
  return { fallback, writes, realFile: realpathSync3(file), source };
}
function mayWriteSource(evidence, file) {
  return Boolean(evidence && (evidence.writes === null || evidence.writes.includes(file)));
}
function runVitest(cwd, files, directory, script, budget) {
  const require2 = createRequire3(path2.join(cwd, "package.json"));
  const pkgPath = require2.resolve("vitest/package.json");
  const pkg = external_exports.object({ version: external_exports.string() }).parse(readJson(pkgPath));
  if (!/^5\./.test(pkg.version))
    return unverified("Unsupported Vitest major version; Vitest 5 is required");
  const output = path2.join(directory, "vitest.json");
  const driver = helper("vitest-driver.mjs");
  const setup = helper("vitest-setup.mjs");
  if (!existsSync4(driver) || !existsSync4(setup))
    return unverified("Vitest census helpers are missing");
  const evidence = new Map(
    [...files.keys()].map((file) => [file, sourceEvidence(file, cwd, budget)])
  );
  const result = run(driver, [], cwd, budget, {
    ...process.env,
    SNIFF_CENSUS_INPUT: JSON.stringify({
      runner: require2.resolve("vitest/node"),
      files: [...files.keys()],
      options: vitestOptions(script),
      output
    }),
    SNIFF_CENSUS_VITEST_API: path2.join(path2.dirname(pkgPath), "dist/index.js")
  });
  if (result.error || result.status !== 0 || !existsSync4(output)) {
    return unverified("Vitest could not complete census collection");
  }
  const raw = readJson(output);
  const parsed = vitestReport.safeParse(raw);
  if (!parsed.success) {
    const message = external_exports.object({ error: external_exports.string() }).safeParse(raw);
    const known = /* @__PURE__ */ new Set([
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
      "Vitest caches could not be isolated"
    ]);
    return unverified(
      message.success && (known.has(message.data.error) || message.data.error.startsWith("Vitest project ")) ? message.data.error : "Vitest returned incomplete census evidence"
    );
  }
  if (parsed.data.tests.some((test) => !files.has(test.file)) || parsed.data.focused.some((item) => !files.has(item.file))) {
    return unverified("Vitest returned invalid file or assertion evidence");
  }
  const tests = [];
  for (const file of files.keys()) {
    const fileTests = parsed.data.tests.filter((test) => test.file === file);
    const source = evidence.get(file);
    const realFile = source?.realFile ?? file;
    const masks = matchCensusFacts(
      source?.fallback ?? null,
      fileTests.map((test) => ({
        identity: test.identity,
        line: test.line,
        unsupported: test.nativeAssertionDuringTest || test.status === "passed" && test.assertions === null
      }))
    );
    const unobservable = fileTests.some((test) => test.fileUnobservable) || !source || !sourceUnchanged(file, source.source) || mayWriteSource(source, realFile) || fileTests.some((test) => test.unattributedNativeAssertion) && !source?.fallback?.collectionUnsupported || [...evidence.entries()].some(
      ([other, item]) => other !== file && mayWriteSource(item, realFile)
    );
    for (const [index, test] of fileTests.entries()) {
      tests.push({
        file: files.get(file),
        name: test.name,
        identity: test.identity,
        status: test.status,
        assertions: unobservable || masks.has(index) || test.status !== "passed" ? null : test.assertions,
        line: test.line
      });
    }
  }
  const focused = parsed.data.focused.map((item) => ({
    ...item,
    file: files.get(item.file)
  }));
  const failed = parsed.data.suiteAssertionFailed || tests.some((test) => test.status === "failed");
  return {
    tests,
    focused,
    state: failed ? "failed" : "ok",
    reason: failed ? "Vitest tests failed" : null
  };
}
function runJest(cwd, files, directory, script, budget) {
  const require2 = createRequire3(path2.join(cwd, "package.json"));
  const binary = require2.resolve("jest/bin/jest");
  const jestRequire = createRequire3(binary);
  let standardEnvironment;
  try {
    standardEnvironment = jestRequire.resolve("jest-environment-node");
  } catch {
  }
  const evidence = new Map(
    [...files.keys()].map((file) => [file, sourceEvidence(file, cwd, budget)])
  );
  const cacheDirectory = path2.join(directory, "jest-cache");
  const cacheOptions = [...jestOptions(script), "--no-cache", `--cacheDirectory=${cacheDirectory}`];
  const configResult = run(binary, ["--showConfig", "--runInBand", ...cacheOptions], cwd, budget);
  if (configResult.error || configResult.status !== 0)
    return unverified("Jest configuration could not be loaded");
  const config = jestConfig.safeParse(JSON.parse(configResult.stdout));
  if (config.success && config.data.configs.length > 1)
    return unverified(
      `Jest configuration defines ${config.data.configs.length} projects; the census supports a single Jest project`
    );
  if (!config.success || config.data.configs.length !== 1)
    return unverified("Jest project configuration is unsupported");
  if (!/^(?:29|30)\./.test(config.data.version))
    return unverified("Unsupported Jest major version; Jest 29 or 30 is required");
  const project = config.data.configs[0];
  if (!project?.testRunner.replaceAll("\\", "/").includes("/jest-circus/") || !project.runner.replaceAll("\\", "/").includes("/jest-runner/") || path2.resolve(project.cacheDirectory) !== cacheDirectory || Object.values(config.data.globalConfig).some(Boolean)) {
    return unverified("Jest runner or selection configuration cannot be observed safely");
  }
  const transformSafe = (file) => safeJestTransform({
    cwd,
    file,
    transform: project.transform,
    globals: project.globals,
    jestBinary: binary
  });
  const initialTransforms = new Map([...files.keys()].map((file) => [file, transformSafe(file)]));
  let assertionCountsSupported = false;
  try {
    const circusRequire = createRequire3(project.testRunner);
    const circus = external_exports.object({ version: external_exports.string() }).parse(readJson(circusRequire.resolve("jest-circus/package.json")));
    const version = /^(\d+)\.(\d+)\.(\d+)(?:$|[+-])/.exec(circus.version);
    if (version) {
      const major = Number(version[1]);
      const minor = Number(version[2]);
      const patch = Number(version[3]);
      assertionCountsSupported = major === 30 || major === 29 && (minor > 4 || minor === 4 && patch >= 1);
    }
  } catch {
  }
  const environment = helper("jest-environment.cjs");
  const setup = helper("jest-setup.cjs");
  const resolver = helper("jest-resolver.cjs");
  if (!existsSync4(environment) || !existsSync4(setup) || !existsSync4(resolver))
    return unverified("Jest census helper is missing");
  const output = path2.join(directory, "jest.json");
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
      ...!project.resolver ? [`--resolver=${resolver}`] : [],
      ...[setup, ...project.setupFilesAfterEnv].map((file) => `--setupFilesAfterEnv=${file}`),
      "--",
      ...files.keys()
    ],
    cwd,
    budget,
    {
      ...process.env,
      SNIFF_CENSUS_ENVIRONMENT: project.testEnvironment,
      SNIFF_CENSUS_OUTPUT: directory,
      SNIFF_CENSUS_ACTIVE_FILE: void 0
    }
  );
  if (result.error || !existsSync4(output))
    return unverified("Jest could not complete census collection");
  const report = jestReport.safeParse(readJson(output));
  if (!report.success || report.data.wasInterrupted) {
    return unverified("Jest returned incomplete or invalid test results");
  }
  if (report.data.testResults.length !== files.size || new Set(report.data.testResults.map((file) => file.name)).size !== files.size || report.data.testResults.some((file) => !files.has(file.name))) {
    return unverified("Jest did not report exactly the requested test files");
  }
  const tests = [];
  const focused = [];
  let emptyFiles = 0;
  let afterAllFailures = 0;
  let suiteAssertionFailed = false;
  for (const file of report.data.testResults) {
    const key = createHash("sha256").update(file.name).digest("hex");
    const observationPath = path2.join(directory, `${key}.json`);
    if (!existsSync4(observationPath)) {
      const failure = stripVTControlCharacters(file.message ?? "").split("\n").map((line) => line.trim()).find((line) => line && !line.startsWith("\u25CF"));
      const name = files.get(file.name) ?? path2.basename(file.name);
      if (failure?.includes("Jest census environment was not installed"))
        return unverified(
          `Jest ran ${name} in another test environment, such as one selected with @jest-environment, which the census cannot instrument`
        );
      if (!failure) return unverified("Jest Circus focus instrumentation did not run");
      process.stderr.write(`Sniff: Jest could not run ${name}: ${failure}
`);
      return unverified(`Jest could not load ${name}; see the local Sniff output for Jest's error`);
    }
    const observation = jestObservation.safeParse(readJson(observationPath));
    if (!observation.success || observation.data.file !== file.name || observation.data.hasFocusedTests !== observation.data.focused.length > 0) {
      return unverified("Jest Circus focus evidence was incomplete");
    }
    if (observation.data.hookFailed) return unverified("A Jest test hook failed");
    if (observation.data.cases.length !== file.assertionResults.length || file.assertionResults.some(
      (test, index) => observation.data.cases[index]?.identity !== JSON.stringify([...test.ancestorTitles, test.title])
    )) {
      return unverified("Jest Circus case evidence was incomplete");
    }
    if (observation.data.afterAllAssertionFailed) afterAllFailures++;
    suiteAssertionFailed ||= observation.data.suiteAssertionFailed;
    if (observation.data.hookAssertionFailures.some(
      (name) => !file.assertionResults.some((test) => test.fullName === name && test.status === "failed")
    )) {
      return unverified("Jest hook assertion failure evidence was incomplete");
    }
    const repoFile = files.get(file.name);
    const fileEvidence = evidence.get(file.name);
    if (!fileEvidence) return unverified("Jest source attribution evidence was incomplete");
    const { fallback } = fileEvidence;
    const otherSourcesSafe = [...evidence.entries()].every(
      ([name, item]) => name === file.name || !mayWriteSource(item, fileEvidence.realFile) && initialTransforms.get(name) && transformSafe(name) && sourceUnchanged(name, item.source)
    );
    const attributable = otherSourcesSafe && Array.isArray(project.setupFiles) && project.setupFiles.length === 0 && project.setupFilesAfterEnv.length === 0 && Array.isArray(project.moduleNameMapper) && project.moduleNameMapper.length === 0 && initialTransforms.get(file.name) && transformSafe(file.name) && sourceUnchanged(file.name, fileEvidence.source) && !mayWriteSource(fileEvidence, fileEvidence.realFile) && standardEnvironment !== void 0 && project.testEnvironment === standardEnvironment && (!observation.data.nativeAssertion || fallback?.collectionUnsupported === true) && !observation.data.concurrent && !project.resolver && !existsSync4(path2.join(directory, "unsupported-all")) && !existsSync4(path2.join(directory, `unsupported-${key}`));
    const masks = matchCensusFacts(
      fallback,
      file.assertionResults.map((test) => ({
        identity: JSON.stringify([...test.ancestorTitles, test.title]),
        line: test.location?.line ?? null,
        unsupported: observation.data.nativeAssertionTests.includes(
          JSON.stringify([...test.ancestorTitles, test.title])
        ) || test.status === "passed" && test.numPassingAsserts === void 0
      }))
    );
    for (const item of observation.data.focused)
      focused.push({ file: repoFile, ...item, line: null });
    for (const [index, test] of file.assertionResults.entries()) {
      const expectedFailure = observation.data.cases[index]?.failing;
      const status = test.status === "pending" || test.status === "passed" && expectedFailure ? "skipped" : test.status;
      tests.push({
        file: repoFile,
        name: test.fullName,
        identity: JSON.stringify([...test.ancestorTitles, test.title]),
        status,
        assertions: assertionCountsSupported && observation.data.nativeInstrumentation && attributable && !masks.has(index) && !observation.data.nativeAssertionTests.includes(
          JSON.stringify([...test.ancestorTitles, test.title])
        ) && !observation.data.concurrent && !observation.data.hookAssertionFailures.includes(test.fullName) && !project.resolver && !existsSync4(path2.join(directory, "unsupported-all")) && !existsSync4(path2.join(directory, `unsupported-${key}`)) && status === "passed" ? test.numPassingAsserts ?? null : null,
        line: test.location?.line ?? null
      });
    }
    if (file.status === "failed" && !file.assertionResults.some((test) => test.status === "failed")) {
      if (observation.data.afterAllAssertionFailed) {
        continue;
      }
      if (file.assertionResults.length === 0 && file.message?.includes("Your test suite must contain at least one test.") && !observation.data.hasFocusedTests) {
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
    reason: failed ? "Jest tests failed" : null
  };
}
function runJsCensus(request) {
  let directory;
  let expired;
  try {
    request.budget?.check();
    const root = realpathSync3(request.root);
    const cwd = realpathSync3(request.cwd);
    if (!within(root, cwd) || !statSync2(cwd).isDirectory())
      return unverified("Project directory is outside the repository");
    let script;
    try {
      script = projectTestScript(cwd, request.runner);
    } catch (error) {
      return unverified(error.message);
    }
    const files = /* @__PURE__ */ new Map();
    for (const file of request.files) {
      if (!file || file.includes("\\") || path2.posix.isAbsolute(file) || path2.posix.normalize(file) !== file || file === ".." || file.startsWith("../")) {
        return unverified("Test file paths must be repository-relative POSIX paths");
      }
      const absolute = path2.resolve(root, file);
      if (!within(root, absolute) || !within(root, realpathSync3(absolute)) || !statSync2(absolute).isFile() || files.has(absolute)) {
        return unverified("Test files must be unique existing files inside the repository");
      }
      files.set(absolute, file);
    }
    if (!files.size) return { tests: [], focused: [], state: "ok", reason: null };
    directory = mkdtempSync3(path2.join(tmpdir3(), "sniff-js-census-"));
    const result = request.runner === "vitest" ? runVitest(cwd, files, directory, script, request.budget) : runJest(cwd, files, directory, script, request.budget);
    request.budget?.check();
    return result;
  } catch (error) {
    if (error instanceof BudgetExceeded) {
      expired = error;
      throw error;
    }
    return unverified("Runner, configuration, files, or census evidence could not be accessed");
  } finally {
    if (directory) removeScratch2(directory, expired);
  }
}

// ../cli/src/census/mocha.ts
import {
  existsSync as existsSync5,
  lstatSync as lstatSync3,
  mkdtempSync as mkdtempSync4,
  readdirSync as readdirSync3,
  readFileSync as readFileSync7,
  realpathSync as realpathSync4,
  rmSync as rmSync4
} from "node:fs";
import { createRequire as createRequire4 } from "node:module";
import { tmpdir as tmpdir4 } from "node:os";
import { dirname as dirname3, isAbsolute as isAbsolute3, join as join5, relative as relative3, sep as sep3 } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var mochaReport = external_exports.object({
  tests: external_exports.array(
    external_exports.object({
      file: external_exports.string(),
      name: external_exports.string(),
      identity: external_exports.string(),
      status: external_exports.enum(["passed", "failed", "skipped"]),
      assertions: external_exports.null(),
      line: external_exports.null()
    })
  ),
  focused: external_exports.array(
    external_exports.object({ file: external_exports.string(), name: external_exports.string(), identity: external_exports.string(), line: external_exports.null() })
  ),
  mutationSafe: external_exports.boolean(),
  state: external_exports.enum(["ok", "failed", "unverified"]),
  reason: external_exports.string().nullable()
});
function inside(root, file) {
  const local = relative3(root, file);
  return local === "" || local !== ".." && !local.startsWith(`..${sep3}`) && !isAbsolute3(local);
}
function present(file) {
  return lstatSync3(file, { throwIfNoEntry: false }) !== void 0;
}
function removeScratch3(directory, expired) {
  try {
    rmSync4(directory, { recursive: true, force: true });
  } catch (error) {
    if (expired)
      throw new BudgetExceeded(`${expired.message} Cleanup failed: ${error.message}`);
    throw error;
  }
}
function selection(root, cwd, budget, originRoot) {
  budget?.check();
  root = realpathSync4(root);
  cwd = realpathSync4(cwd);
  if (!inside(root, cwd)) throw new Error("Mocha project directory is outside the repository");
  if (process.env.MOCHA_OPTIONS?.trim())
    throw new Error("Mocha environment options cannot be verified");
  const manifestPath = join5(cwd, "package.json");
  const manifest = external_exports.object({
    mocha: external_exports.unknown().optional(),
    scripts: external_exports.record(external_exports.string(), external_exports.unknown()).optional()
  }).parse(JSON.parse(readFileSync7(manifestPath, "utf8")));
  if (manifest.mocha !== void 0) {
    throw new Error("Mocha configuration in package.json cannot be verified");
  }
  if (manifest.scripts?.pretest !== void 0 || manifest.scripts?.posttest !== void 0) {
    throw new Error("Mocha pretest or posttest scripts cannot be verified");
  }
  const script = resolveTestScript(manifest.scripts, readProjectFile(cwd));
  if (!script) throw new Error("The project has no Mocha test script");
  if ("reason" in script) throw new Error(script.reason);
  if (script.runner !== "mocha")
    throw new Error(`The test script runs ${script.runner}, not mocha.`);
  if (!isPlainScript(script)) {
    throw new Error(
      "The Mocha test script selects files or options Sniff's Mocha census does not model"
    );
  }
  for (const start of [cwd, ...originRoot ? [dirname3(realpathSync4(originRoot))] : []]) {
    for (let dir = start; ; dir = dirname3(dir)) {
      budget?.check();
      if (["js", "cjs", "mjs", "json", "jsonc", "yaml", "yml"].some(
        (extension) => present(join5(dir, `.mocharc.${extension}`))
      ) || present(join5(dir, "mocha.opts"))) {
        throw new Error("Mocha configuration cannot be verified");
      }
      if (dir === dirname3(dir)) break;
    }
  }
  let dependencyDir = cwd;
  while (!existsSync5(join5(dependencyDir, "node_modules", "mocha", "package.json"))) {
    if (dependencyDir === root || !inside(root, dependencyDir)) {
      throw new Error("The Mocha dependency is not installed in the repository");
    }
    dependencyDir = dirname3(dependencyDir);
  }
  const require2 = createRequire4(manifestPath);
  const metadata = external_exports.object({ version: external_exports.string() }).parse(JSON.parse(readFileSync7(require2.resolve("mocha/package.json"), "utf8")));
  if (!/^11\./.test(metadata.version))
    throw new Error("Unsupported Mocha version; Mocha 11 is required");
  const testDir = join5(cwd, "test");
  if (!lstatSync3(testDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("Mocha default test directory could not be verified");
  }
  const files = readdirSync3(testDir, { withFileTypes: true }).filter((entry) => !entry.name.startsWith(".") && /\.(?:js|cjs|mjs)$/.test(entry.name)).map((entry) => {
    const file = join5(testDir, entry.name);
    if (!entry.isFile() || realpathSync4(file) !== file)
      throw new Error("Mocha test files must be regular files inside the snapshot");
    return file;
  });
  if (!files.length) throw new Error("Mocha did not discover any test files");
  return { root, files, runner: require2.resolve("mocha") };
}
function discoverMochaFiles(request) {
  const { root, files } = selection(request.root, request.cwd, request.budget, request.originRoot);
  const selected = new Set(files);
  return request.files.filter((file) => {
    const absolute = join5(root, file);
    if (!inside(root, absolute) || realpathSync4(absolute) !== absolute) {
      throw new Error("Affected files must resolve to their snapshot paths");
    }
    return selected.has(absolute);
  });
}
function listMochaFiles(request) {
  const { root, files } = selection(request.root, request.cwd, request.budget, request.originRoot);
  return files.map((file) => relative3(root, file).split(sep3).join("/"));
}
function verifyMochaMutationSelection(request, { checkNested = true } = {}) {
  const { root, files } = selection(request.root, request.cwd, request.budget, request.originRoot);
  const require2 = createRequire4(join5(request.cwd, "package.json"));
  for (const name of ["@stryker-mutator/core", "@stryker-mutator/mocha-runner"]) {
    let metadata;
    try {
      metadata = require2.resolve(`${name}/package.json`);
    } catch {
      continue;
    }
    const version = external_exports.object({ version: external_exports.string() }).parse(JSON.parse(readFileSync7(metadata, "utf8")));
    if (version.version !== "10.1.1") {
      throw new Error("Unsupported Stryker or Mocha runner version for verified selection");
    }
  }
  const configNames = ["stryker.conf", ".stryker.conf", "stryker.config", ".stryker.config"];
  if (configNames.some(
    (name) => ["json", "js", "mjs", "cjs"].some(
      (extension) => present(join5(request.cwd, `${name}.${extension}`))
    )
  ) || present(join5(request.cwd, "test", "mocha.opts"))) {
    throw new Error("Stryker or Mocha options cannot be verified");
  }
  if (files.some((file) => !file.endsWith(".js"))) {
    throw new Error("Mocha and Stryker select different test extensions");
  }
  const selected = files.map((file) => relative3(root, file).split(sep3).join("/"));
  if (!checkNested) return selected;
  const visit = (dir) => {
    request.budget?.check();
    for (const entry of readdirSync3(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const file = join5(dir, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error("Stryker test selection contains a symlink");
      }
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && entry.name.endsWith(".js")) {
        throw new Error("Mocha and Stryker select different test files");
      }
    }
  };
  for (const entry of readdirSync3(join5(request.cwd, "test"), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isSymbolicLink()) throw new Error("Stryker test selection contains a symlink");
    if (entry.isDirectory()) visit(join5(request.cwd, "test", entry.name));
  }
  return selected;
}
function runMochaCensus(request) {
  const unverified3 = (reason) => ({
    tests: [],
    focused: [],
    mutationSafe: false,
    state: "unverified",
    reason
  });
  let directory;
  let expired;
  try {
    const selected = selection(request.root, request.cwd, request.budget, request.originRoot);
    const wanted = new Map(
      request.files.map((file) => {
        if (!file || file.includes("\\") || isAbsolute3(file) || file.split("/").includes("..")) {
          throw new Error("Mocha test paths must be repository-relative");
        }
        return [join5(selected.root, file), file];
      })
    );
    if (wanted.size !== request.files.length || [...wanted.keys()].some((file) => !selected.files.includes(file))) {
      return unverified3("Affected files are not uniquely selected by Mocha");
    }
    directory = mkdtempSync4(join5(tmpdir4(), "sniff-mocha-census-"));
    const output = join5(directory, "census.json");
    const driver = fileURLToPath3(new URL("../../census/mocha-driver.cjs", import.meta.url));
    const result = spawnWithBudget(
      process.execPath,
      [driver],
      {
        cwd: request.cwd,
        env: {
          ...process.env,
          SNIFF_MOCHA_CENSUS: JSON.stringify({
            runner: selected.runner,
            files: selected.files,
            wanted: [...wanted.keys()],
            output
          })
        },
        encoding: "utf8",
        timeout: 12e4,
        maxBuffer: 16 * 1024 * 1024,
        killSignal: "SIGKILL"
      },
      request.budget
    );
    if (result.error || result.status !== 0 || !existsSync5(output)) {
      return unverified3("Mocha census did not complete");
    }
    const report = mochaReport.safeParse(JSON.parse(readFileSync7(output, "utf8")));
    if (!report.success) return unverified3("Mocha returned invalid census evidence");
    const allFiles = new Set(selected.files);
    if (report.data.tests.some((test) => !wanted.has(test.file)) || report.data.focused.some((focus) => !allFiles.has(focus.file))) {
      return unverified3("Mocha returned invalid file evidence");
    }
    return {
      ...report.data,
      tests: report.data.tests.map((test) => ({ ...test, file: wanted.get(test.file) })),
      focused: report.data.focused.map((focus) => ({
        ...focus,
        file: relative3(selected.root, focus.file).split(sep3).join("/")
      }))
    };
  } catch (error) {
    if (error instanceof BudgetExceeded) {
      expired = error;
      throw error;
    }
    return unverified3("Mocha runner, selection, or census evidence could not be verified");
  } finally {
    if (directory) removeScratch3(directory, expired);
  }
}

// ../cli/src/census/pytest.ts
import {
  existsSync as existsSync6,
  lstatSync as lstatSync4,
  mkdtempSync as mkdtempSync5,
  readFileSync as readFileSync8,
  realpathSync as realpathSync5,
  rmSync as rmSync5,
  statSync as statSync3
} from "node:fs";
import { tmpdir as tmpdir5 } from "node:os";
import { dirname as dirname4, isAbsolute as isAbsolute4, join as join6, relative as relative4, resolve as resolve3, sep as sep4 } from "node:path";
import { fileURLToPath as fileURLToPath4 } from "node:url";
var HELPER = fileURLToPath4(new URL("../../py/sniff_census.py", import.meta.url));
var reportSchema = external_exports.object({
  tests: external_exports.array(
    external_exports.object({
      file: external_exports.string(),
      name: external_exports.string().min(1),
      status: external_exports.enum(["passed", "failed", "skipped", "todo"]),
      assertions: external_exports.number().int().nonnegative().nullable(),
      line: external_exports.number().int().positive().nullable()
    })
  ),
  focused: external_exports.array(
    external_exports.object({
      file: external_exports.string(),
      name: external_exports.string().nullable(),
      line: external_exports.number().int().positive().nullable()
    })
  ),
  collectedFiles: external_exports.array(external_exports.string()),
  consideredFiles: external_exports.array(external_exports.string()),
  state: external_exports.enum(["ok", "failed", "unverified"]),
  reason: external_exports.string().nullable()
});
function unverified2(reason) {
  return { tests: [], focused: [], state: "unverified", reason };
}
function removeScratch4(directory, expired) {
  try {
    rmSync5(directory, { recursive: true, force: true });
  } catch (error) {
    if (expired)
      throw new BudgetExceeded(`${expired.message} Cleanup failed: ${error.message}`);
    throw error;
  }
}
function inside2(parent, child) {
  const path3 = relative4(parent, child);
  return path3 === "" || !isAbsolute4(path3) && path3 !== ".." && !path3.startsWith(`..${sep4}`);
}
function runPytestCensus(request) {
  request.budget?.check();
  if (request.files.length === 0) return { tests: [], focused: [], state: "ok", reason: null };
  let root;
  let cwd;
  let originRoot;
  let files;
  try {
    root = realpathSync5(request.root);
    cwd = realpathSync5(request.cwd);
    originRoot = realpathSync5(request.originRoot ?? root);
    if (!inside2(root, cwd) || !statSync3(cwd).isDirectory()) {
      return unverified2("pytest project directory is outside the repository");
    }
    if (new Set(request.files).size !== request.files.length) {
      return unverified2("pytest selected files contain duplicates");
    }
    files = request.files.map((path3) => {
      if (path3 === "" || path3.includes("\\") || path3.includes("\0") || path3.includes("::") || isAbsolute4(path3) || path3.split("/").some((part) => part === "" || part === "." || part === "..")) {
        throw new Error("invalid selected file");
      }
      const absolute = resolve3(root, path3);
      const real = realpathSync5(absolute);
      if (!inside2(cwd, real) || !inside2(root, real) || !statSync3(real).isFile() || real !== absolute) {
        throw new Error("unsafe selected file");
      }
      return absolute;
    });
  } catch {
    return unverified2("pytest selected files or project directory are invalid or unavailable");
  }
  let scratch;
  let expired;
  try {
    scratch = mkdtempSync5(join6(tmpdir5(), "sniff-pytest-census-"));
    const output = join6(scratch, "report.json");
    const venvExecutable = process.platform === "win32" ? "Scripts/python.exe" : "bin/python";
    const venvs = [];
    for (let directory = cwd; inside2(root, directory); directory = dirname4(directory)) {
      venvs.push(join6(originRoot, relative4(root, directory), ".venv"));
      if (originRoot !== root) venvs.push(join6(directory, ".venv"));
      if (directory === root) break;
    }
    const venv = venvs.find((path3) => lstatSync4(path3, { throwIfNoEntry: false }));
    const python = venv ? join6(venv, venvExecutable) : process.platform === "win32" ? "python" : "python3";
    if (venv && !existsSync6(python)) {
      return unverified2("pytest virtual environment has no usable Python interpreter");
    }
    const result = spawnWithBudget(
      python,
      [HELPER, output, root, originRoot, scratch, ...files],
      {
        cwd,
        encoding: "utf8",
        env: { ...process.env, PYTHONPYCACHEPREFIX: join6(scratch, "bytecode") },
        timeout: 3e5,
        killSignal: "SIGKILL",
        maxBuffer: 16 * 1024 * 1024
      },
      request.budget
    );
    if (result.error || result.signal || result.status !== 0) {
      return unverified2(
        "pytest could not start or complete; check the project's Python environment"
      );
    }
    const parsed = reportSchema.safeParse(JSON.parse(readFileSync8(output, "utf8")));
    request.budget?.check();
    if (!parsed.success) return unverified2("pytest returned an invalid census report");
    const report = parsed.data;
    const selected = new Set(request.files);
    if (report.tests.some((test) => !selected.has(test.file)) || report.focused.some((focus) => !selected.has(focus.file)) || report.collectedFiles.some((file) => !selected.has(file)) || report.consideredFiles.some((file) => !selected.has(file)) || report.collectedFiles.some((file) => !report.consideredFiles.includes(file)) || report.tests.some((test) => !report.collectedFiles.includes(test.file)) || report.state === "failed" && !report.tests.some((test) => test.status === "failed") || report.state === "ok" && report.tests.some((test) => test.status === "failed") || report.state !== "ok" && !report.reason) {
      return unverified2("pytest returned inconsistent census evidence");
    }
    return report;
  } catch (error) {
    if (error instanceof BudgetExceeded) {
      expired = error;
      throw error;
    }
    return unverified2("pytest census report could not be read");
  } finally {
    if (scratch) removeScratch4(scratch, expired);
  }
}

// ../cli/src/census/index.ts
function wireRun(run2) {
  return {
    ...run2,
    tests: run2.tests.map(
      ({ runner, ...test }) => runner === "mocha" ? test : { ...test, ...runner ? { runner } : {} }
    ),
    focused: run2.focused.map(
      ({ runner, ...focus }) => runner === "mocha" ? focus : { ...focus, ...runner ? { runner } : {} }
    )
  };
}
function runCensus(options2) {
  options2.budget?.check();
  const baseFiles = /* @__PURE__ */ new Set();
  const headFiles = /* @__PURE__ */ new Set();
  const baseCandidates = [];
  const headCandidates = [];
  const baseMochaSources = [];
  const headMochaSources = [];
  const baseUnknown = /* @__PURE__ */ new Set();
  const headUnknown = /* @__PURE__ */ new Set();
  const baseExplicitUnknown = /* @__PURE__ */ new Set();
  const headExplicitUnknown = /* @__PURE__ */ new Set();
  const configs = /* @__PURE__ */ new Set();
  for (const file of options2.files) {
    options2.budget?.check();
    const before = file.oldPath ?? file.path;
    const baseConfig = isTestRunnerConfig(before);
    const headConfig = isTestRunnerConfig(file.path);
    if (baseConfig || headConfig) configs.add(file.path);
    if (embeddedRunnerConfigChanged(options2, file)) configs.add(file.path);
    const baseClass = options2.classifyBase(before);
    const headClass = options2.classifyHead(file.path);
    if (!baseConfig && !headConfig && [baseClass, headClass].some(
      (item) => item?.language !== "py" && (item?.role === "source" || (file.status === "A" || file.status === "D") && item?.role === "test")
    )) {
      baseMochaSources.push(before);
      headMochaSources.push(file.path);
    }
    if (file.status !== "A" && (baseClass?.role === "test" || before.split("/").at(-1) === "conftest.py"))
      baseFiles.add(before);
    else if (file.status !== "A" && !baseConfig && options2.discoverJsBase && baseClass?.role === "source" && baseClass.language !== "py")
      baseCandidates.push(before);
    else if (file.status !== "A" && !baseConfig && !baseClass && (options2.matchesUnknownBase?.(before) || options2.discoverJsBase && !isEmbeddedMetadata(before))) {
      if (options2.matchesUnknownBase?.(before)) baseExplicitUnknown.add(before);
      else {
        baseCandidates.push(before);
        baseUnknown.add(before);
      }
    }
    if (file.status !== "D" && (headClass?.role === "test" || file.path.split("/").at(-1) === "conftest.py"))
      headFiles.add(file.path);
    else if (file.status !== "D" && !headConfig && options2.discoverJsHead && headClass?.role === "source" && headClass.language !== "py")
      headCandidates.push(file.path);
    else if (file.status !== "D" && !headConfig && !headClass && (options2.matchesUnknownHead?.(file.path) || options2.discoverJsHead && !isEmbeddedMetadata(file.path))) {
      if (options2.matchesUnknownHead?.(file.path)) headExplicitUnknown.add(file.path);
      else {
        headCandidates.push(file.path);
        headUnknown.add(file.path);
      }
    }
  }
  baseCandidates.splice(
    0,
    baseCandidates.length,
    ...needsDiscovery(options2.root, options2.base, false, baseCandidates, options2.budget)
  );
  headCandidates.splice(
    0,
    headCandidates.length,
    ...needsDiscovery(
      options2.root,
      options2.head,
      options2.workingTree,
      headCandidates,
      options2.budget
    )
  );
  baseMochaSources.splice(
    0,
    baseMochaSources.length,
    ...needsDiscovery(options2.root, options2.base, false, baseMochaSources, options2.budget)
  );
  headMochaSources.splice(
    0,
    headMochaSources.length,
    ...needsDiscovery(
      options2.root,
      options2.head,
      options2.workingTree,
      headMochaSources,
      options2.budget
    )
  );
  options2.budget?.check();
  if (baseFiles.size === 0 && headFiles.size === 0 && baseCandidates.length === 0 && headCandidates.length === 0 && baseMochaSources.length === 0 && headMochaSources.length === 0 && baseExplicitUnknown.size === 0 && headExplicitUnknown.size === 0 && configs.size === 0)
    return void 0;
  const withSnapshot = (head, workingTree, run2) => withCensusWorkspace(options2.root, options2.cwd, head, workingTree, run2, options2.budget);
  return withSnapshot(
    options2.base,
    false,
    (baseAt) => withSnapshot(options2.head, options2.workingTree, (headAt) => {
      const candidates = options2.mutation === false ? [] : options2.files.filter((file2) => {
        const classification = options2.classifyHead(file2.path);
        return classification?.role === "source" && classification.language !== "py" && strykerTargetPath(headAt.root, headAt.cwd, file2) !== void 0;
      });
      const baseSide = runSide(
        baseAt,
        baseFiles,
        baseCandidates,
        baseUnknown,
        baseExplicitUnknown,
        baseMochaSources,
        new Set(candidates.map((file2) => file2.oldPath ?? file2.path)),
        options2.root,
        options2.budget
      );
      const headSide = runSide(
        headAt,
        headFiles,
        headCandidates,
        headUnknown,
        headExplicitUnknown,
        headMochaSources,
        new Set(candidates.map((file2) => file2.path)),
        options2.root,
        options2.budget,
        options2.workingTree ? options2.root : void 0
      );
      for (const file2 of baseSide.mochaFiles) baseFiles.add(file2);
      for (const file2 of headSide.mochaFiles) headFiles.add(file2);
      if (options2.mutation !== false) {
        const targets = candidates.filter((file2) => !headFiles.has(file2.path));
        const verify = (side, paths) => {
          for (const group of side.mochaMutationGroups) {
            if (!group.sources.some((file2) => paths.has(file2))) continue;
            const reason = group.selectionError ?? (!group.mutationSafe ? "Mocha test titles cannot be distinguished by the Stryker runner." : void 0);
            if (!reason) continue;
            side.discoveryUnverified = true;
            if (side.evidence.state === "ok") side.evidence.state = "unverified";
            side.evidence.unverified ??= [];
            side.evidence.unverified.push(reason);
            side.evidence.reason = [side.evidence.reason, reason].filter(Boolean).join("; ");
          }
        };
        verify(baseSide, new Set(targets.map((file2) => file2.oldPath ?? file2.path)));
        verify(headSide, new Set(targets.map((file2) => file2.path)));
      }
      const {
        evidence: base,
        consideredFiles: baseConsidered,
        discoveryUnverified: baseUnverified,
        runnerIdentity: baseRunnerIdentity,
        mochaFiles: baseMochaFiles
      } = baseSide;
      const {
        evidence: head,
        consideredFiles: headConsidered,
        discoveryUnverified: headUnverified,
        runnerIdentity: headRunnerIdentity,
        mochaFiles: headMochaFiles
      } = headSide;
      const fixtureChanged = options2.files.some(
        (changed) => [changed.oldPath ?? changed.path, changed.path].some(
          (path3) => path3.split("/").at(-1) === "conftest.py"
        )
      );
      if (base.state === "ok" && head.state === "ok" && !baseConsidered.size && !headConsidered.size && !fixtureChanged && configs.size === 0)
        return void 0;
      const census = {
        assertionContract: ASSERTION_CONTRACT,
        base: wireRun(base),
        head: wireRun(head)
      };
      const findings = [];
      let matches;
      let error = null;
      const file = [
        ...headFiles,
        ...baseFiles,
        ...headCandidates,
        ...baseCandidates,
        ...headExplicitUnknown,
        ...baseExplicitUnknown,
        ...configs
      ][0] ?? ".";
      if (base.state !== "ok") {
        const message = `Base test census could not be verified: ${base.reason ?? "the test run was incomplete"}`;
        findings.push({
          rule: "census_unverified",
          severity: "warning",
          file,
          line: 1,
          test: null,
          detail: message
        });
        error = { code: "census_unverified", message };
      }
      if (head.state === "unverified" || head.unverified?.length) {
        const message = `Head test census could not be verified: ${head.unverified?.join("; ") || head.reason || "the test run was incomplete"}`;
        findings.push({
          rule: "census_unverified",
          severity: "warning",
          file,
          line: 1,
          test: null,
          detail: message
        });
        error ??= { code: "census_unverified", message };
      }
      if (head.state === "failed") {
        error = {
          code: "test_failed",
          message: `Head tests failed: ${head.reason ?? "see the test results"}`
        };
      }
      if (base.state === "ok" && head.state === "ok") {
        for (const changed of options2.files) {
          const before = changed.oldPath ?? changed.path;
          const isBaseTest = baseFiles.has(before);
          const isHeadTest = headFiles.has(changed.path);
          if (!isBaseTest && !isHeadTest) continue;
          const fixture = [before, changed.path].some(
            (path3) => path3.split("/").at(-1) === "conftest.py"
          );
          const noTests = !base.tests.some((test) => test.file === before) && !head.tests.some((test) => test.file === changed.path);
          const considered = baseConsidered.has(before) || headConsidered.has(changed.path);
          if (!fixture && (!noTests || !considered)) continue;
          const message = fixture ? "A changed pytest fixture can affect unchanged test files outside the census scope." : "The affected file contained no observed tests on either side; its effect on other files is unknown.";
          findings.push({
            rule: "census_unverified",
            severity: "warning",
            file: changed.path,
            line: 1,
            test: null,
            detail: message
          });
          error ??= { code: "census_unverified", message };
        }
      }
      for (const config of configs) {
        const message = "A changed test runner configuration can affect unchanged test files outside the census scope.";
        findings.push({
          rule: "census_unverified",
          severity: "warning",
          file: config,
          line: 1,
          test: null,
          detail: message
        });
        error ??= { code: "census_unverified", message };
      }
      if (base.state === "ok" && head.state === "ok") {
        matches = matchCensus(base, head, options2.files);
        const compared = compareCensus(base, head, options2.files, [], matches);
        findings.push(...compared);
        if (compared.some((finding) => finding.rule === "census_unverified")) {
          error = {
            code: "census_unverified",
            message: "Test identities could not be paired reliably."
          };
        }
      } else {
        findings.push(...assertionCountWarnings(base, head, options2.files));
        if (base.state === "ok" && head.focused.length > 0) {
          findings.push(
            ...compareCensus({ ...base, tests: [] }, { ...head, tests: [] }, options2.files)
          );
        }
      }
      options2.budget?.check();
      return {
        census,
        findings,
        error,
        baseTestFiles: baseFiles,
        headTestFiles: headFiles,
        unsafeToMutate: baseUnverified || headUnverified || configs.size > 0 || (baseMochaFiles.size > 0 || headMochaFiles.size > 0) && error?.code === "census_unverified",
        runnerIdentity: { base: baseRunnerIdentity, head: headRunnerIdentity },
        runs: { base, head },
        mochaFiles: /* @__PURE__ */ new Set([...baseMochaFiles, ...headMochaFiles]),
        matches
      };
    })
  );
}
function isEmbeddedMetadata(path3) {
  return ["package.json", "pyproject.toml", "tox.ini", "setup.cfg"].includes(posix2.basename(path3));
}
function embeddedRunnerConfigChanged(options2, file) {
  const beforePath = file.oldPath ?? file.path;
  const beforeName = posix2.basename(beforePath);
  const afterName = posix2.basename(file.path);
  const names = /* @__PURE__ */ new Set([beforeName, afterName]);
  if (!["package.json", "pyproject.toml", "tox.ini", "setup.cfg"].some((name) => names.has(name))) {
    return false;
  }
  try {
    const before = file.status === "A" ? "" : git(options2.root, ["show", `${options2.base}:${beforePath}`], options2.budget);
    const after = file.status === "D" ? "" : options2.workingTree ? readFileSync9(join7(options2.root, file.path), "utf8") : git(options2.root, ["show", `${options2.head}:${file.path}`], options2.budget);
    if (beforeName === "package.json" || afterName === "package.json") {
      const select = (text) => {
        if (!text) return { jest: null, mocha: null, scripts: {} };
        const pkg = external_exports.object({
          jest: external_exports.unknown().optional(),
          mocha: external_exports.unknown().optional(),
          scripts: external_exports.record(external_exports.string(), external_exports.unknown()).optional()
        }).parse(JSON.parse(text));
        const entries = Object.entries(pkg.scripts ?? {});
        const hasRunner = entries.some(
          ([, value]) => typeof value === "string" && /\b(?:vitest|jest|mocha)\b/.test(value)
        );
        const hasMocha = pkg.mocha !== void 0 || typeof pkg.scripts?.test === "string" && /\bmocha\b/.test(pkg.scripts.test);
        const scripts = Object.fromEntries(
          entries.filter(
            ([name, value]) => name === "test" && hasRunner || hasMocha && (name === "pretest" || name === "posttest") || typeof value === "string" && /\b(?:vitest|jest|mocha)\b/.test(value)
          )
        );
        return { jest: pkg.jest ?? null, mocha: pkg.mocha ?? null, scripts };
      };
      try {
        return JSON.stringify(select(before)) !== JSON.stringify(select(after));
      } catch {
        return /\b(?:vitest|jest|mocha)\b/i.test(`${before}
${after}`);
      }
    }
    if (beforeName === "pyproject.toml" && afterName === "pyproject.toml") {
      if (pytestTomlEvidence(before) === pytestTomlEvidence(after)) return false;
    } else if (!/pytest/i.test(before) && !/pytest/i.test(after)) {
      return false;
    }
    const script = `
import json, sys
name, before, after = json.load(sys.stdin)
def select(text):
    if not text: return None
    if name == 'pyproject.toml':
        try:
            import tomllib
        except ImportError:
            import tomli as tomllib
        return tomllib.loads(text).get('tool', {}).get('pytest')
    import configparser
    parser = configparser.RawConfigParser()
    parser.read_string(text)
    section = 'pytest' if name == 'tox.ini' else 'tool:pytest'
    return dict(parser.items(section, raw=True)) if parser.has_section(section) else None
print(json.dumps(select(before) != select(after)))
`;
    const result = spawnWithBudget(
      "python3",
      ["-I", "-c", script],
      {
        input: JSON.stringify([afterName === beforeName ? afterName : beforeName, before, after]),
        encoding: "utf8",
        timeout: 3e4,
        maxBuffer: 1024 * 1024,
        killSignal: "SIGKILL"
      },
      options2.budget
    );
    return Boolean(result.error || result.status !== 0 || result.stdout.trim() !== "false");
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return true;
  }
}
function pytestTomlEvidence(text) {
  const selected = [];
  let section = "";
  let content = [];
  const addSection = () => {
    if (section === "tool.pytest" || section.startsWith("tool.pytest.") || section === "tool" && content.some((line) => /^\s*["']?pytest["']?(?:\s*\.|\s*=)/.test(line)) || !section && content.some(
      (line) => /^\s*["']?tool["']?\s*(?:\.\s*["']?pytest["']?(?:\s*\.|\s*=)|=\s*\{[^\n]*["']?pytest["']?\s*=)/.test(
        line
      )
    )) {
      selected.push(`[${section}]
${content.join("\n").trim()}`);
    }
  };
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[{1,2}\s*([^\]]+)\s*\]{1,2}\s*(?:#.*)?$/.exec(line);
    if (header) {
      addSection();
      section = (header[1] ?? "").replace(/[\s"']/g, "");
      content = [];
    } else content.push(line.trimEnd());
  }
  addSection();
  return selected.join("\n").trim();
}
function needsDiscovery(root, revision, workingTree, files, budget) {
  if (!files.length) return files;
  try {
    const tracked = /* @__PURE__ */ new Map();
    if (!workingTree) {
      for (const path3 of git(root, ["ls-tree", "-r", "--name-only", "-z", revision], budget).split(
        "\0"
      )) {
        if (!path3) continue;
        const dir = posix2.dirname(path3);
        const names = tracked.get(dir) ?? [];
        names.push(posix2.basename(path3));
        tracked.set(dir, names);
      }
    }
    const cache = /* @__PURE__ */ new Map();
    return files.filter((file) => {
      budget?.check();
      if (isDefaultJsTest(file)) return true;
      for (let dir = posix2.dirname(file); ; dir = posix2.dirname(dir)) {
        if (!cache.has(dir)) {
          const names = workingTree ? existsSync7(join7(root, dir)) ? readdirSync4(join7(root, dir)) : [] : tracked.get(dir) ?? [];
          let uncertain = names.some(
            (name) => isTestRunnerConfig(name) && !/^\.?pytest\.(?:ini|toml)$/.test(name)
          );
          if (names.includes("package.json")) {
            try {
              const packagePath = posix2.join(dir, "package.json");
              const text = workingTree ? readFileSync9(join7(root, packagePath), "utf8") : git(root, ["show", `${revision}:${packagePath}`], budget);
              const pkg = external_exports.object({
                jest: external_exports.unknown().optional(),
                mocha: external_exports.unknown().optional(),
                scripts: external_exports.record(external_exports.string(), external_exports.unknown()).optional(),
                dependencies: external_exports.record(external_exports.string(), external_exports.unknown()).optional(),
                devDependencies: external_exports.record(external_exports.string(), external_exports.unknown()).optional()
              }).parse(JSON.parse(text));
              const script = resolveTestScript(pkg.scripts);
              uncertain ||= pkg.jest !== void 0 || pkg.mocha !== void 0 || pkg.dependencies?.mocha !== void 0 || pkg.devDependencies?.mocha !== void 0 || script !== void 0 && (!("runner" in script) || script.runner === "mocha" || !isPlainScript(script));
            } catch (error) {
              if (error instanceof BudgetExceeded) throw error;
              uncertain = true;
            }
          }
          cache.set(dir, uncertain);
        }
        if (cache.get(dir)) return true;
        if (dir === ".") return false;
      }
    });
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return files;
  }
}
function runSide(at, files, candidates, unsupported, explicitUnsupported, mochaSources, mutationTargets, originRoot, budget, liveRoot) {
  const result = { tests: [], focused: [], state: "ok", reason: null };
  const consideredFiles = /* @__PURE__ */ new Set();
  const runnerIdentity = /* @__PURE__ */ Object.create(null);
  const mochaFiles = /* @__PURE__ */ new Set();
  const groups = /* @__PURE__ */ new Map();
  const reasons = [];
  let discoveryUnverified = false;
  const mark = (state, reason) => {
    if (state === "failed" || result.state === "ok") result.state = state;
    if (state === "unverified") {
      result.unverified ??= [];
      result.unverified.push(reason);
    }
    reasons.push(reason);
  };
  for (const file of explicitUnsupported) {
    discoveryUnverified = true;
    mark("unverified", `Configured test file ${file} has an unsupported extension.`);
  }
  const discoveries = /* @__PURE__ */ new Map();
  const discoveredProjects = /* @__PURE__ */ new Map();
  const ambiguous = /* @__PURE__ */ new Set();
  for (const file of candidates.sort()) {
    budget?.check();
    const project = findProject(at, file);
    if (typeof project === "string") {
      if (unsupported.has(file) && project.startsWith("Cannot identify a Vitest or Jest project")) {
        continue;
      }
      discoveryUnverified = true;
      mark("unverified", project);
      continue;
    }
    const runner = project.runner;
    if (runner === "pytest") continue;
    const key = `${runner}\0${project.cwd}`;
    const group = discoveries.get(key) ?? { runner, cwd: project.cwd, files: [] };
    group.files.push(file);
    discoveries.set(key, group);
    if (inside3(at.cwd, join7(at.root, file))) {
      const invocation = findProject(
        at,
        posix2.join(relative5(at.root, at.cwd).split(sep5).join("/"), "__sniff_discovery__.js")
      );
      if (typeof invocation === "string") {
        if (!invocation.startsWith("Cannot identify a Vitest or Jest project")) {
          discoveryUnverified = true;
          mark("unverified", invocation);
        }
      } else if (invocation.runner !== "pytest") {
        const invocationKey = `${invocation.runner}\0${invocation.cwd}`;
        if (invocationKey !== key) {
          const invocationGroup = discoveries.get(invocationKey) ?? {
            runner: invocation.runner,
            cwd: invocation.cwd,
            files: []
          };
          invocationGroup.files.push(file);
          discoveries.set(invocationKey, invocationGroup);
        }
      }
    }
  }
  const mochaSourceGroups = /* @__PURE__ */ new Map();
  for (const file of mochaSources) {
    const project = findProject(at, file);
    if (typeof project === "string") {
      if (project.includes("Mocha")) {
        discoveryUnverified = true;
        mark("unverified", project);
      }
      continue;
    }
    if (project.runner !== "mocha") continue;
    const key = `${project.runner}\0${project.cwd}`;
    const sources = mochaSourceGroups.get(key) ?? [];
    sources.push(file);
    mochaSourceGroups.set(key, sources);
    if (!discoveries.has(key)) {
      discoveries.set(key, { runner: "mocha", cwd: project.cwd, files: [] });
    }
  }
  const mochaSuites = /* @__PURE__ */ new Map();
  const mochaMutationGroups = /* @__PURE__ */ new Map();
  for (const [key, sources] of mochaSourceGroups) {
    if (!sources.some((file) => mutationTargets.has(file))) continue;
    const group = discoveries.get(key);
    if (!group) throw new Error("Mocha source project could not be identified");
    let selectionError;
    try {
      if (realpathSync6(group.cwd) !== realpathSync6(at.cwd)) {
        throw new Error("Mocha census and Stryker use different project directories");
      }
      const snapshotFiles = verifyMochaMutationSelection({
        root: at.root,
        cwd: group.cwd,
        files: [],
        budget,
        originRoot
      });
      if (liveRoot) {
        const liveFiles = verifyMochaMutationSelection(
          {
            root: liveRoot,
            cwd: join7(liveRoot, relative5(at.root, group.cwd)),
            files: [],
            budget,
            originRoot
          },
          { checkNested: false }
        );
        const selected = new Set(snapshotFiles);
        if (selected.size !== liveFiles.length || liveFiles.some((file) => !selected.has(file))) {
          throw new Error("Mocha census and working-tree mutation select different test files");
        }
      }
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      selectionError = `mocha discovery: ${error.message}`;
    }
    mochaMutationGroups.set(key, { sources, mutationSafe: true, selectionError });
  }
  for (const group of discoveries.values()) {
    try {
      const key = `${group.runner}\0${group.cwd}`;
      if (group.runner === "mocha" && !mochaSourceGroups.has(key) && group.files.every((file) => unsupported.has(file))) {
        continue;
      }
      const discovered = discoverJsFiles(
        at,
        group.cwd,
        group.runner,
        group.files,
        budget,
        originRoot
      );
      if (group.runner === "mocha") {
        const tests = listMochaFiles({
          root: at.root,
          cwd: group.cwd,
          files: [],
          budget,
          originRoot
        });
        if (mochaSourceGroups.has(key) || discovered.length) {
          mochaSuites.set(key, { runner: "mocha", cwd: group.cwd, files: tests });
        }
      }
      for (const file of discovered) {
        if (unsupported.has(file)) {
          discoveryUnverified = true;
          mark("unverified", `Discovered test file ${file} has an unsupported extension.`);
          continue;
        }
        const previous = discoveredProjects.get(file);
        if (previous && (previous.cwd !== group.cwd || previous.runner !== group.runner)) {
          ambiguous.add(file);
        } else {
          discoveredProjects.set(file, { runner: group.runner, cwd: group.cwd });
        }
      }
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      discoveryUnverified = true;
      mark("unverified", `${group.runner} discovery: ${error.message}`);
    }
  }
  for (const file of ambiguous) {
    discoveryUnverified = true;
    mark("unverified", `Multiple runner projects discover ${file}.`);
  }
  for (const file of discoveredProjects.keys()) if (!ambiguous.has(file)) files.add(file);
  for (const [key, group] of mochaSuites) groups.set(key, group);
  for (const file of [...files].sort()) {
    budget?.check();
    const project = discoveredProjects.get(file) ?? findProject(at, file);
    if (typeof project === "string") {
      if (project.includes("Mocha")) discoveryUnverified = true;
      mark("unverified", project);
      continue;
    }
    const key = `${project.runner}\0${project.cwd}`;
    const group = groups.get(key) ?? { ...project, files: [] };
    if (!group.files.includes(file)) group.files.push(file);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    let run2;
    if (group.runner === "mocha") for (const file of group.files) mochaFiles.add(file);
    try {
      const request = { root: at.root, cwd: group.cwd, files: group.files, originRoot, budget };
      if (group.runner === "mocha") {
        const mocha = runMochaCensus(request);
        run2 = mocha;
        const mutationGroup = mochaMutationGroups.get(`${group.runner}\0${group.cwd}`);
        if (mocha.state === "ok" && mutationGroup) mutationGroup.mutationSafe = mocha.mutationSafe;
      } else {
        run2 = group.runner === "pytest" ? runPytestCensus(request) : runJsCensus({ ...request, runner: group.runner });
      }
      if (group.runner === "mocha" && run2.state !== "ok") discoveryUnverified = true;
      const observed = group.runner === "pytest" ? run2.consideredFiles : group.files;
      for (const file of observed ?? []) consideredFiles.add(file);
      if (group.runner === "vitest" && run2.state === "ok") {
        Object.assign(
          runnerIdentity,
          resolveVitestRunnerIdentities(
            at.root,
            group.cwd,
            group.files.filter((file) => !ambiguous.has(file)),
            budget
          )
        );
      }
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      if (group.runner === "mocha") discoveryUnverified = true;
      mark("unverified", `${group.runner}: ${error.message}`);
      continue;
    }
    result.tests.push(...run2.tests.map((test) => ({ ...test, runner: group.runner })));
    result.focused.push(...run2.focused.map((focus) => ({ ...focus, runner: group.runner })));
    if (run2.state !== "ok") mark(run2.state, `${group.runner}: ${run2.reason ?? "incomplete run"}`);
    else if (run2.reason) reasons.push(`${group.runner}: ${run2.reason}`);
  }
  budget?.check();
  result.reason = reasons.length ? reasons.join("; ") : null;
  return {
    evidence: result,
    consideredFiles,
    discoveryUnverified,
    runnerIdentity,
    mochaFiles,
    mochaMutationGroups: [...mochaMutationGroups.values()]
  };
}
var vitestDiscovery = `
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const input = JSON.parse(readFileSync(0, 'utf8'));
let vitest;
try {
  const { createIsolatedVitest } = await import(pathToFileURL(input.helper).href);
  vitest = await createIsolatedVitest(input.runner, input.scratch, {}, input.options);
  if (!Array.isArray(vitest.projects) || !vitest.projects.length) throw new Error('No Vitest projects');
  const shared = vitest.projects.find(({ config }) => config.isolate === false);
  for (const { config } of vitest.projects) {
    if (config.testNamePattern || config.tagsFilter || config.shard ||
        config.sequence?.hooks !== 'stack' ||
        (config.sequence?.setupFiles && config.sequence.setupFiles !== 'list')) {
      throw new Error('Unsupported Vitest selection or setup');
    }
  }
  const wanted = new Set(input.files);
  const selected = shared ? undefined : (await vitest.globTestSpecifications())
    .map(spec => spec.moduleId).filter(file => wanted.has(file));
  await vitest.close();
  vitest = undefined;
  writeFileSync(input.output, JSON.stringify(selected ?? {
    error: \`Vitest project \${JSON.stringify(shared.config.name ?? '')} sets isolate: false, so its test files share state and cannot be censused file by file\`,
  }));
} catch {
  if (vitest) await vitest.close().catch(() => {});
  process.exitCode = 1;
}
`;
function withDiscoveryScratch(prefix, run2) {
  const directory = mkdtempSync6(join7(tmpdir6(), prefix));
  let expired;
  try {
    return run2(directory);
  } catch (error) {
    if (error instanceof BudgetExceeded) expired = error;
    throw error;
  } finally {
    removeScratch5(directory, expired);
  }
}
function removeScratch5(directory, expired) {
  try {
    rmSync6(directory, { recursive: true, force: true });
  } catch (error) {
    if (expired)
      throw new BudgetExceeded(`${expired.message} Cleanup failed: ${error.message}`);
    throw error;
  }
}
function discoverJsFiles(at, cwd, runner, files, budget, originRoot) {
  if (runner === "mocha")
    return discoverMochaFiles({ root: at.root, cwd, files, budget, originRoot });
  try {
    const physicalRoot = realpathSync6(at.root);
    for (const file of files) {
      const absolute2 = join7(at.root, file);
      if (!inside3(at.root, absolute2) || realpathSync6(absolute2) !== join7(physicalRoot, file)) {
        throw new Error("Affected files must resolve to their snapshot paths");
      }
    }
    const packagePath = join7(cwd, "package.json");
    const script = projectTestScript(cwd, runner);
    const require2 = createRequire5(packagePath);
    let dependencyDir = cwd;
    while (!existsSync7(join7(dependencyDir, "node_modules", runner, "package.json"))) {
      if (dependencyDir === at.root || !inside3(at.root, dependencyDir)) {
        throw new Error(`The ${runner} dependency is not installed in the repository`);
      }
      dependencyDir = dirname5(dependencyDir);
    }
    const packageFile = require2.resolve(`${runner}/package.json`);
    const pkg = external_exports.object({ version: external_exports.string() }).parse(JSON.parse(readFileSync9(packageFile, "utf8")));
    if (!(runner === "vitest" ? /^5\./ : /^(?:29|30)\./).test(pkg.version)) {
      throw new Error(`Unsupported ${runner} version for discovery`);
    }
    const absolute = new Map(files.map((file) => [join7(physicalRoot, file), file]));
    let selected;
    if (runner === "vitest") {
      selected = withDiscoveryScratch("sniff-discovery-", (directory) => {
        const output = join7(directory, "files.json");
        const processResult = spawnWithBudget(
          process.execPath,
          ["--input-type=module", "-e", vitestDiscovery],
          {
            cwd,
            input: JSON.stringify({
              runner: require2.resolve("vitest/node"),
              files: [...absolute.keys()],
              options: vitestOptions(script),
              output,
              helper: fileURLToPath5(new URL("../../census/vitest-isolated.mjs", import.meta.url)),
              scratch: directory
            }),
            encoding: "utf8",
            timeout: 12e4,
            maxBuffer: 16 * 1024 * 1024,
            killSignal: "SIGKILL"
          },
          budget
        );
        if (processResult.error || processResult.status !== 0 || !existsSync7(output)) {
          throw new Error("Vitest configuration or file discovery could not be verified");
        }
        const discovered = JSON.parse(readFileSync9(output, "utf8"));
        const refused = external_exports.object({ error: external_exports.string() }).safeParse(discovered);
        if (refused.success) throw new Error(refused.data.error);
        return discovered;
      });
    } else {
      const binary = require2.resolve("jest/bin/jest");
      selected = withDiscoveryScratch("sniff-jest-discovery-", (directory) => {
        const run2 = (args) => spawnWithBudget(
          process.execPath,
          [
            binary,
            ...jestOptions(script),
            ...args,
            "--no-cache",
            `--cacheDirectory=${directory}`
          ],
          {
            cwd,
            encoding: "utf8",
            timeout: 12e4,
            maxBuffer: 16 * 1024 * 1024,
            killSignal: "SIGKILL"
          },
          budget
        );
        const shown = run2(["--showConfig", "--runInBand"]);
        if (shown.error || shown.status !== 0)
          throw new Error("Jest configuration could not be loaded");
        const projects = JSON.parse(shown.stdout).configs?.length ?? 0;
        if (projects > 1)
          throw new Error(
            `Jest configuration defines ${projects} projects; the census supports a single Jest project`
          );
        const config = external_exports.object({
          configs: external_exports.array(
            external_exports.object({
              runner: external_exports.string(),
              testRunner: external_exports.string(),
              cacheDirectory: external_exports.string()
            })
          ).length(1),
          globalConfig: external_exports.object({
            testNamePattern: external_exports.unknown().optional(),
            shard: external_exports.unknown().optional(),
            onlyChanged: external_exports.unknown().optional(),
            onlyFailures: external_exports.unknown().optional(),
            testResultsProcessor: external_exports.unknown().optional(),
            testSequencer: external_exports.string(),
            testPathPatterns: external_exports.array(external_exports.unknown()).optional(),
            findRelatedTests: external_exports.unknown().optional(),
            changedFilesWithAncestor: external_exports.unknown().optional(),
            lastCommit: external_exports.unknown().optional(),
            watch: external_exports.unknown().optional(),
            watchAll: external_exports.unknown().optional()
          })
        }).parse(JSON.parse(shown.stdout));
        const { testSequencer, testPathPatterns, ...selection2 } = config.globalConfig;
        if (!config.configs[0]?.runner.replaceAll("\\", "/").includes("/jest-runner/") || !config.configs[0]?.testRunner.replaceAll("\\", "/").includes("/jest-circus/") || config.configs[0]?.cacheDirectory !== directory || !testSequencer.replaceAll("\\", "/").includes("/@jest/test-sequencer/") || testPathPatterns && testPathPatterns.length > 0 || Object.values(selection2).some(Boolean)) {
          throw new Error("Jest runner or selection configuration cannot be observed safely");
        }
        const listed = run2(["--listTests", "--json", "--runInBand"]);
        if (listed.error || listed.status !== 0) throw new Error("Jest file discovery failed");
        return JSON.parse(listed.stdout);
      });
    }
    const parsed = external_exports.array(external_exports.string()).safeParse(selected);
    if (!parsed.success || parsed.data.some((file) => !isAbsolute5(file))) {
      throw new Error("The runner returned invalid file discovery evidence");
    }
    budget?.check();
    return parsed.data.flatMap((file) => {
      const match = absolute.get(file);
      return match ? [match] : [];
    });
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    if (error instanceof Error && /^(?:Affected files|Cannot read|The test script|The (?:vitest|jest) dependency|Unsupported|Vitest configuration|Vitest project|Jest configuration|Jest runner|Jest file|The runner returned)/.test(
      error.message
    )) {
      throw error;
    }
    throw new Error("The runner or its discovery configuration could not be established");
  }
}
function findProject(at, file) {
  const absolute = join7(at.root, file);
  let dir = dirname5(absolute);
  const isPython = file.endsWith(".py");
  let hasViteConfig = false;
  let unsupportedRunner;
  while (inside3(at.root, dir)) {
    if (isPython) {
      const configs = Object.fromEntries(
        PYTEST_CONFIGS.flatMap((name) => {
          const path3 = join7(dir, name);
          return existsSync7(path3) ? [[name, readFileSync9(path3, "utf8")]] : [];
        })
      );
      if (hasPytestConfig(configs)) {
        return { runner: "pytest", cwd: dir };
      }
    } else {
      const packagePath = join7(dir, "package.json");
      let pkg = {};
      if (existsSync7(packagePath)) {
        try {
          const value = JSON.parse(readFileSync9(packagePath, "utf8"));
          if (!value || typeof value !== "object" || Array.isArray(value))
            throw new Error("not an object");
          pkg = value;
        } catch {
          return `Cannot read ${relative5(at.root, packagePath)} to select a test runner.`;
        }
      }
      const configs = (name) => ["js", "ts", "mjs", "cjs", "mts", "cts", "json"].some(
        (ext) => existsSync7(join7(dir, `${name}.config.${ext}`))
      );
      const hasVitestConfig = configs("vitest");
      const hasJestConfig = configs("jest") || Boolean(pkg.jest);
      hasViteConfig ||= configs("vite");
      const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
      const script = typeof scripts.test === "string" ? scripts.test : "";
      const resolved = resolveTestScript(scripts);
      if (resolved && "reason" in resolved && resolved.reason.includes("does not support"))
        unsupportedRunner ??= resolved.reason;
      const deps = {
        ...pkg.dependencies,
        ...pkg.devDependencies
      };
      const hasVitest = hasVitestConfig || /\bvitest\b/.test(script) || "vitest" in deps;
      const hasJest = hasJestConfig || /\bjest\b/.test(script) || "jest" in deps;
      const hasMocha = pkg.mocha !== void 0 || ["js", "cjs", "mjs", "json", "jsonc", "yaml", "yml"].some(
        (extension) => existsSync7(join7(dir, `.mocharc.${extension}`))
      ) || /\bmocha\b/.test(script) || "mocha" in deps;
      if (hasMocha && (hasVitest || hasJest)) {
        return `Cannot choose a test runner for ${file}; the project also declares Mocha.`;
      }
      if (hasMocha) return { runner: "mocha", cwd: dir };
      if (hasVitest && !hasJest) return { runner: "vitest", cwd: dir };
      if (hasJest && !hasVitest) return { runner: "jest", cwd: dir };
      if (hasVitest && hasJest) {
        if (hasVitestConfig !== hasJestConfig)
          return { runner: hasVitestConfig ? "vitest" : "jest", cwd: dir };
        const scriptVitest = /\bvitest\b/.test(script);
        const scriptJest = /\bjest\b/.test(script);
        if (scriptVitest !== scriptJest)
          return { runner: scriptVitest ? "vitest" : "jest", cwd: dir };
        return `Cannot choose Vitest or Jest for ${file}; the project declares both.`;
      }
    }
    if (dir === at.root) break;
    dir = dirname5(dir);
  }
  if (isPython) return { runner: "pytest", cwd: inside3(at.cwd, absolute) ? at.cwd : at.root };
  if (hasViteConfig)
    return `Cannot establish a test runner for ${file}; a Vite configuration may define tests.`;
  return `Cannot identify a Vitest or Jest project for ${file}.${unsupportedRunner ? ` ${unsupportedRunner}` : ""}`;
}
function inside3(root, path3) {
  const local = relative5(root, path3);
  return local === "" || local !== ".." && !local.startsWith(`..${sep5}`) && !isAbsolute5(local);
}

// ../cli/src/engines/mutmut.ts
import { lstatSync as lstatSync5, mkdirSync as mkdirSync2, realpathSync as realpathSync7, renameSync, rmSync as rmSync7 } from "node:fs";
import { availableParallelism } from "node:os";
import { isAbsolute as isAbsolute6, join as join8, relative as relative6 } from "node:path";
import { fileURLToPath as fileURLToPath6 } from "node:url";
var MUTMUT_INSTALL = 'pip install "mutmut==3.8.*"';
var HELPER2 = fileURLToPath6(new URL("../../py/sniff_mutmut.py", import.meta.url));
var BACKUP = "mutants.sniff-bak";
var MAX_BUFFER = 1 << 28;
var VERSION_PROBE = "import importlib.metadata as m; print(m.version('mutmut'))";
var MUTMUT_CLI = "import sys; from mutmut.__main__ import cli; sys.argv[0] = 'mutmut'; sys.exit(cli())";
var SOURCE_PROBE = "import json, os; from mutmut.utils.file_utils import walk_mutatable_files; print(json.dumps([os.path.relpath(p).replace(os.sep, '/') for p in walk_mutatable_files()]))";
var NO_MATCH = "Filtered for specific mutants, but nothing matches";
var KILLED = /* @__PURE__ */ new Set(["killed", "timeout", "caught_by_type_check"]);
function mutmutModule(path3) {
  let module = path3.replace(/\.py$/, "").split("/").join(".");
  if (module.startsWith("src.")) module = module.slice(4);
  return module === "__init__" ? "" : module.replace(/\.__init__$/, "");
}
function mutmutGlob(path3, name, cls) {
  const mangled = cls ? `x\u01C1${cls}\u01C1${name}` : `x_${name}`;
  const module = mutmutModule(path3);
  return `${module ? `${module}.` : ""}${mangled}__mutmut_*`;
}
function runMutmut(options2) {
  options2.budget?.check();
  const python = options2.python ?? "python3";
  const result = {
    version: null,
    counts: { killed: 0, survived: 0, noCoverage: 0, excluded: 0 },
    mutants: [],
    skipped: [],
    error: null
  };
  const fail = (code, message) => ({
    ...result,
    error: { code, message }
  });
  const root = realpathSync7(options2.root);
  const projectDir = realpathSync7(options2.projectDir);
  const version = spawnWithBudget(
    python,
    ["-c", VERSION_PROBE],
    { cwd: projectDir, encoding: "utf8" },
    options2.budget
  );
  if (version.status !== 0) {
    return fail(
      "engine_missing",
      `mutmut is not installed for ${python}. Install it in the project's Python environment: ${MUTMUT_INSTALL}`
    );
  }
  result.version = version.stdout.trim();
  if (!/^3\.8\./.test(result.version)) {
    return fail(
      "engine_missing",
      `mutmut ${result.version} is not supported; sniff needs mutmut 3.8.x: ${MUTMUT_INSTALL}`
    );
  }
  const toProject = (path3) => relative6(projectDir, join8(root, path3)).split("\\").join("/");
  const toRoot = (path3) => relative6(root, join8(projectDir, path3)).split("\\").join("/");
  const rangesByFile = /* @__PURE__ */ new Map();
  for (const file of options2.files) {
    const path3 = toProject(file.path);
    if (path3.startsWith("../") || isAbsolute6(path3)) {
      result.skipped.push({
        file: file.path,
        lines: lineList(file.ranges),
        reason: "outside_project"
      });
    } else {
      rangesByFile.set(path3, file.ranges);
    }
  }
  if (rangesByFile.size === 0) return result;
  const scanRun = helper2(
    python,
    ["scan", projectDir],
    { files: [...rangesByFile].map(([path3, ranges]) => ({ path: path3, ranges })) },
    options2.budget
  );
  if (scanRun.status !== 0)
    return fail(
      "engine_failed",
      `sniff could not parse the changed Python files:
${tail(scanRun)}`
    );
  const scan2 = JSON.parse(scanRun.stdout);
  result.skipped.push(...scan2.skipped.map((entry) => ({ ...entry, file: toRoot(entry.file) })));
  if (scan2.functions.length === 0) return result;
  const probe = spawnWithBudget(
    python,
    ["-c", SOURCE_PROBE],
    { cwd: projectDir, encoding: "utf8", maxBuffer: MAX_BUFFER },
    options2.budget
  );
  if (probe.status !== 0) {
    return fail("engine_failed", `sniff could not read mutmut's source selection:
${tail(probe)}`);
  }
  let selected;
  try {
    const paths = JSON.parse(probe.stdout);
    if (!Array.isArray(paths) || paths.some((path3) => typeof path3 !== "string")) {
      throw new Error("invalid source selection");
    }
    selected = new Set(paths);
  } catch {
    return fail("engine_failed", "sniff could not read mutmut's source selection");
  }
  const functions = scan2.functions.filter((fn) => {
    if (selected.has(fn.file)) return true;
    result.skipped.push({ file: toRoot(fn.file), lines: fn.lines, reason: "no_mutants" });
    return false;
  });
  if (functions.length === 0) return result;
  const globs = [...new Set(functions.map((fn) => mutmutGlob(fn.file, fn.name, fn.class)))];
  const selectedFiles = [...new Set(functions.map((fn) => fn.file))];
  const mutants = join8(projectDir, "mutants");
  const backup = join8(projectDir, BACKUP);
  if (lstatSync5(backup, { throwIfNoEntry: false })) {
    return fail(
      "engine_failed",
      `${BACKUP} exists from an interrupted sniff run; restore it to mutants/ or delete it.`
    );
  }
  const hadMutants = Boolean(lstatSync5(mutants, { throwIfNoEntry: false }));
  let backedUp = false;
  let owned;
  let records = [];
  let failure;
  let expired;
  try {
    if (hadMutants) {
      renameSync(mutants, backup);
      backedUp = true;
    }
    mkdirSync2(mutants);
    const stat = lstatSync5(mutants);
    owned = { dev: stat.dev, ino: stat.ino };
    const run2 = spawnWithBudget(
      python,
      [
        "-c",
        MUTMUT_CLI,
        "run",
        "--max-children",
        String(options2.concurrency ?? availableParallelism()),
        ...globs
      ],
      { cwd: projectDir, encoding: "utf8", maxBuffer: MAX_BUFFER },
      options2.budget
    );
    if (run2.error) throw new Error(`could not start mutmut: ${run2.error.message}`);
    const noMatch = run2.status === 1 && `${run2.stdout}${run2.stderr}`.includes(NO_MATCH);
    if (run2.status !== 0 && !noMatch) {
      throw new Error(`mutmut run exited with ${run2.status ?? run2.signal}:
${tail(run2)}`);
    }
    const mapRun = helper2(
      python,
      ["map", projectDir],
      {
        files: selectedFiles,
        modules: Object.fromEntries(selectedFiles.map((path3) => [path3, mutmutModule(path3)])),
        globs
      },
      options2.budget
    );
    if (mapRun.status !== 0)
      throw new Error(`sniff could not read mutmut's results:
${tail(mapRun)}`);
    const mapped = JSON.parse(mapRun.stdout);
    if (noMatch && mapped.matched !== 0) {
      throw new Error(`mutmut run exited with ${run2.status ?? run2.signal}:
${tail(run2)}`);
    }
    if (mapped.meta_files !== selectedFiles.length) {
      throw new Error(
        `mutmut did not write metadata for every selected file (found ${mapped.meta_files} of ${selectedFiles.length}; selected: ${selectedFiles.join(", ")})`
      );
    }
    if (mapped.matched !== mapped.mutants.length) {
      throw new Error("mutmut did not report results for every selected mutant");
    }
    records = mapped.mutants;
  } catch (error) {
    if (error instanceof BudgetExceeded) expired = error;
    else failure = error.message;
  } finally {
    try {
      const current = lstatSync5(mutants, { throwIfNoEntry: false });
      if (current && owned && current.isDirectory() && current.dev === owned.dev && current.ino === owned.ino) {
        rmSync7(mutants, { recursive: true, force: true });
      } else if (current && owned) {
        failure = `mutants/ changed during the run and was not removed${backedUp ? `; the original is at ${BACKUP}` : ""}`;
      }
      if (backedUp) {
        if (lstatSync5(mutants, { throwIfNoEntry: false })) {
          failure = `mutants/ was not removed; the original is at ${BACKUP}${failure ? `: ${failure}` : ""}`;
        } else {
          renameSync(backup, mutants);
        }
      }
    } catch (error) {
      failure = `could not clean up mutmut files: ${error.message}`;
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
      (record) => record.file === fn.file && record.function === (fn.class ? `${fn.class}.${fn.name}` : fn.name)
    );
    const failed = own.find((record) => record.error);
    const inRange = own.filter(
      (record) => !record.error && ranges.some(
        (range) => (record.line ?? 0) <= range.end && (record.end_line ?? 0) >= range.start
      )
    );
    if (failed) {
      result.skipped.push({
        file: toRoot(fn.file),
        lines: fn.lines,
        reason: failed.error ?? "no_mutants"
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
          line: record.line,
          endLine: record.end_line,
          status: survived ? "survived" : "no_coverage",
          mutator: "mutmut",
          original: record.original ?? "",
          replacement: record.replacement ?? "",
          tests: record.tests
        });
      } else result.counts.excluded++;
    }
  }
  return result;
}
function helper2(python, args, input, budget) {
  return spawnWithBudget(
    python,
    ["-I", HELPER2, ...args],
    {
      encoding: "utf8",
      maxBuffer: MAX_BUFFER,
      input: input === void 0 ? "" : JSON.stringify(input)
    },
    budget
  );
}
function lineList(ranges) {
  return ranges.flatMap(
    (range) => Array.from({ length: range.end - range.start + 1 }, (_, index) => range.start + index)
  );
}
function tail(run2) {
  return `${run2.stdout ?? ""}${run2.stderr ?? ""}`.trim().split("\n").slice(-20).join("\n");
}

// ../cli/src/check.ts
var DEFAULT_BASE = "origin/HEAD";
var PackageConfig = external_exports.object({
  sniff: external_exports.object({ testGlobs: external_exports.array(external_exports.string()).min(1).optional() }).optional()
});
var JS_ANALYZER = `
import { readFileSync } from 'node:fs';
const input = JSON.parse(readFileSync(0, 'utf8'));
const { jsWeakening } = await import(input.analyzer);
const { GitError } = await import(input.git);
const { BudgetExceeded } = await import(input.budgetModule);
const deadline = BigInt(input.deadline);
const budget = { deadline, check() { if (process.hrtime.bigint() >= deadline) throw new BudgetExceeded(); } };
const classifications = new Map(input.classifications);
try {
  const losses = [];
  const findings = jsWeakening(input.diff, (path) => classifications.get(path) ?? undefined, input.workingTree, budget, process.pid, losses, input.runnerIdentity);
  process.stdout.write(JSON.stringify({ findings, losses }));
} catch (error) {
  if (error instanceof BudgetExceeded) process.stdout.write(JSON.stringify({ budgetError: error.message }));
  else if (error instanceof GitError) process.stdout.write(JSON.stringify({ gitError: error.message }));
  else throw error;
}
`;
function javascriptWeakening(diff, classify2, workingTree, budget, runnerIdentity) {
  const analyzer = new URL("../dist/weakening/js.js", import.meta.url);
  const git2 = new URL("../dist/diff.js", import.meta.url);
  const losses = [];
  if (!budget)
    return {
      findings: jsWeakening(diff, classify2, workingTree, budget, void 0, losses, runnerIdentity),
      losses
    };
  let compiled = true;
  try {
    const dependencies = [
      ["./weakening/js.ts", "../dist/weakening/js.js"],
      ["./diff.ts", "../dist/diff.js"],
      ["./budget.ts", "../dist/budget.js"]
    ];
    statSync4(analyzer);
    compiled = !(import.meta.url.endsWith(".ts") && dependencies.some(
      ([source, output]) => statSync4(new URL(source ?? "", import.meta.url)).mtimeMs > statSync4(new URL(output ?? "", import.meta.url)).mtimeMs
    ));
  } catch {
    compiled = false;
  }
  if (!compiled)
    return {
      findings: jsWeakening(diff, classify2, workingTree, budget, void 0, losses, runnerIdentity),
      losses
    };
  const paths = diff.files.flatMap(
    (file) => file.oldPath === void 0 ? [file.path] : [file.oldPath, file.path]
  );
  const run2 = spawnWithBudget(
    process.execPath,
    ["--input-type=module", "--eval", JS_ANALYZER],
    {
      encoding: "utf8",
      input: JSON.stringify({
        diff,
        workingTree,
        analyzer: analyzer.href,
        git: git2.href,
        budgetModule: new URL("../dist/budget.js", import.meta.url).href,
        deadline: String(budget.deadline),
        runnerIdentity,
        classifications: paths.map((path3) => [path3, classify2(path3)])
      }),
      maxBuffer: 1 << 28
    },
    budget
  );
  if (run2.error || run2.status !== 0) {
    throw run2.error ?? new Error(`JavaScript analyzer failed: ${run2.stderr.trim()}`);
  }
  const result = JSON.parse(run2.stdout);
  if (result.budgetError) throw new BudgetExceeded(result.budgetError);
  if (result.gitError) throw new GitError(result.gitError);
  if (!result.findings || !Array.isArray(result.losses))
    throw new Error("JavaScript analyzer returned invalid output");
  return { findings: result.findings, losses: result.losses };
}
function runCheck(options2) {
  const started = performance.now();
  const common = {
    threshold: options2.threshold,
    failOnWeakening: options2.failOnWeakening
  };
  const complete = (input2) => buildVerdict(input2, options2.onDiagnostic);
  const elapsed = () => performance.now() - started;
  const requestedBudget = new RunBudget(options2.maxMinutes ?? DEFAULT_MAX_MINUTES);
  const budget = process.platform === "win32" ? void 0 : requestedBudget;
  if (!budget && options2.maxMinutes !== void 0) {
    return complete({
      ...common,
      base: null,
      head: null,
      error: {
        code: "engine_failed",
        message: "--max-minutes requires POSIX process groups and is not supported on Windows."
      },
      durationMs: elapsed()
    });
  }
  let diff;
  try {
    diff = computeDiff({
      cwd: options2.cwd,
      base: options2.base ?? DEFAULT_BASE,
      head: options2.head,
      budget
    });
  } catch (error) {
    return complete({
      ...common,
      base: null,
      head: null,
      error: {
        code: error instanceof BudgetExceeded ? "budget_exceeded" : "git",
        message: error.message
      },
      durationMs: elapsed()
    });
  }
  let census;
  let uncollected = [];
  let stryker;
  let mutmut;
  let weakening;
  let jsFindings = [];
  let jsLosses = [];
  const pyLosses = [];
  let budgetError;
  let analyzerError;
  try {
    budget?.check();
    const headGlobs = options2.testGlobs ?? readTestGlobs(diff.root, options2.head ? diff.head : void 0, budget);
    const baseGlobs = options2.testGlobs ?? readTestGlobs(diff.root, diff.base, budget);
    const headClassifier = createClassifier(headGlobs);
    const baseClassifier = createClassifier(baseGlobs);
    const headPython = !headGlobs && diff.files.some(
      (file) => headClassifier(file.path)?.language === "py" && headClassifier(file.path)?.role === "source"
    );
    const basePython = !baseGlobs && diff.files.some(
      (file) => baseClassifier(file.oldPath ?? file.path)?.language === "py" && baseClassifier(file.oldPath ?? file.path)?.role === "source"
    );
    const classify2 = headPython ? withPytestFiles(diff.root, options2.head ? diff.head : void 0, headClassifier, budget) : headClassifier;
    const classifyBase = basePython ? withPytestFiles(diff.root, diff.base, baseClassifier, budget) : baseClassifier;
    try {
      census = runCensus({
        root: diff.root,
        cwd: options2.cwd,
        base: diff.base,
        head: diff.head,
        workingTree: !options2.head,
        files: diff.files,
        classifyBase,
        classifyHead: classify2,
        discoverJsBase: !baseGlobs,
        discoverJsHead: !headGlobs,
        mutation: options2.mutation,
        matchesUnknownBase: baseGlobs ? createTestMatcher(baseGlobs) : void 0,
        matchesUnknownHead: headGlobs ? createTestMatcher(headGlobs) : void 0,
        budget
      });
      if (!census) {
        uncollected = diff.files.filter(
          (file) => file.status !== "D" && classify2(file.path)?.role === "test" || file.status !== "A" && classifyBase(file.oldPath ?? file.path)?.role === "test"
        ).map((file) => ({
          file: file.path,
          lines: file.ranges.flatMap(
            ({ start, end }) => Array.from({ length: end - start + 1 }, (_, i) => start + i)
          ),
          reason: "The project's test runner does not collect this test file, so Sniff did not run it."
        }));
      }
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      const diagnostic = `Test census could not be verified: ${error.message}`;
      const message = "Test census could not be verified; inspect local diagnostics.";
      const missing = { tests: [], focused: [], state: "unverified", reason: message };
      const file = diff.files.find(
        (entry) => classify2(entry.path)?.role === "test" || classifyBase(entry.oldPath ?? entry.path)?.role === "test"
      );
      return complete({
        ...common,
        base: diff.base,
        head: diff.head,
        weakening: [
          {
            rule: "census_unverified",
            severity: "warning",
            file: file?.path ?? ".",
            line: 1,
            test: null,
            detail: message
          }
        ],
        census: { assertionContract: ASSERTION_CONTRACT, base: missing, head: missing },
        error: {
          code: error instanceof GitError ? "git" : "census_unverified",
          message: diagnostic
        },
        durationMs: elapsed()
      });
    }
    budget?.check();
    const sources = diff.files.filter(
      (file) => file.ranges.length > 0 && classify2(file.path)?.role === "source" && !census?.headTestFiles.has(file.path)
    );
    const mutate = options2.mutation !== false && !census?.unsafeToMutate;
    const python = sources.filter((file) => classify2(file.path)?.language === "py");
    const scripts = sources.filter((file) => !python.includes(file));
    const needsPythonWeakening = diff.files.some(
      (file) => file.path.endsWith(".py") || isPythonConfig(file.path) || file.oldPath && (file.oldPath.endsWith(".py") || isPythonConfig(file.oldPath))
    );
    if (mutate && sources.length > 0 || needsPythonWeakening) {
      withWorkspace(
        diff.root,
        options2.cwd,
        options2.head ? diff.head : void 0,
        (at) => {
          if (needsPythonWeakening) {
            weakening = pythonWeakening({
              root: at.root,
              originRoot: diff.root,
              base: diff.base,
              head: options2.head ? diff.head : void 0,
              files: diff.files,
              changedPaths: diff.changedPaths,
              budget,
              losses: pyLosses
            });
          }
          if (mutate) {
            if (scripts.length > 0) {
              stryker = runStryker({
                ...at,
                files: scripts,
                concurrency: options2.concurrency,
                budget,
                quiet: options2.quietEngineOutput
              });
            }
            if (python.length > 0) {
              mutmut = runMutmut({
                root: at.root,
                projectDir: at.cwd,
                files: python,
                concurrency: options2.concurrency,
                budget
              });
            }
          }
        },
        budget
      );
    }
    try {
      const staticClassify = (path3) => {
        const classification = classify2(path3) ?? classifyBase(path3);
        return classification && (census?.baseTestFiles.has(path3) || census?.headTestFiles.has(path3)) ? { ...classification, role: "test" } : classification;
      };
      const javascript = javascriptWeakening(
        diff,
        staticClassify,
        options2.head === void 0,
        budget,
        census?.runnerIdentity
      );
      jsFindings = javascript.findings;
      jsLosses = javascript.losses;
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      analyzerError = error instanceof GitError ? { code: "git", message: error.message } : { code: "engine_failed", message: "JavaScript weakening analysis failed." };
    }
    budget?.check();
  } catch (error) {
    if (error instanceof BudgetExceeded)
      budgetError = { code: "budget_exceeded", message: error.message };
    else if (error instanceof GitError) {
      return complete({
        ...common,
        base: diff.base,
        head: diff.head,
        weakening: census?.findings,
        census: census?.census,
        error: { code: "git", message: error.message },
        durationMs: elapsed()
      });
    } else throw error;
  }
  const results = [stryker, mutmut].filter((result) => result !== void 0);
  const engines = Object.fromEntries(
    [
      ["stryker", stryker?.version],
      ["mutmut", mutmut?.version]
    ].filter(([, version]) => version)
  );
  const total = (key) => results.reduce((sum, result) => sum + result.counts[key], 0);
  const staticFindings = [...weakening?.findings ?? [], ...jsFindings].map((finding) => ({
    ...finding,
    severity: (finding.rule !== "assertion_loosened" || census?.mochaFiles.has(finding.file)) && finding.severity === "error" ? "warning" : finding.severity
  }));
  const engineError = weakening?.error ?? results.find((result) => result.error)?.error ?? null;
  const censusFindings = census?.findings ?? [];
  const compared = census?.census.base.state === "ok" && census.census.head.state === "ok" ? [
    ...censusFindings.filter((finding) => finding.rule !== "assertions_removed"),
    ...compareCensus(
      census.runs.base,
      census.runs.head,
      diff.files,
      [...jsLosses, ...pyLosses],
      census.matches
    ).filter((finding) => finding.rule === "assertions_removed")
  ] : censusFindings;
  const input = {
    ...common,
    base: diff.base,
    head: diff.head,
    engines,
    counts: {
      killed: total("killed"),
      survived: total("survived"),
      noCoverage: total("noCoverage"),
      excluded: total("excluded")
    },
    mutants: results.flatMap((result) => result.mutants),
    skipped: [...uncollected, ...results.flatMap((result) => result.skipped)],
    weakening: [...staticFindings, ...compared],
    census: census?.census,
    error: budgetError ?? analyzerError ?? (census?.error?.code === "test_failed" ? census.error : engineError ?? census?.error ?? null),
    durationMs: elapsed()
  };
  const verdict = complete(input);
  if (options2.presentation && !budgetError) {
    try {
      rememberSourceTitles(verdict, diff.root, options2.cwd, diff.head, budget);
      verdict.durationMs = Math.max(0, Math.round(elapsed()));
    } catch (error) {
      if (!(error instanceof BudgetExceeded)) throw error;
      return complete({
        ...input,
        error: { code: "budget_exceeded", message: error.message },
        durationMs: elapsed()
      });
    }
  }
  return verdict;
}
function readTestGlobs(root, head, budget) {
  let raw;
  try {
    const text = head ? git(root, ["show", `${head}:package.json`], budget) : readFileSync10(join9(root, "package.json"), "utf8");
    raw = JSON.parse(text);
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return void 0;
  }
  const parsed = PackageConfig.safeParse(raw);
  return parsed.success ? parsed.data.sniff?.testGlobs : void 0;
}
function withPytestFiles(root, head, classify2, budget) {
  const cache = /* @__PURE__ */ new Map();
  return (path3) => {
    const classification = classify2(path3);
    if (classification?.language !== "py" || classification.role !== "source")
      return classification;
    for (let dir = posix3.dirname(path3); ; dir = posix3.dirname(dir)) {
      if (!cache.has(dir)) {
        const configs = {};
        for (const name of PYTEST_CONFIGS) {
          const file = posix3.join(dir, name);
          try {
            configs[name] = head ? git(root, ["show", `${head}:${file}`], budget) : readFileSync10(join9(root, file), "utf8");
          } catch (error) {
            if (error instanceof BudgetExceeded) throw error;
          }
        }
        cache.set(dir, hasPytestConfig(configs) ? discover({ side: configs }, budget) : null);
      }
      const result = cache.get(dir);
      if (result) {
        if ("code" in result || !result.side) return classification;
        if (result.side.warning || isCollected(posix3.relative(dir, path3), { ...result.side, testpaths: [] })) {
          return { language: "py", role: "test" };
        }
        return classification;
      }
      if (dir === ".") return classification;
    }
  };
}

export {
  DEFAULT_BASE,
  runCheck
};
