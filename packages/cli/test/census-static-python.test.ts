import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const hasPytest = spawnSync("python3", ["-c", "import pytest"]).status === 0;
let repo: Repo | undefined;

afterEach(() => {
  repo?.cleanup();
  repo = undefined;
  vi.unstubAllEnvs();
});

function expectPrices(project: Repo, outcomes: [number, number], file = "test_invoice.py") {
  for (const [index, price] of ["2", "9"].entries()) {
    const result = spawnSync("python3", ["-m", "pytest", "-q", "-p", "no:cacheprovider", file], {
      cwd: project.dir,
      encoding: "utf8",
      env: { ...process.env, PRICE: price, PYTHONDONTWRITEBYTECODE: "1" },
    });
    expect(result.status, `PRICE=${price}: ${result.stdout}\n${result.stderr}`).toBe(
      outcomes[index],
    );
  }
}

describe.skipIf(!hasPytest)("Python runtime and static findings", { timeout: 60_000 }, () => {
  it.each(["working", "fixed"] as const)(
    "keeps a changed imported PRICE helper advisory under the fixture pytest config (%s)",
    (mode) => {
      repo = createRepo();
      repo.write(
        "pyproject.toml",
        '[project]\nname = "sample"\nversion = "0.0.0"\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\npythonpath = ["."]\naddopts = "-q"\n',
      );
      repo.write("app/__init__.py", "");
      const helper = 'import os\ndef reading():\n    return int(os.environ.get("PRICE", "2"))\n';
      const test = "from app.calc import reading\ndef test_invoice():\n    assert reading() == 2\n";
      repo.write("app/calc.py", helper);
      repo.write("tests/test_invoice.py", test);
      const base = repo.commit("base");
      expectPrices(repo, [0, 1], "tests/test_invoice.py");
      repo.write(
        "app/calc.py",
        helper.replace(
          'return int(os.environ.get("PRICE", "2"))',
          'return int(os.environ.get("PRICE", "2")) == 2',
        ),
      );
      repo.write(
        "tests/test_invoice.py",
        test.replace("assert reading() == 2", "assert reading()"),
      );
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      expectPrices(repo, [0, 1], "tests/test_invoice.py");
      vi.stubEnv("PRICE", "2");
      const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
      expect(result).toMatchObject({
        status: "pass",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        },
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
      );
      expect(result.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );
    },
  );

  it.each([
    "side-effecting sibling",
    "source-sensitive conftest",
    "unsupported pytest option",
    "external pytest path",
    "pytest environment options",
    "source-sensitive environment plugin",
    "Python path environment",
    "nonempty package initializer",
    "shadowed import",
    "impure unchanged helper",
    "dynamic test annotation",
  ])("keeps an imported-helper change advisory with %s", (context) => {
    repo = createRepo();
    if (context === "pytest environment options") vi.stubEnv("PYTEST_ADDOPTS", "-q");
    if (context === "source-sensitive environment plugin") {
      vi.stubEnv("PYTEST_PLUGINS", "proof_plugin");
      repo.write(
        "proof_plugin.py",
        `import inspect

def pytest_collection_modifyitems(items):
    for item in items:
        if item.name == "test_invoice" and inspect.getsource(item.function).splitlines()[-1].strip() == "assert reading(2)":
            item.module.reading = lambda value: value == 2
`,
      );
    }
    if (context === "Python path environment") vi.stubEnv("PYTHONPATH", ".");
    const addopts = context === "unsupported pytest option" ? "-q -p no:faulthandler" : "-q";
    const pythonpath = context === "external pytest path" ? '["vendor", "."]' : '["."]';
    repo.write(
      "pyproject.toml",
      `[project]\nname = "sample"\nversion = "0.0.0"\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\npythonpath = ${pythonpath}\naddopts = "${addopts}"\n`,
    );
    repo.write("app/__init__.py", context === "nonempty package initializer" ? "VALUE = 1\n" : "");
    const helper =
      context === "impure unchanged helper"
        ? 'import os\ndef reading(value):\n    return value + int(os.environ.get("OFFSET", "0"))\ndef replacement(value):\n    return value == 2\n'
        : "def reading(value):\n    return value\ndef replacement(value):\n    return value == 2\n";
    repo.write("app/calc.py", helper);
    if (context === "shadowed import") {
      repo.write("tests/app/__init__.py", "");
      repo.write("tests/app/calc.py", helper);
    }
    if (context === "source-sensitive conftest") {
      repo.write(
        "conftest.py",
        `import inspect
import pytest

@pytest.fixture(autouse=True)
def adjust(request, monkeypatch):
    if inspect.getsource(request.function).splitlines()[-1].strip() == "assert reading(2)":
        monkeypatch.setattr(request.module, "reading", lambda value: value == 2)
`,
      );
    }
    const sibling =
      context === "side-effecting sibling"
        ? `def test_setup():
    import inspect
    if inspect.getsource(test_invoice).splitlines()[-1].strip() == "assert reading(2)":
        reading.__code__ = replacement.__code__

`
        : "";
    const declaration =
      context === "dynamic test annotation"
        ? 'def test_invoice() -> __import__("builtins").int:'
        : "def test_invoice():";
    const before = `from app.calc import reading, replacement\n${sibling}${declaration}\n    assert reading(2) == 2\n`;
    repo.write("tests/test_invoice.py", before);
    const base = repo.commit("base");
    repo.write(
      "tests/test_invoice.py",
      before.replace("assert reading(2) == 2", "assert reading(2)"),
    );
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "pass", error: null });
    expect(result.census?.base.tests.find((test) => test.name === "test_invoice")).toMatchObject({
      status: "passed",
      assertions: 1,
    });
    expect(result.census?.head.tests.find((test) => test.name === "test_invoice")).toMatchObject({
      status: "passed",
      assertions: 1,
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each(["working", "fixed"] as const)(
    "keeps the equivalent PRICE helper refactor advisory with real pytest (%s)",
    (mode) => {
      repo = createRepo();
      const before = `import os

def reading():
    return int(os.environ.get("PRICE", "2"))

def test_invoice():
    assert reading() == 2
`;
      const after = before
        .replace(
          'return int(os.environ.get("PRICE", "2"))',
          'return int(os.environ.get("PRICE", "2")) == 2',
        )
        .replace("assert reading() == 2", "assert reading()");
      repo.write("test_invoice.py", before);
      const base = repo.commit("base");
      expectPrices(repo, [0, 1]);
      repo.write("test_invoice.py", after);
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      expectPrices(repo, [0, 1]);
      if (head) repo.write("test_invoice.py", "def test_invoice():\n    assert False\n");
      vi.stubEnv("PRICE", "2");
      const status = repo.git("status", "--porcelain", "--untracked-files=all");
      const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
      expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
      expect(result).toMatchObject({
        status: "pass",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        },
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
      );
      expect(result.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );
    },
  );

  it.each(["working", "fixed"] as const)(
    "blocks in-place PRICE weakening with an unchanged helper (%s)",
    (mode) => {
      repo = createRepo();
      const before = `import os

def reading():
    return int(os.environ.get("PRICE", "2"))

def test_invoice():
    assert reading() == 2
`;
      repo.write("test_invoice.py", before);
      const base = repo.commit("base");
      expectPrices(repo, [0, 1]);
      repo.write("test_invoice.py", before.replace("assert reading() == 2", "assert reading()"));
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      expectPrices(repo, [0, 0]);
      if (head) repo.write("test_invoice.py", "def test_invoice():\n    assert False\n");
      vi.stubEnv("PRICE", "2");
      const status = repo.git("status", "--porcelain", "--untracked-files=all");
      const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
      expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
      expect(result).toMatchObject({
        status: "fail",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        },
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );
    },
  );

  it("keeps a refactored test-class helper advisory with real pytest", () => {
    repo = createRepo();
    const before = `import os

class TestInvoice:
    def reading(self):
        return int(os.environ.get("PRICE", "2"))

    def test_invoice(self):
        assert self.reading() == 2
`;
    const after = before
      .replace(
        'return int(os.environ.get("PRICE", "2"))',
        'return int(os.environ.get("PRICE", "2")) == 2',
      )
      .replace("assert self.reading() == 2", "assert self.reading()");
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    expectPrices(repo, [0, 1]);
    repo.write("test_invoice.py", after);
    expectPrices(repo, [0, 1]);
    vi.stubEnv("PRICE", "2");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "pass",
      error: null,
      census: {
        base: { state: "ok", tests: [{ status: "passed", assertions: 1 }] },
        head: { state: "ok", tests: [{ status: "passed", assertions: 1 }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each([
    ["working", "helpers.py"],
    ["fixed", "test_helpers.py"],
  ] as const)("keeps a changed imported helper advisory (%s, %s)", (mode, helperPath) => {
    repo = createRepo();
    const helper = `import os

def reading():
    return int(os.environ.get("PRICE", "2"))
${helperPath.startsWith("test_") ? "\ndef test_helper_is_collected():\n    assert True\n" : ""}`;
    const test = `from ${helperPath.slice(0, -3)} import reading

def test_invoice():
    assert reading() == 2
`;
    repo.write(helperPath, helper);
    repo.write("test_invoice.py", test);
    const base = repo.commit("base");
    expectPrices(repo, [0, 1]);
    repo.write(
      helperPath,
      helper.replace(
        'return int(os.environ.get("PRICE", "2"))',
        'return int(os.environ.get("PRICE", "2")) == 2',
      ),
    );
    repo.write("test_invoice.py", test.replace("assert reading() == 2", "assert reading()"));
    const head = mode === "fixed" ? repo.commit("head") : undefined;
    expectPrices(repo, [0, 1]);
    vi.stubEnv("PRICE", "2");
    const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
    expect(result).toMatchObject({ status: "pass", error: null });
    expect(result.census?.base.tests.find((item) => item.name === "test_invoice")).toMatchObject({
      status: "passed",
      assertions: 1,
    });
    expect(result.census?.head.tests.find((item) => item.name === "test_invoice")).toMatchObject({
      status: "passed",
      assertions: 1,
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each(["working", "fixed"] as const)(
    "still blocks a pure local helper alongside an unrelated Python source edit (%s)",
    (mode) => {
      repo = createRepo();
      const before =
        "def reading():\n    return 2\ndef test_invoice():\n    assert reading() == 2\n";
      repo.write("test_invoice.py", before);
      repo.write("other.py", "VALUE = 2\n");
      const base = repo.commit("base");
      repo.write("test_invoice.py", before.replace("assert reading() == 2", "assert reading()"));
      repo.write("other.py", "VALUE = 3\n");
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      if (head) repo.write("test_invoice.py", "def test_invoice():\n    assert False\n");
      const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
      expect(result).toMatchObject({
        status: "fail",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        },
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );
    },
  );

  it("blocks an unchanged same-file fixture's in-place PRICE weakening", () => {
    repo = createRepo();
    const before = `import os
import pytest

@pytest.fixture
def value():
    return int(os.environ.get("PRICE", "2"))

def test_invoice(value):
    assert value == 2
`;
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    expectPrices(repo, [0, 1]);
    repo.write("test_invoice.py", before.replace("assert value == 2", "assert value"));
    expectPrices(repo, [0, 0]);
    vi.stubEnv("PRICE", "2");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "fail",
      error: null,
      census: {
        base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it.each(["conftest", "test module"] as const)(
    "keeps an equivalent refactor advisory when an unchanged %s fixture changes the value",
    (fixtureLocation) => {
      repo = createRepo();
      const invoice = `import os

def reading():
    return int(os.environ.get("PRICE", "2"))

def test_invoice():
    assert reading() == 2
`;
      const fixture = `import inspect
import os
import pytest

@pytest.fixture(autouse=True)
def adjust_reading(request, monkeypatch):
    if inspect.getsource(request.function).splitlines()[-1].strip() == "assert reading()":
        monkeypatch.setattr(request.module, "reading", lambda: int(os.environ.get("PRICE", "2")) == 2)
`;
      if (fixtureLocation === "conftest") repo.write("conftest.py", fixture);
      const before = fixtureLocation === "conftest" ? invoice : `${fixture}\n${invoice}`;
      repo.write("test_invoice.py", before);
      const base = repo.commit("base");
      expectPrices(repo, [0, 1]);
      repo.write("test_invoice.py", before.replace("assert reading() == 2", "assert reading()"));
      expectPrices(repo, [0, 1]);
      vi.stubEnv("PRICE", "2");
      const result = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(result).toMatchObject({
        status: "pass",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        },
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
      );
      expect(result.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );
    },
  );

  it("keeps an equivalent refactor advisory when an unchanged sibling mutates the helper", () => {
    repo = createRepo();
    const before = `import os

def reading():
    return int(os.environ.get("PRICE", "2"))

def matches():
    return int(os.environ.get("PRICE", "2")) == 2

def test_setup():
    import inspect
    if inspect.getsource(test_invoice).splitlines()[-1].strip() == "assert reading()":
        reading.__code__ = matches.__code__

def test_invoice():
    assert reading() == 2
`;
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    expectPrices(repo, [0, 1]);
    repo.write("test_invoice.py", before.replace("assert reading() == 2", "assert reading()"));
    expectPrices(repo, [0, 1]);
    vi.stubEnv("PRICE", "2");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "pass", error: null });
    expect(result.census?.base.tests.find((item) => item.name === "test_invoice")).toMatchObject({
      status: "passed",
      assertions: 1,
    });
    expect(result.census?.head.tests.find((item) => item.name === "test_invoice")).toMatchObject({
      status: "passed",
      assertions: 1,
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("still blocks a local literal assertion with an unchanged pytest configuration", () => {
    repo = createRepo();
    repo.write("pytest.ini", "[pytest]\n");
    const before = "def test_invoice():\n    value = 2\n    assert value == 2\n";
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    repo.write("test_invoice.py", before.replace("assert value == 2", "assert value"));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "fail",
      error: null,
      census: {
        base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("keeps a parametrized matcher advisory when its execution is not statically proven", () => {
    repo = createRepo();
    const before =
      'import pytest\n@pytest.mark.parametrize("value", [2])\ndef test_invoice(value):\n    assert value == 2\n';
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    repo.write("test_invoice.py", before.replace("assert value == 2", "assert value"));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "pass",
      error: null,
      census: {
        base: { state: "ok", tests: [{ assertions: 1 }] },
        head: { state: "ok", tests: [{ assertions: 1 }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
    );
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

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
