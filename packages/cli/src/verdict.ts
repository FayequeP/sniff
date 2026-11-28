import { z } from "zod";
import { errorGuidance } from "./presentation.js";
import { redactSecrets, TRUNCATED } from "./redact.js";
import { VERSION } from "./version.js";

const count = z.int().nonnegative();
const lineNumber = z.int().positive();
const rate = z.number().min(0).max(1);

export const STATUSES = ["pass", "fail", "skipped", "error", "budget_exceeded"] as const;
export const ERROR_CODES = ["engine_missing", "engine_failed", "budget_exceeded", "git"] as const;
export const RULES = [
  "test_file_deleted",
  "test_deleted",
  "test_skipped",
  "test_focused",
  "assertions_removed",
  "assertion_loosened",
  "no_assertions",
  "test_config_changed",
  "test_parse_failed",
  "weakening_unverified",
] as const;

export const Score = z.object({
  killed: count,
  survived: count,
  noCoverage: count,
  excluded: count,
  killRate: rate.nullable(),
});

export const Mutant = z.object({
  file: z.string(),
  line: lineNumber,
  endLine: lineNumber,
  status: z.enum(["survived", "no_coverage"]),
  mutator: z.string(),
  original: z.string(),
  replacement: z.string(),
  tests: z.array(z.string()),
});

export const WeakeningFinding = z.object({
  rule: z.enum(RULES),
  severity: z.enum(["error", "warning", "info"]),
  file: z.string(),
  line: lineNumber,
  test: z.string().nullable(),
  detail: z.string(),
});

export const Skipped = z.object({
  file: z.string(),
  lines: z.array(lineNumber),
  reason: z.string(),
});

export const VerdictError = z.object({
  code: z.enum(ERROR_CODES),
  message: z.string(),
});

export const Verdict = z.object({
  schema: z.literal("sniff.verdict/v1"),
  tool: z.object({
    name: z.literal("sniff"),
    version: z.string(),
    engines: z.record(z.string(), z.string()),
  }),
  base: z.string().nullable(),
  head: z.string().nullable(),
  status: z.enum(STATUSES),
  threshold: rate,
  score: Score,
  mutants: z.array(Mutant),
  weakening: z.array(WeakeningFinding),
  skipped: z.array(Skipped),
  error: VerdictError.nullable(),
  durationMs: count,
});

export type Score = z.infer<typeof Score>;
export type Mutant = z.infer<typeof Mutant>;
export type WeakeningFinding = z.infer<typeof WeakeningFinding>;
export type Skipped = z.infer<typeof Skipped>;
export type VerdictError = z.infer<typeof VerdictError>;
export type Verdict = z.infer<typeof Verdict>;
export type Status = Verdict["status"];

export const DEFAULT_THRESHOLD = 0.8;

export interface MutantCounts {
  killed: number;
  survived: number;
  noCoverage: number;
  excluded: number;
}

export function computeScore(counts: MutantCounts): Score {
  const scored = counts.killed + counts.survived + counts.noCoverage;
  return { ...counts, killRate: scored === 0 ? null : counts.killed / scored };
}

export interface StatusInput {
  score: Score;
  weakening: readonly WeakeningFinding[];
  error: VerdictError | null;
  threshold: number;
  failOnWeakening: boolean;
}

export function decideStatus({
  score,
  weakening,
  error,
  threshold,
  failOnWeakening,
}: StatusInput): Status {
  if (error) return error.code === "budget_exceeded" ? "budget_exceeded" : "error";
  if (failOnWeakening && weakening.some((finding) => finding.severity === "error")) return "fail";
  if (score.killRate === null) {
    return weakening.some((finding) => finding.severity !== "info") ? "pass" : "skipped";
  }
  return score.killRate < threshold ? "fail" : "pass";
}

export interface VerdictInput {
  base: string | null;
  head: string | null;
  threshold?: number;
  failOnWeakening?: boolean;
  engines?: Record<string, string>;
  counts?: MutantCounts;
  mutants?: Mutant[];
  weakening?: WeakeningFinding[];
  skipped?: Skipped[];
  error?: VerdictError | null;
  durationMs: number;
}

export function serializeVerdict(verdict: Verdict, space?: number): string {
  const safeVerdict = verdict.error
    ? { ...verdict, error: { ...verdict.error, message: errorGuidance(verdict.error.code) } }
    : verdict;
  return JSON.stringify(
    safeVerdict,
    (_key, value: unknown) => {
      if (typeof value !== "string") return value;
      const text = Array.from(redactSecrets(value));
      return text.length > 2_000
        ? `${text.slice(0, 2_000 - Array.from(TRUNCATED).length).join("")}${TRUNCATED}`
        : text.join("");
    },
    space,
  );
}

export function buildVerdict(
  input: VerdictInput,
  onDiagnostic?: (message: string) => void,
): Verdict {
  const threshold = input.threshold ?? DEFAULT_THRESHOLD;
  const score = computeScore(
    input.counts ?? { killed: 0, survived: 0, noCoverage: 0, excluded: 0 },
  );
  const weakening = input.weakening ?? [];
  const error = input.error ?? null;
  if (error) onDiagnostic?.(error.message);
  const verdict: Verdict = {
    schema: "sniff.verdict/v1",
    tool: { name: "sniff", version: VERSION, engines: input.engines ?? {} },
    base: input.base,
    head: input.head,
    status: decideStatus({
      score,
      weakening,
      error,
      threshold,
      failOnWeakening: input.failOnWeakening ?? true,
    }),
    threshold,
    score,
    mutants: input.mutants ?? [],
    weakening,
    skipped: input.skipped ?? [],
    error,
    durationMs: Math.max(0, Math.round(input.durationMs)),
  };
  return JSON.parse(serializeVerdict(verdict)) as Verdict;
}

export function verdictJsonSchema(): Record<string, unknown> {
  return {
    title: "Sniff verdict v1",
    ...z.toJSONSchema(Verdict, { target: "draft-2020-12", io: "input" }),
  };
}
