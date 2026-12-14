import { ASSERTION_CONTRACT, buildVerdict, type WeakeningFinding } from "@sniffci/cli";
import { describe, expect, it } from "vitest";
import {
  type Deletion,
  type DeletionCheck,
  deletionId,
  deletionManifest,
  evaluateDeletions,
  MAX_MANIFEST_BYTES,
  waivableDeletions,
} from "../src/deletions.js";

const HEAD = "a".repeat(40);
const FILE = "test/flags.test.js";
const NAME = "rejects bad flag";
const test = (name: string) => ({
  file: FILE,
  name,
  status: "passed" as const,
  assertions: 1,
  line: 1,
});
const run = (names: string[], state: "ok" | "failed" | "unverified" = "ok") => ({
  tests: names.map(test),
  focused: [],
  state,
  reason: state === "ok" ? null : "reason",
});
const census = (base = run([NAME, "keeps good flag"]), head = run(["keeps good flag"])) => ({
  assertionContract: ASSERTION_CONTRACT,
  base,
  head,
});
const finding = (rule: WeakeningFinding["rule"], name: string | null = NAME): WeakeningFinding => ({
  rule,
  severity: "error",
  file: FILE,
  line: 3,
  test: name,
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
const tamper = (kind: "violation" | "advisory") => ({
  version: 1 as const,
  anchor: "local" as const,
  repository: null,
  pullRequest: null,
  baseSha: null,
  headSha: null,
  candidateSha: null,
  policy: "enrolled" as const,
  coverage: "incomplete" as const,
  findings: [{ kind, surface: "sniff" as const, path: "x", detail: "y" }],
});

describe("waivable test deletions", () => {
  it("routes a failure caused only by unambiguous deletions, with masked display titles", () => {
    const result = waivableDeletions(verdict());
    expect(result).toEqual([
      {
        id: deletionId("test_deleted", FILE, NAME),
        rule: "test_deleted",
        file: FILE,
        title: `${FILE} (dynamic test name)`,
      },
      {
        id: deletionId("test_file_deleted", FILE, null),
        rule: "test_file_deleted",
        file: FILE,
        title: "(whole file)",
      },
    ]);
    expect(JSON.stringify(result)).not.toContain(NAME);
  });

  it("derives stable IDs from rule, file and test, not the line", () => {
    expect(deletionId("test_deleted", "a.js", "x")).toBe(deletionId("test_deleted", "a.js", "x"));
    expect(deletionId("test_deleted", "a.js", "x")).not.toBe(
      deletionId("test_deleted", "a.js", "y"),
    );
    expect(deletionId("test_deleted", "a.js", null)).not.toBe(
      deletionId("test_file_deleted", "a.js", null),
    );
    expect(deletionId("test_deleted", "a.js", "x")).toMatch(/^[0-9a-f]{16}$/);
  });

  it.each([
    ["a passing verdict", { weakening: [] }],
    ["a kill-rate failure", { counts: { killed: 1, survived: 9, noCoverage: 0, excluded: 0 } }],
    [
      "another blocking rule",
      { weakening: [finding("test_deleted"), finding("assertions_removed")] },
    ],
    ["an assertion-removal sign-off block alone", { weakening: [finding("assertions_removed")] }],
    ["a skipped-test block alone", { weakening: [finding("test_skipped")] }],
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
    [
      "one of two same-titled base tests removed",
      {
        weakening: [finding("test_deleted", "same")],
        census: census(run(["same", "same"]), run(["same"])),
      },
    ],
    [
      "a deleted title still present at head",
      {
        weakening: [finding("test_deleted", "same")],
        census: census(run(["same"]), run(["same"])),
      },
    ],
    [
      "a deletion the census never observed",
      { weakening: [finding("test_deleted", "static only")] },
    ],
    ["an incomplete head census", { census: census(undefined, run([], "unverified")) }],
    ["a failed base census", { census: census(run([NAME], "failed"), run([])) }],
    ["no census", { census: undefined }],
    ["an engine error", { error: { code: "engine_failed" as const, message: "x" } }],
    ["a budget error", { error: { code: "budget_exceeded" as const, message: "x" } }],
    ["a gate-tamper violation", { gateTamper: tamper("violation") }],
    [
      "too many deletions",
      {
        weakening: Array.from({ length: 101 }, (_, i) => finding("test_deleted", `t${i}`)),
        census: census(run(Array.from({ length: 101 }, (_, i) => `t${i}`)), run([])),
      },
    ],
  ])("keeps %s in Sniff analysis", (_name, overrides) => {
    expect(waivableDeletions(verdict(overrides))).toBeNull();
  });

  it("accepts a kill rate at the threshold and advisory-only tamper evidence", () => {
    const result = waivableDeletions(
      verdict({
        counts: { killed: 8, survived: 2, noCoverage: 0, excluded: 0 },
        gateTamper: tamper("advisory"),
      }),
    );
    expect(result).toHaveLength(2);
  });
});

describe("deletion evidence and deletion checks", () => {
  const routed = waivableDeletions(verdict()) ?? [];
  const first = routed[0] as Deletion;
  const valid = deletionManifest(HEAD, routed);
  const both = (result: string, count: string, manifest: string, head = HEAD) =>
    (["evidence", "deletions"] as DeletionCheck[]).map(
      (check) => evaluateDeletions(check, result, count, manifest, head).pass,
    );

  it("keeps evidence green and only the bypassable check red for valid deletions", () => {
    expect(both("success", "2", valid)).toEqual([true, false]);
    const { summary } = evaluateDeletions("deletions", "success", "2", valid, HEAD);
    for (const item of routed) expect(summary).toContain(item.id);
    expect(summary).toContain("accept exactly these 2 deletions at head `aaaaaaa`");
    expect(summary).not.toContain(NAME);
  });

  it("passes both checks with a complete empty manifest", () => {
    expect(both("success", "0", deletionManifest(HEAD, []))).toEqual([true, true]);
  });

  it.each([
    ["a failed analysis", "failure", "0", deletionManifest(HEAD, [])],
    ["a cancelled analysis", "cancelled", "0", deletionManifest(HEAD, [])],
    ["a skipped analysis", "skipped", "0", deletionManifest(HEAD, [])],
    ["missing outputs", "success", "", ""],
    ["a count mismatch", "success", "0", valid],
    ["a manifest for another head", "success", "2", deletionManifest("b".repeat(40), routed)],
    [
      "an unknown rule",
      "success",
      "1",
      deletionManifest(HEAD, [{ ...first, rule: "assertions_removed" }]),
    ],
    ["a malformed ID", "success", "1", deletionManifest(HEAD, [{ ...first, id: "zz" }])],
    ["duplicate IDs", "success", "2", deletionManifest(HEAD, [first, first])],
    [
      "an extra field",
      "success",
      "1",
      deletionManifest(HEAD, [{ ...first, test: NAME } as Deletion]),
    ],
    [
      "an oversized manifest",
      "success",
      "0",
      `${deletionManifest(HEAD, [])}${" ".repeat(MAX_MANIFEST_BYTES)}`,
    ],
    ["invalid JSON", "success", "0", "{"],
  ])("fails the non-bypassable evidence check on %s", (_name, result, count, manifest) => {
    expect(both(result, count, manifest as string)).toEqual([false, false]);
    expect(
      evaluateDeletions("deletions", result, count, manifest as string, HEAD).summary,
    ).toContain("not a deletion to accept");
  });

  it("fails both checks outside a pull request", () => {
    expect(both("success", "0", deletionManifest(HEAD, []), "")).toEqual([false, false]);
  });

  it("escapes PR-controlled text in the summary", () => {
    const hostile = { ...first, file: "<img src=x>", title: "@admin [link](http://x)" };
    const { summary } = evaluateDeletions(
      "deletions",
      "success",
      "1",
      deletionManifest(HEAD, [hostile]),
      HEAD,
    );
    expect(summary).not.toContain("<img");
    expect(summary).not.toContain("@admin");
    expect(summary).not.toContain("](http");
  });
});
