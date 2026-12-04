import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/check.js";
import { computeDiff } from "../src/diff.js";
import {
  analyzePython,
  DEFAULT_DISCOVERY,
  type Discovery,
  discover,
  isCollected,
  type PySource,
  pythonWeakening,
} from "../src/weakening/py.js";

function readDiscovery(files: (path: string) => string | null): Discovery {
  const configs = Object.fromEntries(
    [
      "pytest.toml",
      ".pytest.toml",
      "pytest.ini",
      ".pytest.ini",
      "pyproject.toml",
      "tox.ini",
      "setup.cfg",
    ].flatMap((path) => {
      const content = files(path);
      return content === null ? [] : [[path, content]];
    }),
  );
  const result = discover({ side: configs });
  const side = (result as Record<string, Discovery>).side;
  if (!side) throw new Error(JSON.stringify(result));
  return side;
}

import { createRepo } from "./helpers/repo.js";

const PATH = "tests/test_cart.py";
const HAS_TOML =
  spawnSync("python3", ["-I", "-c", "try:\n import tomllib\nexcept ImportError:\n import tomli"])
    .status === 0;
const HAS_PYTEST = spawnSync("python3", ["-c", "import pytest"]).status === 0;

function test(base: string | null, head: string | null, extra: Partial<PySource> = {}): PySource {
  return {
    kind: "test",
    path: PATH,
    status: base === null ? "A" : head === null ? "D" : "M",
    base,
    head,
    firstLine: 1,
    ...extra,
  };
}

function config(path: string, base: string | null, head: string | null): PySource {
  return { kind: "config", path, status: "M", base, head, firstLine: 3 };
}

function rules(...sources: PySource[]) {
  const result = analyzePython(sources);
  expect(result.error).toBeNull();
  return result.findings.map(({ rule, test, line }) => ({ rule, test, line }));
}

const BASE = `import pytest


def test_total():
    assert total([1, 2]) == 3
    assert total([]) == 0


class TestCart:
    def test_empty(self):
        assert Cart().items == []
`;

describe("analyzePython", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("finds nothing when the file is unchanged or only comments and order change", () => {
    expect(rules(test(BASE, BASE))).toEqual([]);
    const reordered = `import pytest


class TestCart:
    def test_empty(self):
        # an empty cart has no items
        assert Cart().items == []


def test_total():
    assert total([1, 2]) == 3
    assert total([]) == 0
`;
    expect(rules(test(BASE, reordered))).toEqual([]);
  });

  it("reports a deleted test file once, not each of its tests", () => {
    expect(rules(test(BASE, null))).toEqual([{ rule: "test_file_deleted", test: null, line: 1 }]);
  });

  it("reports a removed test with its base line", () => {
    const head = BASE.replace(/def test_total[\s\S]*?== 0\n\n\n/, "");
    expect(rules(test(BASE, head))).toEqual([
      { rule: "test_deleted", test: `${PATH}::test_total`, line: 4 },
    ]);
  });

  it("treats a test moved to another changed file or class with the same body as a rename", () => {
    const head = BASE.replace(/def test_total[\s\S]*?== 0\n\n\n/, "").replace(
      "class TestCart:",
      "class TestBasket:",
    );
    const moved = `def test_cart_total():
    assert total([1, 2]) == 3
    assert total([]) == 0
`;
    expect(rules(test(BASE, head), test(null, moved, { path: "tests/test_total.py" }))).toEqual([]);
  });

  it("matches tests across a renamed file and keeps comparing them", () => {
    const head = BASE.replace("assert total([]) == 0\n", "");
    expect(
      rules(test(BASE, head, { path: "tests/unit/test_cart.py", oldPath: PATH, status: "R" })),
    ).toEqual([
      { rule: "assertions_removed", test: "tests/unit/test_cart.py::test_total", line: 4 },
    ]);
  });

  it.each([
    ["@pytest.mark.skip", "@pytest.mark.skip\ndef test_total():"],
    [
      "@pytest.mark.skipif",
      '@pytest.mark.skipif(sys.platform == "linux", reason="x")\ndef test_total():',
    ],
    ["@pytest.mark.xfail", "@pytest.mark.xfail(strict=False)\ndef test_total():"],
    ["@unittest.skip", '@unittest.skip("later")\ndef test_total():'],
    ["@unittest.expectedFailure", "@unittest.expectedFailure\ndef test_total():"],
    ["bare @skip", '@skip("later")\ndef test_total():'],
    ["pytest.skip() in the body", 'def test_total():\n    pytest.skip("wip")'],
    ["pytest.xfail() in the body", 'def test_total():\n    pytest.xfail("wip")'],
  ])("flags a test newly skipped by %s", (_, replacement) => {
    const head = BASE.replace("def test_total():", replacement);
    expect(rules(test(BASE, head)).map((finding) => finding.rule)).toEqual(["test_skipped"]);
  });

  describe("parametrize rows", () => {
    const rows = (...items: string[]) =>
      BASE.replace(
        "def test_total():",
        `@pytest.mark.parametrize("n", [${items.join(", ")}])\ndef test_total():`,
      );
    const ROWS = rows("1", "2", "3");

    it("does not flag the test when a new row is added already skipped", () => {
      expect(
        rules(test(ROWS, rows("1", "2", "3", "pytest.param(4, marks=pytest.mark.skip)"))),
      ).toEqual([]);
    });

    it("flags an existing row that gains a skip mark", () => {
      expect(rules(test(ROWS, rows("1", "pytest.param(2, marks=pytest.mark.xfail)", "3")))).toEqual(
        [{ rule: "test_skipped", test: `${PATH}::test_total[2]`, line: 5 }],
      );
    });

    it("flags removed rows but not an edited row", () => {
      expect(rules(test(ROWS, rows("1")))).toEqual([
        { rule: "test_deleted", test: `${PATH}::test_total[2]`, line: 5 },
        { rule: "test_deleted", test: `${PATH}::test_total[3]`, line: 5 },
      ]);
      expect(rules(test(ROWS, rows("1", "20", "3")))).toEqual([]);
    });

    it("treats a table extracted into a constant as unchanged and an unknown table as unknown", () => {
      const extracted = BASE.replace(
        "def test_total():",
        'CASES = [1, 2, 3]\n\n\n@pytest.mark.parametrize("n", CASES)\ndef test_total():',
      );
      expect(rules(test(ROWS, extracted))).toEqual([]);
      const dynamic = BASE.replace(
        "def test_total():",
        '@pytest.mark.parametrize("n", make_cases())\ndef test_total():',
      );
      expect(rules(test(ROWS, dynamic))).toEqual([]);
    });

    it("propagates class-level rows to methods", () => {
      const cls = (...items: string[]) =>
        BASE.replace(
          "class TestCart:",
          `@pytest.mark.parametrize("n", [${items.join(", ")}])\nclass TestCart:`,
        );
      const base = cls("1", "2", "3");
      expect(
        rules(test(base, cls("1", "2", "3", "pytest.param(4, marks=pytest.mark.skip)"))),
      ).toEqual([]);
      expect(rules(test(base, cls("1")))).toEqual([
        { rule: "test_deleted", test: `${PATH}::TestCart::test_empty[2]`, line: 11 },
        { rule: "test_deleted", test: `${PATH}::TestCart::test_empty[3]`, line: 11 },
      ]);
    });

    it("ignores cosmetic changes to argument names", () => {
      const pairs = (names: string) =>
        BASE.replace(
          "def test_total():",
          `@pytest.mark.parametrize(${names}, [(1, 2), (3, 4)])\ndef test_total():`,
        );
      const base = pairs('"x,y"');
      for (const names of ['"x, y"', '("x", "y")', '[" x", "y "]']) {
        expect(rules(test(base, pairs(names)))).toEqual([]);
      }
    });

    it("matches rows by explicit id", () => {
      const named = rows('pytest.param(1, id="one")', 'pytest.param(2, id="two")');
      const reordered = rows(
        'pytest.param(2, id="two", marks=pytest.mark.skip)',
        'pytest.param(1, id="one")',
      );
      expect(rules(test(named, reordered))).toEqual([
        { rule: "test_skipped", test: `${PATH}::test_total[two]`, line: 5 },
      ]);
    });
  });

  it("does not flag a test that is re-enabled by a literal condition", () => {
    const mark = (decorator: string) =>
      BASE.replace("def test_total():", `${decorator}\ndef test_total():`);
    expect(
      rules(test(mark("@pytest.mark.skipif(True)"), mark("@pytest.mark.skipif(False)"))),
    ).toEqual([]);
    expect(
      rules(test(mark("@pytest.mark.xfail(True)"), mark("@pytest.mark.xfail(False)"))),
    ).toEqual([]);
    expect(
      rules(
        test(mark('@unittest.skipUnless(False, "x")'), mark('@unittest.skipUnless(True, "x")')),
      ),
    ).toEqual([]);
    expect(
      rules(
        test(mark('@unittest.skipUnless(True, "x")'), mark('@unittest.skipUnless(False, "x")')),
      ),
    ).toEqual([{ rule: "test_skipped", test: `${PATH}::test_total`, line: 5 }]);
  });

  it("flags a skip condition flipped to skip and ignores a reason-only edit", () => {
    const off = BASE.replace(
      "def test_total():",
      '@pytest.mark.skipif(False, reason="a")\ndef test_total():',
    );
    expect(rules(test(off, off.replace("False", "True")))).toEqual([
      { rule: "test_skipped", test: `${PATH}::test_total`, line: 5 },
    ]);
    expect(rules(test(off, off.replace('reason="a"', 'reason="b"')))).toEqual([]);
  });

  it("flags every test covered by a new module or class level skip", () => {
    const moduleMark = BASE.replace(
      "import pytest\n",
      'import pytest\n\npytestmark = [pytest.mark.skip(reason="x")]\n',
    );
    expect(rules(test(BASE, moduleMark)).map((finding) => finding.test)).toEqual([
      `${PATH}::test_total`,
      `${PATH}::TestCart::test_empty`,
    ]);
    const moduleSkip = BASE.replace(
      "import pytest\n",
      'import pytest\n\nif True:\n    pytest.skip("x", allow_module_level=True)\n',
    );
    expect(rules(test(BASE, moduleSkip))).toHaveLength(2);
    const classMark = BASE.replace(
      "class TestCart:\n",
      "class TestCart:\n    pytestmark = pytest.mark.xfail\n\n",
    );
    expect(rules(test(BASE, classMark)).map((finding) => finding.test)).toEqual([
      `${PATH}::TestCart::test_empty`,
    ]);
    const classDecorator = BASE.replace("class TestCart:", "@pytest.mark.skip\nclass TestCart:");
    expect(rules(test(BASE, classDecorator))).toHaveLength(1);
  });

  it("flags unittest skips, including self.skipTest", () => {
    const base = `import unittest


class CartCase(unittest.TestCase):
    def test_total(self):
        self.assertEqual(total([1]), 1)
`;
    const skipTest = base.replace(
      "    def test_total(self):\n",
      '    def test_total(self):\n        self.skipTest("wip")\n',
    );
    const skipIf = base.replace(
      "    def test_total",
      '    @unittest.skipIf(True, "x")\n    def test_total',
    );
    for (const head of [skipTest, skipIf]) {
      expect(rules(test(base, head))).toEqual([
        { rule: "test_skipped", test: `${PATH}::CartCase::test_total`, line: expect.any(Number) },
      ]);
    }
  });

  it("does not flag a skip that already existed, or a new test that is born skipped", () => {
    const skipped = BASE.replace("def test_total():", "@pytest.mark.skip\ndef test_total():");
    expect(rules(test(skipped, skipped.replace("== 0", "== 0 * 1")))).toEqual([]);
    const added = `${BASE}\n\n@pytest.mark.skip\ndef test_new():\n    assert total([3]) == 3\n`;
    expect(rules(test(BASE, added))).toEqual([]);
  });

  it("flags a renamed test that gained a skip", () => {
    const head = BASE.replace("def test_total():", "@pytest.mark.skip\ndef test_sum():");
    expect(rules(test(BASE, head))).toEqual([
      { rule: "test_skipped", test: `${PATH}::test_sum`, line: 5 },
    ]);
  });

  it("counts assert statements, self.assert*, self.fail, mock asserts and pytest.raises", () => {
    const base = `def test_all(self):
    assert a == 1
    self.assertIn(a, b)
    mock.assert_called_once_with(1)
    with pytest.raises(ValueError):
        parse("x")
    pytest.warns(UserWarning, warn)
    self.fail("never")
`;
    const head = base.replace('    self.fail("never")\n', "");
    expect(rules(test(base, head))[0]).toMatchObject({ rule: "assertions_removed" });
    const result = analyzePython([test(base, head)]);
    expect(result.findings[0]?.detail).toBe("assertions fell from 6 to 5");
  });

  it.each([
    ["== to bare assert", "assert total([1, 2]) == 3", "assert total([1, 2])"],
    ["== to is not None", "assert total([1, 2]) == 3", "assert total([1, 2]) is not None"],
    ["== to a negated expression", "assert total([1, 2]) == 3", "assert not total([1, 2]) in []"],
    [
      "specific to broad pytest.raises",
      "assert total([1, 2]) == 3",
      "with pytest.raises(Exception):\n        total(None)",
    ],
  ])("flags a loosened assertion (%s)", (_, from, to) => {
    const head = BASE.replace(from, to);
    expect(rules(test(BASE, head))).toEqual([
      { rule: "assertion_loosened", test: `${PATH}::test_total`, line: 4 },
    ]);
  });

  it.each([
    ["bare assert", "assert len(value()) == 2", "assert len(value())"],
    ["is not None", "assert len(value()) == 2", "assert len(value()) is not None"],
    ["unittest truthiness", "self.assertEqual(len(value()), 2)", "self.assertTrue(len(value()))"],
  ])("reports a direct same-subject %s replacement as an error", (_, before, after) => {
    const source = `import unittest\n\ndef value():\n    return "ab"\n\nclass CartCase(unittest.TestCase):\n    def test_value(self):\n        ${before}\n`;
    const result = analyzePython([test(source, source.replace(before, after))]);
    expect(result.error).toBeNull();
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each([
    ["equivalent bool wrapper", "assert value() == 2", "assert bool(value() == 2)"],
    ["different subject", "assert value() == 2", "assert other()"],
    [
      "broad exception",
      "assert value() == 2",
      "with pytest.raises(Exception):\n            other()",
    ],
    ["falsy expected value", "assert value() == 0", "assert value()"],
    ["None expected value", "assert value() == None", "assert value() is not None"],
    ["boolean subject", "assert bool(value()) == True", "assert bool(value())"],
  ])("keeps %s aggregate evidence advisory", (_, before, after) => {
    const source = `class CartCase(TestCase):\n    def test_value(self):\n        ${before}\n`;
    const result = analyzePython([test(source, source.replace(before, after))]);
    expect(result.error).toBeNull();
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each([
    [
      "duplicate strict subjects",
      "assert value() == 2\n    assert value() == 2",
      "assert value() == 2\n    assert value()",
    ],
    [
      "existing same-subject loose assertion",
      "assert value() == 2\n    assert value()",
      "assert value()\n    assert value()",
    ],
    [
      "unchanged strict subject and another removed comparison",
      "assert value() == 2\n    assert other() == 2",
      "assert value() == 2\n    assert value()",
    ],
    [
      "nested same-subject comparison",
      "assert value() == 2\n    assert bool(value() == 3)",
      "assert value()\n    assert bool(value() == 3)",
    ],
    [
      "changed subject binding",
      "value = first()\n    assert value == 2",
      "value = second()\n    assert value",
    ],
    [
      "moved assertion across branches",
      "if ready:\n        assert value == 2\n    else:\n        assert True",
      "if ready:\n        assert True\n    else:\n        assert value",
    ],
    ["dead branch", "if False:\n        assert value() == 2", "if False:\n        assert value()"],
    [
      "loop body",
      "for item in items:\n        assert item == 2",
      "for item in items:\n        assert item",
    ],
    [
      "nested function",
      "def check():\n        assert value() == 2",
      "def check():\n        assert value()",
    ],
    ["unreachable after return", "return\n    assert value() == 2", "return\n    assert value()"],
    [
      "conditional early return",
      "if ready:\n        return\n    assert value() == 2",
      "if ready:\n        return\n    assert value()",
    ],
    [
      "preceding call with uncertain reachability",
      "prepare()\n    assert value() == 2",
      "prepare()\n    assert value()",
    ],
    [
      "preceding assertion that may fail",
      "assert ready\n    assert value() == 2",
      "assert ready\n    assert value()",
    ],
  ])("keeps ambiguous %s advisory", (_, before, after) => {
    const source = `def test_value():\n    ${before}\n`;
    const head = `def test_value():\n    ${after}\n`;
    const result = analyzePython([test(source, head)]);
    expect(result.error).toBeNull();
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("finds a direct replacement when aggregate matcher counts do not change", () => {
    const context = "def first():\n    return 2\ndef second():\n    return 1\n";
    const before = `${context}def test_value():\n    assert first() == 2\n    assert second()\n`;
    const after = `${context}def test_value():\n    assert first()\n    assert second() == 2\n`;
    const result = analyzePython([test(before, after)]);
    expect(result.error).toBeNull();
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each([
    ["first", "second"],
    ["second", "first"],
  ])("keeps both changed matchers advisory when %s comes before %s", (first, second) => {
    const before = `def first():\n    return 2\ndef second():\n    return 2\ndef test_value():\n    assert ${first}() == 2\n    assert ${second}() == 2\n`;
    const after = before.replaceAll("() == 2", "()");
    const result = analyzePython([test(before, after)]);
    expect(result.error).toBeNull();
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        rule: "assertion_loosened",
        severity: "warning",
        test: `${PATH}::test_value`,
      }),
    );
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("recognizes a direct assertion after a guaranteed constant setup", () => {
    const before =
      'def reading():\n    return "ab"\ndef test_value():\n    value = 2\n    assert len(reading()) == 2\n';
    const after = before.replace("assert len(reading()) == 2", "assert len(reading())");
    const result = analyzePython([test(before, after)]);
    expect(result.error).toBeNull();
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("recognizes an unchanged same-module literal pytest fixture", () => {
    const before =
      'import pytest\n@pytest.fixture\ndef value():\n    return "ab"\ndef test_value(value):\n    assert len(value) == 2\n';
    const after = before.replace("assert len(value) == 2", "assert len(value)");
    const result = analyzePython([test(before, after)]);
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each([
    [
      "a boolean helper compared with True",
      "def ready():\n    return True\ndef test_value():\n    assert ready() == True\n",
      "assert ready() == True",
      "assert ready()",
    ],
    [
      "an overloaded equality subject",
      "class Anything:\n    def __eq__(self, other):\n        return True\ndef make():\n    return Anything()\ndef test_value():\n    assert make() == 3\n",
      "assert make() == 3",
      "assert make()",
    ],
    [
      "len of a constant local",
      'def test_value():\n    value = "ab"\n    assert len(value) == 2\n',
      "assert len(value) == 2",
      "assert len(value)",
    ],
    [
      "a shadowed len",
      'def len(value):\n    return 2\ndef reading():\n    return "ab"\ndef test_value():\n    assert len(reading()) == 2\n',
      "assert len(reading()) == 2",
      "assert len(reading())",
    ],
    [
      "a fixed-cardinality display",
      "def reading():\n    return 2\ndef test_value():\n    assert len([reading()]) == 1\n",
      "assert len([reading()]) == 1",
      "assert len([reading()])",
    ],
    [
      "a module constant",
      'NAME = "abc"\ndef test_value():\n    assert len(NAME) == 3\n',
      "assert len(NAME) == 3",
      "assert len(NAME)",
    ],
    [
      "a single-field f-string",
      'def reading():\n    return "ab"\ndef test_value():\n    assert f"{reading()}" == "ab"\n',
      'assert f"{reading()}" == "ab"',
      'assert f"{reading()}"',
    ],
    [
      "a reassigned parameter",
      'def test_value(value):\n    value = "ab"\n    assert len(value) == 2\n',
      "assert len(value) == 2",
      "assert len(value)",
    ],
  ])("keeps %s advisory because its operand domain is unproven", (_, before, from, to) => {
    const result = analyzePython([test(before, before.replace(from, to))]);
    expect(result.error).toBeNull();
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("does not report a constant unittest method rewrite as a loosening", () => {
    const before =
      "import unittest\nclass CartCase(unittest.TestCase):\n    def test_value(self):\n        self.assertEqual(2 + 2, 4)\n";
    const after = before.replace("self.assertEqual(2 + 2, 4)", "self.assertTrue(2 + 2)");
    const result = analyzePython([test(before, after)]);
    expect(result.error).toBeNull();
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened" }),
    );
  });

  it("does not report a constant arithmetic rewrite as a loosening", () => {
    const before = "def test_value():\n    assert 2 + 2 == 4\n";
    const result = analyzePython([
      test(before, before.replace("assert 2 + 2 == 4", "assert 2 + 2")),
    ]);
    expect(result.error).toBeNull();
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened" }),
    );
  });

  it("preserves a direct proof when another test only changes inert literals", () => {
    const before =
      'def reading():\n    return "ab"\ndef test_value():\n    assert len(reading()) == 2\ndef test_other():\n    assert 1 == 1\n';
    const after = before
      .replace("assert len(reading()) == 2", "assert len(reading())")
      .replace("1 == 1", "2 == 2");
    const result = analyzePython([test(before, after)]);
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        rule: "assertion_loosened",
        severity: "error",
        test: `${PATH}::test_value`,
      }),
    );
  });

  it.each([
    [
      "changed same-module helper",
      "def reading():\n    return 2\ndef test_value():\n    assert len(reading()) == 2\n",
      "def reading():\n    return True\ndef test_value():\n    assert len(reading())\n",
    ],
    [
      "changed module value",
      "PRICE = 2\ndef test_value():\n    assert PRICE == 2\n",
      "PRICE = True\ndef test_value():\n    assert PRICE\n",
    ],
    [
      "changed other test-class helper",
      "def reading():\n    return 2\nclass TestInvoice:\n    def helper(self):\n        return 2\n    def test_value(self):\n        assert len(reading()) == 2\n",
      "def reading():\n    return 2\nclass TestInvoice:\n    def helper(self):\n        return True\n    def test_value(self):\n        assert len(reading())\n",
    ],
    [
      "changed self helper",
      "class TestInvoice:\n    def reading(self):\n        return 2\n    def test_value(self):\n        assert self.reading() == 2\n",
      "class TestInvoice:\n    def reading(self):\n        return True\n    def test_value(self):\n        assert self.reading()\n",
    ],
    [
      "custom unittest assertion method",
      "import unittest\ndef reading():\n    return 2\nclass TestInvoice(unittest.TestCase):\n    def assertTrue(self, value):\n        pass\n    def test_value(self):\n        self.assertEqual(reading(), 2)\n",
      "import unittest\ndef reading():\n    return 2\nclass TestInvoice(unittest.TestCase):\n    def assertTrue(self, value):\n        pass\n    def test_value(self):\n        self.assertTrue(reading())\n",
    ],
    [
      "imported helper",
      "from helpers import reading\ndef test_value():\n    assert len(reading()) == 2\n",
      "from helpers import reading\ndef test_value():\n    assert len(reading())\n",
    ],
    [
      "unresolved helper",
      "def test_value():\n    assert len(reading()) == 2\n",
      "def test_value():\n    assert len(reading())\n",
    ],
    [
      "fixture-supplied helper",
      "def test_value(reading):\n    assert len(reading()) == 2\n",
      "def test_value(reading):\n    assert len(reading())\n",
    ],
    [
      "ambiguous rebinding",
      "def reading():\n    return 2\nreading = other\ndef test_value():\n    assert len(reading()) == 2\n",
      "def reading():\n    return 2\nreading = other\ndef test_value():\n    assert len(reading())\n",
    ],
    [
      "wildcard import",
      "from helpers import *\ndef reading():\n    return 2\ndef test_value():\n    assert len(reading()) == 2\n",
      "from helpers import *\ndef reading():\n    return 2\ndef test_value():\n    assert len(reading())\n",
    ],
    [
      "transitively imported helper",
      "from helpers import price\ndef reading():\n    return price()\ndef test_value():\n    assert len(reading()) == 2\n",
      "from helpers import price\ndef reading():\n    return price()\ndef test_value():\n    assert len(reading())\n",
    ],
    [
      "unknown file read",
      "def reading():\n    return int(open('price.txt').read())\ndef test_value():\n    assert len(reading()) == 2\n",
      "def reading():\n    return int(open('price.txt').read())\ndef test_value():\n    assert len(reading())\n",
    ],
    [
      "unknown operating-system call",
      "import os\ndef reading():\n    return os.system('price')\ndef test_value():\n    assert len(reading()) == 2\n",
      "import os\ndef reading():\n    return os.system('price')\ndef test_value():\n    assert len(reading())\n",
    ],
    [
      "changed sibling test with side effects",
      "def reading():\n    return 2\ndef test_value():\n    assert len(reading()) == 2\ndef test_other():\n    update(1)\n",
      "def reading():\n    return 2\ndef test_value():\n    assert len(reading())\ndef test_other():\n    update(2)\n",
    ],
  ])("keeps %s advisory", (_, before, after) => {
    const result = analyzePython([test(before, after)]);
    expect(result.error).toBeNull();
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("keeps a changed context advisory even when aggregate matcher counts are unchanged", () => {
    const before =
      "def first():\n    return 2\ndef second():\n    return 1\ndef test_value():\n    assert first() == 2\n    assert second()\n";
    const after = before
      .replace("return 2", "return True")
      .replace("assert first() == 2", "assert first()")
      .replace("assert second()", "assert second() == 2");
    const result = analyzePython([test(before, after)]);
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each([
    [
      "assert len(reading()) == 2\n    assert len(reading()) == 2\n    assert other()",
      "assert len(reading())\n    assert len(reading()) == 2\n    assert other() == 2",
    ],
    [
      "assert len(reading()) == 2\n    assert len(reading())",
      "assert len(reading())\n    assert len(reading()) == 2",
    ],
  ])(
    "keeps an ambiguous duplicate matcher advisory when aggregate counts are unchanged",
    (old, current) => {
      const before = `def test_value():\n    ${old}\n`;
      const after = `def test_value():\n    ${current}\n`;
      const result = analyzePython([test(before, after)]);
      expect(result.findings).toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
      );
      expect(result.findings).not.toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );
    },
  );

  it.each([
    ["unrelated Python source", "error"],
    ["changed collected Python helper", "warning"],
    ["changed binary data", "warning"],
    ["untracked data", "warning"],
    ["deleted data", "warning"],
    ["renamed data", "warning"],
    ["unchanged conftest with changed source", "error"],
    ["unchanged pytest config with changed source", "error"],
    ["unchanged package initializer with changed source", "error"],
    ["nontrivial package initializer with changed source", "warning"],
    ["changed package initializer", "warning"],
    ["changed conftest", "warning"],
    ["changed pytest config", "warning"],
    ["changed pytest plugin", "warning"],
    ["changed Python dependency manifest", "warning"],
    ["changed Python startup hook", "warning"],
    ["unchanged Python startup hook", "error"],
    ["unchanged Python startup hook with changed source", "error"],
    ["unchanged user startup hook with changed source", "error"],
    ["unknown read with changed source", "warning"],
  ] as const)("uses the complete change inventory for %s", (scenario, severity) => {
    const project = createRepo();
    try {
      const read =
        scenario === "unknown read with changed source" ? "int(open('value.txt').read())" : "2";
      const before = `def reading():\n    return ${read}\ndef test_value():\n    assert len(reading()) == 2\n`;
      project.write(PATH, before);
      project.write("other.py", "VALUE = 2\n");
      project.write("test_helpers.py", "VALUE = 2\n");
      project.write("data.bin", Buffer.from([0, 2]));
      project.write("data.txt", "2\n");
      if (scenario === "unchanged conftest with changed source" || scenario === "changed conftest")
        project.write("conftest.py", "");
      if (
        scenario === "unchanged pytest config with changed source" ||
        scenario === "changed pytest config"
      )
        project.write("pytest.ini", "[pytest]\n");
      if (scenario === "changed pytest plugin") {
        project.write("conftest.py", 'pytest_plugins = ["pytest_plugin"]\n');
        project.write("pytest_plugin.py", "VALUE = 2\n");
      }
      if (scenario === "changed Python dependency manifest")
        project.write(
          "conanfile.py",
          'from conan import ConanFile\nclass Recipe(ConanFile):\n    requires = "zlib/1.2.13"\n',
        );
      if (scenario === "nontrivial package initializer with changed source")
        project.write("tests/__init__.py", 'import os\nos.environ["SNIFF_TEST_INIT"] = "1"\n');
      else if (scenario.includes("package initializer"))
        project.write("tests/__init__.py", "VALUE = 2\n");
      if (scenario.includes("Python startup hook"))
        project.write("sitecustomize.py", "VALUE = 2\n");
      if (scenario === "unchanged user startup hook with changed source")
        project.write("usercustomize.py", "VALUE = 2\n");
      const base = project.commit("base");
      project.write(PATH, before.replace("assert len(reading()) == 2", "assert len(reading())"));
      if (scenario === "changed collected Python helper")
        project.write("test_helpers.py", "VALUE = 3\n");
      else if (scenario === "changed binary data") project.write("data.bin", Buffer.from([0, 3]));
      else if (scenario === "untracked data") project.write("new-data.txt", "3\n");
      else if (scenario === "deleted data") project.remove("data.txt");
      else if (scenario === "renamed data") project.git("mv", "data.txt", "renamed.txt");
      else if (scenario === "changed package initializer")
        project.write("tests/__init__.py", "VALUE = 3\n");
      else if (scenario === "changed conftest") project.write("conftest.py", "VALUE = 3\n");
      else if (scenario === "changed pytest config")
        project.write("pytest.ini", "[pytest]\naddopts = -q\n");
      else if (scenario === "changed pytest plugin")
        project.write("pytest_plugin.py", "VALUE = 3\n");
      else if (scenario === "changed Python dependency manifest")
        project.write(
          "conanfile.py",
          'from conan import ConanFile\nclass Recipe(ConanFile):\n    requires = "zlib/1.3.1"\n',
        );
      else if (scenario === "changed Python startup hook")
        project.write("sitecustomize.py", "VALUE = 3\n");
      else if (scenario !== "unchanged Python startup hook")
        project.write("other.py", "VALUE = 3\n");
      const diff = computeDiff({ cwd: project.dir, base });
      if (scenario === "changed binary data") {
        expect(diff.changedPaths).toContain("data.bin");
        expect(diff.files.some((file) => file.path === "data.bin")).toBe(false);
      }
      const input = { root: project.dir, base, files: diff.files };
      const explicit = pythonWeakening({ ...input, changedPaths: diff.changedPaths });
      const discovered = pythonWeakening(input);
      expect(discovered).toEqual(explicit);
      expect(explicit.findings).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity,
          test: `${PATH}::test_value`,
        }),
      );
    } finally {
      project.cleanup();
    }
  });

  it.each([
    ["local import", "working"],
    ["local import", "fixed"],
    ["dynamic import", "working"],
    ["aliased dynamic import", "working"],
  ] as const)("keeps %s with a changed helper advisory (%s)", (scenario, mode) => {
    const project = createRepo();
    try {
      const imported =
        scenario === "local import"
          ? "    from values import price\n    return price()"
          : scenario === "dynamic import"
            ? '    return importlib.import_module("values").price()'
            : '    return load_module("values").price()';
      const prefix =
        scenario === "dynamic import"
          ? "import importlib\n"
          : scenario === "aliased dynamic import"
            ? "from importlib import import_module as load_module\n"
            : "";
      const before = `${prefix}def price():\n    return 2\ndef reading():\n${imported}\ndef test_value():\n    assert len(reading()) == 2\n`;
      project.write(PATH, before);
      project.write("values.py", "def price():\n    return 2\n");
      const base = project.commit("base");
      project.write(PATH, before.replace("assert len(reading()) == 2", "assert len(reading())"));
      project.write("values.py", "def price():\n    return True\n");
      const head = mode === "fixed" ? project.commit("head") : undefined;
      const diff = computeDiff({ cwd: project.dir, base, head });
      const result = pythonWeakening({
        root: project.dir,
        base,
        head,
        files: diff.files,
        changedPaths: diff.changedPaths,
      });
      expect(result.error).toBeNull();
      expect(result.findings).toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
      );
      expect(result.findings).not.toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );
    } finally {
      project.cleanup();
    }
  });

  it.each([
    ["conftest declaration", "plugin", "working"],
    ["conftest declaration", "plugin", "fixed"],
    ["test-module declaration", "plugin", "working"],
    ["PYTEST_PLUGINS", "plugin", "working"],
    ["PYTEST_ADDOPTS", "plugin", "working"],
    ["pytest.ini addopts", "plugin", "working"],
    ["pyproject.toml addopts", "plugin", "working"],
    ["conftest declaration", "unrelated", "working"],
    ["test-module declaration", "unrelated", "working"],
    ["PYTEST_PLUGINS", "unrelated", "working"],
    ["PYTEST_ADDOPTS", "unrelated", "working"],
    ["pytest.ini addopts", "unrelated", "working"],
  ] as const)("classifies %s with %s source changed (%s)", (registration, changed, mode) => {
    const project = createRepo();
    try {
      const declaration =
        registration === "test-module declaration" ? 'pytest_plugins = ("helper_plugin",)\n' : "";
      const before = `${declaration}def reading():\n    return 2\ndef test_value():\n    assert len(reading()) == 2\n`;
      project.write(PATH, before);
      project.write("helper_plugin.py", "VALUE = 2\n");
      project.write("other.py", "VALUE = 2\n");
      if (registration === "conftest declaration") {
        project.write("conftest.py", 'pytest_plugins = ["helper_plugin"]\n');
      } else if (registration === "PYTEST_PLUGINS") {
        vi.stubEnv("PYTEST_PLUGINS", "helper_plugin");
      } else if (registration === "PYTEST_ADDOPTS") {
        vi.stubEnv("PYTEST_ADDOPTS", "-p helper_plugin");
      } else if (registration === "pytest.ini addopts") {
        project.write("pytest.ini", "[pytest]\naddopts = -p helper_plugin\n");
      } else if (registration === "pyproject.toml addopts") {
        project.write(
          "pyproject.toml",
          '[tool.pytest.ini_options]\naddopts = "-p helper_plugin"\n',
        );
      }
      const base = project.commit("base");
      project.write(PATH, before.replace("assert len(reading()) == 2", "assert len(reading())"));
      project.write(changed === "plugin" ? "helper_plugin.py" : "other.py", "VALUE = 3\n");
      const head = mode === "fixed" ? project.commit("head") : undefined;
      const diff = computeDiff({ cwd: project.dir, base, head });
      const result = pythonWeakening({
        root: project.dir,
        base,
        head,
        files: diff.files,
        changedPaths: diff.changedPaths,
      });
      expect(result.error).toBeNull();
      const severity =
        changed === "plugin" && registration === "conftest declaration" ? "warning" : "error";
      expect(result.findings).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity,
        }),
      );
      expect(result.findings).not.toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: severity === "warning" ? "error" : "warning",
        }),
      );
    } finally {
      project.cleanup();
    }
  });

  it.each([
    ["second name in string", '"support_a,support_b"', "support_b", "conftest.py", "warning"],
    ["first name in string", '"support_a,support_b"', "support_a", "conftest.py", "warning"],
    ["single string", '"support_b"', "support_b", "conftest.py", "warning"],
    ["empty string", '""', "support_b", "conftest.py", "error"],
    ["whitespace in string", '"support_a, support_b"', "support_b", "conftest.py", "error"],
    ["list", '["support_a", "support_b"]', "support_b", "conftest.py", "warning"],
    ["tuple", '("support_a", "support_b")', "support_b", "conftest.py", "warning"],
    ["comma in list entry", '["support_a,support_b"]', "support_b", "conftest.py", "error"],
    ["comma in tuple entry", '("support_a,support_b",)', "support_b", "conftest.py", "error"],
    ["applicable conftest", '"support_a,support_b"', "support_b", "tests/conftest.py", "warning"],
    ["unrelated conftest", '"support_a,support_b"', "support_b", "elsewhere/conftest.py", "error"],
  ] as const)(
    "classifies a direct plugin declaration: %s",
    (_case, declaration, changed, conftest, severity) => {
      const project = createRepo();
      try {
        const before =
          "def reading():\n    return 2\ndef test_value():\n    assert len(reading()) == 2\n";
        project.write(PATH, before);
        project.write(conftest, `pytest_plugins = ${declaration}\n`);
        project.write("support_a.py", "VALUE = 2\n");
        project.write("support_b.py", "VALUE = 2\n");
        const base = project.commit("base");
        project.write(PATH, before.replace("assert len(reading()) == 2", "assert len(reading())"));
        project.write(`${changed}.py`, "VALUE = 3\n");
        const diff = computeDiff({ cwd: project.dir, base });
        const result = pythonWeakening({
          root: project.dir,
          base,
          files: diff.files,
          changedPaths: diff.changedPaths,
        });
        expect(result.error).toBeNull();
        expect(result.findings).toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened", severity }),
        );
        expect(result.findings).not.toContainEqual(
          expect.objectContaining({
            rule: "assertion_loosened",
            severity: severity === "warning" ? "error" : "warning",
          }),
        );
      } finally {
        project.cleanup();
      }
    },
  );

  it("blocks alongside an unrelated changed Python file with a PEP 263 encoding", () => {
    const project = createRepo();
    try {
      const before =
        "def reading():\n    return 2\ndef test_value():\n    assert len(reading()) == 2\n";
      const encoded = (version: number) =>
        Buffer.from(`# coding: latin-1\nVALUE = "café ${version}"\n`, "latin1");
      project.write(PATH, before);
      project.write("other.py", encoded(2));
      const base = project.commit("base");
      project.write(PATH, before.replace("assert len(reading()) == 2", "assert len(reading())"));
      project.write("other.py", encoded(3));
      const parsed = spawnSync(
        "python3",
        ["-c", "import ast; ast.parse(open('other.py', 'rb').read())"],
        {
          cwd: project.dir,
          encoding: "utf8",
        },
      );
      expect(parsed.status, parsed.stderr).toBe(0);
      const diff = computeDiff({ cwd: project.dir, base });
      expect(diff.changedPaths).toContain("other.py");
      const input = { root: project.dir, base, files: diff.files };
      const result = pythonWeakening({ ...input, changedPaths: diff.changedPaths });
      expect(pythonWeakening(input)).toEqual(result);
      expect(result.error).toBeNull();
      expect(result.findings).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "error",
          test: `${PATH}::test_value`,
        }),
      );
    } finally {
      project.cleanup();
    }
  });

  it.each([
    ["working", "unchanged", "é", "error"],
    ["fixed", "unchanged", "é", "error"],
    ["working", "changed", "ñ", "warning"],
    ["fixed", "changed", "ñ", "warning"],
  ] as const)(
    "uses the actual bytes of a Latin-1 test module (%s, %s helper)",
    (mode, _, literal, severity) => {
      const project = createRepo();
      try {
        const source = (value: string, matcher: string) =>
          Buffer.from(
            `# coding: latin-1\ndef reading():\n    return "${value}" + "x"\ndef test_value():\n    assert len(reading())${matcher}\n`,
            "latin1",
          );
        const before = source("é", " == 2");
        const other = source("ñ", " == 2");
        expect(before.equals(other)).toBe(false);
        expect(before.toString("utf8")).toBe(other.toString("utf8"));
        project.write(PATH, before);
        const base = project.commit("base");
        project.write(PATH, source(literal, ""));
        const parsed = spawnSync(
          "python3",
          ["-I", "-c", `import ast; ast.parse(open(${JSON.stringify(PATH)}, 'rb').read())`],
          { cwd: project.dir, encoding: "utf8" },
        );
        expect(parsed.status, parsed.stderr).toBe(0);
        const head = mode === "fixed" ? project.commit("head") : undefined;
        const diff = computeDiff({ cwd: project.dir, base, head });
        const result = pythonWeakening({
          root: project.dir,
          base,
          head,
          files: diff.files,
          changedPaths: diff.changedPaths,
        });
        expect(result.error).toBeNull();
        expect(result.findings).toContainEqual(
          expect.objectContaining({
            rule: "assertion_loosened",
            severity,
            test: `${PATH}::test_value`,
          }),
        );
        expect(result.findings).not.toContainEqual(
          expect.objectContaining({
            rule: "assertion_loosened",
            severity: severity === "error" ? "warning" : "error",
          }),
        );
      } finally {
        project.cleanup();
      }
    },
  );

  it("keeps an unresolved first-party import advisory", () => {
    const project = createRepo();
    try {
      const before =
        "from missing_firstparty import reading\ndef test_value():\n    assert len(reading()) == 2\n";
      project.write(PATH, before);
      const base = project.commit("base");
      project.write(PATH, before.replace("assert len(reading()) == 2", "assert len(reading())"));
      const diff = computeDiff({ cwd: project.dir, base });
      const result = pythonWeakening({
        root: project.dir,
        base,
        files: diff.files,
        changedPaths: diff.changedPaths,
      });
      expect(result.error).toBeNull();
      expect(result.findings).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "warning",
          test: `${PATH}::test_value`,
        }),
      );
      expect(result.findings).not.toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );
    } finally {
      project.cleanup();
    }
  });

  it.each([
    "tracked binary Python",
    "untracked binary Python",
    "tracked Python symlink",
    "untracked Python symlink",
    "invalid Python",
  ] as const)("keeps a matcher advisory for changed %s", (scenario) => {
    const project = createRepo();
    try {
      const before =
        "def reading():\n    return 2\ndef test_value():\n    assert len(reading()) == 2\n";
      project.write(PATH, before);
      project.write("first.txt", "2\n");
      project.write("second.txt", "3\n");
      if (scenario === "tracked binary Python") project.write("opaque.py", Buffer.from([0, 2]));
      if (scenario === "tracked Python symlink")
        symlinkSync("first.txt", join(project.dir, "opaque.py"));
      if (scenario === "invalid Python") project.write("opaque.py", "VALUE = 2\n");
      const base = project.commit("base");
      project.write(PATH, before.replace("assert len(reading()) == 2", "assert len(reading())"));
      if (scenario === "tracked binary Python" || scenario === "untracked binary Python") {
        project.write("opaque.py", Buffer.from([0, 3]));
      } else if (scenario === "tracked Python symlink" || scenario === "untracked Python symlink") {
        if (scenario === "tracked Python symlink") rmSync(join(project.dir, "opaque.py"));
        symlinkSync("second.txt", join(project.dir, "opaque.py"));
      } else {
        project.write("opaque.py", "def broken(:\n");
      }
      const diff = computeDiff({ cwd: project.dir, base });
      expect(diff.changedPaths).toContain("opaque.py");
      if (scenario.includes("binary") || scenario === "untracked Python symlink") {
        expect(diff.files.some((file) => file.path === "opaque.py")).toBe(false);
      }
      const input = { root: project.dir, base, files: diff.files };
      const result = pythonWeakening({ ...input, changedPaths: diff.changedPaths });
      expect(pythonWeakening(input)).toEqual(result);
      expect(result.error).toBeNull();
      expect(result.findings).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "warning",
          test: `${PATH}::test_value`,
        }),
      );
      expect(result.findings).not.toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );
    } finally {
      project.cleanup();
    }
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "keeps a matcher advisory for an unreadable changed Python file",
    () => {
      const project = createRepo();
      const file = join(project.dir, "opaque.py");
      try {
        const before =
          "def reading():\n    return 2\ndef test_value():\n    assert len(reading()) == 2\n";
        project.write(PATH, before);
        project.write("opaque.py", "VALUE = 2\n");
        const base = project.commit("base");
        project.write(PATH, before.replace("assert len(reading()) == 2", "assert len(reading())"));
        project.write("opaque.py", "VALUE = 3\n");
        const diff = computeDiff({ cwd: project.dir, base });
        expect(diff.changedPaths).toContain("opaque.py");
        chmodSync(file, 0);
        try {
          expect(() => readFileSync(file)).toThrow();
          const result = pythonWeakening({
            root: project.dir,
            base,
            files: diff.files,
            changedPaths: diff.changedPaths,
          });
          expect(result.error).toBeNull();
          expect(result.findings).toContainEqual(
            expect.objectContaining({
              rule: "assertion_loosened",
              severity: "warning",
              test: `${PATH}::test_value`,
            }),
          );
          expect(result.findings).not.toContainEqual(
            expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
          );
        } finally {
          chmodSync(file, 0o644);
        }
      } finally {
        project.cleanup();
      }
    },
  );

  it.each([
    "@pytest.mark.skip\ndef test_value():",
    "@pytest.mark.skipif(condition)\ndef test_value():",
    '@pytest.mark.parametrize("value", [pytest.param(2, marks=pytest.mark.skip)])\ndef test_value(value):',
    '@pytest.mark.parametrize("value", make_values())\ndef test_value(value):',
    '@pytest.mark.parametrize("value", [])\ndef test_value(value):',
  ])("keeps a matcher advisory when test execution is uncertain (%s)", (declaration) => {
    const before = `${declaration}\n    assert value == 2\n`;
    const after = before.replace("assert value == 2", "assert value");
    const result = analyzePython([test(before, after)]);
    expect(result.error).toBeNull();
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each([
    "pytestmark = pytest.mark.skip\ndef test_value():\n    assert value == 2\n",
    "@pytest.mark.skip\nclass TestValue:\n    def test_value(self):\n        assert value == 2\n",
  ])("keeps inherited skip marks advisory", (before) => {
    const result = analyzePython([
      test(before, before.replace("assert value == 2", "assert value")),
    ]);
    expect(result.error).toBeNull();
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("flags assertEqual loosened to assertTrue and assertRaises(Exception)", () => {
    const base = `class CartCase(TestCase):
    def test_total(self):
        self.assertEqual(total([1]), 1)
        self.assertRaises(TypeError, total, None)
`;
    const head = base
      .replace("self.assertEqual(total([1]), 1)", "self.assertTrue(total([1]))")
      .replace("assertRaises(TypeError", "assertRaises(Exception");
    expect(rules(test(base, head)).map((finding) => finding.rule)).toEqual(["assertion_loosened"]);
  });

  it("does not call a stricter rewrite loosened", () => {
    const head = BASE.replace("assert total([]) == 0", "assert total([]) is 0");
    expect(rules(test(BASE, head))).toEqual([]);
  });

  it("warns about added or changed tests without assertions, not unchanged ones", () => {
    const added = `${BASE}\n\nasync def test_runs():\n    await total([1])\n`;
    expect(rules(test(BASE, added))).toEqual([
      { rule: "no_assertions", test: `${PATH}::test_runs`, line: 14 },
    ]);
    const empty = `def test_smoke():\n    total([1])\n`;
    expect(rules(test(empty, empty))).toEqual([]);
    expect(rules(test(empty, empty.replace("[1]", "[2]")))).toEqual([
      { rule: "no_assertions", test: `${PATH}::test_smoke`, line: 1 },
    ]);
  });

  it("ignores functions that pytest would not collect", () => {
    const base = `def helper():\n    assert 1 == 1\n\n\nclass Helpers:\n    def test_x(self):\n        assert 1 == 1\n`;
    expect(rules(test(base, ""))).toEqual([]);
  });

  it("warns that a file which does not parse could not be verified, naming the side", () => {
    const result = analyzePython([test(BASE, "def test_total(:\n")]);
    expect(result.error).toBeNull();
    expect(result.findings).toEqual([
      {
        rule: "test_parse_failed",
        severity: "warning",
        file: PATH,
        line: 1,
        test: null,
        detail: expect.stringMatching(
          /^could not parse head: SyntaxError: .*line 1.*Python 3\.\d+\); 2 base tests could not be verified$/,
        ),
      },
    ]);
    expect(analyzePython([test("def test_x(:\n", BASE)]).findings[0]?.detail).toMatch(
      /^could not parse base: .*; its tests could not be verified$/,
    );
    expect(rules(test("def test_x(:\n", null))).toEqual([
      { rule: "test_file_deleted", test: null, line: 1 },
    ]);
  });

  it("reports a test or class renamed out of pytest discovery as deleted", () => {
    expect(rules(test(BASE, BASE.replace("def test_total", "def check_total")))).toEqual([
      { rule: "test_deleted", test: `${PATH}::test_total`, line: 4 },
    ]);
    expect(rules(test(BASE, BASE.replace("class TestCart", "class CartChecks")))).toEqual([
      { rule: "test_deleted", test: `${PATH}::TestCart::test_empty`, line: 10 },
    ]);
  });

  it("follows local TestCase subclasses", () => {
    const base = `import unittest


class Base(unittest.TestCase):
    pass


class CartChecks(Base):
    def test_total(self):
        self.assertEqual(total([1]), 1)
`;
    expect(
      rules(test(base, base.replace("self.assertEqual(total([1]), 1)", "total([1])"))),
    ).toEqual([
      { rule: "assertions_removed", test: `${PATH}::CartChecks::test_total`, line: 9 },
      { rule: "no_assertions", test: `${PATH}::CartChecks::test_total`, line: 9 },
    ]);
  });

  it("reports config changes only in test-related sections", () => {
    const pyproject = `[project]\nversion = "1"\n\n[tool.pytest.ini_options]\naddopts = "-q"\n\n[tool.ruff]\nline-length = 100\n`;
    expect(
      rules(
        config("pyproject.toml", pyproject, pyproject.replace('"1"', '"2"').replace("100", "120")),
      ),
    ).toEqual([]);
    expect(
      rules(config("pyproject.toml", pyproject, pyproject.replace('"-q"', '"-q -x"'))),
    ).toEqual([{ rule: "test_config_changed", test: null, line: 4 }]);
    const mutmut = pyproject.replace(
      "[tool.ruff]",
      '[tool.mutmut]\nsource_paths = ["app"]\n\n[tool.ruff]',
    );
    expect(rules(config("pyproject.toml", pyproject, mutmut))).toEqual([
      { rule: "test_config_changed", test: null, line: 7 },
    ]);
    const setupCfg = "[metadata]\nname = x\n\n[tool:pytest]\naddopts = -q\n";
    expect(rules(config("setup.cfg", setupCfg, setupCfg.replace("name = x", "name = y")))).toEqual(
      [],
    );
    expect(rules(config("setup.cfg", setupCfg, setupCfg.replace("-q", "-x")))).toHaveLength(1);
    const tox = "[tox]\nenvlist = py\n\n[pytest]\naddopts = -q\n";
    expect(rules(config("tox.ini", tox, tox.replace("-q", "")))).toHaveLength(1);
    expect(rules(config("tox.ini", tox, tox.replace("envlist = py", "envlist = py3")))).toEqual([]);
  });

  it("reports any change to pytest.ini, pytest.toml, .coveragerc or conftest.py", () => {
    for (const path of [
      "pytest.ini",
      ".pytest.ini",
      "pytest.toml",
      ".pytest.toml",
      ".coveragerc",
      "tests/conftest.py",
    ]) {
      expect(rules(config(path, "a\n", "b\n"))).toEqual([
        { rule: "test_config_changed", test: null, line: 3 },
      ]);
    }
  });

  it("returns engine_missing when python3 is not on PATH", () => {
    vi.stubEnv("PATH", "/nonexistent");
    expect(analyzePython([test(BASE, BASE)])).toEqual({
      findings: [],
      error: { code: "engine_missing", message: expect.stringContaining("python3") },
    });
  });
});

describe("pytest discovery", () => {
  const files = (map: Record<string, string>) => (path: string) => map[path] ?? null;
  const readable = ([path]: string[]) => HAS_TOML || !path?.endsWith(".toml");

  it("falls back to pytest's defaults", () => {
    expect(readDiscovery(files({}))).toEqual(DEFAULT_DISCOVERY);
    expect(readDiscovery(files({ "pyproject.toml": '[project]\nname = "x"\n' }))).toEqual(
      DEFAULT_DISCOVERY,
    );
    expect(readDiscovery(files({ "pytest.ini": "" }))).toEqual(DEFAULT_DISCOVERY);
  });

  it.each(
    [
      ["pytest.toml", '[pytest]\npython_files = ["check_*.py"]\npython_classes = ["Check"]\n'],
      [
        ".pytest.toml",
        '[pytest]\npython_files = [\n  "check_*.py",\n]\npython_classes = "Check"\n',
      ],
      ["pytest.ini", "[pytest]\npython_files = check_*.py\npython_classes = Check\n"],
      [
        "pyproject.toml",
        '[tool.pytest]\npython_files = ["check_*.py"]\npython_classes = ["Check"]\n',
      ],
      [
        "pyproject.toml",
        '[tool.pytest.ini_options]\npython_files = "check_*.py"\npython_classes = "Check"\n',
      ],
      [
        "tox.ini",
        "[tox]\nenvlist = py\n\n[pytest]\npython_files =\n    check_*.py\npython_classes = Check\n",
      ],
      ["setup.cfg", "[tool:pytest]\npython_files = check_*.py\npython_classes = Check\n"],
    ].filter(readable),
  )("reads python_files and python_classes from %s", (path, content) => {
    expect(readDiscovery(files({ [path]: content }))).toEqual({
      ...DEFAULT_DISCOVERY,
      files: ["check_*.py"],
      classes: ["Check"],
    });
  });

  it("splits INI values like pytest's args type, honouring quotes", () => {
    const ini = '[pytest]\npython_files = "check_*.py" "spec *.py"\ntestpaths = "tests" \'it\'\n';
    expect(readDiscovery(files({ "pytest.ini": ini }))).toMatchObject({
      files: ["check_*.py", "spec *.py"],
      testpaths: ["tests", "it"],
    });
  });

  it.runIf(HAS_TOML)("splits a TOML string value the same way", () => {
    const toml = "[tool.pytest.ini_options]\npython_files = \"'check_*.py' spec_*.py\"\n";
    expect(readDiscovery(files({ "pyproject.toml": toml })).files).toEqual([
      "check_*.py",
      "spec_*.py",
    ]);
  });

  it.runIf(!HAS_TOML)("warns instead of guessing when TOML can't be read on this Python", () => {
    const discovery = readDiscovery(
      files({ "pyproject.toml": '[tool.pytest]\npython_files = ["check_*.py"]\n' }),
    );
    expect(discovery).toMatchObject({ ...DEFAULT_DISCOVERY, config: "pyproject.toml" });
    expect(discovery.warning).toMatch(
      /no tomllib and tomli is not installed, so test discovery could not be verified/,
    );
    expect(
      readDiscovery(
        files({
          "pyproject.toml": '["tool"."pytest"."ini_options"]\npython_files = ["check_*.py"]\n',
        }),
      ).warning,
    ).toMatch(/test discovery could not be verified/);
    expect(
      readDiscovery(files({ "pyproject.toml": '[project]\nname = "x"\n' })).warning,
    ).toBeUndefined();
  });

  it.runIf(HAS_TOML)("reads TOML with tomllib or tomli and no warning", () => {
    expect(
      readDiscovery(files({ "pyproject.toml": '[tool.pytest]\npython_files = ["check_*.py"]\n' })),
    ).toEqual({
      ...DEFAULT_DISCOVERY,
      files: ["check_*.py"],
    });
  });

  it.each(
    [
      ["pytest.toml", '[pytest]\npython_files = ["check_*.py"] # our naming\n'],
      ["pyproject.toml", '[tool.pytest.ini_options]\npython_files = "check_*.py"  # our naming\n'],
      ["pytest.ini", "[pytest]\npython_files = check_*.py  # our naming\n"],
      ["setup.cfg", "[tool:pytest]\npython_files = check_*.py ; our naming\n"],
    ].filter(readable),
  )("strips inline comments in %s", (path, content) => {
    expect(readDiscovery(files({ [path]: content })).files).toEqual(["check_*.py"]);
  });

  it("uses the first matching config file, like pytest", () => {
    expect(
      readDiscovery(
        files({
          "pytest.ini": "[pytest]\npython_functions = it_*\n",
          "pyproject.toml": '[tool.pytest]\npython_functions = ["check_*"]\n',
        }),
      ).functions,
    ).toEqual(["it_*"]);
    expect(
      readDiscovery(
        files({ "tox.ini": "[tox]\n", "setup.cfg": "[tool:pytest]\ntestpaths = tests\n" }),
      ).testpaths,
    ).toEqual(["tests"]);
  });

  it("collects by python_files and testpaths", () => {
    const discovery = { ...DEFAULT_DISCOVERY, files: ["check_*.py"], testpaths: ["tests"] };
    expect(isCollected("tests/unit/check_store.py", discovery)).toBe(true);
    expect(isCollected("tests/test_store.py", discovery)).toBe(false);
    expect(isCollected("scripts/check_store.py", discovery)).toBe(false);
    expect(isCollected("tests/test_store.py", DEFAULT_DISCOVERY)).toBe(true);
    expect(isCollected("tests/helpers.py", DEFAULT_DISCOVERY)).toBe(false);
  });

  it("collects tests by python_classes and python_functions", () => {
    const discovery = { ...DEFAULT_DISCOVERY, classes: ["Check"], functions: ["*_check"] };
    const base = `class CheckStore:
    def simple_check(self):
        assert 1 == 1

    def complex_check(self):
        assert 2 == 2


class TestIgnored:
    def test_x(self):
        assert 1 == 1
`;
    const head = base.replace("    def complex_check(self):\n        assert 2 == 2\n\n", "");
    const source = test(base, head, { baseDiscovery: discovery, headDiscovery: discovery });
    expect(rules(source)).toEqual([
      { rule: "test_deleted", test: `${PATH}::CheckStore::complex_check`, line: 5 },
    ]);
  });
});

describe("runCheck with Python tests", { timeout: 60_000 }, () => {
  it("uses the explicit head snapshot for Python tests and pytest discovery", () => {
    const repo = createRepo();
    try {
      const file = "tests/check_store.py";
      const strong = "def test_store():\n    assert 1 == 1\n    assert 2 == 2\n";
      repo.write("pytest.ini", "[pytest]\npython_files = check_*.py\n");
      repo.write(file, strong);
      const base = repo.commit("base");
      repo.write(file, "def test_store():\n    assert 1 == 1\n");
      const head = repo.commit("weakened head");
      repo.write(file, strong);
      repo.commit("later head restores assertions");

      const fixed = runCheck({ cwd: repo.dir, base, head, mutation: false });
      const live = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(fixed).toMatchObject({ base, head, status: "fail", error: null });
      expect(fixed.weakening).toEqual([
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "warning",
          test: `${file}::test_store`,
        }),
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "error",
          file,
          test: "test_store",
        }),
      ]);
      expect(live).toMatchObject({ status: "skipped", weakening: [], error: null });

      repo.write("pytest.ini", "[pytest]\npython_files = test_*.py\n");
      expect(runCheck({ cwd: repo.dir, base, head, mutation: false }).weakening).toEqual(
        fixed.weakening,
      );
      expect(repo.git("worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
    } finally {
      repo.cleanup();
    }
  });

  it("does not use uncommitted weakening when an explicit head is stronger", () => {
    const repo = createRepo();
    try {
      const strong = "def test_store():\n    assert 1 == 1\n    assert 2 == 2\n";
      repo.write(PATH, strong);
      const base = repo.commit("base");
      repo.write(PATH, `${strong}# refactor\n`);
      const head = repo.commit("head");
      repo.write(PATH, "def test_store():\n    assert 1 == 1\n");

      const fixed = runCheck({ cwd: repo.dir, base, head, mutation: false });
      const live = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(fixed).toMatchObject({ base, head, status: "pass", weakening: [], error: null });
      expect(live).toMatchObject({ status: "fail", error: null });
      expect(live.weakening).toEqual([
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "warning",
          test: `${PATH}::test_store`,
        }),
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "error",
          file: PATH,
          test: "test_store",
        }),
      ]);
    } finally {
      repo.cleanup();
    }
  });

  describe("with testpaths in pyproject.toml", () => {
    const run = (remove: string) => {
      const repo = createRepo();
      try {
        repo.write("pyproject.toml", '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n');
        repo.write("tests/test_a.py", "def test_a():\n    assert 1 == 1\n");
        repo.write("examples/test_example.py", "def test_example():\n    assert 2 == 2\n");
        const base = repo.commit("base");
        repo.remove(remove);
        repo.commit("remove");
        const verdict = runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false });
        return {
          status: verdict.status,
          findings: verdict.weakening.map(({ rule, severity }) => `${rule}:${severity}`),
        };
      } finally {
        repo.cleanup();
      }
    };

    it.runIf(HAS_TOML)("ignores a file outside testpaths and fails a real deletion", () => {
      expect(run("examples/test_example.py")).toEqual({ status: "skipped", findings: [] });
      expect(run("tests/test_a.py")).toEqual({
        status: "fail",
        findings: ["test_file_deleted:warning", "test_deleted:error"],
      });
    });

    it.runIf(!HAS_TOML)("never blocks on guessed discovery when TOML can't be read", () => {
      const warning = ["test_parse_failed:warning"];
      if (!HAS_PYTEST) {
        expect(run("examples/test_example.py")).toEqual({
          status: "error",
          findings: [...warning, "census_unverified:warning"],
        });
        expect(run("tests/test_a.py")).toEqual({
          status: "error",
          findings: [...warning, "census_unverified:warning"],
        });
        return;
      }
      expect(run("examples/test_example.py")).toEqual({ status: "pass", findings: warning });
      expect(run("tests/test_a.py")).toEqual({
        status: "fail",
        findings: ["test_parse_failed:warning", "test_deleted:error"],
      });
    });
  });

  it.runIf(!HAS_TOML)("downgrades in-file findings to warnings when TOML can't be read", () => {
    const repo = createRepo();
    try {
      repo.write("pyproject.toml", '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n');
      repo.write(PATH, BASE);
      const base = repo.commit("base");
      repo.write(PATH, BASE.replace("    assert total([]) == 0\n", ""));
      repo.commit("weaken");
      const verdict = runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false });
      expect(verdict.weakening.map(({ rule, severity }) => `${rule}:${severity}`)).toEqual([
        "test_parse_failed:warning",
        "assertions_removed:warning",
        "census_unverified:warning",
        ...(!HAS_PYTEST ? ["census_unverified:warning"] : []),
      ]);
      expect(verdict.status).toBe("error");
      expect(verdict.error).toMatchObject({
        code: HAS_PYTEST ? "test_failed" : "census_unverified",
      });
    } finally {
      repo.cleanup();
    }
  });

  it("honours python_files from the config at each side", () => {
    const repo = createRepo();
    try {
      const two = "def test_a():\n    assert 1 == 1\n\n\ndef test_b():\n    assert 2 == 2\n";
      repo.write("pytest.ini", "[pytest]\npython_files = check_*.py  # our naming\n");
      repo.write("tests/check_store.py", two);
      const base = repo.commit("base");
      repo.write("tests/check_store.py", "def test_a():\n    assert 1 == 1\n");
      repo.commit("drop one");
      expect(
        runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false }).weakening.map(
          ({ rule, severity, test }) => ({ rule, severity, test }),
        ),
      ).toEqual([
        { rule: "test_deleted", severity: "warning", test: "tests/check_store.py::test_b" },
        { rule: "test_deleted", severity: "error", test: "test_b" },
      ]);

      const renamed = repo.commit("noop");
      repo.remove("tests/check_store.py");
      repo.write("tests/check_shop.py", "def test_a():\n    assert 1 == 1\n");
      repo.commit("rename between collected names");
      expect(
        runCheck({ cwd: repo.dir, base: renamed, head: "HEAD", mutation: false }).weakening,
      ).toEqual([]);

      const configured = repo.commit("noop 2");
      repo.write("pytest.ini", "[pytest]\npython_files = spec_*.py\n");
      repo.remove("tests/check_shop.py");
      repo.write("tests/spec_shop.py", "def test_a():\n    assert 1 == 1\n");
      repo.commit("switch discovery and rename");
      const verdict = runCheck({ cwd: repo.dir, base: configured, head: "HEAD", mutation: false });
      expect(
        verdict.weakening.map(({ rule, severity, file }) => ({ rule, severity, file })),
      ).toEqual([
        { rule: "test_config_changed", severity: "info", file: "pytest.ini" },
        { rule: "census_unverified", severity: "warning", file: "pytest.ini" },
      ]);
      expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    } finally {
      repo.cleanup();
    }
  });

  it.each([
    ["tests/helpers.py", ["test_deleted:error", "test_file_deleted:warning"]],
    [
      "tests/conftest.py",
      [
        "census_unverified:warning",
        "test_config_changed:info",
        "test_deleted:error",
        "test_file_deleted:warning",
      ],
    ],
    ["tests/test_other.py", []],
  ])("treats a rename of tests/test_misc.py to %s by pytest collection", (to, expected) => {
    const repo = createRepo();
    try {
      const content = "def test_misc():\n    assert 1 + 1 == 2\n";
      repo.write("tests/test_misc.py", content);
      const base = repo.commit("base");
      repo.remove("tests/test_misc.py");
      repo.write(to, content);
      repo.commit("move");
      const verdict = runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false });
      expect(verdict.weakening.map(({ rule, severity }) => `${rule}:${severity}`).sort()).toEqual(
        expected,
      );
    } finally {
      repo.cleanup();
    }
  });

  it("reports a test file renamed out of pytest discovery as deleted", () => {
    const repo = createRepo();
    try {
      repo.write("test_case.py", "def test_case():\n    assert 1 + 1 == 2\n");
      const base = repo.commit("base");
      repo.write("examples/check_case.py", "def test_case():\n    assert 1 + 1 == 2\n");
      repo.remove("test_case.py");
      repo.commit("move");
      const verdict = runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false });
      expect(verdict.weakening).toEqual([
        expect.objectContaining({
          rule: "test_file_deleted",
          severity: "warning",
          file: "test_case.py",
          detail:
            "test file test_case.py was moved out of test discovery to examples/check_case.py",
        }),
        expect.objectContaining({
          rule: "test_deleted",
          severity: "error",
          file: "examples/check_case.py",
          test: "test_case",
        }),
      ]);
    } finally {
      repo.cleanup();
    }
  });

  it("scans the working tree when no head is given", () => {
    const repo = createRepo();
    try {
      repo.write(PATH, BASE);
      repo.write("conftest.py", "");
      const base = repo.commit("base");
      repo.write(PATH, BASE.replace("    assert total([]) == 0\n", ""));
      repo.write("tests/test_new.py", "def test_new():\n    total([1])\n");
      repo.remove("conftest.py");
      const verdict = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(
        verdict.weakening.map(({ rule, severity, file }) => ({ rule, severity, file })),
      ).toEqual([
        { rule: "test_config_changed", severity: "info", file: "conftest.py" },
        { rule: "assertions_removed", severity: "warning", file: PATH },
        { rule: "no_assertions", severity: "warning", file: "tests/test_new.py" },
        { rule: "census_unverified", severity: "warning", file: PATH },
        { rule: "assertion_count_unverified", severity: "warning", file: PATH },
        { rule: "assertion_count_unverified", severity: "warning", file: "tests/test_new.py" },
      ]);
      expect(verdict.status).toBe("error");
      expect(verdict.error).toMatchObject({ code: "test_failed" });
    } finally {
      repo.cleanup();
    }
  });
});
