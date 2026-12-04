import { ASSERTION_CONTRACT, buildVerdict, type WeakeningFinding } from "@sniffci/cli";
import { describe, expect, it } from "vitest";
import { deletionId, evaluateDeletionGate, waivableDeletions } from "../src/deletions.js";

const HEAD = "a".repeat(40);
const run = (state: "ok" | "failed" | "unverified" = "ok") => ({
  tests: [],
  focused: [],
  state,
  reason: state === "ok" ? null : "reason",
});
const census = (base = run(), head = run()) => ({
  assertionContract: ASSERTION_CONTRACT,
  base,
  head,
});
const finding = (
  rule: WeakeningFinding["rule"],
  test: string | null = "rejects bad flag",
): WeakeningFinding => ({
  rule,
  severity: "error",
  file: "test/flags.test.js",
  line: 3,
  test,
  detail: "removed",
});
const verdict = (overrides: Partial<Parameters<typeof buildVerdict>[0]> = {}) =>
  buildVerdict({
    base: HEAD,
    head: HEAD,
    weakening: [finding("test_deleted"), finding("test_file_deleted", null)],
    census: census(),
    durationMs: 1,
    ...overrides,
  });

describe("waivable test deletions", () => {
  it("routes a failure caused only by unambiguous deletions", () => {
    const result = waivableDeletions(verdict());
    expect(result).toEqual([
      {
        id: deletionId("test_deleted", "test/flags.test.js", "rejects bad flag"),
        rule: "test_deleted",
        file: "test/flags.test.js",
        test: "rejects bad flag",
      },
      {
        id: deletionId("test_file_deleted", "test/flags.test.js", null),
        rule: "test_file_deleted",
        file: "test/flags.test.js",
        test: null,
      },
    ]);
    expect(result?.[0]?.id).toMatch(/^[0-9a-f]{16}$/);
  });

  it("derives stable IDs from rule, file and test, not the line", () => {
    expect(deletionId("test_deleted", "a.js", "x")).toBe(deletionId("test_deleted", "a.js", "x"));
    expect(deletionId("test_deleted", "a.js", "x")).not.toBe(
      deletionId("test_deleted", "a.js", "y"),
    );
    expect(deletionId("test_deleted", "a.js", null)).not.toBe(
      deletionId("test_file_deleted", "a.js", null),
    );
  });

  it.each([
    ["a passing verdict", { weakening: [] }],
    ["a kill-rate failure", { counts: { killed: 1, survived: 9, noCoverage: 0, excluded: 0 } }],
    [
      "another blocking rule",
      { weakening: [finding("test_deleted"), finding("assertions_removed")] },
    ],
    [
      "an unverified census finding",
      {
        weakening: [
          finding("test_deleted"),
          { ...finding("census_unverified"), severity: "warning" as const },
        ],
      },
    ],
    ["a test_deleted finding without a test", { weakening: [finding("test_deleted", null)] }],
    [
      "duplicate IDs",
      { weakening: [finding("test_deleted"), { ...finding("test_deleted"), line: 9 }] },
    ],
    ["an incomplete head census", { census: census(run(), run("unverified")) }],
    ["a failed base census", { census: census(run("failed"), run()) }],
    ["no census", { census: undefined }],
    ["an engine error", { error: { code: "engine_failed" as const, message: "x" } }],
    ["a budget error", { error: { code: "budget_exceeded" as const, message: "x" } }],
    [
      "a gate-tamper violation",
      {
        gateTamper: {
          version: 1 as const,
          anchor: "local" as const,
          repository: null,
          pullRequest: null,
          baseSha: null,
          headSha: null,
          candidateSha: null,
          policy: "enrolled" as const,
          coverage: "incomplete" as const,
          findings: [
            { kind: "violation" as const, surface: "sniff" as const, path: "x", detail: "y" },
          ],
        },
      },
    ],
    [
      "too many deletions",
      { weakening: Array.from({ length: 101 }, (_, i) => finding("test_deleted", `t${i}`)) },
    ],
  ])("keeps %s in Sniff analysis", (_name, overrides) => {
    expect(waivableDeletions(verdict(overrides))).toBeNull();
  });

  it("accepts a kill rate at the threshold and advisory-only tamper evidence", () => {
    const advisory = {
      version: 1 as const,
      anchor: "local" as const,
      repository: null,
      pullRequest: null,
      baseSha: null,
      headSha: null,
      candidateSha: null,
      policy: "not_enrolled" as const,
      coverage: "incomplete" as const,
      findings: [
        { kind: "advisory" as const, surface: "workflow" as const, path: "x", detail: "y" },
      ],
    };
    const result = waivableDeletions(
      verdict({
        counts: { killed: 8, survived: 2, noCoverage: 0, excluded: 0 },
        gateTamper: advisory,
      }),
    );
    expect(result).toHaveLength(2);
  });
});

describe("Sniff test deletions gate", () => {
  const payload = (findings: unknown[], head = HEAD) =>
    JSON.stringify({ version: 1, head, findings });
  const routed = waivableDeletions(verdict()) ?? [];

  it("passes only with a successful analysis and no deletions", () => {
    const result = evaluateDeletionGate("success", "0", payload([]));
    expect(result.pass).toBe(true);
    expect(result.summary).toContain("aaaaaaa");
  });

  it("fails and lists each routed deletion with its head", () => {
    const result = evaluateDeletionGate("success", "2", payload(routed));
    expect(result.pass).toBe(false);
    for (const item of routed) expect(result.summary).toContain(item.id);
    expect(result.summary).toContain("accept exactly these 2 deletions at head `aaaaaaa`");
    expect(result.summary).toContain("(whole file)");
  });

  it("escapes PR-controlled names in the summary", () => {
    const hostile = { ...routed[0], test: "<img src=x> @admin [link](http://x)" };
    const { summary } = evaluateDeletionGate("success", "1", payload([hostile]));
    expect(summary).not.toContain("<img");
    expect(summary).not.toContain("@admin");
    expect(summary).not.toContain("](http");
  });

  it.each(["failure", "cancelled", "skipped", ""])(
    "fails when the analysis job result is %j",
    (result) => {
      expect(evaluateDeletionGate(result, "0", payload([])).pass).toBe(false);
    },
  );

  it.each([
    ["missing outputs", "", ""],
    ["a count mismatch", "0", payload(routed)],
    ["an invalid head", "0", payload([], "main")],
    ["an unknown rule", "1", payload([{ ...routed[0], rule: "assertions_removed" }])],
    ["a malformed ID", "1", payload([{ ...routed[0], id: "zz" }])],
    ["duplicate IDs", "2", payload([routed[0], routed[0]])],
    ["invalid JSON", "0", "{"],
  ])("fails closed on %s", (_name, count, json) => {
    expect(evaluateDeletionGate("success", count, json).pass).toBe(false);
  });
});
