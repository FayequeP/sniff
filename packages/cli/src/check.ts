import { readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { z } from "zod";
import { BudgetExceeded, DEFAULT_MAX_MINUTES, RunBudget, spawnWithBudget } from "./budget.js";
import { compareCensus } from "./census/compare.js";
import { type CensusResult, calibrateCensus, runCensus } from "./census/index.js";
import type { Equivalence } from "./census/script.js";
import { type Classification, createClassifier, createTestMatcher } from "./classify.js";
import { computeDiff, GitError, git } from "./diff.js";
import { type EngineResult, runMutmut } from "./engines/mutmut.js";
import { runStryker } from "./engines/stryker.js";
import { adapterForLanguage } from "./languages/index.js";
import type { LanguageAdapter } from "./languages/types.js";
import { rememberSourceTitles } from "./source-titles.js";
import {
  ASSERTION_CONTRACT,
  buildVerdict,
  type Skipped,
  type Verdict,
  type VerdictInput,
} from "./verdict.js";
import { adapterWeakening } from "./weakening/adapter.js";
import type { AssertionLossProof, AssertionRemovalProof } from "./weakening/assertion-loss.js";
import { type CompoundCandidate, compoundFindings } from "./weakening/compound.js";
import { jsWeakening } from "./weakening/js.js";
import {
  discover,
  hasPytestConfig,
  isCollected,
  isPythonConfig,
  PYTEST_CONFIGS,
  pythonWeakening,
} from "./weakening/py.js";
import { withWorkspace } from "./workspace.js";

export interface CheckOptions {
  cwd: string;
  base?: string;
  head?: string;
  threshold?: number;
  failOnWeakening?: boolean;
  concurrency?: number;
  mutation?: boolean;
  testGlobs?: string[];
  maxMinutes?: number;
  equivalence?: Equivalence;
  witnessDiagnostics?: string;
  presentation?: boolean;
  quietEngineOutput?: boolean;
  onDiagnostic?: (message: string) => void;
  calibrate?: boolean;
}

export const DEFAULT_BASE = "origin/HEAD";

const PackageConfig = z.object({
  sniff: z.object({ testGlobs: z.array(z.string()).min(1).optional() }).optional(),
});

const JS_ANALYZER = `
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

function javascriptWeakening(
  diff: ReturnType<typeof computeDiff>,
  classify: ReturnType<typeof createClassifier>,
  workingTree: boolean,
  budget?: RunBudget,
  runnerIdentity?: CensusResult["runnerIdentity"],
): {
  findings: ReturnType<typeof jsWeakening>;
  losses: AssertionLossProof[];
  removals: AssertionRemovalProof[];
  compounds: CompoundCandidate[];
} {
  const analyzer = new URL("../dist/weakening/js.js", import.meta.url);
  const git = new URL("../dist/diff.js", import.meta.url);
  const losses: AssertionLossProof[] = [];
  const removals: AssertionRemovalProof[] = [];
  const compounds: CompoundCandidate[] = [];
  const inline = () => ({
    findings: jsWeakening(
      diff,
      classify,
      workingTree,
      budget,
      undefined,
      losses,
      runnerIdentity,
      removals,
      compounds,
    ),
    losses,
    removals,
    compounds,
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
      ["./budget.ts", "../dist/budget.js"],
    ];
    statSync(analyzer);
    compiled = !(
      import.meta.url.endsWith(".ts") &&
      dependencies.some(
        ([source, output]) =>
          statSync(new URL(source ?? "", import.meta.url)).mtimeMs >
          statSync(new URL(output ?? "", import.meta.url)).mtimeMs,
      )
    );
  } catch {
    compiled = false;
  }
  if (!compiled) return inline();
  const paths = diff.files.flatMap((file) =>
    file.oldPath === undefined ? [file.path] : [file.oldPath, file.path],
  );
  const run = spawnWithBudget(
    process.execPath,
    ["--input-type=module", "--eval", JS_ANALYZER],
    {
      encoding: "utf8",
      input: JSON.stringify({
        diff,
        workingTree,
        analyzer: analyzer.href,
        git: git.href,
        budgetModule: new URL("../dist/budget.js", import.meta.url).href,
        deadline: String(budget.deadline),
        runnerIdentity,
        classifications: paths.map((path) => [path, classify(path)]),
      }),
      maxBuffer: 1 << 28,
    },
    budget,
  );
  if (run.error || run.status !== 0) {
    throw run.error ?? new Error(`JavaScript analyzer failed: ${run.stderr.trim()}`);
  }
  const result = JSON.parse(run.stdout) as {
    findings?: ReturnType<typeof jsWeakening>;
    losses?: AssertionLossProof[];
    removals?: AssertionRemovalProof[];
    compounds?: CompoundCandidate[];
    gitError?: string;
    budgetError?: string;
  };
  if (result.budgetError) throw new BudgetExceeded(result.budgetError);
  if (result.gitError) throw new GitError(result.gitError);
  if (!result.findings || !Array.isArray(result.losses))
    throw new Error("JavaScript analyzer returned invalid output");
  return {
    findings: result.findings,
    losses: result.losses,
    removals: Array.isArray(result.removals) ? result.removals : [],
    compounds: Array.isArray(result.compounds) ? result.compounds : [],
  };
}

export function runCheck(options: CheckOptions): Verdict {
  const started = performance.now();
  const common = {
    threshold: options.threshold,
    failOnWeakening: options.failOnWeakening,
  };
  const complete = (input: VerdictInput) => buildVerdict(input, options.onDiagnostic);
  const elapsed = () => performance.now() - started;
  const requestedBudget = new RunBudget(options.maxMinutes ?? DEFAULT_MAX_MINUTES);
  const budget = process.platform === "win32" ? undefined : requestedBudget;

  if (!budget && options.maxMinutes !== undefined) {
    return complete({
      ...common,
      base: null,
      head: null,
      error: {
        code: "engine_failed",
        message: "--max-minutes requires POSIX process groups and is not supported on Windows.",
      },
      durationMs: elapsed(),
    });
  }

  let diff: ReturnType<typeof computeDiff>;
  try {
    diff = computeDiff({
      cwd: options.cwd,
      base: options.base ?? DEFAULT_BASE,
      head: options.head,
      budget,
    });
  } catch (error) {
    return complete({
      ...common,
      base: null,
      head: null,
      error: {
        code: error instanceof BudgetExceeded ? "budget_exceeded" : "git",
        message: (error as Error).message,
      },
      durationMs: elapsed(),
    });
  }

  let census: ReturnType<typeof runCensus>;
  let uncollected: Skipped[] = [];
  let stryker: ReturnType<typeof runStryker> | undefined;
  let mutmut: ReturnType<typeof runMutmut> | undefined;
  const adapterEngines: { adapter: LanguageAdapter; result: ReturnType<typeof runMutmut> }[] = [];
  let adapterFindings: ReturnType<typeof adapterWeakening> = [];
  let weakening: ReturnType<typeof pythonWeakening> | undefined;
  let jsFindings: ReturnType<typeof jsWeakening> = [];
  let jsLosses: AssertionLossProof[] = [];
  let jsRemovals: AssertionRemovalProof[] = [];
  let jsCompounds: CompoundCandidate[] = [];
  const pyLosses: AssertionLossProof[] = [];
  let budgetError: Verdict["error"] | undefined;
  let analyzerError: Verdict["error"] | undefined;
  try {
    budget?.check();
    const headGlobs =
      options.testGlobs ?? readTestGlobs(diff.root, options.head ? diff.head : undefined, budget);
    const baseGlobs = options.testGlobs ?? readTestGlobs(diff.root, diff.base, budget);
    const headClassifier = createClassifier(headGlobs);
    const baseClassifier = createClassifier(baseGlobs);
    const headPython =
      !headGlobs &&
      diff.files.some(
        (file) =>
          headClassifier(file.path)?.language === "py" &&
          headClassifier(file.path)?.role === "source",
      );
    const basePython =
      !baseGlobs &&
      diff.files.some(
        (file) =>
          baseClassifier(file.oldPath ?? file.path)?.language === "py" &&
          baseClassifier(file.oldPath ?? file.path)?.role === "source",
      );
    const classify = headPython
      ? withPytestFiles(diff.root, options.head ? diff.head : undefined, headClassifier, budget)
      : headClassifier;
    const classifyBase = basePython
      ? withPytestFiles(diff.root, diff.base, baseClassifier, budget)
      : baseClassifier;
    try {
      census = runCensus({
        root: diff.root,
        cwd: options.cwd,
        base: diff.base,
        head: diff.head,
        workingTree: !options.head,
        files: diff.files,
        classifyBase,
        classifyHead: classify,
        discoverJsBase: !baseGlobs,
        discoverJsHead: !headGlobs,
        mutation: options.mutation,
        matchesUnknownBase: baseGlobs ? createTestMatcher(baseGlobs) : undefined,
        matchesUnknownHead: headGlobs ? createTestMatcher(headGlobs) : undefined,
        budget,
        equivalence: options.equivalence,
        witnessDiagnostics: options.witnessDiagnostics,
        onDiagnostic: options.onDiagnostic,
      });
      if (!census) {
        uncollected = diff.files
          .filter(
            (file) =>
              (file.status !== "D" && classify(file.path)?.role === "test") ||
              (file.status !== "A" && classifyBase(file.oldPath ?? file.path)?.role === "test"),
          )
          .map((file) => ({
            file: file.path,
            lines: file.ranges.flatMap(({ start, end }) =>
              Array.from({ length: end - start + 1 }, (_, i) => start + i),
            ),
            reason:
              "The project's test runner does not collect this test file, so Sniff did not run it.",
          }));
      }
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      const diagnostic = `Test census could not be verified: ${(error as Error).message}`;
      const message = "Test census could not be verified; inspect local diagnostics.";
      const missing = { tests: [], focused: [], state: "unverified" as const, reason: message };
      const file = diff.files.find(
        (entry) =>
          classify(entry.path)?.role === "test" ||
          classifyBase(entry.oldPath ?? entry.path)?.role === "test",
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
            detail: message,
          },
        ],
        census: { assertionContract: ASSERTION_CONTRACT, base: missing, head: missing },
        error: {
          code: error instanceof GitError ? "git" : "census_unverified",
          message: diagnostic,
        },
        durationMs: elapsed(),
      });
    }
    budget?.check();
    const sources = diff.files.filter(
      (file) =>
        file.ranges.length > 0 &&
        classify(file.path)?.role === "source" &&
        !census?.headTestFiles.has(file.path),
    );
    const mutate = options.mutation !== false && !census?.unsafeToMutate;
    const python = sources.filter((file) => classify(file.path)?.language === "py");
    const adapterSources = new Map<LanguageAdapter, typeof sources>();
    for (const file of sources) {
      const adapter = adapterForLanguage(classify(file.path)?.language);
      if (adapter) adapterSources.set(adapter, [...(adapterSources.get(adapter) ?? []), file]);
    }
    const scripts = sources.filter(
      (file) => !python.includes(file) && !adapterForLanguage(classify(file.path)?.language),
    );
    const needsPythonWeakening = diff.files.some(
      (file) =>
        file.path.endsWith(".py") ||
        isPythonConfig(file.path) ||
        (file.oldPath && (file.oldPath.endsWith(".py") || isPythonConfig(file.oldPath))),
    );
    const mutable =
      scripts.length > 0 ||
      python.length > 0 ||
      [...adapterSources.keys()].some((adapter) => adapter.mutate !== undefined);
    if ((mutate && mutable) || needsPythonWeakening) {
      withWorkspace(
        diff.root,
        options.cwd,
        options.head ? diff.head : undefined,
        (at) => {
          if (needsPythonWeakening) {
            weakening = pythonWeakening({
              root: at.root,
              originRoot: diff.root,
              base: diff.base,
              head: options.head ? diff.head : undefined,
              files: diff.files,
              changedPaths: diff.changedPaths,
              budget,
              losses: pyLosses,
            });
          }
          if (mutate) {
            if (scripts.length > 0) {
              stryker = runStryker({
                ...at,
                files: scripts,
                concurrency: options.concurrency,
                budget,
                quiet: options.quietEngineOutput,
              });
            }
            if (python.length > 0) {
              mutmut = runMutmut({
                root: at.root,
                projectDir: at.cwd,
                files: python,
                concurrency: options.concurrency,
                budget,
              });
            }
            for (const [adapter, files] of adapterSources) {
              if (!adapter.mutate) continue;
              let result: EngineResult;
              try {
                result = adapter.mutate({
                  root: at.root,
                  cwd: at.cwd,
                  files,
                  concurrency: options.concurrency,
                  budget,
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
                    message: `${adapter.engine ?? adapter.id} failed.`,
                  },
                };
              }
              adapterEngines.push({ adapter, result });
            }
          }
        },
        budget,
      );
    }
    adapterFindings = adapterWeakening({
      root: diff.root,
      base: diff.base,
      head: options.head ? diff.head : undefined,
      files: diff.files,
      budget,
    });
    try {
      const staticClassify = (path: string): Classification | undefined => {
        const classification = classify(path) ?? classifyBase(path);
        return classification &&
          (census?.baseTestFiles.has(path) || census?.headTestFiles.has(path))
          ? { ...classification, role: "test" }
          : classification;
      };
      const javascript = javascriptWeakening(
        diff,
        staticClassify,
        options.head === undefined,
        budget,
        census?.runnerIdentity,
      );
      jsFindings = javascript.findings;
      jsLosses = javascript.losses;
      jsRemovals = javascript.removals;
      jsCompounds = javascript.compounds;
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      analyzerError =
        error instanceof GitError
          ? { code: "git", message: error.message }
          : { code: "engine_failed", message: "JavaScript weakening analysis failed." };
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
        durationMs: elapsed(),
      });
    } else throw error;
  }
  const results = [stryker, mutmut, ...adapterEngines.map(({ result }) => result)].filter(
    (result) => result !== undefined,
  );
  const engines = Object.fromEntries(
    [
      ["stryker", stryker?.version],
      ["mutmut", mutmut?.version],
      ...adapterEngines.map(({ adapter, result }) => [
        adapter.engine ?? adapter.id,
        result.version,
      ]),
    ].filter(([, version]) => version),
  );
  const total = (key: "killed" | "survived" | "noCoverage" | "excluded") =>
    results.reduce((sum, result) => sum + result.counts[key], 0);
  const staticFindings = [...(weakening?.findings ?? []), ...jsFindings, ...adapterFindings].map(
    (finding) => ({
      ...finding,
      severity: finding.severity === "error" ? ("warning" as const) : finding.severity,
    }),
  );
  const engineError = weakening?.error ?? results.find((result) => result.error)?.error ?? null;
  const censusFindings = census?.findings ?? [];
  const compared =
    census?.census.base.state === "ok" && census.census.head.state === "ok"
      ? [
          ...censusFindings.filter((finding) => finding.rule !== "assertions_removed"),
          ...compareCensus(
            census.runs.base,
            census.runs.head,
            diff.files,
            [...jsLosses, ...pyLosses],
            census.matches,
            jsRemovals,
          ).filter((finding) => finding.rule === "assertions_removed"),
        ]
      : censusFindings;

  const input = {
    ...common,
    base: diff.base,
    head: diff.head,
    engines,
    counts: {
      killed: total("killed"),
      survived: total("survived"),
      noCoverage: total("noCoverage"),
      excluded: total("excluded"),
    },
    mutants: results.flatMap((result) => result.mutants),
    skipped: [...uncollected, ...results.flatMap((result) => result.skipped)],
    weakening: [
      ...staticFindings,
      ...compared,
      ...compoundFindings(jsCompounds, [...jsFindings, ...compared]),
    ],
    census: census?.census,
    error:
      budgetError ??
      analyzerError ??
      (census?.error?.code === "test_failed"
        ? census.error
        : (engineError ?? census?.error ?? null)),
    durationMs: elapsed(),
  };
  const verdict = complete(input);
  if (options.presentation && !budgetError) {
    try {
      rememberSourceTitles(verdict, diff.root, options.cwd, diff.head, budget);
      verdict.durationMs = Math.max(0, Math.round(elapsed()));
    } catch (error) {
      if (!(error instanceof BudgetExceeded)) throw error;
      return complete({
        ...input,
        error: { code: "budget_exceeded", message: error.message },
        durationMs: elapsed(),
      });
    }
  }
  if (census && verdict.census && budget && !budgetError && options.calibrate !== false) {
    try {
      verdict.census.calibration = calibrateCensus({
        root: diff.root,
        cwd: options.cwd,
        base: diff.base,
        head: diff.head,
        workingTree: !options.head,
        equivalence: options.equivalence,
        targets: census.calibrationTargets,
        deadline: budget.deadline,
      });
    } catch {}
  }
  return verdict;
}

function readTestGlobs(
  root: string,
  head: string | undefined,
  budget?: RunBudget,
): string[] | undefined {
  let raw: unknown;
  try {
    const text = head
      ? git(root, ["show", `${head}:package.json`], budget)
      : readFileSync(join(root, "package.json"), "utf8");
    raw = JSON.parse(text);
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return undefined;
  }
  const parsed = PackageConfig.safeParse(raw);
  return parsed.success ? parsed.data.sniff?.testGlobs : undefined;
}

function withPytestFiles(
  root: string,
  head: string | undefined,
  classify: (path: string) => Classification | undefined,
  budget?: RunBudget,
): (path: string) => Classification | undefined {
  const cache = new Map<string, ReturnType<typeof discover> | null>();
  return (path) => {
    const classification = classify(path);
    if (classification?.language !== "py" || classification.role !== "source")
      return classification;
    for (let dir = posix.dirname(path); ; dir = posix.dirname(dir)) {
      if (!cache.has(dir)) {
        const configs: Record<string, string> = {};
        for (const name of PYTEST_CONFIGS) {
          const file = posix.join(dir, name);
          try {
            configs[name] = head
              ? git(root, ["show", `${head}:${file}`], budget)
              : readFileSync(join(root, file), "utf8");
          } catch (error) {
            if (error instanceof BudgetExceeded) throw error;
          }
        }
        cache.set(dir, hasPytestConfig(configs) ? discover({ side: configs }, budget) : null);
      }
      const result = cache.get(dir);
      if (result) {
        if ("code" in result || !result.side) return classification;
        if (
          result.side.warning ||
          isCollected(posix.relative(dir, path), { ...result.side, testpaths: [] })
        ) {
          return { language: "py", role: "test" };
        }
        return classification;
      }
      if (dir === ".") return classification;
    }
  };
}
