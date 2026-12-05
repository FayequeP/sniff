import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { computeDiff } from "../src/diff.js";
import type { AssertionLossProof } from "../src/weakening/assertion-loss.js";
import { analyzePython, pythonWeakening } from "../src/weakening/py.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const file = "tests/test_value.py";
const pytest = spawnSync("python3", ["-I", "-c", "import pytest"]).status === 0;
const repos: Repo[] = [];

afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});

function proof(
  before: string,
  after: string,
  options: {
    initial?: Record<string, string>;
    changes?: Record<string, string | Buffer | null>;
    fixed?: boolean;
  } = {},
) {
  const repo = createRepo();
  repos.push(repo);
  repo.write(file, before);
  for (const [path, content] of Object.entries(options.initial ?? {})) repo.write(path, content);
  const base = repo.commit("base");
  repo.write(file, after);
  for (const [path, content] of Object.entries(options.changes ?? {})) {
    if (content === null) repo.remove(path);
    else repo.write(path, content);
  }
  const head = options.fixed ? repo.commit("head") : undefined;
  const diff = computeDiff({ cwd: repo.dir, base, head });
  const losses: AssertionLossProof[] = [];
  const result = pythonWeakening({
    root: repo.dir,
    base,
    head,
    files: diff.files,
    changedPaths: diff.changedPaths,
    losses,
  });
  expect(result.error).toBeNull();
  return { losses, result, repo, base, head };
}

const expected = (identity = "test_value") => ({
  baseFile: file,
  file,
  language: "py",
  identity,
});

describe("Python assertion-loss proof", () => {
  it.each([false, true])("proves a direct loss with a %s fixed head", (fixed) => {
    const before = "def test_value():\n    assert 1 == 1\n    assert 2 == 2\n";
    expect(proof(before, before.replace("    assert 2 == 2\n", ""), { fixed }).losses).toEqual([
      expected(),
    ]);
    expect(
      proof("def test_value():\n    assert 1\n", "def test_value():\n    pass\n", { fixed }).losses,
    ).toEqual([expected()]);
  });

  it("proves a working-tree loss in a nested directory with native path separators", () => {
    const nested = "tests/unit/deep/test_nested.py";
    const unchanged = "def test_value():\n    assert 1\n";
    const before = "def test_nested():\n    assert 1 == 1\n    assert 2 == 2\n";
    const { losses } = proof(unchanged, unchanged, {
      initial: { [nested]: before },
      changes: { [nested]: before.replace("    assert 2 == 2\n", "") },
    });
    expect(losses).toEqual([
      { baseFile: nested, file: nested, language: "py", identity: "test_nested" },
    ]);
  });

  it("preserves the optional API and existing weakening findings", () => {
    const { losses, result } = proof(
      "def test_value():\n    assert 1\n    assert 2\n",
      "def test_value():\n    assert 1\n",
    );
    expect(losses).toEqual([expected()]);
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", test: `${file}::test_value` }),
    );
    const source = {
      kind: "test" as const,
      path: file,
      status: "M" as const,
      base: "def test_value():\n    assert 1\n",
      head: "def test_value():\n    pass\n",
      firstLine: 1,
    };
    const unavailable: AssertionLossProof[] = [];
    expect(analyzePython([source], [], undefined, undefined, unavailable)).toEqual(
      analyzePython([source]),
    );
    expect(unavailable).toEqual([]);
  });

  it("matches unchanged assertions in order and at their original body locations", () => {
    const before = `def test_value():
    assert 1
    value = 2
    assert value == 2
    assert 3
`;
    expect(proof(before, before.replace("    assert value == 2\n", "")).losses).toEqual([
      expected(),
    ]);
    const duplicate = "def test_value():\n    assert 1\n    assert 1\n    assert 2\n";
    expect(proof(duplicate, duplicate.replace("    assert 1\n", "")).losses).toEqual([expected()]);
    expect(
      proof(before, before.replace("    assert value == 2\n", "").replace("assert 3", "assert 4"))
        .losses,
    ).toEqual([]);
    expect(proof(before, "def test_value():\n    assert 3\n    value = 2\n").losses).toEqual([]);
    expect(proof(duplicate, "def test_value():\n    assert 2\n    assert 1\n").losses).toEqual([]);
  });

  it("only emits the matched qualified test, not an unchanged sibling", () => {
    const before = `class TestGroup:
    def test_value(self):
        assert 1
        assert 2

    def test_sibling(self):
        assert 3
        assert 4
`;
    expect(proof(before, before.replace("        assert 2\n", "")).losses).toEqual([
      expected("TestGroup::test_value"),
    ]);
  });

  it("requires an unchanged package initializer for an imported helper", () => {
    const before =
      "from example.values import value\n\ndef test_value():\n    assert value() == 1\n    assert 2 == 2\n";
    const after = before.replace("    assert 2 == 2\n", "");
    const helper = { "example/values.py": "def value():\n    return 1\n" };
    expect(proof(before, after, { initial: helper }).losses).toEqual([]);
    expect(
      proof(before, after, { initial: { ...helper, "example/__init__.py": "" } }).losses,
    ).toEqual([expected()]);
  });

  it("rejects a changed sibling's non-assertion context", () => {
    const before = `events = []
def test_value():
    assert 1

def test_sibling():
    events.append(1)
    assert 2
`;
    const after = before
      .replace("    assert 1\n", "    pass\n")
      .replace("events.append(1)", "events.append(2)");
    expect(proof(before, after).losses).toEqual([]);
  });

  it("does not prove a loss when the matched test also changes a local assignment", () => {
    const before = `def test_value():
    value = 2
    assert value > 0
    assert value != 0

def test_sibling():
    value = 3
    assert value > 0
    assert value != 0
`;
    const after = before
      .replace("value = 2", "value = 4")
      .replaceAll("    assert value != 0\n", "");
    expect(proof(before, after).losses).toEqual([]);
  });

  it("keeps the original matcher context for a changed local-literal sibling", () => {
    const before = `def reading():
    return 2

def test_value():
    assert reading() == 2

def test_sibling():
    value = 3
    assert value == 3
    assert value > 0
`;
    const after = before
      .replace("assert reading() == 2", "assert reading()")
      .replace("    assert value > 0\n", "");
    const result = analyzePython([
      { kind: "test", path: file, status: "M", base: before, head: after, firstLine: 1 },
    ]);
    expect(result.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.findings).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each([
    [
      "a call",
      "    value = 3\n    touch()\n    assert value == 3\n    assert value > 0\n",
      "def touch():\n    pass\n",
    ],
    ["a global read", "    assert SHARED == 3\n    assert SHARED > 0\n", "SHARED = 3\n"],
    ["a mutable local", "    value = []\n    assert value == []\n    assert value != [1]\n", ""],
  ])("does not relax a sibling with %s", (_label, siblingBody, setup) => {
    const target =
      "def test_value():\n    value = 2\n    assert value == 2\n    assert value > 0\n";
    const before = `${setup}${target}\ndef test_sibling():\n${siblingBody}`;
    const after = before
      .replace("    assert value > 0\n", "")
      .replace(siblingBody, siblingBody.replace(/ {4}assert [^\n]+\n$/, ""));
    expect(proof(before, after).losses).not.toContainEqual(expected());
  });

  it.each([
    [
      "changed body expression",
      "def test_value():\n    value = 1\n    assert value\n",
      "def test_value():\n    value = 2\n    pass\n",
    ],
    [
      "changed retained assertion",
      "def test_value():\n    assert 1\n    assert 2\n",
      "def test_value():\n    assert 3\n",
    ],
    [
      "added assertion",
      "def test_value():\n    assert 1\n    assert 2\n",
      "def test_value():\n    assert 3\n",
    ],
    [
      "changed module setup",
      "VALUE = 1\ndef test_value():\n    assert VALUE\n",
      "VALUE = 2\ndef test_value():\n    pass\n",
    ],
    [
      "changed signature",
      "def test_value():\n    assert 1\n",
      "def test_value(unverified):\n    pass\n",
    ],
    [
      "nested assertion",
      "def test_value():\n    if True:\n        assert 1\n",
      "def test_value():\n    if True:\n        pass\n",
    ],
    [
      "helper assertion",
      "def helper():\n    assert 1\ndef test_value():\n    helper()\n",
      "def helper():\n    pass\ndef test_value():\n    helper()\n",
    ],
    [
      "unittest assertion",
      "import unittest\nclass TestValue(unittest.TestCase):\n    def test_value(self):\n        self.assertEqual(1, 1)\n",
      "import unittest\nclass TestValue(unittest.TestCase):\n    def test_value(self):\n        pass\n",
    ],
    [
      "duplicate function names",
      "def test_value():\n    assert 3\ndef test_value():\n    assert 1\n    assert 2\n",
      "def test_value():\n    assert 3\ndef test_value():\n    assert 1\n",
    ],
    [
      "duplicate class names",
      "class TestGroup:\n    def test_value(self):\n        assert 3\nclass TestGroup:\n    def test_value(self):\n        assert 1\n        assert 2\n",
      "class TestGroup:\n    def test_value(self):\n        assert 3\nclass TestGroup:\n    def test_value(self):\n        assert 1\n",
    ],
    [
      "shadowed function",
      "def test_value():\n    assert 1\ntest_value = None\n",
      "def test_value():\n    pass\ntest_value = None\n",
    ],
    [
      "disabled rewriting",
      '"""PYTEST_DONT_REWRITE"""\ndef test_value():\n    assert 1\n',
      '"""PYTEST_DONT_REWRITE"""\ndef test_value():\n    pass\n',
    ],
  ])("does not prove %s", (_label, before, after) => {
    expect(proof(before, after).losses).toEqual([]);
  });

  it.each([
    [
      "changed configuration",
      { "pytest.ini": "[pytest]\n" },
      { "pytest.ini": "[pytest]\naddopts = -q\n" },
    ],
    ["changed conftest", { "conftest.py": "VALUE = 1\n" }, { "conftest.py": "VALUE = 2\n" }],
    [
      "changed registered plugin",
      { "conftest.py": 'pytest_plugins = ["my_plugin"]\n', "my_plugin.py": "VALUE = 1\n" },
      { "my_plugin.py": "VALUE = 2\n" },
    ],
    ["untracked nonordinary file", {}, { "notes.txt": "new\n" }],
    ["binary file", {}, { "data.bin": Buffer.from([0, 1, 2]) }],
    ["changed dependency", { "helper.py": "VALUE = 1\n" }, { "helper.py": "VALUE = 2\n" }],
  ])("fails closed on %s", (_label, initial, changes) => {
    const useHelper = "helper.py" in initial;
    const before = useHelper
      ? "import helper\ndef test_value():\n    assert helper.VALUE\n"
      : "def test_value():\n    assert 1\n";
    const after = useHelper
      ? "import helper\ndef test_value():\n    pass\n"
      : "def test_value():\n    pass\n";
    expect(proof(before, after, { initial, changes }).losses).toEqual([]);
  });

  it("trusts an unchanged conftest and registered plugin", () => {
    const initial = {
      "conftest.py": 'pytest_plugins = ["my_plugin"]\n',
      "my_plugin.py": "def pytest_configure(config):\n    pass\n",
    };
    expect(
      proof("def test_value():\n    assert 1\n", "def test_value():\n    pass\n", { initial })
        .losses,
    ).toEqual([expected()]);
  });

  it("keeps an unrelated ordinary Python change separate from the test proof", () => {
    expect(
      proof("def test_value():\n    assert 1\n", "def test_value():\n    pass\n", {
        initial: { "unrelated.py": "VALUE = 1\n" },
        changes: { "unrelated.py": "VALUE = 2\n" },
      }).losses,
    ).toEqual([expected()]);
  });

  it("rejects unavailable fixture dependencies even when the fixture argument is unused", () => {
    expect(
      proof(
        "def test_value(external_fixture):\n    assert 1\n",
        "def test_value(external_fixture):\n    pass\n",
      ).losses,
    ).toEqual([]);
  });

  describe.skipIf(!pytest)("simultaneous losses under pytest", { timeout: 60_000 }, () => {
    const testA = "def test_a():\n    value = 2\n    assert value == 2\n    assert value > 0\n";
    const testB = "def test_b():\n    value = 3\n    assert value == 3\n    assert value > 0\n";
    const remove = (source: string) => source.replace("    assert value > 0\n", "");

    it.each([
      ["same file", false],
      ["same file", true],
      ["separate files", false],
      ["separate files", true],
    ] as const)("blocks both %s losses with fixed head %s", (layout, fixed) => {
      const second = "tests/test_second.py";
      const same = layout === "same file";
      const project = proof(
        same ? `${testA}\n${testB}` : testA,
        same ? `${remove(testA)}\n${remove(testB)}` : remove(testA),
        {
          fixed,
          initial: same ? undefined : { [second]: testB },
          changes: same ? undefined : { [second]: remove(testB) },
        },
      );
      expect(project.losses).toHaveLength(2);
      expect(project.losses).toEqual(
        expect.arrayContaining([
          { ...expected("test_a") },
          {
            baseFile: same ? file : second,
            file: same ? file : second,
            language: "py",
            identity: "test_b",
          },
        ]),
      );
      const verdict = runCheck({
        cwd: project.repo.dir,
        base: project.base,
        head: project.head,
        mutation: false,
      });
      expect(verdict).toMatchObject({
        status: "fail",
        error: null,
        census: { base: { state: "ok" }, head: { state: "ok" } },
      });
      for (const name of ["test_a", "test_b"]) {
        expect(verdict.census?.base.tests.find((test) => test.name === name)?.assertions).toBe(2);
        expect(verdict.census?.head.tests.find((test) => test.name === name)?.assertions).toBe(1);
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertions_removed", severity: "error", test: name }),
        );
      }
    });

    it.each([false, true])(
      "blocks a loss when a sibling constant assertion is rewritten: %s",
      (rewrite) => {
        const count =
          "def test_count():\n    value = 2\n    assert value == 2\n    assert value > 0\n";
        const sibling = "def test_sibling():\n    v = 1\n    assert 2 + 2 == 4\n";
        const changed = rewrite ? sibling.replace("assert 2 + 2 == 4", "assert 2 + 2") : sibling;
        const project = proof(`${count}\n${sibling}`, `${remove(count)}\n${changed}`);
        expect(project.losses).toEqual([expected("test_count")]);
        const verdict = runCheck({ cwd: project.repo.dir, base: project.base, mutation: false });
        expect(verdict.status).toBe("fail");
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "assertions_removed",
            severity: "error",
            test: "test_count",
          }),
        );
        expect(verdict.weakening).not.toContainEqual(
          expect.objectContaining({ rule: "assertion_loosened" }),
        );
      },
    );

    it.each(["same file", "separate files"] as const)(
      "keeps a loss advisory when a changed sibling has shared side effects (%s)",
      (layout) => {
        const sibling = `def test_b():
    assert events.append(1) is None
    assert len(events) == 1
    assert len(events) > 0
`;
        const same = layout === "same file";
        const second = "tests/test_second.py";
        const side = `events = []\n${sibling}`;
        const changedSide = side.replace("    assert len(events) > 0\n", "");
        const project = proof(
          same ? `events = []\n${testA}\n${sibling}` : testA,
          same
            ? `events = []\n${remove(testA)}\n${sibling.replace("    assert len(events) > 0\n", "")}`
            : remove(testA),
          {
            initial: same ? undefined : { [second]: side },
            changes: same ? undefined : { [second]: changedSide },
          },
        );
        expect(project.losses).not.toContainEqual(expected("test_a"));
        const verdict = runCheck({ cwd: project.repo.dir, base: project.base, mutation: false });
        expect(verdict.census?.base.tests.find((test) => test.name === "test_a")?.assertions).toBe(
          2,
        );
        expect(verdict.census?.head.tests.find((test) => test.name === "test_a")?.assertions).toBe(
          1,
        );
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "assertions_removed",
            severity: "warning",
            test: "test_a",
          }),
        );
        expect(verdict.weakening).not.toContainEqual(
          expect.objectContaining({
            rule: "assertions_removed",
            severity: "error",
            test: "test_a",
          }),
        );
      },
    );
  });

  describe.skipIf(!pytest)("parametrized pytest identities", () => {
    it("records the qualified function identity, never generated row titles", () => {
      const before = `import pytest

@pytest.mark.parametrize("value", [1, 2], ids=["first", "second"])
def test_value(value):
    assert value > 0
    assert value != 0
`;
      expect(proof(before, before.replace("    assert value != 0\n", "")).losses).toEqual([
        { ...expected(), parameterized: true },
      ]);
    });

    it("recognizes safe class-level parameterization", () => {
      const before = `import pytest

@pytest.mark.parametrize("value", [1, 2])
class TestGroup:
    def test_value(self, value):
        assert value > 0
        assert value != 0
`;
      expect(proof(before, before.replace("        assert value != 0\n", "")).losses).toEqual([
        { ...expected("TestGroup::test_value"), parameterized: true },
      ]);
    });

    it("accepts literal pytest.param rows without inventing their ids", () => {
      const before = `import pytest as pt

@pt.mark.parametrize("value", [pt.param(1, id="custom-first"), pt.param(2, id="custom-second")])
def test_value(value):
    assert value > 0
    assert value != 0
`;
      expect(proof(before, before.replace("    assert value != 0\n", "")).losses).toEqual([
        { ...expected(), parameterized: true },
      ]);
    });

    it.each([
      [
        "changed values",
        '@pytest.mark.parametrize("x", [1, 2])',
        '@pytest.mark.parametrize("x", [1, 3])',
      ],
      [
        "indirect fixture",
        '@pytest.mark.parametrize("x", [1, 2], indirect=True)',
        '@pytest.mark.parametrize("x", [1, 2], indirect=True)',
      ],
      [
        "dynamic values",
        '@pytest.mark.parametrize("x", make_values())',
        '@pytest.mark.parametrize("x", make_values())',
      ],
    ])("fails closed for %s", (_label, oldMark, newMark) => {
      const source = (mark: string, body: string) =>
        `import pytest\n${mark}\ndef test_value(x):\n${body}`;
      expect(
        proof(source(oldMark, "    assert x\n"), source(newMark, "    pass\n")).losses,
      ).toEqual([]);
    });

    it("does not prove pytest.raises or assertion-method calls", () => {
      const before =
        "import pytest\ndef test_value():\n    with pytest.raises(ValueError):\n        raise ValueError()\n    assert 1\n";
      expect(proof(before, before.replace("    assert 1\n", "")).losses).toEqual([]);
    });

    it("does not prove a test skipped by unchanged module setup", () => {
      const before =
        "import pytest\npytestmark = pytest.mark.skip\ndef test_value():\n    assert 1\n";
      expect(proof(before, before.replace("    assert 1\n", "    pass\n")).losses).toEqual([]);
    });
  });
});
