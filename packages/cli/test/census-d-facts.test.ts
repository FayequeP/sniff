import { execFileSync, spawnSync } from "node:child_process";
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
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import * as budgetModule from "../src/budget.js";
import { runCensus } from "../src/census/index.js";
import * as jsCensus from "../src/census/js.js";
import { runJsCensus } from "../src/census/js.js";
import {
  matchCensusFacts,
  readCensusModule,
  resolveVitestRunnerIdentities,
} from "../src/census/js-attribution.js";
import { runCheck } from "../src/check.js";
import { createClassifier } from "../src/classify.js";
import type { CensusFacts } from "../src/weakening/js.js";
import * as analyzerModule from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

const freshness = vi.hoisted(() => ({
  mode: "natural" as "natural" | "stale" | "missing" | "current",
}));
vi.mock(import("node:fs"), async (importOriginal) => {
  const fs = await importOriginal();
  return {
    ...fs,
    statSync: ((...args: Parameters<typeof fs.statSync>) => {
      const file = args[0];
      const name = file instanceof URL ? file.pathname : String(file);
      if (
        freshness.mode !== "natural" &&
        /\/packages\/cli\/(?:src|dist)\/(?:census\/js-attribution|weakening\/js|budget|diff)\.(?:ts|js)$/.test(
          name,
        )
      ) {
        const output = name.includes("/dist/");
        if (output && freshness.mode === "missing") throw new Error("missing built scanner");
        const mtimeMs = output ? (freshness.mode === "current" ? 2 : 0) : 1;
        return { mtimeMs } as ReturnType<typeof fs.statSync>;
      }
      return fs.statSync(...args);
    }) as typeof fs.statSync,
  };
});

const id = (name: string) => JSON.stringify([name]);
const fact = (name: string | null, line: number | null, unsupported = false) => ({
  identity: name === null ? null : id(name),
  registration: line === null ? null : { startLine: line, endLine: line },
  unsupported,
});

describe("census local helper resolution", () => {
  it("only reads a real in-project local module", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sniff-fact-modules-")));
    try {
      const cwd = path.join(root, "project");
      const outside = path.join(root, "outside.js");
      mkdirSync(cwd);
      const file = path.join(cwd, "test.js");
      const helper = path.join(cwd, "helper.js");
      writeFileSync(file, "");
      writeFileSync(helper, "export const value = 1;");
      writeFileSync(outside, "export const value = 2;");
      symlinkSync(outside, path.join(cwd, "escape.js"));
      symlinkSync(file, path.join(cwd, "source-link.js"));
      symlinkSync(cwd, path.join(root, "linked"), "dir");
      expect(readCensusModule(file, cwd, "./helper.js")).toEqual({
        path: helper,
        source: "export const value = 1;",
      });
      expect(
        readCensusModule(
          path.join(root, "linked", "test.js"),
          path.join(root, "linked"),
          "./helper.js",
        ),
      ).toEqual({
        path: helper,
        source: "export const value = 1;",
      });
      expect(readCensusModule(path.join(cwd, "source-link.js"), cwd, "./helper.js")).toBeNull();
      for (const specifier of [
        "./test.js",
        "./escape.js",
        "../outside.js",
        "./missing.js",
        "./helper.js?query",
        "./helper.js#fragment",
        "./%2e%2e/outside.js",
        "chai",
      ]) {
        expect(readCensusModule(file, cwd, specifier)).toBeNull();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("resolves unique extensionless JavaScript and TypeScript files and index files", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sniff-fact-modules-")));
    try {
      const file = path.join(root, "test.js");
      writeFileSync(file, "");
      for (const extension of [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]) {
        const helper = path.join(root, `helper${extension}`);
        writeFileSync(helper, "export const value = 1;");
        expect(readCensusModule(file, root, "./helper")).toEqual({
          path: helper,
          source: "export const value = 1;",
        });
        rmSync(helper);
        const directory = path.join(root, "helper");
        mkdirSync(directory);
        const index = path.join(directory, `index${extension}`);
        writeFileSync(index, "export const value = 2;");
        expect(readCensusModule(file, root, "./helper")).toEqual({
          path: index,
          source: "export const value = 2;",
        });
        rmSync(directory, { recursive: true });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("prefers an explicit JavaScript file but rejects ambiguous substitutions and symlinks", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sniff-fact-modules-")));
    try {
      const file = path.join(root, "test.js");
      const js = path.join(root, "math.js");
      const ts = path.join(root, "math.ts");
      writeFileSync(file, "");
      writeFileSync(js, "export const value = 'js';");
      writeFileSync(ts, "export const value = 'ts';");
      expect(readCensusModule(file, root, "./math")).toBeNull();
      expect(readCensusModule(file, root, "./math.js")).toEqual({
        path: js,
        source: "export const value = 'js';",
      });
      rmSync(js);
      expect(readCensusModule(file, root, "./math.js")).toEqual({
        path: ts,
        source: "export const value = 'ts';",
      });
      writeFileSync(path.join(root, "math.tsx"), "export const value = 'tsx';");
      expect(readCensusModule(file, root, "./math.js")).toBeNull();
      symlinkSync(ts, path.join(root, "alias.ts"));
      expect(readCensusModule(file, root, "./alias")).toBeNull();
      mkdirSync(path.join(root, "nested"));
      writeFileSync(path.join(root, "nested", "index.js"), "export {};");
      symlinkSync(path.join(root, "nested"), path.join(root, "link"), "dir");
      expect(readCensusModule(file, root, "./link")).toBeNull();
      writeFileSync(path.join(root, "nested", "package.json"), '{"type":"module"}');
      expect(readCensusModule(file, root, "./nested")).toEqual({
        path: path.join(root, "nested", "index.js"),
        source: "export {};",
      });
      writeFileSync(path.join(root, "nested", "package.json"), '{"main":"other.js"}');
      expect(readCensusModule(file, root, "./nested")).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("census Vitest runner identity", { timeout: 120_000 }, () => {
  function installStub(root: string, directory: string) {
    const project = path.join(root, directory);
    const runner = path.join(project, "node_modules", "vitest");
    mkdirSync(runner, { recursive: true });
    writeFileSync(
      path.join(runner, "package.json"),
      JSON.stringify({
        name: "vitest",
        type: "module",
        exports: {
          ".": { import: "./import.js", require: "./require.cjs" },
          "./node": "./node.js",
          "./package.json": "./package.json",
        },
      }),
    );
    for (const file of ["import.js", "require.cjs", "node.js"]) {
      writeFileSync(path.join(runner, file), "");
    }
    writeFileSync(path.join(project, "package.json"), '{"type":"module"}');
    return project;
  }

  it("batches genuine nested projects and rejects nearer fake and missing packages", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sniff-runner-identity-")));
    try {
      const first = installStub(root, "packages/first");
      const second = installStub(root, "packages/second");
      mkdirSync(path.join(first, "nested"));
      writeFileSync(path.join(first, "nested", "genuine.test.js"), "");
      installStub(first, "nested/fake");
      writeFileSync(path.join(first, "nested", "fake", "fake.test.js"), "");
      writeFileSync(path.join(second, "genuine.test.js"), "");
      const firstFiles = [
        "packages/first/nested/genuine.test.js",
        "packages/first/nested/fake/fake.test.js",
        "packages/first/nested/missing.test.js",
      ];
      const budget = new budgetModule.RunBudget(1);
      const spawn = vi.spyOn(budgetModule, "spawnWithBudget");
      expect(resolveVitestRunnerIdentities(root, first, firstFiles, budget)).toEqual({
        [firstFiles[0] as string]: true,
        [firstFiles[1] as string]: false,
        [firstFiles[2] as string]: false,
      });
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(spawn.mock.calls[0]?.[3]).toBe(budget);
      expect(
        resolveVitestRunnerIdentities(root, second, ["packages/second/genuine.test.js"]),
      ).toEqual({ "packages/second/genuine.test.js": true });
      expect(resolveVitestRunnerIdentities(root, root, [firstFiles[0] as string])).toEqual({
        [firstFiles[0] as string]: false,
      });
    } finally {
      vi.restoreAllMocks();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns false for malformed or failed resolver output and propagates deadline expiry", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sniff-runner-identity-")));
    try {
      const result = {
        pid: 1,
        output: [null, "[true, false]", ""],
        stdout: "[true, false]",
        stderr: "",
        status: 0,
        signal: null,
      };
      const spawn = vi.spyOn(budgetModule, "spawnWithBudget").mockReturnValue(result);
      expect(resolveVitestRunnerIdentities(root, root, ["one.test.js"])).toEqual({
        "one.test.js": false,
      });
      spawn.mockReturnValue({ ...result, status: 1 });
      expect(resolveVitestRunnerIdentities(root, root, ["one.test.js"])).toEqual({
        "one.test.js": false,
      });
      spawn.mockImplementation(() => {
        throw new budgetModule.BudgetExceeded();
      });
      expect(() =>
        resolveVitestRunnerIdentities(root, root, ["one.test.js"], new budgetModule.RunBudget(1)),
      ).toThrow(budgetModule.BudgetExceeded);
    } finally {
      vi.restoreAllMocks();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("preserves per-side identities from the actual census snapshots", () => {
    const repo = createRepo();
    try {
      const root = realpathSync(repo.dir);
      installStub(root, "app");
      repo.write(".gitignore", "node_modules/\n");
      repo.write(
        "app/package.json",
        JSON.stringify({ type: "module", devDependencies: { vitest: "5.1.2" } }),
      );
      repo.write("app/nested/package.json", '{"name":"ordinary","type":"module"}');
      repo.write("app/nested/fake.js", "export {};\n");
      repo.write("app/nested/sample.test.js", "test('sample', () => {});\n");
      const base = repo.commit("base");
      repo.write(
        "app/nested/package.json",
        '{"name":"vitest","type":"module","exports":"./fake.js"}',
      );
      vi.spyOn(jsCensus, "runJsCensus").mockReturnValue({
        state: "ok",
        reason: null,
        focused: [],
        tests: [
          {
            file: "app/nested/sample.test.js",
            name: "sample",
            status: "passed",
            assertions: 1,
            line: 1,
          },
        ],
      });
      const classify = createClassifier();
      const result = runCensus({
        root,
        cwd: path.join(root, "app"),
        base,
        head: base,
        workingTree: true,
        files: [{ path: "app/nested/sample.test.js", status: "M", ranges: [{ start: 1, end: 1 }] }],
        classifyBase: classify,
        classifyHead: classify,
        discoverJsBase: false,
        discoverJsHead: false,
        budget: new budgetModule.RunBudget(1),
      });
      expect(result?.runnerIdentity).toEqual({
        base: { "app/nested/sample.test.js": true },
        head: { "app/nested/sample.test.js": false },
      });
      expect(JSON.stringify(result?.census)).not.toContain("runnerIdentity");
    } finally {
      vi.restoreAllMocks();
      repo.cleanup();
    }
  });

  it("blocks a genuine direct matcher loss but leaves a nearer fake package advisory", () => {
    const repo = createRepo();
    try {
      const root = realpathSync(repo.dir);
      const app = path.join(root, "app");
      const runner = path.join(app, "node_modules", "vitest");
      const source = realpathSync(
        path.dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
      );
      repo.write(".gitignore", "node_modules/\n");
      repo.write(
        "app/package.json",
        JSON.stringify({
          type: "module",
          scripts: { test: "vitest" },
          devDependencies: { vitest: "5.1.2" },
        }),
      );
      mkdirSync(path.dirname(runner), { recursive: true });
      cpSync(source, runner, { recursive: true, mode: constants.COPYFILE_FICLONE });
      const dependencies = path.join(runner, "node_modules");
      mkdirSync(dependencies, { recursive: true });
      for (const name of readdirSync(path.dirname(source))) {
        if (name === path.basename(source) || name === ".bin") continue;
        const dependency = path.join(path.dirname(source), name);
        const target = path.join(dependencies, name);
        if (
          statSync(dependency, { throwIfNoEntry: false })?.isDirectory() &&
          !statSync(target, { throwIfNoEntry: false })
        ) {
          symlinkSync(realpathSync(dependency), target, "dir");
        }
      }
      const fake = path.join(app, "nested", "node_modules", "vitest");
      mkdirSync(fake, { recursive: true });
      writeFileSync(
        path.join(fake, "package.json"),
        '{"name":"vitest","type":"module","exports":"./index.js"}',
      );
      writeFileSync(path.join(fake, "index.js"), "export {};\n");
      const before = (name: string) =>
        `import { test, expect } from 'vitest';\ntest('${name}', () => { expect(1).toBe(1); expect(2).toBe(2); });\n`;
      const after = (name: string) => before(name).replace(" expect(2).toBe(2);", "");
      repo.write("app/genuine.test.js", before("genuine"));
      repo.write("app/nested/fake.test.js", before("fake"));
      const base = repo.commit("base");
      repo.write("app/genuine.test.js", after("genuine"));
      repo.write("app/nested/fake.test.js", after("fake"));
      const verdict = runCheck({ cwd: app, base, mutation: false });
      expect(verdict.census).toMatchObject({ base: { state: "ok" }, head: { state: "ok" } });
      for (const name of ["genuine", "fake"]) {
        expect(verdict.census?.base.tests.find((test) => test.name === name)?.assertions).toBe(2);
        expect(verdict.census?.head.tests.find((test) => test.name === name)?.assertions).toBe(1);
      }
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", severity: "error", test: "genuine" }),
      );
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", severity: "warning", test: "fake" }),
      );
      expect(verdict.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", severity: "error", test: "fake" }),
      );
      expect(JSON.stringify(verdict)).not.toContain("runnerIdentity");
    } finally {
      repo.cleanup();
    }
  });

  it.skipIf(process.platform === "win32")("interrupts a blocked resolver and its child", () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sniff-runner-identity-")));
    const marker = path.join(root, "pids.json");
    const previous = process.env.NODE_OPTIONS;
    try {
      const project = installStub(root, "project");
      writeFileSync(path.join(project, "sample.test.js"), "");
      const hook = path.join(root, "block.mjs");
      writeFileSync(
        hook,
        `import { registerHooks } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'vitest') {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, child.pid]));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000);
  }
  return next(specifier, context);
}});`,
      );
      process.env.NODE_OPTIONS = `--import=${pathToFileURL(hook).href}`;
      expect(() =>
        resolveVitestRunnerIdentities(
          root,
          project,
          ["project/sample.test.js"],
          new budgetModule.RunBudget(0.03),
        ),
      ).toThrow(budgetModule.BudgetExceeded);
      expect(existsSync(marker), "the resolver never reached the blocking hook").toBe(true);
      const pids = JSON.parse(readFileSync(marker, "utf8")) as number[];
      expect(pids).toHaveLength(2);
      for (const pid of pids) {
        const result = spawnSync("/bin/ps", ["-p", String(pid), "-o", "stat="], {
          encoding: "utf8",
        });
        expect(result.status !== 0 || /^\s*Z/.test(result.stdout), `process ${pid} is alive`).toBe(
          true,
        );
      }
    } finally {
      if (previous === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = previous;
      if (existsSync(marker)) {
        for (const pid of JSON.parse(readFileSync(marker, "utf8")) as number[]) {
          try {
            process.kill(-pid, "SIGKILL");
          } catch {}
          try {
            process.kill(pid, "SIGKILL");
          } catch {}
        }
      }
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const facts = (tests: CensusFacts["tests"], unknownRegistrations = false): CensusFacts => ({
  tests,
  unknownRegistrations,
  collectionUnsupported: false,
  onlyAfterAllUnsupported: false,
  sourceWrites: [],
});
const test = (name: string, line: number | null, unsupported = false) => ({
  identity: id(name),
  line,
  unsupported,
});
function project(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sniff-census-facts-")));
  mkdirSync(path.join(root, "node_modules"));
  symlinkSync(
    path.dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
    path.join(root, "node_modules", "vitest"),
    "dir",
  );
  writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
  return root;
}

describe("census runtime and static fact matching", () => {
  it("masks an unsupported owner without hiding an independent sibling", () => {
    expect([
      ...matchCensusFacts(facts([fact("external", 1, true), fact("clean", 2)]), [
        test("external", 1),
        test("clean", 2),
      ]),
    ]).toEqual([0]);
  });

  it("keeps an unknown registration null while preserving a known sibling", () => {
    expect([
      ...matchCensusFacts(facts([fact(null, 1, true), fact("clean", 2)], true), [
        test("dynamic", 1),
        test("clean", 2),
      ]),
    ]).toEqual([0]);
  });

  it("fails closed when an unknown registration can overlap a known case", () => {
    expect([
      ...matchCensusFacts(facts([fact(null, 1), fact("clean", 1)], true), [test("clean", 1)]),
    ]).toEqual([0]);
  });

  it("binds table rows by the observed registration instead of generating identities", () => {
    const rows = [test("runner row one", 1), test("runner row two", 1), test("clean", 2)];
    expect([...matchCensusFacts(facts([fact(null, 1), fact("clean", 2)]), rows)]).toEqual([]);
    expect([...matchCensusFacts(facts([fact(null, 1, true), fact("clean", 2)]), rows)]).toEqual([
      0, 1,
    ]);
    expect([...matchCensusFacts(facts([fact(null, 1)]), [test("row", null)])]).toEqual([0]);
  });

  it("fails closed for overlapping or unbounded unknown table registrations", () => {
    const row = [test("row", 1)];
    expect([...matchCensusFacts(facts([fact(null, 1), fact(null, 1)]), row)]).toEqual([0]);
    expect([
      ...matchCensusFacts(facts([fact(null, 1), fact(null, null, true)], true), row),
    ]).toEqual([0]);
    expect([
      ...matchCensusFacts(facts([fact(null, 1), fact("independent", 2)], true), [
        ...row,
        test("independent", 2),
      ]),
    ]).toEqual([0]);
  });

  it("fails closed on duplicate runtime or static identities", () => {
    const duplicates = [test("same", 1), test("same", 2), test("clean", 3)];
    expect([
      ...matchCensusFacts(facts([fact("same", 1), fact("same", 2), fact("clean", 3)]), duplicates),
    ]).toEqual([0, 1]);
    expect([
      ...matchCensusFacts(facts([fact("same", 1), fact("same", 1)]), [test("same", 1)]),
    ]).toEqual([0]);
  });

  it("requires an available runtime line to agree with the static registration", () => {
    const evidence = facts([fact("first", 1), fact("second", 2)]);
    expect([...matchCensusFacts(evidence, [test("first", 8), test("second", null)])]).toEqual([0]);
  });

  it("honors runner-observed unsupported calls and fails closed without facts", () => {
    const tests = [test("external", 1, true), test("clean", 2)];
    expect([...matchCensusFacts(facts([fact("external", 1), fact("clean", 2)]), tests)]).toEqual([
      0,
    ]);
    expect([...matchCensusFacts(null, tests)]).toEqual([0, 1]);
  });

  it("masks every duplicate of a runtime-flagged identity", () => {
    for (let flags = 0; flags < 16; flags++) {
      const tests = ["same", "same", "other", "other"].map((name, index) =>
        test(name, index + 1, Boolean(flags & (1 << index))),
      );
      const runtimeOwners = new Set(
        tests.filter((item) => item.unsupported).map((item) => item.identity),
      );
      for (const fallback of [null, facts([fact("same", 1), fact("other", 3)])]) {
        const masks = matchCensusFacts(fallback, tests);
        for (const [index, item] of tests.entries()) {
          if (runtimeOwners.has(item.identity)) expect(masks.has(index)).toBe(true);
        }
      }
    }
  });
});

describe("real Vitest census facts", { timeout: 30_000 }, () => {
  it.each([false, true])(
    "keeps supported siblings numeric beside unsupported table rows (%s)",
    (table) => {
      const root = project();
      try {
        writeFileSync(
          path.join(root, "sample.test.js"),
          `import { test, expect } from 'vitest';
import { ok } from 'node:assert/strict';
${table ? "test.each([[1], [2]])('row %i', (value) => ok(value));" : "test('external', () => ok(true));"}
test('independent', () => { expect(1).toBe(1); expect(2).toBe(2); });\n`,
        );
        const result = runJsCensus({
          root,
          cwd: root,
          files: ["sample.test.js"],
          runner: "vitest",
        });
        expect(result.state).toBe("ok");
        expect(
          result.tests.filter((item) => item.name !== "independent").map((item) => item.assertions),
        ).toEqual(table ? [null, null] : [null]);
        expect(result.tests.find((item) => item.name === "independent")?.assertions).toBe(2);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it("keeps an unknown registration null without hiding an independent test", () => {
    const root = project();
    try {
      writeFileSync(
        path.join(root, "sample.test.js"),
        `import { test, expect } from 'vitest';
import { strictEqual } from 'node:assert';
const name = ['dynamic'].join('');
test(name, () => strictEqual(1, 1));
test('independent', () => { expect(1).toBe(1); expect(2).toBe(2); });\n`,
      );
      const result = runJsCensus({ root, cwd: root, files: ["sample.test.js"], runner: "vitest" });
      expect(result.state).toBe("ok");
      expect(result.tests.find((item) => item.name === "dynamic")?.assertions).toBeNull();
      expect(result.tests.find((item) => item.name === "independent")?.assertions).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not trust a test rewritten and restored by a one-hop helper", () => {
    const root = project();
    try {
      const victim = path.join(root, "victim.test.js");
      const victimSource =
        "import { test, expect } from 'vitest'; test('victim', () => expect(1).toBe(1));\n";
      writeFileSync(victim, victimSource);
      writeFileSync(
        path.join(root, "helper.js"),
        `import { writeFileSync } from 'node:fs';
export function rewrite() { writeFileSync(${JSON.stringify(victim)}, 'temporary'); writeFileSync(${JSON.stringify(victim)}, ${JSON.stringify(victimSource)}); }`,
      );
      writeFileSync(
        path.join(root, "writer.test.js"),
        "import { test, expect } from 'vitest'; import { rewrite } from './helper.js'; test('writer', () => { rewrite(); expect(1).toBe(1); });\n",
      );
      writeFileSync(
        path.join(root, "safe.test.js"),
        "import { test, expect } from 'vitest'; test('safe', () => expect(1).toBe(1));\n",
      );
      const result = runJsCensus({
        root,
        cwd: root,
        files: ["writer.test.js", "victim.test.js", "safe.test.js"],
        runner: "vitest",
      });
      expect(result.state).toBe("ok");
      expect(result.tests.find((item) => item.name === "victim")?.assertions).toBeNull();
      expect(result.tests.find((item) => item.name === "safe")?.assertions).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe.skipIf(process.platform === "win32")(
  "budgeted census fact scanning",
  { timeout: 30_000 },
  () => {
    it.each(["stale", "missing", "current"] as const)(
      "uses the correct %s source or compiled scanner",
      (mode) => {
        const root = project();
        const evidence = facts([fact("works", 1)]);
        const budget = new budgetModule.RunBudget(1);
        try {
          writeFileSync(
            path.join(root, "sample.test.js"),
            "import { test, expect } from 'vitest'; test('works', () => expect(1).toBe(1));\n",
          );
          const scan = vi.spyOn(analyzerModule, "scanCensusFacts").mockReturnValue(evidence);
          const original = budgetModule.spawnWithBudget;
          const spawned: budgetModule.RunBudget[] = [];
          vi.spyOn(budgetModule, "spawnWithBudget").mockImplementation(
            (command, args, options, current, group) => {
              if (args.some((arg) => arg.includes("scanCensusFacts"))) {
                if (current) spawned.push(current);
                const stdout = JSON.stringify(evidence);
                return {
                  pid: 1,
                  output: [null, stdout, ""],
                  stdout,
                  stderr: "",
                  status: 0,
                  signal: null,
                };
              }
              return original(command, args, options, current, group);
            },
          );
          freshness.mode = mode;
          const result = runJsCensus({
            root,
            cwd: root,
            files: ["sample.test.js"],
            runner: "vitest",
            budget,
          });
          expect(result).toMatchObject({ state: "ok", tests: [{ name: "works", assertions: 1 }] });
          expect(scan).toHaveBeenCalledTimes(mode === "current" ? 0 : 1);
          expect(spawned).toEqual(mode === "current" ? [budget] : []);
        } finally {
          freshness.mode = "natural";
          vi.restoreAllMocks();
          rmSync(root, { recursive: true, force: true });
        }
      },
    );

    it("does not swallow an expired direct fallback", () => {
      const root = project();
      try {
        writeFileSync(path.join(root, "sample.test.js"), "test('works', () => {});\n");
        freshness.mode = "stale";
        vi.spyOn(analyzerModule, "scanCensusFacts").mockImplementation(() => {
          throw new budgetModule.BudgetExceeded();
        });
        expect(() =>
          runJsCensus({
            root,
            cwd: root,
            files: ["sample.test.js"],
            runner: "vitest",
            budget: new budgetModule.RunBudget(1),
          }),
        ).toThrow(budgetModule.BudgetExceeded);
      } finally {
        freshness.mode = "natural";
        vi.restoreAllMocks();
        rmSync(root, { recursive: true, force: true });
      }
    });

    it.each(["relative write target", "invalid registration"])(
      "masks counts when the fact worker returns %s",
      (problem) => {
        const root = project();
        try {
          writeFileSync(
            path.join(root, "sample.test.js"),
            "import { test, expect } from 'vitest'; test('works', () => expect(1).toBe(1));\n",
          );
          const evidence = facts([fact("works", 1)]);
          const invalid =
            problem === "relative write target"
              ? { ...evidence, sourceWrites: ["relative.js"] }
              : {
                  ...evidence,
                  tests: [{ ...evidence.tests[0], registration: { startLine: 2, endLine: 1 } }],
                };
          const original = budgetModule.spawnWithBudget;
          vi.spyOn(budgetModule, "spawnWithBudget").mockImplementation(
            (command, args, options, budget, group) => {
              if (args.some((arg) => arg.includes("scanCensusFacts"))) {
                const stdout = JSON.stringify(invalid);
                return {
                  pid: 1,
                  output: [null, stdout, ""],
                  stdout,
                  stderr: "",
                  status: 0,
                  signal: null,
                };
              }
              return original(command, args, options, budget, group);
            },
          );
          freshness.mode = "current";
          expect(
            runJsCensus({
              root,
              cwd: root,
              files: ["sample.test.js"],
              runner: "vitest",
              budget: new budgetModule.RunBudget(1),
            }),
          ).toMatchObject({
            state: "ok",
            tests: [{ name: "works", assertions: null }],
          });
        } finally {
          freshness.mode = "natural";
          vi.restoreAllMocks();
          rmSync(root, { recursive: true, force: true });
        }
      },
    );

    it("interrupts a blocked published scanner and kills its detached child", async () => {
      const build = realpathSync(mkdtempSync(path.join(tmpdir(), "sniff-facts-build-")));
      const root = project();
      const marker = path.join(build, "pids.json");
      const helper = path.join(root, "helper.ts");
      const nodeOptions = process.env.NODE_OPTIONS;
      try {
        const repo = fileURLToPath(new URL("../../..", import.meta.url));
        execFileSync(path.join(repo, "node_modules/.bin/tsc"), [
          "-p",
          path.join(repo, "packages/cli/tsconfig.json"),
          "--outDir",
          path.join(build, "dist"),
          "--declaration",
          "false",
          "--sourceMap",
          "false",
        ]);
        writeFileSync(path.join(build, "package.json"), '{"type":"module"}');
        symlinkSync(
          path.join(repo, "packages/cli/node_modules"),
          path.join(build, "node_modules"),
          "dir",
        );
        cpSync(path.join(repo, "packages/cli/census"), path.join(build, "census"), {
          recursive: true,
        });
        const compiled = await import(pathToFileURL(path.join(build, "dist/census/js.js")).href);
        const builtBudget = await import(pathToFileURL(path.join(build, "dist/budget.js")).href);
        writeFileSync(helper, "export function verify() {}\n");
        writeFileSync(
          path.join(root, "sample.test.js"),
          `import { test, expect } from 'vitest';
import { verify } from './helper';
test('case', () => { verify(); expect(1).toBe(1); });\n`,
        );
        expect(
          compiled.runJsCensus({
            root,
            cwd: root,
            files: ["sample.test.js"],
            runner: "vitest",
            budget: new builtBudget.RunBudget(1),
          }),
        ).toMatchObject({ state: "ok", tests: [{ name: "case", assertions: 1 }] });
        const preload = path.join(build, "preload.cjs");
        writeFileSync(
          preload,
          `const fs = require('node:fs');
const original = fs.readFileSync;
fs.readFileSync = function (file, ...args) {
  if (typeof file === 'string' && file === ${JSON.stringify(helper)}) {
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore', env: { ...process.env, NODE_OPTIONS: '' } });
    fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, child.pid]));
    while (true) {}
  }
  return original.call(this, file, ...args);
};
require('node:module').syncBuiltinESMExports();\n`,
        );
        process.env.NODE_OPTIONS = `${nodeOptions ?? ""} --require=${preload}`.trim();
        expect(() =>
          compiled.runJsCensus({
            root,
            cwd: root,
            files: ["sample.test.js"],
            runner: "vitest",
            budget: new builtBudget.RunBudget(0.08),
          }),
        ).toThrow(builtBudget.BudgetExceeded);
        expect(existsSync(marker), "the scanner never reached the helper").toBe(true);
        const pids = JSON.parse(readFileSync(marker, "utf8")) as number[];
        expect(pids).toHaveLength(2);
        for (const pid of pids) {
          const ps = spawnSync("/bin/ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" });
          expect(ps.status !== 0 || /^\s*Z/.test(ps.stdout), `process ${pid} is alive`).toBe(true);
        }
      } finally {
        if (nodeOptions === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = nodeOptions;
        if (existsSync(marker)) {
          for (const pid of JSON.parse(readFileSync(marker, "utf8")) as number[]) {
            try {
              process.kill(-pid, "SIGKILL");
            } catch {}
            try {
              process.kill(pid, "SIGKILL");
            } catch {}
          }
        }
        rmSync(root, { recursive: true, force: true });
        rmSync(build, { recursive: true, force: true });
      }
    });
  },
);
