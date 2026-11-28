import { describe, expect, it, vi } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import type { CensusCase, CensusRun } from "../src/census/types.js";
import { git } from "../src/diff.js";
import { renderFixPrompt } from "../src/prompt.js";
import { renderMarkdown, renderText } from "../src/render.js";
import { displayFindingTest, rememberSourceTitles } from "../src/source-titles.js";
import {
  ASSERTION_CONTRACT,
  buildVerdict,
  Census,
  serializeVerdict,
  type Verdict,
  verdictJsonSchema,
  type WeakeningFinding,
} from "../src/verdict.js";

vi.mock("../src/diff.js", () => ({ git: vi.fn() }));

const file = "tests/census.test.js";

function testCase(name: string, segments: string[], assertions: number | null = 1): CensusCase {
  return {
    file,
    name,
    identity: JSON.stringify(segments),
    runner: "jest",
    status: "passed",
    assertions,
    line: 1,
  };
}

function run(tests: CensusCase[]): CensusRun {
  return { tests, focused: [], state: "ok", reason: null };
}

function finding(test: string | null, tests?: string[]): WeakeningFinding {
  return {
    rule: tests ? "assertion_count_unverified" : "test_skipped",
    severity: tests ? "warning" : "error",
    file,
    line: 1,
    test,
    ...(tests ? { tests } : {}),
    detail: "Fixed diagnostic text.",
  };
}

function serialized(base: CensusRun, head: CensusRun, weakening: WeakeningFinding[]): Verdict[] {
  const input = {
    base: "base",
    head: "head",
    durationMs: 1,
    census: { assertionContract: ASSERTION_CONTRACT, base, head },
    weakening,
  };
  const raw = { ...buildVerdict({ base: "base", head: "head", durationMs: 1 }), ...input };
  return [JSON.parse(serializeVerdict(raw)) as Verdict, buildVerdict(input)];
}

describe("census name privacy", () => {
  it("reports the two-signal assertion contract in verdicts and the generated schema", () => {
    const base = run([testCase("case", ["suite", "case"])]);
    const verdict = serialized(base, base, [])[0];
    const census = verdict?.census;
    expect(census).toBeDefined();
    if (!census) throw new Error("Missing census");
    expect(census.assertionContract).toMatchObject({
      attribution: "static_runtime_corroboration",
      comparison: "positive_base_only",
    });
    expect(Census.safeParse(census).success).toBe(true);
    expect(
      Census.safeParse({
        ...census,
        assertionContract: { ...census.assertionContract, attribution: "proven_test_only" },
      }).success,
    ).toBe(false);

    const attribution = Census.shape.assertionContract.shape.attribution.description;
    const comparison = Census.shape.assertionContract.shape.comparison.description;
    expect(attribution).toContain("static in-test assertion loss");
    expect(attribution).toContain("runtime count drop");
    expect(attribution).toContain("Either signal alone is advisory");
    expect(attribution).toContain("runtime counts do not prove assertion ownership");
    expect(comparison).toContain("positive observable base count");
    expect(verdictJsonSchema()).toMatchObject({
      properties: {
        census: {
          properties: {
            assertionContract: {
              properties: {
                attribution: { const: "static_runtime_corroboration", description: attribution },
                comparison: { const: "positive_base_only", description: comparison },
              },
            },
          },
        },
      },
    });
  });

  it.each([
    ["password=example-password-42", "password=[redacted]", "example-password-42"],
    ["token=example-token-42", "token=[redacted]", "example-token-42"],
    ["Bearer exampleBearerToken42", "Bearer [redacted]", "exampleBearerToken42"],
    ["ghp_exampleToken1234567890", "[redacted]", "ghp_exampleToken1234567890"],
    ["AKIA1234567890ABCDEF", "[redacted]", "AKIA1234567890ABCDEF"],
    [
      "https://user:example-url-password@host.invalid/path",
      "https://user:[redacted]@host.invalid/path",
      "example-url-password",
    ],
  ])("masks credentials in both census runs and finding names: %s", (name, expected, secret) => {
    const base = run([testCase(name, ["suite", name])]);
    const head = run([testCase(name, ["suite", name])]);
    const warnings = [finding(null, [name, "unclassified-dynamic-name"]), finding(name)];

    for (const verdict of serialized(base, head, warnings)) {
      expect(verdict.census?.base.tests[0]?.name).toBe(expected);
      expect(verdict.census?.head.tests[0]?.name).toBe(expected);
      expect(verdict.census?.base.tests[0]?.identity).toBe(JSON.stringify(["suite", expected]));
      expect(verdict.census?.head.tests[0]?.identity).toBe(JSON.stringify(["suite", expected]));
      expect(verdict.weakening[0]?.tests).toEqual([expected, "unclassified-dynamic-name"]);
      expect(verdict.weakening[1]?.test).toBe(expected);
      expect(JSON.stringify(verdict)).not.toContain(secret);
    }
    expect(base.tests[0]?.name).toBe(name);
    expect(head.tests[0]?.identity).toBe(JSON.stringify(["suite", name]));
  });

  it("masks quoted credentials inside JSON-encoded identity segments", () => {
    const secret = "quoted-example-password-42";
    const name = `password="${secret}"`;
    const base = run([testCase(name, ["suite", name])]);
    const head = run([testCase(name, ["suite", name])]);

    for (const verdict of serialized(base, head, [finding(null, [name]), finding(name)])) {
      expect.soft(verdict.census?.base.tests[0]?.name).not.toContain(secret);
      expect.soft(verdict.census?.head.tests[0]?.name).not.toContain(secret);
      expect.soft(verdict.census?.base.tests[0]?.identity).not.toContain(secret);
      expect.soft(verdict.census?.head.tests[0]?.identity).not.toContain(secret);
      expect.soft(verdict.weakening[0]?.tests?.[0]).not.toContain(secret);
      expect.soft(verdict.weakening[1]?.test).not.toContain(secret);
    }
  });

  it("redacts original identity segments and preserves quotes and backslashes", () => {
    const safe = String.raw`suite "quoted" C:\fixtures\tests`;
    const name = String.raw`password="example\password-value"`;
    const expectedName = 'password="[redacted]"';
    const segments = [safe, name];
    const base = run([testCase(name, segments)]);
    const head = run([testCase(name, segments)]);
    base.focused.push({
      file,
      name,
      identity: JSON.stringify(["suite", segments]),
      runner: "jest",
      line: 1,
    });
    head.focused.push({
      file,
      name,
      identity: JSON.stringify(["test", segments]),
      runner: "jest",
      line: 1,
    });

    for (const verdict of serialized(base, head, [finding(null, [name]), finding(name)])) {
      const census = verdict.census;
      expect(census).toBeDefined();
      if (!census) throw new Error("Missing census");
      for (const side of [census.base, census.head]) {
        expect(side.tests[0]?.name).toBe(expectedName);
        expect(JSON.parse(side.tests[0]?.identity ?? "null")).toEqual([safe, expectedName]);
        expect(side.focused[0]?.name).toBe(expectedName);
      }
      expect(JSON.parse(census.base.focused[0]?.identity ?? "null")).toEqual([
        "suite",
        [safe, expectedName],
      ]);
      expect(JSON.parse(census.head.focused[0]?.identity ?? "null")).toEqual([
        "test",
        [safe, expectedName],
      ]);
      expect(verdict.weakening[0]?.tests).toEqual([expectedName]);
      expect(verdict.weakening[1]?.test).toBe(expectedName);
      const again = JSON.parse(serializeVerdict(verdict)) as Verdict;
      expect(again.census).toEqual(census);
    }
  });

  it.each([
    ["password=example-fallback", "password=[redacted]"],
    ['["password=example-fallback"', '["password=[redacted]"'],
    ['{"title":"password=example-fallback"}', '{"title":"password=[redacted]"}'],
    ['[17,"password=example-fallback"]', '[17,"password=[redacted]"]'],
    ['["other",["password=example-fallback"]]', '["other",["password=[redacted]"]]'],
  ])("uses generic masking for malformed or unknown identities: %s", (identity, expected) => {
    const base = run([{ ...testCase("case", []), identity }]);
    const head = run([{ ...testCase("case", []), identity }]);
    for (const verdict of serialized(base, head, [])) {
      expect(verdict.census?.base.tests[0]?.identity).toBe(expected);
      expect(verdict.census?.head.tests[0]?.identity).toBe(expected);
    }
  });

  it.each([
    JSON.stringify(["suite", 'password="example-escaped-secret"']).slice(0, -1),
    JSON.stringify(["suite", ['password="example-escaped-secret"'], 1]),
    JSON.stringify({ name: 'password="example-escaped-secret"' }),
    JSON.stringify('password="example-escaped-secret"'),
    String.raw`opaque password=\"example-escaped-secret\"`,
    String.raw`opaque \"password\":\"example-escaped-secret\"`,
    String.raw`opaque \\"password\\":\\"example-escaped-secret\\"`,
    String.raw`["suite","pass\u0077ord=\u0022example-escaped-secret\u0022"`,
    `${JSON.stringify(["suite", 'password="example-escaped-secret"']).slice(0, -1)}…[truncated]`,
  ])("fails closed for unrecognized escaped identities: %s", (identity) => {
    const base = run([{ ...testCase("case", []), identity }]);
    const head = run([{ ...testCase("case", []), identity }]);
    base.focused.push({ file, name: "case", identity, runner: "jest", line: 1 });
    head.focused.push({ file, name: "case", identity, runner: "jest", line: 1 });

    for (const verdict of serialized(base, head, [])) {
      expect(verdict.census?.base.tests[0]?.identity).toBe("[redacted]");
      expect(verdict.census?.head.tests[0]?.identity).toBe("[redacted]");
      expect(verdict.census?.base.focused[0]?.identity).toBe("[redacted]");
      expect(verdict.census?.head.focused[0]?.identity).toBe("[redacted]");
      expect(serializeVerdict(verdict)).not.toContain("example-escaped-secret");
    }
  });

  it.each([
    "ordinary opaque identity",
    "suite::case[0]",
    "[parameterized opaque identity]",
    String.raw`C:\fixtures\ordinary`,
    String.raw`ordinary \"quoted\" name in C:\fixtures`,
    String.raw`opaque path C:\users\ordinary`,
    '{"name":"ordinary"}',
    '["other",["ordinary"]]',
  ])("preserves ordinary opaque identities: %s", (identity) => {
    const base = run([{ ...testCase("case", []), identity }]);
    for (const verdict of serialized(base, base, [])) {
      expect(verdict.census?.base.tests[0]?.identity).toBe(identity);
      expect(verdict.census?.head.tests[0]?.identity).toBe(identity);
    }
  });

  it("treats array-shaped title fields as text and sanitizes nested additive fields", () => {
    const title = '[ "ordinary", "password=example-title" ]';
    const expected = '[ "ordinary", "password=[redacted]" ]';
    const base = run([testCase(title, ["suite", title])]);
    const head = run([testCase(title, ["suite", title])]);
    const verdict = buildVerdict({
      base: "base",
      head: "head",
      durationMs: 1,
      census: { assertionContract: ASSERTION_CONTRACT, base, head },
      weakening: [finding(null, [title]), finding(title)],
    });
    const extended = Object.assign(verdict, { extra: { nested: [{ title }] } });
    const output = JSON.parse(serializeVerdict(extended)) as Verdict & {
      extra: { nested: { title: string }[] };
    };
    expect(output.census?.base.tests[0]?.name).toBe(expected);
    expect(output.census?.head.tests[0]?.name).toBe(expected);
    expect(output.weakening[0]?.tests).toEqual([expected]);
    expect(output.weakening[1]?.test).toBe(expected);
    expect(output.extra.nested[0]?.title).toBe(expected);
    expect(JSON.parse(output.census?.base.tests[0]?.identity ?? "null")).toEqual([
      "suite",
      expected,
    ]);
  });

  it("truncates each name and identity to 2,000 Unicode code points", () => {
    const boundary = "🧪".repeat(2_000);
    const long = `${boundary}🧪`;
    const expected = `${"🧪".repeat(1_988)}…[truncated]`;
    const base = run([testCase(long, ["suite", long])]);
    const head = run([testCase(boundary, ["suite", long])]);

    for (const verdict of serialized(base, head, [finding(null, [long]), finding(long)])) {
      expect(verdict.census?.base.tests[0]?.name).toBe(expected);
      expect(verdict.census?.head.tests[0]?.name).toBe(boundary);
      expect(verdict.weakening[0]?.tests).toEqual([expected]);
      expect(verdict.weakening[1]?.test).toBe(expected);
      for (const identity of [
        verdict.census?.base.tests[0]?.identity,
        verdict.census?.head.tests[0]?.identity,
      ]) {
        expect(identity).toBe(
          `${Array.from(JSON.stringify(["suite", long]))
            .slice(0, 1_988)
            .join("")}…[truncated]`,
        );
        expect(Array.from(identity ?? "")).toHaveLength(2_000);
      }
    }
  });

  it("bounds identities after re-encoding escaped segments", () => {
    const long = '"\\'.repeat(1_500);
    const base = run([testCase("case", ["suite", long])]);
    for (const verdict of serialized(base, base, [])) {
      const identity = verdict.census?.base.tests[0]?.identity ?? "";
      expect(identity).toBe(
        `${Array.from(JSON.stringify(["suite", long]))
          .slice(0, 1_988)
          .join("")}…[truncated]`,
      );
      expect(Array.from(identity)).toHaveLength(2_000);
    }
  });

  it("redacts structural segments before applying the identity length limit", () => {
    const prefix = "x".repeat(1_960);
    const secret = `example-long-credential-${"y".repeat(100)}`;
    const name = `${prefix} password="${secret}"`;
    const base = run([testCase(name, ["suite", name])]);
    expect(Array.from(base.tests[0]?.identity ?? "").length).toBeGreaterThan(2_000);

    for (const verdict of serialized(base, base, [])) {
      const identity = verdict.census?.base.tests[0]?.identity ?? "";
      expect(Array.from(identity).length).toBeLessThan(2_000);
      expect(JSON.parse(identity)).toEqual(["suite", `${prefix} password="[redacted]"`]);
      expect(identity).not.toContain(secret);
    }
  });

  it.each([
    ["redacted", "password=example-before", "password=example-after"],
    ["truncated", `${"x".repeat(2_001)}before`, `${"x".repeat(2_001)}after`],
  ])("matches raw identities before they become %s collisions", (_kind, oldSegment, newSegment) => {
    const base = run([
      testCase("same displayed title", ["suite", oldSegment], 2),
      testCase("matched title", ["other suite", oldSegment], 2),
    ]);
    const head = run([
      testCase("same displayed title", ["suite", newSegment], 0),
      testCase("matched title", ["other suite", oldSegment], 1),
    ]);
    const losses = ["suite", "other suite"].map((suite) => ({
      baseFile: file,
      file,
      language: "js" as const,
      identity: JSON.stringify([suite, oldSegment]),
    }));
    const findings = compareCensus(base, head, [], losses);

    expect(findings).toHaveLength(2);
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rule: "test_deleted", test: "same displayed title" }),
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "error",
          test: "matched title",
        }),
      ]),
    );
    for (const verdict of serialized(base, head, findings)) {
      expect(verdict.census?.base.tests[0]?.identity).toBe(verdict.census?.head.tests[0]?.identity);
      expect(verdict.weakening.map(({ rule }) => rule).sort()).toEqual([
        "assertions_removed",
        "test_deleted",
      ]);
    }
    expect(base.tests[0]?.identity).not.toBe(head.tests[0]?.identity);
  });

  it("omits warning arrays and vets individual titles in all human formats", () => {
    const warningOnly = "warning-array-private-marker";
    const censusOnly = "census-only-runtime-marker";
    const dynamic = "unclassified-dynamic-runtime-name";
    const password = "password=example-render-password";
    const long = "x".repeat(2_001);
    const truncated = `${"x".repeat(1_988)}…[truncated]`;
    const findings = [
      finding(null, [warningOnly, dynamic, password]),
      finding("tracked literal", [warningOnly]),
      finding(dynamic),
      finding(password),
      finding(long),
    ];
    const verdict = buildVerdict({
      base: "base",
      head: "head",
      durationMs: 1,
      weakening: findings,
      census: {
        assertionContract: ASSERTION_CONTRACT,
        base: run([testCase(censusOnly, ["suite", censusOnly])]),
        head: run([testCase(censusOnly, ["suite", censusOnly])]),
      },
    });
    vi.mocked(git).mockReturnValue(
      [
        'it("tracked literal", () => {});',
        'it("password=[redacted]", () => {});',
        `it("${truncated}", () => {});`,
      ].join("\n"),
    );
    rememberSourceTitles(verdict, "/repo", "/repo", "head");

    const tracked = verdict.weakening[1];
    expect(tracked).toBeDefined();
    if (!tracked) throw new Error("Missing tracked finding");
    expect(displayFindingTest(verdict, tracked)).toBe(`${file}:1 — tracked literal`);
    for (const entry of verdict.weakening.slice(2)) {
      expect(displayFindingTest(verdict, entry)).toBe(`${file} (dynamic test name)`);
    }
    expect(serializeVerdict(verdict)).toContain(warningOnly);
    expect(serializeVerdict(verdict)).toContain(censusOnly);
    expect(serializeVerdict(verdict)).toContain(dynamic);
    for (const render of [renderText, renderMarkdown, renderFixPrompt]) {
      const output = render(verdict);
      expect(output).toContain(`${file}:1 — tracked literal`);
      expect(output).toContain(`${file} (dynamic test name)`);
      expect(output).not.toContain(warningOnly);
      expect(output).not.toContain(censusOnly);
      expect(output).not.toContain(dynamic);
      expect(output).not.toContain("example-render-password");
      expect(output).not.toContain("password=[redacted]");
      expect(output).not.toContain(truncated);

      const withoutProvenance = JSON.parse(serializeVerdict(verdict)) as Verdict;
      expect(render(withoutProvenance)).not.toContain("tracked literal");
      expect(render(withoutProvenance)).toContain(`${file} (dynamic test name)`);
    }
  });
});
