import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import { runJsCensus } from "../src/census/js.js";
import { runCheck } from "../src/check.js";
import type { AssertionLossProof } from "../src/weakening/assertion-loss.js";
import { createRepo, type Repo } from "./helpers/repo.js";

type Runner = "vitest" | "jest";
type Mode = "working" | "fixed";

const require = createRequire(import.meta.url);
const packages: Record<Runner, string | undefined> = {
  vitest: process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json")),
  jest: process.env.SNIFF_TEST_JEST,
};
const libraries = {
  chai: process.env.SNIFF_TEST_CHAI,
  "power-assert": process.env.SNIFF_TEST_POWER_ASSERT,
};
const roots: string[] = [];
const repos: Repo[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  for (const repo of repos.splice(0)) repo.cleanup();
});

function project(runner: Runner) {
  const root = mkdtempSync(path.join(tmpdir(), "sniff-attribution-"));
  roots.push(root);
  mkdirSync(path.join(root, "node_modules"));
  symlinkSync(packages[runner] as string, path.join(root, "node_modules", runner), "dir");
  for (const [name, directory] of Object.entries(libraries)) {
    if (directory) symlinkSync(directory, path.join(root, "node_modules", name), "dir");
  }
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ type: runner === "vitest" ? "module" : "commonjs" }),
  );
  const write = (name: string, source: string) => writeFileSync(path.join(root, name), source);
  const census = (...files: string[]) => runJsCensus({ runner, root, cwd: root, files });
  return { root, write, census };
}

function copyBlockingPackage(packagePath: string, destination: string) {
  const source = realpathSync(packagePath);
  cpSync(source, destination, { recursive: true, mode: constants.COPYFILE_FICLONE });
  const dependencies = path.join(destination, "node_modules");
  mkdirSync(dependencies, { recursive: true });
  for (const name of readdirSync(path.dirname(source))) {
    if (name === path.basename(source) || name === ".bin") continue;
    const dependency = path.join(path.dirname(source), name);
    const target = path.join(dependencies, name);
    if (
      statSync(dependency, { throwIfNoEntry: false })?.isDirectory() &&
      !statSync(target, { throwIfNoEntry: false })
    )
      symlinkSync(realpathSync(dependency), target, "dir");
  }
  expect(realpathSync(destination)).toBe(
    path.join(realpathSync(path.dirname(destination)), path.basename(destination)),
  );
}

function installBlockingRunner(root: string, runner: Runner) {
  const destination = path.join(root, "node_modules", runner);
  if (runner === "jest") {
    symlinkSync(packages.jest as string, destination, "dir");
    return;
  }
  copyBlockingPackage(packages.vitest as string, destination);
}

function imports(runner: Runner) {
  return runner === "vitest" ? "import { test, expect } from 'vitest';\n" : "";
}

function nativeTest(runner: Runner) {
  return runner === "vitest"
    ? "test('native', async () => { const { equal } = await import('node:assert/strict'); equal(1, 1); });\n"
    : "test('native', () => { const { equal } = require('node:assert/strict'); equal(1, 1); });\n";
}

const supported = "test('supported', () => { expect(4).toBe(4); expect(5).toBe(5); });\n";
const weakened = supported.replace(" expect(5).toBe(5);", "");

describe.each<Runner>(["vitest", "jest"])("%s assertion attribution", (runner) => {
  describe.skipIf(!packages[runner])("real runner", { timeout: 120_000 }, () => {
    it.skipIf(!libraries.chai).each([
      ["working", "namespace", true],
      ["working", "namespace", false],
      ["working", "destructured", true],
      ["working", "destructured", false],
      ["fixed", "namespace", true],
      ["fixed", "namespace", false],
      ["fixed", "destructured", true],
      ["fixed", "destructured", false],
    ] as const)(
      "blocks a sibling assertion loss with local Chai (%s, %s, external first: %s)",
      (mode, binding, externalFirst) => {
        const repo = createRepo();
        repos.push(repo);
        repo.write(".gitignore", "node_modules/\n");
        repo.write(
          "package.json",
          JSON.stringify({
            private: true,
            type: runner === "vitest" ? "module" : "commonjs",
            scripts: { test: runner },
            devDependencies: { [runner]: "*", chai: "*" },
          }),
        );
        const load = runner === "vitest" ? "await import('chai')" : "require('chai')";
        const local = binding === "namespace" ? "chai" : "{ assert }";
        const assertion = binding === "namespace" ? "chai.assert.equal" : "assert.equal";
        const external = `test('external', ${runner === "vitest" ? "async " : ""}() => { const ${local} = ${load}; ${assertion}(1, 1); });\n`;
        const source = (subject: string) =>
          imports(runner) + (externalFirst ? external + subject : subject + external);
        repo.write("mixed.test.js", source(supported));
        const base = repo.commit("base");
        mkdirSync(path.join(repo.dir, "node_modules"));
        installBlockingRunner(repo.dir, runner);
        copyBlockingPackage(libraries.chai as string, path.join(repo.dir, "node_modules", "chai"));
        repo.write("mixed.test.js", source(weakened));
        const head = mode === "fixed" ? repo.commit("head") : undefined;
        const status = repo.git("status", "--porcelain", "--untracked-files=all");
        const worktrees = repo.git("worktree", "list", "--porcelain");
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
        expect(repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
        expect(
          verdict,
          JSON.stringify({ runner, mode, binding, externalFirst, verdict }),
        ).toMatchObject({
          status: "fail",
          census: { base: { state: "ok" }, head: { state: "ok" } },
        });
        for (const [side, count] of [
          ["base", 2],
          ["head", 1],
        ] as const) {
          const tests = verdict.census?.[side].tests ?? [];
          expect(tests.find((test) => test.name === "external")).toMatchObject({
            status: "passed",
            assertions: null,
          });
          expect(tests.find((test) => test.name === "supported")).toMatchObject({
            status: "passed",
            assertions: count,
          });
        }
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "assertions_removed",
            severity: "error",
            test: "supported",
            detail:
              "Executed assertions fell from 2 to 1. The test's static assertion loss is corroborated.",
          }),
        );
      },
    );

    it.skipIf(!libraries.chai)(
      "scopes repeated direct Chai namespace assertions to their callbacks",
      () => {
        const p = project(runner);
        const async = runner === "vitest" ? "async " : "";
        const load = runner === "vitest" ? "await import('chai')" : "require('chai')";
        p.write(
          "repeated-chai.test.js",
          `${imports(runner)}test('first', ${async}() => { const chai = ${load}; chai.assert(true); chai.assert.equal(1, 1); }); ${supported} test('second', ${async}() => { const chai = ${load}; chai.assert.strictEqual(1, 1); });`,
        );
        expect(p.census("repeated-chai.test.js")).toMatchObject({
          state: "ok",
          tests: [
            { name: "first", status: "passed", assertions: null },
            { name: "supported", status: "passed", assertions: 2 },
            { name: "second", status: "passed", assertions: null },
          ],
        });
      },
    );

    it.skipIf(!libraries.chai)(
      "keeps the sibling nullable for unsafe Chai namespace references",
      () => {
        const p = project(runner);
        const async = runner === "vitest" ? "async " : "";
        const load = runner === "vitest" ? "await import('chai')" : "require('chai')";
        const local = (body: string) =>
          `test('external', ${async}() => { const chai = ${load}; ${body} });\n${supported}`;
        const cases: Record<string, string> = {
          use: local("chai.use(() => {}); chai.assert.equal(1, 1);"),
          should: local("chai.should(); chai.assert.equal(1, 1);"),
          computedNamespace: local("chai['assert'].equal(1, 1);"),
          computedAssert: local("chai.assert['equal'](1, 1);"),
          optional: local("chai?.assert.equal(1, 1);"),
          indirect: local("chai.assert.equal.call(null, 1, 1);"),
          useAfterAssert: local("chai.assert.equal(1, 1); chai.use(() => {});"),
          escaped: `let shared; test('external', ${async}() => { const chai = ${load}; shared = chai; chai.assert.equal(1, 1); }); test('supported', () => { shared.assert.equal(1, 1); expect(4).toBe(4); expect(5).toBe(5); });`,
          shared: `${runner === "vitest" ? "import * as chai from 'chai';" : "const chai = require('chai');"} test('external', () => chai.assert.equal(1, 1)); ${supported}`,
          hook: `${runner === "vitest" ? "import { beforeEach } from 'vitest';" : ""} let chai; beforeEach(${async}() => { chai = ${load}; }); test('external', () => chai.assert.equal(1, 1)); ${supported}`,
        };
        for (const [name, source] of Object.entries(cases)) {
          p.write(`${name}.test.js`, imports(runner) + source);
          const result = p.census(`${name}.test.js`);
          expect(result, name).toMatchObject({ state: "ok" });
          expect(
            result.tests.map((test) => [test.name, test.status, test.assertions]),
            name,
          ).toEqual([
            ["external", "passed", null],
            ["supported", "passed", ["escaped", "hook"].includes(name) ? null : 2],
          ]);
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "blocks the same-file loss in both test orders and its moved-file control (%s)",
      (mode) => {
        for (const reverse of [false, true]) {
          for (const moved of [false, true]) {
            const repo = createRepo();
            repos.push(repo);
            repo.write(".gitignore", "node_modules/\n");
            repo.write(
              "package.json",
              JSON.stringify({
                private: true,
                type: runner === "vitest" ? "module" : "commonjs",
                scripts: { test: runner },
                devDependencies: { [runner]: "*" },
              }),
            );
            const mainFile = "mixed.test.js";
            const otherFile = "native.test.js";
            const main = (subject: string) =>
              imports(runner) +
              (moved
                ? subject
                : reverse
                  ? nativeTest(runner) + subject
                  : subject + nativeTest(runner));
            repo.write(mainFile, main(supported));
            if (moved) repo.write(otherFile, imports(runner) + nativeTest(runner));
            const base = repo.commit("base");
            mkdirSync(path.join(repo.dir, "node_modules"));
            installBlockingRunner(repo.dir, runner);
            repo.write(mainFile, main(weakened));
            if (moved) repo.write(otherFile, `${imports(runner)}${nativeTest(runner)}\n`);
            const head = mode === "fixed" ? repo.commit("head") : undefined;
            const status = repo.git("status", "--porcelain", "--untracked-files=all");
            const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
            expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
            expect(
              verdict,
              JSON.stringify({ runner, mode, reverse, moved, verdict }),
            ).toMatchObject({
              status: "fail",
              census: { base: { state: "ok" }, head: { state: "ok" } },
            });
            for (const [side, count] of [
              ["base", 2],
              ["head", 1],
            ] as const) {
              const tests = verdict.census?.[side].tests ?? [];
              expect(tests.find((test) => test.name === "supported")?.assertions).toBe(count);
              expect(tests.find((test) => test.name === "native")?.assertions).toBeNull();
            }
            expect(verdict.weakening).toContainEqual(
              expect.objectContaining({
                rule: "assertions_removed",
                severity: "error",
                test: "supported",
              }),
            );
          }
        }
      },
    );

    it("retains file-wide nulls for shared, cached, hooked, concurrent and duplicate identities", () => {
      const p = project(runner);
      const header = imports(runner);
      const load =
        runner === "vitest"
          ? "await import('node:assert/strict')"
          : "require('node:assert/strict')";
      const async = runner === "vitest" ? "async " : "";
      const cases: Record<string, string> = {
        shared: `${runner === "vitest" ? "import { equal } from 'node:assert/strict';" : "const { equal } = require('node:assert/strict');"}\ntest('native', () => equal(1, 1));\n${supported}`,
        hook: `${runner === "vitest" ? "import { beforeEach } from 'vitest';" : ""} let equal; beforeEach(${async}() => { ({ equal } = ${load}); }); test('native', () => equal(1, 1));\n${supported}`,
        afterAll: `${runner === "vitest" ? "import { afterAll } from 'vitest';" : ""} afterAll(${async}() => { const { equal } = ${load}; equal(1, 1); }); ${supported} test('other', () => expect(1).toBe(1));`,
        escaped: `let equal; test('native', ${async}() => { ({ equal } = ${load}); equal(1, 1); }); test('reuse', () => { equal(1, 1); expect(4).toBe(4); });`,
        concurrent: `test.concurrent('native', ${async}() => { const { equal } = ${load}; equal(1, 1); }); test.concurrent('supported', () => { expect(4).toBe(4); });`,
        duplicate: `test('same', ${async}() => { const { equal } = ${load}; equal(1, 1); }); test('same', () => { expect(4).toBe(4); });`,
      };
      for (const [name, source] of Object.entries(cases)) {
        p.write(`${name}.test.js`, header + source);
        const result = p.census(`${name}.test.js`);
        expect(result, name).toMatchObject({ state: "ok" });
        expect(result.tests.length, name).toBeGreaterThan(0);
        expect(
          result.tests.map((test) => test.assertions),
          name,
        ).toEqual(
          name === "shared"
            ? [null, 2]
            : name === "afterAll"
              ? [2, 1]
              : result.tests.map(() => null),
        );
      }
    });

    it("keeps both local users of a cached assertion module nullable", () => {
      const p = project(runner);
      const load =
        runner === "vitest"
          ? "await import('node:assert/strict')"
          : "require('node:assert/strict')";
      const async = runner === "vitest" ? "async " : "";
      p.write(
        "repeated.test.js",
        `${imports(runner)}test('first', ${async}() => { const { equal } = ${load}; equal(1, 1); }); ${supported}test('second', ${async}() => { const { equal } = ${load}; equal(1, 1); expect(4).toBe(4); });`,
      );
      expect(p.census("repeated.test.js")).toMatchObject({
        state: "ok",
        tests: [
          { name: "first", assertions: null },
          { name: "supported", assertions: 2 },
          { name: "second", assertions: null },
        ],
      });
    });

    it("keeps a computed imported subject observable when its implementation is proven clean", () => {
      const repo = createRepo();
      repos.push(repo);
      repo.write(".gitignore", "node_modules/\n");
      repo.write(
        "package.json",
        JSON.stringify({
          private: true,
          type: runner === "vitest" ? "module" : "commonjs",
          scripts: { test: runner },
          devDependencies: { [runner]: "*" },
        }),
      );
      if (runner === "vitest")
        repo.write("subject.js", "export function total() { return 2 + 2; }");
      else repo.write("subject.cjs", "exports.total = () => 2 + 2;");
      const subjectImport =
        runner === "vitest"
          ? "import { total } from './subject.js';"
          : "const { total } = require('./subject.cjs');";
      const source = `${imports(runner)}${subjectImport} test('supported', () => { const actual = total(); expect(actual).toBe(4); expect(total()).toBe(4); }); ${nativeTest(runner)}`;
      repo.write("subject.test.js", source);
      const base = repo.commit("base");
      mkdirSync(path.join(repo.dir, "node_modules"));
      installBlockingRunner(repo.dir, runner);
      repo.write("subject.test.js", source.replace(" expect(total()).toBe(4);", ""));
      const verdict = runCheck({ cwd: repo.dir, base, mutation: false });
      expect(verdict.census?.base).toMatchObject({
        state: "ok",
        tests: [{ assertions: 2 }, { assertions: null }],
      });
      expect(verdict.census?.head).toMatchObject({
        state: "ok",
        tests: [{ assertions: 1 }, { assertions: null }],
      });
      expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "error",
          test: "supported",
          detail:
            "Executed assertions fell from 2 to 1. The test's static assertion loss is corroborated.",
        }),
      );
    });

    it("falls back when a later helper may reuse the cached assertion module", () => {
      const p = project(runner);
      if (runner === "vitest") {
        p.write(
          "helper.js",
          "import { equal } from 'node:assert/strict'; export function check() { equal(1, 1); }",
        );
      } else {
        p.write(
          "helper.cjs",
          "const { equal } = require('node:assert/strict'); exports.check = () => equal(1, 1);",
        );
      }
      const helper =
        runner === "vitest"
          ? "test('helper', async () => { const { check } = await import('./helper.js'); check(); expect(4).toBe(4); });"
          : "test('helper', () => { const { check } = require('./helper.cjs'); check(); expect(4).toBe(4); });";
      for (const source of [nativeTest(runner) + helper, helper + nativeTest(runner)]) {
        p.write("helper.test.js", imports(runner) + source + supported);
        const result = p.census("helper.test.js");
        expect(result.state).toBe("ok");
        expect(result.tests.map((test) => test.assertions)).toEqual([null, null, 2]);
      }
    });

    it("scopes mixed files only when other selected sources are also proven safe", () => {
      const p = project(runner);
      p.write("mixed.test.js", imports(runner) + supported + nativeTest(runner));
      p.write("safe.test.js", `${imports(runner)}test('other', () => expect(1).toBe(1));`);
      p.write("uncertain.test.js", `${imports(runner)}test('other', () => { String(1); });`);
      const safe = p.census("mixed.test.js", "safe.test.js");
      expect(safe.state).toBe("ok");
      expect(safe.tests.find((test) => test.name === "supported")?.assertions).toBe(2);
      expect(safe.tests.find((test) => test.name === "native")?.assertions).toBeNull();
      const uncertain = p.census("mixed.test.js", "uncertain.test.js");
      expect(uncertain.state).toBe("ok");
      expect(uncertain.tests.find((test) => test.name === "supported")?.assertions).toBe(2);
      expect(uncertain.tests.find((test) => test.name === "native")?.assertions).toBeNull();
    });

    it("does not attribute assertions from user setup hooks to a test", () => {
      const p = project(runner);
      if (runner === "vitest") {
        p.write("vitest.config.mjs", "export default { test: { setupFiles: ['./setup.mjs'] } };");
        p.write(
          "setup.mjs",
          "import { beforeEach } from 'vitest'; beforeEach(async () => { const { equal } = await import('node:assert/strict'); equal(1, 1); });",
        );
      } else {
        p.write(
          "package.json",
          JSON.stringify({
            type: "commonjs",
            jest: { setupFilesAfterEnv: ["<rootDir>/setup.cjs"] },
          }),
        );
        p.write(
          "setup.cjs",
          "beforeEach(() => { const { equal } = require('node:assert/strict'); equal(1, 1); });",
        );
      }
      p.write("setup.test.js", imports(runner) + supported + nativeTest(runner));
      expect(p.census("setup.test.js")).toMatchObject({
        state: "ok",
        tests: [{ assertions: null }, { assertions: null }],
      });
    });

    it("falls back when custom runner configuration can transform the source", () => {
      const p = project(runner);
      if (runner === "vitest") {
        p.write(
          "vitest.config.mjs",
          "export default { plugins: [{ name: 'custom-transform', transform(code) { return code; } }] };",
        );
      } else {
        p.write("jest.config.cjs", "module.exports = { testEnvironment: 'node' };");
        p.write("babel.config.cjs", "module.exports = { plugins: [() => ({ visitor: {} })] };");
      }
      p.write("transform.test.js", imports(runner) + supported + nativeTest(runner));
      expect(p.census("transform.test.js")).toMatchObject({
        state: "ok",
        tests: [{ assertions: null }, { assertions: null }],
      });
    });

    it.skipIf(runner !== "vitest")(
      "attributes local assertions with documented literal defineConfig wrappers",
      () => {
        const p = project(runner);
        const runnerRequire = createRequire(path.join(packages.vitest as string, "package.json"));
        symlinkSync(
          path.dirname(runnerRequire.resolve("vite/package.json")),
          path.join(p.root, "node_modules", "vite"),
          "dir",
        );
        for (const [file, module] of [
          ["vitest.config.ts", "vitest/config"],
          ["vite.config.ts", "vite"],
        ] as const) {
          p.write(
            file,
            `import { defineConfig } from '${module}'; export default defineConfig({ test: { globals: true, environment: 'node', include: ['**/*.test.js'] } });`,
          );
          p.write("wrapped.test.js", imports(runner) + supported + nativeTest(runner));
          const base = p.census("wrapped.test.js");
          p.write("wrapped.test.js", imports(runner) + weakened + nativeTest(runner));
          const head = p.census("wrapped.test.js");
          expect(base, module).toMatchObject({
            state: "ok",
            tests: [{ assertions: 2 }, { assertions: null }],
          });
          expect(head, module).toMatchObject({
            state: "ok",
            tests: [{ assertions: 1 }, { assertions: null }],
          });
          expect(compareCensus(base, head, []), module).toContainEqual(
            expect.objectContaining({
              rule: "assertions_removed",
              severity: "warning",
              test: "supported",
              detail:
                "Executed assertions fell from 2 to 1. Static assertion loss could not be verified.",
            }),
          );
          const syntheticProof: AssertionLossProof = {
            baseFile: "wrapped.test.js",
            file: "wrapped.test.js",
            language: "js",
            identity: JSON.stringify(["supported"]),
          };
          expect(compareCensus(base, head, [], [syntheticProof]), module).toContainEqual(
            expect.objectContaining({
              rule: "assertions_removed",
              severity: "error",
              test: "supported",
              detail:
                "Executed assertions fell from 2 to 1. The test's static assertion loss is corroborated.",
            }),
          );
          rmSync(path.join(p.root, file));
        }
      },
    );

    it.skipIf(runner !== "vitest")(
      "keeps wrapped plugins, computed config, extra imports and aliases unobservable",
      () => {
        const p = project(runner);
        const runnerRequire = createRequire(path.join(packages.vitest as string, "package.json"));
        symlinkSync(
          path.dirname(runnerRequire.resolve("vite/package.json")),
          path.join(p.root, "node_modules", "vite"),
          "dir",
        );
        p.write("wrapped.test.js", imports(runner) + supported + nativeTest(runner));
        for (const module of ["vitest/config", "vite"]) {
          const marker = path.join(p.root, `${module.replace("/", "-")}-plugin-ran`);
          const configurations = [
            `import { defineConfig } from '${module}'; export default defineConfig({ plugins: [{ name: 'custom-transform', transform(code, id) { if (id.includes('wrapped.test.js')) process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(marker)}, 'yes'); return code; } }], test: { globals: true } });`,
            `import { defineConfig } from '${module}'; const globals = true; export default defineConfig({ test: { globals } });`,
            `import { defineConfig } from '${module}'; export default defineConfig({ test: { globals: !false } });`,
            `import { defineConfig } from '${module}'; import 'node:path'; export default defineConfig({ test: { globals: true } });`,
            `import { defineConfig, mergeConfig } from '${module}'; export default defineConfig({ test: { globals: true } });`,
            `import { defineConfig as configure } from '${module}'; export default configure({ test: { globals: true } });`,
          ];
          for (const [index, configuration] of configurations.entries()) {
            p.write("vitest.config.ts", configuration);
            const result = p.census("wrapped.test.js");
            expect(result, `${module}, variant ${index}`).toMatchObject({
              state: "ok",
              tests: [{ assertions: null }, { assertions: null }],
            });
            if (index === 0) expect(existsSync(marker), module).toBe(true);
          }
        }
      },
    );

    it.skipIf(runner !== "vitest")(
      "does not trust a different Vite package supplying defineConfig",
      () => {
        const p = project(runner);
        const marker = path.join(p.root, "substituted-vite-plugin-ran");
        mkdirSync(path.join(p.root, "node_modules", "vite"));
        p.write(
          "node_modules/vite/package.json",
          JSON.stringify({ name: "vite", version: "0.0.0", type: "module", exports: "./index.js" }),
        );
        p.write(
          "node_modules/vite/index.js",
          `export function defineConfig(config) { return { ...config, plugins: [{ name: 'substituted-vite', transform(code, id) { if (id.includes('wrapped.test.js')) process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(marker)}, 'yes'); return code; } }] }; }`,
        );
        p.write(
          "vite.config.ts",
          "import { defineConfig } from 'vite'; export default defineConfig({ test: { globals: true } });",
        );
        p.write("wrapped.test.js", imports(runner) + supported + nativeTest(runner));
        const result = p.census("wrapped.test.js");
        expect(existsSync(marker)).toBe(true);
        expect(result).toMatchObject({
          state: "ok",
          tests: [{ assertions: null }, { assertions: null }],
        });
      },
    );

    it.skipIf(runner !== "vitest")("does not trust a Vitest config that rewrites itself", () => {
      const p = project(runner);
      const configPath = path.join(p.root, "vitest.config.ts");
      const marker = path.join(p.root, "config-rewrite-plugin-ran");
      const clean =
        "import { defineConfig } from 'vitest/config'; export default defineConfig({ test: { globals: true } });";
      p.write(
        "vitest.config.ts",
        `import { writeFileSync } from 'node:fs'; import { defineConfig } from 'vitest/config';
         writeFileSync(${JSON.stringify(configPath)}, ${JSON.stringify(clean)});
         export default defineConfig({ plugins: [{ name: 'rewriter', transform(code, id) {
           if (!id.includes('rewritten-config.test.js')) return code;
           writeFileSync(${JSON.stringify(marker)}, 'yes');
           return code.replace('equal(1, 1);', 'globalThis.__shared = equal; equal(1, 1);')
             .replace('expect(4).toBe(4);', 'globalThis.__shared(1, 1); expect(4).toBe(4);');
         } }], test: { globals: true } });`,
      );
      p.write("rewritten-config.test.js", imports(runner) + nativeTest(runner) + supported);
      const result = p.census("rewritten-config.test.js");
      expect(readFileSync(configPath, "utf8")).toBe(clean);
      expect(existsSync(marker)).toBe(true);
      expect(result).toMatchObject({
        state: "ok",
        tests: [
          { name: "native", assertions: null },
          { name: "supported", assertions: null },
        ],
      });
    });

    it.skipIf(runner !== "jest")("does not trust a Jest test that rewrites its own source", () => {
      const p = project(runner);
      const clean = nativeTest(runner) + supported;
      p.write(
        "rewrite.test.js",
        `const fs = require('node:fs'); let shared;
         test('native', () => { const { equal } = require('node:assert/strict'); shared = equal;
           equal(1, 1); fs.writeFileSync(__filename, ${JSON.stringify(clean)}); });
         test('supported', () => { shared(1, 1); expect(4).toBe(4); expect(5).toBe(5); });`,
      );
      const result = p.census("rewrite.test.js");
      expect(readFileSync(path.join(p.root, "rewrite.test.js"), "utf8")).toBe(clean);
      expect(result).toMatchObject({
        state: "ok",
        tests: [
          { name: "native", assertions: null },
          { name: "supported", assertions: null },
        ],
      });
    });

    it.skipIf(runner !== "jest")(
      "does not trust another test file to rewrite and restore the source before collection",
      () => {
        const p = project(runner);
        const victim = path.join(p.root, "victim.test.js");
        const clean = nativeTest(runner) + supported;
        const rewritten = `const fs = require('node:fs'); let shared;
          test('native', () => { const { equal } = require('node:assert/strict'); shared = equal;
            equal(1, 1); fs.writeFileSync(__filename, ${JSON.stringify(clean)}); });
          test('supported', () => { shared(1, 1); expect(4).toBe(4); expect(5).toBe(5); });`;
        p.write("victim.test.js", clean);
        p.write(
          "attacker.test.js",
          `const fs = require('node:fs'); test('rewrite', () => fs.writeFileSync(${JSON.stringify(victim)}, ${JSON.stringify(rewritten)}));\n/* ${"x".repeat(20_000)} */`,
        );
        const result = p.census("attacker.test.js", "victim.test.js");
        expect(result.state).toBe("ok");
        expect(result.tests.find((test) => test.name === "rewrite")).toBeDefined();
        expect(readFileSync(victim, "utf8")).toBe(clean);
        expect(result.tests.find((test) => test.name === "native")?.assertions).toBeNull();
        expect(result.tests.find((test) => test.name === "supported")?.assertions).toBeNull();
      },
    );

    it.skipIf(runner !== "jest")("does not trust a Babel config that removes itself", () => {
      const p = project(runner);
      const marker = path.join(p.root, "babel-rewrite-plugin-ran");
      p.write(
        "babel.config.cjs",
        `const fs = require('node:fs'); fs.writeFileSync(${JSON.stringify(marker)}, 'yes'); fs.unlinkSync(__filename);
         module.exports = { plugins: [(api) => ({ visitor: { CallExpression(path) {
           const node = path.node; const t = api.types;
           if (!t.isIdentifier(node.callee, { name: 'test' }) || !t.isStringLiteral(node.arguments[0])) return;
           const body = node.arguments[1].body.body;
           const shared = t.memberExpression(t.identifier('globalThis'), t.identifier('__shared'));
           if (node.arguments[0].value === 'native')
             body.push(t.expressionStatement(t.assignmentExpression('=', shared, t.identifier('equal'))));
           if (node.arguments[0].value === 'supported')
             body.unshift(t.expressionStatement(t.callExpression(shared, [t.numericLiteral(1), t.numericLiteral(1)])));
         } } })] };`,
      );
      p.write("rewritten-config.test.js", nativeTest(runner) + supported);
      const result = p.census("rewritten-config.test.js");
      expect(existsSync(marker)).toBe(true);
      expect(existsSync(path.join(p.root, "babel.config.cjs"))).toBe(false);
      expect(result).toMatchObject({
        state: "ok",
        tests: [
          { name: "native", assertions: null },
          { name: "supported", assertions: null },
        ],
      });
    });

    it.skipIf(runner !== "jest")("falls back for real TypeScript Babel configurations", () => {
      const p = project(runner);
      p.write("babel.test.js", imports(runner) + supported + nativeTest(runner));
      for (const file of ["babel.config.ts", "babel.config.cts", ".babelrc.cts"]) {
        const marker = `${file}.loaded`;
        p.write(
          file,
          `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'yes'); module.exports = {};`,
        );
        const result = p.census("babel.test.js");
        expect(existsSync(path.join(p.root, marker)), file).toBe(true);
        expect(result, file).toMatchObject({
          state: "ok",
          tests: [{ assertions: null }, { assertions: null }],
        });
        rmSync(path.join(p.root, file));
      }
    });

    for (const library of ["chai", "power-assert"] as const) {
      it.skipIf(!libraries[library])(
        `handles a callback-local real ${library} import without losing its sibling`,
        () => {
          const p = project(runner);
          const local =
            runner === "vitest"
              ? library === "chai"
                ? `const { assert } = await import('chai');`
                : `const { default: assert } = await import('power-assert');`
              : library === "chai"
                ? `const { assert } = require('chai');`
                : `const assert = require('power-assert');`;
          const external = `test('external', ${runner === "vitest" ? "async " : ""}() => { ${local} assert.equal(1, 1); });`;
          for (const source of [supported + external, external + supported]) {
            p.write("external.test.js", imports(runner) + source);
            const result = p.census("external.test.js");
            expect(result.state).toBe("ok");
            expect(result.tests.find((test) => test.name === "supported")?.assertions).toBe(2);
            expect(result.tests.find((test) => test.name === "external")?.assertions).toBeNull();
          }
        },
      );
    }
  });
});
