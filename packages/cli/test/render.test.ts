import { describe, expect, it } from "vitest";
import { findings, skippedEntries, survivors } from "../src/presentation.js";
import { MAX_PROMPT_BYTES, renderFixPrompt } from "../src/prompt.js";
import { MAX_MARKDOWN_BYTES, renderMarkdown, renderText } from "../src/render.js";
import { buildVerdict, type Mutant, type Verdict, type WeakeningFinding } from "../src/verdict.js";

const mutant: Mutant = {
  file: "src/pricing.ts",
  line: 42,
  endLine: 42,
  mutator: "EqualityOperator",
  original: "<",
  replacement: "<=",
  status: "survived",
  tests: ["pricing.test.ts > boundary"],
};

const error: WeakeningFinding = {
  rule: "assertions_removed",
  severity: "error",
  file: "tests/pricing.test.ts",
  line: 7,
  test: "price boundary",
  detail: "assertions fell from 3 to 1",
};

const warning = {
  ...error,
  rule: "census_unverified",
  severity: "warning",
  detail: "base suite could not be verified",
} as unknown as WeakeningFinding;

function example(): Verdict {
  return {
    ...buildVerdict({
      base: "a",
      head: "b",
      durationMs: 25,
      counts: { killed: 3, survived: 1, noCoverage: 1, excluded: 0 },
      mutants: [mutant, { ...mutant, file: "src/cart.py", status: "no_coverage", tests: [] }],
      weakening: [warning, error],
      skipped: [{ file: "src/config.py", lines: [1], reason: "outside_function" }],
    }),
    census: { base: { tests: 7 }, head: { tests: 6 }, note: "verify registration" },
  } as unknown as Verdict;
}

describe("verdict presentation", () => {
  it("matches golden output for a mixed verdict", async () => {
    const verdict = example();
    await expect(renderFixPrompt(verdict)).toMatchFileSnapshot("./golden/mixed.prompt.txt");
    await expect(renderText(verdict)).toMatchFileSnapshot("./golden/mixed.text.txt");
    await expect(renderMarkdown(verdict)).toMatchFileSnapshot("./golden/mixed.markdown.txt");
  });

  it("orders findings deterministically and keeps warnings separate from errors", () => {
    const verdict = example();
    verdict.skipped.push({ file: "src/another.py", lines: [3], reason: "no_mutants" });
    const reversed = {
      ...verdict,
      mutants: [...verdict.mutants].reverse(),
      weakening: [...verdict.weakening].reverse(),
      skipped: [...verdict.skipped].reverse(),
    };
    const prompt = renderFixPrompt(verdict);
    expect(renderFixPrompt(reversed)).toBe(prompt);
    expect(renderText(reversed)).toBe(renderText(verdict));
    expect(renderMarkdown(reversed)).toBe(renderMarkdown(verdict));
    expect(prompt).toContain("src/pricing.ts:42 (EqualityOperator; survived)");
    expect(prompt).toContain('Original: "<"');
    expect(prompt).toContain('Mutated: "<="');
    expect(prompt).toContain("restore the test or justify");
    expect(prompt.indexOf("assertions_removed")).toBeLessThan(prompt.indexOf("Verify warnings"));
    expect(prompt.indexOf("census_unverified")).toBeGreaterThan(prompt.indexOf("Verify warnings"));
    expect(prompt).not.toContain("census:");
    expect(renderText(verdict)).toContain("No coverage: 1");
    expect(renderMarkdown(verdict)).toContain("| Kill rate | 60.0% |");
    expect(renderMarkdown(verdict)).toContain("<summary>Fix prompt</summary>");
    expect(renderMarkdown(verdict)).toContain("### src/pricing.ts");
  });

  it("orders tied entries deterministically without rendering additive evidence", () => {
    const verdict = example();
    verdict.mutants = ["bravo", "alpha"].map((evidence) => ({ ...mutant, evidence }));
    verdict.weakening = ["bravo", "alpha"].map((evidence) => ({ ...error, evidence }));
    verdict.skipped = ["bravo", "alpha"].map((evidence) => ({
      file: "src/config.py",
      lines: [1],
      reason: "outside_function",
      evidence,
    }));
    const reversed = {
      ...verdict,
      mutants: [...verdict.mutants].reverse(),
      weakening: [...verdict.weakening].reverse(),
      skipped: [...verdict.skipped].reverse(),
    };
    for (const render of [renderFixPrompt, renderText, renderMarkdown]) {
      const output = render(verdict);
      expect(render(reversed)).toBe(output);
      expect(output).not.toContain("evidence:");
    }
    expect(
      survivors(verdict).map((item) => (item as Mutant & { evidence: string }).evidence),
    ).toEqual(["alpha", "bravo"]);
    expect(
      findings(verdict).map((item) => (item as WeakeningFinding & { evidence: string }).evidence),
    ).toEqual(["alpha", "bravo"]);
    expect(
      skippedEntries(verdict).map(
        (item) => (item as Verdict["skipped"][number] & { evidence: string }).evidence,
      ),
    ).toEqual(["alpha", "bravo"]);
  });

  it("orders optional columns before the rule, mutator, and evidence", () => {
    const verdict = example();
    const mutants = [
      { ...mutant, column: 2, mutator: "A" },
      { ...mutant, column: 1, mutator: "Z" },
    ];
    const weakening = [
      { ...error, column: 2, rule: "assertion_loosened" },
      { ...error, column: 1, rule: "test_skipped" },
    ] satisfies (WeakeningFinding & { column: number })[];
    const skipped = [
      { file: "a", lines: [1], reason: "a", column: 2 },
      { file: "a", lines: [1], reason: "z", column: 1 },
    ];
    verdict.mutants = mutants;
    verdict.weakening = weakening;
    verdict.skipped = skipped;
    expect(survivors(verdict).map((item) => (item as Mutant & { column: number }).column)).toEqual([
      1, 2,
    ]);
    expect(
      findings(verdict).map((item) => (item as WeakeningFinding & { column: number }).column),
    ).toEqual([1, 2]);
    expect(
      skippedEntries(verdict).map(
        (item) => (item as Verdict["skipped"][number] & { column: number }).column,
      ),
    ).toEqual([1, 2]);
  });

  it("lists new warning rules by severity, not by a hard-coded rule list", () => {
    const verdict = example();
    verdict.weakening = ["weakening_unverified", "test_parse_failed", "census_unverified"].map(
      (rule) => ({ ...warning, rule }) as WeakeningFinding,
    );
    for (const output of [renderFixPrompt(verdict), renderText(verdict), renderMarkdown(verdict)]) {
      for (const finding of verdict.weakening)
        expect(output).toContain(
          finding.rule.replaceAll("_", output.startsWith("#") ? "\\_" : "_"),
        );
    }
  });

  it("keeps additive fields in JSON and out of every human-readable format", () => {
    const verdict = example();
    const marker = "unknown-runtime-value-71c2";
    (verdict as unknown as { census: unknown }).census = {
      base: { state: "unverified", reason: "suite could not run", tests: [] },
      head: { state: "ok", reason: null, tests: [] },
    };
    verdict.score = { ...verdict.score, censusCount: 7 } as Verdict["score"];
    verdict.tool = { ...verdict.tool, extra: marker } as Verdict["tool"];
    verdict.mutants[0] = { ...mutant, extra: marker } as Mutant;
    verdict.weakening[0] = {
      ...warning,
      observed: { base: 3, head: 1 },
      extra: marker,
    } as WeakeningFinding;
    verdict.skipped[0] = { ...verdict.skipped[0], extra: marker } as Verdict["skipped"][number];
    verdict.error = {
      code: "engine_failed",
      message: "ordinary",
      extra: marker,
    } as Verdict["error"];
    for (const output of [renderFixPrompt(verdict), renderText(verdict), renderMarkdown(verdict)]) {
      expect(output).not.toContain('state: "unverified"');
      expect(output).not.toContain("censusCount");
      expect(output).not.toContain("observed:");
      expect(output).not.toContain(marker);
    }
    expect(JSON.stringify(verdict)).toContain('"censusCount":7');
    expect(JSON.stringify(verdict)).toContain('"observed":');
    expect(JSON.stringify(verdict)).toContain(marker);
  });

  it("does not inject environment values and masks credential-shaped verdict data", () => {
    const previous = process.env.SNIFF_TEST_SECRET;
    process.env.SNIFF_TEST_SECRET = "private-fixture-value-4821";
    try {
      const verdict = example();
      verdict.mutants[0] = {
        ...mutant,
        original: 'const password = "hunter2-example"',
        replacement: "0",
      };
      verdict.weakening[0] = { ...warning, detail: "Bearer abcdefghijklmnopqrstuvwxyz" };
      (verdict as unknown as { census: unknown }).census = {
        apiKey: "short-secret",
        detail: "ordinary detail",
      };
      for (const output of [
        renderFixPrompt(verdict),
        renderText(verdict),
        renderMarkdown(verdict),
      ]) {
        expect(output).not.toContain("private-fixture-value-4821");
        expect(output).not.toContain("hunter2-example");
        expect(output).not.toContain("abcdefghijklmnopqrstuvwxyz");
        expect(output).not.toContain("short-secret");
        expect(output).toContain("redacted");
      }
    } finally {
      if (previous === undefined) delete process.env.SNIFF_TEST_SECRET;
      else process.env.SNIFF_TEST_SECRET = previous;
    }
  });

  it("does not copy runtime output from error diagnostics", () => {
    const sentinel = "unclassified-runtime-output-9c7d";
    const verdict = buildVerdict({
      base: "a",
      head: "b",
      durationMs: 1,
      error: { code: "engine_failed", message: `test stdout: ${sentinel}` },
    });
    for (const output of [renderFixPrompt(verdict), renderText(verdict), renderMarkdown(verdict)]) {
      expect(output).not.toContain(sentinel);
      expect(output).toContain(
        "engine_failed".replaceAll("_", output.startsWith("#") ? "\\_" : "_"),
      );
      expect(output).toContain("Inspect the local engine logs");
    }
  });

  it("does not render unverified test names from weakening findings", () => {
    const verdict = example();
    const runtimeName = "unclassified-finding-name-71c2";
    verdict.weakening = [{ ...error, test: runtimeName }];
    for (const output of [renderFixPrompt(verdict), renderText(verdict), renderMarkdown(verdict)]) {
      expect(output).not.toContain(runtimeName);
      expect(output).toContain("tests/pricing.test.ts (dynamic test name)");
    }
  });

  it("does not copy runtime diagnostics from unverified census warnings", () => {
    const verdict = example();
    const runtimeOutput = "unclassified-census-output-71c2";
    verdict.weakening = [{ ...warning, detail: runtimeOutput }];
    for (const output of [renderFixPrompt(verdict), renderText(verdict), renderMarkdown(verdict)]) {
      expect(output).not.toContain(runtimeOutput);
      expect(output).toContain("Verification was incomplete");
    }
  });

  it("depends on the verdict rather than the process environment", () => {
    const previous = process.env.SNIFF_TEST_SECRET;
    try {
      const verdict = example();
      const before = [renderFixPrompt(verdict), renderText(verdict), renderMarkdown(verdict)];
      process.env.SNIFF_TEST_SECRET = "src/pricing.ts";
      expect([renderFixPrompt(verdict), renderText(verdict), renderMarkdown(verdict)]).toEqual(
        before,
      );
    } finally {
      if (previous === undefined) delete process.env.SNIFF_TEST_SECRET;
      else process.env.SNIFF_TEST_SECRET = previous;
    }
  });

  it("caps counts and UTF-8 output without splitting Unicode, retaining all prompt sections", () => {
    const verdict = example();
    verdict.mutants = Array.from({ length: 200 }, (_, line) => ({
      ...mutant,
      line: line + 1,
      original: "🐕".repeat(500),
      replacement: "🐕".repeat(500),
    }));
    const prompt = renderFixPrompt(verdict);
    const markdown = renderMarkdown(verdict);
    expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(MAX_PROMPT_BYTES);
    expect(prompt).toContain("180 more mutants omitted");
    expect(prompt).toContain("Weakening errors");
    expect(prompt).toContain("Verify warnings");
    expect(prompt).toContain("truncated");
    expect(Buffer.byteLength(markdown)).toBeLessThanOrEqual(MAX_MARKDOWN_BYTES);
    expect(markdown).toContain("Summary truncated");
    expect(markdown).not.toContain("\uFFFD");
  });

  it("escapes dynamic Markdown and terminal control characters", () => {
    const verdict = example();
    verdict.weakening = [{ ...error, detail: "<script>bad</script>\u001b[2J" }];
    const markdown = renderMarkdown(verdict);
    expect(markdown).not.toContain("<script>");
    expect(markdown).toContain("&lt;script&gt;");
    expect(markdown).not.toContain("\u001b");
    expect(renderText(verdict)).not.toContain("\u001b");
  });
});
