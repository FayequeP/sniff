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

describe.skipIf(!hasPytest)("Python runtime and static findings", { timeout: 60_000 }, () => {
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

  it("warns on with an unchanged conftest and loaded pytest plugin", () => {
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

  it.each(["working", "fixed"] as const)(
    "warns on with an unchanged test-module plugin declaration (%s)",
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
        status: "pass",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        },
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "warning",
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
      expect(unchanged).toMatchObject({ status: "pass", error: null });
      expect(unchanged.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertion_loosened", severity: "warning" }),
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
    "warns on a direct weakening with an installed third-party dependency (%s)",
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
        status: "pass",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_version", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_version", assertions: 1 }] },
        },
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "warning",
          test: "tests/test_version.py::test_version",
        }),
      );
    },
  );

  it.each(["working", "fixed"] as const)(
    "warns on a direct weakening using a project-venv-only dependency (%s)",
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
        status: "pass",
        error: null,
        census: {
          base: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
          head: { state: "ok", tests: [{ name: "test_invoice", assertions: 1 }] },
        },
      });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertion_loosened",
          severity: "warning",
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

  it("warns on separate direct weakenings in two test modules", () => {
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
    expect(result).toMatchObject({ status: "pass", error: null });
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
          severity: "warning",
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
