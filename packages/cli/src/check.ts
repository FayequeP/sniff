import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { BudgetExceeded, DEFAULT_MAX_MINUTES, RunBudget } from "./budget.js";
import { createClassifier } from "./classify.js";
import { computeDiff, GitError, git } from "./diff.js";
import { runMutmut } from "./engines/mutmut.js";
import { runStryker } from "./engines/stryker.js";
import { rememberSourceTitles } from "./source-titles.js";
import { buildVerdict, type Verdict } from "./verdict.js";
import { jsWeakening } from "./weakening/js.js";
import { isPythonConfig, pythonWeakening } from "./weakening/py.js";
import { withWorkspace } from "./workspace.js";

export interface CheckOptions {
  cwd: string;
  base?: string;
  head?: string;
  threshold?: number;
  failOnWeakening?: boolean;
  mutation?: boolean;
  testGlobs?: string[];
  maxMinutes?: number;
  presentation?: boolean;
}

export const DEFAULT_BASE = "origin/HEAD";

const PackageConfig = z.object({
  sniff: z.object({ testGlobs: z.array(z.string()).min(1).optional() }).optional(),
});

export function runCheck(options: CheckOptions): Verdict {
  const started = performance.now();
  const common = {
    threshold: options.threshold,
    failOnWeakening: options.failOnWeakening,
  };
  const elapsed = () => performance.now() - started;
  const requestedBudget = new RunBudget(options.maxMinutes ?? DEFAULT_MAX_MINUTES);
  const budget = process.platform === "win32" ? undefined : requestedBudget;

  if (!budget && options.maxMinutes !== undefined) {
    return buildVerdict({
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
    return buildVerdict({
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

  let stryker: ReturnType<typeof runStryker> | undefined;
  let mutmut: ReturnType<typeof runMutmut> | undefined;
  let weakening: ReturnType<typeof pythonWeakening> | undefined;
  let jsFindings: ReturnType<typeof jsWeakening> = [];
  let budgetError: Verdict["error"] | undefined;
  try {
    budget?.check();
    const classify = createClassifier(
      options.testGlobs ?? readTestGlobs(diff.root, options.head ? diff.head : undefined, budget),
    );
    const sources = diff.files.filter(
      (file) => file.ranges.length > 0 && classify(file.path)?.role === "source",
    );
    const mutate = options.mutation !== false;
    const python = sources.filter((file) => classify(file.path)?.language === "py");
    const scripts = sources.filter((file) => !python.includes(file));
    const needsPythonWeakening = diff.files.some(
      (file) =>
        file.path.endsWith(".py") ||
        isPythonConfig(file.path) ||
        (file.oldPath && (file.oldPath.endsWith(".py") || isPythonConfig(file.oldPath))),
    );
    if ((mutate && sources.length > 0) || needsPythonWeakening) {
      withWorkspace(
        diff.root,
        options.cwd,
        options.head ? diff.head : undefined,
        (at) => {
          if (needsPythonWeakening) {
            weakening = pythonWeakening({
              root: at.root,
              base: diff.base,
              head: options.head ? diff.head : undefined,
              files: diff.files,
              budget,
            });
          }
          if (mutate) {
            if (scripts.length > 0) stryker = runStryker({ ...at, files: scripts, budget });
            if (python.length > 0) {
              mutmut = runMutmut({ root: at.root, projectDir: at.cwd, files: python, budget });
            }
          }
        },
        budget,
      );
    }
    jsFindings = jsWeakening(diff, classify, options.head === undefined, budget);
    budget?.check();
  } catch (error) {
    if (error instanceof BudgetExceeded)
      budgetError = { code: "budget_exceeded", message: error.message };
    else if (error instanceof GitError) {
      return buildVerdict({
        ...common,
        base: diff.base,
        head: diff.head,
        error: { code: "git", message: error.message },
        durationMs: elapsed(),
      });
    } else throw error;
  }
  const results = [stryker, mutmut].filter((result) => result !== undefined);
  const engines = Object.fromEntries(
    [
      ["stryker", stryker?.version],
      ["mutmut", mutmut?.version],
    ].filter(([, version]) => version),
  );
  const total = (key: "killed" | "survived" | "noCoverage" | "excluded") =>
    results.reduce((sum, result) => sum + result.counts[key], 0);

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
    weakening: [...(weakening?.findings ?? []), ...jsFindings],
    skipped: results.flatMap((result) => result.skipped),
    error: budgetError ?? weakening?.error ?? results.find((result) => result.error)?.error ?? null,
    durationMs: elapsed(),
  };
  const verdict = buildVerdict(input);
  if (options.presentation && !budgetError) {
    try {
      rememberSourceTitles(verdict, diff.root, options.cwd, diff.head, budget);
      verdict.durationMs = Math.max(0, Math.round(elapsed()));
    } catch (error) {
      if (!(error instanceof BudgetExceeded)) throw error;
      return buildVerdict({
        ...input,
        error: { code: "budget_exceeded", message: error.message },
        durationMs: elapsed(),
      });
    }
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
