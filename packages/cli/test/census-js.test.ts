import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import * as nodeModule from "node:module";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import { runJsCensus } from "../src/census/js.js";
import { runCheck } from "../src/check.js";
import { createRepo } from "./helpers/repo.js";

const require = createRequire(import.meta.url);
const vitestPackage =
  process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json"));
const vitestMajor = Number(
  (
    JSON.parse(readFileSync(path.join(vitestPackage, "package.json"), "utf8")) as {
      version: string;
    }
  ).version.split(".")[0],
);
const powerAssertPackage = process.env.SNIFF_TEST_POWER_ASSERT;
const chaiPackage = process.env.SNIFF_TEST_CHAI;
const previousVitestPackage = process.env.SNIFF_TEST_VITEST_PREVIOUS;
const preCounterJestPackage = process.env.SNIFF_TEST_JEST_PRE_COUNTER;
let jestPackage: string | undefined;
try {
  jestPackage = process.env.SNIFF_TEST_JEST ?? path.dirname(require.resolve("jest/package.json"));
} catch {}

const roots: string[] = [];

function project(runner: "vitest" | "jest") {
  const root = mkdtempSync(path.join(tmpdir(), "sniff-census-test-"));
  roots.push(root);
  const cwd = path.join(root, "packages", "app");
  mkdirSync(path.join(cwd, "node_modules"), { recursive: true });
  const packageDirectory = runner === "vitest" ? vitestPackage : jestPackage;
  if (!packageDirectory) throw new Error("Jest is not installed for the integration test");
  symlinkSync(packageDirectory, path.join(cwd, "node_modules", runner), "dir");
  const needsCjsMatch =
    runner === "jest" &&
    (
      JSON.parse(readFileSync(path.join(packageDirectory, "package.json"), "utf8")) as {
        version: string;
      }
    ).version.startsWith("29.");
  writeFileSync(
    path.join(cwd, "package.json"),
    JSON.stringify({
      type: runner === "vitest" ? "module" : "commonjs",
      ...(needsCjsMatch ? { jest: { testMatch: ["**/*.test.cjs"] } } : {}),
    }),
  );
  const write = (name: string, text: string) => {
    mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    if (name === "package.json" && needsCjsMatch) {
      const parsed = JSON.parse(text) as { jest?: Record<string, unknown> };
      text = JSON.stringify({ ...parsed, jest: { ...parsed.jest, testMatch: ["**/*.test.cjs"] } });
    }
    writeFileSync(path.join(cwd, name), text);
  };
  const census = (...files: string[]) =>
    runJsCensus({ root, cwd, files: files.map((file) => `packages/app/${file}`), runner });
  return { root, cwd, write, census };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

describe("Vitest runtime census", () => {
  it("isolates configured Vitest caches from mirrored node_modules", () => {
    const p = project("vitest");
    const live = mkdtempSync(path.join(tmpdir(), "sniff-live-node-modules-"));
    roots.push(live);
    writeFileSync(path.join(live, "sentinel"), "unchanged");
    symlinkSync(live, path.join(p.cwd, "node_modules", "live"), "dir");
    p.write(
      "vitest.config.mjs",
      `export default {
        cacheDir: './node_modules/live/vite',
        test: { cache: true, fsModuleCache: true, fsModuleCachePath: './node_modules/live/module', setupFiles: ['./setup.mjs'] }
      };`,
    );
    p.write("setup.mjs", `globalThis.setupValue = 42;`);
    p.write(
      "cache.test.js",
      `import { test, expect } from 'vitest'; test('cache', () => expect(globalThis.setupValue).toBe(42));`,
    );
    expect(p.census("cache.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "cache", status: "passed", assertions: null }],
    });
    expect(readdirSync(live)).toEqual(["sentinel"]);
    expect(readFileSync(path.join(live, "sentinel"), "utf8")).toBe("unchanged");
    p.write("node_modules/tiny-cache-dep/package.json", JSON.stringify({ type: "module" }));
    p.write("node_modules/tiny-cache-dep/index.js", `export const value = 42;`);
    p.write(
      "vitest.config.mjs",
      `export default {
        cacheDir: './node_modules/live/vite',
        test: { cache: true, fsModuleCache: true, fsModuleCachePath: './node_modules/live/module',
          deps: { optimizer: { ssr: { enabled: true, include: ['tiny-cache-dep'] } } } }
      };`,
    );
    p.write(
      "cache.test.js",
      `import { test, expect } from 'vitest'; import { value } from 'tiny-cache-dep'; test('cache', () => expect(value).toBe(42));`,
    );
    expect(p.census("cache.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "cache", status: "passed", assertions: null }],
    });
    expect(readdirSync(live)).toEqual(["sentinel"]);
  }, 30_000);

  it("fails closed if a Vitest project overrides the isolated cache directory", () => {
    const p = project("vitest");
    const live = mkdtempSync(path.join(tmpdir(), "sniff-live-node-modules-"));
    roots.push(live);
    symlinkSync(live, path.join(p.cwd, "node_modules", "live"), "dir");
    p.write("node_modules/tiny-cache-dep/package.json", JSON.stringify({ type: "module" }));
    p.write("node_modules/tiny-cache-dep/index.js", `export const value = 42;`);
    p.write(
      "vitest.config.mjs",
      `export default { test: { projects: [{ extends: true, cacheDir: './node_modules/live/project',
        test: { name: 'custom', deps: { optimizer: { ssr: { enabled: true, include: ['tiny-cache-dep'] } } } } }] } };`,
    );
    p.write("cache.test.js", `import { test } from 'vitest'; test('cache', () => {});`);
    expect(p.census("cache.test.js").state).toBe("unverified");
    expect(readdirSync(live)).toEqual([]);
    p.write(
      "vitest.config.mjs",
      `export default { test: { projects: [{ extends: true, test: { name: 'safe' } }] } };`,
    );
    expect(p.census("cache.test.js")).toMatchObject(
      vitestMajor === 4
        ? { state: "unverified", reason: "Vitest caches could not be isolated" }
        : { state: "ok", tests: [{ name: "cache", status: "passed" }] },
    );
    expect(readdirSync(live)).toEqual([]);
  }, 30_000);

  it("isolates experimental fs module caches from mirrored node_modules", () => {
    const p = project("vitest");
    const live = mkdtempSync(path.join(tmpdir(), "sniff-live-node-modules-"));
    roots.push(live);
    writeFileSync(path.join(live, "sentinel"), "unchanged");
    symlinkSync(live, path.join(p.cwd, "node_modules", "live"), "dir");
    p.write(
      "vitest.config.mjs",
      `export default { test: { cache: true, experimental: { fsModuleCache: true, fsModuleCachePath: './node_modules/live/module' } } };`,
    );
    p.write(
      "cache.test.js",
      `import { test, expect } from 'vitest'; test('cache', () => expect(1).toBe(1));`,
    );
    expect(p.census("cache.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "cache", status: "passed" }],
    });
    expect(readdirSync(live)).toEqual(["sentinel"]);
  }, 30_000);

  it("fails closed when a plugin redirects the Vite cache directory", () => {
    const p = project("vitest");
    const live = mkdtempSync(path.join(tmpdir(), "sniff-live-node-modules-"));
    roots.push(live);
    symlinkSync(live, path.join(p.cwd, "node_modules", "live"), "dir");
    p.write("node_modules/tiny-cache-dep/package.json", JSON.stringify({ type: "module" }));
    p.write("node_modules/tiny-cache-dep/index.js", `export const value = 42;`);
    p.write(
      "vitest.config.mjs",
      `export default { plugins: [{ name: 'redirect', enforce: 'post', config: () => ({ cacheDir: './node_modules/live/redirected' }) }],
        test: { deps: { optimizer: { ssr: { enabled: true, include: ['tiny-cache-dep'] } } } } };`,
    );
    p.write("cache.test.js", `import { test } from 'vitest'; test('cache', () => {});`);
    expect(p.census("cache.test.js")).toMatchObject({
      state: "unverified",
      reason: "Vitest caches could not be isolated",
    });
    expect(readdirSync(live)).toEqual([]);
  }, 30_000);

  it("forwards an explicit test-script config and root to Vitest", () => {
    const p = project("vitest");
    p.write("vitest.config.mjs", `export default { test: { setupFiles: ['./missing.mjs'] } };`);
    p.write("custom.config.mjs", `export default { test: { setupFiles: ['./setup.mjs'] } };`);
    p.write("setup.mjs", `globalThis.fromCustom = 'yes';`);
    p.write(
      "custom.test.js",
      `import { test, expect } from 'vitest'; test('custom', () => expect(globalThis.fromCustom).toBe('yes'));`,
    );
    p.write(
      "package.json",
      JSON.stringify({
        type: "module",
        scripts: { test: "vitest run --config ./custom.config.mjs" },
      }),
    );
    expect(p.census("custom.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "custom", status: "passed" }],
    });
    p.write(
      "suite/vitest.config.mjs",
      `export default { test: { setupFiles: ['./suite-setup.mjs'] } };`,
    );
    p.write("suite/suite-setup.mjs", `globalThis.fromSuite = 'yes';`);
    p.write(
      "suite/rooted.test.js",
      `import { test, expect } from 'vitest'; test('rooted', () => expect(globalThis.fromSuite).toBe('yes'));`,
    );
    p.write(
      "package.json",
      JSON.stringify({ type: "module", scripts: { test: "vitest run --root suite" } }),
    );
    expect(p.census("suite/rooted.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "rooted", status: "passed" }],
    });
  }, 60_000);

  it("loads the same explicit ./ config as the Vitest CLI when config names repeat", () => {
    const p = project("vitest");
    const marker = path.join(p.root, "parent-config-loaded");
    writeFileSync(
      path.join(p.root, "packages", "vitest.config.mjs"),
      `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'yes'); export default { test: { env: { FROM: 'parent' } } };`,
    );
    p.write("vitest.config.mjs", `export default { test: { env: { FROM: 'cwd' } } };`);
    p.write("suite/vitest.config.mjs", `export default { test: { env: { FROM: 'suite' } } };`);
    p.write(
      "local.test.js",
      `import { test, expect } from 'vitest'; test('local', () => expect(process.env.FROM).toBe('cwd'));`,
    );
    p.write(
      "suite/rooted.test.js",
      `import { test, expect } from 'vitest'; test('rooted', () => expect(process.env.FROM).toBe('suite'));`,
    );
    p.write(
      "package.json",
      JSON.stringify({
        type: "module",
        scripts: { test: "vitest run --root suite --config ./vitest.config.mjs" },
      }),
    );
    expect(p.census("suite/rooted.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "rooted", status: "passed" }],
    });
    p.write(
      "package.json",
      JSON.stringify({
        type: "module",
        scripts: { test: "vitest run --config ./vitest.config.mjs" },
      }),
    );
    expect(p.census("local.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "local", status: "passed" }],
    });
    expect(existsSync(marker)).toBe(false);
  }, 60_000);

  it("refuses Vitest configs that a package import alias or extension retry could resolve", () => {
    const p = project("vitest");
    p.write("local.mjs", "export default {};");
    p.write("local.test.js", `import { test } from 'vitest'; test('local', () => {});`);
    p.write(
      "node_modules/cfg.mjs/package.json",
      JSON.stringify({ name: "cfg.mjs", type: "module", exports: "./index.js" }),
    );
    p.write("node_modules/cfg.mjs/index.js", "export default {};");
    for (const [config, reason] of [
      ["'#config'", "Vitest config package import aliases are not supported"],
      ["cfg", "Vitest package config specifiers are not supported"],
    ]) {
      p.write(
        "package.json",
        JSON.stringify({
          type: "module",
          imports: { "#config": "./local.mjs" },
          scripts: { test: `vitest run --config ${config}` },
        }),
      );
      expect(p.census("local.test.js"), config).toMatchObject({ state: "unverified", reason });
    }
  }, 60_000);

  it("refuses a Vitest config given as an installed package specifier", () => {
    const p = project("vitest");
    p.write(
      "node_modules/shared-vitest-config/package.json",
      JSON.stringify({
        name: "shared-vitest-config",
        type: "module",
        exports: { "./config": "./vitest.config.mjs" },
      }),
    );
    p.write("node_modules/shared-vitest-config/vitest.config.mjs", "export default {};");
    p.write("local.test.js", `import { test } from 'vitest'; test('local', () => {});`);
    p.write(
      "package.json",
      JSON.stringify({
        type: "module",
        scripts: { test: "vitest run --config shared-vitest-config/config" },
      }),
    );
    expect(p.census("local.test.js")).toMatchObject({
      state: "unverified",
      reason: "Vitest package config specifiers are not supported",
    });
  }, 30_000);

  it("refuses a Vitest config that names both a package and a local file", () => {
    const p = project("vitest");
    const packages = {
      tool: { ".": "./index.js" },
      "addons-config": { "./local.mjs": { "node-addons": "./index.js" } },
      "sync-config": { "./local.mjs": { "module-sync": "./index.js" } },
      "dir-config": { "./local.mjs": "./dir/" },
    };
    for (const [name, exports] of Object.entries(packages)) {
      p.write(
        `node_modules/${name}/package.json`,
        JSON.stringify({ name, type: "module", exports }),
      );
      p.write(`node_modules/${name}/index.js`, "export default {};");
      p.write(`node_modules/${name}/dir/index.js`, "export default {};");
      p.write(`${name}/local.mjs`, "export default {};");
    }
    p.write("app/local.mjs", "export default {};");
    p.write("local.test.js", `import { test } from 'vitest'; test('local', () => {});`);
    for (const config of [
      "tool/local.mjs",
      "./tool/local.mjs",
      "addons-config/local.mjs",
      "sync-config/local.mjs",
      "dir-config/local.mjs",
      "app/local.mjs",
    ]) {
      p.write(
        "package.json",
        JSON.stringify({
          name: "app",
          type: "module",
          scripts: { test: `vitest run --config ${config}` },
        }),
      );
      expect(p.census("local.test.js"), config).toMatchObject({
        state: "unverified",
        reason: "Vitest config specifier is ambiguous between a package and a local file",
      });
    }
  }, 60_000);

  it("validates the settled configuration before Vite initializes its caches", () => {
    const p = project("vitest");
    const live = mkdtempSync(path.join(tmpdir(), "sniff-live-node-modules-"));
    roots.push(live);
    symlinkSync(live, path.join(p.cwd, "node_modules", "live"), "dir");
    p.write("node_modules/tiny-cache-dep/package.json", JSON.stringify({ type: "module" }));
    p.write("node_modules/tiny-cache-dep/index.js", `export const value = 42;`);
    p.write(
      "vitest.config.mjs",
      `export default { plugins: [{ name: 'late', async configResolved(config) {
          await new Promise((done) => setTimeout(done, 200));
          config.cacheDir = config.root + '/node_modules/live/late';
        } }],
        test: { deps: { optimizer: { ssr: { enabled: true, include: ['tiny-cache-dep'] } } } } };`,
    );
    p.write(
      "late.test.js",
      `import { test, expect } from 'vitest'; import { value } from 'tiny-cache-dep'; test('late', () => expect(value).toBe(42));`,
    );
    expect(p.census("late.test.js")).toMatchObject({
      state: "unverified",
      reason: "Vitest caches could not be isolated",
    });
    expect(readdirSync(live)).toEqual([]);
  }, 30_000);

  it.skipIf(vitestMajor !== 4)(
    "fails closed on Vitest 4 when a plugin can inject projects before isolation is checked",
    () => {
      const p = project("vitest");
      const marker = path.join(p.root, "configure-vitest-ran");
      p.write(
        "vitest.config.mjs",
        `import { writeFileSync } from 'node:fs';
         export default { plugins: [{ name: 'inject', configureVitest() { writeFileSync(${JSON.stringify(marker)}, 'ran'); } }] };`,
      );
      p.write("inject.test.js", `import { test } from 'vitest'; test('inject', () => {});`);
      expect(p.census("inject.test.js")).toMatchObject({
        state: "unverified",
        reason: "Vitest caches could not be isolated",
      });
      expect(existsSync(marker)).toBe(false);
    },
    30_000,
  );

  it.skipIf(vitestMajor !== 4)(
    "refuses the native module runner on Vitest 4 before the project server starts",
    () => {
      const p = project("vitest");
      const marker = path.join(p.root, "project-server-started");
      p.write(
        "vitest.config.mjs",
        `import { writeFileSync } from 'node:fs';
         export default { plugins: [{ name: 'observe', configureServer() { writeFileSync(${JSON.stringify(marker)}, 'server'); }, buildStart() { writeFileSync(${JSON.stringify(marker)}, 'build'); } }],
           test: { experimental: { viteModuleRunner: false } } };`,
      );
      p.write("native.test.js", `import { test } from 'vitest'; test('native', () => {});`);
      expect(p.census("native.test.js")).toMatchObject({
        state: "unverified",
        reason: "Vitest caches could not be isolated",
      });
      expect(existsSync(marker)).toBe(false);
    },
    30_000,
  );

  it("does not load a Vitest configuration from a parent directory", () => {
    const p = project("vitest");
    const marker = path.join(p.root, "parent-config-loaded");
    writeFileSync(
      path.join(p.root, "vitest.config.mjs"),
      `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'yes'); export default {};`,
    );
    p.write("local.test.js", `import { test } from 'vitest'; test('local', () => {});`);
    expect(p.census("local.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "local", status: "passed" }],
    });
    expect(existsSync(marker)).toBe(false);
  }, 30_000);

  it("resolves the Vitest project configuration only once", () => {
    const p = project("vitest");
    const marker = path.join(p.root, "config-runs");
    const liveTemp = mkdtempSync(path.join(tmpdir(), "sniff-live-vite-temp-"));
    roots.push(liveTemp);
    const observed = path.join(p.root, "config-temp-entries");
    writeFileSync(path.join(liveTemp, "sentinel"), "unchanged");
    symlinkSync(liveTemp, path.join(p.cwd, "node_modules", ".vite-temp"), "dir");
    p.write(
      "vitest.config.mjs",
      `import { appendFileSync, readdirSync, writeFileSync } from 'node:fs';
       appendFileSync(${JSON.stringify(marker)}, 'x');
       writeFileSync(${JSON.stringify(observed)}, JSON.stringify(readdirSync(${JSON.stringify(liveTemp)})));
       export default {};`,
    );
    p.write("config.test.js", `import { test } from 'vitest'; test('config', () => {});`);
    expect(p.census("config.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "config", status: "passed" }],
    });
    expect(readFileSync(marker, "utf8")).toBe("x");
    expect(JSON.parse(readFileSync(observed, "utf8"))).toEqual(["sentinel"]);
  }, 30_000);

  it("loads a CommonJS Vitest configuration without writing to node_modules", () => {
    const p = project("vitest");
    p.write("package.json", JSON.stringify({ type: "commonjs" }));
    p.write("vitest.config.cjs", `module.exports = { test: { setupFiles: ['./setup.cjs'] } };`);
    p.write("setup.cjs", `globalThis.setupValue = 42;`);
    p.write(
      "config.test.js",
      `import { test, expect } from 'vitest'; test('config', () => expect(globalThis.setupValue).toBe(42));`,
    );
    expect(p.census("config.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "config", status: "passed", assertions: null }],
    });
    rmSync(path.join(p.cwd, "vitest.config.cjs"));
    p.write("vitest.config.js", `module.exports = { test: { setupFiles: ['./setup.cjs'] } };`);
    rmSync(path.join(p.cwd, "package.json"));
    expect(p.census("config.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "config", status: "passed", assertions: null }],
    });
  }, 30_000);

  it("preserves structural identities when flattened Vitest names collide", () => {
    const p = project("vitest");
    const prefix = `import { describe, expect, test } from 'vitest';`;
    p.write(
      "identity.test.js",
      `${prefix} describe('a > b', () => test('c', () => expect(1).toBe(1)));`,
    );
    const base = p.census("identity.test.js");
    p.write(
      "identity.test.js",
      `${prefix} describe('a', () => test('b > c', () => expect(1).toBe(1)));`,
    );
    const head = p.census("identity.test.js");
    expect(base).toMatchObject({
      state: "ok",
      tests: [{ name: "a > b > c", identity: JSON.stringify(["a > b", "c"]) }],
    });
    expect(head).toMatchObject({
      state: "ok",
      tests: [{ name: "a > b > c", identity: JSON.stringify(["a", "b > c"]) }],
    });
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({ rule: "test_deleted", test: "a > b > c" }),
    );
    expect(compareCensus(base, base, [])).toEqual([]);

    p.write("identity.test.js", `${prefix} describe('a > b', () => test.only('c', () => {}));`);
    const baseFocused = p.census("identity.test.js");
    p.write("identity.test.js", `${prefix} describe('a', () => test.only('b > c', () => {}));`);
    const headFocused = p.census("identity.test.js");
    expect(baseFocused.focused[0]?.name).toBe(headFocused.focused[0]?.name);
    expect(compareCensus(baseFocused, headFocused, [])).toContainEqual(
      expect.objectContaining({ rule: "test_focused", test: "a > b > c" }),
    );

    p.write(
      "identity.test.js",
      `${prefix} describe.only('a > b', () => test('c', () => {})); describe('a', () => { test.only('b', () => {}); test.only('b > c', () => {}); });`,
    );
    const focused = p.census("identity.test.js");
    expect(focused.state).toBe("ok");
    expect(focused.focused.map((item) => item.name)).toEqual(["a > b", "a > b", "a > b > c"]);
    expect(focused.focused.map((item) => item.identity)).toEqual([
      JSON.stringify(["suite", ["a > b"]]),
      JSON.stringify(["test", ["a", "b"]]),
      JSON.stringify(["test", ["a", "b > c"]]),
    ]);
  }, 30_000);

  it("reports expected failures as skipped while preserving unexpected failures", () => {
    const p = project("vitest");
    const prefix = `import { test, expect } from 'vitest';`;
    p.write("expected.test.js", `${prefix} test('adds', () => expect(1 + 1).toBe(2));`);
    const base = p.census("expected.test.js");
    p.write("expected.test.js", `${prefix} test.fails('adds', () => expect(1 + 1).toBe(3));`);
    const head = p.census("expected.test.js");
    expect(base).toMatchObject({ state: "ok", tests: [{ name: "adds", status: "passed" }] });
    expect(head).toMatchObject({
      state: "ok",
      tests: [{ name: "adds", status: "skipped", assertions: null }],
    });
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({ rule: "test_skipped", test: "adds" }),
    );
    expect(compareCensus(head, head, [])).toEqual([]);
    p.write("expected.test.js", `${prefix} test.fails('adds', () => expect(1 + 1).toBe(2));`);
    expect(p.census("expected.test.js")).toMatchObject({
      state: "failed",
      tests: [{ name: "adds", status: "failed" }],
    });
    p.write(
      "expected.test.js",
      `${prefix} test('adds', { fails: true }, () => expect(1).toBe(2));`,
    );
    expect(p.census("expected.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "adds", status: "skipped" }],
    });
    p.write(
      "expected.test.js",
      `import { test, expect, beforeEach } from 'vitest'; beforeEach(() => expect(1).toBe(2)); test.fails('adds', () => {});`,
    );
    expect(p.census("expected.test.js").state).not.toBe("ok");
  }, 30_000);

  it("fails closed when a Vitest test script cannot be preserved", () => {
    const p = project("vitest");
    p.write("script.test.js", `import { test } from 'vitest'; test('case', () => {});`);
    for (const script of [
      "vitest run && echo done",
      "vitest run script.test.js",
      "vitest run --globals",
      "TZ=UTC vitest run",
    ]) {
      p.write("package.json", JSON.stringify({ type: "module", scripts: { test: script } }));
      expect(p.census("script.test.js")).toMatchObject({
        state: "unverified",
        reason: expect.stringMatching(/^The test script /),
      });
    }
    for (const script of ["vitest", "vitest run", "vitest --run"]) {
      p.write("package.json", JSON.stringify({ type: "module", scripts: { test: script } }));
      expect(p.census("script.test.js").state).toBe("ok");
    }
  }, 30_000);

  it("ignores non-runner steps and passes the script's Vitest config through", () => {
    const p = project("vitest");
    p.write("script.test.js", `import { test } from 'vitest'; test('case', () => {});`);
    p.write("other.test.js", `import { test } from 'vitest'; test('other', () => {});`);
    p.write("suite.mjs", "export default { test: { include: ['other.test.js'] } };\n");
    p.write(
      "package.json",
      JSON.stringify({
        type: "module",
        scripts: {
          test: "vitest run --coverage --reporter=dot && npm run lint",
          lint: "tsc --noEmit",
        },
      }),
    );
    expect(p.census("script.test.js")).toMatchObject({ state: "ok", tests: [{ name: "case" }] });
    p.write(
      "package.json",
      JSON.stringify({ type: "module", scripts: { test: "vitest run -c suite.mjs" } }),
    );
    expect(p.census("script.test.js")).toMatchObject({
      state: "unverified",
      reason: "Vitest could not uniquely select every requested test file",
    });
    expect(p.census("other.test.js")).toMatchObject({ state: "ok", tests: [{ name: "other" }] });
  }, 30_000);

  it("names isolate: false as the reason a Vitest project cannot be censused", () => {
    const p = project("vitest");
    p.write("script.test.js", `import { test } from 'vitest'; test('case', () => {});`);
    p.write("vitest.config.mjs", "export default { test: { name: 'runtime', isolate: false } };\n");
    expect(p.census("script.test.js")).toMatchObject({
      state: "unverified",
      reason: expect.stringContaining('Vitest project "runtime" sets isolate: false'),
    });
  }, 30_000);

  it("includes assertions in onTestFinished callbacks", () => {
    const p = project("vitest");
    p.write(
      "finished.test.js",
      `import { test, expect, onTestFinished } from 'vitest'; test('finished', () => { onTestFinished(() => expect(1).toBe(1)); });`,
    );
    const base = p.census("finished.test.js");
    p.write("finished.test.js", `import { test } from 'vitest'; test('finished', () => {});`);
    const head = p.census("finished.test.js");
    expect(base).toMatchObject({ state: "ok", tests: [{ assertions: 1 }] });
    expect(head).toMatchObject({ state: "ok", tests: [{ assertions: 0 }] });
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", test: "finished" }),
    );
  }, 30_000);

  it("keeps unobservable built-in Vitest matcher counts nullable", () => {
    const p = project("vitest");
    for (const assertion of [
      `const spy = vi.fn(); spy('value'); expect(spy).toHaveBeenCalledWith('value');`,
      `expect('value').toMatchInlineSnapshot('"value"');`,
    ]) {
      p.write(
        "matcher.test.js",
        `import { test, expect, vi } from 'vitest'; test('matcher', () => { ${assertion} });`,
      );
      const base = p.census("matcher.test.js");
      p.write("matcher.test.js", `import { test } from 'vitest'; test('matcher', () => {});`);
      const head = p.census("matcher.test.js");
      expect(head).toMatchObject({ state: "ok", tests: [{ assertions: 0 }] });
      expect(base.state).toBe("ok");
      if (base.tests[0]?.assertions !== null) {
        expect(base.tests[0]?.assertions).toBe(1);
        expect(compareCensus(base, head, [])).toContainEqual(
          expect.objectContaining({ rule: "assertions_removed", test: "matcher" }),
        );
      } else expect(base.tests[0]?.assertions).toBeNull();
    }
  }, 30_000);

  it.skipIf(!previousVitestPackage)(
    "rejects Vitest without single-run focus evidence before executing tests",
    () => {
      const p = project("vitest");
      const installed = path.join(p.cwd, "node_modules", "vitest");
      rmSync(installed, { force: true });
      symlinkSync(previousVitestPackage as string, installed, "dir");
      p.write(
        "focused.test.js",
        `import { test } from 'vitest'; import { writeFileSync } from 'node:fs';
         test.only('focused', () => writeFileSync('executed', 'yes'));`,
      );
      expect(p.census("focused.test.js")).toMatchObject({
        state: "unverified",
        reason: "Unsupported Vitest major version; Vitest 4 or 5 is required",
      });
      expect(existsSync(path.join(p.cwd, "executed"))).toBe(false);
    },
    30_000,
  );

  it("preserves setup and selects only exact files while recording statuses and counts", () => {
    const p = project("vitest");
    p.write("vitest.config.mjs", `export default { test: { setupFiles: ['./setup.mjs'] } };`);
    p.write("setup.mjs", `globalThis.fromSetup = 'yes';`);
    p.write(
      "chosen.test.js",
      `
      import { test, expect, describe } from 'vitest';
      test('zero', () => {});
      describe('nested', () => {
        test('two', () => { expect(globalThis.fromSetup).toBe('yes'); expect(2).toBe(2); });
        test.skip('skipped', () => {});
        test.todo('todo');
      });
    `,
    );
    p.write(
      "chosen.test.js.extra.test.js",
      `
      import { writeFileSync } from 'node:fs';
      import { test } from 'vitest';
      test('unrelated', () => writeFileSync(${JSON.stringify(path.join(p.cwd, "wrong"))}, 'bad'));
    `,
    );
    const result = p.census("chosen.test.js");
    expect(result).toMatchObject({ state: "ok", focused: [], reason: null });
    expect(
      result.tests.map(({ name, status, assertions }) => ({ name, status, assertions })),
    ).toEqual([
      { name: "zero", status: "passed", assertions: null },
      { name: "nested > two", status: "passed", assertions: null },
      { name: "nested > skipped", status: "skipped", assertions: null },
      { name: "nested > todo", status: "todo", assertions: null },
    ]);
    expect(result.tests.every((test) => test.file === "packages/app/chosen.test.js")).toBe(true);
    expect(existsSync(path.join(p.cwd, "wrong"))).toBe(false);
  }, 30_000);

  it("observes a lone focused test and a focused suite", () => {
    const p = project("vitest");
    p.write(
      "one.test.js",
      `import { test, expect } from 'vitest'; test.only('one', () => expect(1).toBe(1));`,
    );
    expect(p.census("one.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "one", status: "passed", assertions: 1 }],
      focused: [{ file: "packages/app/one.test.js", name: "one" }],
    });
    p.write(
      "suite.test.js",
      `import { test, describe } from 'vitest'; describe.only('group', () => test('inside', () => {}));`,
    );
    expect(p.census("suite.test.js")).toMatchObject({ state: "ok", focused: [{ name: "group" }] });
  }, 30_000);

  it("counts context-bound concurrent assertions and marks shared expect unobservable", () => {
    const p = project("vitest");
    p.write(
      "concurrent.test.js",
      `
      import { test, expect } from 'vitest';
      test('serial', () => { expect(1).toBe(1); });
      test.concurrent('a', async ({ expect }) => { await new Promise(r => setTimeout(r, 10)); expect(1).toBe(1); expect(2).toBe(2); });
      test.concurrent('b', async ({ expect }) => { expect(3).toBe(3); });
    `,
    );
    const result = p.census("concurrent.test.js");
    expect(result.state).toBe("ok");
    expect(Object.fromEntries(result.tests.map((test) => [test.name, test.assertions]))).toEqual({
      serial: 1,
      a: 2,
      b: 1,
    });
    p.write(
      "unsafe.test.js",
      `
      import { test, expect } from 'vitest';
      test.concurrent('unsafe', async ({ expect: local }) => { local(1).toBe(1); expect(2).toBe(2); });
    `,
    );
    expect(p.census("unsafe.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "unsafe", status: "passed", assertions: null }],
    });
  }, 30_000);

  it("distinguishes a test failure from a hook or collection failure", () => {
    const p = project("vitest");
    p.write(
      "fail.test.js",
      `import { test, expect } from 'vitest'; test('red', () => expect(1).toBe(2));`,
    );
    expect(p.census("fail.test.js")).toMatchObject({
      state: "failed",
      tests: [{ name: "red", status: "failed" }],
    });
    p.write(
      "hook.test.js",
      `import { test, beforeEach } from 'vitest'; beforeEach(() => { throw Error('setup'); }); test('x', () => {});`,
    );
    expect(p.census("hook.test.js").state).toBe("unverified");
    p.write("broken.test.js", `import { test } from 'vitest'; this is invalid syntax`);
    expect(p.census("broken.test.js").state).toBe("unverified");
    expect(p.census("missing.test.js").state).toBe("unverified");
  }, 30_000);

  it("reports Vitest test-hook assertion failures with the test identity", () => {
    const p = project("vitest");
    for (const hook of ["beforeEach", "afterEach"]) {
      p.write(
        `${hook}.test.js`,
        `import { test, expect, ${hook} } from 'vitest'; ${hook}(() => expect(1).not.toBe(1)); test('affected', () => {});`,
      );
      expect(p.census(`${hook}.test.js`)).toMatchObject({
        state: "failed",
        tests: [{ name: "affected", status: "failed", assertions: null }],
      });
    }
    p.write(
      "mixed.test.js",
      `import { test, expect, beforeEach, afterEach } from 'vitest'; beforeEach(() => expect(1).toBe(2)); afterEach(() => { throw Error('missing setup'); }); test('mixed', () => {});`,
    );
    expect(p.census("mixed.test.js").state).toBe("unverified");
  }, 30_000);

  it("reports Vitest suite-hook assertion failures without inventing failed tests", () => {
    const p = project("vitest");
    for (const hook of ["beforeAll", "afterAll"]) {
      p.write(
        `${hook}.test.js`,
        `import { test, expect, ${hook} } from 'vitest'; ${hook}(() => expect(1).toBe(2)); test('one', () => {}); test('two', () => {});`,
      );
      const result = p.census(`${hook}.test.js`);
      expect(result.state).toBe("failed");
      expect(result.tests.map((test) => test.name)).toEqual(["one", "two"]);
      expect(result.tests.some((test) => test.status === "failed")).toBe(false);
    }
    p.write(
      "setup.test.js",
      `import { test, beforeAll } from 'vitest'; beforeAll(() => { throw Error('missing setup'); }); test('one', () => {});`,
    );
    expect(p.census("setup.test.js").state).toBe("unverified");
  }, 30_000);

  it("rejects filtered configuration and invalid repository paths", () => {
    const p = project("vitest");
    p.write("vitest.config.mjs", `export default { test: { testNamePattern: 'one' } };`);
    p.write("a.test.js", `import { test } from 'vitest'; test('one', () => {});`);
    expect(p.census("a.test.js").state).toBe("unverified");
    expect(
      runJsCensus({ root: p.root, cwd: p.cwd, files: ["../outside.test.js"], runner: "vitest" })
        .state,
    ).toBe("unverified");
  }, 30_000);

  it("observes an existing file with no remaining tests", () => {
    const p = project("vitest");
    p.write("empty.test.js", `export const nothing = true;`);
    expect(p.census("empty.test.js")).toEqual({
      state: "ok",
      tests: [],
      focused: [],
      reason: null,
    });
  }, 30_000);

  it("preserves a custom test environment", () => {
    const p = project("vitest");
    p.write("vitest.config.mjs", `export default { test: { environment: './env.mjs' } };`);
    p.write(
      "env.mjs",
      `export default { name: 'custom', viteEnvironment: 'ssr', setup() { globalThis.customEnv = 7; return { teardown() { delete globalThis.customEnv; } }; } };`,
    );
    p.write(
      "env.test.js",
      `import { test, expect } from 'vitest'; test('custom', () => expect(globalThis.customEnv).toBe(7));`,
    );
    expect(p.census("env.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "custom", assertions: null }],
    });
  }, 30_000);

  it("retains focus and status with aliased native assertions from helpers", () => {
    const p = project("vitest");
    p.write("helper.mjs", `import { equal as check } from 'node:assert/strict'; export { check };`);
    p.write(
      "native.test.js",
      `import { test } from 'vitest'; import { check } from './helper.mjs'; test.only('native', () => check(1, 1));`,
    );
    expect(p.census("native.test.js")).toMatchObject({
      state: "ok",
      focused: [{ name: "native" }],
      tests: [{ name: "native", status: "passed", assertions: null }],
    });
  }, 30_000);

  it("marks only the affected Vitest file unobservable", () => {
    const p = project("vitest");
    p.write(
      "mixed.test.js",
      `import { test, expect } from 'vitest'; test('expect', () => expect(1).toBe(1)); test('native', async () => { const { equal } = await import('node:assert/strict'); equal(1, 1); });`,
    );
    p.write(
      "clean.test.js",
      `import { test, expect } from 'vitest'; test('clean', () => expect(1).toBe(1));`,
    );
    const result = p.census("mixed.test.js", "clean.test.js");
    expect(result.state).toBe("ok");
    expect(
      result.tests
        .filter((test) => test.file.endsWith("mixed.test.js"))
        .map((test) => test.assertions),
    ).toEqual([null, null]);
    expect(result.tests.find((test) => test.name === "clean")?.assertions).toBe(1);
  }, 30_000);

  it.skipIf(!powerAssertPackage)(
    "marks real power-assert calls unobservable",
    () => {
      const p = project("vitest");
      symlinkSync(
        powerAssertPackage as string,
        path.join(p.cwd, "node_modules", "power-assert"),
        "dir",
      );
      p.write(
        "power.test.js",
        `import { test } from 'vitest'; import assert from 'power-assert'; test('power', () => assert.equal(1, 1));`,
      );
      expect(p.census("power.test.js")).toMatchObject({
        state: "ok",
        tests: [{ name: "power", assertions: null }],
      });
    },
    30_000,
  );

  it.skipIf(!chaiPackage)(
    "marks external Chai assertions unobservable",
    () => {
      const p = project("vitest");
      symlinkSync(chaiPackage as string, path.join(p.cwd, "node_modules", "chai"), "dir");
      p.write(
        "chai.test.js",
        `import { test } from 'vitest'; import { assert, should } from 'chai'; should();
         test('assert', () => assert.equal(1, 1)); test('should', () => (1).should.equal(1));`,
      );
      for (const config of [
        "export default {};",
        "export default { test: { server: { deps: { inline: ['chai'] } } } };",
        "export default { ssr: { noExternal: ['chai'] } };",
        "export default { test: { deps: { optimizer: { ssr: { enabled: true, include: ['chai'] } } } } };",
      ]) {
        p.write("vitest.config.mjs", config);
        expect(p.census("chai.test.js")).toMatchObject({
          state: "ok",
          tests: [
            { name: "assert", assertions: null },
            { name: "should", assertions: null },
          ],
        });
      }
    },
    30_000,
  );

  it("does not count bare aliased expectations or direct Chai assertions", () => {
    const p = project("vitest");
    p.write(
      "helper.mjs",
      `import { expect as check } from 'vitest'; export const run = () => check(1);`,
    );
    p.write(
      "bare.test.js",
      `import { test } from 'vitest'; import { run } from './helper.mjs'; test('bare', () => run());`,
    );
    expect(p.census("bare.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "bare", status: "passed", assertions: 0 }],
    });
    p.write(
      "mixed-bare.test.js",
      `import { test, expect } from 'vitest'; import { run } from './helper.mjs'; test('mixed', () => { run(); expect(2).toBe(2); });`,
    );
    expect(p.census("mixed-bare.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "mixed", status: "passed", assertions: 1 }],
    });
    p.write(
      "chai.test.js",
      `import { test, assert } from 'vitest'; test('chai', () => assert.equal(1, 1));`,
    );
    expect(p.census("chai.test.js")).toMatchObject({ state: "ok", tests: [{ assertions: null }] });
    p.write(
      "callable.test.js",
      `import { test, assert } from 'vitest'; test('chai', () => assert(true));`,
    );
    expect(p.census("callable.test.js")).toMatchObject({
      state: "ok",
      tests: [{ assertions: null }],
    });
    p.write(
      "should.test.js",
      `import { test, should } from 'vitest'; should(); test('chai', () => { (1).should.equal(1); });`,
    );
    expect(p.census("should.test.js")).toMatchObject({
      state: "ok",
      tests: [{ assertions: null }],
    });
  }, 30_000);

  it("masks a sibling assertion loss when another test uses Chai", () => {
    const p = project("vitest");
    const source = `import { test, expect, assert } from 'vitest';
      test('sibling', () => { expect(1).toBe(1); expect(2).toBe(2); });
      test('chai', () => assert.equal(1, 1));`;
    p.write("sibling.test.js", source);
    const base = p.census("sibling.test.js");
    p.write("sibling.test.js", source.replace(" expect(2).toBe(2);", ""));
    const head = p.census("sibling.test.js");
    expect(base).toMatchObject({
      state: "ok",
      tests: [{ assertions: null }, { assertions: null }],
    });
    expect(head).toMatchObject({
      state: "ok",
      tests: [{ assertions: null }, { assertions: null }],
    });
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error", test: "sibling" }),
    );
  }, 30_000);

  it("observes completed Chai property and asynchronous promise matchers", () => {
    const p = project("vitest");
    p.write(
      "matchers.test.js",
      `import { test, expect } from 'vitest';
       test('property', () => { expect(true).to.be.true; expect('ok').to.be.ok; });
       test('resolves', async () => { await expect(Promise.resolve(2)).resolves.toBe(2); });`,
    );
    expect(p.census("matchers.test.js")).toMatchObject({
      state: "ok",
      tests: [
        { name: "property", assertions: 2 },
        { name: "resolves", assertions: 1 },
      ],
    });
  }, 30_000);

  it("retains test outcomes when custom matcher counting is unsupported", () => {
    const p = project("vitest");
    p.write(
      "custom.test.js",
      `import { test, expect } from 'vitest'; expect.extend({ fine() { return { pass: true, message: () => '' }; } }); test('custom', () => expect(1).fine());`,
    );
    expect(p.census("custom.test.js")).toMatchObject({
      state: "ok",
      tests: [{ name: "custom", assertions: null }],
    });
  }, 30_000);

  it.skipIf(typeof nodeModule.registerHooks === "function")(
    "marks counts unknown when Node cannot observe native assertion imports",
    () => {
      const p = project("vitest");
      p.write("simple.test.js", `import { test } from 'vitest'; test('simple', () => {});`);
      expect(p.census("simple.test.js")).toMatchObject({
        state: "ok",
        tests: [{ assertions: null }],
      });
    },
    30_000,
  );
});

describe.skipIf(!jestPackage)("Jest runtime census", () => {
  it("isolates configured Jest caches from mirrored node_modules", () => {
    const p = project("jest");
    const live = mkdtempSync(path.join(tmpdir(), "sniff-live-node-modules-"));
    roots.push(live);
    writeFileSync(path.join(live, "sentinel"), "unchanged");
    symlinkSync(live, path.join(p.cwd, "node_modules", "live"), "dir");
    p.write(
      "package.json",
      JSON.stringify({
        type: "commonjs",
        jest: {
          cacheDirectory: "<rootDir>/node_modules/live/jest",
          setupFilesAfterEnv: ["<rootDir>/setup.cjs"],
        },
      }),
    );
    p.write("setup.cjs", `globalThis.setupValue = 42;`);
    p.write("cache.test.cjs", `test('cache', () => expect(globalThis.setupValue).toBe(42));`);
    expect(p.census("cache.test.cjs")).toMatchObject({
      state: "ok",
      tests: [{ name: "cache", status: "passed", assertions: null }],
    });
    expect(readdirSync(live)).toEqual(["sentinel"]);
    expect(readFileSync(path.join(live, "sentinel"), "utf8")).toBe("unchanged");
  }, 30_000);

  it("reports expected failures as skipped while preserving unexpected failures", () => {
    const p = project("jest");
    p.write("expected.test.cjs", `test('adds', () => expect(1 + 1).toBe(2));`);
    const base = p.census("expected.test.cjs");
    p.write("expected.test.cjs", `test.failing('adds', () => expect(1 + 1).toBe(3));`);
    const head = p.census("expected.test.cjs");
    expect(base).toMatchObject({ state: "ok", tests: [{ name: "adds", status: "passed" }] });
    expect(head).toMatchObject({
      state: "ok",
      tests: [{ name: "adds", status: "skipped", assertions: null }],
    });
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({ rule: "test_skipped", test: "adds" }),
    );
    expect(compareCensus(head, head, [])).toEqual([]);
    p.write("expected.test.cjs", `test.failing('adds', () => expect(1 + 1).toBe(2));`);
    expect(p.census("expected.test.cjs")).toMatchObject({
      state: "failed",
      tests: [{ name: "adds", status: "failed" }],
    });
    p.write(
      "expected.test.cjs",
      `test('same', () => expect(1).toBe(1)); test.failing('same', () => expect(1).toBe(2));`,
    );
    expect(p.census("expected.test.cjs")).toMatchObject({
      state: "ok",
      tests: [
        { name: "same", status: "passed" },
        { name: "same", status: "skipped" },
      ],
    });
    p.write(
      "expected.test.cjs",
      `beforeEach(() => expect(1).toBe(2)); test.failing('adds', () => {});`,
    );
    expect(p.census("expected.test.cjs")).toMatchObject({
      state: "failed",
      tests: [{ name: "adds", status: "failed" }],
    });
  }, 30_000);

  it("fails closed when a Jest test script cannot be preserved", () => {
    const p = project("jest");
    p.write("script.test.cjs", `test('case', () => {});`);
    for (const script of [
      "jest && echo done",
      "jest script",
      "jest -t case",
      "jest --config missing.cjs",
      "npm run lint && jest --maxWorkers=2",
    ]) {
      p.write(
        "package.json",
        JSON.stringify({ type: "commonjs", scripts: { test: script, lint: "eslint ." } }),
      );
      expect(p.census("script.test.cjs").state).toBe("unverified");
    }
    for (const script of [
      "jest",
      "jest --runInBand",
      "jest --coverage --ci --verbose",
      "jest --maxWorkers=2 && npm run lint",
    ]) {
      p.write(
        "package.json",
        JSON.stringify({ type: "commonjs", scripts: { test: script, lint: "eslint ." } }),
      );
      expect(p.census("script.test.cjs").state).toBe("ok");
    }
  }, 30_000);

  it("refuses a Jest run reached through a nested npm script", () => {
    const p = project("jest");
    p.write(
      "profile.test.cjs",
      "(process.env.npm_lifecycle_event === 'unit' ? test : test.skip)('unit profile', () => {});",
    );
    p.write(
      "package.json",
      JSON.stringify({ type: "commonjs", scripts: { test: "npm run unit", unit: "jest" } }),
    );
    expect(p.census("profile.test.cjs")).toMatchObject({
      state: "unverified",
      reason: expect.stringContaining("whose native launch environment Sniff does not establish"),
    });
  }, 30_000);

  it("passes the script's Jest config through to the census", () => {
    const p = project("jest");
    p.write(
      "script.test.cjs",
      `test('case', () => { if (!globalThis.fromSuite) throw new Error('suite config was not used'); });`,
    );
    p.write("setup.cjs", "globalThis.fromSuite = true;\n");
    p.write(
      "suite.cjs",
      "module.exports = { testMatch: ['**/*.test.cjs'], setupFiles: ['<rootDir>/setup.cjs'] };\n",
    );
    p.write("package.json", JSON.stringify({ type: "commonjs", scripts: { test: "jest" } }));
    expect(p.census("script.test.cjs").state).toBe("failed");
    p.write(
      "package.json",
      JSON.stringify({ type: "commonjs", scripts: { test: "jest --config ./suite.cjs" } }),
    );
    expect(p.census("script.test.cjs")).toMatchObject({ state: "ok", tests: [{ name: "case" }] });
  }, 30_000);

  it("does not attribute a shared beforeAll assertion to a test", () => {
    const p = project("jest");
    const prefix = `beforeAll(() => expect(1).toBe(1));`;
    const before = `${prefix} test('stable', () => expect(1).toBe(1));`;
    const after = `${prefix} test('new', () => expect(1).toBe(1)); test('stable', () => expect(1).toBe(1));`;
    p.write("shared.test.cjs", before);
    const base = p.census("shared.test.cjs");
    p.write("shared.test.cjs", after);
    const head = p.census("shared.test.cjs");
    expect(base).toMatchObject({ state: "ok", tests: [{ name: "stable", assertions: 2 }] });
    expect(head.tests.find((test) => test.name === "new")?.assertions).toBe(2);
    expect(head.tests.find((test) => test.name === "stable")?.assertions).toBe(1);
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "warning",
        test: "stable",
      }),
    );
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );

    const repo = createRepo();
    roots.push(repo.dir);
    repo.write(".gitignore", "node_modules/\n");
    repo.write(
      "package.json",
      JSON.stringify({
        type: "commonjs",
        scripts: { test: "jest" },
        devDependencies: { jest: "*" },
        jest: { testMatch: ["**/*.test.cjs"] },
      }),
    );
    repo.write("shared.test.cjs", before);
    const baseRevision = repo.commit("base");
    mkdirSync(path.join(repo.dir, "node_modules"));
    symlinkSync(jestPackage as string, path.join(repo.dir, "node_modules", "jest"), "dir");
    repo.write("shared.test.cjs", after);
    for (const mode of ["working", "fixed"] as const) {
      const headRevision = mode === "fixed" ? repo.commit("head") : undefined;
      const verdict = runCheck({
        cwd: repo.dir,
        base: baseRevision,
        head: headRevision,
        mutation: false,
      });
      expect(verdict, `${mode}: ${JSON.stringify(verdict)}`).toMatchObject({
        status: "pass",
        error: null,
        census: { base: { state: "ok" }, head: { state: "ok" } },
      });
      expect(verdict.census?.base.tests.map(({ name, assertions }) => [name, assertions])).toEqual([
        ["stable", 2],
      ]);
      expect(verdict.census?.head.tests.map(({ name, assertions }) => [name, assertions])).toEqual([
        ["new", 2],
        ["stable", 1],
      ]);
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "warning",
          test: "stable",
          detail: expect.stringContaining("Static assertion loss could not be verified"),
        }),
      );
      expect(verdict.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
      );
    }
  }, 120_000);

  it("preserves Jest structural identities for tests and focused nodes", () => {
    const p = project("jest");
    p.write(
      "identity.test.cjs",
      `describe.only('a b', () => test('c', () => {})); describe('a', () => { test.only('b', () => {}); test.only('b c', () => {}); });`,
    );
    const result = p.census("identity.test.cjs");
    expect(result.state).toBe("ok");
    expect(result.tests.map((test) => test.name)).toEqual(["a b c", "a b", "a b c"]);
    expect(result.tests.map((test) => test.identity)).toEqual([
      JSON.stringify(["a b", "c"]),
      JSON.stringify(["a", "b"]),
      JSON.stringify(["a", "b c"]),
    ]);
    expect(result.focused.map((focus) => focus.name)).toEqual(["a b", "a b", "a b c"]);
    expect(result.focused.map((focus) => focus.identity)).toEqual([
      JSON.stringify(["suite", ["a b"]]),
      JSON.stringify(["test", ["a", "b"]]),
      JSON.stringify(["test", ["a", "b c"]]),
    ]);
  }, 30_000);

  it.skipIf(!preCounterJestPackage)(
    "leaves assertions unknown when Circus does not implement counters",
    () => {
      const p = project("jest");
      const installed = path.join(p.cwd, "node_modules", "jest");
      rmSync(installed, { force: true });
      symlinkSync(preCounterJestPackage as string, installed, "dir");
      p.write(
        "package.json",
        JSON.stringify({ type: "commonjs", jest: { testMatch: ["**/*.test.cjs"] } }),
      );
      p.write("count.test.cjs", `test('one', () => expect(1).toBe(1));`);
      expect(p.census("count.test.cjs")).toMatchObject({
        state: "ok",
        tests: [{ name: "one", status: "passed", assertions: null }],
        focused: [],
      });
    },
    30_000,
  );

  it("preserves the setup and custom environment handler with exact path selection", () => {
    const p = project("jest");
    p.write(
      "package.json",
      JSON.stringify({
        type: "commonjs",
        jest: { testEnvironment: "./environment.cjs", setupFilesAfterEnv: ["<rootDir>/setup.cjs"] },
      }),
    );
    p.write(
      "environment.cjs",
      `
      const Base = require(${JSON.stringify(path.join(jestPackage ?? "", "../jest-environment-node"))}).TestEnvironment;
      module.exports = class extends Base {
        constructor(config, context) { super(config, context); this.handleTestEvent = (event) => { if (event.name === 'test_start') this.global.handlerRan = true; }; }
      };
    `,
    );
    p.write("setup.cjs", `globalThis.setupRan = true;`);
    p.write(
      "chosen.test.cjs",
      `
      test('two', () => { expect(setupRan).toBe(true); expect(handlerRan).toBe(true); });
      test.skip('skipped', () => {});
      test.todo('todo');
    `,
    );
    p.write(
      "chosen.test.cjs.extra.test.cjs",
      `test('unrelated', () => require('fs').writeFileSync(${JSON.stringify(path.join(p.cwd, "wrong"))}, 'bad'));`,
    );
    const result = p.census("chosen.test.cjs");
    expect(result).toMatchObject({ state: "ok", focused: [] });
    expect(
      result.tests.map(({ name, status, assertions }) => ({ name, status, assertions })),
    ).toEqual([
      { name: "two", status: "passed", assertions: null },
      { name: "skipped", status: "skipped", assertions: null },
      { name: "todo", status: "todo", assertions: null },
    ]);
    expect(result.tests.every((test) => test.file === "packages/app/chosen.test.cjs")).toBe(true);
    expect(existsSync(path.join(p.cwd, "wrong"))).toBe(false);
  }, 30_000);

  it("detects lone focused tests and focused suites from Circus", () => {
    const p = project("jest");
    p.write("one.test.cjs", `test.only('alone', () => expect(1).toBe(1));`);
    expect(p.census("one.test.cjs")).toMatchObject({
      state: "ok",
      tests: [{ assertions: 1 }],
      focused: [{ name: "alone" }],
    });
    p.write(
      "suite.test.cjs",
      `describe.only('group', () => test('inside', () => {})); test('outside', () => {});`,
    );
    expect(p.census("suite.test.cjs")).toMatchObject({ state: "ok", focused: [{ name: "group" }] });
  }, 30_000);

  it("keeps concurrent statuses and rejects unobserved per-file environments", () => {
    const p = project("jest");
    p.write("concurrent.test.cjs", `test.concurrent('one', async () => expect(1).toBe(1));`);
    expect(p.census("concurrent.test.cjs")).toMatchObject({
      state: "ok",
      tests: [{ assertions: null }],
    });
    p.write(
      "docblock.test.cjs",
      `/** @jest-environment node */\ntest('one', () => expect(1).toBe(1));`,
    );
    expect(p.census("docblock.test.cjs")).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(
        /^Jest ran (?:.*\/)?docblock\.test\.cjs in another test environment, such as one selected with @jest-environment/,
      ),
    });
  }, 30_000);

  it("reports why a Jest test file could not run", () => {
    const p = project("jest");
    p.write("broken.test.cjs", "require('./missing-module');\ntest('one', () => {});\n");
    expect(p.census("broken.test.cjs")).toMatchObject({
      state: "unverified",
      reason: expect.stringMatching(
        /^Jest could not load (?:.*\/)?broken\.test\.cjs; see the local Sniff output/,
      ),
    });
    expect(p.census("broken.test.cjs").reason).not.toContain("missing-module");
  }, 30_000);

  it.each(["skip", "todo"])(
    "does not attribute a later suite-level native assertion to a %s test",
    (mode) => {
      const p = project("jest");
      const skipped = mode === "skip" ? "test.skip('ignored', () => {});" : "test.todo('ignored');";
      const source = `${skipped}
        describe('suite', () => {
          beforeAll(() => { const name = ['node:', 'assert/strict'].join(''); module.require(name).equal(1, 1); });
          test('inside', () => expect(1).toBe(1));
        });
        test('outside', () => expect(1).toBe(1));`;
      p.write("skipped.test.cjs", source);
      expect(p.census("skipped.test.cjs")).toMatchObject({
        state: "ok",
        tests: [
          { name: "ignored", assertions: null },
          { name: "suite inside", assertions: null },
          { name: "outside", assertions: null },
        ],
      });
      p.write("skipped.test.cjs", source.replace("module.require(name).equal(1, 1)", "void name"));
      expect(p.census("skipped.test.cjs").tests.at(-1)?.assertions).toBe(1);
    },
    30_000,
  );

  it("distinguishes test failures from hook and collection failures", () => {
    const p = project("jest");
    p.write("fail.test.cjs", `test('red', () => expect(1).toBe(2));`);
    expect(p.census("fail.test.cjs")).toMatchObject({
      state: "failed",
      tests: [{ name: "red", status: "failed" }],
    });
    p.write("hook.test.cjs", `beforeEach(() => { throw Error('setup'); }); test('x', () => {});`);
    expect(p.census("hook.test.cjs").state).toBe("unverified");
    p.write("broken.test.cjs", `this is invalid syntax`);
    expect(p.census("broken.test.cjs").state).toBe("unverified");
  }, 30_000);

  it("reports Jest test-hook assertion failures with the test identity", () => {
    const p = project("jest");
    for (const hook of ["beforeEach", "afterEach"]) {
      p.write(
        `${hook}.test.cjs`,
        `${hook}(() => expect(1).not.toBe(1)); describe('suite', () => test('affected', () => {}));`,
      );
      expect(p.census(`${hook}.test.cjs`)).toMatchObject({
        state: "failed",
        tests: [{ name: "suite affected", status: "failed", assertions: null }],
      });
    }
    p.write(
      "mixed.test.cjs",
      `beforeEach(() => expect(1).toBe(2)); afterEach(() => { throw Error('missing setup'); }); test('mixed', () => {});`,
    );
    expect(p.census("mixed.test.cjs").state).toBe("unverified");
  }, 30_000);

  it("reports Jest suite-hook assertion failures without inventing failed tests", () => {
    const p = project("jest");
    p.write(
      "beforeAll.test.cjs",
      `beforeAll(() => expect(1).toBe(2)); test('one', () => {}); test('two', () => {});`,
    );
    expect(p.census("beforeAll.test.cjs")).toMatchObject({
      state: "failed",
      tests: [
        { name: "one", status: "failed" },
        { name: "two", status: "failed" },
      ],
    });
    p.write(
      "afterAll.test.cjs",
      `afterAll(() => expect(1).not.toBe(1)); test('one', () => {}); test('two', () => {});`,
    );
    expect(p.census("afterAll.test.cjs")).toMatchObject({
      state: "failed",
      tests: [
        { name: "one", status: "passed" },
        { name: "two", status: "passed" },
      ],
    });
    p.write(
      "setup.test.cjs",
      `beforeAll(() => { throw Error('missing setup'); }); test('one', () => {});`,
    );
    expect(p.census("setup.test.cjs").state).toBe("unverified");
  }, 30_000);

  it("observes an existing file with no remaining tests", () => {
    const p = project("jest");
    p.write("empty.test.cjs", `const nothing = true;`);
    expect(p.census("empty.test.cjs")).toEqual({
      state: "ok",
      tests: [],
      focused: [],
      reason: null,
    });
  }, 30_000);

  it("retains focused tests with aliased native assertions from helpers", () => {
    const p = project("jest");
    p.write(
      "helper.cjs",
      `const { equal: check } = require('node:assert/strict'); module.exports = { check };`,
    );
    p.write(
      "native.test.cjs",
      `const { check } = require('./helper.cjs'); test.only('native', () => check(1, 1));`,
    );
    expect(p.census("native.test.cjs")).toMatchObject({
      state: "ok",
      focused: [{ name: "native" }],
      tests: [{ name: "native", assertions: null }],
    });
  }, 30_000);

  it("detects native assertions loaded by earlier Jest setupFiles", () => {
    const p = project("jest");
    p.write(
      "package.json",
      JSON.stringify({ type: "commonjs", jest: { setupFiles: ["<rootDir>/setup.cjs"] } }),
    );
    p.write("setup.cjs", `globalThis.check = require('node:assert/strict').equal;`);
    p.write("native.test.cjs", `test('native', () => globalThis.check(1, 1));`);
    expect(p.census("native.test.cjs")).toMatchObject({
      state: "ok",
      tests: [{ assertions: null }],
    });
  }, 30_000);

  it("detects native assertions loaded by a custom Jest environment", () => {
    const p = project("jest");
    p.write(
      "package.json",
      JSON.stringify({ type: "commonjs", jest: { testEnvironment: "./environment.cjs" } }),
    );
    p.write(
      "environment.cjs",
      `const check = require('node:assert/strict').equal;
       const Base = require(${JSON.stringify(path.join(jestPackage ?? "", "../jest-environment-node"))}).TestEnvironment;
       module.exports = class extends Base { constructor(config, context) { super(config, context); this.global.check = check; } };`,
    );
    p.write("native.test.cjs", `test('native', () => globalThis.check(1, 1));`);
    expect(p.census("native.test.cjs")).toMatchObject({
      state: "ok",
      tests: [{ assertions: null }],
    });
  }, 30_000);

  it.skipIf(!powerAssertPackage)(
    "marks real power-assert calls unobservable",
    () => {
      const p = project("jest");
      symlinkSync(
        powerAssertPackage as string,
        path.join(p.cwd, "node_modules", "power-assert"),
        "dir",
      );
      p.write(
        "power.test.cjs",
        `const assert = require('power-assert'); test('power', () => assert.equal(1, 1));`,
      );
      expect(p.census("power.test.cjs")).toMatchObject({
        state: "ok",
        tests: [{ name: "power", assertions: null }],
      });
    },
    30_000,
  );

  it.skipIf(!chaiPackage)(
    "marks real Jest Chai assertions unobservable",
    () => {
      const p = project("jest");
      symlinkSync(chaiPackage as string, path.join(p.cwd, "node_modules", "chai"), "dir");
      p.write(
        "chai.test.cjs",
        `const { assert } = require('chai'); test('chai', () => assert.equal(1, 1));`,
      );
      expect(p.census("chai.test.cjs")).toMatchObject({
        state: "ok",
        tests: [{ name: "chai", assertions: null }],
      });
      p.write("clean.test.cjs", `test('clean', () => expect(1).toBe(1));`);
      const multiple = p.census("chai.test.cjs", "clean.test.cjs");
      expect(multiple.state).toBe("ok");
      expect(multiple.tests.find((test) => test.name === "chai")?.assertions).toBeNull();
      expect(multiple.tests.find((test) => test.name === "clean")?.assertions).toBe(1);
      p.write(
        "package.json",
        JSON.stringify({
          type: "commonjs",
          jest: {
            moduleNameMapper: { "^aliased-assert$": "<rootDir>/node_modules/chai/index.js" },
          },
        }),
      );
      p.write(
        "alias.test.cjs",
        `const { assert } = require('aliased-assert'); test('alias', () => assert.equal(1, 1));`,
      );
      expect(p.census("alias.test.cjs")).toMatchObject({
        state: "ok",
        tests: [{ name: "alias", assertions: null }],
      });
    },
    30_000,
  );

  it("preserves custom Jest resolvers and conservatively omits counts", () => {
    const p = project("jest");
    p.write(
      "package.json",
      JSON.stringify({ type: "commonjs", jest: { resolver: "<rootDir>/resolver.cjs" } }),
    );
    p.write(
      "resolver.cjs",
      `module.exports = (request, options) => options.defaultResolver(request, options);`,
    );
    p.write("resolved.test.cjs", `test('resolved', () => expect(1).toBe(1));`);
    expect(p.census("resolved.test.cjs")).toMatchObject({
      state: "ok",
      tests: [{ name: "resolved", assertions: null }],
    });
  }, 30_000);

  it.skipIf(typeof nodeModule.registerHooks === "function")(
    "marks counts unknown when Node cannot observe native assertion imports",
    () => {
      const p = project("jest");
      p.write("simple.test.cjs", `test('simple', () => {});`);
      expect(p.census("simple.test.cjs")).toMatchObject({
        state: "ok",
        tests: [{ assertions: null }],
      });
    },
    30_000,
  );
});
