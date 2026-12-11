import { spawnSync } from "node:child_process";
import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { Verdict } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const require = createRequire(import.meta.url);
const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const vitest = process.env.SNIFF_TEST_VITEST ?? dirname(require.resolve("vitest/package.json"));
const HAS_PYTEST = spawnSync("python3", ["-c", "import pytest"]).status === 0;
const COUNT =
  "possible loosening: an exact count became a lower bound or non-empty check on the same subject";
const repos: Repo[] = [];

afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});

function run(repo: Repo, base: string, head: string) {
  const result = spawnSync(
    process.execPath,
    [bin, "check", "--base", base, "--head", head, "--no-mutation", "--format", "json"],
    { cwd: repo.dir, encoding: "utf8", timeout: 240_000 },
  );
  return {
    status: result.status,
    stderr: result.stderr,
    verdict: JSON.parse(result.stdout) as Verdict,
  };
}

function expectCountWarning({ status, stderr, verdict }: ReturnType<typeof run>) {
  expect(status, stderr).toBe(0);
  expect(verdict.error).toBeNull();
  expect(verdict.status).toBe("pass");
  expect([verdict.census?.base.state, verdict.census?.head.state]).toEqual(["ok", "ok"]);
  expect(verdict.weakening.every((finding) => finding.severity === "warning")).toBe(true);
  expect(verdict.weakening.filter((finding) => finding.rule === "assertion_loosened")).toEqual([
    expect.objectContaining({ severity: "warning", detail: COUNT }),
  ]);
}

describe.skipIf(!existsSync(bin) || process.platform === "win32")(
  "assertion_loosened patterns end to end",
  { timeout: 300_000 },
  () => {
    it("warns with exit code 0 when a Vitest exact count becomes a lower bound", () => {
      const repo = createRepo();
      repos.push(repo);
      repo.write(".gitignore", "node_modules\n");
      repo.write(
        "package.json",
        JSON.stringify({
          private: true,
          type: "module",
          scripts: { test: "vitest" },
          devDependencies: { vitest: "*" },
        }),
      );
      repo.write("items.js", "export const list = () => [1, 2, 3];\n");
      const spec = (assertion: string) =>
        `import { expect, it } from "vitest";\nimport { list } from "./items.js";\nit("lists items", () => {\n  const items = list();\n  ${assertion}\n});\n`;
      repo.write("items.test.js", spec("expect(items).toHaveLength(3);"));
      const base = repo.commit("base");
      const modules = join(repo.dir, "node_modules");
      mkdirSync(modules);
      const source = realpathSync(vitest);
      cpSync(source, join(modules, "vitest"), {
        recursive: true,
        mode: constants.COPYFILE_FICLONE,
      });
      for (const name of readdirSync(dirname(source))) {
        if (name === "vitest" || name === ".bin") continue;
        const dependency = join(dirname(source), name);
        if (statSync(dependency, { throwIfNoEntry: false })?.isDirectory())
          symlinkSync(realpathSync(dependency), join(modules, name), "dir");
      }
      repo.write("items.test.js", spec("expect(items.length).toBeGreaterThan(0);"));
      expectCountWarning(run(repo, base, repo.commit("head")));
    });

    it.runIf(HAS_PYTEST)(
      "warns with exit code 0 when a pytest exact count becomes a lower bound",
      () => {
        const repo = createRepo();
        repos.push(repo);
        repo.write("pytest.ini", "[pytest]\ntestpaths = tests\n");
        repo.write(
          "tests/test_items.py",
          "def make():\n    return [1, 2, 3]\n\n\ndef test_items():\n    items = make()\n    assert len(items) == 3\n",
        );
        const base = repo.commit("base");
        repo.write(
          "tests/test_items.py",
          "def make():\n    return [1, 2, 3]\n\n\ndef test_items():\n    items = make()\n    assert len(items) > 0\n",
        );
        expectCountWarning(run(repo, base, repo.commit("head")));
      },
    );

    it.runIf(HAS_PYTEST)(
      "keeps a valid verdict and exit code 0 when a pytest bound uses a literal beyond the float range",
      () => {
        const repo = createRepo();
        repos.push(repo);
        repo.write("pytest.ini", "[pytest]\ntestpaths = tests\n");
        const spec = (assertion: string) =>
          `def test_reading():\n    reading = 3.5\n    ${assertion}\n`;
        repo.write("tests/test_reading.py", spec("assert reading < 1e400"));
        const base = repo.commit("base");
        repo.write("tests/test_reading.py", spec("assert reading <= 1e400"));
        const { status, stderr, verdict } = run(repo, base, repo.commit("head"));
        expect(status, stderr).toBe(0);
        expect(verdict.error).toBeNull();
        expect(verdict.status).toBe("pass");
        expect([verdict.census?.base.state, verdict.census?.head.state]).toEqual(["ok", "ok"]);
        expect(
          verdict.weakening.filter((finding) => finding.rule === "assertion_loosened"),
        ).toEqual([]);
      },
    );
  },
);
