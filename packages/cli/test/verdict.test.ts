import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { GateTamperEvidence as OutputGateTamperEvidence } from "../src/output.js";
import { renderMarkdown, renderText } from "../src/render.js";
import {
  buildVerdict,
  computeScore,
  decideStatus,
  GateTamperEvidence,
  serializeVerdict,
  Verdict,
  verdictJsonSchema,
  type WeakeningFinding,
} from "../src/verdict.js";

const finding = (severity: WeakeningFinding["severity"]): WeakeningFinding => ({
  rule: "assertions_removed",
  severity,
  file: "tests/test_cart.py",
  line: 12,
  test: "tests/test_cart.py::test_total",
  detail: "assertions fell from 3 to 1",
});

const none = { killed: 0, survived: 0, noCoverage: 0, excluded: 0 };
const base = { weakening: [], error: null, threshold: 0.8, failOnWeakening: true };

describe("computeScore", () => {
  it("counts no_coverage against the kill rate and leaves excluded out", () => {
    expect(
      computeScore({ killed: 18, survived: 3, noCoverage: 1, excluded: 2 }).killRate,
    ).toBeCloseTo(18 / 22);
  });

  it("is null when nothing was scored", () => {
    expect(computeScore({ ...none, excluded: 4 }).killRate).toBeNull();
  });
});

describe("decideStatus", () => {
  const score = (killed: number, survived: number) => computeScore({ ...none, killed, survived });

  it("passes at exactly the threshold and fails just below", () => {
    expect(decideStatus({ ...base, score: score(4, 1) })).toBe("pass");
    expect(decideStatus({ ...base, score: score(79, 21) })).toBe("fail");
  });

  it("is skipped when nothing was mutable and nothing was weakened", () => {
    expect(decideStatus({ ...base, score: score(0, 0) })).toBe("skipped");
  });

  it("fails on error-severity weakening unless failOnWeakening is off", () => {
    expect(decideStatus({ ...base, score: score(10, 0), weakening: [finding("error")] })).toBe(
      "fail",
    );
    expect(
      decideStatus({
        ...base,
        score: score(10, 0),
        weakening: [finding("error")],
        failOnWeakening: false,
      }),
    ).toBe("pass");
  });

  it("does not fail on warnings, and a warning alone is not skipped", () => {
    expect(decideStatus({ ...base, score: score(0, 0), weakening: [finding("warning")] })).toBe(
      "pass",
    );
  });

  it("stays skipped when the only findings are info-level", () => {
    expect(decideStatus({ ...base, score: score(0, 0), weakening: [finding("info")] })).toBe(
      "skipped",
    );
  });

  it("reports error before anything else", () => {
    expect(
      decideStatus({
        ...base,
        score: score(0, 5),
        error: { code: "engine_failed", message: "boom" },
      }),
    ).toBe("error");
  });

  it("fails a mandatory policy violation independently of weakening settings", () => {
    expect(
      decideStatus({
        ...base,
        score: score(0, 0),
        failOnWeakening: false,
        mandatoryGateViolation: true,
      }),
    ).toBe("fail");
    expect(
      decideStatus({
        ...base,
        score: score(0, 0),
        error: { code: "census_unverified", message: "incomplete" },
        mandatoryGateViolation: true,
      }),
    ).toBe("error");
  });
});

describe("buildVerdict", () => {
  it("builds a valid skipped verdict with defaults", () => {
    const verdict = buildVerdict({ base: "a", head: "b", durationMs: 12.6 });
    expect(Verdict.parse(verdict)).toEqual(verdict);
    expect(verdict).toMatchObject({
      status: "skipped",
      threshold: 0.8,
      durationMs: 13,
      error: null,
    });
  });

  it("preserves ordinary multiline error messages and the v1 error shape", () => {
    const message = "The engine could not start.\nCheck the local installation.";
    const diagnostics: string[] = [];
    const verdict = buildVerdict(
      { base: "a", head: "b", durationMs: 1, error: { code: "engine_failed", message } },
      (detail) => diagnostics.push(detail),
    );
    expect(diagnostics).toEqual([message]);
    expect(verdict.error).toEqual({
      code: "engine_failed",
      message: "Inspect the local engine logs, then rerun Sniff.",
    });
    expect(Verdict.parse(JSON.parse(JSON.stringify(verdict)))).toEqual(verdict);
  });

  it("masks common credential patterns in JSON diagnostics", () => {
    const diagnostic =
      'password="not-a-real-password"\nBearer sample-token-value\nhttps://user:password123@example.test';
    const verdict = buildVerdict({
      base: "a",
      head: "b",
      durationMs: 1,
      error: {
        code: "engine_failed",
        message: diagnostic,
      },
      weakening: [{ ...finding("warning"), detail: diagnostic }],
    });
    expect(verdict.weakening[0]?.detail).toBe(
      'password="[redacted]"\nBearer [redacted]\nhttps://user:[redacted]@example.test',
    );
    expect(verdict.error?.message).toBe("Inspect the local engine logs, then rerun Sniff.");
    expect(Verdict.parse(JSON.parse(JSON.stringify(verdict)))).toEqual(verdict);
  });

  it("bounds JSON diagnostics by Unicode code points including the truncation marker", () => {
    const make = (message: string) =>
      buildVerdict({
        base: "a",
        head: "b",
        durationMs: 1,
        error: { code: "engine_failed", message },
        weakening: [{ ...finding("warning"), detail: message }],
      }).weakening[0]?.detail ?? "";
    expect(make("🐕".repeat(2_000))).toBe("🐕".repeat(2_000));
    const truncated = make(`${"🐕".repeat(2_001)} password=secret-value`);
    expect(Array.from(truncated)).toHaveLength(2_000);
    expect(truncated).toMatch(/…\[truncated\]$/);
    expect(truncated).not.toContain("\uFFFD");
    expect(truncated).not.toContain("secret-value");
  });

  it("masks and bounds every free-text value in a JSON verdict", () => {
    const diagnostic = `password=example-secret-value ${"🐕".repeat(2_001)}`;
    const verdict = buildVerdict({
      base: "a",
      head: "b",
      durationMs: 1,
      error: { code: "engine_failed", message: diagnostic },
      weakening: [{ ...finding("warning"), detail: diagnostic }],
      skipped: [{ file: "test.py", lines: [1], reason: diagnostic }],
      mutants: [
        {
          file: "src/a.ts",
          line: 1,
          endLine: 1,
          status: "survived",
          mutator: "NumberLiteral",
          original: diagnostic,
          replacement: "0",
          tests: [diagnostic],
        },
      ],
    });
    const json = JSON.parse(JSON.stringify(verdict));
    expect(json.error.message).toBe("Inspect the local engine logs, then rerun Sniff.");
    const values = [
      json.weakening[0].detail,
      json.skipped[0].reason,
      json.mutants[0].original,
      json.mutants[0].tests[0],
    ];
    for (const value of values) {
      expect(value).toContain("password=[redacted]");
      expect(value).not.toContain("example-secret-value");
      expect(Array.from(value as string)).toHaveLength(2_000);
      expect(value).toMatch(/…\[truncated\]$/);
    }
    expect(Verdict.parse(json)).toEqual(verdict);
  });

  it("sanitizes additive nested string values at the JSON boundary", () => {
    const diagnostic = `Bearer sample-token-value ${"🐕".repeat(2_001)}`;
    const verdict = Object.assign(buildVerdict({ base: "a", head: "b", durationMs: 1 }), {
      future: { detail: diagnostic, nested: [null, 3, true, { note: diagnostic }] },
    });
    verdict.error = { code: "engine_failed", message: diagnostic };
    const json = JSON.parse(serializeVerdict(verdict, 2));
    expect(json.error.message).toBe("Inspect the local engine logs, then rerun Sniff.");
    for (const value of [json.future.detail, json.future.nested[3].note]) {
      expect(value).toContain("Bearer [redacted]");
      expect(value).not.toContain("sample-token-value");
      expect(Array.from(value as string)).toHaveLength(2_000);
      expect(value).toMatch(/…\[truncated\]$/);
    }
    expect(json.future.nested.slice(0, 3)).toEqual([null, 3, true]);
    expect(Verdict.parse(json)).toEqual({
      ...Verdict.parse(verdict),
      error: { code: "engine_failed", message: json.error.message },
    });
  });

  it.each([
    ["engine_missing", "Install the required engine, then rerun Sniff."],
    ["engine_failed", "Inspect the local engine logs, then rerun Sniff."],
    ["budget_exceeded", "Narrow the diff or raise --max-minutes, then rerun Sniff."],
    ["git", "Check the repository and refs, then rerun Sniff."],
  ] as const)("uses fixed %s guidance at both verdict boundaries", (code, message) => {
    const marker = "synthetic_unlabelled_environment_value";
    const verdict = buildVerdict({
      base: null,
      head: null,
      durationMs: 1,
      error: { code, message: marker },
    });
    expect(verdict.error).toEqual({ code, message });
    verdict.error = { code, message: marker };
    expect(JSON.parse(serializeVerdict(verdict)).error).toEqual({ code, message });
    expect(serializeVerdict(verdict)).not.toContain(marker);
  });
});

describe("schema/verdict.v1.json", () => {
  it("is the committed output of verdictJsonSchema()", () => {
    const committed = JSON.parse(
      readFileSync(new URL("../../../schema/verdict.v1.json", import.meta.url), "utf8"),
    );
    expect(committed).toEqual(verdictJsonSchema());
  });

  it("allows additive fields so v1 consumers keep validating", () => {
    expect(JSON.stringify(verdictJsonSchema())).not.toContain('"additionalProperties":false');
  });

  it("preserves old verdicts and old-valid arbitrary gateTamper values in both v1 schemas", () => {
    const oldSchema = JSON.parse(
      readFileSync(new URL("./fixtures/schema/verdict-v1.0.0.schema", import.meta.url), "utf8"),
    );
    const oldValid = new Ajv2020().compile(oldSchema);
    const newValid = new Ajv2020().compile(verdictJsonSchema());
    const verdict = JSON.parse(
      readFileSync(
        new URL("./fixtures/schema/verdict-v1.0.0.skipped.json", import.meta.url),
        "utf8",
      ),
    );
    for (const gateTamper of [null, false, 3, "third party", [1, "x"], { other: true }]) {
      const oldVerdict = { ...verdict, gateTamper };
      expect(oldValid(oldVerdict)).toBe(true);
      expect(newValid(oldVerdict)).toBe(true);
      expect(Verdict.parse(oldVerdict).gateTamper).toEqual(gateTamper);
      expect(GateTamperEvidence.safeParse(gateTamper).success).toBe(false);
    }
    expect(oldValid(verdict)).toBe(true);
    expect(newValid(verdict)).toBe(true);
    expect(Verdict.parse(verdict)).toEqual(verdict);
  });

  it("emits structured evidence without deriving status from untrusted evidence", () => {
    const evidence = {
      version: 1,
      anchor: "local",
      repository: null,
      pullRequest: null,
      baseSha: "base",
      headSha: "head",
      candidateSha: "head",
      policy: "enrolled",
      coverage: "incomplete",
      findings: [
        { kind: "violation", surface: "policy", path: ".sniff-policy.json", detail: "lower floor" },
      ],
    } as const;
    const parsed = GateTamperEvidence.parse(evidence);
    expect(OutputGateTamperEvidence.parse(evidence)).toEqual(parsed);
    const input = { base: "base", head: "head", durationMs: 1, gateTamper: parsed };
    const advisory = buildVerdict(input);
    const enforced = buildVerdict({
      ...input,
      failOnWeakening: false,
      mandatoryGateViolation: true,
    });
    const oldSchema = JSON.parse(
      readFileSync(new URL("./fixtures/schema/verdict-v1.0.0.schema", import.meta.url), "utf8"),
    );
    expect(new Ajv2020().compile(oldSchema)(enforced)).toBe(true);
    expect(advisory.status).toBe("skipped");
    expect(enforced.status).toBe("fail");
    expect(GateTamperEvidence.parse(Verdict.parse(enforced).gateTamper)).toEqual(evidence);
  });

  it("keeps existing renderers compatible with old and extended v1 verdicts", () => {
    const old = JSON.parse(
      readFileSync(
        new URL("./fixtures/schema/verdict-v1.0.0.skipped.json", import.meta.url),
        "utf8",
      ),
    );
    const extended = { ...old, gateTamper: { arbitrary: ["old-valid", 42] } };
    expect(renderText(Verdict.parse(extended))).toBe(renderText(Verdict.parse(old)));
    expect(renderMarkdown(Verdict.parse(extended))).toBe(renderMarkdown(Verdict.parse(old)));
  });
});
