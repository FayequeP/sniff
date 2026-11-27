import { spawnSync } from "node:child_process";
import { lstatSync, readlinkSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Verdict } from "../../src/verdict.js";
import { createRepo, type Repo } from "../helpers/repo.js";
import { runSniff } from "./harness.js";

const hasMutmut =
  spawnSync("python3", ["-I", "-c", "import mutmut"], { encoding: "utf8" }).status === 0;
if (!hasMutmut && process.env.SNIFF_REQUIRE_MUTMUT) {
  throw new Error("SNIFF_REQUIRE_MUTMUT is set but python3 cannot import mutmut");
}

describe.skipIf(!hasMutmut)("mutmut review regressions", { timeout: 120_000 }, () => {
  let repo: Repo;

  afterEach(() => repo?.cleanup());

  function project(source: string, test: string): string {
    repo = createRepo();
    repo.write(
      "pyproject.toml",
      '[tool.mutmut]\nsource_paths = ["app"]\npytest_add_cli_args_test_selection = ["tests"]\n[tool.pytest.ini_options]\npythonpath = ["."]\n',
    );
    repo.write("app/__init__.py", "");
    repo.write("app/m.py", source);
    repo.write("tests/test_m.py", test);
    return repo.commit("base");
  }

  function check(base: string, fixedHead = true): Verdict {
    const run = runSniff(repo.dir, ["--base", base, ...(fixedHead ? ["--head", "HEAD"] : [])]);
    return run.verdict as Verdict;
  }

  it.each([
    { imported: "from typing import overload", decorator: "overload" },
    { imported: "from typing import overload as ov", decorator: "ov" },
    { imported: "import typing as t", decorator: "t.overload" },
  ])("maps a concrete implementation after $decorator signatures", ({ imported, decorator }) => {
    const source = `${imported}\n@${decorator}\ndef f(x:int)->int: ...\n@${decorator}\ndef f(x:float)->float: ...\ndef f(x):\n    return x\n`;
    const base = project(
      source,
      "from app.m import f\ndef test_f():\n    assert f(3) is not None\n",
    );
    repo.write("app/m.py", source.replace("return x\n", "return x * 2\n"));
    repo.commit("head");
    const verdict = check(base);
    expect(verdict.error).toBeNull();
    expect(verdict.status).toBe("fail");
    expect(verdict.score.survived).toBe(2);
    expect(verdict.mutants.map((mutant) => mutant.line)).toEqual([7, 7]);
  });

  it("maps a static method implementation after overload signatures", () => {
    const source =
      "import typing as t\nclass C:\n    @t.overload\n    @staticmethod\n    def f(x:int)->int: ...\n    @t.overload\n    @staticmethod\n    def f(x:float)->float: ...\n    @staticmethod\n    def f(x):\n        return x\n";
    const base = project(
      source,
      "from app.m import C\ndef test_f():\n    assert C.f(3) is not None\n",
    );
    repo.write("app/m.py", source.replace("return x\n", "return x * 2\n"));
    repo.commit("head");
    const verdict = check(base);
    expect(verdict.error).toBeNull();
    expect(verdict.status).toBe("fail");
    expect(verdict.score.survived).toBe(2);
    expect(verdict.mutants.map((mutant) => mutant.line)).toEqual([11, 11]);
  });

  it("still skips genuinely duplicated runtime definitions", () => {
    const source = "def f(x):\n    return x * 2\n\ndef f(x):\n    return x\n";
    const base = project(
      source,
      "from app.m import f\ndef test_f():\n    assert f(3) is not None\n",
    );
    repo.write("app/m.py", source.replace("return x\n", "return x * 3\n"));
    repo.commit("head");
    const verdict = check(base);
    expect(verdict.error).toBeNull();
    expect(verdict.status).toBe("skipped");
    expect(verdict.skipped).toContainEqual({
      file: "app/m.py",
      lines: [5],
      reason: "ambiguous_function",
    });
  });

  it("does not score an unchanged duplicated yield line", () => {
    const base = project(
      "def f():\n    yield 1\n    yield 2\n",
      "from app.m import f\ndef test_f():\n    assert list(f())[1] == 2\n",
    );
    repo.write("app/m.py", "def f():\n    yield 1\n    yield 1\n");
    repo.write(
      "tests/test_m.py",
      "from app.m import f\ndef test_f():\n    assert list(f())[1] == 1\n",
    );
    repo.commit("head");
    const verdict = check(base);
    expect(verdict.error).toBeNull();
    expect(verdict.status).toBe("pass");
    expect(verdict.score).toMatchObject({ killed: 1, survived: 0, noCoverage: 0, killRate: 1 });
    expect(verdict.mutants).toEqual([]);
  });

  it.each(["mutants", "mutants.sniff-bak"])("preserves a dangling %s symlink", (name) => {
    const base = project(
      "def f(x):\n    return x\n",
      "from app.m import f\ndef test_f():\n    assert f(3) is not None\n",
    );
    repo.write("app/m.py", "def f(x):\n    return x * 2\n");
    repo.commit("head");
    const entry = join(repo.dir, name);
    symlinkSync("unmounted-cache", entry);
    const verdict = check(base, false);
    expect(lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink()).toBe(true);
    expect(readlinkSync(entry)).toBe("unmounted-cache");
    if (name === "mutants") expect(verdict.error).toBeNull();
    else expect(verdict.error?.code).toBe("engine_failed");
  });

  it.each([
    { name: "outside source_paths", path: "helper.py", setting: "" },
    {
      name: "excluded by do_not_mutate",
      path: "app/excluded.py",
      setting: 'do_not_mutate = ["app/excluded.py"]\n',
    },
    {
      name: "excluded by only_mutate",
      path: "app/excluded.py",
      setting: 'only_mutate = ["app/m.py"]\n',
    },
  ])("skips an edit $name when no in-scope mutants are covered", ({ path, setting }) => {
    project(
      "def plain(x): return x\ndef untested(x): return x * 2\n",
      "from app.m import plain\ndef test_f(): assert plain(2) == 2\n",
    );
    if (setting) {
      repo.write(
        "pyproject.toml",
        `[tool.mutmut]\nsource_paths = ["app"]\n${setting}pytest_add_cli_args_test_selection = ["tests"]\n[tool.pytest.ini_options]\npythonpath = ["."]\n`,
      );
    }
    repo.write(path, "def do(x): return x\n");
    const helperBase = repo.commit("helper base");
    repo.write(path, "def do(x): return x + 2\n");
    repo.commit("helper head");
    const verdict = check(helperBase);
    expect(verdict.error).toBeNull();
    expect(verdict.status).toBe("skipped");
    expect(verdict.skipped).toContainEqual({ file: path, lines: [1], reason: "no_mutants" });
  });

  it("keeps a Unicode line separator inside a Python source line", () => {
    const source = 'label = "before\u2028after"\ndef f(x):\n    return x\n';
    const base = project(
      source,
      "from app.m import f\ndef test_f():\n    assert f(3) is not None\n",
    );
    repo.write("app/m.py", source.replace("return x\n", "return x * 2\n"));
    repo.commit("head");
    const verdict = check(base);
    expect(verdict.error).toBeNull();
    expect(verdict.status).toBe("fail");
    expect(verdict.score.survived).toBe(2);
    expect(verdict.mutants.map((mutant) => mutant.line)).toEqual([3, 3]);
  });
});
