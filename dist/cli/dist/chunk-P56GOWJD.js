import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  errorGuidance
} from "./chunk-IVGYVJ36.js";
import {
  REDACTED,
  TRUNCATED,
  redactSecrets
} from "./chunk-YXJWSRQE.js";
import {
  external_exports
} from "./chunk-EBUMQO4B.js";
import {
  VERSION
} from "./chunk-TDAHK6EC.js";

// ../cli/src/verdict.ts
var count = external_exports.int().nonnegative();
var lineNumber = external_exports.int().positive();
var rate = external_exports.number().min(0).max(1);
var STATUSES = ["pass", "fail", "skipped", "error", "budget_exceeded"];
var ERROR_CODES = [
  "engine_missing",
  "engine_failed",
  "budget_exceeded",
  "git",
  "census_unverified",
  "test_failed"
];
var RULES = [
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
  "weakening_unverified"
];
var Score = external_exports.object({
  killed: count,
  survived: count,
  noCoverage: count,
  excluded: count,
  killRate: rate.nullable()
});
var Mutant = external_exports.object({
  file: external_exports.string(),
  line: lineNumber,
  endLine: lineNumber,
  status: external_exports.enum(["survived", "no_coverage"]),
  mutator: external_exports.string(),
  original: external_exports.string(),
  replacement: external_exports.string(),
  tests: external_exports.array(external_exports.string())
});
var WeakeningFinding = external_exports.object({
  rule: external_exports.enum(RULES),
  severity: external_exports.enum(["error", "warning", "info"]),
  file: external_exports.string(),
  line: lineNumber,
  test: external_exports.string().nullable(),
  tests: external_exports.array(external_exports.string()).optional().describe("Affected test names for a file-level warning."),
  detail: external_exports.string()
});
var Skipped = external_exports.object({
  file: external_exports.string(),
  lines: external_exports.array(lineNumber),
  reason: external_exports.string()
});
var VerdictError = external_exports.object({
  code: external_exports.enum(ERROR_CODES),
  message: external_exports.string()
});
var CensusTest = external_exports.object({
  file: external_exports.string(),
  name: external_exports.string(),
  identity: external_exports.string().optional(),
  runner: external_exports.enum(["vitest", "jest", "pytest"]).optional(),
  framework: external_exports.string().optional().describe("Test framework for runners outside the runner enum, such as nextest."),
  status: external_exports.enum(["passed", "failed", "skipped", "todo"]),
  assertions: count.nullable(),
  line: lineNumber.nullable()
});
var CensusRun = external_exports.object({
  tests: external_exports.array(CensusTest),
  focused: external_exports.array(
    external_exports.object({
      file: external_exports.string(),
      name: external_exports.string().nullable(),
      identity: external_exports.string().optional(),
      runner: external_exports.enum(["vitest", "jest", "pytest"]).optional(),
      framework: external_exports.string().optional().describe("Test framework for runners outside the runner enum, such as nextest."),
      line: lineNumber.nullable()
    })
  ),
  state: external_exports.enum(["ok", "failed", "unverified"]),
  reason: external_exports.string().nullable(),
  unverified: external_exports.array(external_exports.string()).optional()
});
var ASSERTION_CONTRACT = {
  vitest: "expect",
  jest: "expect",
  pytest: "rewritten_assert",
  otherAssertions: "advisory_only",
  nullCount: "unobservable",
  nullCountWarning: "per_file",
  attribution: "static_runtime_corroboration",
  comparison: "positive_base_only"
};
var CalibrationResult = external_exports.object({
  runner: external_exports.enum(["vitest", "jest", "mocha", "pytest"]),
  project: external_exports.string(),
  held: external_exports.boolean().nullable(),
  detail: external_exports.string().nullable(),
  durationMs: count
});
var Calibration = external_exports.object({
  mode: external_exports.literal("shadow"),
  base: external_exports.array(CalibrationResult),
  head: external_exports.array(CalibrationResult)
});
var Census = external_exports.object({
  assertionContract: external_exports.object({
    vitest: external_exports.literal(ASSERTION_CONTRACT.vitest),
    jest: external_exports.literal(ASSERTION_CONTRACT.jest),
    pytest: external_exports.literal(ASSERTION_CONTRACT.pytest),
    otherAssertions: external_exports.literal(ASSERTION_CONTRACT.otherAssertions),
    nullCount: external_exports.literal(ASSERTION_CONTRACT.nullCount).describe(
      "A null count was not observed and is not zero; skipped and todo tests did not run."
    ),
    nullCountWarning: external_exports.literal(ASSERTION_CONTRACT.nullCountWarning).optional().describe(
      "One advisory warning per destination file lists observed, executed tests with unobservable base or head counts, including on incomplete runs."
    ),
    attribution: external_exports.literal(ASSERTION_CONTRACT.attribution).optional().describe(
      "A blocking assertion-loss finding requires both a static in-test assertion loss and a runtime count drop for the matched test. Either signal alone is advisory; runtime counts do not prove assertion ownership. A JavaScript or TypeScript file that statically references a known unsupported assertion API has unobservable counts throughout, so sibling losses are advisory."
    ),
    comparison: external_exports.literal(ASSERTION_CONTRACT.comparison).describe(
      "A runtime count drop requires a positive observable base count and an observable head count."
    )
  }),
  base: CensusRun,
  head: CensusRun,
  calibration: external_exports.unknown().optional().describe(
    'Diagnostic only: planted must-pass and must-fail controls run in a separate snapshot after the check. It never changes status, findings, or the exit code. Sniff writes { mode: "shadow", base, head } with one { runner, project, held, detail, durationMs } entry per runner invocation; held is null when calibration did not run to completion. Consumers must not reject a verdict because of this field.'
  )
});
var GateTamperEvidence = external_exports.object({
  version: external_exports.literal(1),
  anchor: external_exports.enum(["local", "external"]),
  repository: external_exports.string().nullable(),
  pullRequest: external_exports.int().positive().nullable(),
  baseSha: external_exports.string().nullable(),
  headSha: external_exports.string().nullable(),
  candidateSha: external_exports.string().nullable(),
  policy: external_exports.enum(["enrolled", "not_enrolled", "unverified"]),
  coverage: external_exports.literal("incomplete"),
  findings: external_exports.array(
    external_exports.object({
      kind: external_exports.enum(["violation", "advisory"]),
      surface: external_exports.enum([
        "policy",
        "sniff",
        "stryker",
        "mutmut",
        "cargo-mutants",
        "test_selection",
        "workflow"
      ]),
      path: external_exports.string(),
      detail: external_exports.string()
    })
  )
});
var Verdict = external_exports.object({
  schema: external_exports.literal("sniff.verdict/v1"),
  tool: external_exports.object({
    name: external_exports.literal("sniff"),
    version: external_exports.string(),
    engines: external_exports.record(external_exports.string(), external_exports.string())
  }),
  base: external_exports.string().nullable(),
  head: external_exports.string().nullable(),
  status: external_exports.enum(STATUSES),
  threshold: rate,
  score: Score,
  mutants: external_exports.array(Mutant),
  weakening: external_exports.array(WeakeningFinding),
  census: Census.optional(),
  gateTamper: external_exports.unknown().optional(),
  skipped: external_exports.array(Skipped),
  error: VerdictError.nullable(),
  durationMs: count
});
var DEFAULT_THRESHOLD = 0.8;
function computeScore(counts) {
  const scored = counts.killed + counts.survived + counts.noCoverage;
  return { ...counts, killRate: scored === 0 ? null : counts.killed / scored };
}
function decideStatus({
  score,
  weakening,
  error,
  threshold,
  failOnWeakening,
  censusVerified,
  mandatoryGateViolation
}) {
  if (error) return error.code === "budget_exceeded" ? "budget_exceeded" : "error";
  if (mandatoryGateViolation) return "fail";
  if (failOnWeakening && weakening.some((finding) => finding.severity === "error")) return "fail";
  if (score.killRate === null) {
    return censusVerified || weakening.some((finding) => finding.severity !== "info") ? "pass" : "skipped";
  }
  return score.killRate < threshold ? "fail" : "pass";
}
function redactIdentity(value) {
  const trimmed = value.trimStart();
  const unescaped = value.replace(/\\+(?=["'`])/g, "");
  const fallback = value.includes("\\") && (/^(?:\[|\{|")/.test(trimmed) || /\\(?:u[0-9a-f]{4}|x[0-9a-f]{2})/i.test(value) || unescaped !== value && redactSecrets(unescaped) !== unescaped) ? REDACTED : void 0;
  if (!trimmed.startsWith("[")) return fallback;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return fallback;
    if (parsed.every((segment) => typeof segment === "string")) {
      return JSON.stringify(parsed.map(redactSecrets));
    }
    if (parsed.length === 2 && (parsed[0] === "test" || parsed[0] === "suite") && Array.isArray(parsed[1]) && parsed[1].every((segment) => typeof segment === "string")) {
      return JSON.stringify([parsed[0], parsed[1].map(redactSecrets)]);
    }
  } catch {
    return fallback;
  }
  return fallback;
}
function serializeVerdict(verdict, space) {
  const safeVerdict = verdict.error ? { ...verdict, error: { ...verdict.error, message: errorGuidance(verdict.error.code) } } : verdict;
  return JSON.stringify(
    safeVerdict,
    (key, value) => {
      if (typeof value !== "string") return value;
      const identity = key === "identity" ? redactIdentity(value) : void 0;
      const text = Array.from(identity ?? redactSecrets(value));
      return text.length > 2e3 ? `${text.slice(0, 2e3 - Array.from(TRUNCATED).length).join("")}${TRUNCATED}` : text.join("");
    },
    space
  );
}
function buildVerdict(input, onDiagnostic) {
  const threshold = input.threshold ?? DEFAULT_THRESHOLD;
  const score = computeScore(
    input.counts ?? { killed: 0, survived: 0, noCoverage: 0, excluded: 0 }
  );
  const weakening = input.weakening ?? [];
  const error = input.error ?? null;
  if (error) onDiagnostic?.(error.message);
  const verdict = {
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
      mandatoryGateViolation: input.mandatoryGateViolation
    }),
    threshold,
    score,
    mutants: input.mutants ?? [],
    weakening,
    ...input.census ? { census: input.census } : {},
    ...input.gateTamper ? { gateTamper: input.gateTamper } : {},
    skipped: input.skipped ?? [],
    error,
    durationMs: Math.max(0, Math.round(input.durationMs))
  };
  return JSON.parse(serializeVerdict(verdict));
}
function verdictJsonSchema() {
  return {
    title: "Sniff verdict v1",
    ...external_exports.toJSONSchema(Verdict, { target: "draft-2020-12", io: "input" })
  };
}

export {
  STATUSES,
  ERROR_CODES,
  RULES,
  Score,
  Mutant,
  WeakeningFinding,
  Skipped,
  VerdictError,
  ASSERTION_CONTRACT,
  CalibrationResult,
  Calibration,
  Census,
  GateTamperEvidence,
  Verdict,
  DEFAULT_THRESHOLD,
  computeScore,
  decideStatus,
  serializeVerdict,
  buildVerdict,
  verdictJsonSchema
};
