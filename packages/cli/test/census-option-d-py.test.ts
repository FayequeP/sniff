import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const hasPytest = spawnSync("python3", ["-c", "import pytest"]).status === 0;
const testFile = "tests/test_value.py";
let repo: Repo | undefined;

afterEach(() => {
  repo?.cleanup();
  repo = undefined;
});

function check(project: Repo, base: string, mode: "working" | "fixed") {
  const head = mode === "fixed" ? project.commit("head") : undefined;
  if (head) project.write(testFile, 'raise RuntimeError("must read the committed head")\n');
  const status = project.git("status", "--porcelain", "--untracked-files=all");
  const result = runCheck({ cwd: project.dir, base, head, mutation: false });
  expect(project.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
  return result;
}

function expectCounts(
  result: ReturnType<typeof runCheck>,
  name: string,
  before: number | null,
  after: number | null,
) {
  expect(result.census?.base).toMatchObject({ state: "ok" });
  expect(result.census?.head).toMatchObject({ state: "ok" });
  for (const [side, count] of [
    ["base", before],
    ["head", after],
  ] as const) {
    expect(result.census?.[side].tests.filter((test) => test.name === name)).toEqual([
      expect.objectContaining({ file: testFile, name, status: "passed", assertions: count }),
    ]);
  }
}

function expectNoCountError(result: ReturnType<typeof runCheck>) {
  expect(result.weakening).not.toContainEqual(
    expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
  );
}

function expectCountWarning(result: ReturnType<typeof runCheck>, name: string) {
  expect(
    result.weakening.some(
      (finding) =>
        finding.rule === "assertions_removed" &&
        finding.severity === "warning" &&
        (finding.test === name || finding.tests?.includes(name)),
    ),
  ).toBe(true);
}

describe.skipIf(!hasPytest)("pytest two-signal assertion loss", { timeout: 60_000 }, () => {
  it.each([
    ["working", 2],
    ["fixed", 2],
    ["working", 1],
    ["fixed", 1],
  ] as const)("blocks an owned %s-head %i-to-one-fewer loss", (mode, beforeCount) => {
    repo = createRepo();
    const body =
      beforeCount === 2 ? "    assert 2 == 2\n    assert 3 == 3\n" : "    assert 2 == 2\n";
    const sibling = "\ndef test_sibling():\n    assert 4 == 4\n    assert 5 == 5\n";
    repo.write(testFile, `def test_value():\n${body}${sibling}`);
    const base = repo.commit("base");
    const afterBody = beforeCount === 2 ? "    assert 2 == 2\n" : "    pass\n";
    repo.write(testFile, `def test_value():\n${afterBody}${sibling}`);

    const result = check(repo, base, mode);
    expect(result).toMatchObject({ status: "fail", error: null });
    expectCounts(result, "test_value", beforeCount, beforeCount - 1);
    expectCounts(result, "test_sibling", 2, 2);
    expect(result.weakening).toContainEqual(
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "error",
        file: testFile,
        test: "test_value",
      }),
    );
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "error",
        test: "test_sibling",
      }),
    );
  });

  it.each(["working", "fixed"] as const)(
    "warns for a runtime-only drop with an unchanged test body (%s)",
    (mode) => {
      repo = createRepo();
      const before = `ENABLED = True

def test_value():
    if ENABLED:
        assert 2 == 2
    assert 3 == 3
`;
      repo.write(testFile, before);
      const base = repo.commit("base");
      repo.write(testFile, before.replace("ENABLED = True", "ENABLED = False"));
      const result = check(repo, base, mode);
      expectCounts(result, "test_value", 2, 1);
      expect(result).toMatchObject({ status: "pass", error: null });
      expectCountWarning(result, "test_value");
      expectNoCountError(result);
    },
  );

  it.each([
    ["working", 1],
    ["fixed", 2],
  ] as const)(
    "warns when a static loss is masked by an equal or increased runtime count (%s, %i)",
    (mode, extraChecks) => {
      repo = createRepo();
      const before = `def test_value():
    values = [1]
    assert values.pop() == 1
    if values:
        assert 3 == 3
${extraChecks === 2 ? "        assert 4 == 4\n" : ""}    assert 1 == 1
`;
      repo.write(testFile, before);
      const base = repo.commit("base");
      repo.write(testFile, before.replace("    assert values.pop() == 1\n", ""));
      const result = check(repo, base, mode);
      expectCounts(result, "test_value", 2, 1 + extraChecks);
      expect(result).toMatchObject({ status: "pass", error: null });
      expectCountWarning(result, "test_value");
      expectNoCountError(result);
    },
  );

  it("keeps an ordinary assertion-count increase a pass", () => {
    repo = createRepo();
    repo.write(testFile, "def test_value():\n    assert 1 == 1\n");
    const base = repo.commit("base");
    repo.write(testFile, "def test_value():\n    assert 1 == 1\n    assert 2 == 2\n");
    const result = check(repo, base, "working");
    expect(result).toMatchObject({ status: "pass", error: null });
    expectCounts(result, "test_value", 1, 2);
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed" }),
    );
  });

  it.each([
    [
      "a changed shared-state mutation",
      'events = []\ndef test_value():\n    events.append("before")\n    assert 1 == 1\n    assert 2 == 2\n',
      'events = []\ndef test_value():\n    events.append("after")\n    assert 1 == 1\n',
      2,
      1,
    ],
    [
      "a dynamically repeated assertion",
      "def test_value():\n    for _ in range(2):\n        assert 1 == 1\n",
      "def test_value():\n    for _ in range(2):\n        pass\n",
      2,
      0,
    ],
  ] as const)("does not block on %s", (_label, before, after, beforeCount, afterCount) => {
    repo = createRepo();
    repo.write(testFile, before);
    const base = repo.commit("base");
    repo.write(testFile, after);
    const result = check(repo, base, "working");
    expectCounts(result, "test_value", beforeCount, afterCount);
    expect(result).toMatchObject({ status: "pass", error: null });
    expectCountWarning(result, "test_value");
    expectNoCountError(result);
  });

  it("keeps a count drop advisory when an unrelated non-Python path also changes", () => {
    repo = createRepo();
    repo.write("notes.txt", "before\n");
    repo.write(testFile, "def test_value():\n    assert 1 == 1\n    assert 2 == 2\n");
    const base = repo.commit("base");
    repo.write("notes.txt", "after\n");
    repo.write(testFile, "def test_value():\n    assert 1 == 1\n");
    const result = check(repo, base, "fixed");
    expectCounts(result, "test_value", 2, 1);
    expect(result).toMatchObject({ status: "pass", error: null });
    expectCountWarning(result, "test_value");
    expectNoCountError(result);
  });

  it.each(["working", "fixed"] as const)(
    "trusts an unchanged conftest and directly loaded plugin for an owned loss (%s)",
    (mode) => {
      repo = createRepo();
      repo.write("conftest.py", 'pytest_plugins = ["proof_plugin"]\n');
      repo.write("proof_plugin.py", "def pytest_configure(config):\n    pass\n");
      repo.write(testFile, "def test_value():\n    assert 1 == 1\n    assert 2 == 2\n");
      const base = repo.commit("base");
      repo.write(testFile, "def test_value():\n    assert 1 == 1\n");
      const result = check(repo, base, mode);
      expect(result).toMatchObject({ status: "fail", error: null });
      expectCounts(result, "test_value", 2, 1);
      expect(result.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "error",
          test: "test_value",
        }),
      );
    },
  );

  it.each(["working", "fixed"] as const)(
    "keeps a loss advisory when a registered plugin changes independently (%s)",
    (mode) => {
      repo = createRepo();
      repo.write("conftest.py", 'pytest_plugins = ["proof_plugin"]\n');
      repo.write("proof_plugin.py", "def pytest_configure(config):\n    pass\n");
      repo.write(testFile, "def test_value():\n    assert 1 == 1\n    assert 2 == 2\n");
      const base = repo.commit("base");
      repo.write("proof_plugin.py", "def pytest_configure(config):\n    return None\n");
      repo.write(testFile, "def test_value():\n    assert 1 == 1\n");
      const result = check(repo, base, mode);
      expectCounts(result, "test_value", 2, 1);
      expect(result).toMatchObject({ status: "pass", error: null });
      expectCountWarning(result, "test_value");
      expectNoCountError(result);
    },
  );

  it.each(["conftest with plugin", "pytest config"] as const)(
    "fails closed for changed %s",
    (kind) => {
      repo = createRepo();
      repo.write("conftest.py", 'pytest_plugins = ["proof_plugin"]\n');
      repo.write("proof_plugin.py", "def pytest_configure(config):\n    pass\n");
      repo.write("pytest.ini", "[pytest]\naddopts = -q\n");
      repo.write(testFile, "def test_value():\n    assert 1 == 1\n    assert 2 == 2\n");
      const base = repo.commit("base");
      repo.write(testFile, "def test_value():\n    assert 1 == 1\n");
      if (kind === "conftest with plugin") {
        repo.write("conftest.py", 'pytest_plugins = ("proof_plugin",)\n');
        repo.write("proof_plugin.py", "def pytest_configure(config):\n    return None\n");
      } else {
        repo.write("pytest.ini", "[pytest]\naddopts = -q\nmarkers = sample\n");
      }
      const result = check(repo, base, "working");
      expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
      );
    },
  );

  it.each(["working", "fixed"] as const)(
    "keeps a selected test's helper-only assertion loss advisory (%s)",
    (mode) => {
      repo = createRepo();
      const test =
        "def check_value():\n    assert 1 == 1\n    assert 2 == 2\n\ndef test_value():\n    check_value()\n";
      repo.write(testFile, test);
      const base = repo.commit("base");
      repo.write(testFile, test.replace("    assert 2 == 2\n", ""));
      const result = check(repo, base, mode);
      expectCounts(result, "test_value", 2, 1);
      expect(result).toMatchObject({ status: "pass", error: null });
      expectCountWarning(result, "test_value");
      expectNoCountError(result);
    },
  );

  it.each(["working", "fixed"] as const)(
    "matches literal parametrized identities and blocks each changed row (%s)",
    (mode) => {
      repo = createRepo();
      const before = `import pytest

@pytest.mark.parametrize("value", [1, 2])
def test_value(value):
    assert value > 0
    assert value != 0

def test_sibling():
    assert 3 == 3
`;
      repo.write(testFile, before);
      const base = repo.commit("base");
      repo.write(testFile, before.replace("    assert value != 0\n", ""));
      const result = check(repo, base, mode);
      expect(result).toMatchObject({ status: "fail", error: null });
      for (const name of ["test_value[1]", "test_value[2]"]) {
        expectCounts(result, name, 2, 1);
        expect(result.weakening).toContainEqual(
          expect.objectContaining({ rule: "assertions_removed", severity: "error", test: name }),
        );
      }
      expectCounts(result, "test_sibling", 1, 1);
      expect(result.weakening).not.toContainEqual(
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "error",
          test: "test_sibling",
        }),
      );
    },
  );

  it("warns instead of guessing mappings for a dynamic parameter table", () => {
    repo = createRepo();
    const before = `import pytest

VALUES = [1, 2]

@pytest.mark.parametrize("value", VALUES)
def test_value(value):
    assert value > 0
    assert value != 0
`;
    repo.write(testFile, before);
    const base = repo.commit("base");
    repo.write(testFile, before.replace("    assert value != 0\n", ""));
    const result = check(repo, base, "working");
    expect(result).toMatchObject({ status: "pass", error: null });
    for (const name of ["test_value[1]", "test_value[2]"]) {
      expectCounts(result, name, 2, 1);
      expectCountWarning(result, name);
    }
    expectNoCountError(result);
  });

  it("fails closed rather than pairing duplicate collected pytest identities", () => {
    repo = createRepo();
    repo.write(
      "conftest.py",
      "def pytest_collection_modifyitems(items):\n    items.append(items[0])\n",
    );
    repo.write(testFile, "def test_value():\n    assert 1 == 1\n    assert 2 == 2\n");
    const base = repo.commit("base");
    repo.write(testFile, "def test_value():\n    assert 1 == 1\n");
    const result = check(repo, base, "working");
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
    );
    expectNoCountError(result);
  });

  it("does not guess between duplicate pytest names moved across unrelated files", () => {
    repo = createRepo();
    const source = (prefix: string, assertions: string) =>
      `${Array.from({ length: 30 }, (_, index) => `${prefix}_${index} = ${index}`).join("\n")}\ndef test_shared():\n${assertions}`;
    for (const [file, prefix] of [
      ["tests/test_alpha.py", "ALPHA"],
      ["tests/test_beta.py", "BETA"],
    ] as const) {
      repo.write(file, source(prefix, "    assert 1 == 1\n    assert 2 == 2\n"));
    }
    const base = repo.commit("base");
    repo.remove("tests/test_alpha.py");
    repo.remove("tests/test_beta.py");
    repo.write("tests/test_gamma.py", source("GAMMA", "    assert 1 == 1\n"));
    repo.write("tests/test_delta.py", source("DELTA", "    assert 1 == 1\n    assert 2 == 2\n"));
    const result = check(repo, base, "fixed");
    expect(repo.git("diff", "--name-status", "--find-renames", base, "HEAD")).not.toMatch(/^R/m);
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.census?.base.tests.map((test) => test.name)).toEqual([
      "test_shared",
      "test_shared",
    ]);
    expect(result.census?.head.tests.map((test) => test.name)).toEqual([
      "test_shared",
      "test_shared",
    ]);
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
    );
    expectNoCountError(result);
  });

  it("reports an unsupported assertion context as unobservable, not zero", () => {
    repo = createRepo();
    repo.write(testFile, "def test_value():\n    assert 1 == 1\n");
    const base = repo.commit("base");
    repo.write(
      testFile,
      "import pytest\ndef test_value():\n    with pytest.raises(ValueError):\n        raise ValueError()\n",
    );
    const result = check(repo, base, "working");
    expect(result).toMatchObject({ status: "pass", error: null });
    expectCounts(result, "test_value", 1, null);
    expect(result.weakening).toContainEqual(
      expect.objectContaining({
        rule: "assertion_count_unverified",
        severity: "warning",
        tests: expect.arrayContaining(["test_value"]),
      }),
    );
    expectNoCountError(result);
  });

  it("warns instead of counting assertions from an unrewritten project helper", () => {
    repo = createRepo();
    const test = "from app.helper import check_value\n\ndef test_value():\n    check_value()\n";
    repo.write("app/__init__.py", "");
    repo.write("app/helper.py", "def check_value():\n    assert 1 == 1\n    assert 2 == 2\n");
    repo.write(testFile, test);
    const base = repo.commit("base");
    repo.write("app/helper.py", "def check_value():\n    assert 1 == 1\n");
    repo.write(testFile, `${test}\nTEST_SELECTION_MARKER = True\n`);
    const result = check(repo, base, "working");
    expect(result).toMatchObject({ status: "pass", error: null });
    expectCounts(result, "test_value", null, null);
    expect(result.weakening).toContainEqual(
      expect.objectContaining({
        rule: "assertion_count_unverified",
        severity: "warning",
        tests: expect.arrayContaining(["test_value"]),
      }),
    );
    expectNoCountError(result);
  });

  it("fails closed if the selected test module opts out of pytest rewriting", () => {
    repo = createRepo();
    repo.write(testFile, "def test_value():\n    assert 1 == 1\n    assert 2 == 2\n");
    const base = repo.commit("base");
    repo.write(testFile, '"""PYTEST_DONT_REWRITE"""\ndef test_value():\n    assert 1 == 1\n');
    const result = check(repo, base, "working");
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.census?.head).toMatchObject({ state: "unverified" });
    expectNoCountError(result);
  });

  it.each(["working", "fixed"] as const)(
    "keeps a #7 matcher loosening advisory when runtime counts are equal (%s)",
    (mode) => {
      repo = createRepo();
      const before =
        "def reading():\n    return 2\ndef test_value():\n    assert len([0] * reading()) == 2\n";
      repo.write(testFile, before);
      const base = repo.commit("base");
      repo.write(
        testFile,
        before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
      );
      const result = check(repo, base, mode);
      expect(result).toMatchObject({ status: "pass", error: null });
      expectCounts(result, "test_value", 1, 1);
      expect(result.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "warning",
          test: `${testFile}::test_value`,
        }),
      );
      expectNoCountError(result);
    },
  );
});
