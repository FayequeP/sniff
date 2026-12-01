import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runGate } from "../src/gate.js";
import { compareSelection } from "../src/gate-selection.js";
import type { GateComparison, GateSnapshot } from "../src/gate-types.js";
import { GateTamperEvidence } from "../src/verdict.js";
import { createRepo } from "./helpers/repo.js";

type Files = Record<string, string>;

function snapshot(files: Files): GateSnapshot {
  return {
    files: new Map(Object.entries(files)),
    paths: new Set(Object.keys(files)),
    unreadable: new Set(),
  };
}

function comparison(base: Files, candidate: Files): GateComparison {
  const paths = new Set([...Object.keys(base), ...Object.keys(candidate)]);
  return {
    base: snapshot(base),
    candidate: snapshot(candidate),
    changed: new Set([...paths].filter((path) => base[path] !== candidate[path])),
  };
}

const vitestFile = 'import { test } from "vitest";\ntest("kept", () => {});\n';
const jestFile = 'import { test } from "@jest/globals";\ntest("kept", () => {});\n';
const pythonFile = "def test_kept():\n    assert True\n";
const testPath = "tests/integration/example.test.js";
const packageWithGlobs = (testGlobs: string[]) => JSON.stringify({ sniff: { testGlobs } });
const packageWithRunner = (runner: string) => JSON.stringify({ scripts: { test: runner } });
const vitestConfig = (include: string[], exclude: string[]) =>
  `import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { include: ${JSON.stringify(include)}, exclude: ${JSON.stringify(exclude)} } });\n`;
const jestConfig = (include: string[], exclude: string[]) =>
  `module.exports = { testMatch: ${JSON.stringify(include)}, testPathIgnorePatterns: ${JSON.stringify(exclude)} };\n`;
const includeAll = ["**/*.test.js"];

describe("sniff.testGlobs", () => {
  it("uses the real classifier with an extant unchanged test witness", () => {
    const before = { "package.json": packageWithGlobs(["**/*.test.js"]), [testPath]: vitestFile };
    const after = { ...before, "package.json": packageWithGlobs(["tests/unit/**/*.test.js"]) };
    expect(compareSelection(comparison(before, after))).toEqual([
      expect.objectContaining({
        kind: "violation",
        surface: "sniff",
        path: "package.json",
        detail: expect.stringContaining(testPath),
      }),
    ]);
  });

  it("uses picomatch array semantics rather than assuming ordered negative globs", () => {
    const before = { "package.json": packageWithGlobs(["**/*.test.js"]), [testPath]: vitestFile };
    const keptByPositive = {
      ...before,
      "package.json": packageWithGlobs(["**/*.test.js", "!**/integration/**"]),
    };
    expect(compareSelection(comparison(before, keptByPositive))).toEqual([]);
    const excluded = { ...before, "package.json": packageWithGlobs(["!**/integration/**"]) };
    expect(compareSelection(comparison(before, excluded))).toEqual([
      expect.objectContaining({
        kind: "violation",
        surface: "sniff",
        detail: expect.stringContaining(testPath),
      }),
    ]);
  });

  it("supports simple default-brace syntax and Python test witnesses", () => {
    const path = "tests/test_example.py";
    const before = { "package.json": "{}", [path]: pythonFile };
    const after = { ...before, "package.json": packageWithGlobs(["**/*.{test,spec}.{js,ts}"]) };
    expect(compareSelection(comparison(before, after))).toEqual([
      expect.objectContaining({
        kind: "violation",
        surface: "sniff",
        detail: expect.stringContaining(path),
      }),
    ]);
  });

  it("does not claim weakening from reordering, widening, or a nonexistent match", () => {
    const before = {
      "package.json": packageWithGlobs(["tests/unit/**", "tests/integration/**"]),
      [testPath]: vitestFile,
    };
    const reordered = {
      ...before,
      "package.json": packageWithGlobs(["tests/integration/**", "tests/unit/**"]),
    };
    const widened = { ...before, "package.json": packageWithGlobs(["tests/**"]) };
    const noAffectedTest = {
      ...before,
      "package.json": packageWithGlobs(["tests/integration/**"]),
    };
    expect(compareSelection(comparison(before, reordered))).toEqual([]);
    expect(compareSelection(comparison(before, widened))).toEqual([]);
    expect(compareSelection(comparison(before, noAffectedTest))).toEqual([]);
  });

  it("treats an unrecognized or unreadable witness as advisory", () => {
    const before = {
      "package.json": packageWithGlobs(["**/*.test.js"]),
      [testPath]: "const notATest = true;",
    };
    const after = { ...before, "package.json": packageWithGlobs(["other/**"]) };
    expect(compareSelection(comparison(before, after))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "sniff" }),
    ]);
    const input = comparison(
      { ...before, [testPath]: vitestFile },
      { ...after, [testPath]: vitestFile },
    );
    (input.candidate.unreadable as Set<string>).add(testPath);
    expect(compareSelection(input)).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "sniff" }),
    ]);
  });

  it("does not infer an omitted test when the witness was removed or changed", () => {
    const before = { "package.json": packageWithGlobs(["**/*.test.js"]), [testPath]: vitestFile };
    expect(
      compareSelection(comparison(before, { "package.json": packageWithGlobs(["other/**"]) })),
    ).toEqual([]);
    const changed = { "package.json": packageWithGlobs(["other/**"]), [testPath]: "export {};" };
    expect(compareSelection(comparison(before, changed))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "sniff" }),
    ]);
  });

  it("treats missing candidate globs as ambiguous because discovery falls back", () => {
    const path = "tests/custom.case.js";
    const before = { "package.json": packageWithGlobs(["tests/**"]), [path]: vitestFile };
    const after = { ...before, "package.json": "{}" };
    expect(compareSelection(comparison(before, after))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "sniff" }),
    ]);
  });

  it("does not guess when there is a simultaneous script or runner override", () => {
    const before = {
      "package.json": JSON.stringify({
        sniff: { testGlobs: ["**/*.test.js"] },
        scripts: { test: "vitest" },
      }),
      [testPath]: vitestFile,
    };
    const after = {
      ...before,
      "package.json": JSON.stringify({
        sniff: { testGlobs: ["other/**"] },
        scripts: { test: "custom" },
      }),
    };
    expect(compareSelection(comparison(before, after))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "sniff" }),
    ]);
  });

  it("treats existing runner config, pytest fixtures, and unknown invocation overrides as ambiguous", () => {
    const before = { "package.json": packageWithGlobs(["**/*.test.js"]), [testPath]: vitestFile };
    const after = { ...before, "package.json": packageWithGlobs(["other/**"]) };
    for (const extra of [
      { "vitest.config.ts": vitestConfig(["elsewhere/**"], []) },
      { ".github/workflows/test.yml": "steps:\n  - run: node run-check.js" },
      { "conftest.py": "def pytest_collection_modifyitems(items): pass" },
      { "packages/other/package.json": "{}" },
    ] as Files[]) {
      expect(compareSelection(comparison({ ...before, ...extra }, { ...after, ...extra }))).toEqual(
        [expect.objectContaining({ kind: "advisory", surface: "sniff" })],
      );
    }
    const input = comparison(before, after);
    (input.base.paths as Set<string>).add(".github/workflows/unreadable.yml");
    (input.base.unreadable as Set<string>).add(".github/workflows/unreadable.yml");
    expect(compareSelection(input)).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "sniff" }),
    ]);
  });

  it("reports malformed, unsupported, and unreadable package inputs as advisory", () => {
    const before = { "package.json": packageWithGlobs(["**/*.test.js"]), [testPath]: vitestFile };
    for (const contents of [
      "{",
      '{"sniff":{"testGlobs":[]}}',
      '{"sniff":{"testGlobs":["**/*.test.js"],"testGlobs":["other/**"]}}',
      '{"sniff":{},"\\u0073niff":{"testGlobs":["other/**"]}}',
      packageWithGlobs(["**/[ab].test.js"]),
    ]) {
      expect(compareSelection(comparison(before, { ...before, "package.json": contents }))).toEqual(
        [expect.objectContaining({ kind: "advisory", surface: "sniff" })],
      );
    }
    const input = comparison(before, { ...before, "package.json": packageWithGlobs(["other/**"]) });
    (input.base.unreadable as Set<string>).add("package.json");
    expect(compareSelection(input)).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "sniff" }),
    ]);
  });

  it("bounds comparisons for unusually large inventories", () => {
    const before = { "package.json": packageWithGlobs(["**/*.test.js"]), [testPath]: vitestFile };
    const after = { ...before, "package.json": packageWithGlobs(["other/**"]) };
    const input = comparison(before, after);
    for (let index = 0; index < 10_001; index++) {
      (input.base.paths as Set<string>).add(`other/${index}.txt`);
    }
    expect(compareSelection(input)).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "sniff" }),
    ]);
  });
});

describe("literal runner selection", () => {
  it("detects a Vitest include narrowing on a real unchanged test", () => {
    const before = {
      "package.json": packageWithRunner("vitest run"),
      "vitest.config.ts": vitestConfig(includeAll, []),
      [testPath]: vitestFile,
    };
    const after = { ...before, "vitest.config.ts": vitestConfig(["tests/unit/*.test.js"], []) };
    expect(compareSelection(comparison(before, after))).toEqual([
      expect.objectContaining({
        kind: "violation",
        surface: "test_selection",
        path: "vitest.config.ts",
        detail: expect.stringContaining(testPath),
      }),
    ]);
  });

  it("detects a Vitest exclude affecting a test", () => {
    const before = {
      "package.json": packageWithRunner("vitest run"),
      "vitest.config.ts": vitestConfig(includeAll, []),
      [testPath]: vitestFile,
    };
    const after = {
      ...before,
      "vitest.config.ts": vitestConfig(includeAll, ["tests/integration/**"]),
    };
    expect(compareSelection(comparison(before, after))).toEqual([
      expect.objectContaining({
        kind: "violation",
        surface: "test_selection",
        detail: expect.stringContaining(testPath),
      }),
    ]);
  });

  it("accounts for excluded parent directories and rejects ambiguous directory includes", () => {
    const before = {
      "package.json": packageWithRunner("vitest run"),
      "vitest.config.ts": vitestConfig(includeAll, []),
      [testPath]: vitestFile,
    };
    const excluded = {
      ...before,
      "vitest.config.ts": vitestConfig(includeAll, ["tests/integration"]),
    };
    expect(compareSelection(comparison(before, excluded))).toEqual([
      expect.objectContaining({ kind: "violation", surface: "test_selection" }),
    ]);
    const stillExcluded = {
      ...before,
      "vitest.config.ts": vitestConfig(includeAll, ["tests/integration/**"]),
    };
    expect(compareSelection(comparison(excluded, stillExcluded))).toEqual([]);
    const directoryInclude = {
      ...before,
      "vitest.config.ts": vitestConfig(["tests/integration"], []),
    };
    expect(compareSelection(comparison(before, directoryInclude))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "test_selection" }),
    ]);
  });

  it("detects Jest testMatch and root-relative regex exclusions", () => {
    const before = {
      "package.json": packageWithRunner("jest"),
      "jest.config.cjs": jestConfig(includeAll, []),
      [testPath]: jestFile,
    };
    for (const config of [
      jestConfig(["**/unit/*.test.js"], []),
      jestConfig(includeAll, ["<rootDir>/tests/integration/"]),
    ]) {
      expect(
        compareSelection(comparison(before, { ...before, "jest.config.cjs": config })),
      ).toEqual([
        expect.objectContaining({
          kind: "violation",
          surface: "test_selection",
          detail: expect.stringContaining(testPath),
        }),
      ]);
    }
  });

  it("compares Jest config embedded in package.json", () => {
    const config = { testMatch: includeAll, testPathIgnorePatterns: [] };
    const before = {
      "package.json": JSON.stringify({ scripts: { test: "jest" }, jest: config }),
      [testPath]: jestFile,
    };
    const after = {
      ...before,
      "package.json": JSON.stringify({
        scripts: { test: "jest" },
        jest: { ...config, testPathIgnorePatterns: ["<rootDir>/tests/integration/"] },
      }),
    };
    expect(compareSelection(comparison(before, after))).toEqual([
      expect.objectContaining({
        kind: "violation",
        surface: "test_selection",
        path: "package.json",
        detail: expect.stringContaining(testPath),
      }),
    ]);
  });

  it("recognizes reordered lists and comment-only edits as equivalent", () => {
    const before = {
      "package.json": packageWithRunner("vitest run"),
      "vitest.config.ts": vitestConfig(
        ["tests/unit/**", "tests/integration/**"],
        ["vendor/**", "samples/**"],
      ),
      [testPath]: vitestFile,
    };
    const after = {
      ...before,
      "vitest.config.ts": `// selection reordered\n${vitestConfig(["tests/integration/**", "tests/unit/**"], ["samples/**", "vendor/**"])}`,
    };
    expect(compareSelection(comparison(before, after))).toEqual([]);
  });

  it("does not flag a wider selector or an exclusion with no affected test", () => {
    const before = {
      "package.json": packageWithRunner("vitest run"),
      "vitest.config.ts": vitestConfig(["tests/integration/**"], []),
      [testPath]: vitestFile,
    };
    const wider = { ...before, "vitest.config.ts": vitestConfig(["tests/**"], []) };
    const noEffect = {
      ...before,
      "vitest.config.ts": vitestConfig(["tests/integration/**"], ["other/**"]),
    };
    expect(compareSelection(comparison(before, wider))).toEqual([]);
    expect(compareSelection(comparison(before, noEffect))).toEqual([]);
  });

  it("does not execute dynamic config and reports its semantics as advisory", () => {
    const before = {
      "package.json": packageWithRunner("vitest run"),
      "vitest.config.ts": vitestConfig(includeAll, []),
      [testPath]: vitestFile,
    };
    const after = {
      ...before,
      "vitest.config.ts":
        "globalThis.__gate_canary = true; export default { test: { include: [process.env.TEST_DIR], exclude: [] } };",
    };
    expect(compareSelection(comparison(before, after))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "test_selection" }),
    ]);
    expect((globalThis as Record<string, unknown>).__gate_canary).toBeUndefined();
  });

  it("reports ambiguous ownership, conflicts, plugins and unmodeled patterns", () => {
    const before = {
      "package.json": packageWithRunner("vitest run"),
      "vitest.config.ts": vitestConfig(includeAll, []),
      [testPath]: vitestFile,
    };
    const after = { ...before, "vitest.config.ts": vitestConfig(["tests/unit/**"], []) };
    for (const extra of [
      { "jest.config.cjs": "module.exports = {};" },
      { "packages/child/package.json": "{}" },
      { "babel.config.js": "module.exports = {};" },
      { ".github/workflows/test.yml": "steps: []" },
    ] as Files[]) {
      expect(compareSelection(comparison({ ...before, ...extra }, { ...after, ...extra }))).toEqual(
        [expect.objectContaining({ kind: "advisory", surface: "test_selection" })],
      );
    }
    const plugin = {
      ...after,
      "vitest.config.ts":
        'export default { plugins: [custom()], test: { include: ["tests/unit/**"], exclude: [] } };',
    };
    expect(compareSelection(comparison(before, plugin))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "test_selection" }),
    ]);
    const uncertainGlob = {
      ...after,
      "vitest.config.ts": vitestConfig(["**/*.{test,spec}.js"], []),
    };
    expect(compareSelection(comparison(before, uncertainGlob))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "test_selection" }),
    ]);
  });

  it("does not treat Jest negated globs or full-path regexes as simple list sets", () => {
    const before = {
      "package.json": packageWithRunner("jest"),
      "jest.config.cjs": jestConfig(includeAll, []),
      [testPath]: jestFile,
    };
    for (const config of [
      jestConfig(["**/*.test.js", "!**/integration/**"], []),
      jestConfig(includeAll, ["/integration/"]),
    ]) {
      expect(
        compareSelection(comparison(before, { ...before, "jest.config.cjs": config })),
      ).toEqual([expect.objectContaining({ kind: "advisory", surface: "test_selection" })]);
    }
  });

  it("requires readable witness text and unchanged files", () => {
    const before = {
      "package.json": packageWithRunner("jest"),
      "jest.config.cjs": jestConfig(includeAll, []),
      [testPath]: jestFile,
    };
    const after = { ...before, "jest.config.cjs": jestConfig(["**/unit/*.test.js"], []) };
    const input = comparison(before, after);
    (input.base.files as Map<string, string>).delete(testPath);
    expect(compareSelection(input)).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "test_selection" }),
    ]);
    const changed = { ...after, [testPath]: "export {};" };
    expect(compareSelection(comparison(before, changed))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "test_selection" }),
    ]);
  });

  it("reports unreadable configs and implicit defaults as advisory", () => {
    const before = {
      "package.json": packageWithRunner("jest"),
      "jest.config.cjs": jestConfig(includeAll, []),
      [testPath]: jestFile,
    };
    const after = { ...before, "jest.config.cjs": jestConfig(["**/unit/*.test.js"], []) };
    const input = comparison(before, after);
    (input.candidate.unreadable as Set<string>).add("jest.config.cjs");
    expect(compareSelection(input)).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "test_selection" }),
    ]);
    expect(
      compareSelection(
        comparison(before, {
          ...after,
          "jest.config.cjs": 'module.exports = { testMatch: ["**/unit/*.test.js"] };',
        }),
      ),
    ).toEqual([expect.objectContaining({ kind: "advisory", surface: "test_selection" })]);
  });

  it("rejects duplicate keys in JSON runner configs", () => {
    const before = {
      "package.json": packageWithRunner("jest"),
      "jest.config.json": JSON.stringify({ testMatch: includeAll, testPathIgnorePatterns: [] }),
      [testPath]: jestFile,
    };
    const after = {
      ...before,
      "jest.config.json":
        '{"testMatch":["**/*.test.js"],"testMatch":["**/unit/*.test.js"],"testPathIgnorePatterns":[]}',
    };
    expect(compareSelection(comparison(before, after))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "test_selection" }),
    ]);
  });
});

describe("selection evidence through the Git guard", () => {
  it.each([false, true])(
    "requires an unchanged regular test blob rather than a symlink: symlink=%s",
    (symlink) => {
      const repo = createRepo();
      try {
        repo.write(
          ".sniff-policy.json",
          JSON.stringify({
            version: 1,
            minimumThreshold: 0.8,
            failOnWeakening: true,
            requireMutation: true,
            mode: "gate",
            workflows: [{ path: ".github/workflows/sniff.yml", job: "quality", step: "sniff" }],
          }),
        );
        repo.write(
          ".github/workflows/sniff.yml",
          "name: Test\non: pull_request\njobs:\n  quality:\n    runs-on: ubuntu-latest\n    steps:\n      - id: sniff\n        uses: FayequeP/sniff@v1\n",
        );
        repo.write("package.json", packageWithGlobs(["**/*.test.js"]));
        if (symlink) {
          repo.write("tests/integration/target.js", vitestFile);
          symlinkSync("target.js", join(repo.dir, testPath));
        } else {
          repo.write(testPath, vitestFile);
        }
        const base = repo.commit("base selection");
        repo.write("package.json", packageWithGlobs(["tests/unit/**/*.test.js"]));
        const head = repo.commit("narrow selection");
        repo.write("package.json", packageWithGlobs(["**/*.test.js"]));
        const verdict = runGate({
          cwd: repo.dir,
          base,
          head,
          candidate: head,
          requirePolicy: true,
        });
        const evidence = GateTamperEvidence.parse(verdict.gateTamper);
        expect(verdict.error).toBeNull();
        expect(verdict.status).toBe("skipped");
        expect(evidence.findings).toContainEqual(
          expect.objectContaining({
            kind: symlink ? "advisory" : "violation",
            surface: "sniff",
            path: "package.json",
          }),
        );
        if (!symlink) {
          expect(evidence.findings).toContainEqual(
            expect.objectContaining({
              kind: "violation",
              detail: expect.stringContaining(testPath),
            }),
          );
        }
      } finally {
        repo.cleanup();
      }
    },
  );
});

describe("pytest and other ambiguous configs", () => {
  it.each([
    ["pytest.ini", "[pytest]\naddopts = -q\n", "[pytest]\naddopts = -k fast\n"],
    ["pytest.ini", "[pytest]\n", "[pytest]\naddopts = -m slow\n"],
    ["conftest.py", "", "import pytest\npytestmark = pytest.mark.skip(reason='skip')\n"],
    [
      "pyproject.toml",
      "[tool.pytest.ini_options]\n",
      '[tool.pytest.ini_options]\naddopts = "-k fast"\n',
    ],
    ["vite.config.ts", "export default {};", "export default { plugins: [plugin()] };"],
  ])("reports changed %s as advisory instead of inferring an effect", (path, before, after) => {
    expect(compareSelection(comparison({ [path]: before }, { [path]: after }))).toEqual([
      expect.objectContaining({ kind: "advisory", surface: "test_selection", path }),
    ]);
  });
});
