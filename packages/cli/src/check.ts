import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { z } from "zod";
import { runCensus } from "./census/index.js";
import { type Classification, createClassifier, createTestMatcher } from "./classify.js";
import { computeDiff, GitError, git } from "./diff.js";
import { runMutmut } from "./engines/mutmut.js";
import { runStryker } from "./engines/stryker.js";
import { ASSERTION_CONTRACT, buildVerdict, type Verdict } from "./verdict.js";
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
  mutation?: boolean;
  testGlobs?: string[];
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

  let diff: ReturnType<typeof computeDiff>;
  try {
    diff = computeDiff({
      cwd: options.cwd,
      base: options.base ?? DEFAULT_BASE,
      head: options.head,
    });
  } catch (error) {
    return buildVerdict({
      ...common,
      base: null,
      head: null,
      error: { code: "git", message: (error as Error).message },
      durationMs: elapsed(),
    });
  }

  const headGlobs =
    options.testGlobs ?? readTestGlobs(diff.root, options.head ? diff.head : undefined);
  const baseGlobs = options.testGlobs ?? readTestGlobs(diff.root, diff.base);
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
    ? withPytestFiles(diff.root, options.head ? diff.head : undefined, headClassifier)
    : headClassifier;
  const classifyBase = basePython
    ? withPytestFiles(diff.root, diff.base, baseClassifier)
    : baseClassifier;
  let census: ReturnType<typeof runCensus>;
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
      matchesUnknownBase: baseGlobs ? createTestMatcher(baseGlobs) : undefined,
      matchesUnknownHead: headGlobs ? createTestMatcher(headGlobs) : undefined,
    });
  } catch (error) {
    const message = `Test census could not be verified: ${(error as Error).message}`;
    const missing = { tests: [], focused: [], state: "unverified" as const, reason: message };
    const file = diff.files.find(
      (entry) =>
        classify(entry.path)?.role === "test" ||
        classifyBase(entry.oldPath ?? entry.path)?.role === "test",
    );
    return buildVerdict({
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
      error: { code: error instanceof GitError ? "git" : "census_unverified", message },
      durationMs: elapsed(),
    });
  }
  const sources = diff.files.filter(
    (file) =>
      file.ranges.length > 0 &&
      classify(file.path)?.role === "source" &&
      !census?.headTestFiles.has(file.path),
  );
  const mutate = options.mutation !== false && !census?.unsafeToMutate;
  const python = sources.filter((file) => classify(file.path)?.language === "py");
  const scripts = sources.filter((file) => !python.includes(file));
  const needsPythonWeakening = diff.files.some(
    (file) =>
      file.path.endsWith(".py") ||
      isPythonConfig(file.path) ||
      (file.oldPath && (file.oldPath.endsWith(".py") || isPythonConfig(file.oldPath))),
  );
  let stryker: ReturnType<typeof runStryker> | undefined;
  let mutmut: ReturnType<typeof runMutmut> | undefined;
  let weakening: ReturnType<typeof pythonWeakening> | undefined;
  try {
    if ((mutate && sources.length > 0) || needsPythonWeakening) {
      withWorkspace(diff.root, options.cwd, options.head ? diff.head : undefined, (at) => {
        if (needsPythonWeakening) {
          weakening = pythonWeakening({
            root: at.root,
            originRoot: diff.root,
            base: diff.base,
            head: options.head ? diff.head : undefined,
            files: diff.files,
            changedPaths: diff.changedPaths,
          });
        }
        if (mutate) {
          if (scripts.length > 0) stryker = runStryker({ ...at, files: scripts });
          if (python.length > 0) {
            mutmut = runMutmut({ root: at.root, projectDir: at.cwd, files: python });
          }
        }
      });
    }
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    return buildVerdict({
      ...common,
      base: diff.base,
      head: diff.head,
      weakening: census?.findings,
      census: census?.census,
      error: { code: "git", message: (error as Error).message },
      durationMs: elapsed(),
    });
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
  const staticClassify = (path: string): Classification | undefined => {
    const classification = classify(path) ?? classifyBase(path);
    return classification && (census?.baseTestFiles.has(path) || census?.headTestFiles.has(path))
      ? { ...classification, role: "test" }
      : classification;
  };
  const staticFindings = [
    ...(weakening?.findings ?? []),
    ...jsWeakening(diff, staticClassify, options.head === undefined),
  ].map((finding) => ({
    ...finding,
    severity:
      finding.rule !== "assertion_loosened" && finding.severity === "error"
        ? ("warning" as const)
        : finding.severity,
  }));
  const engineError = weakening?.error ?? results.find((result) => result.error)?.error ?? null;

  return buildVerdict({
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
    skipped: results.flatMap((result) => result.skipped),
    weakening: [...staticFindings, ...(census?.findings ?? [])],
    census: census?.census,
    error:
      census?.error?.code === "test_failed" ? census.error : (engineError ?? census?.error ?? null),
    durationMs: elapsed(),
  });
}

function readTestGlobs(root: string, head: string | undefined): string[] | undefined {
  let raw: unknown;
  try {
    const text = head
      ? git(root, ["show", `${head}:package.json`])
      : readFileSync(join(root, "package.json"), "utf8");
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = PackageConfig.safeParse(raw);
  return parsed.success ? parsed.data.sniff?.testGlobs : undefined;
}

function withPytestFiles(
  root: string,
  head: string | undefined,
  classify: (path: string) => Classification | undefined,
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
              ? git(root, ["show", `${head}:${file}`])
              : readFileSync(join(root, file), "utf8");
          } catch {}
        }
        cache.set(dir, hasPytestConfig(configs) ? discover({ side: configs }) : null);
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
