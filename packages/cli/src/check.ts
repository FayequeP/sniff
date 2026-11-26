import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { createClassifier } from "./classify.js";
import { computeDiff, git } from "./diff.js";
import { runMutmut } from "./engines/mutmut.js";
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
    return buildVerdict({
      ...common,
      base: null,
      head: null,
      error: { code: "git", message: (error as Error).message },
      durationMs: elapsed(),
    });
  }

  const classify = createClassifier(
    options.testGlobs ?? readTestGlobs(diff.root, options.head ? diff.head : undefined),
  );
  const sources = diff.files.filter(
    (file) => file.ranges.length > 0 && classify(file.path)?.role === "source",
  );
  const mutation = options.mutation !== false;
  const python = sources.filter((file) => classify(file.path)?.language === "py");
  const others = sources.length - python.length;
  const mutmut =
    mutation && python.length > 0
      ? runMutmut({ root: diff.root, projectDir: options.cwd, files: python })
      : undefined;
  const error =
    mutmut?.error ??
    (mutation && others > 0
      ? {
          code: "engine_missing" as const,
          message: `No mutation engine is available in this build of sniff for ${others} changed source file(s); run with --no-mutation.`,
        }
      : null);

  return buildVerdict({
    ...common,
    base: diff.base,
    head: diff.head,
    engines: mutmut?.version ? { mutmut: mutmut.version } : undefined,
    counts: mutmut?.counts,
    mutants: mutmut?.mutants,
    skipped: mutmut?.skipped,
    error,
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
