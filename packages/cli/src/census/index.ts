import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { BudgetExceeded, RunBudget, spawnWithBudget } from "../budget.js";
import {
  type Classification,
  isDefaultJsTest,
  isScriptLanguage,
  isTestRunnerConfig,
} from "../classify.js";
import { type ChangedFile, git } from "../diff.js";
import { strykerTargetPath } from "../engines/stryker.js";
import { adapterFor, adapterForLanguage, adapterForRunner } from "../languages/index.js";
import type { AdapterRunner, LanguageAdapter } from "../languages/types.js";
import {
  ASSERTION_CONTRACT,
  type Calibration,
  type CalibrationResult,
  type Census,
  type VerdictError,
  type WeakeningFinding,
} from "../verdict.js";
import { hasPytestConfig, PYTEST_CONFIGS } from "../weakening/py.js";
import { type Workspace, withCensusWorkspace } from "../workspace.js";
import { assertionCountWarnings, compareCensus, matchCensus } from "./compare.js";
import {
  type CalibrationTarget,
  evaluateControls,
  plantControls,
  removeControls,
} from "./controls.js";
import { compareNative } from "./equivalence.js";
import { runJsCensus } from "./js.js";
import { resolveVitestRunnerIdentities } from "./js-attribution.js";
import {
  discoverMochaFiles,
  listMochaFiles,
  runMochaCensus,
  verifyMochaMutationSelection,
} from "./mocha.js";
import { runNativeTests } from "./native.js";
import { runPytestCensus } from "./pytest.js";
import {
  type Equivalence,
  isPlainScript,
  jestOptions,
  projectTestScript,
  resolveTestScript,
  vitestOptions,
} from "./script.js";
import { fingerprintCheckout } from "./snapshot-guard.js";
import type { AnyCensusCase, CensusRequest, AnyCensusRun as CensusRun } from "./types.js";

type Classifier = (path: string) => Classification | undefined;
type JsRunner = "vitest" | "jest" | "mocha";
type Runner = JsRunner | "pytest";
type MochaMutationGroup = {
  sources: string[];
  mutationSafe: boolean;
  selectionError?: string;
};

export interface CensusOptions {
  root: string;
  cwd: string;
  base: string;
  head: string;
  workingTree: boolean;
  files: readonly ChangedFile[];
  classifyBase: Classifier;
  classifyHead: Classifier;
  discoverJsBase: boolean;
  discoverJsHead: boolean;
  mutation?: boolean;
  matchesUnknownBase?: (path: string) => boolean;
  matchesUnknownHead?: (path: string) => boolean;
  budget?: RunBudget;
  equivalence?: Equivalence;
  witnessDiagnostics?: string;
  onDiagnostic?: (message: string) => void;
}

export interface CensusResult {
  census: Census;
  findings: WeakeningFinding[];
  error: VerdictError | null;
  baseTestFiles: Set<string>;
  headTestFiles: Set<string>;
  unsafeToMutate: boolean;
  runnerIdentity: { base: Record<string, boolean>; head: Record<string, boolean> };
  runs: { base: CensusRun; head: CensusRun };
  mochaFiles: Set<string>;
  matches?: ReturnType<typeof matchCensus>;
  calibrationTargets: { base: CalibrationTarget[]; head: CalibrationTarget[] };
}

function wireRunner(runner: CensusRun["tests"][number]["runner"]) {
  if (runner === "vitest" || runner === "jest" || runner === "pytest") return { runner };
  return adapterForRunner(runner) ? { framework: runner } : {};
}

function wireRun(run: CensusRun): Census["base"] {
  return {
    ...run,
    tests: run.tests.map(({ runner, claimants: _, ...test }) => ({
      ...test,
      ...wireRunner(runner),
    })),
    focused: run.focused.map(({ runner, ...focus }) => ({ ...focus, ...wireRunner(runner) })),
  };
}

export function runCensus(options: CensusOptions): CensusResult | undefined {
  options.budget?.check();
  const baseFiles = new Set<string>();
  const headFiles = new Set<string>();
  const baseCandidates: string[] = [];
  const headCandidates: string[] = [];
  const baseMochaSources: string[] = [];
  const headMochaSources: string[] = [];
  const baseUnknown = new Set<string>();
  const headUnknown = new Set<string>();
  const baseExplicitUnknown = new Set<string>();
  const headExplicitUnknown = new Set<string>();
  const configs = new Set<string>();
  for (const file of options.files) {
    options.budget?.check();
    const before = file.oldPath ?? file.path;
    const baseConfig = isTestRunnerConfig(before);
    const headConfig = isTestRunnerConfig(file.path);
    if (baseConfig || headConfig) configs.add(file.path);
    if (embeddedRunnerConfigChanged(options, file)) configs.add(file.path);
    const baseClass = options.classifyBase(before);
    const headClass = options.classifyHead(file.path);
    if (
      !baseConfig &&
      !headConfig &&
      [baseClass, headClass].some(
        (item) =>
          isScriptLanguage(item?.language) &&
          (item?.role === "source" ||
            ((file.status === "A" || file.status === "D") && item?.role === "test")),
      )
    ) {
      baseMochaSources.push(before);
      headMochaSources.push(file.path);
    }
    if (
      file.status !== "A" &&
      (baseClass?.role === "test" || before.split("/").at(-1) === "conftest.py")
    )
      baseFiles.add(before);
    else if (
      file.status !== "A" &&
      !baseConfig &&
      options.discoverJsBase &&
      baseClass?.role === "source" &&
      isScriptLanguage(baseClass.language)
    )
      baseCandidates.push(before);
    else if (
      file.status !== "A" &&
      !baseConfig &&
      !baseClass &&
      (options.matchesUnknownBase?.(before) ||
        (options.discoverJsBase && !isEmbeddedMetadata(before)))
    ) {
      if (options.matchesUnknownBase?.(before)) baseExplicitUnknown.add(before);
      else {
        baseCandidates.push(before);
        baseUnknown.add(before);
      }
    }
    if (
      file.status !== "D" &&
      (headClass?.role === "test" || file.path.split("/").at(-1) === "conftest.py")
    )
      headFiles.add(file.path);
    else if (
      file.status !== "D" &&
      !headConfig &&
      options.discoverJsHead &&
      headClass?.role === "source" &&
      isScriptLanguage(headClass.language)
    )
      headCandidates.push(file.path);
    else if (
      file.status !== "D" &&
      !headConfig &&
      !headClass &&
      (options.matchesUnknownHead?.(file.path) ||
        (options.discoverJsHead && !isEmbeddedMetadata(file.path)))
    ) {
      if (options.matchesUnknownHead?.(file.path)) headExplicitUnknown.add(file.path);
      else {
        headCandidates.push(file.path);
        headUnknown.add(file.path);
      }
    }
  }
  const baseAdapterSources = new Set<string>();
  const headAdapterSources = new Set<string>();
  const sourceText = (revision: string, path: string, live: boolean) => {
    try {
      return live
        ? readFileSync(join(options.root, path), "utf8")
        : git(options.root, ["show", `${revision}:${path}`], options.budget);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return "";
    }
  };
  const selectAdapterSources = (
    revision: string,
    live: boolean,
    paths: string[],
    classify: Classifier,
    into: Set<string>,
  ) => {
    const byAdapter = new Map<LanguageAdapter, string[]>();
    for (const path of paths) {
      const classification = classify(path);
      const adapter =
        classification?.role === "source" ? adapterForLanguage(classification.language) : undefined;
      if (adapter) byAdapter.set(adapter, [...(byAdapter.get(adapter) ?? []), path]);
    }
    for (const [adapter, files] of byAdapter) {
      const scanned = adapter.scan(
        files.map((path) => ({ path, source: sourceText(revision, path, live) })),
        options.budget,
      );
      files.forEach((path, index) => {
        const facts = scanned[index];
        if (typeof facts === "string" || (facts?.length ?? 0) > 0) into.add(path);
      });
    }
  };
  selectAdapterSources(
    options.base,
    false,
    options.files.filter((file) => file.status !== "A").map((file) => file.oldPath ?? file.path),
    options.classifyBase,
    baseAdapterSources,
  );
  selectAdapterSources(
    options.head,
    options.workingTree,
    options.files.filter((file) => file.status !== "D").map((file) => file.path),
    options.classifyHead,
    headAdapterSources,
  );
  baseCandidates.splice(
    0,
    baseCandidates.length,
    ...needsDiscovery(options.root, options.base, false, baseCandidates, options.budget),
  );
  headCandidates.splice(
    0,
    headCandidates.length,
    ...needsDiscovery(
      options.root,
      options.head,
      options.workingTree,
      headCandidates,
      options.budget,
    ),
  );
  baseMochaSources.splice(
    0,
    baseMochaSources.length,
    ...needsDiscovery(options.root, options.base, false, baseMochaSources, options.budget),
  );
  headMochaSources.splice(
    0,
    headMochaSources.length,
    ...needsDiscovery(
      options.root,
      options.head,
      options.workingTree,
      headMochaSources,
      options.budget,
    ),
  );
  options.budget?.check();
  if (
    baseFiles.size === 0 &&
    headFiles.size === 0 &&
    baseCandidates.length === 0 &&
    headCandidates.length === 0 &&
    baseMochaSources.length === 0 &&
    headMochaSources.length === 0 &&
    baseExplicitUnknown.size === 0 &&
    headExplicitUnknown.size === 0 &&
    baseAdapterSources.size === 0 &&
    headAdapterSources.size === 0 &&
    configs.size === 0
  )
    return undefined;

  const withSnapshot = <T>(head: string, workingTree: boolean, run: (at: Workspace) => T) =>
    withCensusWorkspace(options.root, options.cwd, head, workingTree, run, options.budget);
  return withSnapshot(options.base, false, (baseAt) =>
    withSnapshot(options.head, options.workingTree, (headAt) => {
      const candidates =
        options.mutation === false
          ? []
          : options.files.filter((file) => {
              const classification = options.classifyHead(file.path);
              return (
                classification?.role === "source" &&
                isScriptLanguage(classification.language) &&
                strykerTargetPath(headAt.root, headAt.cwd, file) !== undefined
              );
            });
      const baseCensusFiles = new Set([...baseFiles, ...baseAdapterSources]);
      const headCensusFiles = new Set([...headFiles, ...headAdapterSources]);
      const baseSide = runSide(
        baseAt,
        baseCensusFiles,
        headCensusFiles,
        baseCandidates,
        baseUnknown,
        baseExplicitUnknown,
        baseMochaSources,
        new Set(candidates.map((file) => file.oldPath ?? file.path)),
        options.root,
        options.budget,
        undefined,
        options.equivalence,
      );
      const headSide = runSide(
        headAt,
        headCensusFiles,
        baseCensusFiles,
        headCandidates,
        headUnknown,
        headExplicitUnknown,
        headMochaSources,
        new Set(candidates.map((file) => file.path)),
        options.root,
        options.budget,
        options.workingTree ? options.root : undefined,
        options.equivalence,
      );
      for (const file of baseCensusFiles) if (!baseAdapterSources.has(file)) baseFiles.add(file);
      for (const file of headCensusFiles) if (!headAdapterSources.has(file)) headFiles.add(file);
      for (const file of baseSide.mochaFiles) baseFiles.add(file);
      for (const file of headSide.mochaFiles) headFiles.add(file);
      if (options.mutation !== false) {
        const targets = candidates.filter((file) => !headFiles.has(file.path));
        const verify = (side: ReturnType<typeof runSide>, paths: Set<string>) => {
          for (const group of side.mochaMutationGroups) {
            if (!group.sources.some((file) => paths.has(file))) continue;
            const reason =
              group.selectionError ??
              (!group.mutationSafe
                ? "Mocha test titles cannot be distinguished by the Stryker runner."
                : undefined);
            if (!reason) continue;
            side.discoveryUnverified = true;
            if (side.evidence.state === "ok") side.evidence.state = "unverified";
            side.evidence.unverified ??= [];
            side.evidence.unverified.push(reason);
            side.evidence.reason = [side.evidence.reason, reason].filter(Boolean).join("; ");
          }
        };
        verify(baseSide, new Set(targets.map((file) => file.oldPath ?? file.path)));
        verify(headSide, new Set(targets.map((file) => file.path)));
      }
      witnessSides(
        options.root,
        [
          { at: baseAt, side: baseSide },
          { at: headAt, side: headSide },
        ],
        options.budget,
        options.witnessDiagnostics ?? (process.env.SNIFF_WITNESS_DIAGNOSTICS || undefined),
        options.onDiagnostic,
      );
      const {
        evidence: base,
        consideredFiles: baseConsidered,
        discoveryUnverified: baseUnverified,
        runnerIdentity: baseRunnerIdentity,
        mochaFiles: baseMochaFiles,
      } = baseSide;
      const {
        evidence: head,
        consideredFiles: headConsidered,
        discoveryUnverified: headUnverified,
        runnerIdentity: headRunnerIdentity,
        mochaFiles: headMochaFiles,
      } = headSide;
      const fixtureChanged = options.files.some((changed) =>
        [changed.oldPath ?? changed.path, changed.path].some(
          (path) => path.split("/").at(-1) === "conftest.py",
        ),
      );
      if (
        base.state === "ok" &&
        head.state === "ok" &&
        !baseConsidered.size &&
        !headConsidered.size &&
        !fixtureChanged &&
        configs.size === 0
      )
        return undefined;
      const census: Census = {
        assertionContract: ASSERTION_CONTRACT,
        base: wireRun(base),
        head: wireRun(head),
      };
      const findings: WeakeningFinding[] = [];
      let matches: ReturnType<typeof matchCensus> | undefined;
      let error: VerdictError | null = null;
      const file =
        [
          ...headFiles,
          ...baseFiles,
          ...headCandidates,
          ...baseCandidates,
          ...headExplicitUnknown,
          ...baseExplicitUnknown,
          ...configs,
        ][0] ?? ".";
      if (base.state !== "ok") {
        const message = `Base test census could not be verified: ${base.reason ?? "the test run was incomplete"}`;
        findings.push({
          rule: "census_unverified",
          severity: "warning",
          file,
          line: 1,
          test: null,
          detail: message,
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
          detail: message,
        });
        error ??= { code: "census_unverified", message };
      }
      if (head.state === "failed") {
        error = {
          code: "test_failed",
          message: `Head tests failed: ${head.reason ?? "see the test results"}`,
        };
      }
      if (base.state === "ok" && head.state === "ok") {
        for (const changed of options.files) {
          const before = changed.oldPath ?? changed.path;
          const isBaseTest = baseFiles.has(before) || baseAdapterSources.has(before);
          const isHeadTest = headFiles.has(changed.path) || headAdapterSources.has(changed.path);
          if (!isBaseTest && !isHeadTest) continue;
          const fixture = [before, changed.path].some(
            (path) => path.split("/").at(-1) === "conftest.py",
          );
          const noTests =
            !base.tests.some((test) => test.file === before) &&
            !head.tests.some((test) => test.file === changed.path);
          const considered = baseConsidered.has(before) || headConsidered.has(changed.path);
          if (!fixture && (!noTests || !considered)) continue;
          const message = fixture
            ? "A changed pytest fixture can affect unchanged test files outside the census scope."
            : "The affected file contained no observed tests on either side; its effect on other files is unknown.";
          findings.push({
            rule: "census_unverified",
            severity: "warning",
            file: changed.path,
            line: 1,
            test: null,
            detail: message,
          });
          error ??= { code: "census_unverified", message };
        }
      }
      for (const config of configs) {
        const message =
          "A changed test runner configuration can affect unchanged test files outside the census scope.";
        findings.push({
          rule: "census_unverified",
          severity: "warning",
          file: config,
          line: 1,
          test: null,
          detail: message,
        });
        error ??= { code: "census_unverified", message };
      }
      if (base.state === "ok" && head.state === "ok") {
        matches = matchCensus(base, head, options.files);
        const compared = compareCensus(base, head, options.files, [], matches);
        findings.push(...compared);
        if (compared.some((finding) => finding.rule === "census_unverified")) {
          error = {
            code: "census_unverified",
            message: "Test identities could not be paired reliably.",
          };
        }
      } else {
        findings.push(...assertionCountWarnings(base, head, options.files));
        if (base.state === "ok" && head.focused.length > 0) {
          findings.push(
            ...compareCensus({ ...base, tests: [] }, { ...head, tests: [] }, options.files),
          );
        }
      }
      options.budget?.check();
      return {
        census,
        findings,
        error,
        baseTestFiles: baseFiles,
        headTestFiles: headFiles,
        unsafeToMutate:
          baseUnverified ||
          headUnverified ||
          configs.size > 0 ||
          ((baseMochaFiles.size > 0 || headMochaFiles.size > 0) &&
            error?.code === "census_unverified"),
        runnerIdentity: { base: baseRunnerIdentity, head: headRunnerIdentity },
        runs: { base, head },
        mochaFiles: new Set([...baseMochaFiles, ...headMochaFiles]),
        matches,
        calibrationTargets: {
          base: baseSide.calibrationTargets,
          head: headSide.calibrationTargets,
        },
      };
    }),
  );
}

const CALIBRATION_MS = 120_000;
const CALIBRATION_SHARE = 0.1;
const CALIBRATION_MARGIN_MS = 15_000;
const CALIBRATION_MIN_MS = 5_000;

export function calibrateCensus(options: {
  root: string;
  cwd: string;
  base: string;
  head: string;
  workingTree: boolean;
  equivalence?: Equivalence;
  targets: CensusResult["calibrationTargets"];
  deadline: bigint;
}): Calibration {
  const remaining = Number((options.deadline - process.hrtime.bigint()) / 1_000_000n);
  const available = Math.min(
    remaining * CALIBRATION_SHARE,
    CALIBRATION_MS,
    remaining - CALIBRATION_MARGIN_MS,
  );
  const budget = available >= CALIBRATION_MIN_MS ? new RunBudget(available / 60_000) : undefined;
  const side = (revision: string, workingTree: boolean, targets: CalibrationTarget[]) => {
    const results: CalibrationResult[] = [];
    const notEvaluated = (detail: string) =>
      targets.map((target, index) => ({
        runner: target.runner,
        project: target.project,
        held: null,
        detail,
        durationMs: results[index]?.durationMs ?? 0,
      }));
    if (!targets.length) return results;
    if (!budget) return notEvaluated("not enough of the run budget remained");
    try {
      budget.check();
      withCensusWorkspace(
        options.root,
        options.cwd,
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
                cwd: join(at.root, target.project),
                files: target.runner === "mocha" ? [] : controls,
                originRoot: options.root,
                budget,
                equivalence: options.equivalence,
                ...(target.runner === "mocha" ? { controls } : {}),
              };
              const run =
                target.runner === "mocha"
                  ? runMochaCensus(request)
                  : target.runner === "pytest"
                    ? runPytestCensus(request)
                    : runJsCensus({ ...request, runner: target.runner });
              budget.check();
              results.push({
                runner: target.runner,
                project: target.project,
                ...evaluateControls(run, planted),
                durationMs: Math.round(performance.now() - started),
              });
            } finally {
              removeControls(at.root, planted);
            }
          }
        },
        budget,
      );
    } catch (error) {
      return notEvaluated(
        error instanceof BudgetExceeded
          ? "the calibration time slice ran out"
          : "calibration did not complete, or its snapshot could not be cleaned up",
      );
    }
    return results;
  };
  return {
    mode: "shadow",
    base: side(options.base, false, options.targets.base),
    head: side(options.head, options.workingTree, options.targets.head),
  };
}

function isEmbeddedMetadata(path: string): boolean {
  return ["package.json", "pyproject.toml", "tox.ini", "setup.cfg"].includes(posix.basename(path));
}

function embeddedRunnerConfigChanged(options: CensusOptions, file: ChangedFile): boolean {
  const beforePath = file.oldPath ?? file.path;
  const beforeName = posix.basename(beforePath);
  const afterName = posix.basename(file.path);
  const names = new Set([beforeName, afterName]);
  if (!["package.json", "pyproject.toml", "tox.ini", "setup.cfg"].some((name) => names.has(name))) {
    return false;
  }
  try {
    const before =
      file.status === "A"
        ? ""
        : git(options.root, ["show", `${options.base}:${beforePath}`], options.budget);
    const after =
      file.status === "D"
        ? ""
        : options.workingTree
          ? readFileSync(join(options.root, file.path), "utf8")
          : git(options.root, ["show", `${options.head}:${file.path}`], options.budget);
    if (beforeName === "package.json" || afterName === "package.json") {
      const select = (text: string) => {
        if (!text) return { jest: null, mocha: null, scripts: {} };
        const pkg = z
          .object({
            jest: z.unknown().optional(),
            mocha: z.unknown().optional(),
            scripts: z.record(z.string(), z.unknown()).optional(),
          })
          .parse(JSON.parse(text));
        const entries = Object.entries(pkg.scripts ?? {});
        const hasRunner = entries.some(
          ([, value]) => typeof value === "string" && /\b(?:vitest|jest|mocha)\b/.test(value),
        );
        const hasMocha =
          pkg.mocha !== undefined ||
          (typeof pkg.scripts?.test === "string" && /\bmocha\b/.test(pkg.scripts.test));
        const scripts = Object.fromEntries(
          entries.filter(
            ([name, value]) =>
              (name === "test" && hasRunner) ||
              (hasMocha && (name === "pretest" || name === "posttest")) ||
              (typeof value === "string" && /\b(?:vitest|jest|mocha)\b/.test(value)),
          ),
        );
        return { jest: pkg.jest ?? null, mocha: pkg.mocha ?? null, scripts };
      };
      try {
        return JSON.stringify(select(before)) !== JSON.stringify(select(after));
      } catch {
        return /\b(?:vitest|jest|mocha)\b/i.test(`${before}\n${after}`);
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
        timeout: 30_000,
        maxBuffer: 1024 * 1024,
        killSignal: "SIGKILL",
      },
      options.budget,
    );
    return Boolean(result.error || result.status !== 0 || result.stdout.trim() !== "false");
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return true;
  }
}

function pytestTomlEvidence(text: string): string {
  const selected: string[] = [];
  let section = "";
  let content: string[] = [];
  const addSection = () => {
    if (
      section === "tool.pytest" ||
      section.startsWith("tool.pytest.") ||
      (section === "tool" &&
        content.some((line) => /^\s*["']?pytest["']?(?:\s*\.|\s*=)/.test(line))) ||
      (!section &&
        content.some((line) =>
          /^\s*["']?tool["']?\s*(?:\.\s*["']?pytest["']?(?:\s*\.|\s*=)|=\s*\{[^\n]*["']?pytest["']?\s*=)/.test(
            line,
          ),
        ))
    ) {
      selected.push(`[${section}]\n${content.join("\n").trim()}`);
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

function needsDiscovery(
  root: string,
  revision: string,
  workingTree: boolean,
  files: string[],
  budget?: RunBudget,
): string[] {
  if (!files.length) return files;
  try {
    const tracked = new Map<string, string[]>();
    if (!workingTree) {
      for (const path of git(root, ["ls-tree", "-r", "--name-only", "-z", revision], budget).split(
        "\0",
      )) {
        if (!path) continue;
        const dir = posix.dirname(path);
        const names = tracked.get(dir) ?? [];
        names.push(posix.basename(path));
        tracked.set(dir, names);
      }
    }
    const cache = new Map<string, boolean>();
    return files.filter((file) => {
      budget?.check();
      if (isDefaultJsTest(file)) return true;
      for (let dir = posix.dirname(file); ; dir = posix.dirname(dir)) {
        if (!cache.has(dir)) {
          const names = workingTree
            ? existsSync(join(root, dir))
              ? readdirSync(join(root, dir))
              : []
            : (tracked.get(dir) ?? []);
          let uncertain = names.some(
            (name) => isTestRunnerConfig(name) && !/^\.?pytest\.(?:ini|toml)$/.test(name),
          );
          if (names.includes("package.json")) {
            try {
              const packagePath = posix.join(dir, "package.json");
              const text = workingTree
                ? readFileSync(join(root, packagePath), "utf8")
                : git(root, ["show", `${revision}:${packagePath}`], budget);
              const pkg = z
                .object({
                  jest: z.unknown().optional(),
                  mocha: z.unknown().optional(),
                  scripts: z.record(z.string(), z.unknown()).optional(),
                  dependencies: z.record(z.string(), z.unknown()).optional(),
                  devDependencies: z.record(z.string(), z.unknown()).optional(),
                })
                .parse(JSON.parse(text));
              const script = resolveTestScript(pkg.scripts);
              uncertain ||=
                pkg.jest !== undefined ||
                pkg.mocha !== undefined ||
                pkg.dependencies?.mocha !== undefined ||
                pkg.devDependencies?.mocha !== undefined ||
                (script !== undefined &&
                  (!("runner" in script) || script.runner === "mocha" || !isPlainScript(script)));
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

function runSide(
  at: Workspace,
  files: Set<string>,
  peerFiles: ReadonlySet<string>,
  candidates: string[],
  unsupported: Set<string>,
  explicitUnsupported: Set<string>,
  mochaSources: string[],
  mutationTargets: Set<string>,
  originRoot: string,
  budget?: RunBudget,
  liveRoot?: string,
  equivalence: Equivalence = "off",
): {
  evidence: CensusRun;
  consideredFiles: Set<string>;
  discoveryUnverified: boolean;
  runnerIdentity: Record<string, boolean>;
  mochaFiles: Set<string>;
  mochaMutationGroups: MochaMutationGroup[];
  witnesses: Witness[];
  calibrationTargets: CalibrationTarget[];
} {
  const result: CensusRun = { tests: [], focused: [], state: "ok", reason: null };
  const consideredFiles = new Set<string>();
  const runnerIdentity: Record<string, boolean> = Object.create(null);
  const mochaFiles = new Set<string>();
  const witnesses: Witness[] = [];
  const calibrationTargets: CalibrationTarget[] = [];
  const groups = new Map<
    string,
    { runner: Runner | AdapterRunner; cwd: string; files: string[] }
  >();
  const reasons: string[] = [];
  let discoveryUnverified = false;
  const mark = (state: CensusRun["state"], reason: string) => {
    if (state === "failed" || result.state === "ok") result.state = state;
    if (state === "unverified") {
      result.unverified ??= [];
      result.unverified.push(reason);
    }
    reasons.push(reason);
  };
  const runAdapter = (adapter: LanguageAdapter, request: CensusRequest) => {
    let run: CensusRun;
    try {
      run = adapter.census(request);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      mark("unverified", `${adapter.runner}: ${(error as Error).message}`);
      return;
    }
    for (const file of request.files) consideredFiles.add(file);
    result.tests.push(...run.tests.map((test) => ({ ...test, runner: adapter.runner })));
    result.focused.push(...run.focused.map((focus) => ({ ...focus, runner: adapter.runner })));
    if (run.state !== "ok") mark(run.state, `${adapter.runner}: ${run.reason ?? "incomplete run"}`);
    else if (run.reason) reasons.push(`${adapter.runner}: ${run.reason}`);
  };
  for (const file of explicitUnsupported) {
    discoveryUnverified = true;
    mark("unverified", `Configured test file ${file} has an unsupported extension.`);
  }
  const discoveries = new Map<string, { runner: JsRunner; cwd: string; files: string[] }>();
  const discoveredProjects = new Map<string, { runner: JsRunner; cwd: string }>();
  const ambiguous = new Set<string>();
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
    if (inside(at.cwd, join(at.root, file))) {
      const invocation = findProject(
        at,
        posix.join(relative(at.root, at.cwd).split(sep).join("/"), "__sniff_discovery__.js"),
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
            files: [],
          };
          invocationGroup.files.push(file);
          discoveries.set(invocationKey, invocationGroup);
        }
      }
    }
  }
  const mochaSourceGroups = new Map<string, string[]>();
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
  const mochaSuites = new Map<string, { runner: "mocha"; cwd: string; files: string[] }>();
  const mochaMutationGroups = new Map<string, MochaMutationGroup>();
  for (const [key, sources] of mochaSourceGroups) {
    if (!sources.some((file) => mutationTargets.has(file))) continue;
    const group = discoveries.get(key);
    if (!group) throw new Error("Mocha source project could not be identified");
    let selectionError: string | undefined;
    try {
      if (realpathSync(group.cwd) !== realpathSync(at.cwd)) {
        throw new Error("Mocha census and Stryker use different project directories");
      }
      const snapshotFiles = verifyMochaMutationSelection({
        root: at.root,
        cwd: group.cwd,
        files: [],
        budget,
        originRoot,
        equivalence,
      });
      if (liveRoot) {
        const liveFiles = verifyMochaMutationSelection(
          {
            root: liveRoot,
            cwd: join(liveRoot, relative(at.root, group.cwd)),
            files: [],
            budget,
            originRoot,
            equivalence,
          },
          { checkNested: false },
        );
        const selected = new Set(snapshotFiles);
        if (selected.size !== liveFiles.length || liveFiles.some((file) => !selected.has(file))) {
          throw new Error("Mocha census and working-tree mutation select different test files");
        }
      }
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      selectionError = `mocha discovery: ${(error as Error).message}`;
    }
    mochaMutationGroups.set(key, { sources, mutationSafe: true, selectionError });
  }
  for (const group of discoveries.values()) {
    try {
      const key = `${group.runner}\0${group.cwd}`;
      if (
        group.runner === "mocha" &&
        !mochaSourceGroups.has(key) &&
        group.files.every((file) => unsupported.has(file))
      ) {
        continue;
      }
      const discovered = discoverJsFiles(
        at,
        group.cwd,
        group.runner,
        group.files,
        budget,
        originRoot,
        equivalence,
      );
      if (group.runner === "mocha") {
        const tests = listMochaFiles({
          root: at.root,
          cwd: group.cwd,
          files: [],
          budget,
          originRoot,
          equivalence,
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
      mark("unverified", `${group.runner} discovery: ${(error as Error).message}`);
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
    const project =
      discoveredProjects.get(file) ??
      (adapter
        ? typeof located === "string" || located === undefined
          ? (located ?? `Cannot identify a project for ${file}.`)
          : { runner: adapter.runner, cwd: located.cwd }
        : findProject(at, file));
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
        ...(scope.length ? { scopeFiles: scope } : {}),
        budget,
      });
      continue;
    }
    const group = entry as { runner: Runner; cwd: string; files: string[] };
    let run: CensusRun;
    if (group.runner === "mocha") for (const file of group.files) mochaFiles.add(file);
    try {
      const request = {
        root: at.root,
        cwd: group.cwd,
        files: group.files,
        originRoot,
        budget,
        equivalence,
      };
      if (group.runner === "mocha") {
        const mocha = runMochaCensus(request);
        run = mocha;
        const mutationGroup = mochaMutationGroups.get(`${group.runner}\0${group.cwd}`);
        if (mocha.state === "ok" && mutationGroup) mutationGroup.mutationSafe = mocha.mutationSafe;
      } else {
        run =
          group.runner === "pytest"
            ? runPytestCensus(request)
            : runJsCensus({ ...request, runner: group.runner });
      }
      if (group.runner === "mocha" && run.state !== "ok") discoveryUnverified = true;
      const observed =
        group.runner === "pytest"
          ? (run as CensusRun & { consideredFiles?: string[] }).consideredFiles
          : group.files;
      for (const file of observed ?? []) consideredFiles.add(file);
      const script =
        equivalence !== "off" && group.runner !== "pytest" && run.state !== "unverified"
          ? projectTestScript(group.cwd, group.runner, equivalence)
          : undefined;
      if (script?.witness && group.runner !== "pytest") {
        witnesses.push({
          runner: group.runner,
          cwd: group.cwd,
          files: group.files,
          requires: script.requires,
          tests:
            group.runner === "mocha"
              ? run.tests.map((test) => ({
                  ...test,
                  identity: JSON.stringify([
                    (JSON.parse(test.identity ?? "[]") as string[]).join(" "),
                  ]),
                }))
              : run.tests,
        });
      }
      if (group.runner === "vitest" && run.state === "ok") {
        Object.assign(
          runnerIdentity,
          resolveVitestRunnerIdentities(
            at.root,
            group.cwd,
            group.files.filter((file) => !ambiguous.has(file)),
            budget,
          ),
        );
      }
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      if (group.runner === "mocha") discoveryUnverified = true;
      mark("unverified", `${group.runner}: ${(error as Error).message}`);
      continue;
    }
    const calibrationFiles =
      group.runner === "pytest"
        ? ((run as CensusRun & { consideredFiles?: string[] }).consideredFiles ?? [])
        : group.files;
    if (run.state === "ok" && calibrationFiles.length)
      calibrationTargets.push({
        runner: group.runner,
        project: relative(at.root, group.cwd).split(sep).join("/") || ".",
        files: calibrationFiles,
      });
    result.tests.push(...run.tests.map((test) => ({ ...test, runner: group.runner })));
    result.focused.push(...run.focused.map((focus) => ({ ...focus, runner: group.runner })));
    if (run.state !== "ok") mark(run.state, `${group.runner}: ${run.reason ?? "incomplete run"}`);
    else if (run.reason) reasons.push(`${group.runner}: ${run.reason}`);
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
    calibrationTargets,
  };
}

const vitestDiscovery = `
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

function withDiscoveryScratch<T>(prefix: string, run: (directory: string) => T): T {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  let expired: BudgetExceeded | undefined;
  try {
    return run(directory);
  } catch (error) {
    if (error instanceof BudgetExceeded) expired = error;
    throw error;
  } finally {
    removeScratch(directory, expired);
  }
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

type Witness = {
  runner: "vitest" | "jest" | "mocha";
  cwd: string;
  files: string[];
  requires?: string[];
  tests: AnyCensusCase[];
};

function unverify(run: CensusRun, reason: string): void {
  run.state = "unverified";
  run.unverified = [...(run.unverified ?? []), reason];
  run.reason = [run.reason, reason].filter(Boolean).join("; ");
}

export function witnessSides(
  liveRoot: string,
  sides: { at: Workspace; side: { evidence: CensusRun; witnesses: Witness[] } }[],
  budget?: RunBudget,
  requested?: string,
  warn: (message: string) => void = (message) => process.stderr.write(`${message}\n`),
): void {
  if (!sides.some(({ side }) => side.witnesses.length)) return;
  const diagnostics =
    requested === undefined
      ? undefined
      : privateDiagnostics(requested, [liveRoot, ...sides.map(({ at }) => at.root)], warn);
  let entries = diagnostics ? new Map<string, string>() : undefined;
  let before = fingerprintCheckout(liveRoot, budget, entries);
  if (before === null) {
    for (const { side } of sides)
      if (side.witnesses.length)
        unverify(
          side.evidence,
          "the checkout's dependencies are too large for Sniff to guard the project's test command",
        );
    return;
  }
  let run = 0;
  for (const [index, { at, side }] of sides.entries()) {
    const label = sides.length === 2 ? (index === 0 ? "base" : "head") : String(index);
    for (const group of side.witnesses) {
      const directory = diagnostics
        ? join(diagnostics, `${++run}-${label}-${group.runner}`)
        : undefined;
      const native = runNativeTests({
        root: at.root,
        cwd: group.cwd,
        runner: group.runner,
        budget,
        diagnostics: directory,
      });
      let reason =
        "reason" in native ? native.reason : compareNative(group.files, group.tests, native);
      if (reason && group.requires?.length)
        reason = `${reason}; the test script loads ${group.requires.map((module) => `\`${module}\``).join(", ")} with Mocha's --require, which Sniff's census does not load`;
      if (directory)
        keepDiagnostic(join(directory, "result.json"), {
          side: label,
          runner: group.runner,
          cwd: relative(at.root, group.cwd) || ".",
          files: group.files,
          reason,
        });
      if (reason) unverify(side.evidence, `${group.runner}: ${reason}`);
    }
    const next = diagnostics ? new Map<string, string>() : undefined;
    const after = fingerprintCheckout(liveRoot, budget, next);
    if (diagnostics && entries && next && after !== before)
      keepDiagnostic(join(diagnostics, `guard-${label}.json`), fingerprintDiff(entries, next));
    if (after === null || after !== before) {
      const reason =
        after === null
          ? "the checkout's dependencies are too large for Sniff to guard the project's test command"
          : "the project's test command changed files outside Sniff's snapshot";
      for (const { side: other } of sides)
        if (other.witnesses.length) unverify(other.evidence, reason);
      return;
    }
    before = after;
    entries = next;
  }
}

function fingerprintDiff(before: Map<string, string>, after: Map<string, string>) {
  const changed = [...after]
    .filter(([path, entry]) => before.has(path) && before.get(path) !== entry)
    .map(([path, entry]) => ({ path, before: before.get(path), after: entry }));
  return {
    added: [...after.keys()].filter((path) => !before.has(path)),
    removed: [...before.keys()].filter((path) => !after.has(path)),
    changed,
  };
}

function keepDiagnostic(file: string, value: unknown): void {
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  } catch {}
}

function discoverJsFiles(
  at: Workspace,
  cwd: string,
  runner: JsRunner,
  files: string[],
  budget?: RunBudget,
  originRoot?: string,
  equivalence: Equivalence = "off",
): string[] {
  if (runner === "mocha")
    return discoverMochaFiles({ root: at.root, cwd, files, budget, originRoot, equivalence });
  try {
    const physicalRoot = realpathSync(at.root);
    for (const file of files) {
      const absolute = join(at.root, file);
      if (!inside(at.root, absolute) || realpathSync(absolute) !== join(physicalRoot, file)) {
        throw new Error("Affected files must resolve to their snapshot paths");
      }
    }
    const packagePath = join(cwd, "package.json");
    const script = projectTestScript(cwd, runner, equivalence);
    const require = createRequire(packagePath);
    let dependencyDir = cwd;
    while (!existsSync(join(dependencyDir, "node_modules", runner, "package.json"))) {
      if (dependencyDir === at.root || !inside(at.root, dependencyDir)) {
        throw new Error(`The ${runner} dependency is not installed in the repository`);
      }
      dependencyDir = dirname(dependencyDir);
    }
    const packageFile = require.resolve(`${runner}/package.json`);
    const pkg = z
      .object({ version: z.string() })
      .parse(JSON.parse(readFileSync(packageFile, "utf8")));
    if (!(runner === "vitest" ? /^[45]\./ : /^(?:29|30)\./).test(pkg.version)) {
      throw new Error(`Unsupported ${runner} version for discovery`);
    }
    const absolute = new Map(files.map((file) => [join(physicalRoot, file), file]));
    let selected: unknown;
    if (runner === "vitest") {
      selected = withDiscoveryScratch("sniff-discovery-", (directory) => {
        const output = join(directory, "files.json");
        const processResult = spawnWithBudget(
          process.execPath,
          ["--input-type=module", "-e", vitestDiscovery],
          {
            cwd,
            input: JSON.stringify({
              runner: require.resolve("vitest/node"),
              files: [...absolute.keys()],
              options: vitestOptions(script),
              output,
              helper: fileURLToPath(new URL("../../census/vitest-isolated.mjs", import.meta.url)),
              scratch: directory,
            }),
            encoding: "utf8",
            timeout: 120_000,
            maxBuffer: 16 * 1024 * 1024,
            killSignal: "SIGKILL",
          },
          budget,
        );
        if (processResult.error || processResult.status !== 0 || !existsSync(output)) {
          throw new Error("Vitest configuration or file discovery could not be verified");
        }
        const discovered: unknown = JSON.parse(readFileSync(output, "utf8"));
        const refused = z.object({ error: z.string() }).safeParse(discovered);
        if (refused.success) throw new Error(refused.data.error);
        return discovered;
      });
    } else {
      const binary = require.resolve("jest/bin/jest");
      selected = withDiscoveryScratch("sniff-jest-discovery-", (directory) => {
        const run = (args: string[]) =>
          spawnWithBudget(
            process.execPath,
            [
              binary,
              ...jestOptions(script),
              ...args,
              "--no-cache",
              `--cacheDirectory=${directory}`,
            ],
            {
              cwd,
              encoding: "utf8",
              timeout: 120_000,
              maxBuffer: 16 * 1024 * 1024,
              killSignal: "SIGKILL",
            },
            budget,
          );
        const shown = run(["--showConfig", "--runInBand"]);
        if (shown.error || shown.status !== 0)
          throw new Error("Jest configuration could not be loaded");
        const projects = (JSON.parse(shown.stdout) as { configs?: unknown[] }).configs?.length ?? 0;
        if (projects > 1)
          throw new Error(
            `Jest configuration defines ${projects} projects; the census supports a single Jest project`,
          );
        const config = z
          .object({
            configs: z
              .array(
                z.object({
                  runner: z.string(),
                  testRunner: z.string(),
                  cacheDirectory: z.string(),
                }),
              )
              .length(1),
            globalConfig: z.object({
              testNamePattern: z.unknown().optional(),
              shard: z.unknown().optional(),
              onlyChanged: z.unknown().optional(),
              onlyFailures: z.unknown().optional(),
              testResultsProcessor: z.unknown().optional(),
              testSequencer: z.string(),
              testPathPatterns: z.array(z.unknown()).optional(),
              findRelatedTests: z.unknown().optional(),
              changedFilesWithAncestor: z.unknown().optional(),
              lastCommit: z.unknown().optional(),
              watch: z.unknown().optional(),
              watchAll: z.unknown().optional(),
            }),
          })
          .parse(JSON.parse(shown.stdout));
        const { testSequencer, testPathPatterns, ...selection } = config.globalConfig;
        if (
          !config.configs[0]?.runner.replaceAll("\\", "/").includes("/jest-runner/") ||
          !config.configs[0]?.testRunner.replaceAll("\\", "/").includes("/jest-circus/") ||
          config.configs[0]?.cacheDirectory !== directory ||
          !testSequencer.replaceAll("\\", "/").includes("/@jest/test-sequencer/") ||
          (testPathPatterns && testPathPatterns.length > 0) ||
          Object.values(selection).some(Boolean)
        ) {
          throw new Error("Jest runner or selection configuration cannot be observed safely");
        }
        const listed = run(["--listTests", "--json", "--runInBand"]);
        if (listed.error || listed.status !== 0) throw new Error("Jest file discovery failed");
        return JSON.parse(listed.stdout);
      });
    }
    const parsed = z.array(z.string()).safeParse(selected);
    if (!parsed.success || parsed.data.some((file) => !isAbsolute(file))) {
      throw new Error("The runner returned invalid file discovery evidence");
    }
    budget?.check();
    return parsed.data.flatMap((file) => {
      const match = absolute.get(file);
      return match ? [match] : [];
    });
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    if (
      error instanceof Error &&
      /^(?:Affected files|Cannot read|The test script|The (?:vitest|jest) dependency|Unsupported|Vitest configuration|Vitest project|Jest configuration|Jest runner|Jest file|The runner returned)/.test(
        error.message,
      )
    ) {
      throw error;
    }
    throw new Error("The runner or its discovery configuration could not be established");
  }
}

function findProject(at: Workspace, file: string): { runner: Runner; cwd: string } | string {
  const absolute = join(at.root, file);
  let dir = dirname(absolute);
  const isPython = file.endsWith(".py");
  let hasViteConfig = false;
  let unsupportedRunner: string | undefined;
  while (inside(at.root, dir)) {
    if (isPython) {
      const configs = Object.fromEntries(
        PYTEST_CONFIGS.flatMap((name) => {
          const path = join(dir, name);
          return existsSync(path) ? [[name, readFileSync(path, "utf8")]] : [];
        }),
      );
      if (hasPytestConfig(configs)) {
        return { runner: "pytest", cwd: dir };
      }
    } else {
      const packagePath = join(dir, "package.json");
      let pkg: Record<string, unknown> = {};
      if (existsSync(packagePath)) {
        try {
          const value: unknown = JSON.parse(readFileSync(packagePath, "utf8"));
          if (!value || typeof value !== "object" || Array.isArray(value))
            throw new Error("not an object");
          pkg = value as Record<string, unknown>;
        } catch {
          return `Cannot read ${relative(at.root, packagePath)} to select a test runner.`;
        }
      }
      const configs = (name: string) =>
        ["js", "ts", "mjs", "cjs", "mts", "cts", "json"].some((ext) =>
          existsSync(join(dir, `${name}.config.${ext}`)),
        );
      const hasVitestConfig = configs("vitest");
      const hasJestConfig = configs("jest") || Boolean(pkg.jest);
      hasViteConfig ||= configs("vite");
      const scripts =
        pkg.scripts && typeof pkg.scripts === "object"
          ? (pkg.scripts as Record<string, unknown>)
          : {};
      const script = typeof scripts.test === "string" ? scripts.test : "";
      const resolved = resolveTestScript(scripts);
      if (resolved && "reason" in resolved && resolved.reason.includes("does not support"))
        unsupportedRunner ??= resolved.reason;
      const deps = {
        ...(pkg.dependencies as object | undefined),
        ...(pkg.devDependencies as object | undefined),
      };
      const hasVitest = hasVitestConfig || /\bvitest\b/.test(script) || "vitest" in deps;
      const hasJest = hasJestConfig || /\bjest\b/.test(script) || "jest" in deps;
      const hasMocha =
        pkg.mocha !== undefined ||
        ["js", "cjs", "mjs", "json", "jsonc", "yaml", "yml"].some((extension) =>
          existsSync(join(dir, `.mocharc.${extension}`)),
        ) ||
        /\bmocha\b/.test(script) ||
        "mocha" in deps;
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
    dir = dirname(dir);
  }
  if (isPython) return { runner: "pytest", cwd: inside(at.cwd, absolute) ? at.cwd : at.root };
  if (hasViteConfig)
    return `Cannot establish a test runner for ${file}; a Vite configuration may define tests.`;
  return `Cannot identify a Vitest or Jest project for ${file}.${unsupportedRunner ? ` ${unsupportedRunner}` : ""}`;
}

function privateDiagnostics(
  requested: string,
  roots: string[],
  warn: (message: string) => void,
): string | undefined {
  const target = resolveExisting(requested);
  if (roots.some((root) => inside(resolveExisting(root), target))) {
    warn(
      `Sniff ignored the witness diagnostics directory ${requested}: it is inside the checkout or a Sniff snapshot, where its files would change what the witness guard observes.`,
    );
    return undefined;
  }
  try {
    mkdirSync(requested, { recursive: true, mode: 0o700 });
    return mkdtempSync(join(requested, "run-"));
  } catch (error) {
    warn(
      `Sniff could not create the witness diagnostics directory ${requested}: ${(error as Error).message}`,
    );
    return undefined;
  }
}

function resolveExisting(path: string): string {
  const absolute = resolve(path);
  const missing: string[] = [];
  for (let dir = absolute; ; dir = dirname(dir)) {
    try {
      return join(realpathSync(dir), ...missing);
    } catch {
      if (dirname(dir) === dir) return absolute;
      missing.unshift(basename(dir));
    }
  }
}

function inside(root: string, path: string): boolean {
  const local = relative(root, path);
  return local === "" || (local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local));
}
