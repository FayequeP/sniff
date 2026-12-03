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

describe("runtime-corroborated pytest loosening", () => {
  const site = (file: string, line: number) => `${file}:${line}`;
  const pyTest = (overrides: Partial<CensusCase> = {}): CensusCase => ({
    file: "tests/test_calc.py",
    name: "test_total",
    runner: "pytest",
    status: "passed",
    assertions: 1,
    line: 1,
    sites: [site("tests/test_calc.py", 3)],
    ...overrides,
  });
  const loosened: AssertionLossProof = {
    baseFile: "tests/test_calc.py",
    file: "tests/test_calc.py",
    language: "py",
    identity: "test_total",
    loosened: { baseLine: 3, line: 3, testLine: 1 },
  };
  const loosening = (before: CensusCase[], after: CensusCase[], proofs = [loosened]) =>
    compareCensus(run(before), run(after), [], proofs).filter(
      (finding) => finding.rule === "assertion_loosened",
    );

  it("blocks only when both exact assertion sites ran in the same unique passing test", () => {
    expect(loosening([pyTest()], [pyTest()])).toEqual([
      expect.objectContaining({
        severity: "error",
        file: "tests/test_calc.py",
        line: 1,
        test: "tests/test_calc.py::test_total",
      }),
    ]);
  });

  it.each([
    ["the head site did not run", { sites: [site("tests/test_calc.py", 4)] }],
    ["head sites are unobservable", { sites: null }],
    ["head sites are missing", { sites: undefined }],
    ["the head site ran in a helper", { sites: [site("tests/helpers.py", 3)] }],
    ["the head test failed", { status: "failed" as const, assertions: null, sites: null }],
  ])("stays silent when %s", (_case, head) => {
    expect(loosening([pyTest()], [pyTest(head)])).toEqual([]);
  });

  it("does not corroborate a duplicated test identity", () => {
    expect(loosening([pyTest(), pyTest()], [pyTest(), pyTest()])).toEqual([]);
  });

  it("does not corroborate JavaScript runners or treat a loosening proof as an assertion loss", () => {
    const js = test({ assertions: 1, sites: [site("tests/example.test.ts", 3)] });
    const proofs = [{ ...loosened, language: "js" as const, identity: js.identity ?? "" }];
    expect(loosening([js], [js], proofs)).toEqual([]);
    expect(compare([pyTest()], [pyTest({ assertions: 0 })], [loosened])).toEqual([
      expect.objectContaining({ severity: "warning" }),
    ]);
  });

  it("reports a parameterized proof once across its rows", () => {
    const rows = ["test_total[1]", "test_total[2]"].map((name) => pyTest({ name }));
    expect(loosening(rows, rows, [{ ...loosened, parameterized: true }])).toHaveLength(1);
  });
});
