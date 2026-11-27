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
});
