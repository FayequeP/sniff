import { describe, expect, it } from "vitest";
import { analyzeJsTests } from "../src/weakening/js.js";
import { analyzePython } from "../src/weakening/py.js";

const MEMBER =
  "possible loosening: an exact equality became a membership or containment check on the same subject";
const COUNT =
  "possible loosening: an exact count became a lower bound or non-empty check on the same subject";
const RANGE =
  "possible loosening: an exact numeric equality became a range check on the same subject";
const TOLERANCE =
  "possible loosening: the stated tolerance of an approximate equality on the same subject grew";
const SWALLOW =
  "possible loosening: an assertion moved into a try block whose handler may swallow its failure";
const PATTERNS = [MEMBER, COUNT, RANGE, TOLERANCE, SWALLOW];

const jsFile = (body: string) => `it('cart', () => { ${body} });\n`;
const pyFile = (body: string) =>
  `import pytest\n\ndef test_cart():\n    ${body.replaceAll("\n", "\n    ")}\n`;

const patterns = (details: string[]) =>
  PATTERNS.filter((pattern) => details.some((detail) => detail.includes(pattern)));
const js = (before: string, after: string) =>
  patterns(
    analyzeJsTests([{ path: "tests/cart.test.ts", base: jsFile(before), head: jsFile(after) }])
      .filter((finding) => finding.rule === "assertion_loosened")
      .map((finding) => finding.detail),
  );
const py = (before: string, after: string) => {
  const result = analyzePython([
    {
      kind: "test",
      path: "tests/test_cart.py",
      status: "M",
      base: pyFile(before),
      head: pyFile(after),
      firstLine: 1,
    },
  ]);
  expect(result.error).toBeNull();
  return patterns(
    result.findings
      .filter((finding) => finding.rule === "assertion_loosened")
      .map((finding) => finding.detail),
  );
};

describe("roundtable precision controls for the new loosening patterns", () => {
  it.each([
    ["singleton", "assert.strictEqual(total, 3);", "assert.ok([3].includes(total));"],
    ["singleton matcher", "expect(total).toBe(3);", "expect([3]).toContain(total);"],
    ["stronger", "assert.deepEqual(items, [2]);", "assert.deepStrictEqual(items, [2]);"],
    ["new expected literal", "assert.deepEqual(items, [2]);", "assert.include(items, 9);"],
    ["subject moved", "assert.deepEqual(items, [2]);", "assert.include(other, 2);"],
    [
      "different nonconstant subject, same expectation",
      "assert.deepEqual(items, expected);",
      "assert.include(other, expected);",
    ],
    [
      "bound pair exact",
      "assert.strictEqual(total, 3);",
      "assert.isAtLeast(total, 3); assert.isAtMost(total, 3);",
    ],
    [
      "cardinality zero",
      "expect(items).toHaveLength(0);",
      "expect(items.length).toBeLessThanOrEqual(0);",
    ],
    [
      "strictness kept in other syntax",
      "assert.strictEqual(total, 3);",
      "expect(total).toBe(3); assert.isAbove(total, 1);",
    ],
    [
      "rethrow",
      "assert.strictEqual(total, 3);",
      "try { assert.strictEqual(total, 3); } catch (error) { throw error; }",
    ],
    [
      "implicit failure via finally",
      "assert.strictEqual(total, 3);",
      "try { assert.strictEqual(total, 3); } finally { record(); }",
    ],
  ])("JS control %s adds no new-pattern warning", (_, before, after) => {
    expect(js(before, after)).toEqual([]);
  });

  it.each([
    ["singleton", "assert total == 3", "assert total in (3,)"],
    ["bound pair exact", "assert total == 3", "assert total >= 3\nassert total <= 3"],
    ["cardinality zero", "assert len(items) == 0", "assert len(items) <= 0"],
    [
      "different nonconstant subject, same expectation",
      "assert items == expected",
      "assert expected in other",
    ],
    ["changed subject", "assert items == [2]", "assert 2 in other"],
    ["strictness kept", "assert len(items) == 3", "assert len(items) == 3\nassert items"],
    [
      "rethrow",
      "assert total == 3",
      "try:\n    assert total == 3\nexcept AssertionError:\n    raise",
    ],
    [
      "pytest raises unchanged",
      "with pytest.raises(ValueError):\n    verify(items)",
      "with pytest.raises(ValueError):\n    verify(other)",
    ],
    [
      "expected error reraised",
      "assert total == 3",
      "with pytest.raises(AssertionError):\n    try:\n        assert total == 3\n    except AssertionError:\n        raise",
    ],
  ])("Python control %s adds no new-pattern warning", (_, before, after) => {
    expect(py(before, after)).toEqual([]);
  });

  it.each([
    ["ordinary scientific literal", "assert reading < 1e400", "assert reading <= 1e400"],
    [
      "scientific literal unchanged",
      "assert reading == 1e400",
      "assert reading == 1e400\nassert reading > 0",
    ],
    ["huge integer", "assert reading == 10 ** 400", "assert reading >= 1" + "0".repeat(400)],
  ])("Python %s scans without a protocol error or a pattern", (_, before, after) => {
    expect(py(before, after)).toEqual([]);
  });

  it("JS scientific literals beyond the float range record no numeric fact", () => {
    expect(js("expect(reading).toBe(1e400);", "expect(reading).toBeGreaterThan(1);")).toEqual([]);
  });

  it.each([
    [
      "genuine containment",
      "assert.deepEqual(items, [2, 3]);",
      "assert.include(items, 2);",
      MEMBER,
    ],
    ["genuine bound", "assert.strictEqual(total, 3);", "assert.isAbove(total, 1);", RANGE],
  ])("JS %s still warns", (_, before, after, pattern) => {
    expect(js(before, after)).toEqual([pattern]);
  });

  it.each([
    ["genuine range", "assert total == 3", "assert total >= 3", RANGE],
    ["genuine membership", "assert items == [2, 3]", "assert 2 in items", MEMBER],
  ])("Python %s still warns", (_, before, after, pattern) => {
    expect(py(before, after)).toEqual([pattern]);
  });
});
