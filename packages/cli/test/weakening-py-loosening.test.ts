import { describe, expect, it } from "vitest";
import { buildVerdict } from "../src/verdict.js";
import { analyzePython } from "../src/weakening/py.js";

const PATH = "tests/test_cart.py";
const source = (body: string) =>
  `import pytest\nimport unittest\n\n\nclass CartCase(unittest.TestCase):\n    def test_items(self):\n        items = make_items()\n        total = make_total(items)\n        ${body.replaceAll("\n", "\n        ")}\n`;

const check = (before: string, after: string) => {
  const result = analyzePython([
    {
      kind: "test",
      path: PATH,
      status: "M",
      base: source(before),
      head: source(after),
      firstLine: 1,
    },
  ]);
  expect(result.error).toBeNull();
  return {
    status: buildVerdict({ base: null, head: null, weakening: result.findings, durationMs: 0 })
      .status,
    loosened: result.findings
      .filter((finding) => finding.rule === "assertion_loosened")
      .map(({ severity, detail }) => `${severity}: ${detail}`),
  };
};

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

describe("assertion_loosened patterns in Python", () => {
  it.each([
    ["== to a substring in", 'assert total.name == "cart"', 'assert "car" in total.name'],
    ["== to an element in", "assert items == [1, 2]", "assert 1 in items"],
    ["== to b in a", 'assert total.state == "ok"', 'assert total.state in ("ok", "pending")'],
    [
      "assertEqual to assertIn",
      'self.assertEqual(total.name, "cart")',
      'self.assertIn("cart", total.name)',
    ],
    [
      "assertListEqual to assertIn",
      "self.assertListEqual(items, [1, 2])",
      "self.assertIn(1, items)",
    ],
  ])("warns when %s", (_, before, after) => {
    expect(check(before, after)).toEqual({ status: "pass", loosened: [`warning: ${MEMBER}`] });
  });

  it.each([
    ["len == N to len > 0", "assert len(items) == 3", "assert len(items) > 0"],
    ["len == N to len >= 1", "assert len(items) == 3", "assert len(items) >= 1"],
    ["len == N to len >= k", "assert len(items) == 3", "assert len(items) >= 2"],
    ["len == N to 0 < len", "assert len(items) == 3", "assert 0 < len(items)"],
    [
      "assertEqual(len) to assertGreater",
      "self.assertEqual(len(items), 3)",
      "self.assertGreater(len(items), 0)",
    ],
  ])("warns when %s", (_, before, after) => {
    expect(check(before, after)).toEqual({ status: "pass", loosened: [`warning: ${COUNT}`] });
  });

  it.each([
    ["== to >=", "assert total.count == 3", "assert total.count >= 3"],
    ["== to >", "assert total.count == 3", "assert total.count > 1"],
    ["== to !=", "assert total.count == 3", "assert total.count != 0"],
    [
      "assertEqual to assertGreaterEqual",
      "self.assertEqual(total.count, 3)",
      "self.assertGreaterEqual(total.count, 3)",
    ],
  ])("warns when %s", (_, before, after) => {
    expect(check(before, after)).toEqual({ status: "pass", loosened: [`warning: ${RANGE}`] });
  });

  it.each([
    [
      "pytest.approx rel grows",
      "assert total.mean == pytest.approx(1.5, rel=1e-6)",
      "assert total.mean == pytest.approx(1.5, rel=1e-2)",
    ],
    [
      "pytest.approx abs grows",
      "assert total.mean == pytest.approx(1.5, abs=0.001)",
      "assert total.mean == pytest.approx(1.5, abs=0.1)",
    ],
    [
      "assertAlmostEqual places shrink",
      "self.assertAlmostEqual(total.mean, 1.5, places=7)",
      "self.assertAlmostEqual(total.mean, 1.5, places=2)",
    ],
    [
      "assertAlmostEqual default places shrink",
      "self.assertAlmostEqual(total.mean, 1.5)",
      "self.assertAlmostEqual(total.mean, 1.5, 2)",
    ],
    [
      "assertAlmostEqual delta grows",
      "self.assertAlmostEqual(total.mean, 1.5, delta=0.01)",
      "self.assertAlmostEqual(total.mean, 1.5, delta=0.5)",
    ],
  ])("warns when %s", (_, before, after) => {
    expect(check(before, after)).toEqual({ status: "pass", loosened: [`warning: ${TOLERANCE}`] });
  });

  it.each([
    [
      "except AssertionError: pass",
      "assert total.count == 3",
      "try:\n    assert total.count == 3\nexcept AssertionError:\n    pass",
    ],
    [
      "a bare except",
      "self.assertEqual(total.count, 3)",
      "try:\n    self.assertEqual(total.count, 3)\nexcept:\n    pass",
    ],
    [
      "except Exception that logs",
      "assert total.count == 3",
      "try:\n    assert total.count == 3\nexcept Exception as error:\n    print(error)",
    ],
  ])("warns when an assertion is swallowed by %s", (_, before, after) => {
    expect(check(before, after)).toEqual({ status: "pass", loosened: [`warning: ${SWALLOW}`] });
  });

  it.each([
    ["== becomes is for a literal", "assert total.state == None", "assert total.state is None"],
    ["the operands change", "assert items == expected", "assert other in fallback"],
    ["the count subject changes", "assert len(items) == 3", "assert len(total.rows) > 0"],
    ["the bound excludes the old value", "assert total.count == 3", "assert total.count > 5"],
    ["an empty count becomes a bare assert", "assert len(items) == 0", "assert items"],
    [
      "the exact check stays",
      "assert len(items) == 3",
      "assert len(items) == 3\nassert len(items) > 0",
    ],
    [
      "the weaker check already existed",
      "assert len(items) == 3\nassert 1 in items",
      "assert 1 in items",
    ],
    [
      "the tolerance narrows",
      "assert total.mean == pytest.approx(1.5, rel=1e-2)",
      "assert total.mean == pytest.approx(1.5, rel=1e-6)",
    ],
    [
      "places become delta",
      "self.assertAlmostEqual(total.mean, 1.5, places=2)",
      "self.assertAlmostEqual(total.mean, 1.5, delta=0.5)",
    ],
    [
      "the handler re-raises",
      "assert total.count == 3",
      "try:\n    assert total.count == 3\nexcept AssertionError:\n    raise",
    ],
    [
      "the handler fails the test",
      "assert total.count == 3",
      "try:\n    assert total.count == 3\nexcept Exception:\n    pytest.fail('count')",
    ],
    [
      "the handler catches an unrelated error",
      "assert total.count == 3",
      "try:\n    assert total.count == 3\nexcept ValueError:\n    pass",
    ],
  ])("adds no pattern warning when %s", (_, before, after) => {
    const { loosened } = check(before, after);
    for (const detail of PATTERNS) expect(loosened.join("\n")).not.toContain(detail);
  });

  it.each([
    ["len == N to len", "assert len(items) == 3", "assert len(items)"],
    ["len == N to a bare assert", "assert len(items) == 3", "assert items"],
    ["assertEqual(len) to assertTrue", "self.assertEqual(len(items), 3)", "self.assertTrue(items)"],
  ])(
    "keeps the existing single finding when the strictness rule already reports %s",
    (_, before, after) => {
      const { loosened } = check(before, after);
      expect(loosened).toHaveLength(1);
      expect(PATTERNS.some((detail) => loosened[0]?.includes(detail))).toBe(false);
    },
  );

  it("lists every matched pattern in one warning", () => {
    expect(
      check(
        'assert len(items) == 3\nassert total.tags == ["a", "b"]',
        'assert len(items) > 0\nassert "a" in total.tags',
      ),
    ).toEqual({ status: "pass", loosened: [`warning: ${MEMBER}; ${COUNT}`] });
  });
});
