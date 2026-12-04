import { describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import type { CensusCase, CensusRun } from "../src/census/types.js";
import type { AssertionLossProof } from "../src/weakening/assertion-loss.js";

const test = (overrides: Partial<CensusCase> = {}): CensusCase => ({
  file: "tests/example.test.ts",
  name: "suite example",
  identity: '["suite","example"]',
  runner: "jest",
  status: "passed",
  assertions: 2,
  line: 3,
  ...overrides,
});
const run = (tests: CensusCase[]): CensusRun => ({
  tests,
  focused: [],
  state: "ok",
  reason: null,
});
const proof: AssertionLossProof = {
  baseFile: "tests/example.test.ts",
  file: "tests/example.test.ts",
  language: "js",
  identity: '["suite","example"]',
};
const compare = (before: CensusCase[], after: CensusCase[], proofs: AssertionLossProof[] = []) =>
  compareCensus(run(before), run(after), [], proofs).filter(
    (finding) => finding.rule === "assertions_removed",
  );

describe("two-signal assertion count comparison", () => {
  it("blocks only when a unique static proof and a positive runtime drop agree", () => {
    const before = test();
    const after = test({ assertions: 1 });
    expect(compare([before], [after], [proof])).toEqual([
      expect.objectContaining({ severity: "error", test: "suite example" }),
    ]);
    expect(compare([before], [after])).toEqual([
      expect.objectContaining({ severity: "warning", test: "suite example" }),
    ]);
  });

  it.each([2, 3, null] as const)(
    "warns when a static loss is not corroborated by runtime count %s",
    (assertions) => {
      expect(compare([test()], [test({ assertions })], [proof])).toEqual([
        expect.objectContaining({ severity: "warning", test: "suite example" }),
      ]);
    },
  );

  it("passes numeric increases when there is no static loss", () => {
    expect(compare([test()], [test({ assertions: 3 })])).toEqual([]);
  });

  it("never turns duplicate runtime identities into an error", () => {
    const before = [test(), test()];
    const after = [test(), test({ assertions: 1 })];
    expect(compare(before, after, [proof])).toEqual([
      expect.objectContaining({ severity: "warning" }),
    ]);
  });

  it("uses structural title segments rather than a flattened display title", () => {
    const before = test({ name: "suite a b", identity: '["suite a","b"]' });
    const after = test({ name: "suite a b", identity: '["suite a","b"]', assertions: 1 });
    expect(compare([before], [after], [{ ...proof, identity: '["suite","a b"]' }])).toEqual([
      expect.objectContaining({ severity: "warning" }),
    ]);
  });

  it("uses actual runner identities and registration locations for table rows", () => {
    const rows = (assertions: number, line: number) =>
      ["row 1", "row 2"].map((name) =>
        test({ name, identity: JSON.stringify([name]), line, assertions }),
      );
    const tableProof: AssertionLossProof = {
      ...proof,
      identity: "",
      parameterized: true,
      baseRegistration: { startLine: 4, endLine: 6 },
      registration: { startLine: 8, endLine: 10 },
    };
    expect(compare(rows(2, 5), rows(1, 9), [tableProof])).toEqual([
      expect.objectContaining({ severity: "error", test: "row 1" }),
      expect.objectContaining({ severity: "error", test: "row 2" }),
    ]);
    expect(compare(rows(2, 5), rows(1, 11), [tableProof])).toEqual([
      expect.objectContaining({ severity: "warning", test: "row 1" }),
      expect.objectContaining({ severity: "warning", test: "row 2" }),
    ]);
  });

  it("matches pytest parameters using observed runtime names, not generated row names", () => {
    const py = (assertions: number) =>
      test({
        file: "tests/test_example.py",
        runner: "pytest",
        name: "TestGroup::test_example[custom-id]",
        identity: undefined,
        assertions,
      });
    const pyProof: AssertionLossProof = {
      baseFile: "tests/test_example.py",
      file: "tests/test_example.py",
      language: "py",
      identity: "TestGroup::test_example",
      parameterized: true,
    };
    expect(compare([py(2)], [py(1)], [pyProof])).toEqual([
      expect.objectContaining({ severity: "error", test: "TestGroup::test_example[custom-id]" }),
    ]);
    expect(compare([py(2)], [py(1)], [{ ...pyProof, identity: "TestGroup::test_other" }])).toEqual([
      expect.objectContaining({ severity: "warning" }),
    ]);
  });
});
