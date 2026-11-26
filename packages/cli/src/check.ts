import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { createClassifier } from "./classify.js";
import { computeDiff, GitError } from "./diff.js";
import { runStryker } from "./engines/stryker.js";
import { buildVerdict, type Verdict } from "./verdict.js";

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
    if (!(error instanceof GitError)) throw error;
    return buildVerdict({
      ...common,
      base: null,
      head: null,
      error: { code: "git", message: error.message },
      durationMs: elapsed(),
    });
  }

  const classify = createClassifier(options.testGlobs ?? readTestGlobs(diff.root));
  const sources = diff.files.filter(
    (file) => file.ranges.length > 0 && classify(file.path)?.role === "source",
  );
  const mutate = options.mutation !== false;
  const python = sources.filter((file) => classify(file.path)?.language === "py");
  const stryker = mutate
    ? runStryker({
        root: diff.root,
        cwd: options.cwd,
        files: sources.filter((file) => !python.includes(file)),
      })
    : undefined;
  const error =
    stryker?.error ??
    (mutate && python.length > 0
      ? {
          code: "engine_missing" as const,
          message: `No mutation engine is available in this build of sniff for ${python.length} changed Python source file(s); run with --no-mutation.`,
        }
      : null);

  return buildVerdict({
    ...common,
    base: diff.base,
    head: diff.head,
    engines: stryker?.version ? { stryker: stryker.version } : undefined,
    counts: stryker?.counts,
    mutants: stryker?.mutants,
    error,
    durationMs: elapsed(),
  });
}

function readTestGlobs(root: string): string[] | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
  const parsed = PackageConfig.safeParse(raw);
  return parsed.success ? parsed.data.sniff?.testGlobs : undefined;
}
