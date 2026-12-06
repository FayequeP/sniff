import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import { runPytestCensus } from "../src/census/pytest.js";

const hasPytest = spawnSync("python3", ["-c", "import pytest"], { encoding: "utf8" }).status === 0;
const hasFocusPlugins =
  spawnSync("python3", ["-c", "import pytest_only.plugin, pytest_autofocus.plugin"], {
    encoding: "utf8",
  }).status === 0;
let root: string;

function projectFile(path: string, source: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
}

function run(files = ["project/tests/test_example.py"]) {
  return runPytestCensus({ root, cwd: join(root, "project"), files });
}

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe.skipIf(!hasPytest)("pytest census with the real runner", { timeout: 30_000 }, () => {
  function setup(source: string): void {
    root = mkdtempSync(join(tmpdir(), "sniff-census-pytest-test-"));
    projectFile("project/tests/test_example.py", source);
  }

  it("counts rewritten assertions across setup, parametrized calls, teardown, and helpers", () => {
    setup(`import pytest
from helpers import check_value

@pytest.fixture
def data():
    assert 1 == 1
    yield 2
    assert 3 == 3

@pytest.mark.parametrize("value", [2, 3])
def test_value(data, value):
    check_value(value)
    assert data == 2

def test_no_assertions():
    pass
`);
    projectFile("project/tests/helpers.py", "def check_value(value):\n    assert value > 0\n");
    projectFile("project/tests/test_unrelated.py", "raise RuntimeError('must not run')\n");
    const result = run();
    expect(result).toMatchObject({ state: "ok", reason: null, focused: [] });
    expect(result.tests).toEqual([
      {
        file: "project/tests/test_example.py",
        name: "test_value[2]",
        status: "passed",
        assertions: 4,
        line: 10,
      },
      {
        file: "project/tests/test_example.py",
        name: "test_value[3]",
        status: "passed",
        assertions: 4,
        line: 10,
      },
      {
        file: "project/tests/test_example.py",
        name: "test_no_assertions",
        status: "passed",
        assertions: 0,
        line: 15,
      },
    ]);
  });

  it.each(["module", "session"])(
    "keeps test assertion counts stable around %s-scoped fixture setup and teardown",
    (scope) => {
      const source = `import pytest

@pytest.fixture(scope="${scope}", autouse=True)
def shared(request):
    assert True
    with pytest.raises(ValueError):
        raise ValueError()
    def finish():
        assert True
        with pytest.raises(ValueError):
            raise ValueError()
    request.addfinalizer(finish)
    yield
    assert True

@pytest.fixture
def own():
    assert True
    yield
    assert True

def test_existing(own):
    assert True
`;
      setup(source);
      const base = run();
      projectFile(
        "project/tests/test_example.py",
        source.replace(
          "def test_existing(own):",
          "def test_inserted():\n    assert True\n\ndef test_existing(own):",
        ),
      );
      const head = run();
      expect(base.state).toBe("ok");
      expect(head.state).toBe("ok");
      expect(base.tests.find((test) => test.name === "test_existing")?.assertions).toBe(3);
      expect(head.tests.find((test) => test.name === "test_existing")?.assertions).toBe(3);
      expect(head.tests.find((test) => test.name === "test_inserted")?.assertions).toBe(1);
      expect(
        compareCensus(base, head, []).filter((finding) => finding.rule === "assertions_removed"),
      ).toEqual([]);

      projectFile(
        "project/tests/test_example.py",
        source.replace(
          "def test_existing(own):\n    assert True",
          "def test_existing(own):\n    pass",
        ),
      );
      const weaker = run();
      expect(weaker.state).toBe("ok");
      expect(compareCensus(base, weaker, [])).toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", test: "test_existing" }),
      );
    },
  );

  it("excludes shared fixture assertions during parameterized setup and teardown", () => {
    setup(`import pytest

@pytest.fixture(scope="module", params=[1, 2])
def shared(request):
    assert True
    yield request.param
    assert True

def test_value(shared):
    assert shared in (1, 2)
`);
    expect(run()).toMatchObject({
      state: "ok",
      tests: [
        { name: "test_value[1]", assertions: 1 },
        { name: "test_value[2]", assertions: 1 },
      ],
    });
  });

  it("honors parameterization that widens a fixture's effective scope", () => {
    setup(`import pytest

@pytest.fixture
def shared(request):
    assert True
    yield request.param
    assert True

@pytest.mark.parametrize("shared", [1, 2], indirect=True, scope="module")
def test_value(shared):
    assert shared in (1, 2)
`);
    expect(run()).toMatchObject({
      state: "ok",
      tests: [
        { name: "test_value[1]", assertions: 1 },
        { name: "test_value[2]", assertions: 1 },
      ],
    });
  });

  it("excludes shared xunit setup and teardown but counts the test assertion", () => {
    setup(`def setup_module():
    assert True

def teardown_module():
    assert True

class TestExample:
    @classmethod
    def setup_class(cls):
        assert True

    @classmethod
    def teardown_class(cls):
        assert True

    def test_one(self):
        assert True
`);
    expect(run()).toMatchObject({
      state: "ok",
      tests: [{ name: "TestExample::test_one", status: "passed", assertions: 1 }],
    });
  });

  it.each([
    ["setup", "    assert False\n    yield\n"],
    ["teardown", "    yield\n    assert False\n"],
  ])("still reports a genuine shared fixture %s failure", (_phase, body) => {
    setup(`import pytest

@pytest.fixture(scope="module", autouse=True)
def shared():
${body}
def test_plain():
    assert True
`);
    expect(run()).toMatchObject({
      state: "failed",
      tests: [{ name: "test_plain", status: "failed" }],
    });
  });

  it("records skips and xfails without treating either as zero assertions", () => {
    setup(`import pytest

@pytest.mark.skip(reason="later")
def test_skip():
    assert False

@pytest.mark.xfail(reason="known")
def test_xfail():
    assert False

@pytest.mark.xfail(reason="known")
def test_xpass():
    assert True
`);
    const result = run();
    expect(result.state).toBe("ok");
    expect(
      result.tests.map(({ name, status, assertions }) => ({ name, status, assertions })),
    ).toEqual([
      { name: "test_skip", status: "skipped", assertions: null },
      { name: "test_xfail", status: "skipped", assertions: null },
      { name: "test_xpass", status: "skipped", assertions: null },
    ]);
  });

  it.each([
    ["call", "def test_failure():\n    assert False\n"],
    [
      "setup",
      "import pytest\n@pytest.fixture\ndef setup():\n    assert False\ndef test_failure(setup):\n    pass\n",
    ],
    [
      "teardown",
      "import pytest\n@pytest.fixture\ndef setup():\n    yield\n    assert False\ndef test_failure(setup):\n    pass\n",
    ],
  ])("reports a genuine %s failure", (_phase, source) => {
    setup(source);
    const result = run();
    expect(result).toMatchObject({
      state: "failed",
      reason: expect.stringMatching(/failure/),
      tests: [{ status: "failed" }],
    });
  });

  it("fails closed when collection fails", () => {
    setup("import missing_census_test_dependency\n\ndef test_never():\n    pass\n");
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/collection/),
    });
  });

  it.each([
    ["missing fixture", "def test_missing(not_an_installed_fixture):\n    pass\n"],
    [
      "missing runtime dependency",
      "def test_missing():\n    import missing_census_runtime_dependency\n",
    ],
  ])("treats a %s as an infrastructure problem", (_kind, source) => {
    setup(source);
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/dependency or pytest fixture/),
    });
  });

  it("fails closed when configuration deselects a test", () => {
    setup("def test_keep():\n    assert True\n\ndef test_remove():\n    assert True\n");
    projectFile("project/pytest.ini", "[pytest]\naddopts = -k keep\n");
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/deselected|filtered/),
    });
  });

  it("fails closed without inventing focus evidence for a custom selection hook", () => {
    setup(
      "import pytest\n@pytest.mark.focus\ndef test_focus():\n    assert True\ndef test_other():\n    assert True\n",
    );
    projectFile(
      "project/pytest.ini",
      "[pytest]\naddopts = -p no:only -p no:autofocus\nmarkers =\n    focus: selected by a custom hook\n",
    );
    projectFile(
      "project/conftest.py",
      `def pytest_collection_modifyitems(config, items):
    selected = [item for item in items if item.get_closest_marker("focus")]
    if selected:
        config.hook.pytest_deselected(items=[item for item in items if item not in selected])
        items[:] = selected
`,
    );
    expect(run()).toMatchObject({
      state: "unverified",
      focused: [],
      reason: expect.stringMatching(/focus markers cannot be verified/),
    });
  });

  it.skipIf(!hasFocusPlugins)(
    "reports focus observed through the installed pytest-only plugin",
    () => {
      setup("import pytest\n@pytest.mark.only\ndef test_focus():\n    assert True\n");
      projectFile("project/pytest.ini", "[pytest]\naddopts = -p no:autofocus\n");
      expect(run()).toMatchObject({
        state: "ok",
        focused: [{ file: "project/tests/test_example.py", name: "test_focus", line: 2 }],
      });
    },
  );

  it.skipIf(!hasFocusPlugins)(
    "reports autofocus evidence while preserving incomplete collection",
    () => {
      setup(
        "import pytest\n@pytest.mark.focus\ndef test_focus():\n    assert True\ndef test_other():\n    assert True\n",
      );
      projectFile("project/pytest.ini", "[pytest]\naddopts = -p no:only --auto-focus\n");
      expect(run()).toMatchObject({
        state: "unverified",
        reason: expect.stringMatching(/deselected|filtered/),
        focused: [{ file: "project/tests/test_example.py", name: "test_focus", line: 2 }],
      });
    },
  );

  it("fails closed when setup-only mode omits a test call", () => {
    setup("def test_never():\n    assert True\n");
    projectFile("project/pytest.ini", "[pytest]\naddopts = --setup-only\n");
    expect(run()).toMatchObject({ state: "unverified", reason: expect.stringMatching(/phase/) });
  });

  it("accepts an empty file only when pytest actually collects it", () => {
    setup("value = 1\n");
    expect(run()).toEqual({
      tests: [],
      focused: [],
      collectedFiles: ["project/tests/test_example.py"],
      consideredFiles: ["project/tests/test_example.py"],
      state: "ok",
      reason: null,
    });
  });

  it("respects testpaths and filename patterns without importing unrelated tests", () => {
    setup("def test_selected():\n    assert True\n");
    projectFile("project/pytest.ini", "[pytest]\ntestpaths = tests\npython_files = check_*.py\n");
    projectFile("project/tests/check_case.py", "def test_custom():\n    assert True\n");
    projectFile("project/tests/check_unrelated.py", "raise RuntimeError('must not import')\n");
    projectFile("project/examples/check_outside.py", "raise RuntimeError('outside testpaths')\n");
    projectFile(
      "project/examples/conftest.py",
      "raise RuntimeError('outside fixtures must not import')\n",
    );
    expect(run(["project/tests/check_case.py"])).toMatchObject({
      state: "ok",
      collectedFiles: ["project/tests/check_case.py"],
      tests: [{ name: "test_custom" }],
    });
    expect(run()).toMatchObject({ state: "ok", collectedFiles: [], tests: [] });
    expect(run(["project/examples/check_outside.py"])).toMatchObject({
      state: "ok",
      collectedFiles: [],
      tests: [],
    });
  });

  it("honours project ignore rules without importing ignored files", () => {
    setup("raise RuntimeError('ignored file must not import')\n");
    projectFile("project/pytest.ini", "[pytest]\naddopts = --ignore=tests/test_example.py\n");
    expect(run()).toMatchObject({ state: "ok", collectedFiles: [], tests: [] });
  });

  it("does not execute unrelated files named as initial paths in addopts", () => {
    setup("def test_selected():\n    assert True\n");
    projectFile("project/tests/test_unrelated.py", "raise RuntimeError('must not import')\n");
    projectFile("project/pytest.ini", "[pytest]\naddopts = tests/test_unrelated.py\n");
    expect(run()).toMatchObject({ state: "ok", collectedFiles: [], tests: [] });
  });

  it("does not trust stale bytecode from an earlier ordinary pytest run", () => {
    setup("def test_cached():\n    assert True\n    assert 2 == 2\n");
    const cwd = join(root, "project");
    const prior = spawnSync("python3", ["-m", "pytest", "-q", "tests/test_example.py"], {
      cwd,
      encoding: "utf8",
    });
    expect(prior.status).toBe(0);
    expect(existsSync(join(cwd, "tests/__pycache__"))).toBe(true);
    expect(run()).toMatchObject({ state: "ok", tests: [{ assertions: 2 }] });
  });

  it("rejects a Python interpreter that ignores the isolated bytecode cache", () => {
    setup("def test_cached():\n    assert True\n");
    const found = spawnSync("python3", ["-c", "import sys; print(sys.executable)"], {
      encoding: "utf8",
    });
    expect(found.status).toBe(0);
    projectFile(
      "project/.venv/bin/python",
      `#!/bin/sh\nexec ${JSON.stringify(found.stdout.trim())} -E "$@"\n`,
    );
    chmodSync(join(root, "project/.venv/bin/python"), 0o755);
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/isolated assertion cache/),
    });
  });

  it("rejects pytest releases that cannot isolate rewritten bytecode", () => {
    setup("def test_cached():\n    assert True\n");
    projectFile("project/pytest.py", '__version__ = "5.2.4"\n');
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/pytest 5\.3/),
    });
  });

  it("marks unrewritten test modules and helper assertions as unverified", () => {
    setup('"""PYTEST_DONT_REWRITE"""\ndef test_plain():\n    assert True\n');
    expect(run()).toMatchObject({
      state: "unverified",
      tests: [{ assertions: null }],
      reason: expect.stringMatching(/rewrit/),
    });
  });

  it("does not count pytest.raises, unittest checks, or explicit AssertionError checks as zero", () => {
    setup(`import pytest
import unittest
from functools import partial

expect_error = partial(pytest.raises, ValueError)

def test_raises():
    with pytest.raises(ValueError):
        raise ValueError()

class TestUnittest(unittest.TestCase):
    def test_equal(self):
        self.assertEqual(1, 1)

def test_explicit():
    if False:
        raise AssertionError()

def test_indirect_raises():
    with expect_error():
        raise ValueError()

def test_rewritten():
    assert True
`);
    const result = run();
    expect(result.state).toBe("ok");
    expect(result.reason).toMatch(/not counted/);
    expect(result.tests.map((test) => test.assertions)).toEqual([null, null, null, null, 1]);
  });

  it("keeps test identity while marking unrewritten helper counts unavailable", () => {
    setup("from app.helper import check\n\ndef test_helper():\n    check()\n");
    projectFile("project/app/helper.py", "def check():\n    assert True\n");
    expect(run()).toMatchObject({
      state: "ok",
      tests: [{ assertions: null }],
      reason: expect.stringMatching(/rewrit/),
    });
  });

  it("still reports a genuine failing test when another assertion count is unavailable", () => {
    setup(
      "import pytest\n\ndef test_raises():\n    with pytest.raises(ValueError):\n        raise ValueError()\n\ndef test_failure():\n    assert False\n",
    );
    expect(run()).toMatchObject({
      state: "failed",
      tests: [
        { name: "test_raises", status: "passed", assertions: null },
        { name: "test_failure", status: "failed" },
      ],
    });
  });

  it("fails closed when test execution continues in another thread", () => {
    setup(
      "import threading\n\ndef test_thread():\n    worker = threading.Thread(target=lambda: None)\n    worker.start()\n    worker.join()\n",
    );
    expect(run()).toMatchObject({ state: "unverified", reason: expect.stringMatching(/thread/) });
  });

  it("keeps the test result and marks the run unverified when the census profiler fails", () => {
    setup(
      'import sys\n\ndef helper():\n    return 5\n\ndef test_profiled():\n    census = sys.getprofile().__self__\n\n    def broken(filename):\n        raise OSError("injected census path failure")\n\n    census.category = broken\n    assert helper() == 5\n',
    );
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/the census could not record evidence/),
      tests: [{ name: "test_profiled", status: "passed" }],
    });
  });

  it("keeps the run verified but drops assertion counts for a test that starts a subprocess", () => {
    setup(
      "import subprocess, sys\n\ndef test_child():\n    subprocess.run([sys.executable, '-c', 'assert True'], check=True)\n    assert True\n\ndef test_plain():\n    assert True\n",
    );
    expect(run()).toMatchObject({
      state: "ok",
      reason: expect.stringMatching(/assertions in subprocesses cannot be instrumented/),
      tests: [
        { name: "test_child", status: "passed", assertions: null },
        { name: "test_plain", status: "passed", assertions: 1 },
      ],
    });
  });

  it("keeps per-call profiling cost independent of library call volume and stack depth", () => {
    const library = mkdtempSync(join(tmpdir(), "sniff-census-deep-library-"));
    writeFileSync(
      join(library, "deep_library.py"),
      "def leaf(value):\n    return value\n\ndef descend(depth, calls):\n    if depth:\n        return descend(depth - 1, calls)\n    return sum(leaf(1) for _ in range(calls))\n",
    );
    const timed = (depth: number, calls: number) => {
      setup(`import sys
sys.path.insert(0, ${JSON.stringify(library)})
from deep_library import descend

def test_deep():
    assert descend(${depth}, ${calls}) == ${calls}
`);
      const started = performance.now();
      const result = run();
      const elapsed = performance.now() - started;
      rmSync(root, { recursive: true, force: true });
      expect(result, result.reason ?? "").toMatchObject({
        state: "ok",
        tests: [{ name: "test_deep", status: "passed", assertions: 1 }],
      });
      return elapsed;
    };
    try {
      const light = timed(1, 1);
      const heavy = timed(150, 64_000);
      expect(heavy - light, `light ${light} ms, heavy ${heavy} ms`).toBeLessThan(10_000);
    } finally {
      rmSync(library, { recursive: true, force: true });
    }
  }, 300_000);

  it.each(["fork", "spawn"])(
    "fails closed when collection warms a %s process pool used by a test",
    (method) => {
      if (method === "fork" && process.platform === "win32") return;
      setup(`import atexit
import multiprocessing
from concurrent.futures import ProcessPoolExecutor
from worker_module import worker_assert

pool = ProcessPoolExecutor(max_workers=1, mp_context=multiprocessing.get_context("${method}"))
atexit.register(pool.shutdown)
assert pool.submit(abs, -1).result(timeout=10) == 1

def test_pool():
    assert pool.submit(worker_assert, 1).result(timeout=10) == 1
`);
      projectFile(
        "project/tests/worker_module.py",
        "def worker_assert(value):\n    assert value == 1\n    return value\n",
      );
      expect(run()).toMatchObject({
        state: "unverified",
        reason: expect.stringMatching(/subprocess/),
        tests: [{ name: "test_pool", status: "passed" }],
      });
    },
    60_000,
  );

  it("fails closed when collection warms a thread pool used by a test", () => {
    setup(`import atexit
from concurrent.futures import ThreadPoolExecutor

pool = ThreadPoolExecutor(max_workers=1)
atexit.register(pool.shutdown)
assert pool.submit(abs, -1).result(timeout=10) == 1

def test_pool():
    assert pool.submit(abs, -1).result(timeout=10) == 1
`);
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/thread/),
      tests: [{ name: "test_pool", status: "passed" }],
    });
  });

  it("fails closed when collection launches a subprocess", () => {
    setup(`import subprocess, sys
subprocess.run([sys.executable, "-c", "assert True"], check=True)

def test_plain():
    assert True
`);
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/subprocess/),
      tests: [{ name: "test_plain", status: "passed" }],
    });
  });

  it("fails closed when collection starts a spawn process without a worker thread", () => {
    setup(`import multiprocessing

worker = multiprocessing.get_context("spawn").Process(target=abs, args=(-1,))
worker.start()
worker.join(timeout=10)
assert worker.exitcode == 0

def test_plain():
    assert True
`);
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/subprocess/),
      tests: [{ name: "test_plain", status: "passed" }],
    });
  });

  it("fails closed if a collection hook replaces the worker profiler", () => {
    setup("def test_plain():\n    assert True\n");
    projectFile(
      "project/conftest.py",
      "import sys\n\ndef pytest_collection_modifyitems(items):\n    sys.setprofile(None)\n",
    );
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/profiler was changed/),
      tests: [{ name: "test_plain", status: "passed" }],
    });
  });

  it("fails closed when asynchronous code runs inside a test", () => {
    setup(
      "import asyncio\n\nasync def check():\n    assert True\n\ndef test_async():\n    asyncio.run(check())\n",
    );
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/asynchronous/),
    });
  });

  it("does not disable an explicitly optimized Python environment", () => {
    setup("def test_optimized():\n    assert True\n");
    const original = process.env.PYTHONOPTIMIZE;
    process.env.PYTHONOPTIMIZE = "1";
    try {
      expect(run()).toMatchObject({
        state: "unverified",
        reason: expect.stringMatching(/optimized Python/),
      });
    } finally {
      if (original === undefined) delete process.env.PYTHONOPTIMIZE;
      else process.env.PYTHONOPTIMIZE = original;
    }
  });

  it("gives a subprocess the parent's import order when the Python path points into the original checkout", () => {
    root = mkdtempSync(join(tmpdir(), "sniff-census-pytest-test-"));
    for (const side of ["original", "snapshot"]) {
      projectFile(`${side}/src/app_settings.py`, "MODE = 'standard'\n");
    }
    projectFile("addons/app_settings.py", "MODE = 'compat'\n");
    projectFile("snapshot/pytest.ini", "[pytest]\n");
    projectFile(
      "snapshot/test_feature.py",
      `import subprocess, sys

import pytest


def test_feature():
    mode = subprocess.check_output([sys.executable, "-c", "from app_settings import MODE; print(MODE)"], text=True).strip()
    if mode == "compat":
        pytest.skip("not available with compat settings")
    assert mode == "standard"
`,
    );
    const census = (source: string) => {
      const previous = process.env.PYTHONPATH;
      process.env.PYTHONPATH = [join(root, "addons"), join(root, source)].join(delimiter);
      try {
        return runPytestCensus({
          root: join(root, "snapshot"),
          cwd: join(root, "snapshot"),
          originRoot: join(root, "original"),
          files: ["test_feature.py"],
        });
      } finally {
        if (previous === undefined) delete process.env.PYTHONPATH;
        else process.env.PYTHONPATH = previous;
      }
    };
    expect(census("snapshot/src")).toMatchObject({
      state: "ok",
      tests: [{ name: "test_feature", status: "skipped" }],
    });
    expect(census("original/src")).toMatchObject({
      state: "ok",
      tests: [{ name: "test_feature", status: "skipped" }],
    });
  });

  describe("subprocesses while the Python path points into the original checkout", () => {
    function census(test: string, extraPath: string[] = []) {
      root = mkdtempSync(join(tmpdir(), "sniff-census-pytest-test-"));
      for (const side of ["original", "snapshot"]) {
        projectFile(`${side}/src/app_settings.py`, `SIDE = "${side}"\n`);
      }
      projectFile("original/extra/dirty_only.py", "VALUE = 1\n");
      projectFile("custom/sitecustomize.py", 'MARK = "project"\n');
      projectFile("snapshot/pytest.ini", "[pytest]\n");
      projectFile(
        "snapshot/test_child.py",
        `import os, subprocess, sys\n\n\ndef test_child():\n${test}`,
      );
      const previous = process.env.PYTHONPATH;
      process.env.PYTHONPATH = [...extraPath, "original/src", "original/extra"]
        .map((path) => join(root, path))
        .join(delimiter);
      try {
        return runPytestCensus({
          root: join(root, "snapshot"),
          cwd: join(root, "snapshot"),
          originRoot: join(root, "original"),
          files: ["test_child.py"],
        });
      } finally {
        if (previous === undefined) delete process.env.PYTHONPATH;
        else process.env.PYTHONPATH = previous;
      }
    }
    const child = (code: string, options = "") =>
      `    out = subprocess.run([sys.executable, "-c", ${JSON.stringify(code)}], check=True, capture_output=True, text=True${options})\n`;

    it("verifies a child that imports only snapshot code", () => {
      expect(
        census(
          `${child("import app_settings; print(app_settings.SIDE)")}    assert out.stdout.strip() == "snapshot"\n`,
        ),
      ).toMatchObject({
        state: "ok",
        reason: expect.stringMatching(/assertions in subprocesses cannot be instrumented/),
        tests: [{ name: "test_child", status: "passed", assertions: null }],
      });
    });

    it("keeps the project's own sitecustomize in the child", () => {
      expect(
        census(
          `${child("import sitecustomize; print(sitecustomize.MARK)")}    assert out.stdout.strip() == "project" and out.stderr == ""\n`,
          ["custom"],
        ),
      ).toMatchObject({ state: "ok", tests: [{ status: "passed" }] });
    });

    const failedLaunch =
      '    try:\n        subprocess.run([sys.executable, "-c", "pass"], cwd=os.path.join(os.getcwd(), "missing"))\n    except OSError:\n        pass\n    else:\n        raise AssertionError("the launch should fail")\n';

    it("resolves a bare interpreter name from a relative PATH entry in the child's working directory", () => {
      expect(
        census(
          '    import tempfile\n    work = tempfile.mkdtemp()\n    os.mkdir(os.path.join(work, "bin"))\n    os.symlink(sys.executable, os.path.join(work, "bin", "census-python"))\n    subprocess.run(["census-python", "-c", "pass"], cwd=work, env=dict(os.environ, PATH="bin"), check=True)\n',
        ),
      ).toMatchObject({ state: "ok", tests: [{ status: "passed" }] });
    });

    it("keeps a run verified when a launch fails before any child exists", () => {
      expect(census(failedLaunch)).toMatchObject({ state: "ok", tests: [{ status: "passed" }] });
    });

    it.each([
      ["succeeds", 'subprocess.run([sys.executable, "-c", "pass"], check=True)'],
      [
        "fails before it runs",
        'try:\n                subprocess.run(["sniff-absent-program"])\n            except FileNotFoundError:\n                pass',
      ],
    ])("settles each launch when a nested launch on the same thread %s", (_, inner) => {
      expect(
        census(
          `    original = subprocess.Popen._close_pipe_fds\n    nested = []\n\n    def launch(self, *args):\n        original(self, *args)\n        if not nested:\n            nested.append(True)\n            ${inner}\n\n    subprocess.Popen._close_pipe_fds = launch\n    try:\n        subprocess.run([sys.executable, "-c", "pass"], check=True)\n    finally:\n        subprocess.Popen._close_pipe_fds = original\n    assert nested\n`,
        ),
      ).toMatchObject({
        state: "ok",
        reason: expect.not.stringMatching(/other than|launch raised|could not account/),
        tests: [{ status: "passed" }],
      });
    });

    it("keeps a run verified when an absent program cannot be found", () => {
      expect(
        census(
          '    try:\n        subprocess.run(["sniff-absent-program"])\n    except FileNotFoundError:\n        pass\n    else:\n        raise AssertionError("the program should be absent")\n',
        ),
      ).toMatchObject({
        state: "ok",
        reason: expect.not.stringMatching(/another program|other than/),
      });
    });

    it.each([
      [
        "follows a failed launch and skips the bootstrap",
        `${failedLaunch}    subprocess.run([sys.executable, "-I", "-c", "pass"], check=True)\n`,
        /did not run the census bootstrap/,
      ],
      [
        "raises after its launch created a child",
        '    original = subprocess.Popen._close_pipe_fds\n\n    def fail(self, *args):\n        original(self, *args)\n        raise RuntimeError("after the child exists")\n\n    subprocess.Popen._close_pipe_fds = fail\n    try:\n        subprocess.Popen([sys.executable, "-I", "-c", "pass"])\n    except RuntimeError:\n        pass\n    finally:\n        subprocess.Popen._close_pipe_fds = original\n',
        /a subprocess launch raised, so the census cannot prove whether a program ran/,
      ],
      [
        "imports a module only the original checkout has",
        child("import dirty_only"),
        /a subprocess imported code from the original checkout/,
      ],
      [
        "exits with os._exit right after importing original checkout code",
        child("import dirty_only, os; os._exit(0)"),
        /a subprocess imported code from the original checkout/,
      ],
      [
        "runs isolated with -I",
        '    subprocess.run([sys.executable, "-I", "-c", "pass"], check=True)\n',
        /did not run the census bootstrap/,
      ],
      [
        "runs without site with -S",
        '    subprocess.run([sys.executable, "-S", "-c", "pass"], check=True)\n',
        /did not run the census bootstrap/,
      ],
      [
        "replaces the environment",
        '    subprocess.run([sys.executable, "-c", "pass"], check=True, env={"PATH": os.environ["PATH"]})\n',
        /did not run the census bootstrap/,
      ],
      [
        "exits through os._exit",
        child("import os; os._exit(0)"),
        /did not reach the census exit callback without a recorded census fault/,
      ],
      [
        "loses an origin record after its check-in",
        child(
          'import subprocess\nwatch = next(cell.cell_contents for cell in subprocess.Popen._execute_child.__closure__ if type(cell.cell_contents).__name__ == "Watch")\ndef broken(line):\n    raise OSError("injected census write failure")\nwatch.write = broken\nimport dirty_only',
        ),
        /did not reach the census exit callback without a recorded census fault/,
      ],
      [
        "starts an isolated grandchild",
        child(
          'import subprocess, sys; subprocess.run([sys.executable, "-I", "-c", "pass"], check=True)',
        ),
        /did not run the census bootstrap/,
      ],
      [
        "starts a shell",
        '    subprocess.run("true", shell=True, check=True)\n',
        /a program other than the census Python/,
      ],
      [
        "calls os.system",
        '    assert os.system("true") == 0\n',
        /a process was started outside subprocess/,
      ],
      [
        "forks",
        "    pid = os.fork()\n    if pid == 0:\n        os._exit(0)\n    os.waitpid(pid, 0)\n",
        /a process was started outside subprocess/,
      ],
    ])("refuses a child that %s", (_, test, reason) => {
      expect(census(test)).toMatchObject({
        state: "unverified",
        reason: expect.stringMatching(reason),
      });
    });
  });

  function pytestVenv(directory: string, options: string[] = []) {
    const created = spawnSync(
      "python3",
      ["-m", "venv", "--system-site-packages", ...options, directory],
      {
        encoding: "utf8",
      },
    );
    expect(created.status, created.stderr).toBe(0);
    const python = join(directory, "bin/python");
    const probe = "import pathlib, pytest; print(pathlib.Path(pytest.__file__).parent.parent)";
    const sourceSite = spawnSync("python3", ["-c", probe], { encoding: "utf8" });
    const targetSite = spawnSync(python, ["-c", "import site; print(site.getsitepackages()[0])"], {
      encoding: "utf8",
    });
    expect(sourceSite.status, sourceSite.stderr).toBe(0);
    expect(targetSite.status, targetSite.stderr).toBe(0);
    const site = targetSite.stdout.trim();
    for (const entry of readdirSync(sourceSite.stdout.trim())) {
      if (
        /^(?:_pytest|pytest|pluggy|iniconfig|packaging|pygments|attr|attrs|tomli|exceptiongroup)(?:$|-)|^py\.py$/.test(
          entry,
        )
      ) {
        cpSync(join(sourceSite.stdout.trim(), entry), join(site, entry), { recursive: true });
      }
    }
    return { python, site };
  }

  it("watches subprocesses when a flat-layout editable finder maps into the original checkout", () => {
    root = mkdtempSync(join(tmpdir(), "sniff-census-pytest-test-"));
    const originalProject = join(root, "original/project");
    projectFile("original/project/census_flat/__init__.py", 'VALUE = "dirty"\n');
    projectFile("snapshot/project/census_flat/__init__.py", 'VALUE = "snapshot"\n');
    projectFile(
      "snapshot/project/tests/child.py",
      "import census_flat\nprint(census_flat.VALUE)\n",
    );
    projectFile(
      "snapshot/project/tests/test_example.py",
      'import pathlib, subprocess, sys\n\ndef test_child():\n    out = subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("child.py"))], check=True, capture_output=True, text=True)\n    assert out.stdout.strip() in ("dirty", "snapshot")\n',
    );
    const { site } = pytestVenv(join(root, "original/.venv"), ["--without-pip"]);
    writeFileSync(
      join(site, "__editable___census_flat_finder.py"),
      `import importlib.util, sys
MAPPING = {"census_flat": ${JSON.stringify(join(originalProject, "census_flat"))}}
NAMESPACES = {}


class _EditableFinder:
    @classmethod
    def find_spec(cls, fullname, path=None, target=None):
        if fullname in MAPPING:
            return importlib.util.spec_from_file_location(fullname, MAPPING[fullname] + "/__init__.py")
        return None


def install():
    if _EditableFinder not in sys.meta_path:
        sys.meta_path.append(_EditableFinder)
`,
    );
    writeFileSync(
      join(site, "__editable__.census_flat-0.0.1.pth"),
      "import __editable___census_flat_finder; __editable___census_flat_finder.install()\n",
    );
    expect(
      runPytestCensus({
        root: join(root, "snapshot"),
        cwd: join(root, "snapshot/project"),
        originRoot: join(root, "original"),
        files: ["project/tests/test_example.py"],
      }),
    ).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/a subprocess imported code from the original checkout/),
    });
  }, 60_000);

  it("imports an editable install from the snapshot and rejects code only the dirty checkout has", (context) => {
    root = mkdtempSync(join(tmpdir(), "sniff-census-pytest-test-"));
    const origin = join(root, "original");
    const snapshot = join(root, "snapshot");
    const originalProject = join(origin, "project");
    const snapshotProject = join(snapshot, "project");
    projectFile(
      "original/project/setup.py",
      'from setuptools import setup\nsetup(name="sniff-census-editable", version="0.0.1", packages=["census_editable"], package_dir={"": "src"})\n',
    );
    projectFile("original/project/src/census_editable/__init__.py", 'VALUE = "dirty"\n');
    projectFile("snapshot/project/src/census_editable/__init__.py", 'VALUE = "snapshot"\n');
    projectFile(
      "snapshot/project/tests/test_example.py",
      "def test_environment():\n    assert True\n",
    );

    const { python } = pytestVenv(join(origin, ".venv"));
    const backend = spawnSync(
      python,
      [
        "-m",
        "pip",
        "install",
        "--disable-pip-version-check",
        "setuptools==84.2.1",
        "wheel==0.48.0",
      ],
      { encoding: "utf8" },
    );
    if (backend.status !== 0) {
      expect(
        process.env.CI || process.env.SNIFF_EDITABLE_MARKER,
        `CI must run the editable-install test: ${backend.stderr}`,
      ).toBeFalsy();
      context.skip();
    }
    const installed = spawnSync(
      python,
      ["-m", "pip", "install", "--no-build-isolation", "--no-deps", "-e", originalProject],
      { encoding: "utf8" },
    );
    expect(installed.status, installed.stderr).toBe(0);
    const request = {
      root: snapshot,
      cwd: snapshotProject,
      originRoot: origin,
      files: ["project/tests/test_example.py"],
    };
    expect(runPytestCensus(request)).toMatchObject({ state: "ok", tests: [{ assertions: 1 }] });

    projectFile(
      "snapshot/project/tests/test_example.py",
      'from census_editable import VALUE\n\ndef test_snapshot():\n    assert VALUE == "snapshot"\n',
    );
    expect(runPytestCensus(request)).toMatchObject({
      state: "ok",
      tests: [{ name: "test_snapshot", status: "passed", assertions: 1 }],
    });

    projectFile(
      "snapshot/project/tests/test_example.py",
      'import subprocess, sys\n\ndef test_child():\n    subprocess.run([sys.executable, "-c", "import census_editable; assert census_editable.VALUE == \'snapshot\'"], check=True)\n',
    );
    expect(runPytestCensus(request)).toMatchObject({
      state: "ok",
      tests: [{ name: "test_child", status: "passed" }],
    });

    projectFile(
      "snapshot/project/tests/test_example.py",
      'from census_editable import VALUE\n\ndef test_snapshot():\n    assert VALUE == "snapshot"\n',
    );
    rmSync(join(snapshotProject, "src"), { recursive: true, force: true });
    projectFile(
      "snapshot/project/tests/test_example.py",
      'import subprocess, sys\n\ndef test_child():\n    subprocess.run([sys.executable, "-c", "import census_editable"], check=True)\n',
    );
    expect(runPytestCensus(request)).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/a subprocess imported code from the original checkout/),
    });
    projectFile(
      "snapshot/project/tests/test_example.py",
      'from census_editable import VALUE\n\ndef test_snapshot():\n    assert VALUE == "snapshot"\n',
    );
    expect(runPytestCensus(request)).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/original checkout/),
    });
    projectFile("original/project/.venv/bin/python", "#!/bin/sh\nexit 1\n");
    chmodSync(join(originalProject, ".venv/bin/python"), 0o755);
    expect(runPytestCensus(request)).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/Python environment/),
    });
    const version = spawnSync(python, ["-c", "import platform; print(platform.python_version())"], {
      encoding: "utf8",
    }).stdout.trim();
    if (process.env.SNIFF_EDITABLE_MARKER) {
      appendFileSync(process.env.SNIFF_EDITABLE_MARKER, `ran on Python ${version}\n`);
    }
  }, 120_000);
});

describe.skipIf(process.platform === "win32")("pytest census child fault handling", () => {
  it("keeps the caller's result and marks the run unverified when census code fails at each entry point", () => {
    const result = spawnSync(
      "python3",
      [
        fileURLToPath(new URL("./fixtures/census-child-faults.py", import.meta.url)),
        fileURLToPath(new URL("../py/sniff_census_child.py", import.meta.url)),
      ],
      { encoding: "utf8" },
    );
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split("\n")).toEqual([
      "audit hook: unchanged and unverified",
      "record write: unchanged and unverified",
      "launch wrapper (failed): unchanged and unverified",
      "launch wrapper (program): unchanged and unverified",
      "launch wrapper (prologue): unchanged and unverified",
      "bootstrap: unchanged and unverified",
      "project sitecustomize: unchanged and unverified",
      "finalize: unchanged and unverified",
    ]);
  });
});

describe("pytest census input and environment validation", () => {
  it("rejects missing, escaping, and non-POSIX selected paths", () => {
    root = mkdtempSync(join(tmpdir(), "sniff-census-pytest-test-"));
    projectFile("project/tests/test_example.py", "def test_a():\n    pass\n");
    for (const path of [
      "../outside.py",
      "project/tests/missing.py",
      "project\\tests\\test_example.py",
    ]) {
      expect(run([path]).state).toBe("unverified");
    }
  });

  it("does not fall back to another Python when the project environment cannot run pytest", () => {
    root = mkdtempSync(join(tmpdir(), "sniff-census-pytest-test-"));
    projectFile("project/tests/test_example.py", "def test_a():\n    pass\n");
    projectFile("project/.venv/bin/python", "#!/bin/sh\nexit 1\n");
    chmodSync(join(root, "project/.venv/bin/python"), 0o755);
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/Python environment/),
    });
  });

  it("does not fall back when a project virtualenv is present but has no interpreter", () => {
    root = mkdtempSync(join(tmpdir(), "sniff-census-pytest-test-"));
    projectFile("project/tests/test_example.py", "def test_a():\n    pass\n");
    mkdirSync(join(root, "project/.venv"));
    expect(run()).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(/no usable Python interpreter/),
    });
  });
});
