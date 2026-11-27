import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const hasPytest = spawnSync("python3", ["-c", "import pytest"]).status === 0;
let repo: Repo | undefined;

afterEach(() => repo?.cleanup());

describe.skipIf(!hasPytest)("Python runtime and static findings", { timeout: 60_000 }, () => {
  it("fails on a loosened matcher even when the runtime assertion count is unchanged", () => {
    repo = createRepo();
    repo.write("tests/test_calc.py", "def test_value():\n    assert 2 + 2 == 4\n");
    const base = repo.commit("base");
    repo.write("tests/test_calc.py", "def test_value():\n    assert 2 + 2\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "fail",
      error: null,
      census: {
        base: { tests: [{ name: "test_value", assertions: 1 }] },
        head: { tests: [{ name: "test_value", assertions: 1 }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each([
    ["an equivalent bool wrapper", "assert bool(2 + 2 == 4)"],
    ["an unrelated subject", "assert 3 + 3"],
  ])("keeps %s advisory when the runtime assertion count is unchanged", (_, after) => {
    repo = createRepo();
    repo.write("tests/test_calc.py", "def test_value():\n    assert 2 + 2 == 4\n");
    const base = repo.commit("base");
    repo.write("tests/test_calc.py", `def test_value():\n    ${after}\n`);
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "pass",
      error: null,
      census: {
        base: { tests: [{ name: "test_value", assertions: 1 }] },
        head: { tests: [{ name: "test_value", assertions: 1 }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
  });

  it("keeps duplicate subject identities advisory with real pytest counts", () => {
    repo = createRepo();
    repo.write(
      "tests/test_calc.py",
      "def test_value():\n    assert 2 + 2 == 4\n    assert 2 + 2 == 4\n",
    );
    const base = repo.commit("base");
    repo.write(
      "tests/test_calc.py",
      "def test_value():\n    assert 2 + 2 == 4\n    assert 2 + 2\n",
    );
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "pass",
      error: null,
      census: {
        base: { tests: [{ name: "test_value", assertions: 2 }] },
        head: { tests: [{ name: "test_value", assertions: 2 }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
  });

  it("keeps a dead-branch matcher change advisory with real pytest counts", () => {
    repo = createRepo();
    repo.write(
      "tests/test_calc.py",
      "def test_value():\n    if False:\n        assert 2 + 2 == 4\n    assert True\n",
    );
    const base = repo.commit("base");
    repo.write(
      "tests/test_calc.py",
      "def test_value():\n    if False:\n        assert 2 + 2\n    assert True\n",
    );
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "pass",
      error: null,
      census: {
        base: { tests: [{ name: "test_value", assertions: 1 }] },
        head: { tests: [{ name: "test_value", assertions: 1 }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
  });

  it("keeps a class-skipped matcher change advisory with real pytest", () => {
    repo = createRepo();
    const source =
      'import pytest\n@pytest.mark.skip(reason="not yet")\nclass TestValue:\n    def test_value(self):\n        assert 2 + 2 == 4\n';
    repo.write("tests/test_calc.py", source);
    const base = repo.commit("base");
    repo.write("tests/test_calc.py", source.replace("assert 2 + 2 == 4", "assert 2 + 2"));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "pass",
      error: null,
      census: {
        base: { tests: [{ status: "skipped" }] },
        head: { tests: [{ status: "skipped" }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
  });

  it("keeps static assertion-loss findings advisory alongside the runtime gate", () => {
    repo = createRepo();
    repo.write(
      "tests/test_calc.py",
      "def test_value():\n    assert 2 + 2 == 4\n    assert 3 + 3 == 6\n",
    );
    const base = repo.commit("base");
    repo.write("tests/test_calc.py", "def test_value():\n    assert 2 + 2 == 4\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result.status).toBe("fail");
    expect(result.weakening).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rule: "assertions_removed", severity: "warning" }),
        expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
      ]),
    );
  });

  it("warns when a previously observed assertion count becomes unobservable", () => {
    repo = createRepo();
    repo.write("tests/test_calc.py", "def test_value():\n    assert 2 + 2 == 4\n");
    const base = repo.commit("base");
    repo.write(
      "tests/test_calc.py",
      "import pytest\ndef test_value():\n    with pytest.raises(ZeroDivisionError):\n        1 / 0\n",
    );
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "pass",
      error: null,
      census: {
        base: { tests: [{ name: "test_value", assertions: 1 }] },
        head: { tests: [{ name: "test_value", assertions: null }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_count_unverified", severity: "warning" }),
    );
  });

  it("does not charge shared fixture assertions to whichever test runs first", () => {
    repo = createRepo();
    const source =
      'import pytest\n@pytest.fixture(scope="module", autouse=True)\ndef shared():\n    assert True\ndef test_existing():\n    assert 1 == 1\n';
    repo.write("tests/test_calc.py", source);
    const base = repo.commit("base");
    repo.write(
      "tests/test_calc.py",
      source.replace(
        "def test_existing():",
        "def test_new():\n    assert True\ndef test_existing():",
      ),
    );
    const reordered = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(reordered).toMatchObject({ status: "pass", error: null });
    expect(
      reordered.census?.base.tests.find((test) => test.name === "test_existing")?.assertions,
    ).toBe(1);
    expect(
      reordered.census?.head.tests.find((test) => test.name === "test_existing")?.assertions,
    ).toBe(1);
    expect(reordered.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );
    repo.write("tests/test_calc.py", source.replace("    assert 1 == 1", "    pass"));
    const weaker = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(weaker).toMatchObject({ status: "fail", error: null });
    expect(weaker.weakening).toContainEqual(
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "error",
        test: "test_existing",
      }),
    );
  });
});
