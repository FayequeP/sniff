import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const hasPytest = spawnSync("python3", ["-c", "import pytest"]).status === 0;
let repo: Repo | undefined;

afterEach(() => repo?.cleanup());

describe.skipIf(!hasPytest)("changed pytest fixture scope", { timeout: 60_000 }, () => {
  it("does not pass silently when conftest excludes an unchanged test", () => {
    repo = createRepo();
    repo.write("pyproject.toml", '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n');
    repo.write("tests/test_a.py", "def test_a():\n    assert True\n");
    repo.write("tests/conftest.py", "collect_ignore = []\n");
    const base = repo.commit("base");
    repo.write("tests/conftest.py", 'collect_ignore = ["test_a.py"]\n');
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({
        rule: "census_unverified",
        severity: "warning",
        file: "tests/conftest.py",
      }),
    );
  });

  it("keeps fixture changes unverified with custom test globs", () => {
    repo = createRepo();
    repo.write("package.json", JSON.stringify({ sniff: { testGlobs: ["**/test_*.py"] } }));
    repo.write("tests/test_a.py", "def test_a():\n    assert True\n");
    repo.write(
      "tests/conftest.py",
      "import pytest\n@pytest.fixture(autouse=True)\ndef config():\n    pass\n",
    );
    const base = repo.commit("base");
    repo.write(
      "tests/conftest.py",
      "import pytest\n@pytest.fixture(autouse=True)\ndef config():\n    pytest.skip('disabled')\n",
    );
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({
        rule: "census_unverified",
        severity: "warning",
        file: "tests/conftest.py",
      }),
    );
  });

  it("does not claim a helper-only change was tested when no tests were observed", () => {
    repo = createRepo();
    repo.write("tests/helpers.py", "def check():\n    return True\n");
    const base = repo.commit("base");
    repo.write("tests/helpers.py", "def check():\n    return False\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({
        rule: "census_unverified",
        severity: "warning",
        file: "tests/helpers.py",
      }),
    );
  });

  it("does not let unrelated nested pyproject metadata bypass root testpaths", () => {
    repo = createRepo();
    repo.write("pytest.ini", "[pytest]\ntestpaths = tests\n");
    repo.write("tests/test_real.py", "def test_real():\n    assert True\n");
    repo.write("examples/project/pyproject.toml", '[project]\nname = "example"\n');
    repo.write("examples/project/test_demo.py", "def test_demo():\n    assert True\n");
    const base = repo.commit("base");
    repo.remove("examples/project/test_demo.py");
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "skipped",
      weakening: [],
      error: null,
    });
  });

  it("censuses custom pytest filenames outside conventional test directories", () => {
    repo = createRepo();
    repo.write("pytest.ini", "[pytest]\npython_files = check_*.py\ntestpaths = checks\n");
    repo.write("checks/check_math.py", "def test_math():\n    assert True\n    assert 2 == 2\n");
    const base = repo.commit("base");
    repo.write("checks/check_math.py", "def test_math():\n    assert True\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "fail",
      error: null,
      census: {
        base: { tests: [{ file: "checks/check_math.py", assertions: 2 }] },
        head: { tests: [{ file: "checks/check_math.py", assertions: 1 }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );
  });

  it("uses a nested project's pytest filename configuration", () => {
    repo = createRepo();
    repo.write("project/pytest.ini", "[pytest]\npython_files = verify_*.py\ntestpaths = checks\n");
    repo.write("project/checks/verify_math.py", "def test_math():\n    assert True\n");
    const base = repo.commit("base");
    repo.remove("project/checks/verify_math.py");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_deleted", severity: "error", test: "test_math" }),
    );
  });

  it("recognizes quoted TOML configuration keys", () => {
    repo = createRepo();
    repo.write(
      "project/pyproject.toml",
      '["tool"."pytest"."ini_options"]\npython_files = ["verify_*.py"]\ntestpaths = ["checks"]\n',
    );
    repo.write("project/checks/verify_math.py", "def test_math():\n    assert True\n");
    const base = repo.commit("base");
    repo.remove("project/checks/verify_math.py");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_deleted", severity: "error", test: "test_math" }),
    );
  });
});
