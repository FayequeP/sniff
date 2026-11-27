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
});
