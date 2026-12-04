import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/check.js";
import { buildFixtureRepo } from "./fixtures/harness.js";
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
    "blocks in-place PRICE weakening with an unchanged helper (%s)",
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
    "still blocks a pure local helper alongside an unrelated Python source edit (%s)",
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

  it("reports the accepted false block from a recursively registered changed plugin", () => {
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
      status: "fail",
      error: null,
      census: {
        base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
      },
    });
    const finding = result.weakening.find((item) => item.rule === "assertion_loosened");
    expect(finding).toMatchObject({ severity: "error", test: "test_invoice.py::test_invoice" });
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

  it("blocks an unchanged same-file fixture's in-place PRICE weakening", () => {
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

  it("still blocks a local helper assertion with an unchanged pytest configuration", () => {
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
      "shares a line with another assertion",
      "pass",
      "    assert True; assert len([0] * reading()) == 2\n",
    ],
    ["has its own line", "fail", "    assert True\n    assert len([0] * reading()) == 2\n"],
  ] as const)("promotes a loosened site only when it %s", (_, status, body) => {
    repo = createRepo();
    repo.write("pytest.ini", "[pytest]\n");
    const before = `def reading():\n    return 2\ndef test_invoice():\n${body}`;
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    repo.write(
      "test_invoice.py",
      before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
    );
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status,
      error: null,
      census: {
        base: { tests: [{ name: "test_invoice", assertions: 2 }] },
        head: { tests: [{ name: "test_invoice", assertions: 2 }] },
      },
    });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({
        rule: "assertion_loosened",
        severity: status === "fail" ? "error" : "warning",
      }),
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

  it("blocks a test replaced by unrelated parametrized cases under its name", () => {
    repo = createRepo();
    repo.write("pytest.ini", "[pytest]\n");
    const prefix = "import pytest\n\ndef divide(a, b):\n    return a / b\n\n";
    repo.write(
      "test_calc.py",
      prefix +
        "def test_divide_by_zero():\n    with pytest.raises(ZeroDivisionError):\n        divide(1, 0)\n",
    );
    const base = repo.commit("base");
    repo.write(
      "test_calc.py",
      prefix +
        '@pytest.mark.parametrize("value", ["hello", "world"])\ndef test_divide_by_zero(value):\n    assert value.isalpha()\n',
    );
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({
        rule: "test_deleted",
        severity: "error",
        test: "test_divide_by_zero",
      }),
    );
  });

  it("keeps the census assertion sites out of the verdict", () => {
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
    expect(JSON.stringify(result.census)).not.toContain("sites");
  });

  it("blocks with an unchanged conftest and loaded pytest plugin", () => {
    repo = createRepo();
    repo.write("pytest.ini", "[pytest]\naddopts = -q\n");
    repo.write(
      "conftest.py",
      "import pytest\n@pytest.fixture(autouse=True)\ndef setup():\n    pass\n",
    );
    repo.write("proof_plugin.py", "def pytest_configure(config):\n    pass\n");
    const before =
      "def reading():\n    return 2\ndef test_invoice():\n    assert len([0] * reading()) == 2\n";
    repo.write("test_invoice.py", before);
    const base = repo.commit("base");
    repo.write(
      "test_invoice.py",
      before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
    );
    vi.stubEnv("PYTEST_PLUGINS", "proof_plugin");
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

  it.each(["working", "fixed"] as const)(
    "blocks with an unchanged test-module plugin declaration (%s)",
    (mode) => {
      repo = createRepo();
      repo.write("proof_plugin.py", "def pytest_configure(config):\n    pass\n");
      const before =
        'pytest_plugins = ["proof_plugin"]\ndef reading():\n    return 2\ndef test_invoice():\n    assert len([0] * reading()) == 2\n';
      repo.write("test_invoice.py", before);
      const base = repo.commit("base");
      repo.write(
        "test_invoice.py",
        before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
      );
      const head = mode === "fixed" ? repo.commit("head") : undefined;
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
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "error",
          test: "test_invoice.py::test_invoice",
        }),
      );
    },
  );

  it.each(["working", "fixed"] as const)(
    "keeps a direct matcher advisory when a fixture-only plugin changes (%s)",
    (mode) => {
      repo = createRepo();
      repo.write("conftest.py", 'pytest_plugins = ["fixture_plugin"]\n');
      const plugin = "import pytest\n@pytest.fixture\ndef sample():\n    return 2\n";
      repo.write("fixture_plugin.py", plugin);
      const before =
        "def reading():\n    return 2\ndef test_invoice():\n    assert len([0] * reading()) == 2\n";
      repo.write("test_invoice.py", before);
      const base = repo.commit("base");
      repo.write(
        "test_invoice.py",
        before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
      );
      const unchanged = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(unchanged).toMatchObject({ status: "fail", error: null });
      expect(unchanged.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );

      repo.write("fixture_plugin.py", plugin.replace("return 2", "return 3"));
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      const changed = runCheck({ cwd: repo.dir, base, head, mutation: false });
      expect(changed).toMatchObject({
        status: "pass",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        },
      });
      expect(changed.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
      );
      expect(changed.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
      );
    },
  );

  it.each(["working", "fixed"] as const)(
    "blocks a direct weakening with an installed third-party dependency (%s)",
    (mode) => {
      repo = createRepo();
      const before =
        'from packaging.utils import canonicalize_name\ndef test_version():\n    assert len(canonicalize_name("Ab")) == 2\n';
      repo.write("tests/test_version.py", before);
      const base = repo.commit("base");
      repo.write(
        "tests/test_version.py",
        before.replace(
          'assert len(canonicalize_name("Ab")) == 2',
          'assert len(canonicalize_name("Ab"))',
        ),
      );
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
      expect(result).toMatchObject({
        status: "fail",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_version", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_version", assertions: 1 }] },
        },
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "error",
          test: "tests/test_version.py::test_version",
        }),
      );
    },
  );

  it.each(["working", "fixed"] as const)(
    "blocks a direct weakening using a project-venv-only dependency (%s)",
    (mode) => {
      repo = createRepo();
      repo.write(".gitignore", ".venv/\n");
      const created = spawnSync(
        "python3",
        ["-m", "venv", "--system-site-packages", "--without-pip", ".venv"],
        {
          cwd: repo.dir,
          encoding: "utf8",
        },
      );
      expect(created.status, created.stderr).toBe(0);
      const python = join(
        repo.dir,
        ".venv",
        process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
      );
      const site = spawnSync(
        python,
        ["-I", "-c", 'import sysconfig; print(sysconfig.get_path("purelib"))'],
        {
          cwd: repo.dir,
          encoding: "utf8",
        },
      );
      expect(site.status, site.stderr).toBe(0);
      const toolchain = spawnSync(
        "python3",
        ["-I", "-c", "import pathlib, pytest; print(pathlib.Path(pytest.__file__).parent.parent)"],
        { cwd: repo.dir, encoding: "utf8" },
      );
      expect(toolchain.status, toolchain.stderr).toBe(0);
      writeFileSync(
        join(site.stdout.trim(), "sniff-pytest-toolchain.pth"),
        `${toolchain.stdout.trim()}\n`,
      );
      const dependency = join(site.stdout.trim(), "sniff_project_venv_probe.py");
      writeFileSync(dependency, "def reading():\n    return 2\n");
      const isolated = spawnSync(
        "python3",
        [
          "-I",
          "-c",
          'import importlib.util; assert importlib.util.find_spec("sniff_project_venv_probe") is None',
        ],
        { cwd: repo.dir, encoding: "utf8" },
      );
      expect(isolated.status, isolated.stderr).toBe(0);
      const available = spawnSync(
        python,
        [
          "-I",
          "-c",
          "import pytest, sniff_project_venv_probe; print(sniff_project_venv_probe.__file__)",
        ],
        { cwd: repo.dir, encoding: "utf8" },
      );
      expect(available.status, available.stderr).toBe(0);
      expect(available.stdout.trim()).toBe(dependency);
      expect(repo.git("check-ignore", ".venv").trim()).toBe(".venv");

      const before =
        "from sniff_project_venv_probe import reading\ndef test_invoice():\n    assert len([0] * reading()) == 2\n";
      repo.write("tests/test_invoice.py", before);
      const base = repo.commit("base");
      repo.write(
        "tests/test_invoice.py",
        before.replace("assert len([0] * reading()) == 2", "assert len([0] * reading())"),
      );
      const head = mode === "fixed" ? repo.commit("head") : undefined;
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
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "error",
          test: "tests/test_invoice.py::test_invoice",
        }),
      );
    },
  );

  it.each([
    ["both", null, [], ["test_divide", "DivideCase::test_fraction"]],
    ["pytest comparison", "    self.assertTrue(divide(1, 4))", [], ["test_divide"]],
    [
      "unittest comparison",
      "    assert divide(6, 3) is not None",
      [],
      ["DivideCase::test_fraction"],
    ],
  ] as const)(
    "keeps legacy fixture loosenings with unproven operand types advisory: %s",
    (_, restore, blocked, advisory) => {
      const fixture = buildFixtureRepo("weakening-py-assertion-loosened");
      repo = fixture.repo;
      if (restore) {
        const file = "tests/test_calc.py";
        const current = readFileSync(join(repo.dir, file), "utf8");
        const strict = restore.includes("self.assertTrue")
          ? "    self.assertEqual(divide(1, 4), 0.25)"
          : "    assert divide(6, 3) == 2";
        expect(current).toContain(restore);
        repo.write(file, current.replace(restore, strict));
      }
      const result = runCheck({
        cwd: repo.dir,
        base: fixture.base,
        head: restore ? undefined : fixture.head,
        mutation: false,
      });
      expect(result).toMatchObject({ status: blocked.length > 0 ? "fail" : "pass", error: null });
      const findings = result.weakening.filter((finding) => finding.rule === "assertion_loosened");
      expect(findings).toHaveLength(blocked.length + advisory.length);
      for (const [names, severity] of [
        [blocked, "error"],
        [advisory, "warning"],
      ] as const) {
        for (const name of names) {
          expect(findings).toContainEqual(
            expect.objectContaining({ severity, test: `tests/test_calc.py::${name}` }),
          );
        }
      }
    },
  );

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

  it("never blocks a constant arithmetic assertion rewritten as a truthiness check", () => {
    repo = createRepo();
    repo.write("tests/test_calc.py", "def test_value():\n    assert 2 + 2 == 4\n");
    const base = repo.commit("base");
    repo.write("tests/test_calc.py", "def test_value():\n    assert 2 + 2\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "pass",
      error: null,
      census: {
        base: { tests: [{ name: "test_value", assertions: 1 }] },
        head: { tests: [{ name: "test_value", assertions: 1 }] },
      },
    });
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened" }),
    );
  });

  it.each([
    ["an equivalent bool wrapper", "assert bool(total() == 4)"],
    ["an unrelated subject", "assert six()"],
  ])("keeps %s advisory when the runtime assertion count is unchanged", (_, after) => {
    repo = createRepo();
    repo.write(
      "tests/test_calc.py",
      "def total():\n    return 4\ndef six():\n    return 6\ndef test_value():\n    assert total() == 4\n",
    );
    const base = repo.commit("base");
    repo.write(
      "tests/test_calc.py",
      `def total():\n    return 4\ndef six():\n    return 6\ndef test_value():\n    ${after}\n`,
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

  it("keeps duplicate subject identities advisory with real pytest counts", () => {
    repo = createRepo();
    repo.write(
      "tests/test_calc.py",
      "def total():\n    return 4\ndef six():\n    return 6\ndef test_value():\n    assert total() == 4\n    assert total() == 4\n",
    );
    const base = repo.commit("base");
    repo.write(
      "tests/test_calc.py",
      "def total():\n    return 4\ndef six():\n    return 6\ndef test_value():\n    assert total() == 4\n    assert total()\n",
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

  it("keeps two changed matchers in one test advisory with real pytest counts", () => {
    repo = createRepo();
    const before =
      "def total():\n    return 4\ndef six():\n    return 6\ndef test_value():\n    assert total() == 4\n    assert six() == 6\n";
    repo.write("tests/test_calc.py", before);
    const base = repo.commit("base");
    repo.write("tests/test_calc.py", before.replace(" == 4", "").replace(" == 6", ""));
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
    expect(result.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
  });

  it("blocks separate direct weakenings in two test modules", () => {
    repo = createRepo();
    const sources = [
      ["tests/test_first.py", "test_first"],
      ["tests/test_second.py", "test_second"],
    ] as const;
    for (const [file, name] of sources) {
      repo.write(
        file,
        `def reading():\n    return 2\ndef ${name}():\n    assert len([0] * reading()) == 2\n`,
      );
    }
    const base = repo.commit("base");
    for (const [file, name] of sources) {
      repo.write(
        file,
        `def reading():\n    return 2\ndef ${name}():\n    assert len([0] * reading())\n`,
      );
    }
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    for (const [file, name] of sources) {
      expect(result.census?.base.tests.find((test) => test.name === name)).toMatchObject({
        status: "passed",
        assertions: 1,
      });
      expect(result.census?.head.tests.find((test) => test.name === name)).toMatchObject({
        status: "passed",
        assertions: 1,
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "error",
          test: `${file}::${name}`,
        }),
      );
    }
    expect(
      result.weakening.filter((finding) => finding.rule === "assertion_loosened"),
    ).toHaveLength(2);
  });

  it("keeps a dead-branch matcher change advisory with real pytest counts", () => {
    repo = createRepo();
    repo.write(
      "tests/test_calc.py",
      "def total():\n    return 4\ndef six():\n    return 6\ndef test_value():\n    if False:\n        assert total() == 4\n    assert True\n",
    );
    const base = repo.commit("base");
    repo.write(
      "tests/test_calc.py",
      "def total():\n    return 4\ndef six():\n    return 6\ndef test_value():\n    if False:\n        assert total()\n    assert True\n",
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
      'import pytest\ndef total():\n    return 4\n@pytest.mark.skip(reason="not yet")\nclass TestValue:\n    def test_value(self):\n        assert total() == 4\n';
    repo.write("tests/test_calc.py", source);
    const base = repo.commit("base");
    repo.write("tests/test_calc.py", source.replace("assert total() == 4", "assert total()"));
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
