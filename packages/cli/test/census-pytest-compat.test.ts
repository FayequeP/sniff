import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runPytestCensus } from "../src/census/pytest.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const python = spawnSync("python3", ["-c", "import pytest; print(pytest.__version__)"], {
  encoding: "utf8",
});
const pytestVersion = python.stdout.trim();
const pytest732 = /^7\.3\.(?:[2-9]|\d{2,})(?:\D|$)/.test(pytestVersion);
const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const environment = { ...process.env };
let temp: string;
let project: string;
let plugins: string;
let repo: Repo | undefined;

interface Oracle {
  args: string[];
  items: { file: string; name: string }[];
}

function write(path: string, contents: string): void {
  const filename = join(project, path);
  mkdirSync(dirname(filename), { recursive: true });
  writeFileSync(filename, contents);
}

function testFile(path: string, name: string): void {
  write(path, `def ${name}():\n    assert True\n`);
}

function oracle(cwd: string): Oracle {
  const output = join(temp, "oracle.json");
  const result = spawnSync(
    "python3",
    ["-m", "pytest", "--collect-only", "-q", "-p", "sniff_oracle"],
    {
      cwd,
      encoding: "utf8",
      env: { ...process.env, SNIFF_ORACLE: output, PYTEST_PLUGINS: "" },
    },
  );
  expect([0, 5], `${result.stdout}\n${result.stderr}`).toContain(result.status);
  return JSON.parse(readFileSync(output, "utf8")) as Oracle;
}

function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`));
}

function compare(files: string[], expectedArgs: string[], cwd = project): void {
  const baseline = oracle(cwd);
  expect(baseline.args).toEqual(expectedArgs);
  const marker = join(temp, "early.json");
  process.env.PYTEST_PLUGINS = "sniff_early_probe";
  process.env.SNIFF_EARLY_ROOTS = marker;
  const result = runPytestCensus({ root: project, cwd, files });
  const early = JSON.parse(readFileSync(marker, "utf8")) as string[];
  const selected = files.map((file) => resolve(project, file));
  const roots = baseline.args.map((arg) => resolve(cwd, arg.split("::", 1)[0] ?? arg));
  const eligible = selected.filter((file) => roots.some((root) => isInside(root, file)));
  if (eligible.length) expect(early.sort()).toEqual(eligible.sort());
  else expect(early.map((path) => basename(path))).toEqual(["sniff_census_probe.py"]);
  expect(result).toMatchObject({ state: "ok", reason: null });
  expect(result.tests.map(({ file, name }) => ({ file, name })).sort(byTest)).toEqual(
    baseline.items.filter(({ file }) => files.includes(file)).sort(byTest),
  );
  expect(result.tests.every((item) => item.status === "passed" && item.assertions === 1)).toBe(
    true,
  );
}

function byTest(a: { file: string; name: string }, b: { file: string; name: string }): number {
  return `${a.file}::${a.name}`.localeCompare(`${b.file}::${b.name}`);
}

beforeEach(() => {
  temp = realpathSync(mkdtempSync(join(tmpdir(), "sniff-pytest-compat-")));
  project = join(temp, "project");
  plugins = join(temp, "plugins");
  mkdirSync(project);
  mkdirSync(plugins);
  writeFileSync(
    join(plugins, "sniff_oracle.py"),
    `import json, os
from pathlib import Path

def pytest_collection_finish(session):
    root = Path(os.environ["SNIFF_PROJECT"])
    items = []
    for item in session.items:
        path = Path(str(getattr(item, "path", None) or item.fspath)).resolve()
        items.append({"file": path.relative_to(root).as_posix(), "name": item.nodeid.partition("::")[2]})
    Path(os.environ["SNIFF_ORACLE"]).write_text(json.dumps({"args": list(session.config.args), "items": items}))
`,
  );
  writeFileSync(
    join(plugins, "sniff_early_probe.py"),
    `import json, os, pytest
from pathlib import Path

@pytest.hookimpl(hookwrapper=True)
def pytest_load_initial_conftests(early_config):
    Path(os.environ["SNIFF_EARLY_ROOTS"]).write_text(json.dumps(early_config.known_args_namespace.file_or_dir))
    yield
`,
  );
  writeFileSync(
    join(plugins, "sitecustomize.py"),
    `import os
if os.environ.get("SNIFF_FAKE_PYTEST_VERSION"):
    import pytest
    pytest.__version__ = os.environ["SNIFF_FAKE_PYTEST_VERSION"]
`,
  );
  process.env.PYTHONPATH = [plugins, environment.PYTHONPATH].filter(Boolean).join(delimiter);
  process.env.PYTEST_DISABLE_PLUGIN_AUTOLOAD = "1";
  process.env.PYTEST_ADDOPTS = "";
  process.env.PYTEST_PLUGINS = "";
  process.env.SNIFF_PROJECT = project;
});

afterEach(() => {
  for (const key of [
    "PYTHONPATH",
    "PYTEST_DISABLE_PLUGIN_AUTOLOAD",
    "PYTEST_ADDOPTS",
    "PYTEST_PLUGINS",
    "SNIFF_PROJECT",
    "SNIFF_EARLY_ROOTS",
    "SNIFF_FAKE_PYTEST_VERSION",
  ]) {
    if (environment[key] === undefined) delete process.env[key];
    else process.env[key] = environment[key];
  }
  repo?.cleanup();
  repo = undefined;
  rmSync(temp, { recursive: true, force: true });
});

describe.skipIf(python.status !== 0)("pytest discovery compatibility", { timeout: 60_000 }, () => {
  it.skipIf(pytest732)(
    "matches pytest's explicit ini and environment addopts over testpaths",
    () => {
      write("pytest.ini", "[pytest]\naddopts = tests/one\ntestpaths = elsewhere\n");
      testFile("tests/one/test_a.py", "test_a");
      testFile("tests/two/test_b.py", "test_b");
      testFile("elsewhere/test_c.py", "test_c");
      process.env.PYTEST_ADDOPTS = "tests/two";
      compare(
        ["tests/one/test_a.py", "tests/two/test_b.py", "elsewhere/test_c.py"],
        ["tests/one", "tests/two"],
      );
    },
  );

  it.skipIf(pytest732)("matches recursive, sorted testpaths wildcard roots", () => {
    write("pytest.ini", "[pytest]\ntestpaths = suites/**/test_*.py\n");
    testFile("suites/z/test_z.py", "test_z");
    testFile("suites/a/test_a.py", "test_a");
    testFile("suites/nested/deep/test_b.py", "test_b");
    testFile("elsewhere/test_c.py", "test_c");
    compare(
      [
        "suites/z/test_z.py",
        "suites/a/test_a.py",
        "suites/nested/deep/test_b.py",
        "elsewhere/test_c.py",
      ],
      ["suites/a/test_a.py", "suites/nested/deep/test_b.py", "suites/z/test_z.py"],
    );
  });

  it.each(["", "testpaths =\n"])(
    "uses the invocation directory for empty testpaths (%s)",
    (setting) => {
      write("pytest.ini", `[pytest]\n${setting}`);
      testFile("tests/test_a.py", "test_a");
      testFile("other/test_b.py", "test_b");
      compare(["tests/test_a.py", "other/test_b.py"], [project]);
    },
  );

  it.skipIf(pytest732)("falls back to the invocation directory for unmatched testpaths", () => {
    write("pytest.ini", "[pytest]\ntestpaths = missing/**/*.py\n");
    testFile("tests/test_a.py", "test_a");
    testFile("other/test_b.py", "test_b");
    compare(["tests/test_a.py", "other/test_b.py"], [project]);
  });

  it.skipIf(pytest732)("ignores root testpaths when invoked from a subdirectory", () => {
    write("pytest.ini", "[pytest]\ntestpaths = tests\n");
    testFile("tests/test_root.py", "test_root");
    testFile("subdir/test_local.py", "test_local");
    compare(["subdir/test_local.py"], [join(project, "subdir")], join(project, "subdir"));
  });

  it("keeps explicit node selection focused and unverified", () => {
    write("pytest.ini", "[pytest]\naddopts = tests/test_a.py::test_target\n");
    write(
      "tests/test_a.py",
      "def test_target():\n    assert True\ndef test_other():\n    assert True\n",
    );
    const baseline = oracle(project);
    expect(baseline.args).toEqual(["tests/test_a.py::test_target"]);
    expect(baseline.items).toEqual([{ file: "tests/test_a.py", name: "test_target" }]);
    const result = runPytestCensus({ root: project, cwd: project, files: ["tests/test_a.py"] });
    expect(result).toMatchObject({
      state: "unverified",
      reason: expect.stringContaining("pytest selects individual test nodes"),
      tests: [{ file: "tests/test_a.py", name: "test_target" }],
    });
  });

  it("keeps pyargs unverified even when real pytest resolves the package", () => {
    write("pytest.ini", "[pytest]\naddopts = --pyargs compat_package\n");
    write("compat_package/__init__.py", "");
    testFile("compat_package/test_package.py", "test_package");
    const marker = join(temp, "package-conftest-imported");
    write(
      "compat_package/conftest.py",
      `from pathlib import Path\nPath(${JSON.stringify(marker)}).touch()\n`,
    );
    const baseline = oracle(project);
    expect(baseline.args).toEqual(["compat_package"]);
    expect(baseline.items).toEqual([
      { file: "compat_package/test_package.py", name: "test_package" },
    ]);
    expect(readFileSync(marker, "utf8")).toBe("");
    rmSync(marker);
    expect(
      runPytestCensus({ root: project, cwd: project, files: ["compat_package/test_package.py"] }),
    ).toMatchObject({
      state: "unverified",
      reason: expect.stringContaining("package-name selection"),
    });
    expect(() => readFileSync(marker)).toThrow();
  });

  it.skipIf(pytest732)("does not load an unrelated initial conftest even when pytest does", () => {
    write(
      "pytest.ini",
      "[pytest]\naddopts = tests/one tests/two\ntestpaths = tests/one tests/two\n",
    );
    testFile("tests/one/test_a.py", "test_a");
    testFile("tests/two/test_b.py", "test_b");
    const marker = join(temp, "unrelated-imported");
    write(
      "tests/two/conftest.py",
      `from pathlib import Path\nPath(${JSON.stringify(marker)}).touch()\n`,
    );
    const baseline = oracle(project);
    expect(baseline.args).toEqual(["tests/one", "tests/two"]);
    expect(readFileSync(marker, "utf8")).toBe("");
    rmSync(marker);
    const result = runPytestCensus({ root: project, cwd: project, files: ["tests/one/test_a.py"] });
    expect(result).toMatchObject({ state: "ok", tests: [{ name: "test_a", assertions: 1 }] });
    expect(() => readFileSync(marker)).toThrow();
  });

  it("does not load unrelated conftests when no selected file is eligible", () => {
    write("pytest.ini", "[pytest]\naddopts = other/test_b.py\n");
    testFile("tests/test_a.py", "test_a");
    testFile("other/test_b.py", "test_b");
    const marker = join(temp, "unrelated-imported");
    write(
      "other/conftest.py",
      `from pathlib import Path\nPath(${JSON.stringify(marker)}).touch()\n`,
    );
    expect(oracle(project).args).toEqual(["other/test_b.py"]);
    expect(readFileSync(marker, "utf8")).toBe("");
    rmSync(marker);
    const result = runPytestCensus({ root: project, cwd: project, files: ["tests/test_a.py"] });
    expect(result).toMatchObject({ state: "ok", tests: [], collectedFiles: [] });
    expect(() => readFileSync(marker)).toThrow();
  });

  it.runIf(pytest732)(
    "fails closed before pytest 7.3.2 can load unrelated testpaths conftests",
    () => {
      write("pytest.ini", "[pytest]\naddopts = selected/test_a.py\ntestpaths = unrelated\n");
      testFile("selected/test_a.py", "test_a");
      testFile("unrelated/test_b.py", "test_b");
      const marker = join(temp, "unrelated-imported");
      write(
        "unrelated/conftest.py",
        `from pathlib import Path\nPath(${JSON.stringify(marker)}).touch()\n`,
      );
      expect(oracle(project).args).toEqual(["selected/test_a.py"]);
      expect(readFileSync(marker, "utf8")).toBe("");
      rmSync(marker);
      const result = runPytestCensus({
        root: project,
        cwd: project,
        files: ["selected/test_a.py"],
      });
      expect(result).toMatchObject({
        state: "unverified",
        reason: expect.stringMatching(/7\.3\.2.*upgrade.*7\.4.*downgrade.*7\.3\.1/),
      });
      expect(() => readFileSync(marker)).toThrow();
    },
  );

  it.each(["7.1.9", "10.0.0"])(
    "fails closed before loading conftests for unproven pytest %s",
    (version) => {
      process.env.SNIFF_FAKE_PYTEST_VERSION = version;
      testFile("tests/test_a.py", "test_a");
      const marker = join(temp, "unrelated-imported");
      write(
        "tests/conftest.py",
        `from pathlib import Path\nPath(${JSON.stringify(marker)}).touch()\n`,
      );
      expect(
        runPytestCensus({ root: project, cwd: project, files: ["tests/test_a.py"] }),
      ).toMatchObject({
        state: "unverified",
        reason: expect.stringContaining("pytest 7.2 through 9.x"),
      });
      expect(() => readFileSync(marker)).toThrow();
    },
  );

  it("detects a removed assertion in a plain two-ref CLI check", () => {
    repo = createRepo();
    repo.write("tests/test_math.py", "def test_math():\n    assert 1 == 1\n    assert 2 == 2\n");
    const base = repo.commit("base");
    repo.write("tests/test_math.py", "def test_math():\n    assert 1 == 1\n");
    const head = repo.commit("head");
    const result = spawnSync(
      process.execPath,
      [bin, "check", "--no-mutation", "--base", base, "--head", head],
      {
        cwd: repo.dir,
        encoding: "utf8",
        env: process.env,
      },
    );
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: "fail",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
      weakening: expect.arrayContaining([
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "error",
          test: "test_math",
        }),
      ]),
    });
  });
});
