import { spawnSync } from "node:child_process";
import {
  chmodSync,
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
