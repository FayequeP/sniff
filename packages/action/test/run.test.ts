import { ASSERTION_CONTRACT, buildVerdict, type Mutant } from "@sniffci/cli";
import { describe, expect, it, vi } from "vitest";
import { createRepo } from "../../cli/test/helpers/repo.js";
import { annotations, checkText, conclusion, updateCheck } from "../src/run.js";

function mutant(line: number): Mutant {
  return {
    file: "src/example.ts",
    line,
    endLine: line,
    status: "survived",
    mutator: "EqualityOperator",
    original: "a < b",
    replacement: "a <= b",
    tests: [],
  };
}

describe("Action result presentation", () => {
  it.each([
    ["pass", "gate", "success"],
    ["skipped", "gate", "neutral"],
    ["fail", "gate", "failure"],
    ["fail", "advisory", "neutral"],
    ["error", "advisory", "failure"],
    ["budget_exceeded", "advisory", "failure"],
  ] as const)("maps %s in %s mode to %s", (status, mode, expected) => {
    expect(conclusion(status, mode)).toBe(expected);
  });

  it("annotates existing head lines and sends 120 results in three updates", async () => {
    const repo = createRepo();
    try {
      repo.write(
        "src/example.ts",
        Array.from({ length: 120 }, (_, i) => `line ${i + 1}`).join("\n"),
      );
      const head = repo.commit("head");
      const verdict = buildVerdict({
        base: head,
        head,
        counts: { killed: 0, survived: 120, noCoverage: 0, excluded: 0 },
        mutants: Array.from({ length: 120 }, (_, i) => mutant(i + 1)),
        durationMs: 1,
      });
      const report = annotations(verdict, repo.dir, head);
      expect(report.omitted).toBe(0);
      expect(report.items.map((item) => item.start_line)).toEqual(
        Array.from({ length: 120 }, (_, i) => i + 1),
      );
      const update = vi.fn().mockResolvedValue({});
      const client = { rest: { checks: { update } } } as unknown as Parameters<
        typeof updateCheck
      >[0];
      await updateCheck(client, { owner: "owner", repo: "repo" }, 42, verdict, "gate", report);
      expect(update).toHaveBeenCalledTimes(3);
      expect(update.mock.calls.map(([call]) => call.output.annotations.length)).toEqual([
        50, 50, 20,
      ]);
      expect(update.mock.calls.map(([call]) => call.status)).toEqual([
        "in_progress",
        "in_progress",
        "completed",
      ]);
      expect(update.mock.calls[2]?.[0]).toMatchObject({ conclusion: "failure", check_run_id: 42 });
    } finally {
      repo.cleanup();
    }
  });

  it("omits directory and missing paths without removing findings from the summary", async () => {
    const repo = createRepo();
    try {
      repo.write("src/a.ts", "export const value = 1;\n");
      const head = repo.commit("head");
      const verdict = buildVerdict({
        base: head,
        head,
        mutants: [
          { ...mutant(1), file: "src" },
          { ...mutant(1), file: "src/a.ts" },
          { ...mutant(1), file: "missing.ts" },
        ],
        durationMs: 1,
      });
      const report = annotations(verdict, repo.dir, head);
      expect(report.items.map(({ path }) => path)).toEqual(["src/a.ts"]);
      expect(report.omitted).toBe(2);
      const update = vi.fn().mockResolvedValue({});
      const client = { rest: { checks: { update } } } as unknown as Parameters<
        typeof updateCheck
      >[0];
      await updateCheck(client, { owner: "owner", repo: "repo" }, 7, verdict, "gate", report);
      const body = update.mock.calls[0]?.[0] as { output: { summary: string; text: string } };
      expect(body.output.summary).toContain("### src\n");
      expect(body.output.summary).toContain("### missing.ts\n");
      expect(body.output.text).toContain('"file":"src"');
    } finally {
      repo.cleanup();
    }
  });

  it("omits deleted, invalid, masked and out-of-bounds locations, and caps annotations at 200", () => {
    const repo = createRepo();
    try {
      repo.write("src/example.ts", `${"line\n".repeat(201)}`);
      const head = repo.commit("head");
      const verdict = buildVerdict({
        base: head,
        head,
        mutants: [
          ...Array.from({ length: 201 }, (_, i) => mutant(i + 1)),
          { ...mutant(1), file: "../outside" },
          { ...mutant(1), file: "missing.ts" },
          { ...mutant(1), file: "[redacted]" },
          mutant(202),
        ],
        weakening: [
          {
            rule: "test_deleted",
            severity: "error",
            file: "src/example.ts",
            line: 1,
            test: null,
            detail: "deleted",
          },
          {
            rule: "test_file_deleted",
            severity: "error",
            file: "gone.ts",
            line: 1,
            test: null,
            detail: "deleted",
          },
        ],
        durationMs: 1,
      });
      const report = annotations(verdict, repo.dir, head);
      expect(report.items).toHaveLength(200);
      expect(report.omitted).toBe(7);
      expect(report.items.at(-1)?.start_line).toBe(200);
    } finally {
      repo.cleanup();
    }
  });

  it("keeps check JSON valid, bounded, masked and marked when truncated", () => {
    const verdict = buildVerdict({
      base: null,
      head: null,
      mutants: Array.from({ length: 150 }, (_, i) => ({
        ...mutant(i + 1),
        original: `ghp_123456789012345678901234567890123456 ${"🐕`".repeat(400)}`,
      })),
      durationMs: 1,
    });
    const text = checkText(verdict);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(65_535);
    expect(text).not.toContain("ghp_123456789012345678901234567890123456");
    const json = text.match(/^<!-- sniff-verdict:v1 -->\n```json\n([\s\S]*)\n```$/)?.[1];
    expect(json).toBeDefined();
    const data = JSON.parse(json ?? "") as { truncated: boolean; mutants: Mutant[] };
    expect(data.truncated).toBe(true);
    expect(data.mutants.length).toBeLessThan(150);
  });

  it("omits an oversized census before removing actionable findings", async () => {
    const tests = Array.from({ length: 400 }, (_, index) => ({
      file: "tests/parameterized.test.ts",
      name: `parameterized test number ${index}`,
      identity: JSON.stringify(["parameterized", String(index)]),
      runner: "vitest" as const,
      status: "passed" as const,
      assertions: 2,
      line: index + 1,
    }));
    const census = {
      assertionContract: ASSERTION_CONTRACT,
      base: { tests, focused: [], state: "ok" as const, reason: null },
      head: { tests, focused: [], state: "ok" as const, reason: null },
    };
    const finding = {
      rule: "test_deleted" as const,
      severity: "error" as const,
      file: "tests/parameterized.test.ts",
      line: 1,
      test: "removed case",
      detail: "The test was deleted.",
    };
    const verdict = buildVerdict({
      base: null,
      head: null,
      census,
      weakening: [finding],
      durationMs: 1,
    });
    const text = checkText(verdict);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(65_535);
    const json = text.match(/^<!-- sniff-verdict:v1 -->\n```json\n([\s\S]*)\n```$/)?.[1];
    expect(json).toBeDefined();
    expect(JSON.parse(json ?? "")).toMatchObject({
      status: "fail",
      truncated: true,
      weakening: [finding],
    });
    expect(JSON.parse(json ?? "").census).toBeUndefined();
    expect(verdict.census?.base.tests).toHaveLength(400);
    const update = vi.fn().mockResolvedValue({});
    const client = { rest: { checks: { update } } } as unknown as Parameters<typeof updateCheck>[0];
    await updateCheck(client, { owner: "owner", repo: "repo" }, 9, verdict, "gate", {
      items: [],
      omitted: 0,
    });
    expect(update.mock.calls[0]?.[0].output.text).toBe(text);

    const findings = Array.from({ length: 200 }, (_, index) => ({
      ...finding,
      test: `removed case ${index}`,
      detail: `The selected parameterized test was deleted; case ${index}.`,
    }));
    const competing = buildVerdict({
      base: null,
      head: null,
      census: {
        ...census,
        base: { ...census.base, tests: tests.slice(0, 100) },
        head: { ...census.head, tests: tests.slice(0, 100) },
      },
      weakening: findings,
      durationMs: 1,
    });
    expect(Buffer.byteLength(JSON.stringify(competing))).toBeGreaterThan(65_535);
    const competingText = checkText(competing);
    expect(Buffer.byteLength(competingText)).toBeLessThanOrEqual(65_535);
    const competingJson = competingText.match(
      /^<!-- sniff-verdict:v1 -->\n```json\n([\s\S]*)\n```$/,
    )?.[1];
    expect(JSON.parse(competingJson ?? "")).toMatchObject({
      status: "fail",
      truncated: true,
      weakening: findings,
    });
    expect(JSON.parse(competingJson ?? "").census).toBeUndefined();

    const small = buildVerdict({
      base: null,
      head: null,
      census: {
        ...census,
        base: { ...census.base, tests: tests.slice(0, 1) },
        head: { ...census.head, tests: tests.slice(0, 1) },
      },
      weakening: [finding],
      durationMs: 1,
    });
    const smallJson = checkText(small).match(
      /^<!-- sniff-verdict:v1 -->\n```json\n([\s\S]*)\n```$/,
    )?.[1];
    expect(JSON.parse(smallJson ?? "")).toEqual(small);
  });

  it("completes a check without annotations in one update", async () => {
    const verdict = buildVerdict({ base: null, head: null, durationMs: 1 });
    const update = vi.fn().mockResolvedValue({});
    const client = { rest: { checks: { update } } } as unknown as Parameters<typeof updateCheck>[0];
    await updateCheck(client, { owner: "owner", repo: "repo" }, 7, verdict, "gate", {
      items: [],
      omitted: 0,
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]?.[0]).toMatchObject({ conclusion: "neutral", status: "completed" });
  });
});

describe("separate deletion routing", () => {
  it("completes the analysis check as success without changing the verdict text", async () => {
    const verdict = buildVerdict({
      base: "a".repeat(40),
      head: "a".repeat(40),
      weakening: [
        { rule: "test_deleted", severity: "error", file: "t.js", line: 1, test: "x", detail: "d" },
      ],
      durationMs: 1,
    });
    const update = vi.fn().mockResolvedValue({});
    const client = { rest: { checks: { update } } } as unknown as Parameters<typeof updateCheck>[0];
    const report = { items: [], omitted: 0 };
    await updateCheck(
      client,
      { owner: "o", repo: "r" },
      1,
      verdict,
      "gate",
      report,
      "pass",
      "_routed_\n\n",
    );
    await updateCheck(client, { owner: "o", repo: "r" }, 1, verdict, "gate", report);
    const [separate, inline] = update.mock.calls.map(([call]) => call);
    expect(verdict.status).toBe("fail");
    expect(separate.conclusion).toBe("success");
    expect(inline.conclusion).toBe("failure");
    expect(separate.output.text).toBe(inline.output.text);
    expect(separate.output.text).toBe(checkText(verdict));
    expect(separate.output.summary.startsWith("_routed_")).toBe(true);
  });
});
