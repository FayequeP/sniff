import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { z } from "zod";
import { BudgetExceeded, spawnWithBudget } from "../../budget.js";
import type { ChangedFile } from "../../diff.js";
import type { EngineResult } from "../../engines/mutmut.js";
import type { Mutant } from "../../verdict.js";
import type { AdapterMutation } from "../types.js";

export const CARGO_MUTANTS_INSTALL = "cargo install --locked cargo-mutants@27.1.0";
const MAJOR = "27";

const Position = z.object({ line: z.int().positive(), column: z.int().nonnegative() });
const MutantRecord = z.object({
  name: z.string(),
  package: z.string(),
  file: z.string(),
  span: z.object({ start: Position, end: Position }),
  replacement: z.string(),
  genre: z.string(),
});
const Outcomes = z.object({
  cargo_mutants_version: z.string(),
  outcomes: z.array(
    z.object({
      scenario: z.union([z.literal("Baseline"), z.object({ Mutant: MutantRecord })]),
      summary: z.enum([
        "Success",
        "CaughtMutant",
        "MissedMutant",
        "Unviable",
        "Timeout",
        "Failure",
      ]),
    }),
  ),
});

type Counts = EngineResult["counts"];

export function inDiff(
  projectRoot: string,
  workspaceRoot: string,
  files: readonly ChangedFile[],
): string {
  const hunks: string[] = [];
  for (const file of files) {
    if (file.ranges.length === 0) continue;
    const absolute = join(workspaceRoot, file.path);
    const path = relative(projectRoot, absolute).split(sep).join("/");
    if (path.startsWith("..") || !existsSync(absolute)) continue;
    const lines = readFileSync(absolute, "utf8").split(/\r?\n/);
    hunks.push(`--- a/${path}\n+++ b/${path}\n`);
    for (const { start, end } of file.ranges) {
      const added = lines.slice(start - 1, end);
      hunks.push(
        `@@ -${start - 1},0 +${start},${added.length} @@\n${added.map((line) => `+${line}\n`).join("")}`,
      );
    }
  }
  return hunks.join("");
}

export function parseOutcomes(
  text: string,
  projectRoot: string,
  workspaceRoot: string,
): Omit<EngineResult, "skipped"> {
  const parsed = Outcomes.safeParse(JSON.parse(text));
  const empty: Counts = { killed: 0, survived: 0, noCoverage: 0, excluded: 0 };
  if (!parsed.success)
    return {
      version: null,
      counts: empty,
      mutants: [],
      error: {
        code: "engine_failed",
        message: "cargo-mutants outcomes.json has an unexpected format.",
      },
    };
  const counts = { ...empty };
  const mutants: Mutant[] = [];
  const sources = new Map<string, string[]>();
  for (const outcome of parsed.data.outcomes) {
    if (outcome.scenario === "Baseline") {
      if (outcome.summary !== "Success")
        return {
          version: parsed.data.cargo_mutants_version,
          counts: empty,
          mutants: [],
          error: {
            code: "engine_failed",
            message: "The unmutated Rust tests failed under cargo-mutants.",
          },
        };
      continue;
    }
    const mutant = outcome.scenario.Mutant;
    if (outcome.summary === "CaughtMutant" || outcome.summary === "Timeout") counts.killed++;
    else if (outcome.summary === "Unviable") counts.excluded++;
    else if (outcome.summary === "MissedMutant") {
      counts.survived++;
      const absolute = join(projectRoot, mutant.file);
      const file = relative(workspaceRoot, absolute).split(sep).join("/");
      let lines = sources.get(absolute);
      if (!lines) {
        lines = existsSync(absolute) ? readFileSync(absolute, "utf8").split(/\r?\n/) : [];
        sources.set(absolute, lines);
      }
      const { start, end } = mutant.span;
      const endLine = Math.max(start.line, end.line);
      const original =
        start.line === end.line
          ? (lines[start.line - 1] ?? "").slice(start.column - 1, end.column - 1)
          : lines
              .slice(start.line - 1, end.line)
              .join("\n")
              .trim();
      mutants.push({
        file,
        line: start.line,
        endLine,
        status: "survived",
        mutator: mutant.genre,
        original,
        replacement: mutant.replacement,
        tests: [],
      });
    } else
      return {
        version: parsed.data.cargo_mutants_version,
        counts: empty,
        mutants: [],
        error: {
          code: "engine_failed",
          message: `cargo-mutants reported ${outcome.summary} for ${mutant.name}.`,
        },
      };
  }
  return { version: parsed.data.cargo_mutants_version, counts, mutants, error: null };
}

export function runCargoMutants(options: AdapterMutation): EngineResult {
  const empty: Counts = { killed: 0, survived: 0, noCoverage: 0, excluded: 0 };
  const failure = (code: "engine_missing" | "engine_failed", message: string): EngineResult => ({
    version: null,
    counts: empty,
    mutants: [],
    skipped: [],
    error: { code, message },
  });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("NEXTEST_")),
  ) as NodeJS.ProcessEnv;
  env.NEXTEST_RETRIES = "0";
  env.CARGO_TERM_COLOR = "never";
  const version = spawnWithBudget(
    "cargo",
    ["mutants", "--version"],
    { cwd: options.cwd, env, encoding: "utf8" },
    options.budget,
  );
  const match = /cargo-mutants (\d+)\.(\d+)\.(\d+)/.exec(version.stdout ?? "");
  if (version.error || version.status !== 0 || !match)
    return failure(
      "engine_missing",
      `cargo-mutants is not installed; run: ${CARGO_MUTANTS_INSTALL}`,
    );
  if (match[1] !== MAJOR)
    return failure(
      "engine_missing",
      `cargo-mutants ${match[1]}.${match[2]}.${match[3]} is not supported; run: ${CARGO_MUTANTS_INSTALL}`,
    );

  const projects = new Map<string, ChangedFile[]>();
  for (const file of options.files) {
    let dir = dirname(join(options.root, file.path));
    while (
      !existsSync(join(dir, "Cargo.lock")) &&
      relative(options.root, dir) &&
      !relative(options.root, dir).startsWith("..")
    )
      dir = dirname(dir);
    if (!existsSync(join(dir, "Cargo.lock"))) continue;
    projects.set(dir, [...(projects.get(dir) ?? []), file]);
  }
  const counts = { ...empty };
  const mutants: Mutant[] = [];
  let reported: string | null = `${match[1]}.${match[2]}.${match[3]}`;
  for (const [project, files] of projects) {
    const scratch = mkdtempSync(join(tmpdir(), "sniff-cargo-mutants-"));
    try {
      const diff = inDiff(project, options.root, files);
      if (!diff) continue;
      const diffPath = join(scratch, "changes.diff");
      writeFileSync(diffPath, diff);
      const output = join(scratch, "out");
      const run = spawnWithBudget(
        "cargo",
        [
          "mutants",
          "--in-diff",
          diffPath,
          "--test-tool",
          "nextest",
          "--output",
          output,
          "--no-shuffle",
          "--jobs",
          String(Math.max(1, options.concurrency ?? 1)),
          "--colors",
          "never",
        ],
        { cwd: project, env, encoding: "utf8", maxBuffer: 1 << 28 },
        options.budget,
      );
      if (run.error)
        return failure("engine_failed", `cargo-mutants failed to start: ${run.error.message}`);
      const outcomes = join(output, "mutants.out", "outcomes.json");
      if (![0, 2, 3, 4].includes(run.status ?? -1) || !existsSync(outcomes)) {
        if (run.status === 0 && !existsSync(outcomes)) continue;
        return failure(
          "engine_failed",
          `cargo-mutants exited with ${run.status}: ${(run.stderr ?? "").trim().split("\n").at(-1) ?? ""}`,
        );
      }
      const result = parseOutcomes(readFileSync(outcomes, "utf8"), project, options.root);
      if (result.error) return { ...result, skipped: [] };
      reported = result.version ?? reported;
      counts.killed += result.counts.killed;
      counts.survived += result.counts.survived;
      counts.excluded += result.counts.excluded;
      mutants.push(...result.mutants);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return failure("engine_failed", `cargo-mutants failed: ${(error as Error).message}`);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  return { version: reported, counts, mutants, skipped: [], error: null };
}
