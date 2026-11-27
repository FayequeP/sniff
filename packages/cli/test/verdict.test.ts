import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildVerdict,
  computeScore,
  decideStatus,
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
    const verdict = buildVerdict({
      base: "a",
      head: "b",
      durationMs: 1,
      error: { code: "engine_failed", message },
    });
    expect(verdict.error).toEqual({ code: "engine_failed", message });
    expect(Verdict.parse(JSON.parse(JSON.stringify(verdict)))).toEqual(verdict);
  });

  it("masks common credential patterns in JSON diagnostics", () => {
    const verdict = buildVerdict({
      base: "a",
      head: "b",
      durationMs: 1,
      error: {
        code: "engine_failed",
        message:
          'password="not-a-real-password"\nBearer sample-token-value\nhttps://user:password123@example.test',
      },
    });
    expect(verdict.error?.message).toBe(
      'password="[redacted]"\nBearer [redacted]\nhttps://user:[redacted]@example.test',
    );
    expect(Verdict.parse(JSON.parse(JSON.stringify(verdict)))).toEqual(verdict);
  });

  it("bounds JSON diagnostics by Unicode code points including the truncation marker", () => {
    const make = (message: string) =>
      buildVerdict({
        base: "a",
        head: "b",
        durationMs: 1,
        error: { code: "engine_failed", message },
      }).error?.message ?? "";
    expect(make("🐕".repeat(2_000))).toBe("🐕".repeat(2_000));
    const truncated = make(`${"🐕".repeat(2_001)} password=secret-value`);
    expect(Array.from(truncated)).toHaveLength(2_000);
    expect(truncated).toMatch(/…\[truncated\]$/);
    expect(truncated).not.toContain("\uFFFD");
    expect(truncated).not.toContain("secret-value");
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
});
