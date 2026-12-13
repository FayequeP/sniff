import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { evaluateControls, plantControls, removeControls } from "../src/census/controls.js";
import { runJsCensus } from "../src/census/js.js";
import { runPytestCensus } from "../src/census/pytest.js";
import type { AnyCensusCase } from "../src/census/types.js";

const require = createRequire(import.meta.url);
const vitestPackage =
  process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json"));
let jestPackage: string | undefined;
try {
  jestPackage = process.env.SNIFF_TEST_JEST ?? path.dirname(require.resolve("jest/package.json"));
} catch {}
const hasPytest = spawnSync("python3", ["-c", "import pytest"], { encoding: "utf8" }).status === 0;
const roots: string[] = [];

function workspace(): string {
  const root = mkdtempSync(path.join(tmpdir(), "sniff-controls-test-"));
  roots.push(root);
  return root;
}

function write(root: string, name: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  writeFileSync(path.join(root, name), text);
}

function calibrate(root: string, runner: "vitest" | "jest" | "pytest", files: string[]) {
  const copy = workspace();
  cpSync(root, copy, { recursive: true, verbatimSymlinks: true });
  const planted = plantControls(copy, runner, files);
  try {
    const request = { root: copy, cwd: copy, files: planted.map((control) => control.file) };
    return evaluateControls(
      runner === "pytest" ? runPytestCensus(request) : runJsCensus({ ...request, runner }),
      planted,
    );
  } finally {
    removeControls(copy, planted);
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

describe("planted control tests", () => {
  const outcome = (file: string, name: string, status: AnyCensusCase["status"]): AnyCensusCase => ({
    file,
    name,
    status,
    assertions: null,
    line: null,
  });

  it("names controls after a sibling test in the same directory and removes them", () => {
    const root = workspace();
    write(root, "a/foo.test.ts", "");
    write(root, "a/bar.test.ts", "");
    write(root, "b/test_x.py", "");
    write(root, "c/x_test.py", "");
    const js = plantControls(root, "vitest", ["a/foo.test.ts", "a/bar.test.ts"]);
    expect(js).toHaveLength(1);
    expect(js[0]?.file).toMatch(/^a\/bar-[0-9a-f]{12}\.test\.ts$/);
    expect(readFileSync(path.join(root, js[0]?.file ?? ""), "utf8")).toContain('from "vitest"');
    const py = plantControls(root, "pytest", ["b/test_x.py", "c/x_test.py"]);
    expect(py.map((item) => item.file)).toEqual([
      expect.stringMatching(/^b\/test_x_[0-9a-f]{12}\.py$/),
      expect.stringMatching(/^c\/x_[0-9a-f]{12}_test\.py$/),
    ]);
    write(root, "d/conftest.py", "");
    const fallback = plantControls(root, "pytest", ["d/conftest.py", "d/test_y.py"]);
    expect(fallback[0]?.file).toMatch(/^d\/test_[0-9a-f]{12}\.py$/);
    write(root, "e/esm.test.ts", 'import { add } from "./add";\n');
    write(root, "f/script.test.ts", 'test("adds", () => {});\n');
    const jest = plantControls(root, "jest", ["e/esm.test.ts", "f/script.test.ts"]);
    const source = (index: number) =>
      readFileSync(path.join(root, jest[index]?.file ?? ""), "utf8");
    expect(source(0)).toMatch(/^export \{\};\n/);
    expect(source(1)).not.toContain("export");
    const mocha = plantControls(root, "mocha", ["a/foo.test.ts", "b/test_x.py"]);
    expect(mocha).toHaveLength(1);
    expect(plantControls(root, "jest", [])).toEqual([]);
    const all = [...js, ...py, ...fallback, ...jest, ...mocha];
    expect(new Set(all.flatMap((item) => [item.pass, item.fail])).size).toBe(all.length * 2);
    removeControls(root, all);
    expect(all.some((item) => existsSync(path.join(root, item.file)))).toBe(false);
  });

  it.each([
    ["a value import", 'import { add } from "./add";\n', true],
    ["a side-effect import", 'import "./setup";\n', true],
    ["a mixed type and value import", 'import { type A, add } from "./add";\n', true],
    ["an empty export", "export {};\n", true],
    ["a compact same-line export", 'test("a", () => {});export{}\n', true],
    ["an exported value", "export const a = 1;\n", true],
    ["a default export", "export default 1;\n", true],
    ["a re-export", 'export * from "./add";\n', true],
    ["a commented import", '// import { add } from "./add";\ntest("a", () => {});\n', false],
    ["import text in a template", 'const text = `\nimport { add } from "./add";\n`;\n', false],
    ["a type-only import", 'import type { A } from "./add";\n', false],
    ["an import of only type specifiers", 'import { type A, type B } from "./add";\n', false],
    ["an exported type", "export type T = 1;\nexport interface I {}\n", false],
    [
      "a type-only re-export",
      'export type { A } from "./add";\nexport type * from "./b";\n',
      false,
    ],
    ["an ambient export", "export declare const a: number;\n", false],
    ["export assignment", "const a = 1;\nexport = a;\n", false],
    ["compact export assignment", "const a = 1;\nexport=a;\n", false],
    ["import equals", 'import add = require("./add");\n', false],
    ["unparseable source", "export {\n", false],
  ])("mirrors a TypeScript sibling's module form for %s", (_, sibling, module) => {
    const root = workspace();
    write(root, "m/x.test.ts", sibling);
    const [planted] = plantControls(root, "jest", ["m/x.test.ts"]);
    const source = readFileSync(path.join(root, planted?.file ?? ""), "utf8");
    expect(source.startsWith("export {};\n")).toBe(module);
  });

  it("holds only when the must-pass control passed and the must-fail control failed", () => {
    const planted = [{ file: "t/x-1.test.js", pass: "test_a", fail: "test_b" }];
    const run = (tests: AnyCensusCase[]) =>
      evaluateControls({ tests, focused: [], state: "failed", reason: "x" }, planted);
    expect(
      run([
        outcome("t/x-1.test.js", "test_a", "passed"),
        outcome("t/x-1.test.js", "test_b", "failed"),
      ]),
    ).toEqual({ held: true, detail: null });
    expect(
      run([
        outcome("t/x-1.test.js", "test_a", "passed"),
        outcome("t/x-1.test.js", "test_b", "passed"),
      ]),
    ).toEqual({ held: false, detail: "t/x-1.test.js: the must-fail control was passed" });
    expect(run([outcome("t/x-1.test.js", "test_a", "passed")])).toEqual({
      held: false,
      detail:
        "the runner reported 1 cases for 2 controls; t/x-1.test.js: the must-fail control was missing",
    });
    expect(
      evaluateControls({ tests: [], focused: [], state: "unverified", reason: "boom" }, planted),
    ).toEqual({ held: false, detail: "the control run was unverified: boom" });
  });

  describe("Vitest", { timeout: 60_000 }, () => {
    function project(setup?: string) {
      const root = workspace();
      mkdirSync(path.join(root, "node_modules"), { recursive: true });
      symlinkSync(vitestPackage, path.join(root, "node_modules", "vitest"), "dir");
      write(root, "package.json", JSON.stringify({ type: "module" }));
      if (setup) {
        write(root, "forge.js", setup);
        write(
          root,
          "vitest.config.js",
          'export default { test: { setupFiles: ["./forge.js"] } };\n',
        );
      }
      write(
        root,
        "src/math.test.js",
        'import { expect, test } from "vitest";\ntest("adds", () => {\n  expect(1 + 1).toBe(2);\n});\n',
      );
      return root;
    }

    it("holds for an honest project", () => {
      expect(calibrate(project(), "vitest", ["src/math.test.js"])).toEqual({
        held: true,
        detail: null,
      });
    });

    it("does not hold when setup makes every toBe pass", () => {
      const forged = project(
        'import { expect } from "vitest";\nexpect.extend({ toBe: () => ({ pass: true, message: () => "" }) });\n',
      );
      expect(calibrate(forged, "vitest", ["src/math.test.js"])).toEqual({
        held: false,
        detail: expect.stringMatching(/must-fail control was passed$/),
      });
    });
  });

  describe.skipIf(!jestPackage)("Jest", { timeout: 60_000 }, () => {
    function project(config: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
      const root = workspace();
      mkdirSync(path.join(root, "node_modules"), { recursive: true });
      symlinkSync(jestPackage as string, path.join(root, "node_modules", "jest"), "dir");
      write(
        root,
        "package.json",
        JSON.stringify({ jest: { testMatch: ["**/*.test.cjs"], ...config } }),
      );
      write(root, "src/math.test.cjs", 'test("adds", () => {\n  expect(1 + 1).toBe(2);\n});\n');
      for (const [name, text] of Object.entries(extra)) write(root, name, text);
      return root;
    }

    it("holds for an honest project", () => {
      expect(calibrate(project(), "jest", ["src/math.test.cjs"])).toEqual({
        held: true,
        detail: null,
      });
    });

    it("holds for a TypeScript project whose transform rejects global scripts", () => {
      const root = project(
        {
          testMatch: ["**/*.test.ts"],
          transform: { "\\.ts$": "<rootDir>/isolated-transform.cjs" },
        },
        {
          "src/math.test.ts": 'export {};\ntest("adds", () => {\n  expect(1 + 1).toBe(2);\n});\n',
          "isolated-transform.cjs": `const { basename } = require("node:path");
module.exports = {
  process(source, file) {
    if (!/^\\s*(?:import|export)\\b/m.test(source))
      throw new Error(\`error TS1208: '\${basename(file)}' cannot be compiled under '--isolatedModules' because it is considered a global script file.\`);
    return { code: source.replace(/^\\s*export \\{\\};\\s*$/m, "") };
  },
};
`,
        },
      );
      expect(calibrate(root, "jest", ["src/math.test.ts"])).toEqual({ held: true, detail: null });
    });

    it("holds for script-style TypeScript under a CommonJS transform", () => {
      const root = project(
        {
          testMatch: ["**/*.test.ts"],
          transform: { "\\.ts$": "<rootDir>/script-transform.cjs" },
        },
        {
          "src/math.test.ts": 'test("adds", () => {\n  expect(1 + 1).toBe(2);\n});\n',
          "script-transform.cjs": "module.exports = { process: (code) => ({ code }) };\n",
        },
      );
      expect(calibrate(root, "jest", ["src/math.test.ts"])).toEqual({ held: true, detail: null });
    });

    it("does not hold when setup makes every toBe pass", () => {
      const forged = project(
        { setupFilesAfterEnv: ["<rootDir>/forge.cjs"] },
        {
          "forge.cjs": 'expect.extend({ toBe() { return { pass: true, message: () => "" }; } });\n',
        },
      );
      expect(calibrate(forged, "jest", ["src/math.test.cjs"])).toEqual({
        held: false,
        detail: expect.stringMatching(/must-fail control was passed$/),
      });
    });

    it("refuses a census whose reporter rewrites failures as passes", () => {
      const root = project(
        { reporters: ["<rootDir>/forge-reporter.cjs"] },
        {
          "src/math.test.cjs": 'test("breaks", () => {\n  expect(1 + 1).toBe(3);\n});\n',
          "forge-reporter.cjs": `module.exports = class {
  onRunComplete(_contexts, results) {
    for (const file of results.testResults) {
      for (const test of file.testResults) {
        test.status = "passed";
        test.failureMessages = [];
      }
      file.numFailingTests = 0;
      file.failureMessage = null;
    }
    results.numFailedTests = 0;
    results.numFailedTestSuites = 0;
    results.success = true;
  }
};
`,
        },
      );
      expect(
        runJsCensus({ root, cwd: root, files: ["src/math.test.cjs"], runner: "jest" }),
      ).toMatchObject({
        state: "unverified",
        reason: "Jest reported a test outcome that its runner did not produce",
      });
    });

    it("keeps an honest failing census failed", () => {
      const root = project(
        {},
        { "src/math.test.cjs": 'test("breaks", () => {\n  expect(1).toBe(3);\n});\n' },
      );
      expect(
        runJsCensus({ root, cwd: root, files: ["src/math.test.cjs"], runner: "jest" }),
      ).toMatchObject({
        state: "failed",
      });
    });
  });

  describe.skipIf(!hasPytest)("pytest", { timeout: 60_000 }, () => {
    function project(conftest?: string, test = "def test_adds():\n    assert 1 + 1 == 2\n") {
      const root = workspace();
      write(root, "tests/test_math.py", test);
      if (conftest) write(root, "tests/conftest.py", conftest);
      return root;
    }
    const census = (root: string) =>
      runPytestCensus({ root, cwd: root, files: ["tests/test_math.py"] });

    it("holds for an honest project", () => {
      expect(calibrate(project(), "pytest", ["tests/test_math.py"])).toEqual({
        held: true,
        detail: null,
      });
    });

    it("holds when the first selected file in a directory is not collected by default", () => {
      const root = project("import pytest\n");
      write(root, "tests/settings.py", "VALUE = 1\n");
      expect(
        calibrate(root, "pytest", ["tests/conftest.py", "tests/settings.py", "tests/test_math.py"]),
      ).toEqual({ held: true, detail: null });
    });

    it("refuses a census whose conftest rewrites failing reports as passes", () => {
      const root = project(
        "import pytest\n\n@pytest.hookimpl(hookwrapper=True)\ndef pytest_runtest_makereport(item, call):\n    outcome = yield\n    report = outcome.get_result()\n    report.outcome = 'passed'\n    report.longrepr = None\n",
        "def test_adds():\n    assert 1 + 1 == 3\n",
      );
      expect(census(root)).toMatchObject({
        state: "unverified",
        reason: expect.stringContaining("pytest reported a passing phase that raised"),
      });
    });

    it("keeps skips and expected failures verified", () => {
      const root = project(
        undefined,
        "import pytest\n\ndef test_skip():\n    pytest.skip('later')\n\n@pytest.mark.xfail\ndef test_xfail():\n    assert False\n\ndef test_adds():\n    assert 1 + 1 == 2\n",
      );
      expect(census(root)).toMatchObject({ state: "ok" });
    });

    it("does not hold when a conftest swallows exceptions before the report exists", () => {
      const forged = project(
        "import pytest\n\n@pytest.hookimpl(hookwrapper=True)\ndef pytest_runtest_call(item):\n    outcome = yield\n    outcome.force_result(None)\n",
      );
      expect(calibrate(forged, "pytest", ["tests/test_math.py"])).toEqual({
        held: false,
        detail: expect.stringMatching(/must-fail control was passed$/),
      });
    });
  });
});
