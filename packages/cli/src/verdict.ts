import { z } from "zod";
import { errorGuidance } from "./presentation.js";
import { REDACTED, redactSecrets, TRUNCATED } from "./redact.js";
import { VERSION } from "./version.js";

const count = z.int().nonnegative();
const lineNumber = z.int().positive();
const rate = z.number().min(0).max(1);

export const STATUSES = ["pass", "fail", "skipped", "error", "budget_exceeded"] as const;
export const ERROR_CODES = [
  "engine_missing",
  "engine_failed",
  "budget_exceeded",
  "git",
  "census_unverified",
  "test_failed",
] as const;
export const RULES = [
  "test_file_deleted",
  "test_deleted",
  "test_skipped",
  "test_todo",
  "test_focused",
  "assertions_removed",
  "assertion_count_unverified",
  "assertion_loosened",
  "no_assertions",
  "test_config_changed",
  "census_unverified",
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
  tests: z.array(z.string()).optional().describe("Affected test names for a file-level warning."),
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

const CensusTest = z.object({
  file: z.string(),
  name: z.string(),
  identity: z.string().optional(),
  runner: z.enum(["vitest", "jest", "pytest"]).optional(),
  framework: z
    .string()
    .optional()
    .describe("Test framework for runners outside the runner enum, such as nextest."),
  status: z.enum(["passed", "failed", "skipped", "todo"]),
  assertions: count.nullable(),
  line: lineNumber.nullable(),
});

const CensusRun = z.object({
  tests: z.array(CensusTest),
  focused: z.array(
    z.object({
      file: z.string(),
      name: z.string().nullable(),
      identity: z.string().optional(),
      runner: z.enum(["vitest", "jest", "pytest"]).optional(),
      framework: z
        .string()
        .optional()
        .describe("Test framework for runners outside the runner enum, such as nextest."),
      line: lineNumber.nullable(),
    }),
  ),
  state: z.enum(["ok", "failed", "unverified"]),
  reason: z.string().nullable(),
  unverified: z.array(z.string()).optional(),
});

export const ASSERTION_CONTRACT = {
  vitest: "expect",
  jest: "expect",
  pytest: "rewritten_assert",
  otherAssertions: "advisory_only",
  nullCount: "unobservable",
  nullCountWarning: "per_file",
  attribution: "static_runtime_corroboration",
  comparison: "positive_base_only",
} as const;

export const CalibrationResult = z.object({
  runner: z.enum(["vitest", "jest", "mocha", "pytest"]),
  project: z.string(),
  held: z.boolean().nullable(),
  detail: z.string().nullable(),
  durationMs: count,
});

export type CalibrationResult = z.infer<typeof CalibrationResult>;
export const Calibration = z.object({
  mode: z.literal("shadow"),
  base: z.array(CalibrationResult),
  head: z.array(CalibrationResult),
});
export type Calibration = z.infer<typeof Calibration>;

export const Census = z.object({
  assertionContract: z.object({
    vitest: z.literal(ASSERTION_CONTRACT.vitest),
    jest: z.literal(ASSERTION_CONTRACT.jest),
    pytest: z.literal(ASSERTION_CONTRACT.pytest),
    otherAssertions: z.literal(ASSERTION_CONTRACT.otherAssertions),
    nullCount: z
      .literal(ASSERTION_CONTRACT.nullCount)
      .describe(
        "A null count was not observed and is not zero; skipped and todo tests did not run.",
      ),
    nullCountWarning: z
      .literal(ASSERTION_CONTRACT.nullCountWarning)
      .optional()
      .describe(
        "One advisory warning per destination file lists observed, executed tests with unobservable base or head counts, including on incomplete runs.",
      ),
    attribution: z
      .literal(ASSERTION_CONTRACT.attribution)
      .optional()
      .describe(
        "A blocking assertion-loss finding requires both a static in-test assertion loss and a runtime count drop for the matched test. Either signal alone is advisory; runtime counts do not prove assertion ownership. A JavaScript or TypeScript file that statically references a known unsupported assertion API has unobservable counts throughout, so sibling losses are advisory.",
      ),
    comparison: z
      .literal(ASSERTION_CONTRACT.comparison)
      .describe(
        "A runtime count drop requires a positive observable base count and an observable head count.",
      ),
  }),
  base: CensusRun,
  head: CensusRun,
  calibration: z
    .unknown()
    .optional()
    .describe(
      'Diagnostic only: planted must-pass and must-fail controls run in a separate snapshot after the check. It never changes status, findings, or the exit code. Sniff writes { mode: "shadow", base, head } with one { runner, project, held, detail, durationMs } entry per runner invocation; held is null when calibration did not run to completion. Consumers must not reject a verdict because of this field.',
    ),
});

export const GateTamperEvidence = z.object({
  version: z.literal(1),
  anchor: z.enum(["local", "external"]),
  repository: z.string().nullable(),
  pullRequest: z.int().positive().nullable(),
  baseSha: z.string().nullable(),
  headSha: z.string().nullable(),
  candidateSha: z.string().nullable(),
  policy: z.enum(["enrolled", "not_enrolled", "unverified"]),
  coverage: z.literal("incomplete"),
  findings: z.array(
    z.object({
      kind: z.enum(["violation", "advisory"]),
      surface: z.enum([
        "policy",
        "sniff",
        "stryker",
        "mutmut",
        "cargo-mutants",
        "test_selection",
        "workflow",
      ]),
      path: z.string(),
      detail: z.string(),
    }),
  ),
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
  census: Census.optional(),
  gateTamper: z.unknown().optional(),
  skipped: z.array(Skipped),
  error: VerdictError.nullable(),
  durationMs: count,
});

export type Score = z.infer<typeof Score>;
export type Mutant = z.infer<typeof Mutant>;
export type WeakeningFinding = z.infer<typeof WeakeningFinding>;
export type Skipped = z.infer<typeof Skipped>;
export type VerdictError = z.infer<typeof VerdictError>;
export type Census = z.infer<typeof Census>;
export type GateTamperEvidence = z.infer<typeof GateTamperEvidence>;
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
  censusVerified?: boolean;
  mandatoryGateViolation?: boolean;
}

export function decideStatus({
  score,
  weakening,
  error,
  threshold,
  failOnWeakening,
  censusVerified,
  mandatoryGateViolation,
}: StatusInput): Status {
  if (error) return error.code === "budget_exceeded" ? "budget_exceeded" : "error";
  if (mandatoryGateViolation) return "fail";
  if (failOnWeakening && weakening.some((finding) => finding.severity === "error")) return "fail";
  if (score.killRate === null) {
    return censusVerified || weakening.some((finding) => finding.severity !== "info")
      ? "pass"
      : "skipped";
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
  census?: Census;
  gateTamper?: GateTamperEvidence;
  mandatoryGateViolation?: boolean;
  skipped?: Skipped[];
  error?: VerdictError | null;
  durationMs: number;
}

function redactIdentity(value: string): string | undefined {
  const trimmed = value.trimStart();
  const unescaped = value.replace(/\\+(?=["'`])/g, "");
  const fallback =
    value.includes("\\") &&
    (/^(?:\[|\{|")/.test(trimmed) ||
      /\\(?:u[0-9a-f]{4}|x[0-9a-f]{2})/i.test(value) ||
      (unescaped !== value && redactSecrets(unescaped) !== unescaped))
      ? REDACTED
      : undefined;
  if (!trimmed.startsWith("[")) return fallback;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return fallback;
    if (parsed.every((segment: unknown) => typeof segment === "string")) {
      return JSON.stringify(parsed.map(redactSecrets));
    }
    if (
      parsed.length === 2 &&
      (parsed[0] === "test" || parsed[0] === "suite") &&
      Array.isArray(parsed[1]) &&
      parsed[1].every((segment: unknown) => typeof segment === "string")
    ) {
      return JSON.stringify([parsed[0], parsed[1].map(redactSecrets)]);
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function serializeVerdict(verdict: Verdict, space?: number): string {
  const safeVerdict = verdict.error
    ? { ...verdict, error: { ...verdict.error, message: errorGuidance(verdict.error.code) } }
    : verdict;
  return JSON.stringify(
    safeVerdict,
    (key, value: unknown) => {
      if (typeof value !== "string") return value;
      const identity = key === "identity" ? redactIdentity(value) : undefined;
      const text = Array.from(identity ?? redactSecrets(value));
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
      censusVerified: input.census?.base.state === "ok" && input.census.head.state === "ok",
      mandatoryGateViolation: input.mandatoryGateViolation,
    }),
    threshold,
    score,
    mutants: input.mutants ?? [],
    weakening,
    ...(input.census ? { census: input.census } : {}),
    ...(input.gateTamper ? { gateTamper: input.gateTamper } : {}),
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
