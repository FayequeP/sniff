import { fileURLToPath } from "node:url";
import { BudgetExceeded, type RunBudget, spawnWithBudget } from "../budget.js";
import type { TestFacts } from "./types.js";

const WORKER = fileURLToPath(new URL("../../dist/languages/worker.js", import.meta.url));
const GRAMMARS = fileURLToPath(new URL("../../grammars", import.meta.url));

export function scanWithGrammar(
  language: "rust" | "java" | "kotlin",
  files: readonly { path: string; source: string }[],
  budget?: RunBudget,
): (TestFacts[] | string)[] {
  if (files.length === 0) return [];
  const failed = (reason: string) => files.map(() => `the ${language} scanner failed: ${reason}`);
  let run: ReturnType<typeof spawnWithBudget>;
  try {
    run = spawnWithBudget(
      process.execPath,
      [WORKER],
      {
        input: JSON.stringify({ grammars: GRAMMARS, language, files }),
        encoding: "utf8",
        maxBuffer: 1 << 28,
      },
      budget,
    );
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return failed((error as Error).message);
  }
  if (run.error) return failed(run.error.message);
  if (run.status !== 0) return failed(run.stderr.trim().split("\n").at(-1) ?? `exit ${run.status}`);
  try {
    const results: unknown = JSON.parse(run.stdout);
    if (!Array.isArray(results) || results.length !== files.length) return failed("invalid output");
    return results as (TestFacts[] | string)[];
  } catch {
    return failed("invalid output");
  }
}
