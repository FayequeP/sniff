import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterEach, describe, expect, it } from "vitest";
import { computeDiff } from "../../src/diff.js";
import { runMutmut } from "../../src/engines/mutmut.js";
import { renderFixPrompt } from "../../src/prompt.js";
import { renderMarkdown, renderText } from "../../src/render.js";
import type { Verdict } from "../../src/verdict.js";
import { buildFixtureRepo, FIXTURES_DIR, type FixtureRepo, runSniff } from "./harness.js";

const hasMutmut =
  spawnSync("python3", ["-I", "-c", "import mutmut"], { encoding: "utf8" }).status === 0;
if (!hasMutmut && process.env.SNIFF_REQUIRE_MUTMUT) {
  throw new Error("SNIFF_REQUIRE_MUTMUT is set but python3 cannot import mutmut");
}

const schema = JSON.parse(
  readFileSync(new URL("../../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);

const survivorKey = (s: { file: string; line: number; mutator: string }) =>
  `${s.file}:${s.line}:${s.mutator}`;

describe.skipIf(!hasMutmut)("mutmut engine", { timeout: 300_000 }, () => {
  let fixture: FixtureRepo | undefined;
  afterEach(() => {
    fixture?.repo.cleanup();
    fixture = undefined;
  });

  function sniff(name: string, extra: Record<string, string>, fromHead = false): Verdict {
    fixture = buildFixtureRepo(name);
    for (const [path, content] of Object.entries(extra)) fixture.repo.write(path, content);
    fixture.repo.commit("extra");
    const base = fromHead ? fixture.head : fixture.base;
    const run = runSniff(fixture.repo.dir, ["--base", base, "--head", "HEAD"]);
    expect(validate(run.verdict), JSON.stringify(validate.errors)).toBe(true);
    const verdict = run.verdict as Verdict;
    expect(existsSync(join(fixture.repo.dir, "mutants"))).toBe(false);
    return verdict;
  }

  function check(name: string, setup?: (dir: string) => void, fixedHead = true): Verdict {
    fixture = buildFixtureRepo(name);
    setup?.(fixture.repo.dir);
    const run = runSniff(fixture.repo.dir, [
      "--base",
      fixture.base,
      ...(fixedHead ? ["--head", "HEAD"] : []),
    ]);
    expect(validate(run.verdict), JSON.stringify(validate.errors)).toBe(true);
    const verdict = run.verdict as Verdict;
    expect(verdict.error).toBeNull();
    expect(verdict.tool.engines.mutmut).toMatch(/^3\.8\./);
    expect(existsSync(join(fixture.repo.dir, "mutants"))).toBe(setup !== undefined);
    expect(existsSync(join(fixture.repo.dir, "mutants.sniff-bak"))).toBe(false);
    expect(fixture.repo.git("status", "--porcelain", "--untracked-files=all")).toBe(
      setup ? "?? mutants/keep.txt\n" : "",
    );
    console.info(`${name}: ${verdict.durationMs} ms`);
    return verdict;
  }

  function expectRedEngineFailure(fromHead = false): void {
    if (!fixture) throw new Error("No fixture repo");
    const { repo, base, head } = fixture;
    const diff = computeDiff({ cwd: repo.dir, base: fromHead ? head : base, head: "HEAD" });
    const files = diff.files.filter(
      (file) => file.path.startsWith("app/") && file.path.endsWith(".py"),
    );
    expect(files.map((file) => file.path)).toEqual([fromHead ? "app/noop.py" : "app/pricing.py"]);
    const result = runMutmut({ root: repo.dir, projectDir: repo.dir, files });
    expect(result.error?.code).toBe("engine_failed");
  }

  it("py-pytest-weak: survivors match expected.json and module-level lines are skipped", async () => {
    const verdict = check("py-pytest-weak");
    const expected = fixture?.expected;
    expect(verdict.status).toBe(expected?.status);
    expect(verdict.mutants.map(survivorKey).sort()).toEqual(
      (expected?.survivors ?? []).map(survivorKey).sort(),
    );
    expect(verdict.mutants.every((mutant) => mutant.tests.length > 0)).toBe(true);
    expect(verdict.score).toMatchObject({ killed: 0, survived: 8, noCoverage: 0, killRate: 0 });
    expect(verdict.skipped).toContainEqual({
      file: "app/pricing.py",
      lines: [1],
      reason: "outside_function",
    });
    await expect(renderFixPrompt(verdict)).toMatchFileSnapshot(
      "./golden/py-pytest-weak.mutation.prompt.txt",
    );
    await expect(renderText(verdict)).toMatchFileSnapshot(
      "./golden/py-pytest-weak.mutation.text.txt",
    );
    await expect(renderMarkdown(verdict)).toMatchFileSnapshot(
      "./golden/py-pytest-weak.mutation.markdown.txt",
    );
  });

  it("py-pytest-strong: every mutant is killed", async () => {
    const verdict = check("py-pytest-strong");
    expect(verdict.status).toBe(fixture?.expected.status);
    expect(verdict.mutants).toEqual(fixture?.expected.survivors);
    expect(verdict.score).toMatchObject({ survived: 0, noCoverage: 0, killRate: 1 });
    await expect(renderFixPrompt(verdict)).toMatchFileSnapshot(
      "./golden/py-pytest-strong.mutation.prompt.txt",
    );
    await expect(renderText(verdict)).toMatchFileSnapshot(
      "./golden/py-pytest-strong.mutation.text.txt",
    );
    await expect(renderMarkdown(verdict)).toMatchFileSnapshot(
      "./golden/py-pytest-strong.mutation.markdown.txt",
    );
  });

  it("runs against a project rooted at a symlinked path", () => {
    fixture = buildFixtureRepo("py-pytest-weak");
    const dir = mkdtempSync(join(tmpdir(), "sniff-symlink-"));
    try {
      const link = join(dir, "project");
      symlinkSync(fixture.repo.dir, link);
      const result = runMutmut({
        root: link,
        projectDir: link,
        files: [{ path: "app/pricing.py", status: "M", ranges: [{ start: 8, end: 17 }] }],
      });
      expect(result.error).toBeNull();
      expect(result.counts.survived).toBe(8);
      expect(result.mutants.map((mutant) => mutant.file)).toEqual(Array(8).fill("app/pricing.py"));
      expect(result.skipped).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("moves an existing mutants/ aside and restores it", () => {
    const verdict = check(
      "py-pytest-strong",
      (dir) => {
        mkdirSync(join(dir, "mutants"));
        writeFileSync(join(dir, "mutants", "keep.txt"), "mine\n");
      },
      false,
    );
    expect(verdict.score.killRate).toBe(1);
    expect(readFileSync(join(fixture?.repo.dir ?? "", "mutants", "keep.txt"), "utf8")).toBe(
      "mine\n",
    );
  });

  it("skips a touched function mutmut makes no mutants for", () => {
    const verdict = sniff("py-pytest-strong", { "app/noop.py": "def noop():\n    pass\n" });
    expect(verdict.error).toBeNull();
    expect(verdict.skipped).toContainEqual({
      file: "app/noop.py",
      lines: [1, 2],
      reason: "no_mutants",
    });
    expect(verdict.score.killRate).toBe(1);
  });

  it("accepts genuine empty metadata for a sole no-op function", () => {
    fixture = buildFixtureRepo("py-pytest-strong");
    fixture.repo.write("app/noop.py", "def noop():\n    pass\n");
    const result = runMutmut({
      root: fixture.repo.dir,
      projectDir: fixture.repo.dir,
      files: [{ path: "app/noop.py", status: "M", ranges: [{ start: 1, end: 2 }] }],
      concurrency: 1,
    });
    expect(result.error).toBeNull();
    expect(result.skipped).toEqual([{ file: "app/noop.py", lines: [1, 2], reason: "no_mutants" }]);
    expect(result.counts).toEqual({ killed: 0, survived: 0, noCoverage: 0, excluded: 0 });
  });

  it("accepts mixed selected, no-op, and excluded files", () => {
    fixture = buildFixtureRepo("py-pytest-strong");
    const pyproject = readFileSync(join(fixture.repo.dir, "pyproject.toml"), "utf8").replace(
      'source_paths = ["app"]',
      'source_paths = ["app"]\ndo_not_mutate = ["app/excluded.py"]',
    );
    fixture.repo.write("pyproject.toml", pyproject);
    fixture.repo.write("app/noop.py", "def noop():\n    pass\n");
    fixture.repo.write("app/excluded.py", "def double(x):\n    return x * 2\n");
    const result = runMutmut({
      root: fixture.repo.dir,
      projectDir: fixture.repo.dir,
      files: [
        { path: "app/pricing.py", status: "M", ranges: [{ start: 8, end: 10 }] },
        { path: "app/noop.py", status: "M", ranges: [{ start: 1, end: 2 }] },
        { path: "app/excluded.py", status: "M", ranges: [{ start: 1, end: 2 }] },
      ],
      concurrency: 1,
    });
    expect(result.error).toBeNull();
    expect(result.counts.killed).toBeGreaterThan(0);
    expect(result.skipped).toContainEqual({
      file: "app/noop.py",
      lines: [1, 2],
      reason: "no_mutants",
    });
    expect(result.skipped).toContainEqual({
      file: "app/excluded.py",
      lines: [1, 2],
      reason: "no_mutants",
    });
  });

  it("maps real generated instance, static, and class methods", () => {
    fixture = buildFixtureRepo("py-pytest-strong");
    fixture.repo.write(
      "app/cart.py",
      "class Cart:\n    def total(self, value):\n        return value + 1\n\n    @staticmethod\n    def fee(value):\n        return value * 2\n\n    @classmethod\n    def count(cls, value):\n        return value - 1\n",
    );
    fixture.repo.write(
      "tests/test_cart.py",
      "from app.cart import Cart\n\ndef test_cart():\n    Cart().total(5)\n    Cart.fee(5)\n    Cart.count(5)\n",
    );
    const result = runMutmut({
      root: fixture.repo.dir,
      projectDir: fixture.repo.dir,
      files: [{ path: "app/cart.py", status: "M", ranges: [{ start: 1, end: 11 }] }],
      concurrency: 1,
    });
    expect(result.error).toBeNull();
    expect(result.mutants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ file: "app/cart.py", line: 3 }),
        expect.objectContaining({ file: "app/cart.py", line: 7 }),
        expect.objectContaining({ file: "app/cart.py", line: 11 }),
      ]),
    );
  });

  it("rejects missing results for real generated survivors", () => {
    fixture = buildFixtureRepo("py-pytest-weak");
    const { repo, base, head } = fixture;
    const realPython = spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], {
      encoding: "utf8",
    }).stdout.trim();
    const generated = spawnSync(
      realPython,
      [
        "-m",
        "mutmut",
        "run",
        "--max-children",
        "1",
        "app.pricing.x_discount__mutmut_*",
        "app.pricing.x_shipping__mutmut_*",
      ],
      { cwd: repo.dir, encoding: "utf8", timeout: 120_000 },
    );
    expect(generated.status, `${generated.stdout}\n${generated.stderr}`).toBe(0);
    const meta = JSON.parse(
      readFileSync(join(repo.dir, "mutants/app/pricing.py.meta"), "utf8"),
    ) as { exit_code_by_key: Record<string, number | null> };
    const selected = Object.entries(meta.exit_code_by_key).filter(([key]) =>
      /^app\.pricing\.x_(discount|shipping)__mutmut_\d+$/.test(key),
    );
    expect(selected).toHaveLength(8);
    expect(selected.every(([, code]) => code === 0)).toBe(true);

    const bin = mkdtempSync(join(tmpdir(), "sniff-mutmut-replay-"));
    const environment = { ...process.env };
    try {
      const snapshot = join(bin, "snapshot");
      cpSync(join(repo.dir, "mutants"), snapshot, { recursive: true });
      rmSync(join(repo.dir, "mutants"), { recursive: true, force: true });
      const python = join(bin, "python3");
      writeFileSync(
        python,
        `#!/bin/sh
if [ "$1" = "-c" ]; then
  case "$2" in
    *"from mutmut.__main__ import cli"*)
      "$SNIFF_REAL_PYTHON" - "$SNIFF_MUTMUT_SNAPSHOT" "$SNIFF_MUTMUT_MODE" "$SNIFF_MUTMUT_DIGEST" <<'PY'
import hashlib, json, shutil, sys
from pathlib import Path
shutil.copytree(sys.argv[1], "mutants", dirs_exist_ok=True)
source = Path("mutants/app/pricing.py")
meta = Path("mutants/app/pricing.py.meta")
data = json.loads(meta.read_text())
keys = [key for key in data["exit_code_by_key"] if key.startswith(("app.pricing.x_discount__mutmut_", "app.pricing.x_shipping__mutmut_"))]
if sys.argv[2] == "partial":
    del data["exit_code_by_key"][keys[0]]
elif sys.argv[2] == "empty":
    data["exit_code_by_key"] = {}
meta.write_text(json.dumps(data))
Path(sys.argv[3]).write_text(hashlib.sha256(source.read_bytes()).hexdigest())
PY
      exit $? ;;
  esac
fi
exec "$SNIFF_REAL_PYTHON" "$@"
`,
      );
      chmodSync(python, 0o755);
      process.env.PATH = `${bin}${delimiter}${environment.PATH}`;
      process.env.SNIFF_REAL_PYTHON = realPython;
      process.env.SNIFF_MUTMUT_SNAPSHOT = snapshot;
      process.env.SNIFF_MUTMUT_DIGEST = join(bin, "digest");
      const results = ["complete", "partial", "empty"].map((mode) => {
        process.env.SNIFF_MUTMUT_MODE = mode;
        const run = runSniff(repo.dir, ["--base", base, "--head", head]);
        expect(validate(run.verdict), JSON.stringify(validate.errors)).toBe(true);
        return { ...run, digest: readFileSync(join(bin, "digest"), "utf8") };
      });
      expect(new Set(results.map((result) => result.digest)).size).toBe(1);
      expect(results[0]).toMatchObject({
        exitCode: 1,
        verdict: { status: "fail", error: null, score: { survived: 8 } },
      });
      expect(
        results.slice(1).map((result) => ({
          exitCode: result.exitCode,
          status: (result.verdict as Verdict).status,
          error: (result.verdict as Verdict).error?.code ?? null,
        })),
      ).toEqual([
        { exitCode: 2, status: "error", error: "engine_failed" },
        { exitCode: 2, status: "error", error: "engine_failed" },
      ]);
      for (const result of results.slice(1)) {
        expect(
          (result.verdict as Verdict).skipped.some((entry) => entry.reason === "no_mutants"),
        ).toBe(false);
      }
    } finally {
      for (const key of [
        "PATH",
        "SNIFF_REAL_PYTHON",
        "SNIFF_MUTMUT_SNAPSHOT",
        "SNIFF_MUTMUT_DIGEST",
        "SNIFF_MUTMUT_MODE",
      ]) {
        if (environment[key] === undefined) delete process.env[key];
        else process.env[key] = environment[key];
      }
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it.each([false, true])(
    "returns an error verdict when mutmut exits successfully with missing metadata (partial: %s)",
    (partial) => {
      fixture = buildFixtureRepo("py-pytest-strong");
      if (partial) fixture.repo.write("app/other.py", "def value():\n    return 1\n");
      const head = partial ? fixture.repo.commit("add another selected file") : fixture.head;
      const realPython = spawnSync("python3", ["-I", "-c", "import sys; print(sys.executable)"], {
        encoding: "utf8",
      }).stdout.trim();
      const bin = mkdtempSync(join(tmpdir(), "sniff-fake-python-"));
      const oldPath = process.env.PATH;
      const oldPython = process.env.SNIFF_REAL_PYTHON;
      const oldMarker = process.env.SNIFF_FAKE_MUTMUT_RAN;
      const oldPartial = process.env.SNIFF_FAKE_MUTMUT_PARTIAL;
      try {
        const python = join(bin, "python3");
        writeFileSync(
          python,
          `#!/bin/sh
if [ "$1" = "-c" ]; then
  case "$2" in
    *"from mutmut.__main__ import cli"*)
      echo ran > "$SNIFF_FAKE_MUTMUT_RAN"
      if [ "$SNIFF_FAKE_MUTMUT_PARTIAL" = "1" ]; then
        mkdir -p mutants/app
        cat > mutants/app/other.py <<'MUTANT'
def x_value__mutmut_orig():
    return 1
def x_value__mutmut_1():
    return 2
MUTANT
        echo '{"exit_code_by_key":{"app.other.x_value__mutmut_1":1}}' > mutants/app/other.py.meta
      fi
      exit 0 ;;
  esac
fi
exec "$SNIFF_REAL_PYTHON" "$@"
`,
        );
        chmodSync(python, 0o755);
        process.env.PATH = `${bin}${delimiter}${oldPath}`;
        process.env.SNIFF_REAL_PYTHON = realPython;
        process.env.SNIFF_FAKE_MUTMUT_RAN = join(bin, "ran");
        process.env.SNIFF_FAKE_MUTMUT_PARTIAL = partial ? "1" : "0";
        const run = runSniff(fixture.repo.dir, ["--base", fixture.base, "--head", head]);
        expect(existsSync(join(bin, "ran"))).toBe(true);
        expect(validate(run.verdict), JSON.stringify(validate.errors)).toBe(true);
        const verdict = run.verdict as Verdict;
        expect(run.exitCode).toBe(2);
        expect(verdict.status).toBe("error");
        expect(verdict.error?.code).toBe("engine_failed");
        expect(verdict.skipped.some((entry) => entry.reason === "no_mutants")).toBe(false);
      } finally {
        process.env.PATH = oldPath;
        if (oldPython === undefined) delete process.env.SNIFF_REAL_PYTHON;
        else process.env.SNIFF_REAL_PYTHON = oldPython;
        if (oldMarker === undefined) delete process.env.SNIFF_FAKE_MUTMUT_RAN;
        else process.env.SNIFF_FAKE_MUTMUT_RAN = oldMarker;
        if (oldPartial === undefined) delete process.env.SNIFF_FAKE_MUTMUT_PARTIAL;
        else process.env.SNIFF_FAKE_MUTMUT_PARTIAL = oldPartial;
        rmSync(bin, { recursive: true, force: true });
      }
    },
  );

  it("fails closed with engine_failed when the test suite is red", () => {
    const verdict = sniff("py-pytest-strong", {
      "tests/test_broken.py": "def test_broken():\n    assert False\n",
    });
    expect(verdict.status).toBe("error");
    expect(verdict.error?.code).toBe("test_failed");
    expect(verdict.census?.head.state).toBe("failed");
    expectRedEngineFailure();
  });

  it("fails closed when the suite is red and the only touched function has no mutants", () => {
    const verdict = sniff(
      "py-pytest-strong",
      {
        "app/noop.py": "def noop():\n    pass\n",
        "tests/test_broken.py": "def test_broken():\n    assert False\n",
      },
      true,
    );
    expect(verdict.status).toBe("error");
    expect(verdict.error?.code).toBe("test_failed");
    expect(verdict.census?.head.state).toBe("failed");
    expectRedEngineFailure(true);
  });

  it("runs mutmut from the interpreter it version-checked, not from PATH", () => {
    const path = process.env.PATH;
    const bin = mkdtempSync(join(tmpdir(), "sniff-fake-mutmut-"));
    try {
      writeFileSync(join(bin, "mutmut"), "#!/bin/sh\necho fake mutmut >&2\nexit 3\n");
      chmodSync(join(bin, "mutmut"), 0o755);
      process.env.PATH = `${bin}${delimiter}${path}`;
      const verdict = check("py-pytest-strong");
      expect(verdict.score).toMatchObject({ survived: 0, killRate: 1 });
    } finally {
      process.env.PATH = path;
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it("skips a touched file the project excludes with do_not_mutate", () => {
    const pyproject = readFileSync(
      join(FIXTURES_DIR, "py-pytest-strong", "base", "pyproject.toml"),
      "utf8",
    ).replace(
      'source_paths = ["app"]',
      'source_paths = ["app"]\ndo_not_mutate = ["app/excluded.py"]',
    );
    const verdict = sniff(
      "py-pytest-strong",
      { "pyproject.toml": pyproject, "app/excluded.py": "def double(x):\n    return x * 2\n" },
      true,
    );
    expect(verdict.error).toBeNull();
    expect(verdict.status).toBe("skipped");
    expect(verdict.skipped).toContainEqual({
      file: "app/excluded.py",
      lines: [1, 2],
      reason: "no_mutants",
    });
  });
});
