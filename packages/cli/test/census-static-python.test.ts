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
      const test =
        "from app.calc import reading\ndef test_invoice():\n    assert len([0] * reading()) == 2\n";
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
        test.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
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
    "nontrivial package initializer",
    "shadowed import",
    "unknown file read in unchanged helper",
    "dynamic test annotation",
  ])("keeps an imported-helper change advisory with %s", (context) => {
    repo = createRepo();
    repo.write(
      "pyproject.toml",
      '[project]\nname = "sample"\nversion = "0.0.0"\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\npythonpath = ["."]\naddopts = "-q"\n',
    );
    repo.write(
      "app/__init__.py",
      context === "nontrivial package initializer"
        ? 'import os\nos.environ["SNIFF_TEST_INIT"] = "1"\n'
        : "",
    );
    const helper =
      context === "unknown file read in unchanged helper"
        ? 'def reading(value):\n    return value + int(open("offset.txt").read())\ndef replacement(value):\n    return value == 2\n'
        : "def reading(value):\n    return value\ndef replacement(value):\n    return value == 2\n";
    repo.write("app/calc.py", helper);
    if (context === "unknown file read in unchanged helper") repo.write("offset.txt", "0\n");
    if (context === "shadowed import") {
      repo.write("tests/app/__init__.py", "");
      repo.write("tests/app/calc.py", helper);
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
    assert len([0] * reading()) == 2
`;
      const after = before
        .replace(
          'return int(os.environ.get("PRICE", "2"))',
          'return int(os.environ.get("PRICE", "2")) == 2',
        )
        .replace("assert len([0] * reading()) == 2", "assert len([0] * reading())");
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
    "warns on in-place PRICE weakening with an unchanged helper (%s)",
    (mode) => {
      repo = createRepo();
      const before = `import os

def reading():
    return int(os.environ.get("PRICE", "2"))

def test_invoice():
    assert len([0] * reading()) == 2
`;
      repo.write("test_invoice.py", before);
      const base = repo.commit("base");
      expectPrices(repo, [0, 1]);
      repo.write(
        "test_invoice.py",
        before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
      );
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      expectPrices(repo, [0, 0]);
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
    assert len([0] * reading()) == 2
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
    repo.write(
      "test_invoice.py",
      test.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
    );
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
    "warns on a pure local helper alongside an unrelated Python source edit (%s)",
    (mode) => {
      repo = createRepo();
      const before =
        "def reading():\n    return 2\ndef test_invoice():\n    assert len([0] * reading()) == 2\n";
      repo.write("test_invoice.py", before);
      repo.write("other.py", "VALUE = 2\n");
      const base = repo.commit("base");
      repo.write(
        "test_invoice.py",
        before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
      );
      repo.write("other.py", "VALUE = 3\n");
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      if (head) repo.write("test_invoice.py", "def test_invoice():\n    assert False\n");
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
    },
  );

  it.each(["working", "fixed"] as const)(
    "keeps a changed transitive PRICE helper advisory (%s)",
    (mode) => {
      repo = createRepo();
      const values = 'import os\ndef price():\n    return int(os.environ.get("PRICE", "2"))\n';
      const test =
        "from helpers import reading\ndef test_invoice():\n    assert len([0] * reading()) == 2\n";
      repo.write("values.py", values);
      repo.write("helpers.py", "from values import price\ndef reading():\n    return price()\n");
      repo.write("test_invoice.py", test);
      const base = repo.commit("base");
      expectPrices(repo, [0, 1]);
      repo.write(
        "values.py",
        values.replace(
          'return int(os.environ.get("PRICE", "2"))',
          'return int(os.environ.get("PRICE", "2")) == 2',
        ),
      );
      repo.write(
        "test_invoice.py",
        test.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
      );
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      expectPrices(repo, [0, 1]);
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
    ["comma string", '"support_a,support_b"', "working"],
    ["comma string", '"support_a,support_b"', "fixed"],
    ["list", '["support_a", "support_b"]', "working"],
    ["list", '["support_a", "support_b"]', "fixed"],
  ] as const)(
    "keeps a directly registered changed plugin advisory with %s %s (%s)",
    (_form, declaration, mode) => {
      repo = createRepo();
      const before = `import os

def reading():
    return int(os.environ.get("PRICE", "2"))

def test_invoice():
    assert len([0] * reading()) == 2
`;
      repo.write("conftest.py", `pytest_plugins = ${declaration}\n`);
      repo.write(
        "support_a.py",
        `import os
import support_b

def pytest_runtest_setup(item):
    if support_b.ADAPT_ASSERTION:
        item.module.reading = lambda: int(os.environ.get("PRICE", "2")) == 2
`,
      );
      repo.write("support_b.py", "ADAPT_ASSERTION = False\n");
      repo.write("test_invoice.py", before);
      const base = repo.commit("base");
      expectPrices(repo, [0, 1]);
      repo.write("support_b.py", "ADAPT_ASSERTION = True\n");
      repo.write(
        "test_invoice.py",
        before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
      );
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      expectPrices(repo, [0, 1]);
      if (head) {
        repo.write("support_b.py", "ADAPT_ASSERTION = False\n");
        repo.write("test_invoice.py", "def test_invoice():\n    assert False\n");
      }
      vi.stubEnv("PRICE", "2");
      const status = repo.git("status", "--porcelain", "--untracked-files=all");
      const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
      expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
      expect(result).toMatchObject({
        status: "pass",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_invoice", status: "passed", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_invoice", status: "passed", assertions: 1 }] },
        },
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "warning",
          test: "test_invoice.py::test_invoice",
        }),
      );
      expect(result.weakening).not.toContainEqual(expect.objectContaining({ severity: "error" }));
    },
  );

  it("keeps a recursively registered changed plugin rewrite advisory", () => {
    repo = createRepo();
    const before = `import os

def reading():
    return int(os.environ.get("PRICE", "2"))

def test_invoice():
    assert len([0] * reading()) == 2
`;
    repo.write("conftest.py", 'pytest_plugins = ["plugin_a"]\n');
    repo.write(
      "plugin_a.py",
      `import os
import plugin_b

pytest_plugins = ["plugin_b"]

def pytest_runtest_setup(item):
    if plugin_b.ADAPT_ASSERTION:
        item.module.reading = lambda: int(os.environ.get("PRICE", "2")) == 2
`,
    );
    repo.write("plugin_b.py", "ADAPT_ASSERTION = False\n");
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    expectPrices(repo, [0, 1]);
    repo.write("plugin_b.py", "ADAPT_ASSERTION = True\n");
    repo.write(
      "test_invoice.py",
      before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
    );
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
    const finding = result.weakening.find((item) => item.rule === "assertion_loosened");
    expect(finding).toMatchObject({ severity: "warning", test: "test_invoice.py::test_invoice" });
    for (const limitation of [
      "test modules",
      "environment or options",
      "dynamic or non-literal",
      "transitive registrations",
      "entry-point aliases",
    ]) {
      expect(finding?.detail).toContain(limitation);
    }
  });

  it("warns on an unchanged same-file fixture's in-place PRICE weakening", () => {
    repo = createRepo();
    const before = `import os
import pytest

@pytest.fixture
def value():
    return int(os.environ.get("PRICE", "2"))

def test_invoice(value):
    assert len([0] * value) == 2
`;
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    expectPrices(repo, [0, 1]);
    repo.write(
      "test_invoice.py",
      before.replace("assert len([0] * value) == 2", "assert len([0] * value)"),
    );
    expectPrices(repo, [0, 0]);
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
  });

  it("keeps an equivalent refactor advisory when an unchanged test module fixture changes the value", () => {
    repo = createRepo();
    const invoice = `import os

def reading():
    return int(os.environ.get("PRICE", "2"))

def test_invoice():
    assert len([0] * reading()) == 2
`;
    const fixture = `import inspect
import os
import pytest

@pytest.fixture(autouse=True)
def adjust_reading(request, monkeypatch):
    if inspect.getsource(request.function).splitlines()[-1].strip() == "assert len([0] * reading())":
        monkeypatch.setattr(request.module, "reading", lambda: int(os.environ.get("PRICE", "2")) == 2)
`;
    const before = `${fixture}\n${invoice}`;
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    expectPrices(repo, [0, 1]);
    repo.write(
      "test_invoice.py",
      before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
    );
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
  });

  it("keeps an equivalent refactor advisory when an unchanged sibling mutates the helper", () => {
    repo = createRepo();
    const before = `import os

def reading():
    return int(os.environ.get("PRICE", "2"))

def matches():
    return int(os.environ.get("PRICE", "2")) == 2

def test_setup():
    import inspect
    if inspect.getsource(test_invoice).splitlines()[-1].strip() == "assert len([0] * reading())":
        reading.__code__ = matches.__code__

def test_invoice():
    assert len([0] * reading()) == 2
`;
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    expectPrices(repo, [0, 1]);
    repo.write(
      "test_invoice.py",
      before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
    );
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

  it("warns on a local helper assertion with an unchanged pytest configuration", () => {
    repo = createRepo();
    repo.write("pytest.ini", "[pytest]\n");
    const before =
      "def reading():\n    return 2\ndef test_invoice():\n    assert len([0] * reading()) == 2\n";
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    repo.write(
      "test_invoice.py",
      before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
    );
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
  });

  it("never blocks a constant assertion rewritten as a truthiness check", () => {
    repo = createRepo();
    repo.write("pytest.ini", "[pytest]\n");
    const before = "def test_constant():\n    assert 3 == 3\n";
    repo.write("test_constant.py", before);
    const base = repo.commit("base");
    repo.write("test_constant.py", before.replace("assert 3 == 3", "assert 3"));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "pass", error: null });
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened" }),
    );
  });

  it.each([
    [
      "a boolean helper compared with True",
      "def ready():\n    return True\ndef test_invoice():\n    assert ready() == True\n",
      "assert ready() == True",
      "assert ready()",
    ],
    [
      "an overloaded equality subject",
      "class Anything:\n    def __eq__(self, other):\n        return True\ndef make():\n    return Anything()\ndef test_invoice():\n    assert make() == 3\n",
      "assert make() == 3",
      "assert make()",
    ],
    [
      "a Boolean-driven list repetition",
      "def ready():\n    return True\ndef test_invoice():\n    assert len([0] * ready()) == 1\n",
      "assert len([0] * ready()) == 1",
      "assert len([0] * ready())",
    ],
    [
      "a fixed-length helper",
      'def code():\n    return "ab"\ndef test_invoice():\n    assert len(code()) == 2\n',
      "assert len(code()) == 2",
      "assert len(code())",
    ],
    [
      "a fixed-length fixture",
      'import pytest\n@pytest.fixture\ndef value():\n    return "ab"\ndef test_invoice(value):\n    assert len(value) == 2\n',
      "assert len(value) == 2",
      "assert len(value)",
    ],
    [
      "two assertions on one line",
      "def reading():\n    return 2\ndef test_invoice():\n    assert True; assert reading() == 2\n",
      "assert reading() == 2",
      "assert reading()",
    ],
  ] as const)("never blocks %s rewritten as a truthiness check", (_, before, from, to) => {
    repo = createRepo();
    repo.write("pytest.ini", "[pytest]\n");
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    repo.write("test_invoice.py", before.replace(from, to));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "pass", error: null });
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });
});
