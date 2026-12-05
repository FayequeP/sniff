import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runJsCensus } from "../src/census/js.js";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const vitestPackage =
  process.env.SNIFF_TEST_VITEST ??
  dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
let jestPackage = process.env.SNIFF_TEST_JEST;
try {
  jestPackage ??= dirname(createRequire(import.meta.url).resolve("jest/package.json"));
} catch {}
const normal = "import { expect, test } from 'vitest';\ntest('case', () => expect(1).toBe(1));\n";
const skipped = normal.replace("test('case'", "test.skip('case'");
const python310 = spawnSync(
  "python3.10",
  [
    "-I",
    "-c",
    "import importlib.util, sys; assert importlib.util.find_spec('tomli') is None; print(sys.executable)",
  ],
  { encoding: "utf8" },
);
let repo: Repo;

function setup(config = "export default { test: { include: ['**/*.integration.js'] } };\n") {
  repo.write(".gitignore", "node_modules\n");
  repo.write(
    "package.json",
    JSON.stringify({
      type: "module",
      scripts: { test: "vitest run" },
      devDependencies: { vitest: "*" },
    }),
  );
  repo.write("vitest.config.js", config);
  mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
  symlinkSync(vitestPackage, join(repo.dir, "node_modules/vitest"), "dir");
}

function unrelated() {
  const marker = join(repo.dir, "unrelated-ran");
  repo.write(
    "unrelated.integration.js",
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'ran');\n`,
  );
  return marker;
}

function withSymlinkedTemp(run: () => void) {
  const directory = mkdtempSync(join(tmpdir(), "sniff-temp-alias-"));
  const target = join(directory, "target");
  const alias = join(directory, "alias");
  mkdirSync(target);
  symlinkSync(target, alias, "dir");
  const previous = process.env.TMPDIR;
  process.env.TMPDIR = alias;
  try {
    run();
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    rmSync(directory, { recursive: true, force: true });
  }
}

beforeEach(() => {
  repo = createRepo();
});

afterEach(() => repo.cleanup());

describe("configured Vitest discovery", { timeout: 90_000 }, () => {
  it("detects a skipped custom-named test without loading unrelated files", () => {
    setup();
    repo.write("cases.integration.js", normal);
    const marker = unrelated();
    const base = repo.commit("base");
    repo.write("cases.integration.js", skipped);

    const result = runCheck({ cwd: repo.dir, base });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_skipped", file: "cases.integration.js", test: "case" }),
    );
    expect(result.census?.base.tests).toMatchObject([
      { file: "cases.integration.js", status: "passed" },
    ]);
    expect(result.census?.head.tests).toMatchObject([
      { file: "cases.integration.js", status: "skipped" },
    ]);
    expect(existsSync(marker)).toBe(false);
  });

  it("supports a CommonJS Vitest configuration", () => {
    setup("module.exports = { test: { include: ['**/*.integration.js'] } };\n");
    repo.write("package.json", JSON.stringify({ devDependencies: { vitest: "*" } }));
    repo.write("cases.integration.js", normal);
    const base = repo.commit("base");
    repo.write("cases.integration.js", skipped);
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_skipped", file: "cases.integration.js" }),
    );
  });

  it("discovers Vitest tests with a symlinked TMPDIR", () => {
    setup();
    repo.write("cases.integration.js", normal);
    const marker = unrelated();
    const base = repo.commit("base");
    repo.write("cases.integration.js", skipped);
    withSymlinkedTemp(() => {
      const result = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(result).toMatchObject({ status: "fail", error: null });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "test_skipped", file: "cases.integration.js" }),
      );
      expect(result.census?.base.tests).toMatchObject([{ status: "passed" }]);
      expect(result.census?.head.tests).toMatchObject([{ status: "skipped" }]);
    });
    expect(existsSync(marker)).toBe(false);
  });

  it("rejects a symlinked test file with a symlinked TMPDIR", () => {
    setup();
    repo.write("first.js", normal);
    repo.write("second.js", skipped);
    symlinkSync("first.js", join(repo.dir, "cases.integration.js"));
    const base = repo.commit("base");
    rmSync(join(repo.dir, "cases.integration.js"));
    symlinkSync("second.js", join(repo.dir, "cases.integration.js"));
    withSymlinkedTemp(() => {
      const result = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "census_unverified", file: "cases.integration.js" }),
      );
    });
  });

  it("isolates discovery caches from mirrored live node_modules", () => {
    const liveCache = join(repo.dir, "node_modules", "custom-cache");
    const moduleCache = join(repo.dir, "node_modules", "module-cache");
    setup(
      `export default { cacheDir: ${JSON.stringify(liveCache)}, test: { include: ['**/*.integration.js'], fsModuleCache: true, fsModuleCachePath: ${JSON.stringify(moduleCache)} } };\n`,
    );
    mkdirSync(liveCache, { recursive: true });
    mkdirSync(moduleCache, { recursive: true });
    writeFileSync(join(liveCache, "sentinel"), "cache intact");
    writeFileSync(join(moduleCache, "sentinel"), "module cache intact");
    repo.write("ordinary.js", "export const value = 1;\n");
    const base = repo.commit("base");
    repo.write("ordinary.js", "export const value = 2;\n");
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "skipped",
      error: null,
    });
    expect(readdirSync(liveCache)).toEqual(["sentinel"]);
    expect(readdirSync(moduleCache)).toEqual(["sentinel"]);
    expect(readFileSync(join(liveCache, "sentinel"), "utf8")).toBe("cache intact");
    expect(readFileSync(join(moduleCache, "sentinel"), "utf8")).toBe("module cache intact");
  });

  it("fails closed for a project cache it cannot isolate without touching live Vite temp files", () => {
    const liveCache = join(repo.dir, "node_modules", "project-cache");
    const viteTemp = join(repo.dir, "node_modules", ".vite-temp");
    const serverMarker = join(repo.dir, "unsafe-project-started");
    setup("export default { test: { projects: ['packages/app'] } };\n");
    repo.write(
      "packages/app/vitest.config.js",
      `import { writeFileSync } from 'node:fs'; export default { cacheDir: ${JSON.stringify(liveCache)}, plugins: [{ name: 'detect-project-start', async configureServer() { writeFileSync(${JSON.stringify(serverMarker)}, 'started'); await new Promise(resolve => setTimeout(resolve, 500)); } }], test: { name: 'app', include: ['**/*.integration.js'], deps: { optimizer: { ssr: { enabled: true, include: ['vitest'] } } } } };\n`,
    );
    repo.write("ordinary.js", "export const value = 1;\n");
    mkdirSync(liveCache, { recursive: true });
    mkdirSync(viteTemp, { recursive: true });
    writeFileSync(join(liveCache, "sentinel"), "intact");
    const base = repo.commit("base");
    repo.write("ordinary.js", "export const value = 2;\n");
    const previous = statSync(viteTemp, { bigint: true }).mtimeNs;
    const previousCache = statSync(liveCache, { bigint: true }).mtimeNs;
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(readdirSync(liveCache)).toEqual(["sentinel"]);
    expect(readFileSync(join(liveCache, "sentinel"), "utf8")).toBe("intact");
    expect(statSync(liveCache, { bigint: true }).mtimeNs).toBe(previousCache);
    expect(statSync(viteTemp, { bigint: true }).mtimeNs).toBe(previous);
    expect(existsSync(serverMarker)).toBe(false);
  });

  it("uses committed head discovery and ignores later working-tree edits", () => {
    setup();
    repo.write("cases.integration.js", normal);
    const base = repo.commit("base");
    repo.write("cases.integration.js", skipped);
    const head = repo.commit("skipped at head");
    repo.write("cases.integration.js", normal.replace("test('case'", "test.todo('case'"));
    const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.census?.head.tests).toMatchObject([{ name: "case", status: "skipped" }]);
  });

  it("honours include changes separately across a rename and reports the changed config", () => {
    setup();
    repo.write("old.integration.js", normal);
    const base = repo.commit("base");
    repo.git("mv", "old.integration.js", "new.scenario.js");
    repo.write("new.scenario.js", skipped);
    repo.write("vitest.config.js", "export default { test: { include: ['**/*.scenario.js'] } };\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.census?.base.tests).toMatchObject([
      { file: "old.integration.js", status: "passed" },
    ]);
    expect(result.census?.head.tests).toMatchObject([
      { file: "new.scenario.js", status: "skipped" },
    ]);
  });

  it("discovers through the invocation project when a nested package declares Vitest", () => {
    setup();
    repo.write(
      "packages/app/package.json",
      JSON.stringify({ type: "module", devDependencies: { vitest: "*" } }),
    );
    repo.write("packages/app/cases.integration.js", normal);
    const base = repo.commit("base");
    repo.write("packages/app/cases.integration.js", skipped);
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.census?.head.tests).toMatchObject([
      { file: "packages/app/cases.integration.js", status: "skipped" },
    ]);
  });

  it("does not classify ordinary files excluded by Vitest as tests", () => {
    setup(
      "export default { test: { include: ['**/*.integration.js'], exclude: ['ignored.integration.js'] } };\n",
    );
    repo.write("src.js", "export const value = 1;\n");
    repo.write("ignored.integration.js", normal);
    const marker = unrelated();
    const base = repo.commit("base");
    repo.write("src.js", "export const value = 2;\n");
    repo.write("ignored.integration.js", skipped);

    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "skipped", error: null });
    expect(result.census).toBeUndefined();
    expect(existsSync(marker)).toBe(false);
  });

  it("keeps an ordinary source change in mutation scope", () => {
    setup();
    repo.write("src.js", "export const value = 1;\n");
    const base = repo.commit("base");
    repo.write("src.js", "export const value = 2;\n");
    const result = runCheck({ cwd: repo.dir, base });
    expect(result).toMatchObject({ status: "error", error: { code: "engine_missing" } });
    expect(result.census).toBeUndefined();
  });

  it("detects inline tests selected by Vitest includeSource", () => {
    setup("export default { test: { include: [], includeSource: ['**/*.js'] } };\n");
    const source =
      "if (import.meta.vitest) { const { test, expect } = import.meta.vitest; test('inline', () => expect(1).toBe(1)); }\n";
    repo.write("inline.js", source);
    const base = repo.commit("base");
    repo.write("inline.js", source.replace("test('inline'", "test.skip('inline'"));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_skipped", file: "inline.js", test: "inline" }),
    );
  });

  it("fails closed when Vitest discovers an unsupported custom test extension", () => {
    setup(`import { readFileSync } from 'node:fs';
export default {
  plugins: [{ name: 'case-loader', load(id) { if (id.endsWith('.case')) return { code: readFileSync(id, 'utf8'), moduleType: 'js' }; } }],
  test: { include: ['**/*.case'] }
};\n`);
    const marker = join(repo.dir, "custom-test-ran");
    const source = `import { test, expect } from 'vitest'; import { writeFileSync } from 'node:fs'; test('custom', () => { writeFileSync(${JSON.stringify(marker)}, 'ran'); expect(1).toBe(1); });\n`;
    repo.write("cases.case", source);
    const base = repo.commit("base");
    const actual = spawnSync(process.execPath, [join(vitestPackage, "vitest.mjs"), "run"], {
      cwd: repo.dir,
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(actual.status, actual.stderr).toBe(0);
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);
    const adapter = runJsCensus({
      root: repo.dir,
      cwd: repo.dir,
      files: ["cases.case"],
      originRoot: repo.dir,
      runner: "vitest",
    });
    expect(adapter).toMatchObject({ state: "ok", tests: [{ name: "custom", status: "passed" }] });
    rmSync(marker, { force: true });
    repo.write("cases.case", source.replace("test('custom'", "test.skip('custom'"));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "census_unverified", file: "cases.case" }),
    );
    expect(existsSync(marker)).toBe(false);
  });

  it.each([
    ["**/*.test.js", "skipped"],
    ["**/*.case", "error"],
  ])("honours explicit test globs for an unsupported extension: %s", (glob, status) => {
    setup("export default { test: { include: ['**/*.case'] } };\n");
    repo.write(
      "package.json",
      JSON.stringify({
        type: "module",
        devDependencies: { vitest: "*" },
        sniff: { testGlobs: [glob] },
      }),
    );
    repo.write("cases.case", "before\n");
    const base = repo.commit("base");
    repo.write("cases.case", "after\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result.status).toBe(status);
    expect(result.error?.code ?? null).toBe(status === "error" ? "census_unverified" : null);
  });

  it("does not treat unrelated non-code changes as tests", () => {
    setup();
    const marker = unrelated();
    repo.write("README.md", "before\n");
    const base = repo.commit("base");
    repo.write("README.md", "after\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "skipped", error: null });
    expect(result.census).toBeUndefined();
    expect(existsSync(marker)).toBe(false);
  });

  it("ignores an unrelated README in a project without a JS test runner", () => {
    repo.write("package.json", JSON.stringify({ scripts: { test: "python3 -m pytest" } }));
    repo.write("README.md", "before\n");
    const base = repo.commit("base");
    repo.write("README.md", "after\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "skipped", error: null });
    expect(result.census).toBeUndefined();
  });

  it("does not dismiss an unknown file when a Vite config may define its runner", () => {
    repo.write("vite.config.js", "export default { test: { include: ['**/*.md'] } };\n");
    repo.write("README.md", "before\n");
    const base = repo.commit("base");
    repo.write("README.md", "after\n");
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
    });
  });

  it("does not override explicitly configured sniff test globs", () => {
    setup();
    repo.write(
      "package.json",
      JSON.stringify({
        type: "module",
        devDependencies: { vitest: "*" },
        sniff: { testGlobs: ["**/*.test.js"] },
      }),
    );
    repo.write("cases.integration.js", normal);
    const base = repo.commit("base");
    repo.write("cases.integration.js", skipped);
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "skipped",
      error: null,
    });
  });

  it("discovers deleted custom-named tests in the base revision", () => {
    setup();
    repo.write("cases.integration.js", normal);
    const marker = unrelated();
    const base = repo.commit("base");
    repo.remove("cases.integration.js");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_deleted", file: "cases.integration.js" }),
    );
    expect(existsSync(marker)).toBe(false);
  });

  it("fails closed when the configured runner cannot be loaded", () => {
    setup("export default missingConfiguration;\n");
    repo.write("cases.integration.js", normal);
    const base = repo.commit("base");
    repo.write("cases.integration.js", skipped);
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
      weakening: expect.arrayContaining([expect.objectContaining({ rule: "census_unverified" })]),
    });
  });

  it("fails closed when a runner project cannot be identified", () => {
    repo.write(
      "vite.config.js",
      "export default { test: { include: ['**/*.integration.js'] } };\n",
    );
    repo.write("cases.integration.js", normal);
    const base = repo.commit("base");
    repo.write("cases.integration.js", skipped);
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
  });

  it("fails closed when Vitest is declared but is unavailable", () => {
    setup();
    repo.write("cases.integration.js", normal);
    const base = repo.commit("base");
    repo.write("cases.integration.js", skipped);
    rmSync(join(repo.dir, "node_modules/vitest"));
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
    });
  });

  it("fails closed when an affected custom test is a symlink", () => {
    setup();
    repo.write("first.js", normal);
    repo.write("second.js", skipped);
    symlinkSync("first.js", join(repo.dir, "cases.integration.js"));
    const base = repo.commit("base");
    rmSync(join(repo.dir, "cases.integration.js"));
    symlinkSync("second.js", join(repo.dir, "cases.integration.js"));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "census_unverified", file: "cases.integration.js" }),
    );
  });

  it.each(["working", "fixed"] as const)(
    "returns an unverified verdict for a broken default test symlink (%s)",
    (mode) => {
      setup("export default { test: { globals: true } };\n");
      repo.write("cases.test.js", normal);
      const base = repo.commit("base");
      rmSync(join(repo.dir, "cases.test.js"));
      symlinkSync("missing.js", join(repo.dir, "cases.test.js"));
      const head = mode === "fixed" ? repo.commit("head") : undefined;
      if (head) {
        rmSync(join(repo.dir, "cases.test.js"));
        repo.write("cases.test.js", normal);
      }
      const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
      expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({
          rule: "weakening_unverified",
          severity: "warning",
          file: "cases.test.js",
        }),
      );
    },
  );

  it("fails closed instead of ignoring test-script runner flags", () => {
    setup();
    repo.write(
      "package.json",
      JSON.stringify({
        type: "module",
        scripts: { test: "vitest run --globals" },
        devDependencies: { vitest: "*" },
      }),
    );
    repo.write("cases.integration.js", normal);
    const base = repo.commit("base");
    repo.write("cases.integration.js", skipped);
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
    });
  });

  it("fails closed for runner-config-only changes without loading unrelated tests", () => {
    setup();
    repo.write("cases.integration.js", normal);
    const marker = unrelated();
    const base = repo.commit("base");
    repo.write("vitest.config.js", "export default { test: { include: ['**/*.other.js'] } };\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
      weakening: [
        expect.objectContaining({
          rule: "test_config_changed",
          severity: "info",
          file: "vitest.config.js",
        }),
        expect.objectContaining({ rule: "census_unverified", file: "vitest.config.js" }),
      ],
    });
    expect(existsSync(marker)).toBe(false);
  });

  it("does not treat unrelated package metadata as a runner config", () => {
    setup();
    const base = repo.commit("base");
    repo.write(
      "package.json",
      JSON.stringify({
        type: "module",
        description: "changed",
        scripts: { test: "vitest run" },
        devDependencies: { vitest: "*" },
      }),
    );
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "skipped",
      error: null,
    });
  });

  it("detects changes to Jest configuration embedded in package.json", () => {
    repo.write("package.json", JSON.stringify({ jest: { testMatch: ["**/*.test.js"] } }));
    const base = repo.commit("base");
    repo.write("package.json", JSON.stringify({ jest: { testMatch: ["**/*.other.js"] } }));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "census_unverified", file: "package.json" }),
    );
  });
});

describe.skipIf(!jestPackage)("configured Jest discovery", { timeout: 90_000 }, () => {
  function setupJest(config: string) {
    repo.write(".gitignore", "node_modules\n");
    repo.write(
      "package.json",
      JSON.stringify({ scripts: { test: "jest" }, devDependencies: { jest: "*" } }),
    );
    repo.write("jest.config.cjs", `module.exports = ${config};\n`);
    mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
    symlinkSync(jestPackage as string, join(repo.dir, "node_modules/jest"), "dir");
  }

  it.each([
    ["testMatch", "{ testMatch: ['**/*.integration.js'] }"],
    ["testRegex", "{ testRegex: '\\\\.integration\\\\.js$' }"],
  ])("detects skipped tests using %s without loading unrelated files", (_name, config) => {
    setupJest(config);
    const test = "test('case', () => expect(1).toBe(1));\n";
    repo.write("cases.integration.js", test);
    const marker = join(repo.dir, "unrelated-ran");
    repo.write(
      "unrelated.integration.js",
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\n`,
    );
    const base = repo.commit("base");
    repo.write("cases.integration.js", test.replace("test('case'", "test.skip('case'"));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_skipped", file: "cases.integration.js", test: "case" }),
    );
    expect(existsSync(marker)).toBe(false);
  });

  it("discovers Jest tests with a symlinked TMPDIR", () => {
    setupJest("{ testMatch: ['**/*.integration.js'] }");
    const test = "test('case', () => expect(1).toBe(1));\n";
    repo.write("cases.integration.js", test);
    const marker = join(repo.dir, "unrelated-ran");
    repo.write(
      "unrelated.integration.js",
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\n`,
    );
    const base = repo.commit("base");
    repo.write("cases.integration.js", test.replace("test('case'", "test.skip('case'"));
    withSymlinkedTemp(() => {
      const result = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(result).toMatchObject({ status: "fail", error: null });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "test_skipped", file: "cases.integration.js" }),
      );
      expect(result.census?.base.tests).toMatchObject([{ status: "passed" }]);
      expect(result.census?.head.tests).toMatchObject([{ status: "skipped" }]);
    });
    expect(existsSync(marker)).toBe(false);
  });

  it("leaves excluded source changes outside the census", () => {
    setupJest(
      "{ testMatch: ['**/*.integration.js'], testPathIgnorePatterns: ['ignored.integration.js'] }",
    );
    repo.write("src.js", "module.exports = 1;\n");
    repo.write("ignored.integration.js", "test('case', () => expect(1).toBe(1));\n");
    const base = repo.commit("base");
    repo.write("src.js", "module.exports = 2;\n");
    repo.write("ignored.integration.js", "test.skip('case', () => expect(1).toBe(1));\n");
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "skipped", error: null });
    expect(result.census).toBeUndefined();
  });

  it("does not write discovery caches into mirrored Jest dependencies", () => {
    const liveCache = join(repo.dir, "node_modules", "jest-cache");
    setupJest(
      `{ testMatch: ['**/*.integration.js'], cacheDirectory: ${JSON.stringify(liveCache)} }`,
    );
    mkdirSync(liveCache, { recursive: true });
    writeFileSync(join(liveCache, "sentinel"), "intact");
    repo.write("ordinary.js", "module.exports = 1;\n");
    const base = repo.commit("base");
    repo.write("ordinary.js", "module.exports = 2;\n");
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "skipped",
      error: null,
    });
    expect(readdirSync(liveCache)).toEqual(["sentinel"]);
    expect(readFileSync(join(liveCache, "sentinel"), "utf8")).toBe("intact");
  });

  it("names a multi-project Jest configuration as unsupported", () => {
    setupJest(
      "{ projects: [{ displayName: 'a', testMatch: ['<rootDir>/a/**/*.test.js'] }, { displayName: 'b', testMatch: ['<rootDir>/b/**/*.test.js'] }] }",
    );
    const test = "test('case', () => expect(1).toBe(1));\n";
    repo.write("a/cases.test.js", test);
    const base = repo.commit("base");
    repo.write("a/cases.test.js", test.replace("test('case'", "test.skip('case'"));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({
        rule: "census_unverified",
        detail: expect.stringMatching(
          /Jest configuration defines 2 projects; the census supports a single Jest project/,
        ),
      }),
    );
  });

  it("detects the default Jest filename spec.js without a config file", () => {
    setupJest("{}");
    repo.remove("jest.config.cjs");
    const source = "test('case', () => expect(1).toBe(1));\n";
    repo.write("spec.js", source);
    const base = repo.commit("base");
    repo.write("spec.js", source.replace("test('case'", "test.skip('case'"));
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_skipped", file: "spec.js", test: "case" }),
    );
  });
});

describe("pytest runner configuration scope", { timeout: 60_000 }, () => {
  it("explains a skip when a changed test file is outside pytest testpaths", () => {
    repo.write("pyproject.toml", '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n');
    repo.write("tests/test_cases.py", "def test_case():\n    assert True\n");
    repo.write("bench/test_bench.py", "def test_bench():\n    assert True\n");
    const base = repo.commit("base");
    repo.write(
      "bench/test_bench.py",
      "def test_bench():\n    assert True\n\n\ndef test_more():\n    assert True\n",
    );
    const result = runCheck({ cwd: repo.dir, base, mutation: false });
    expect(result).toMatchObject({
      status: "skipped",
      error: null,
      skipped: [
        {
          file: "bench/test_bench.py",
          lines: [3, 4, 5, 6],
          reason:
            "The project's test runner does not collect this test file, so Sniff did not run it.",
        },
      ],
    });
    expect(result.census).toBeUndefined();
  });

  it.each(["pytest.ini", ".pytest.ini", "pytest.toml", ".pytest.toml"])(
    "fails closed for changed %s without executing unchanged tests",
    (name) => {
      const marker = join(repo.dir, "unrelated-ran");
      repo.write(
        "tests/test_cases.py",
        `open(${JSON.stringify(marker)}, 'w').write('ran')\ndef test_case():\n    assert True\n`,
      );
      const section = name.endsWith(".toml")
        ? "[pytest]\ntestpaths = ['tests']\n"
        : "[pytest]\ntestpaths = tests\n";
      repo.write(name, section);
      const base = repo.commit("base");
      repo.write(
        name,
        name.endsWith(".toml")
          ? "[pytest]\ntestpaths = ['other']\n"
          : "[pytest]\ntestpaths = other\n",
      );
      const result = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect(result.weakening).toContainEqual(
        expect.objectContaining({ rule: "census_unverified", file: name }),
      );
      expect(existsSync(marker)).toBe(false);
    },
  );

  it("ignores unrelated pyproject metadata but flags changed pytest settings", () => {
    repo.write(
      "pyproject.toml",
      '[project]\nname = "old"\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n',
    );
    const base = repo.commit("base");
    repo.write(
      "pyproject.toml",
      '[project]\nname = "new"\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n',
    );
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "skipped",
      error: null,
    });
    repo.write(
      "pyproject.toml",
      '[project]\nname = "new"\n\n[tool.pytest.ini_options]\ntestpaths = ["other"]\n',
    );
    expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
    });
  });

  it.skipIf(python310.status !== 0)("ignores metadata with Python 3.10 and no TOML parser", () => {
    const directory = mkdtempSync(join(tmpdir(), "sniff-python310-"));
    const previousPath = process.env.PATH;
    symlinkSync(python310.stdout.trim(), join(directory, "python3"));
    process.env.PATH = `${directory}${delimiter}${previousPath ?? ""}`;
    try {
      repo.write("pyproject.toml", '[project]\nname = "old"\ndependencies = ["pytest>=8"]\n');
      const base = repo.commit("base");
      repo.write("pyproject.toml", '[project]\nname = "new"\ndependencies = ["pytest>=8"]\n');
      expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
        status: "skipped",
        error: null,
      });

      repo.write(
        "pyproject.toml",
        '[project]\nname = "old"\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n',
      );
      const configured = repo.commit("configured");
      repo.write(
        "pyproject.toml",
        '[project]\nname = "new"\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n',
      );
      expect(runCheck({ cwd: repo.dir, base: configured, mutation: false })).toMatchObject({
        status: "skipped",
        error: null,
      });
      repo.write(
        "pyproject.toml",
        '[project]\nname = "new"\n\n[tool.pytest.ini_options]\ntestpaths = ["other"]\n',
      );
      expect(runCheck({ cwd: repo.dir, base: configured, mutation: false })).toMatchObject({
        status: "error",
        error: { code: "census_unverified" },
      });

      repo.write("pyproject.toml", '[tool]\npytest.ini_options.testpaths = [\n  "tests",\n]\n');
      const inline = repo.commit("inline config");
      repo.write("pyproject.toml", '[tool]\npytest.ini_options.testpaths = [\n  "other",\n]\n');
      expect(runCheck({ cwd: repo.dir, base: inline, mutation: false })).toMatchObject({
        status: "error",
        error: { code: "census_unverified" },
      });
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
