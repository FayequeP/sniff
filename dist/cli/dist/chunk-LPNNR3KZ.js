import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  ADAPTERS,
  adapterFor,
  adapterForLanguage,
  adapterForRunner,
  createClassifier,
  createTestMatcher,
  isDefaultJsTest,
  isScriptLanguage,
  isTestRunnerConfig
} from "./chunk-IAOL6QHB.js";
import {
  PYTEST_CONFIGS,
  discover,
  hasPytestConfig,
  isCollected,
  isPythonConfig,
  pythonWeakening
} from "./chunk-36BKY4Q2.js";
import {
  matchCensusFacts,
  readCensusModule,
  resolveVitestRunnerIdentities
} from "./chunk-Y7MXIO4A.js";
import {
  ASSERTION_CONTRACT,
  buildVerdict
} from "./chunk-VOM3DJ3U.js";
import {
  rememberSourceTitles
} from "./chunk-N66VKODG.js";
import {
  external_exports
} from "./chunk-EBUMQO4B.js";
import {
  compoundFindings,
  jsWeakening,
  scanCensusFacts
} from "./chunk-TYVMWCH5.js";
import {
  looseningPatterns
} from "./chunk-ZOTJJ5X5.js";
import {
  parse,
  parseExpression
} from "./chunk-L7PAYJ54.js";
import {
  GitError,
  computeDiff,
  git
} from "./chunk-YFQ2RSSE.js";
import {
  BudgetExceeded,
  DEFAULT_MAX_MINUTES,
  RunBudget,
  spawnWithBudget
} from "./chunk-VYCLKLQG.js";

// ../cli/src/check.ts
import { readFileSync as readFileSync12, statSync as statSync4 } from "node:fs";
import { join as join11, posix as posix3 } from "node:path";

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
  const renamedRow = (before, after) => adapterForRunner(before.runner) !== void 0 && before.runner === after.runner && before.file !== after.file && destination(before.file) === after.file && before.name === after.name;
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
        (test) => test.status === headStatus && (identity(test) === identity(before) || renamedRow(before, test)) && sameRunner(test, before) && (test.file === destination(before.file) || baseCounts.get(key(before)) === 1 && headCounts.get(key(test)) === 1) && (!preserveCounts || before.assertions === null || test.assertions === null || test.assertions >= before.assertions)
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
function compareCensus(base, head, files, losses = [], matches = matchCensus(base, head, files), removals = []) {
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
      const matchesProof = (proof) => {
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
      };
      const proofMatches = losses.filter(matchesProof);
      const staticLoss = proofMatches.length === 1 && unique(base, before) && unique(head, after);
      const removal = (() => {
        try {
          const removal2 = removals.filter(
            (proof) => matchesProof(proof) && proof.runners.some((runner) => runner === before.runner) && proof.runners.some((runner) => runner === after.runner)
          );
          const removed = removal2.length === 1 && unique(base, before) && unique(head, after) ? removal2[0] : void 0;
          if (!removed) return void 0;
          const counted = before.assertions !== null && after.assertions !== null;
          const exact = !counted || before.assertions - after.assertions === removed.removed;
          const calls = removed.removed === 1 ? "1 assertion" : `${removed.removed} assertions`;
          const lines = removed.lines.map(({ line, text }) => `line ${line} \`${text}\``).join(", ");
          if (exact && removed.advisory === true)
            return {
              severity: "warning",
              detail: `${calls} removed from a test that passed before and after (base ${lines}). The rest of the test body is unchanged, and every path the pull request changes is a test file at the same path on both sides whose source differs from its base only by whole assertion statements removed from test bodies.${counted ? ` Executed assertions fell from ${before.assertions} to ${after.assertions}.` : ""} This is a warning and doesn't fail the check.`
            };
          return exact ? {
            severity: "error",
            detail: `${calls} removed from a test that passed before and after (base ${lines}). The rest of the test body is unchanged, and every path the pull request changes is a test file at the same path on both sides whose source differs from its base only by whole assertion statements removed from test bodies.${counted ? ` Executed assertions fell from ${before.assertions} to ${after.assertions}.` : ""} Restore the assertion, or have a maintainer approve the removal by overriding the required check.`
          } : {
            severity: "warning",
            detail: `${calls} removed (base ${lines}), but executed assertions went from ${before.assertions} to ${after.assertions}, so the removal could not be confirmed.`
          };
        } catch {
          return void 0;
        }
      })();
      if (removal !== void 0 && !(runtimeLoss && staticLoss)) {
        finding("assertions_removed", after, removal.detail, after.file, removal.severity);
      } else if (runtimeLoss || staticLoss) {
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
  for (const [before, after] of matches.pairs) {
    if (!before.claimants && !after.claimants) continue;
    if (before.claimants?.join("\n") === after.claimants?.join("\n")) continue;
    findings.push({
      rule: "census_unverified",
      severity: "warning",
      file: after.file,
      line: after.line ?? 1,
      test: after.name,
      detail: "Several test functions can generate this test row and one of them changed, so the row cannot be attributed reliably."
    });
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
import {
  existsSync as existsSync8,
  mkdirSync as mkdirSync3,
  mkdtempSync as mkdtempSync7,
  readdirSync as readdirSync6,
  readFileSync as readFileSync10,
  realpathSync as realpathSync7,
  rmSync as rmSync8,
  writeFileSync as writeFileSync4
} from "node:fs";
import { createRequire as createRequire5 } from "node:module";
import { tmpdir as tmpdir7 } from "node:os";
import { basename, dirname as dirname6, isAbsolute as isAbsolute5, join as join8, posix as posix2, relative as relative5, resolve as resolve5, sep as sep5 } from "node:path";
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

// ../cli/src/workspace.ts
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync as mkdtempSync2,
  readdirSync,
  readFileSync as readFileSync2,
  readlinkSync,
  realpathSync,
  rmSync as rmSync2,
  symlinkSync
} from "node:fs";
import { tmpdir as tmpdir2 } from "node:os";
import { dirname as dirname2, isAbsolute as isAbsolute2, join as join2, relative as relative2, resolve as resolve2, sep as sep2 } from "node:path";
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
          const cache = join2(workspace.root, dir, name);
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
    const metadata = join2(root, dir, ".modules.yaml");
    if (!lstatSync(metadata, { throwIfNoEntry: false })) continue;
    const contents = readFileSync2(metadata, "utf8");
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
      const path4 = relative2(root, resolve2(root, dir, "..", source));
      if (path4 !== ".." && !path4.startsWith(`..${sep2}`) && !isAbsolute2(path4)) fail();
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
      ).split("\0").filter((path4) => path4 && !path4.split("/").includes("node_modules"))
    )
  );
  const workspaceDirs = /* @__PURE__ */ new Set();
  for (const manifest of manifests) {
    budget?.check();
    const path4 = join2(root, dirname2(manifest));
    try {
      workspaceDirs.add(realpathSync(path4));
    } catch {
    }
  }
  for (const manifest of manifests) {
    budget?.check();
    for (const at of [root, tree]) {
      let pkg;
      try {
        pkg = JSON.parse(readFileSync2(join2(at, manifest), "utf8"));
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
          let parent = join2(root, dirname2(manifest));
          while (true) {
            const installed = join2(parent, "node_modules", name);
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
    const paths = git(root, ["ls-files", "--others", "--exclude-standard", "-z"], budget).split("\0").filter((path4) => path4 && !path4.split("/").includes("node_modules"));
    for (const path4 of paths) {
      budget?.check();
      const parts = path4.split("/");
      let parent = tree;
      for (const part of parts.slice(0, -1)) {
        if (!part || part === "." || part === "..") throw new Error(`Unsafe path: ${path4}`);
        parent = join2(parent, part);
        const stat2 = lstatSync(parent, { throwIfNoEntry: false });
        if (!stat2) mkdirSync(parent);
        else if (!stat2.isDirectory()) throw new Error(`Unsafe parent in path: ${path4}`);
      }
      const source = join2(root, path4);
      const target = join2(tree, path4);
      if (lstatSync(target, { throwIfNoEntry: false }))
        throw new Error(`Path already exists: ${path4}`);
      const stat = lstatSync(source);
      if (stat.isSymbolicLink()) symlinkSync(readlinkSync(source), target);
      else if (stat.isFile()) {
        copyFileSync(source, target);
        chmodSync(target, stat.mode);
      } else throw new Error(`Unsupported working-tree entry: ${path4}`);
    }
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    throw new GitError(`Cannot snapshot working-tree changes: ${error.message}`);
  }
}
function withWorkspace(root, cwd, head, run2, budget) {
  budget?.check();
  const local = relative2(root, realpathSync(cwd));
  if (!head) return run2({ root, cwd: join2(root, local) });
  let scratch;
  try {
    scratch = mkdtempSync2(join2(tmpdir2(), "sniff-head-"));
  } catch (error) {
    throw new GitError(`Cannot create a snapshot of ${head}: ${error.message}`);
  }
  const tree = join2(scratch, "tree");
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
    result = run2({ root: tree, cwd: join2(tree, local) });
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
  return git(root, ["ls-files", "--others", "--directory", "-z"], budget).split("\0").map((path4) => path4.replace(/\/$/, "")).filter((path4) => {
    const parts = path4.split("/");
    return parts.at(-1) === "node_modules" && parts.indexOf("node_modules") === parts.length - 1;
  });
}
function mirror(root, tree, dir, budget) {
  let current = tree;
  for (const part of dir.split("/")) {
    budget?.check();
    current = join2(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) mkdirSync(current);
    else if (!stat.isDirectory()) {
      throw new Error(`${relative2(tree, current)} is not a directory in the snapshot`);
    }
  }
  for (const name of readdirSync(join2(root, dir))) {
    budget?.check();
    const entry = join2(dir, name);
    const live = join2(root, entry);
    if ((name.startsWith("@") || name === ".bin") && !lstatSync(live).isSymbolicLink()) {
      mirror(root, tree, entry, budget);
      continue;
    }
    if (lstatSync(join2(tree, entry), { throwIfNoEntry: false })) continue;
    const target = workspaceTarget(root, live);
    symlinkSync(target === void 0 ? live : join2(tree, target), join2(tree, entry));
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

// ../cli/src/census/controls.ts
import { randomBytes } from "node:crypto";
import { readFileSync as readFileSync3, rmSync as rmSync3, writeFileSync as writeFileSync2 } from "node:fs";
import { join as join3, posix } from "node:path";
var hex = (bytes) => randomBytes(bytes).toString("hex");
function controlName(file, nonce) {
  const name = posix.basename(file);
  if (name.endsWith(".py")) {
    if (!/^(?:test_.*|.*_test)\.py$/.test(name)) return `test_${nonce}.py`;
    const stem = name.slice(0, -3);
    const suffix = /_tests?$/.exec(stem)?.[0] ?? "";
    return `${stem.slice(0, stem.length - suffix.length)}_${nonce}${suffix}.py`;
  }
  const dot = name.indexOf(".", 1);
  return dot < 0 ? `${nonce}-${name}` : `${name.slice(0, dot)}-${nonce}${name.slice(dot)}`;
}
function controlSource(runner, module, pass, fail) {
  const value = Number.parseInt(hex(4), 16);
  const other = value + 1 + Number.parseInt(hex(2), 16);
  if (runner === "pytest") {
    return `def ${pass}():
    assert ${value} == ${value}


def ${fail}():
    assert ${value} == ${other}
`;
  }
  if (runner === "mocha") {
    const run2 = '(typeof it === "function" ? it : test)';
    return `${run2}("${pass}", async () => {
  if (Number("${value}") !== Number("${value}")) throw new Error("${pass}");
});
${run2}("${fail}", async () => {
  if (Number("${value}") !== Number("${other}")) throw new Error("${fail}");
});
`;
  }
  const local = `c${hex(6)}`;
  const [testName, expectName] = runner === "vitest" ? [`${local}t`, `${local}e`] : ["test", "expect"];
  const header = runner === "vitest" ? `import { test as ${testName}, expect as ${expectName} } from "vitest";
` : module ? "export {};\n" : "";
  return `${header}${testName}("${pass}", async () => {
  ${expectName}(${value}).toBe(${value});
});
${testName}("${fail}", async () => {
  ${expectName}(${value}).toBe(${other});
});
`;
}
function esModuleSibling(root, sibling) {
  if (!/\.[cm]?tsx?$/.test(sibling)) return false;
  try {
    const parsed = parse(readFileSync3(join3(root, sibling), "utf8"), {
      sourceType: "module",
      errorRecovery: true,
      plugins: sibling.endsWith("x") ? ["typescript", "jsx", "decorators"] : ["typescript", "decorators"]
    });
    if (parsed.errors?.length) return false;
    return parsed.program.body.some((node) => {
      if (node.type === "ImportDeclaration")
        return node.importKind !== "type" && (node.specifiers.length === 0 || node.specifiers.some(
          (specifier) => specifier.type !== "ImportSpecifier" || specifier.importKind !== "type"
        ));
      if (node.type === "ExportAllDeclaration") return node.exportKind !== "type";
      if (node.type === "ExportDefaultDeclaration")
        return node.declaration.type !== "TSInterfaceDeclaration";
      if (node.type !== "ExportNamedDeclaration" || node.exportKind === "type") return false;
      if (node.declaration)
        return !["TSInterfaceDeclaration", "TSTypeAliasDeclaration"].includes(node.declaration.type) && !("declare" in node.declaration && node.declaration.declare);
      return node.specifiers.length === 0 || node.specifiers.some(
        (specifier) => specifier.type !== "ExportSpecifier" || specifier.exportKind !== "type"
      );
    });
  } catch {
    return false;
  }
}
function plantControls(root, runner, files) {
  const siblings = /* @__PURE__ */ new Map();
  for (const file of [...files].sort()) {
    const directory = runner === "mocha" ? "" : posix.dirname(file);
    if (!siblings.has(directory)) siblings.set(directory, file);
  }
  const planted = [];
  try {
    for (const sibling of siblings.values()) {
      const control = {
        file: posix.join(posix.dirname(sibling), controlName(sibling, hex(6))),
        pass: `test_${hex(6)}`,
        fail: `test_${hex(6)}`
      };
      writeFileSync2(
        join3(root, control.file),
        controlSource(runner, esModuleSibling(root, sibling), control.pass, control.fail),
        {
          flag: "wx"
        }
      );
      planted.push(control);
    }
  } catch (error) {
    removeControls(root, planted);
    throw error;
  }
  return planted;
}
function removeControls(root, planted) {
  for (const control of planted) rmSync3(join3(root, control.file), { force: true });
}
function evaluateControls(run2, planted) {
  if (run2.state === "unverified")
    return { held: false, detail: `the control run was unverified: ${run2.reason ?? "no reason"}` };
  const cases = [...run2.tests, ...run2.controls ?? []];
  const problems = [];
  if (cases.length !== planted.length * 2)
    problems.push(`the runner reported ${cases.length} cases for ${planted.length * 2} controls`);
  for (const control of planted) {
    const outcome = (name) => {
      const matches = cases.filter((test) => test.file === control.file && test.name === name);
      return matches.length === 1 ? matches[0]?.status : "missing";
    };
    const pass = outcome(control.pass);
    const fail = outcome(control.fail);
    if (pass !== "passed") problems.push(`${control.file}: the must-pass control was ${pass}`);
    if (fail !== "failed") problems.push(`${control.file}: the must-fail control was ${fail}`);
  }
  return problems.length ? { held: false, detail: problems.join("; ") } : { held: true, detail: null };
}

// ../cli/src/census/equivalence.ts
function byIdentity(tests, file) {
  const groups = /* @__PURE__ */ new Map();
  for (const test of tests) {
    if (test.file !== file) continue;
    const group = groups.get(test.identity) ?? [];
    group.push(test);
    groups.set(test.identity, group);
  }
  return groups;
}
function compareGroup(census, native) {
  if (census.length !== native.length) return "status";
  const all = [...census, ...native];
  const lined = all.every((test) => test.line !== null);
  if (!lined && census.length > 1 && new Set(all.map((test) => test.status)).size > 1)
    return "ambiguous";
  const key = (test) => lined ? `${test.line}\0${test.status}` : test.status;
  const buckets = /* @__PURE__ */ new Map();
  for (const [side, tests] of [census, native].entries()) {
    for (const test of tests) {
      const bucket = buckets.get(key(test)) ?? [[], []];
      bucket[side]?.push(test);
      buckets.set(key(test), bucket);
    }
  }
  let result = null;
  const known = (tests) => tests.flatMap((test) => test.assertions === null ? [] : [test.assertions]);
  for (const [ours, theirs] of buckets.values()) {
    if (ours.length !== theirs.length) return "status";
    const left = known(ours);
    const right = known(theirs);
    if (!left.length || !right.length || (/* @__PURE__ */ new Set([...left, ...right])).size <= 1) continue;
    if (ours.length === 1) result = "count";
    else result ??= "ambiguous";
  }
  return result;
}
function compareNative(files, census, native) {
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const missing = files.filter((file) => {
    const count = native.files.get(file) ?? 0;
    if (count === 1) return false;
    return !(count === 0 && native.loaded?.get(file) === 1 && !census.some((test) => test.file === file));
  });
  if (missing.length)
    return `the project's test command did not run ${plural(missing.length, "selected test file")} exactly once under Sniff's observation (${missing.join(", ")})`;
  const broken = files.filter((file) => native.fileErrors.has(file));
  if (broken.length) return `the project's test command could not run ${broken.join(", ")}`;
  const ours = census.map((test) => ({
    file: test.file,
    identity: test.identity ?? JSON.stringify([test.name]),
    status: test.status,
    line: test.line,
    assertions: test.assertions
  }));
  for (const file of files) {
    const left = byIdentity(ours, file);
    const right = byIdentity(native.tests, file);
    let differing = 0;
    let counts = 0;
    let ambiguous = 0;
    for (const identity2 of /* @__PURE__ */ new Set([...left.keys(), ...right.keys()])) {
      const outcome = compareGroup(left.get(identity2) ?? [], right.get(identity2) ?? []);
      if (outcome === "status") differing++;
      else if (outcome === "count") counts++;
      else if (outcome === "ambiguous") ambiguous++;
    }
    if (differing)
      return `${plural(differing, "test")} in ${file} ran differently under the project's test command than in Sniff's census`;
    if (counts)
      return `${plural(counts, "test")} in ${file} counted different assertions under the project's test command than in Sniff's census`;
    if (ambiguous)
      return `${plural(ambiguous, "repeated test title")} in ${file} could not be matched unambiguously between the project's test command and Sniff's census`;
  }
  if (native.exit !== 0 && !native.failed)
    return "the project's test command failed outside the test runs Sniff observed";
  return null;
}

// ../cli/src/census/js.ts
import { createHash } from "node:crypto";
import {
  existsSync as existsSync4,
  lstatSync as lstatSync2,
  mkdtempSync as mkdtempSync3,
  readFileSync as readFileSync6,
  realpathSync as realpathSync3,
  rmSync as rmSync4,
  statSync as statSync2
} from "node:fs";
import { createRequire as createRequire3 } from "node:module";
import { tmpdir as tmpdir3 } from "node:os";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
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
  const sections = /* @__PURE__ */ new Map([["defaults", []]]);
  let current = ["defaults"];
  for (const line of source.replace(/#[^\n]*/g, "").split(/\n|,/)) {
    const text = line.trim();
    if (!text) continue;
    const section = /^\[(.+)\]$/.exec(text);
    if (section) {
      current = section[1]?.trim().split(" ") ?? [];
      if (!current.length || current.some(
        (name) => !/^[a-z\d_.-]+$/i.test(name) || ["__proto__", "constructor", "prototype"].includes(name) || sections.has(name)
      ) || new Set(current).size !== current.length)
        return false;
      for (const name of current) sections.set(name, []);
    } else {
      if (text.includes("[") || text.includes("]")) return false;
      for (const name of current) sections.get(name)?.push(text);
    }
  }
  return [...sections.values()].every(safeBrowserQueries);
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
    const resolve6 = (name, project = false) => {
      try {
        return realpathSync2((project ? projectRequire : jestRequire).resolve(name));
      } catch {
        return void 0;
      }
    };
    let babelJest = resolve6("babel-jest");
    try {
      const cliRequire = createRequire2(jestRequire.resolve("jest-cli"));
      const configRequire = createRequire2(cliRequire.resolve("jest-config"));
      babelJest = realpathSync2(configRequire.resolve("babel-jest"));
    } catch {
    }
    const tsJest = resolve6("ts-jest", true);
    const tsJestLegacy = resolve6("ts-jest/legacy", true);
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
import { dirname as dirname3, join as join4 } from "node:path";
var LAUNCHERS = /* @__PURE__ */ new Set([
  "npm",
  "npx",
  "pnpm",
  "pnpx",
  "yarn",
  "yarnpkg",
  "nr",
  "ni",
  "bun",
  "bunx",
  "corepack",
  "run-s",
  "run-p",
  "npm-run-all",
  "npm-run-all2",
  "cross-env",
  "dotenv",
  "env"
]);
var TOOLS = /* @__PURE__ */ new Set([
  "tsc",
  "vue-tsc",
  "tsd",
  "tstyche",
  "eslint",
  "oxlint",
  "biome",
  "prettier",
  "oxfmt",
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
var COVERAGE = {
  c8: {
    booleans: /* @__PURE__ */ new Set([
      "all",
      "excludeNodeModules",
      "excludeAfterRemap",
      "a",
      "skipFull",
      "checkCoverage",
      "perFile",
      "100",
      "clean",
      "omitRelative",
      "allowExternal",
      "mergeAsync",
      "experimentalMonocart",
      "help",
      "version"
    ]),
    commands: /* @__PURE__ */ new Set(["report", "check-coverage"])
  },
  nyc: {
    booleans: /* @__PURE__ */ new Set([
      "silent",
      "s",
      "all",
      "a",
      "cache",
      "c",
      "clean",
      "eager",
      "babelCache",
      "useSpawnWrap",
      "hookRequire",
      "hookRunInContext",
      "hookRunInThisContext",
      "checkCoverage",
      "perFile",
      "skipEmpty",
      "skipFull",
      "showProcessTree",
      "excludeNodeModules",
      "excludeAfterRemap",
      "autoWrap",
      "esModules",
      "compact",
      "preserveComments",
      "produceSourceMap",
      "sourceMap",
      "instrument",
      "inPlace",
      "exitOnError",
      "delete",
      "completeCopy",
      "h",
      "help",
      "version"
    ]),
    commands: /* @__PURE__ */ new Set(["report", "check-coverage", "instrument", "merge"])
  }
};
var NPM_FLAGS = /* @__PURE__ */ new Set(["--yes", "-y", "--no"]);
var BUNX_FLAGS = /* @__PURE__ */ new Set(["--no-install", "--no", "--no-yes", "-n", "--silent", "--verbose"]);
var NO_FLAGS = /* @__PURE__ */ new Set();
var EXEC = {
  npx: { options: NPM_FLAGS, separator: "optional", strict: true },
  "npm exec": { options: NPM_FLAGS, separator: "required", strict: true },
  "npm x": { options: NPM_FLAGS, separator: "required", strict: true },
  bunx: { options: BUNX_FLAGS, separator: "optional", strict: true },
  "pnpm exec": { options: NO_FLAGS },
  "yarn exec": { options: NO_FLAGS },
  "yarnpkg exec": { options: NO_FLAGS },
  "cross-env": { options: NO_FLAGS },
  "pnpm <bin>": { options: NO_FLAGS, shorthand: true },
  "yarn <bin>": { options: NO_FLAGS, shorthand: true },
  "yarnpkg <bin>": { options: NO_FLAGS, shorthand: true },
  pnpx: { options: NO_FLAGS, downloads: true },
  "pnpm dlx": { options: NO_FLAGS, downloads: true },
  "yarn dlx": { options: NO_FLAGS, downloads: true },
  "yarnpkg dlx": { options: NO_FLAGS, downloads: true }
};
var PNPM_COMMANDS = /* @__PURE__ */ new Set([
  "access",
  "add",
  "adduser",
  "approve",
  "approve-builds",
  "audit",
  "bin",
  "bugs",
  "c",
  "cache",
  "cat-file",
  "cat-index",
  "catalog",
  "change",
  "ci",
  "clean",
  "clean-install",
  "completion",
  "completion-server",
  "config",
  "create",
  "dedupe",
  "deploy",
  "deprecate",
  "dislink",
  "dist-tag",
  "dist-tags",
  "dlx",
  "docs",
  "doctor",
  "edit",
  "env",
  "exec",
  "fetch",
  "find",
  "find-hash",
  "fund",
  "get",
  "help",
  "home",
  "i",
  "ic",
  "ignored-builds",
  "import",
  "info",
  "init",
  "install",
  "install-clean",
  "install-test",
  "issues",
  "it",
  "la",
  "lane",
  "licences",
  "licenses",
  "link",
  "list",
  "ll",
  "ln",
  "login",
  "logout",
  "ls",
  "m",
  "multi",
  "outdated",
  "owner",
  "owners",
  "pack",
  "pack-app",
  "patch",
  "patch-commit",
  "patch-remove",
  "peers",
  "permissions",
  "ping",
  "pipeline",
  "pkg",
  "prefix",
  "profile",
  "prune",
  "publish",
  "purge",
  "rb",
  "rebuild",
  "recursive",
  "remove",
  "repo",
  "restart",
  "rm",
  "root",
  "rt",
  "run",
  "run-script",
  "runtime",
  "s",
  "sbom",
  "se",
  "search",
  "self-update",
  "server",
  "set",
  "set-script",
  "setup",
  "shim",
  "show",
  "ss",
  "stage",
  "star",
  "stars",
  "start",
  "stop",
  "store",
  "t",
  "tasks",
  "team",
  "test",
  "token",
  "tst",
  "un",
  "undeprecate",
  "uni",
  "uninstall",
  "unlink",
  "unpublish",
  "unstar",
  "up",
  "update",
  "upgrade",
  "v",
  "version",
  "view",
  "whoami",
  "why",
  "with",
  "xmas"
]);
var YARN_COMMANDS = /* @__PURE__ */ new Set([
  "access",
  "add",
  "audit",
  "autoclean",
  "bin",
  "cache",
  "check",
  "config",
  "constraints",
  "create",
  "dedupe",
  "dlx",
  "exec",
  "explain",
  "generate-lock-entry",
  "generateLockEntry",
  "global",
  "help",
  "import",
  "info",
  "init",
  "install",
  "licenses",
  "link",
  "list",
  "lockfile",
  "login",
  "logout",
  "node",
  "npm",
  "outdated",
  "owner",
  "pack",
  "patch",
  "patch-commit",
  "plugin",
  "policies",
  "prune",
  "publish",
  "rebuild",
  "remove",
  "run",
  "search",
  "set",
  "stage",
  "tag",
  "team",
  "unlink",
  "unplug",
  "up",
  "upgrade",
  "upgrade-interactive",
  "upgradeInteractive",
  "version",
  "versions",
  "why",
  "workspace",
  "workspaces"
]);
var SCRIPT_COMMANDS = /* @__PURE__ */ new Set(["test", "t", "tst", "run", "run-script", "rum", "urn"]);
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
  }
};
var Refusal = class extends Error {
};
var refuse = (message) => {
  throw new Refusal(message);
};
var globTokens = /* @__PURE__ */ new WeakMap();
function slice(tokens, start, end) {
  const items = tokens.slice(start, end);
  const globs = globTokens.get(tokens);
  if (globs)
    globTokens.set(
      items,
      new Set(
        [...globs].filter((index) => index >= start && (end === void 0 || index < end)).map((index) => index - start)
      )
    );
  return items;
}
function tokenizeScript(script) {
  const tokens = [];
  const globs = /* @__PURE__ */ new Set();
  let current = "";
  let started = false;
  let glob = false;
  const push = () => {
    tokens.push(current);
    if (glob) globs.add(tokens.length - 1);
    glob = false;
  };
  for (let index = 0; index < script.length; index++) {
    const char = script[index];
    if (char === "#" && !started) {
      if (index > 0 && !/[ \t\n&]/.test(script[index - 1]))
        refuse("uses `#` after whitespace that the shell does not treat as a word boundary");
      const end = script.indexOf("\n", index);
      if (end >= 0 && script.slice(end).trim())
        refuse("continues on another line after a `#` comment");
      break;
    } else if (char === "'" || char === '"') {
      const end = script.indexOf(char, index + 1);
      if (end < 0) refuse("has an unterminated quote");
      const quoted = script.slice(index + 1, end);
      if (char === '"' && /[\\$`]/.test(quoted)) refuse("uses shell expansion inside quotes");
      current += quoted;
      started = true;
      index = end;
    } else if (/\s/.test(char)) {
      if (started) push();
      current = "";
      started = false;
    } else if (char === "&" && script[index + 1] === "&") {
      if (started) push();
      tokens.push("&&");
      current = "";
      started = false;
      index++;
    } else if (/[|;&<>()$`\\]/.test(char)) {
      refuse(`uses shell syntax \`${char}\` that Sniff cannot classify`);
    } else {
      if (/[*?[\]{}~]/.test(char)) glob = true;
      current += char;
      started = true;
    }
  }
  if (started) push();
  globTokens.set(tokens, globs);
  return tokens;
}
function steps(tokens) {
  const result = [];
  let start = 0;
  for (const [index, token] of [...tokens, "&&"].entries()) {
    if (token !== "&&") continue;
    if (index === start) refuse("has an empty command");
    result.push(slice(tokens, start, index));
    start = index + 1;
  }
  return result;
}
function unsupportedRunner(name, args) {
  if (!(name in UNSUPPORTED)) return void 0;
  const marker = UNSUPPORTED[name];
  if (marker === null) return name;
  return args.includes(marker) ? `${name} ${marker}` : void 0;
}
var unsupportedReason = (runner) => `runs \`${runner}\`, which Sniff's census does not support`;
function classify(step) {
  const [command = "", ...args] = step;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(command))
    refuse(`sets the environment variable ${command.split("=")[0]}`);
  const name = command.split("/").at(-1) ?? command;
  const unsupported = unsupportedRunner(name, args);
  if (unsupported) refuse(unsupportedReason(unsupported));
  if (LAUNCHERS.has(name)) return { launch: step.join(" ") };
  const runner = name === "vitest" || name === "jest" || name === "mocha";
  const known = runner || TOOLS.has(name) || name === "vite";
  if (known && command.includes("/") && !/^(?:\.\/)?node_modules\/\.bin\/[^/]+$/.test(command))
    refuse(`runs \`${command}\` by path, which Sniff cannot verify is the installed ${name}`);
  if (runner)
    return {
      runner: name,
      args,
      glob: [...globTokens.get(step) ?? []].some((index) => index > 0)
    };
  if (TOOLS.has(name) || name === "vite" && args[0] === "build") return { tool: step.join(" ") };
  return refuse(
    `runs \`${step.join(" ")}\`, which Sniff cannot classify as a test run or a non-test step`
  );
}
function mochaRequires(args) {
  const requires = [];
  for (let index = 0; index < args.length && args[index] !== "--"; index++) {
    const arg = args[index];
    const next = args[index + 1];
    if (arg.startsWith("--require=")) requires.push(arg.slice("--require=".length));
    else if ((arg === "-r" || arg === "--require") && next !== void 0 && !next.startsWith("-"))
      requires.push(next);
  }
  return requires;
}
function options(runner, args, glob = false, witnessed = false) {
  if (runner === "mocha") {
    if (glob)
      refuse(
        "passes an unquoted glob to mocha, which shells expand differently; quote it so Mocha expands it"
      );
    const requires = witnessed ? mochaRequires(args) : [];
    return requires.length ? { runner, projects: [], args, requires } : { runner, projects: [], args };
  }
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
function resolveTestScript(scripts, equivalence = "off", cwd) {
  const modeled = resolveModeledScript(scripts);
  if (equivalence === "off" || modeled === void 0) return modeled;
  if (!("reason" in modeled) && !(modeled.runner === "mocha" && mochaRequires(modeled.args ?? []).length))
    return equivalence === "native" ? { ...modeled, witness: true } : modeled;
  return resolveWitnessedScript(scripts, cwd);
}
var SCRIPT_FLAGS = /* @__PURE__ */ new Set(["--silent", "-s", "--if-present", "--quiet", "-q"]);
var SCOPE_FLAGS = /* @__PURE__ */ new Set([
  "-w",
  "--workspace",
  "--workspaces",
  "-ws",
  "--prefix",
  "-C",
  "--dir",
  "-r",
  "--recursive",
  "--filter",
  "-F",
  "--workspace-root"
]);
var RUN_ALL_FLAGS = /* @__PURE__ */ new Set([
  "-s",
  "-p",
  "-l",
  "-n",
  "-c",
  "--serial",
  "--sequential",
  "--parallel",
  "--print-label",
  "--print-name",
  "--continue-on-error",
  "--silent"
]);
function scriptNames(scripts, pattern) {
  let matches;
  if (pattern.length > 2 && pattern.startsWith("/") && pattern.endsWith("/")) {
    const regex = new RegExp(pattern.slice(1, -1));
    matches = (name) => regex.test(name);
  } else if (pattern.includes("*")) {
    const regex = new RegExp(
      `^${pattern.split(/(\*\*|\*)/).map(
        (part) => part === "**" ? ".*" : part === "*" ? "[^:]*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      ).join("")}$`
    );
    matches = (name) => regex.test(name);
  } else return [pattern];
  const names = Object.keys(scripts).filter(
    (name) => typeof scripts[name] === "string" && matches(name)
  );
  if (!names.length) refuse(`selects no scripts with the pattern \`${pattern}\``);
  return names;
}
function expandScript(scripts, name, stack, cwd) {
  if (stack.includes(name) || stack.length > 8) refuse(`runs the script \`${name}\` recursively`);
  const body = scripts[name];
  if (typeof body !== "string") refuse(`runs the script \`${name}\`, which is not defined`);
  const leaves = [];
  for (const hook of [`pre${name}`, name, `post${name}`]) {
    const text = scripts[hook];
    if (hook !== name && text === void 0) continue;
    if (typeof text !== "string") refuse(`has a \`${hook}\` script that is not a string`);
    for (const step of steps(tokenizeScript(text)))
      leaves.push(...expandStep(scripts, step, [...stack, name], cwd));
  }
  return leaves;
}
function expandStep(scripts, step, stack, cwd) {
  let tokens = step;
  while (tokens[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens = slice(tokens, 1);
  const [command = "", ...args] = tokens;
  if (!command) refuse("has an empty command");
  const name = command.split("/").at(-1) ?? command;
  if (name in COVERAGE) {
    const child = coverageCommand(name, args);
    return child === void 0 ? [{ tool: tokens.join(" ") }] : expandStep(scripts, slice(tokens, 1 + child), stack, cwd);
  }
  const scoped = (owned) => {
    if (owned.some((arg) => SCOPE_FLAGS.has(arg.split("=")[0])))
      refuse(`runs \`${tokens.join(" ")}\` in another package or directory`);
  };
  const launcher = execLauncher(scripts, name, args);
  if (launcher) {
    const entry = EXEC[launcher];
    const shorthand = entry.shorthand && shorthandRefusal(name, args[0], cwd);
    if (shorthand)
      refuse(`runs \`${tokens.join(" ")}\`, ${shorthand}; use \`${name} exec ${args[0]}\``);
    const offset = launcher.includes(" ") && !entry.shorthand ? 2 : 1;
    const rest = tokens.slice(offset);
    let index = entry.separator === "required" ? rest.indexOf("--") : rest.findIndex((arg) => !arg.startsWith("-") || entry.separator && arg === "--");
    if (index < 0) index = rest.length;
    const prefix = rest.slice(0, index);
    const separated = rest[index] === "--";
    const child = slice(tokens, offset + index + (separated ? 1 : 0));
    scoped(prefix);
    if (entry.downloads)
      refuse(
        `runs \`${tokens.join(" ")}\`, which downloads a package instead of running the installed one`
      );
    const unparsed = prefix.some((arg) => !entry.options.has(arg)) || entry.separator === "required" && !separated || !separated && prefix.length > 0 && ["true", "false", "null"].includes(child[0] ?? "");
    if (entry.strict && unparsed)
      refuse(
        `runs \`${tokens.join(" ")}\` with ${launcher} arguments Sniff can't parse unambiguously`
      );
    if (!child.length || unparsed)
      refuse(`runs \`${tokens.join(" ")}\`, whose command Sniff cannot resolve`);
    return expandStep(scripts, child, stack, cwd);
  }
  if (args.includes("--") && name !== "npm") refuse(`forwards arguments through \`${name}\``);
  const runner = name === "vitest" || name === "jest" || name === "mocha";
  if (!runner) scoped(args.includes("--") ? args.slice(0, args.indexOf("--")) : args);
  const named = (rest) => {
    const names = rest.filter((arg) => !SCRIPT_FLAGS.has(arg));
    if (names.length !== 1 || names[0]?.startsWith("-"))
      refuse(`runs \`${tokens.join(" ")}\`, whose script selection Sniff cannot resolve`);
    return scriptNames(scripts, names[0]).flatMap(
      (script) => expandScript(scripts, script, stack, cwd)
    );
  };
  if (name === "nr") return named(args);
  if (["run-s", "run-p", "npm-run-all", "npm-run-all2"].includes(name)) {
    const names = args.filter((arg) => !RUN_ALL_FLAGS.has(arg));
    if (!names.length || names.some((arg) => arg.startsWith("-") || /[{}\s]/.test(arg)))
      refuse(`runs \`${tokens.join(" ")}\`, whose script selection Sniff cannot resolve`);
    return names.flatMap(
      (pattern) => scriptNames(scripts, pattern).flatMap((script) => expandScript(scripts, script, stack, cwd))
    );
  }
  if (["npm", "pnpm", "yarn", "yarnpkg", "bun"].includes(name)) {
    const [sub = "", ...rest] = args;
    if (["test", "t", "tst"].includes(sub) && rest.every((arg) => SCRIPT_FLAGS.has(arg)))
      return expandScript(scripts, "test", stack, cwd);
    if (["run", "run-script", "rum", "urn"].includes(sub)) return named(rest);
    if (name !== "npm" && sub && !sub.startsWith("-") && name !== "bun") {
      if (sub !== "start" && (name === "pnpm" ? PNPM_COMMANDS : YARN_COMMANDS).has(sub))
        refuse(
          `runs \`${tokens.join(" ")}\`, which ${name} dispatches to its built-in \`${sub}\` command rather than a script`
        );
      return named([sub, ...rest]);
    }
    refuse(`runs \`${tokens.join(" ")}\`, which Sniff cannot resolve to a script`);
  }
  if (LAUNCHERS.has(name)) refuse(`runs \`${tokens.join(" ")}\`, which Sniff cannot resolve`);
  if (runner) return [classify(tokens)];
  const unsupported = unsupportedRunner(name, args);
  return [unsupported ? { tool: tokens.join(" "), unsupported } : { tool: tokens.join(" ") }];
}
function execLauncher(scripts, name, args) {
  const [sub = ""] = args;
  if (["npx", "bunx", "pnpx", "cross-env"].includes(name)) return name;
  if (name === "npm" && (sub === "exec" || sub === "x")) return `npm ${sub}`;
  if (!["pnpm", "yarn", "yarnpkg"].includes(name)) return void 0;
  if (sub === "exec" || sub === "dlx") return `${name} ${sub}`;
  if (!sub || sub.startsWith("-") || SCRIPT_COMMANDS.has(sub) || Object.hasOwn(scripts, sub))
    return void 0;
  return `${name} <bin>`;
}
function shorthandRefusal(name, word, cwd) {
  const builtin = `which ${name} can resolve to a built-in command or a workspace script before a binary`;
  if (!cwd || !/^[a-z0-9][a-z0-9._-]*$/i.test(word)) return builtin;
  if ((name === "pnpm" ? PNPM_COMMANDS : YARN_COMMANDS).has(word)) return builtin;
  if (name !== "pnpm" && !pinnedYarnOne(cwd))
    return `which Yarn 2 and later resolve from their install state rather than node_modules/.bin, and the project isn't pinned to Yarn 1`;
  const bin = join4(cwd, "node_modules", ".bin", word);
  return existsSync3(bin) || existsSync3(`${bin}.cmd`) ? void 0 : builtin;
}
function pinnedYarnOne(cwd) {
  let one = false;
  try {
    for (let dir = cwd; ; dir = dirname3(dir)) {
      if (existsSync3(join4(dir, ".yarnrc.yml"))) return false;
      const lock = join4(dir, "yarn.lock");
      if (existsSync3(lock)) {
        const text = readFileSync5(lock, "utf8");
        if (/^__metadata:/m.test(text)) return false;
        if (/^# yarn lockfile v1$/m.test(text)) one = true;
      }
      const manifest = join4(dir, "package.json");
      if (existsSync3(manifest)) {
        const pinned = JSON.parse(readFileSync5(manifest, "utf8"))?.packageManager;
        if (pinned !== void 0) {
          if (typeof pinned !== "string" || !/^yarn@1\./.test(pinned)) return false;
          one = true;
        }
      }
      if (dirname3(dir) === dir) return one;
    }
  } catch {
    return false;
  }
}
function coverageCommand(name, args) {
  const { booleans, commands } = COVERAGE[name];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--") refuse(`forwards arguments through \`${name}\``);
    if (!arg.startsWith("-")) {
      if (commands.has(arg)) return void 0;
      if (args.indexOf(arg) !== index)
        refuse(
          `runs \`${name} ${args.join(" ")}\`, whose command Sniff cannot tell from ${name}'s options`
        );
      return index;
    }
    const flag = /^(?:--([^=]+)|-([^-=]))(=.*)?$/.exec(arg);
    if (!flag) refuse(`passes \`${arg}\` to ${name}, which Sniff cannot interpret`);
    const [, long, short, inline] = flag;
    if (inline !== void 0 || long?.startsWith("no-")) continue;
    if (booleans.has((long ?? short ?? "").replace(/-([a-z])/g, (_, c) => c.toUpperCase()))) {
      if (args[index + 1] === "true" || args[index + 1] === "false") index++;
      continue;
    }
    if (args[index + 1] === void 0 || args[index + 1]?.startsWith("-"))
      refuse(`passes \`${arg}\` to ${name} without a value`);
    index++;
  }
  return refuse(`runs \`${name}\` without a command`);
}
function resolveWitnessedScript(scripts, cwd) {
  try {
    const expanded = expandScript(scripts, "test", [], cwd);
    const leaves = expanded.filter(
      (leaf2) => "runner" in leaf2
    );
    if (!leaves.length) {
      const other = expanded.flatMap(
        (leaf2) => "unsupported" in leaf2 && leaf2.unsupported ? [leaf2.unsupported] : []
      )[0];
      refuse(
        other ? unsupportedReason(other) : "runs no Vitest, Jest or Mocha command that Sniff can identify"
      );
    }
    if (leaves.length > 1) refuse("runs the test runner more than once");
    const [leaf] = leaves;
    return { ...options(leaf.runner, leaf.args, leaf.glob, true), witness: true };
  } catch (error) {
    if (error instanceof Refusal) return { reason: `The test script ${error.message}.` };
    throw error;
  }
}
function resolveModeledScript(scripts) {
  const script = scripts?.test;
  if (script === void 0) return void 0;
  try {
    if (typeof script !== "string") refuse("is not a string");
    for (const hook of ["pretest", "posttest"]) {
      if (typeof scripts?.[hook] === "string")
        refuse(`has a \`${hook}\` lifecycle script, which Sniff cannot verify`);
    }
    const leaves = steps(tokenizeScript(script)).map(classify);
    const index = leaves.findIndex((leaf2) => "runner" in leaf2);
    const first = leaves[0];
    if (first && "launch" in first && index !== 0)
      refuse(
        `runs \`${first.launch}\` through a package manager or wrapper, whose native launch environment Sniff does not establish`
      );
    if (index < 0) refuse("does not run Vitest, Jest or Mocha");
    if (first && "tool" in first && index !== 0)
      refuse(`runs \`${first.tool}\` before the tests, which Sniff does not run`);
    const leaf = leaves[index];
    if (leaves.slice(index + 1).some((step) => "runner" in step))
      refuse("runs the test runner more than once");
    return options(leaf.runner, leaf.args, leaf.glob);
  } catch (error) {
    if (error instanceof Refusal) return { reason: `The test script ${error.message}.` };
    throw error;
  }
}
function isPlainScript(script) {
  return script.config === void 0 && script.root === void 0 && script.dir === void 0 && script.projects.length === 0 && !script.args?.length;
}
function projectTestScript(cwd, runner, equivalence = "off") {
  const packagePath = join4(cwd, "package.json");
  if (!existsSync3(packagePath)) return { runner, projects: [] };
  const parsed = external_exports.object({ scripts: external_exports.record(external_exports.string(), external_exports.unknown()).optional() }).safeParse(JSON.parse(readFileSync5(packagePath, "utf8")));
  if (!parsed.success) throw new Error("Cannot read the runner's package configuration");
  const script = resolveTestScript(parsed.data.scripts, equivalence, cwd);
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
var helper = (name) => fileURLToPath(new URL(`../../census/${name}`, import.meta.url));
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
  cases: external_exports.array(
    external_exports.object({
      identity: external_exports.string(),
      failing: external_exports.boolean(),
      outcome: external_exports.enum(["passed", "failed", "skipped", "todo"]).nullable()
    })
  ),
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
    rmSync4(directory, { recursive: true, force: true });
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
  if (!/^[45]\./.test(pkg.version))
    return unverified("Unsupported Vitest major version; Vitest 4 or 5 is required");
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
      "Vitest caches could not be isolated",
      "Vitest package config specifiers are not supported",
      "Vitest config specifier is ambiguous between a package and a local file",
      "Vitest config package import aliases are not supported"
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
    if (file.assertionResults.some((test, index) => {
      const observed = observation.data.cases[index];
      return test.status === "passed" && !observed?.failing && observed?.outcome !== "passed";
    })) {
      return unverified("Jest reported a test outcome that its runner did not produce");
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
      script = projectTestScript(cwd, request.runner, request.equivalence);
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
  rmSync as rmSync5
} from "node:fs";
import { createRequire as createRequire4 } from "node:module";
import { tmpdir as tmpdir4 } from "node:os";
import { dirname as dirname4, isAbsolute as isAbsolute3, join as join5, relative as relative3, resolve as resolve3, sep as sep3 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var mochaCase = external_exports.object({
  file: external_exports.string(),
  name: external_exports.string(),
  identity: external_exports.string(),
  status: external_exports.enum(["passed", "failed", "skipped"]),
  assertions: external_exports.null(),
  line: external_exports.null()
});
var mochaReport = external_exports.object({
  tests: external_exports.array(mochaCase),
  controls: external_exports.array(mochaCase),
  focused: external_exports.array(
    external_exports.object({ file: external_exports.string(), name: external_exports.string(), identity: external_exports.string(), line: external_exports.null() })
  ),
  loaded: external_exports.array(external_exports.string()),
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
    rmSync5(directory, { recursive: true, force: true });
  } catch (error) {
    if (expired)
      throw new BudgetExceeded(`${expired.message} Cleanup failed: ${error.message}`);
    throw error;
  }
}
var STATIC_CONFIG = /\.(?:jsonc?|ya?ml)$/;
var CONFIGS = ["cjs", "js", "yaml", "yml", "jsonc", "json"].map((ext) => `.mocharc.${ext}`);
var selectionReport = external_exports.union([
  external_exports.object({ reason: external_exports.string() }),
  external_exports.object({
    files: external_exports.array(external_exports.string()),
    options: external_exports.record(external_exports.string(), external_exports.unknown()),
    exit: external_exports.boolean()
  })
]);
function staticConfig(root, file) {
  let real;
  try {
    real = realpathSync4(file);
  } catch {
    throw new Error("The Mocha configuration file could not be resolved");
  }
  if (!inside(root, real) || !lstatSync3(real).isFile())
    throw new Error("Mocha configuration outside the repository cannot be verified");
}
function configArgs(root, cwd, args) {
  let explicit = false;
  for (let index = 0; index < args.length; index++) {
    const [flag = "", inline] = args[index].split(/=(.*)/s);
    if (/^--(?:no-)?package$/.test(flag) || flag === "--no-config") {
      throw new Error(`The Mocha test script passes \`${flag}\`, which Sniff does not model`);
    }
    if (flag !== "--config") continue;
    const value = inline ?? args[++index];
    if (!value || !STATIC_CONFIG.test(value)) {
      throw new Error("Mocha --config must name a JSON or YAML file to be verified");
    }
    staticConfig(root, resolve3(cwd, value));
    explicit = true;
  }
  return explicit;
}
function configFiles(root, cwd, explicit, budget, originRoot) {
  let found = explicit;
  for (let dir = cwd; ; dir = dirname4(dir)) {
    budget?.check();
    if (present(join5(dir, "mocha.opts"))) throw new Error("Mocha configuration cannot be verified");
    if (!found) {
      if (present(join5(dir, ".mocharc.mjs")))
        throw new Error("JavaScript Mocha configuration cannot be verified");
      const name = CONFIGS.find((candidate) => present(join5(dir, candidate)));
      if (name) {
        if (!STATIC_CONFIG.test(name))
          throw new Error("JavaScript Mocha configuration cannot be verified");
        if (!inside(root, dir))
          throw new Error("Mocha configuration outside the repository cannot be verified");
        staticConfig(root, join5(dir, name));
        found = true;
      }
    }
    if (dir === dirname4(dir)) break;
  }
  if (found || !originRoot) return found;
  for (let dir = dirname4(realpathSync4(originRoot)); ; dir = dirname4(dir)) {
    budget?.check();
    if ([...CONFIGS, ".mocharc.mjs"].some((name) => present(join5(dir, name))) || present(join5(dir, "mocha.opts")))
      throw new Error("Mocha configuration cannot be verified");
    if (dir === dirname4(dir)) break;
  }
  return found;
}
function selection(request) {
  const { budget, originRoot } = request;
  budget?.check();
  const root = realpathSync4(request.root);
  const cwd = realpathSync4(request.cwd);
  if (!inside(root, cwd)) throw new Error("Mocha project directory is outside the repository");
  if (process.env.MOCHA_OPTIONS?.trim())
    throw new Error("Mocha environment options cannot be verified");
  const manifestPath = join5(cwd, "package.json");
  const manifest = external_exports.object({
    mocha: external_exports.unknown().optional(),
    scripts: external_exports.record(external_exports.string(), external_exports.unknown()).optional()
  }).parse(JSON.parse(readFileSync7(manifestPath, "utf8")));
  const script = resolveTestScript(manifest.scripts, request.equivalence, cwd);
  if (!(script && "witness" in script && script.witness) && (manifest.scripts?.pretest !== void 0 || manifest.scripts?.posttest !== void 0)) {
    throw new Error("Mocha pretest or posttest scripts cannot be verified");
  }
  if (!script) throw new Error("The project has no Mocha test script");
  if ("reason" in script) throw new Error(script.reason);
  if (script.runner !== "mocha")
    throw new Error(`The test script runs ${script.runner}, not mocha.`);
  const args = script.args ?? [];
  const configured = configFiles(root, cwd, configArgs(root, cwd, args), budget, originRoot);
  let dependencyDir = cwd;
  while (!existsSync5(join5(dependencyDir, "node_modules", "mocha", "package.json"))) {
    if (dependencyDir === root || !inside(root, dependencyDir)) {
      throw new Error("The Mocha dependency is not installed in the repository");
    }
    dependencyDir = dirname4(dependencyDir);
  }
  const require2 = createRequire4(manifestPath);
  const metadataPath = require2.resolve("mocha/package.json");
  const metadata = external_exports.object({ version: external_exports.string() }).parse(JSON.parse(readFileSync7(metadataPath, "utf8")));
  if (!/^1[01]\./.test(metadata.version))
    throw new Error("Unsupported Mocha version; Mocha 10 or 11 is required");
  const runner = require2.resolve("mocha");
  const directory = mkdtempSync4(join5(tmpdir4(), "sniff-mocha-select-"));
  let expired;
  try {
    const output = join5(directory, "selection.json");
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
            mochaDir: dirname4(metadataPath),
            args,
            witness: script.witness === true,
            output
          })
        },
        encoding: "utf8",
        timeout: 6e4,
        maxBuffer: 16 * 1024 * 1024,
        killSignal: "SIGKILL"
      },
      budget
    );
    if (result.error || result.status !== 0 || !existsSync5(output)) {
      throw new Error("Mocha could not resolve its test selection");
    }
    const report = selectionReport.parse(JSON.parse(readFileSync7(output, "utf8")));
    if ("reason" in report)
      throw new Error(`The Mocha configuration ${report.reason}, which Sniff cannot verify`);
    const files = report.files.map((file) => {
      if (!isAbsolute3(file) || !inside(root, file) || !lstatSync3(file, { throwIfNoEntry: false })?.isFile() || realpathSync4(file) !== file)
        throw new Error("Mocha test files must be regular files inside the snapshot");
      return file;
    });
    if (!files.length) throw new Error("Mocha did not discover any test files");
    if (new Set(files).size !== files.length)
      throw new Error("Mocha selected a test file more than once");
    const plain = !args.length && !configured && manifest.mocha === void 0;
    return {
      root,
      files,
      runner,
      options: report.options,
      exit: report.exit,
      plain
    };
  } catch (error) {
    if (error instanceof BudgetExceeded) expired = error;
    throw error;
  } finally {
    removeScratch3(directory, expired);
  }
}
function driverPath() {
  return fileURLToPath2(new URL("../../census/mocha-driver.cjs", import.meta.url));
}
function discoverMochaFiles(request) {
  const { root, files } = selection(request);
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
  const { root, files } = selection(request);
  return files.map((file) => relative3(root, file).split(sep3).join("/"));
}
function verifyMochaMutationSelection(request, { checkNested = true } = {}) {
  const { root, files, plain } = selection(request);
  if (!plain) {
    throw new Error("Stryker mutation selection is verified only for Mocha's default discovery");
  }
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
  let selected;
  try {
    selected = selection(request);
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return unverified3(error.message);
  }
  try {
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
    const controls = new Map(
      (request.controls ?? []).map((file) => [join5(selected.root, file), file])
    );
    directory = mkdtempSync4(join5(tmpdir4(), "sniff-mocha-census-"));
    const output = join5(directory, "census.json");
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
    if (report.data.tests.some((test) => !wanted.has(test.file)) || report.data.controls.some((test) => !controls.has(test.file)) || report.data.focused.some((focus) => !allFiles.has(focus.file))) {
      return unverified3("Mocha returned invalid file evidence");
    }
    const { loaded, ...run2 } = report.data;
    if (run2.state !== "unverified" && !controls.size && (loaded.length !== selected.files.length || selected.files.some((file) => loaded.filter((item) => item === file).length !== 1))) {
      return unverified3("Mocha did not confirm loading every selected file exactly once");
    }
    return {
      ...run2,
      tests: report.data.tests.map((test) => ({ ...test, file: wanted.get(test.file) })),
      controls: report.data.controls.map((test) => ({
        ...test,
        file: controls.get(test.file)
      })),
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

// ../cli/src/census/native.ts
import {
  closeSync,
  constants,
  existsSync as existsSync6,
  fstatSync,
  lstatSync as lstatSync4,
  mkdirSync as mkdirSync2,
  mkdtempSync as mkdtempSync5,
  openSync,
  readdirSync as readdirSync4,
  readFileSync as readFileSync8,
  readSync,
  realpathSync as realpathSync5,
  rmSync as rmSync6,
  writeFileSync as writeFileSync3
} from "node:fs";
import { tmpdir as tmpdir5 } from "node:os";
import path3 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var PRELOAD = fileURLToPath3(new URL("../../census/witness-preload.cjs", import.meta.url));
var REPORT_LIMIT = 16 * 1024 * 1024;
var LOCKFILES = {
  npm: ["package-lock.json", "npm-shrinkwrap.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
  bun: ["bun.lock", "bun.lockb"]
};
var location2 = external_exports.object({ line: external_exports.number().int() }).nullish();
var jestReport2 = external_exports.object({
  testResults: external_exports.array(
    external_exports.object({
      name: external_exports.string(),
      testExecError: external_exports.unknown().optional(),
      assertionResults: external_exports.array(
        external_exports.object({
          ancestorTitles: external_exports.array(external_exports.string()),
          title: external_exports.string(),
          status: external_exports.string(),
          numPassingAsserts: external_exports.number().int().nonnegative().optional(),
          location: location2
        })
      )
    })
  )
});
var vitestReport2 = external_exports.object({
  testResults: external_exports.array(
    external_exports.object({
      name: external_exports.string(),
      status: external_exports.string(),
      message: external_exports.string().optional(),
      assertionResults: external_exports.array(
        external_exports.object({
          ancestorTitles: external_exports.array(external_exports.string()),
          title: external_exports.string(),
          status: external_exports.string(),
          location: location2
        })
      )
    })
  )
});
var mochaEntry = external_exports.object({
  fullTitle: external_exports.string(),
  file: external_exports.string().optional(),
  currentRetry: external_exports.number().int().nonnegative()
});
var mochaReport2 = external_exports.object({
  tests: external_exports.array(mochaEntry),
  passes: external_exports.array(mochaEntry),
  pending: external_exports.array(mochaEntry),
  failures: external_exports.array(mochaEntry)
});
var logLine = external_exports.union([
  external_exports.object({
    event: external_exports.literal("start"),
    pid: external_exports.number().int(),
    runner: external_exports.enum(["jest", "vitest", "mocha"]),
    version: external_exports.string(),
    report: external_exports.string().nullable()
  }),
  external_exports.object({ event: external_exports.literal("exit"), pid: external_exports.number().int(), code: external_exports.number().int().nullable() }),
  external_exports.object({ event: external_exports.literal("files"), pid: external_exports.number().int(), files: external_exports.array(external_exports.string()) }),
  external_exports.object({ event: external_exports.literal("load-error"), pid: external_exports.number().int() })
]);
var Retried = class extends Error {
};
function yarnClassicPnp(root, cwd) {
  for (let dir = cwd; ; dir = path3.dirname(dir)) {
    if ([".pnp.cjs", ".pnp.js"].some((name) => existsSync6(path3.join(dir, name)))) return true;
    try {
      const manifest = JSON.parse(readFileSync8(path3.join(dir, "package.json"), "utf8"));
      if (manifest?.installConfig?.pnp === true)
        return true;
    } catch {
    }
    if (dir === root || path3.dirname(dir) === dir) return false;
  }
}
function yarnLinkerRefusal(request, query) {
  const major = /^(\d+)\.\d+\.\d+(?:[-+][\w.+-]*)?$/.exec(query(["--version"]) ?? "")?.[1];
  if (!major) return "Sniff could not determine the project's Yarn version";
  if (major === "1")
    return yarnClassicPnp(request.root, request.cwd) ? "Sniff runs Yarn test scripts natively only with the node-modules linker, not pnp" : void 0;
  const linker = query(["config", "get", "nodeLinker"]);
  if (linker === "node-modules") return void 0;
  if (linker && /^[a-z][a-z-]*$/.test(linker))
    return `Sniff runs Yarn test scripts natively only with the node-modules linker, not ${linker}`;
  return "Sniff could not determine the project's Yarn linker";
}
function packageManager(root, cwd) {
  for (let dir = cwd; ; dir = path3.dirname(dir)) {
    const locked = Object.keys(LOCKFILES).filter(
      (manager2) => LOCKFILES[manager2].some((name) => existsSync6(path3.join(dir, name)))
    );
    let manifest = {};
    try {
      const value = JSON.parse(readFileSync8(path3.join(dir, "package.json"), "utf8"));
      if (value && typeof value === "object") manifest = value;
    } catch {
    }
    const declared = typeof manifest.packageManager === "string" ? manifest.packageManager.split("@")[0] : "";
    const managers = /* @__PURE__ */ new Set([...locked, ...declared ? [declared] : []]);
    if (managers.size > 1)
      return { reason: "Sniff cannot tell which package manager runs the project's test script" };
    const [manager] = managers;
    if (manager) {
      if (!Object.hasOwn(LOCKFILES, manager))
        return { reason: `Sniff does not run ${manager} test scripts natively` };
      return { manager };
    }
    if (dir === root || path3.dirname(dir) === dir) return { manager: "npm" };
  }
}
function sliceBudget(budget, share) {
  if (!budget) return void 0;
  const remaining = Number(budget.deadline - process.hrtime.bigint()) / 6e10;
  if (remaining <= 0) budget.check();
  return new RunBudget(Math.max(remaining * share, 1 / 6e4));
}
function launchEnvironment(directory, manager) {
  const env = {};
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
function relativeFile(roots, file) {
  for (const root of roots) {
    const relative7 = path3.relative(root, file);
    if (relative7 && !relative7.startsWith("..") && !path3.isAbsolute(relative7))
      return relative7.split(path3.sep).join("/");
  }
  return void 0;
}
function readReport(file) {
  const text = readFileSync8(file);
  if (text.length > REPORT_LIMIT) throw new Error("report too large");
  return JSON.parse(text.toString("utf8"));
}
function normalizeStatus(status) {
  if (status === "passed" || status === "failed") return status;
  if (status === "todo") return "todo";
  if (status === "pending" || status === "skipped" || status === "disabled") return "skipped";
  throw new Error(`unknown status ${status}`);
}
function fileRuns(runner, report) {
  if (runner !== "mocha") {
    const data2 = (runner === "jest" ? jestReport2 : vitestReport2).parse(report);
    return data2.testResults.map((file2) => ({
      name: file2.name,
      loadError: "testExecError" in file2 && file2.testExecError != null || "message" in file2 && typeof file2.message === "string" && file2.message !== "" && !file2.assertionResults.some((test) => test.status === "failed"),
      tests: file2.assertionResults.map((test) => ({
        identity: JSON.stringify([...test.ancestorTitles, test.title]),
        status: test.status,
        line: test.location?.line ?? null,
        assertions: "numPassingAsserts" in test ? test.numPassingAsserts : void 0
      }))
    }));
  }
  const data = mochaReport2.parse(report);
  if ([data.tests, data.passes, data.pending, data.failures].some(
    (entries) => entries.some((entry) => entry.currentRetry > 0)
  ))
    throw new Retried();
  const key = (entry) => JSON.stringify([entry.file ?? null, entry.fullTitle]);
  const ended = /* @__PURE__ */ new Map();
  for (const entry of data.tests) ended.set(key(entry), (ended.get(key(entry)) ?? 0) + 1);
  const files = /* @__PURE__ */ new Map();
  const file = (name) => {
    if (typeof name !== "string") throw new Error("a Mocha result has no file");
    const run2 = files.get(name) ?? { name, loadError: false, tests: [] };
    files.set(name, run2);
    return run2;
  };
  for (const entry of data.tests) file(entry.file);
  const outcomes = [
    ["passed", data.passes],
    ["pending", data.pending],
    ["failed", data.failures]
  ];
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
        line: null
      });
    }
  }
  for (const [entry, count] of ended)
    if (count) file(JSON.parse(entry)[0]).loadError = true;
  return [...files.values()];
}
function collect(request, directory, exit) {
  const logPath = path3.join(directory, "witness.log");
  const lines = existsSync6(logPath) ? readFileSync8(logPath, "utf8").split("\n").filter(Boolean) : [];
  const starts = /* @__PURE__ */ new Map();
  const exits = /* @__PURE__ */ new Map();
  const loads = /* @__PURE__ */ new Map();
  const loadErrors = /* @__PURE__ */ new Set();
  for (const line of lines) {
    const parsed = logLine.safeParse(JSON.parse(line));
    if (!parsed.success) return { reason: "the witness log is invalid" };
    if (parsed.data.event === "start") starts.set(parsed.data.pid, parsed.data);
    else if (parsed.data.event === "files")
      loads.set(parsed.data.pid, [...loads.get(parsed.data.pid) ?? [], ...parsed.data.files]);
    else if (parsed.data.event === "load-error") loadErrors.add(parsed.data.pid);
    else exits.set(parsed.data.pid, parsed.data.code);
  }
  const known = new Set([...starts.values()].map((start) => start.report));
  if (readdirSync4(directory).some(
    (name) => name !== "witness.log" && !known.has(path3.join(directory, name))
  ))
    return { reason: "the witness directory holds a report Sniff did not request" };
  if (![...starts.values()].some((start) => start.runner === request.runner))
    return {
      reason: `the project's test command did not start ${request.runner} under Sniff's observation`
    };
  const roots = [.../* @__PURE__ */ new Set([request.root, realpathSync5(request.root)])];
  const observation = {
    tests: [],
    files: /* @__PURE__ */ new Map(),
    fileErrors: /* @__PURE__ */ new Set(),
    failed: false,
    exit
  };
  for (const start of starts.values()) {
    if (!start.report)
      return { reason: `${start.runner} ${start.version} is not supported by Sniff's witness` };
    if (loadErrors.has(start.pid))
      return {
        reason: `a ${start.runner} run started by the project's test command could not load its test files`
      };
    if (!existsSync6(start.report))
      return {
        reason: `a ${start.runner} run started by the project's test command wrote no report`
      };
    const code = exits.get(start.pid);
    let data;
    try {
      data = fileRuns(start.runner, readReport(start.report));
    } catch (error) {
      if (error instanceof Retried)
        return {
          reason: `a ${start.runner} run started by the project's test command retried a test`
        };
      return {
        reason: `a ${start.runner} run started by the project's test command wrote an invalid report`
      };
    }
    let runFailed = false;
    if (start.runner === "mocha" && request.runner === "mocha")
      for (const file of loads.get(start.pid) ?? []) {
        const relative7 = relativeFile(roots, file);
        if (!relative7) continue;
        observation.loaded ??= /* @__PURE__ */ new Map();
        observation.loaded.set(relative7, (observation.loaded.get(relative7) ?? 0) + 1);
      }
    for (const file of data) {
      const relative7 = relativeFile(roots, file.name);
      if (file.loadError) runFailed = true;
      if (start.runner !== request.runner || relative7 === void 0) {
        if (file.tests.some((test) => test.status === "failed")) runFailed = true;
        continue;
      }
      observation.files.set(relative7, (observation.files.get(relative7) ?? 0) + 1);
      if (file.loadError) observation.fileErrors.add(relative7);
      for (const test of file.tests) {
        const status = normalizeStatus(test.status);
        if (status === "failed") runFailed = true;
        observation.tests.push({
          file: relative7,
          identity: test.identity,
          status,
          line: test.line,
          assertions: status === "passed" ? test.assertions ?? null : null
        });
      }
    }
    if (code !== void 0 && code !== 0 && !runFailed)
      return {
        reason: `a ${start.runner} run started by the project's test command failed without a failing test`
      };
    observation.failed ||= runFailed;
  }
  return observation;
}
function runNativeTests(request) {
  const resolved = packageManager(request.root, request.cwd);
  if ("reason" in resolved) return resolved;
  const command = resolved.manager === "bun" ? ["bun", "run", "test"] : [resolved.manager, "test"];
  const directory = mkdtempSync5(path3.join(tmpdir5(), "sniff-witness-"));
  const output = request.diagnostics ? openOutput(request.diagnostics) : void 0;
  const record = { command: command.join(" "), cwd: request.cwd };
  let expired;
  try {
    const budget = sliceBudget(request.budget, 0.25);
    const env = launchEnvironment(directory, resolved.manager);
    const spawn = (args, options2) => {
      const windows = process.platform === "win32";
      return spawnWithBudget(
        windows ? args.join(" ") : args[0],
        windows ? [] : args.slice(1),
        {
          cwd: request.cwd,
          env: options2.env,
          encoding: "utf8",
          stdio: options2.capture ? ["ignore", "pipe", "ignore"] : ["ignore", output?.[0] ?? "ignore", output?.[1] ?? "ignore"],
          shell: windows,
          timeout: budget ? void 0 : 18e5,
          killSignal: "SIGKILL"
        },
        budget
      );
    };
    let result;
    try {
      if (resolved.manager === "yarn") {
        const { SNIFF_WITNESS_DIR: _, ...queryEnv } = env;
        const reason = yarnLinkerRefusal(request, (args) => {
          const answer = spawn(["yarn", ...args], { env: queryEnv, capture: true });
          return answer.status === 0 && !answer.error && typeof answer.stdout === "string" ? answer.stdout.trim().split(/\r?\n/).pop()?.trim() : void 0;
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
      error: result.error?.message ?? null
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
function openOutput(diagnostics) {
  let stdout;
  try {
    mkdirSync2(diagnostics, { recursive: true, mode: 448 });
    stdout = openSync(path3.join(diagnostics, "stdout.log"), "wx", 384);
    return [stdout, openSync(path3.join(diagnostics, "stderr.log"), "wx", 384)];
  } catch {
    if (stdout !== void 0) closeSync(stdout);
    return void 0;
  }
}
function readEvidence(file) {
  let fd;
  try {
    if (!lstatSync4(file).isFile()) return void 0;
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > REPORT_LIMIT) return void 0;
    const data = Buffer.alloc(stat.size);
    return data.subarray(0, readSync(fd, data, 0, stat.size, 0));
  } catch {
    return void 0;
  } finally {
    if (fd !== void 0) closeSync(fd);
  }
}
function keepEvidence(diagnostics, directory, record) {
  const keep = (file, data) => writeFileSync3(file, data, { mode: 384, flag: "wx" });
  try {
    mkdirSync2(path3.join(diagnostics, "witness"), { recursive: true, mode: 448 });
    for (const name of readdirSync4(directory)) {
      if (!/^(?:witness\.log|(?:jest|vitest|mocha)-\d+\.json)$/.test(name)) continue;
      const data = readEvidence(path3.join(directory, name));
      if (data) keep(path3.join(diagnostics, "witness", name), data);
    }
    keep(path3.join(diagnostics, "command.json"), `${JSON.stringify(record, null, 2)}
`);
  } catch {
  }
}
function removeDirectory(directory, expired) {
  try {
    rmSync6(directory, { recursive: true, force: true });
  } catch (error) {
    if (expired)
      throw new BudgetExceeded(`${expired.message} Cleanup failed: ${error.message}`);
  }
}

// ../cli/src/census/pytest.ts
import {
  existsSync as existsSync7,
  lstatSync as lstatSync5,
  mkdtempSync as mkdtempSync6,
  readFileSync as readFileSync9,
  realpathSync as realpathSync6,
  rmSync as rmSync7,
  statSync as statSync3
} from "node:fs";
import { tmpdir as tmpdir6 } from "node:os";
import { dirname as dirname5, isAbsolute as isAbsolute4, join as join6, relative as relative4, resolve as resolve4, sep as sep4 } from "node:path";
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
    rmSync7(directory, { recursive: true, force: true });
  } catch (error) {
    if (expired)
      throw new BudgetExceeded(`${expired.message} Cleanup failed: ${error.message}`);
    throw error;
  }
}
function inside2(parent, child) {
  const path4 = relative4(parent, child);
  return path4 === "" || !isAbsolute4(path4) && path4 !== ".." && !path4.startsWith(`..${sep4}`);
}
function runPytestCensus(request) {
  request.budget?.check();
  if (request.files.length === 0) return { tests: [], focused: [], state: "ok", reason: null };
  let root;
  let cwd;
  let originRoot;
  let files;
  try {
    root = realpathSync6(request.root);
    cwd = realpathSync6(request.cwd);
    originRoot = realpathSync6(request.originRoot ?? root);
    if (!inside2(root, cwd) || !statSync3(cwd).isDirectory()) {
      return unverified2("pytest project directory is outside the repository");
    }
    if (new Set(request.files).size !== request.files.length) {
      return unverified2("pytest selected files contain duplicates");
    }
    files = request.files.map((path4) => {
      if (path4 === "" || path4.includes("\\") || path4.includes("\0") || path4.includes("::") || isAbsolute4(path4) || path4.split("/").some((part) => part === "" || part === "." || part === "..")) {
        throw new Error("invalid selected file");
      }
      const absolute = resolve4(root, path4);
      const real = realpathSync6(absolute);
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
    scratch = mkdtempSync6(join6(tmpdir6(), "sniff-pytest-census-"));
    const output = join6(scratch, "report.json");
    const venvExecutable = process.platform === "win32" ? "Scripts/python.exe" : "bin/python";
    const venvs = [];
    for (let directory = cwd; inside2(root, directory); directory = dirname5(directory)) {
      venvs.push(join6(originRoot, relative4(root, directory), ".venv"));
      if (originRoot !== root) venvs.push(join6(directory, ".venv"));
      if (directory === root) break;
    }
    const venv = venvs.find((path4) => lstatSync5(path4, { throwIfNoEntry: false }));
    const python = venv ? join6(venv, venvExecutable) : process.platform === "win32" ? "python" : "python3";
    if (venv && !existsSync7(python)) {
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
    const parsed = reportSchema.safeParse(JSON.parse(readFileSync9(output, "utf8")));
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

// ../cli/src/census/snapshot-guard.ts
import { createHash as createHash2 } from "node:crypto";
import { lstatSync as lstatSync6, readdirSync as readdirSync5 } from "node:fs";
import { join as join7 } from "node:path";
var DEPTH = 4;
var LIMIT = 1e5;
function fingerprintCheckout(root, budget, record) {
  const hash = createHash2("sha256");
  const status = git(root, ["status", "--porcelain=v2", "-z", "--untracked-files=all"], budget);
  hash.update(status);
  record?.set("git status", status.split("\0").filter(Boolean).join("\n"));
  let entries = 0;
  const walk = (dir, depth) => {
    let names;
    try {
      names = readdirSync5(dir).sort();
    } catch {
      return true;
    }
    for (const name of names) {
      if (++entries > LIMIT) return false;
      if (entries % 1e3 === 0) budget?.check();
      const path4 = join7(dir, name);
      const stat = lstatSync6(path4, { throwIfNoEntry: false });
      if (!stat) continue;
      const entry = `${stat.mode}\0${stat.size}\0${stat.mtimeMs}\0${stat.ino}`;
      hash.update(`${path4}\0${entry}\0`);
      record?.set(path4, entry.replaceAll("\0", " "));
      if (stat.isDirectory() && depth < DEPTH && !walk(path4, depth + 1)) return false;
    }
    return true;
  };
  for (const dir of liveNodeModules(root, budget)) {
    hash.update(`${dir}\0`);
    if (!walk(join7(root, dir), 1)) return null;
  }
  return hash.digest("hex");
}

// ../cli/src/census/index.ts
function wireRunner(runner) {
  if (runner === "vitest" || runner === "jest" || runner === "pytest") return { runner };
  return adapterForRunner(runner) ? { framework: runner } : {};
}
function wireRun(run2) {
  return {
    ...run2,
    tests: run2.tests.map(({ runner, claimants: _, ...test }) => ({
      ...test,
      ...wireRunner(runner)
    })),
    focused: run2.focused.map(({ runner, ...focus }) => ({ ...focus, ...wireRunner(runner) }))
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
      (item) => isScriptLanguage(item?.language) && (item?.role === "source" || (file.status === "A" || file.status === "D") && item?.role === "test")
    )) {
      baseMochaSources.push(before);
      headMochaSources.push(file.path);
    }
    if (file.status !== "A" && (baseClass?.role === "test" || before.split("/").at(-1) === "conftest.py"))
      baseFiles.add(before);
    else if (file.status !== "A" && !baseConfig && options2.discoverJsBase && baseClass?.role === "source" && isScriptLanguage(baseClass.language))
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
    else if (file.status !== "D" && !headConfig && options2.discoverJsHead && headClass?.role === "source" && isScriptLanguage(headClass.language))
      headCandidates.push(file.path);
    else if (file.status !== "D" && !headConfig && !headClass && (options2.matchesUnknownHead?.(file.path) || options2.discoverJsHead && !isEmbeddedMetadata(file.path))) {
      if (options2.matchesUnknownHead?.(file.path)) headExplicitUnknown.add(file.path);
      else {
        headCandidates.push(file.path);
        headUnknown.add(file.path);
      }
    }
  }
  const baseAdapterSources = /* @__PURE__ */ new Set();
  const headAdapterSources = /* @__PURE__ */ new Set();
  const sourceText = (revision, path4, live) => {
    try {
      return live ? readFileSync10(join8(options2.root, path4), "utf8") : git(options2.root, ["show", `${revision}:${path4}`], options2.budget);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return "";
    }
  };
  const selectAdapterSources = (revision, live, paths, classify2, into) => {
    const byAdapter = /* @__PURE__ */ new Map();
    for (const path4 of paths) {
      const classification = classify2(path4);
      const adapter = classification?.role === "source" ? adapterForLanguage(classification.language) : void 0;
      if (adapter) byAdapter.set(adapter, [...byAdapter.get(adapter) ?? [], path4]);
    }
    for (const [adapter, files] of byAdapter) {
      const scanned = adapter.scan(
        files.map((path4) => ({ path: path4, source: sourceText(revision, path4, live) })),
        options2.budget
      );
      files.forEach((path4, index) => {
        const facts = scanned[index];
        if (typeof facts === "string" || (facts?.length ?? 0) > 0) into.add(path4);
      });
    }
  };
  selectAdapterSources(
    options2.base,
    false,
    options2.files.filter((file) => file.status !== "A").map((file) => file.oldPath ?? file.path),
    options2.classifyBase,
    baseAdapterSources
  );
  selectAdapterSources(
    options2.head,
    options2.workingTree,
    options2.files.filter((file) => file.status !== "D").map((file) => file.path),
    options2.classifyHead,
    headAdapterSources
  );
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
  if (baseFiles.size === 0 && headFiles.size === 0 && baseCandidates.length === 0 && headCandidates.length === 0 && baseMochaSources.length === 0 && headMochaSources.length === 0 && baseExplicitUnknown.size === 0 && headExplicitUnknown.size === 0 && baseAdapterSources.size === 0 && headAdapterSources.size === 0 && configs.size === 0)
    return void 0;
  const withSnapshot = (head, workingTree, run2) => withCensusWorkspace(options2.root, options2.cwd, head, workingTree, run2, options2.budget);
  return withSnapshot(
    options2.base,
    false,
    (baseAt) => withSnapshot(options2.head, options2.workingTree, (headAt) => {
      const candidates = options2.mutation === false ? [] : options2.files.filter((file2) => {
        const classification = options2.classifyHead(file2.path);
        return classification?.role === "source" && isScriptLanguage(classification.language) && strykerTargetPath(headAt.root, headAt.cwd, file2) !== void 0;
      });
      const baseCensusFiles = /* @__PURE__ */ new Set([...baseFiles, ...baseAdapterSources]);
      const headCensusFiles = /* @__PURE__ */ new Set([...headFiles, ...headAdapterSources]);
      const baseSide = runSide(
        baseAt,
        baseCensusFiles,
        headCensusFiles,
        baseCandidates,
        baseUnknown,
        baseExplicitUnknown,
        baseMochaSources,
        new Set(candidates.map((file2) => file2.oldPath ?? file2.path)),
        options2.root,
        options2.budget,
        void 0,
        options2.equivalence
      );
      const headSide = runSide(
        headAt,
        headCensusFiles,
        baseCensusFiles,
        headCandidates,
        headUnknown,
        headExplicitUnknown,
        headMochaSources,
        new Set(candidates.map((file2) => file2.path)),
        options2.root,
        options2.budget,
        options2.workingTree ? options2.root : void 0,
        options2.equivalence
      );
      for (const file2 of baseCensusFiles) if (!baseAdapterSources.has(file2)) baseFiles.add(file2);
      for (const file2 of headCensusFiles) if (!headAdapterSources.has(file2)) headFiles.add(file2);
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
      witnessSides(
        options2.root,
        [
          { at: baseAt, side: baseSide },
          { at: headAt, side: headSide }
        ],
        options2.budget,
        options2.witnessDiagnostics ?? (process.env.SNIFF_WITNESS_DIAGNOSTICS || void 0),
        options2.onDiagnostic
      );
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
          (path4) => path4.split("/").at(-1) === "conftest.py"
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
          const isBaseTest = baseFiles.has(before) || baseAdapterSources.has(before);
          const isHeadTest = headFiles.has(changed.path) || headAdapterSources.has(changed.path);
          if (!isBaseTest && !isHeadTest) continue;
          const fixture = [before, changed.path].some(
            (path4) => path4.split("/").at(-1) === "conftest.py"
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
        matches,
        calibrationTargets: {
          base: baseSide.calibrationTargets,
          head: headSide.calibrationTargets
        }
      };
    })
  );
}
var CALIBRATION_MS = 12e4;
var CALIBRATION_SHARE = 0.1;
var CALIBRATION_MARGIN_MS = 15e3;
var CALIBRATION_MIN_MS = 5e3;
function calibrateCensus(options2) {
  const remaining = Number((options2.deadline - process.hrtime.bigint()) / 1000000n);
  const available = Math.min(
    remaining * CALIBRATION_SHARE,
    CALIBRATION_MS,
    remaining - CALIBRATION_MARGIN_MS
  );
  const budget = available >= CALIBRATION_MIN_MS ? new RunBudget(available / 6e4) : void 0;
  const side = (revision, workingTree, targets) => {
    const results = [];
    const notEvaluated = (detail) => targets.map((target, index) => ({
      runner: target.runner,
      project: target.project,
      held: null,
      detail,
      durationMs: results[index]?.durationMs ?? 0
    }));
    if (!targets.length) return results;
    if (!budget) return notEvaluated("not enough of the run budget remained");
    try {
      budget.check();
      withCensusWorkspace(
        options2.root,
        options2.cwd,
        revision,
        workingTree,
        (at) => {
          for (const target of targets) {
            const started = performance.now();
            const planted = plantControls(at.root, target.runner, target.files);
            try {
              const controls = planted.map((control) => control.file);
              const request = {
                root: at.root,
                cwd: join8(at.root, target.project),
                files: target.runner === "mocha" ? [] : controls,
                originRoot: options2.root,
                budget,
                equivalence: options2.equivalence,
                ...target.runner === "mocha" ? { controls } : {}
              };
              const run2 = target.runner === "mocha" ? runMochaCensus(request) : target.runner === "pytest" ? runPytestCensus(request) : runJsCensus({ ...request, runner: target.runner });
              budget.check();
              results.push({
                runner: target.runner,
                project: target.project,
                ...evaluateControls(run2, planted),
                durationMs: Math.round(performance.now() - started)
              });
            } finally {
              removeControls(at.root, planted);
            }
          }
        },
        budget
      );
    } catch (error) {
      return notEvaluated(
        error instanceof BudgetExceeded ? "the calibration time slice ran out" : "calibration did not complete, or its snapshot could not be cleaned up"
      );
    }
    return results;
  };
  return {
    mode: "shadow",
    base: side(options2.base, false, options2.targets.base),
    head: side(options2.head, options2.workingTree, options2.targets.head)
  };
}
function isEmbeddedMetadata(path4) {
  return ["package.json", "pyproject.toml", "tox.ini", "setup.cfg"].includes(posix2.basename(path4));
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
    const after = file.status === "D" ? "" : options2.workingTree ? readFileSync10(join8(options2.root, file.path), "utf8") : git(options2.root, ["show", `${options2.head}:${file.path}`], options2.budget);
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
      for (const path4 of git(root, ["ls-tree", "-r", "--name-only", "-z", revision], budget).split(
        "\0"
      )) {
        if (!path4) continue;
        const dir = posix2.dirname(path4);
        const names = tracked.get(dir) ?? [];
        names.push(posix2.basename(path4));
        tracked.set(dir, names);
      }
    }
    const cache = /* @__PURE__ */ new Map();
    return files.filter((file) => {
      budget?.check();
      if (isDefaultJsTest(file)) return true;
      for (let dir = posix2.dirname(file); ; dir = posix2.dirname(dir)) {
        if (!cache.has(dir)) {
          const names = workingTree ? existsSync8(join8(root, dir)) ? readdirSync6(join8(root, dir)) : [] : tracked.get(dir) ?? [];
          let uncertain = names.some(
            (name) => isTestRunnerConfig(name) && !/^\.?pytest\.(?:ini|toml)$/.test(name)
          );
          if (names.includes("package.json")) {
            try {
              const packagePath = posix2.join(dir, "package.json");
              const text = workingTree ? readFileSync10(join8(root, packagePath), "utf8") : git(root, ["show", `${revision}:${packagePath}`], budget);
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
function runSide(at, files, peerFiles, candidates, unsupported, explicitUnsupported, mochaSources, mutationTargets, originRoot, budget, liveRoot, equivalence = "off") {
  const result = { tests: [], focused: [], state: "ok", reason: null };
  const consideredFiles = /* @__PURE__ */ new Set();
  const runnerIdentity = /* @__PURE__ */ Object.create(null);
  const mochaFiles = /* @__PURE__ */ new Set();
  const witnesses = [];
  const calibrationTargets = [];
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
  const runAdapter = (adapter, request) => {
    let run2;
    try {
      run2 = adapter.census(request);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      mark("unverified", `${adapter.runner}: ${error.message}`);
      return;
    }
    for (const file of request.files) consideredFiles.add(file);
    result.tests.push(...run2.tests.map((test) => ({ ...test, runner: adapter.runner })));
    result.focused.push(...run2.focused.map((focus) => ({ ...focus, runner: adapter.runner })));
    if (run2.state !== "ok") mark(run2.state, `${adapter.runner}: ${run2.reason ?? "incomplete run"}`);
    else if (run2.reason) reasons.push(`${adapter.runner}: ${run2.reason}`);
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
    if (inside3(at.cwd, join8(at.root, file))) {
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
      if (realpathSync7(group.cwd) !== realpathSync7(at.cwd)) {
        throw new Error("Mocha census and Stryker use different project directories");
      }
      const snapshotFiles = verifyMochaMutationSelection({
        root: at.root,
        cwd: group.cwd,
        files: [],
        budget,
        originRoot,
        equivalence
      });
      if (liveRoot) {
        const liveFiles = verifyMochaMutationSelection(
          {
            root: liveRoot,
            cwd: join8(liveRoot, relative5(at.root, group.cwd)),
            files: [],
            budget,
            originRoot,
            equivalence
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
        originRoot,
        equivalence
      );
      if (group.runner === "mocha") {
        const tests = listMochaFiles({
          root: at.root,
          cwd: group.cwd,
          files: [],
          budget,
          originRoot,
          equivalence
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
    const adapter = adapterFor(file);
    const located = adapter?.findProject(at, file);
    const project = discoveredProjects.get(file) ?? (adapter ? typeof located === "string" || located === void 0 ? located ?? `Cannot identify a project for ${file}.` : { runner: adapter.runner, cwd: located.cwd } : findProject(at, file));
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
  for (const entry of groups.values()) {
    const adapter = adapterForRunner(entry.runner);
    if (adapter) {
      const scope = [...peerFiles].filter((file) => {
        const project = adapter.findProject(at, file);
        return typeof project !== "string" && project?.cwd === entry.cwd;
      });
      runAdapter(adapter, {
        root: at.root,
        cwd: entry.cwd,
        files: entry.files,
        ...scope.length ? { scopeFiles: scope } : {},
        budget
      });
      continue;
    }
    const group = entry;
    let run2;
    if (group.runner === "mocha") for (const file of group.files) mochaFiles.add(file);
    try {
      const request = {
        root: at.root,
        cwd: group.cwd,
        files: group.files,
        originRoot,
        budget,
        equivalence
      };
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
      const script = equivalence !== "off" && group.runner !== "pytest" && run2.state !== "unverified" ? projectTestScript(group.cwd, group.runner, equivalence) : void 0;
      if (script?.witness && group.runner !== "pytest") {
        witnesses.push({
          runner: group.runner,
          cwd: group.cwd,
          files: group.files,
          requires: script.requires,
          tests: group.runner === "mocha" ? run2.tests.map((test) => ({
            ...test,
            identity: JSON.stringify([
              JSON.parse(test.identity ?? "[]").join(" ")
            ])
          })) : run2.tests
        });
      }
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
    const calibrationFiles = group.runner === "pytest" ? run2.consideredFiles ?? [] : group.files;
    if (run2.state === "ok" && calibrationFiles.length)
      calibrationTargets.push({
        runner: group.runner,
        project: relative5(at.root, group.cwd).split(sep5).join("/") || ".",
        files: calibrationFiles
      });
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
    mochaMutationGroups: [...mochaMutationGroups.values()],
    witnesses,
    calibrationTargets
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
  const directory = mkdtempSync7(join8(tmpdir7(), prefix));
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
    rmSync8(directory, { recursive: true, force: true });
  } catch (error) {
    if (expired)
      throw new BudgetExceeded(`${expired.message} Cleanup failed: ${error.message}`);
    throw error;
  }
}
function unverify(run2, reason) {
  run2.state = "unverified";
  run2.unverified = [...run2.unverified ?? [], reason];
  run2.reason = [run2.reason, reason].filter(Boolean).join("; ");
}
function witnessSides(liveRoot, sides, budget, requested, warn = (message) => process.stderr.write(`${message}
`)) {
  if (!sides.some(({ side }) => side.witnesses.length)) return;
  const diagnostics = requested === void 0 ? void 0 : privateDiagnostics(requested, [liveRoot, ...sides.map(({ at }) => at.root)], warn);
  let entries = diagnostics ? /* @__PURE__ */ new Map() : void 0;
  let before = fingerprintCheckout(liveRoot, budget, entries);
  if (before === null) {
    for (const { side } of sides)
      if (side.witnesses.length)
        unverify(
          side.evidence,
          "the checkout's dependencies are too large for Sniff to guard the project's test command"
        );
    return;
  }
  let run2 = 0;
  for (const [index, { at, side }] of sides.entries()) {
    const label = sides.length === 2 ? index === 0 ? "base" : "head" : String(index);
    for (const group of side.witnesses) {
      const directory = diagnostics ? join8(diagnostics, `${++run2}-${label}-${group.runner}`) : void 0;
      const native = runNativeTests({
        root: at.root,
        cwd: group.cwd,
        runner: group.runner,
        budget,
        diagnostics: directory
      });
      let reason = "reason" in native ? native.reason : compareNative(group.files, group.tests, native);
      if (reason && group.requires?.length)
        reason = `${reason}; the test script loads ${group.requires.map((module) => `\`${module}\``).join(", ")} with Mocha's --require, which Sniff's census does not load`;
      if (directory)
        keepDiagnostic(join8(directory, "result.json"), {
          side: label,
          runner: group.runner,
          cwd: relative5(at.root, group.cwd) || ".",
          files: group.files,
          reason
        });
      if (reason) unverify(side.evidence, `${group.runner}: ${reason}`);
    }
    const next = diagnostics ? /* @__PURE__ */ new Map() : void 0;
    const after = fingerprintCheckout(liveRoot, budget, next);
    if (diagnostics && entries && next && after !== before)
      keepDiagnostic(join8(diagnostics, `guard-${label}.json`), fingerprintDiff(entries, next));
    if (after === null || after !== before) {
      const reason = after === null ? "the checkout's dependencies are too large for Sniff to guard the project's test command" : "the project's test command changed files outside Sniff's snapshot";
      for (const { side: other } of sides)
        if (other.witnesses.length) unverify(other.evidence, reason);
      return;
    }
    before = after;
    entries = next;
  }
}
function fingerprintDiff(before, after) {
  const changed = [...after].filter(([path4, entry]) => before.has(path4) && before.get(path4) !== entry).map(([path4, entry]) => ({ path: path4, before: before.get(path4), after: entry }));
  return {
    added: [...after.keys()].filter((path4) => !before.has(path4)),
    removed: [...before.keys()].filter((path4) => !after.has(path4)),
    changed
  };
}
function keepDiagnostic(file, value) {
  try {
    mkdirSync3(dirname6(file), { recursive: true, mode: 448 });
    writeFileSync4(file, `${JSON.stringify(value, null, 2)}
`, { mode: 384, flag: "wx" });
  } catch {
  }
}
function discoverJsFiles(at, cwd, runner, files, budget, originRoot, equivalence = "off") {
  if (runner === "mocha")
    return discoverMochaFiles({ root: at.root, cwd, files, budget, originRoot, equivalence });
  try {
    const physicalRoot = realpathSync7(at.root);
    for (const file of files) {
      const absolute2 = join8(at.root, file);
      if (!inside3(at.root, absolute2) || realpathSync7(absolute2) !== join8(physicalRoot, file)) {
        throw new Error("Affected files must resolve to their snapshot paths");
      }
    }
    const packagePath = join8(cwd, "package.json");
    const script = projectTestScript(cwd, runner, equivalence);
    const require2 = createRequire5(packagePath);
    let dependencyDir = cwd;
    while (!existsSync8(join8(dependencyDir, "node_modules", runner, "package.json"))) {
      if (dependencyDir === at.root || !inside3(at.root, dependencyDir)) {
        throw new Error(`The ${runner} dependency is not installed in the repository`);
      }
      dependencyDir = dirname6(dependencyDir);
    }
    const packageFile = require2.resolve(`${runner}/package.json`);
    const pkg = external_exports.object({ version: external_exports.string() }).parse(JSON.parse(readFileSync10(packageFile, "utf8")));
    if (!(runner === "vitest" ? /^[45]\./ : /^(?:29|30)\./).test(pkg.version)) {
      throw new Error(`Unsupported ${runner} version for discovery`);
    }
    const absolute = new Map(files.map((file) => [join8(physicalRoot, file), file]));
    let selected;
    if (runner === "vitest") {
      selected = withDiscoveryScratch("sniff-discovery-", (directory) => {
        const output = join8(directory, "files.json");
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
        if (processResult.error || processResult.status !== 0 || !existsSync8(output)) {
          throw new Error("Vitest configuration or file discovery could not be verified");
        }
        const discovered = JSON.parse(readFileSync10(output, "utf8"));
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
  const absolute = join8(at.root, file);
  let dir = dirname6(absolute);
  const isPython = file.endsWith(".py");
  let hasViteConfig = false;
  let unsupportedRunner2;
  while (inside3(at.root, dir)) {
    if (isPython) {
      const configs = Object.fromEntries(
        PYTEST_CONFIGS.flatMap((name) => {
          const path4 = join8(dir, name);
          return existsSync8(path4) ? [[name, readFileSync10(path4, "utf8")]] : [];
        })
      );
      if (hasPytestConfig(configs)) {
        return { runner: "pytest", cwd: dir };
      }
    } else {
      const packagePath = join8(dir, "package.json");
      let pkg = {};
      if (existsSync8(packagePath)) {
        try {
          const value = JSON.parse(readFileSync10(packagePath, "utf8"));
          if (!value || typeof value !== "object" || Array.isArray(value))
            throw new Error("not an object");
          pkg = value;
        } catch {
          return `Cannot read ${relative5(at.root, packagePath)} to select a test runner.`;
        }
      }
      const configs = (name) => ["js", "ts", "mjs", "cjs", "mts", "cts", "json"].some(
        (ext) => existsSync8(join8(dir, `${name}.config.${ext}`))
      );
      const hasVitestConfig = configs("vitest");
      const hasJestConfig = configs("jest") || Boolean(pkg.jest);
      hasViteConfig ||= configs("vite");
      const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
      const script = typeof scripts.test === "string" ? scripts.test : "";
      const resolved = resolveTestScript(scripts);
      if (resolved && "reason" in resolved && resolved.reason.includes("does not support"))
        unsupportedRunner2 ??= resolved.reason;
      const deps = {
        ...pkg.dependencies,
        ...pkg.devDependencies
      };
      const hasVitest = hasVitestConfig || /\bvitest\b/.test(script) || "vitest" in deps;
      const hasJest = hasJestConfig || /\bjest\b/.test(script) || "jest" in deps;
      const hasMocha = pkg.mocha !== void 0 || ["js", "cjs", "mjs", "json", "jsonc", "yaml", "yml"].some(
        (extension) => existsSync8(join8(dir, `.mocharc.${extension}`))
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
    dir = dirname6(dir);
  }
  if (isPython) return { runner: "pytest", cwd: inside3(at.cwd, absolute) ? at.cwd : at.root };
  if (hasViteConfig)
    return `Cannot establish a test runner for ${file}; a Vite configuration may define tests.`;
  return `Cannot identify a Vitest or Jest project for ${file}.${unsupportedRunner2 ? ` ${unsupportedRunner2}` : ""}`;
}
function privateDiagnostics(requested, roots, warn) {
  const target = resolveExisting(requested);
  if (roots.some((root) => inside3(resolveExisting(root), target))) {
    warn(
      `Sniff ignored the witness diagnostics directory ${requested}: it is inside the checkout or a Sniff snapshot, where its files would change what the witness guard observes.`
    );
    return void 0;
  }
  try {
    mkdirSync3(requested, { recursive: true, mode: 448 });
    return mkdtempSync7(join8(requested, "run-"));
  } catch (error) {
    warn(
      `Sniff could not create the witness diagnostics directory ${requested}: ${error.message}`
    );
    return void 0;
  }
}
function resolveExisting(path4) {
  const absolute = resolve5(path4);
  const missing = [];
  for (let dir = absolute; ; dir = dirname6(dir)) {
    try {
      return join8(realpathSync7(dir), ...missing);
    } catch {
      if (dirname6(dir) === dir) return absolute;
      missing.unshift(basename(dir));
    }
  }
}
function inside3(root, path4) {
  const local = relative5(root, path4);
  return local === "" || local !== ".." && !local.startsWith(`..${sep5}`) && !isAbsolute5(local);
}

// ../cli/src/engines/mutmut.ts
import { lstatSync as lstatSync7, mkdirSync as mkdirSync4, realpathSync as realpathSync8, renameSync, rmSync as rmSync9 } from "node:fs";
import { availableParallelism } from "node:os";
import { isAbsolute as isAbsolute6, join as join9, relative as relative6 } from "node:path";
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
function mutmutModule(path4) {
  let module = path4.replace(/\.py$/, "").split("/").join(".");
  if (module.startsWith("src.")) module = module.slice(4);
  return module === "__init__" ? "" : module.replace(/\.__init__$/, "");
}
function mutmutGlob(path4, name, cls) {
  const mangled = cls ? `x\u01C1${cls}\u01C1${name}` : `x_${name}`;
  const module = mutmutModule(path4);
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
  const root = realpathSync8(options2.root);
  const projectDir = realpathSync8(options2.projectDir);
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
  const toProject = (path4) => relative6(projectDir, join9(root, path4)).split("\\").join("/");
  const toRoot = (path4) => relative6(root, join9(projectDir, path4)).split("\\").join("/");
  const rangesByFile = /* @__PURE__ */ new Map();
  for (const file of options2.files) {
    const path4 = toProject(file.path);
    if (path4.startsWith("../") || isAbsolute6(path4)) {
      result.skipped.push({
        file: file.path,
        lines: lineList(file.ranges),
        reason: "outside_project"
      });
    } else {
      rangesByFile.set(path4, file.ranges);
    }
  }
  if (rangesByFile.size === 0) return result;
  const scanRun = helper2(
    python,
    ["scan", projectDir],
    { files: [...rangesByFile].map(([path4, ranges]) => ({ path: path4, ranges })) },
    options2.budget
  );
  if (scanRun.status !== 0)
    return fail(
      "engine_failed",
      `sniff could not parse the changed Python files:
${tail(scanRun)}`
    );
  const scan = JSON.parse(scanRun.stdout);
  result.skipped.push(...scan.skipped.map((entry) => ({ ...entry, file: toRoot(entry.file) })));
  if (scan.functions.length === 0) return result;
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
    if (!Array.isArray(paths) || paths.some((path4) => typeof path4 !== "string")) {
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
  const mutants = join9(projectDir, "mutants");
  const backup = join9(projectDir, BACKUP);
  if (lstatSync7(backup, { throwIfNoEntry: false })) {
    return fail(
      "engine_failed",
      `${BACKUP} exists from an interrupted sniff run; restore it to mutants/ or delete it.`
    );
  }
  const hadMutants = Boolean(lstatSync7(mutants, { throwIfNoEntry: false }));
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
    mkdirSync4(mutants);
    const stat = lstatSync7(mutants);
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
        modules: Object.fromEntries(selectedFiles.map((path4) => [path4, mutmutModule(path4)])),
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
      const current = lstatSync7(mutants, { throwIfNoEntry: false });
      if (current && owned && current.isDirectory() && current.dev === owned.dev && current.ino === owned.ino) {
        rmSync9(mutants, { recursive: true, force: true });
      } else if (current && owned) {
        failure = `mutants/ changed during the run and was not removed${backedUp ? `; the original is at ${BACKUP}` : ""}`;
      }
      if (backedUp) {
        if (lstatSync7(mutants, { throwIfNoEntry: false })) {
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

// ../cli/src/weakening/adapter.ts
import { readFileSync as readFileSync11 } from "node:fs";
import { join as join10 } from "node:path";
function adapterWeakening({
  root,
  base,
  head,
  files,
  budget
}) {
  if (ADAPTERS.length === 0) return [];
  budget?.check();
  const show = (rev, path4) => {
    try {
      return git(root, ["show", `${rev}:${path4}`], budget);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return null;
    }
  };
  const readHead = (path4) => {
    if (head) return show(head, path4);
    try {
      return readFileSync11(join10(root, path4), "utf8");
    } catch {
      return null;
    }
  };
  const findings = [];
  const sources = [];
  for (const file of files) {
    const before = file.oldPath ?? file.path;
    for (const adapter of ADAPTERS) {
      if (!adapter.config) continue;
      if (!adapter.config.matches(before) && !adapter.config.matches(file.path)) continue;
      const baseText = file.status === "A" ? null : show(base, before);
      const headText = file.status === "D" ? null : readHead(file.path);
      try {
        findings.push(...adapter.config.findings(file.path, baseText, headText));
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        findings.push({
          rule: "test_config_changed",
          severity: "warning",
          file: file.path,
          line: 1,
          test: null,
          detail: `the ${adapter.id} test configuration change could not be analyzed`
        });
      }
    }
    const baseAdapter = file.status === "A" ? void 0 : adapterFor(before);
    const headAdapter = file.status === "D" ? void 0 : adapterFor(file.path);
    const add = (source) => {
      try {
        findings.push(
          ...source.adapter.sourceFindings?.(source.path, source.base, source.head) ?? []
        );
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        findings.push({
          rule: "census_unverified",
          severity: "warning",
          file: source.path,
          line: 1,
          test: null,
          detail: `the ${source.adapter.id} source checks for this file failed, so it was not verified`
        });
      }
      sources.push(source);
    };
    if (baseAdapter && baseAdapter === headAdapter) {
      add({
        adapter: baseAdapter,
        path: file.path,
        oldPath: file.oldPath,
        status: file.status,
        baseTest: baseAdapter.classify(before) === "test",
        base: show(base, before),
        head: readHead(file.path)
      });
      continue;
    }
    if (baseAdapter)
      add({
        adapter: baseAdapter,
        path: before,
        status: "D",
        baseTest: baseAdapter.classify(before) === "test",
        base: show(base, before),
        head: null
      });
    if (headAdapter)
      add({
        adapter: headAdapter,
        path: file.path,
        status: "A",
        baseTest: false,
        base: null,
        head: readHead(file.path)
      });
  }
  budget?.check();
  const scanned = /* @__PURE__ */ new Map();
  for (const adapter of new Set(sources.map((source) => source.adapter))) {
    const own = sources.filter((source) => source.adapter === adapter);
    const requests = own.flatMap((source) => [
      ...source.base === null ? [] : [{ path: source.oldPath ?? source.path, source: source.base }],
      ...source.head === null ? [] : [{ path: source.path, source: source.head }]
    ]);
    let results = [];
    try {
      if (requests.length) results = adapter.scan(requests, budget);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      results = requests.map(() => `the ${adapter.id} scanner failed`);
    }
    let next = 0;
    for (const source of own) {
      scanned.set(source, {
        base: source.base === null ? [] : results[next++] ?? "no scan result",
        head: source.head === null ? [] : results[next++] ?? "no scan result"
      });
    }
  }
  findings.push(...testFindings(sources, scanned));
  return findings.sort(
    (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)
  );
}
function testFindings(sources, scanned) {
  const findings = [];
  const pairs = [];
  const gone = [];
  const added = /* @__PURE__ */ new Map();
  for (const source of sources) {
    const baseFile = source.oldPath ?? source.path;
    if (source.status === "D" && source.baseTest) {
      findings.push({
        rule: "test_file_deleted",
        severity: "error",
        file: source.path,
        line: 1,
        test: null,
        detail: `test file ${source.path} was deleted`
      });
    }
    const { base: baseTests = [], head: headTests = [] } = scanned.get(source) ?? {};
    if (typeof baseTests === "string" || typeof headTests === "string") {
      if (source.status === "D") continue;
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
      continue;
    }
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
  }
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
        severity: "warning",
        file,
        line: test.line,
        test: id,
        detail: `assertions fell from ${before.test.assertions} to ${test.assertions}`
      });
    }
    if (test.expectsPanic && !before.test.expectsPanic) {
      findings.push({
        rule: "assertion_loosened",
        severity: "warning",
        file,
        line: test.line,
        test: id,
        detail: "the test now expects a panic, which can hide a failing assertion"
      });
    }
    const patterns = looseningPatterns(before.test.patterns, test.patterns);
    if (patterns.length > 0) {
      findings.push({
        rule: "assertion_loosened",
        severity: "warning",
        file,
        line: test.line,
        test: id,
        detail: patterns.join("; ")
      });
    }
    if (test.hash !== before.test.hash && test.assertions === 0) {
      findings.push(noAssertions(file, test));
    }
  }
  return findings;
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
  const removals = [];
  const compounds = [];
  const findings = jsWeakening(input.diff, (path) => classifications.get(path) ?? undefined, input.workingTree, budget, process.pid, losses, input.runnerIdentity, removals, compounds);
  process.stdout.write(JSON.stringify({ findings, losses, removals, compounds }));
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
  const removals = [];
  const compounds = [];
  const inline = () => ({
    findings: jsWeakening(
      diff,
      classify2,
      workingTree,
      budget,
      void 0,
      losses,
      runnerIdentity,
      removals,
      compounds
    ),
    losses,
    removals,
    compounds
  });
  if (!budget) return inline();
  let compiled = true;
  try {
    const dependencies = [
      ["./weakening/js.ts", "../dist/weakening/js.js"],
      ["./weakening/js-removal.ts", "../dist/weakening/js-removal.js"],
      ["./weakening/compound.ts", "../dist/weakening/compound.js"],
      ["./weakening/loosening.ts", "../dist/weakening/loosening.js"],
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
  if (!compiled) return inline();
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
        classifications: paths.map((path4) => [path4, classify2(path4)])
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
  return {
    findings: result.findings,
    losses: result.losses,
    removals: Array.isArray(result.removals) ? result.removals : [],
    compounds: Array.isArray(result.compounds) ? result.compounds : []
  };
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
  const adapterEngines = [];
  let adapterFindings = [];
  let weakening;
  let jsFindings = [];
  let jsLosses = [];
  let jsRemovals = [];
  let jsCompounds = [];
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
        budget,
        equivalence: options2.equivalence,
        witnessDiagnostics: options2.witnessDiagnostics,
        onDiagnostic: options2.onDiagnostic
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
    const adapterSources = /* @__PURE__ */ new Map();
    for (const file of sources) {
      const adapter = adapterForLanguage(classify2(file.path)?.language);
      if (adapter) adapterSources.set(adapter, [...adapterSources.get(adapter) ?? [], file]);
    }
    const scripts = sources.filter(
      (file) => !python.includes(file) && !adapterForLanguage(classify2(file.path)?.language)
    );
    const needsPythonWeakening = diff.files.some(
      (file) => file.path.endsWith(".py") || isPythonConfig(file.path) || file.oldPath && (file.oldPath.endsWith(".py") || isPythonConfig(file.oldPath))
    );
    const mutable = scripts.length > 0 || python.length > 0 || [...adapterSources.keys()].some((adapter) => adapter.mutate !== void 0);
    if (mutate && mutable || needsPythonWeakening) {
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
            for (const [adapter, files] of adapterSources) {
              if (!adapter.mutate) continue;
              let result;
              try {
                result = adapter.mutate({
                  root: at.root,
                  cwd: at.cwd,
                  files,
                  concurrency: options2.concurrency,
                  budget
                });
              } catch (error) {
                if (error instanceof BudgetExceeded) throw error;
                result = {
                  version: null,
                  counts: { killed: 0, survived: 0, noCoverage: 0, excluded: 0 },
                  mutants: [],
                  skipped: [],
                  error: {
                    code: "engine_failed",
                    message: `${adapter.engine ?? adapter.id} failed.`
                  }
                };
              }
              adapterEngines.push({ adapter, result });
            }
          }
        },
        budget
      );
    }
    adapterFindings = adapterWeakening({
      root: diff.root,
      base: diff.base,
      head: options2.head ? diff.head : void 0,
      files: diff.files,
      budget
    });
    try {
      const staticClassify = (path4) => {
        const classification = classify2(path4) ?? classifyBase(path4);
        return classification && (census?.baseTestFiles.has(path4) || census?.headTestFiles.has(path4)) ? { ...classification, role: "test" } : classification;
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
      jsRemovals = javascript.removals;
      jsCompounds = javascript.compounds;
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
  const results = [stryker, mutmut, ...adapterEngines.map(({ result }) => result)].filter(
    (result) => result !== void 0
  );
  const engines = Object.fromEntries(
    [
      ["stryker", stryker?.version],
      ["mutmut", mutmut?.version],
      ...adapterEngines.map(({ adapter, result }) => [
        adapter.engine ?? adapter.id,
        result.version
      ])
    ].filter(([, version]) => version)
  );
  const total = (key) => results.reduce((sum, result) => sum + result.counts[key], 0);
  const staticFindings = [...weakening?.findings ?? [], ...jsFindings, ...adapterFindings].map(
    (finding) => ({
      ...finding,
      severity: finding.severity === "error" ? "warning" : finding.severity
    })
  );
  const engineError = weakening?.error ?? results.find((result) => result.error)?.error ?? null;
  const censusFindings = census?.findings ?? [];
  const compared = census?.census.base.state === "ok" && census.census.head.state === "ok" ? [
    ...censusFindings.filter((finding) => finding.rule !== "assertions_removed"),
    ...compareCensus(
      census.runs.base,
      census.runs.head,
      diff.files,
      [...jsLosses, ...pyLosses],
      census.matches,
      jsRemovals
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
    weakening: [
      ...staticFindings,
      ...compared,
      ...compoundFindings(jsCompounds, [...jsFindings, ...compared])
    ],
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
  if (census && verdict.census && budget && !budgetError && options2.calibrate !== false) {
    try {
      verdict.census.calibration = calibrateCensus({
        root: diff.root,
        cwd: options2.cwd,
        base: diff.base,
        head: diff.head,
        workingTree: !options2.head,
        equivalence: options2.equivalence,
        targets: census.calibrationTargets,
        deadline: budget.deadline
      });
    } catch {
    }
  }
  return verdict;
}
function readTestGlobs(root, head, budget) {
  let raw;
  try {
    const text = head ? git(root, ["show", `${head}:package.json`], budget) : readFileSync12(join11(root, "package.json"), "utf8");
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
  return (path4) => {
    const classification = classify2(path4);
    if (classification?.language !== "py" || classification.role !== "source")
      return classification;
    for (let dir = posix3.dirname(path4); ; dir = posix3.dirname(dir)) {
      if (!cache.has(dir)) {
        const configs = {};
        for (const name of PYTEST_CONFIGS) {
          const file = posix3.join(dir, name);
          try {
            configs[name] = head ? git(root, ["show", `${head}:${file}`], budget) : readFileSync12(join11(root, file), "utf8");
          } catch (error) {
            if (error instanceof BudgetExceeded) throw error;
          }
        }
        cache.set(dir, hasPytestConfig(configs) ? discover({ side: configs }, budget) : null);
      }
      const result = cache.get(dir);
      if (result) {
        if ("code" in result || !result.side) return classification;
        if (result.side.warning || isCollected(posix3.relative(dir, path4), { ...result.side, testpaths: [] })) {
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
