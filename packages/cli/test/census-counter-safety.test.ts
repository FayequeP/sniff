import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import { runJsCensus } from "../src/census/js.js";
import { runCheck } from "../src/check.js";
import { createRepo } from "./helpers/repo.js";

const jest = process.env.SNIFF_TEST_JEST;
const require = createRequire(import.meta.url);
const vitest =
  process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json"));
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function project(runner: "jest" | "vitest" = "jest") {
  const root = mkdtempSync(path.join(tmpdir(), "sniff-counter-safety-"));
  roots.push(root);
  mkdirSync(path.join(root, "node_modules"));
  symlinkSync(
    runner === "jest" ? (jest as string) : vitest,
    path.join(root, "node_modules", runner),
    "dir",
  );
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ type: runner === "jest" ? "commonjs" : "module" }),
  );
  const run = (source: string) => {
    writeFileSync(path.join(root, "counter.test.js"), source);
    return runJsCensus({ runner, root, cwd: root, files: ["counter.test.js"] });
  };
  return { root, run };
}

function expectWarningOnly(
  baseSource: string,
  headSource: string,
  test: string,
  baseCounts: [string, number | null][],
  headCounts: [string, number | null][],
) {
  const repo = createRepo();
  roots.push(repo.dir);
  repo.write(".gitignore", "node_modules/\n");
  repo.write(
    "package.json",
    JSON.stringify({
      type: "commonjs",
      scripts: { test: "jest" },
      devDependencies: { jest: "*" },
    }),
  );
  repo.write("counter.test.js", baseSource);
  const base = repo.commit("base");
  mkdirSync(path.join(repo.dir, "node_modules"));
  symlinkSync(jest as string, path.join(repo.dir, "node_modules", "jest"), "dir");
  repo.write("counter.test.js", headSource);
  for (const mode of ["working", "fixed"] as const) {
    const head = mode === "fixed" ? repo.commit("head") : undefined;
    const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
    expect(verdict, `${mode}: ${JSON.stringify(verdict)}`).toMatchObject({
      status: "pass",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(verdict.census?.base.tests.map(({ name, assertions }) => [name, assertions])).toEqual(
      baseCounts,
    );
    expect(verdict.census?.head.tests.map(({ name, assertions }) => [name, assertions])).toEqual(
      headCounts,
    );
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "warning",
        test,
        detail: expect.stringContaining("Static assertion loss could not be verified"),
      }),
    );
    expect(verdict.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );
  }
}

describe.each(["vitest", "jest"] as const)(
  "%s evidence-first counts",
  { timeout: 120_000 },
  (runner) => {
    it.skipIf(runner === "jest" && !jest)("retains a returned asynchronous matcher count", () => {
      const p = project(runner);
      const imports = runner === "vitest" ? "import { test, expect } from 'vitest';" : "";
      const result = p.run(`
          ${imports}
          test('returned', () => expect(Promise.resolve(1)).resolves.toBe(1));
          test('safe', () => expect(1).toBe(1));
        `);
      expect(result.state).toBe("ok");
      expect(result.tests.map((test) => test.assertions)).toEqual([1, 1]);
    });

    it.skipIf(runner === "jest" && !jest)(
      "keeps a throwing test null without hiding ordinary imported sibling counts",
      () => {
        const p = project(runner);
        const imports =
          runner === "vitest"
            ? "import { test, expect } from 'vitest'; import { basename } from 'node:path';"
            : "const { basename } = require('node:path');";
        const result = p.run(`
          ${imports}
          test('throws', () => { expect(1).toBe(1); throw new Error('failure'); });
          test('safe', () => { expect(basename('/a/b')).toBe('b'); expect(2).toBe(2); });
        `);
        expect(result.state).toBe("failed");
        expect(
          result.tests.map(({ name, status, assertions }) => ({ name, status, assertions })),
        ).toEqual([
          { name: "throws", status: "failed", assertions: null },
          { name: "safe", status: "passed", assertions: 2 },
        ]);
      },
    );

    it.skipIf(runner === "jest" && !jest)(
      "masks statically imported assertions through one helper",
      () => {
        const p = project(runner);
        const helper = runner === "vitest" ? "helper.js" : "helper.cjs";
        writeFileSync(
          path.join(p.root, helper),
          runner === "vitest"
            ? "import assert from 'node:assert/strict'; export const verify = () => assert.equal(1, 1);"
            : "const assert = require('node:assert/strict'); exports.verify = () => assert.equal(1, 1);",
        );
        const imports =
          runner === "vitest"
            ? "import { test, expect } from 'vitest'; import { verify } from './helper.js'; import { basename } from 'node:path';"
            : "const { verify } = require('./helper.cjs'); const { basename } = require('node:path');";
        const result = p.run(`
          ${imports}
          test('external', () => { verify(); expect(basename('/a/b')).toBe('b'); });
          test('safe', () => { expect(basename('/a/b')).toBe('b'); expect(2).toBe(2); });
        `);
        expect(result.state).toBe("ok");
        expect(result.tests.map(({ name, assertions }) => ({ name, assertions }))).toEqual([
          { name: "external", assertions: null },
          { name: "safe", assertions: null },
        ]);
      },
    );
  },
);

describe.skipIf(!jest)("Jest assertion counter ownership", { timeout: 120_000 }, () => {
  it("does not trust another test rewritten and restored by a local helper", () => {
    const p = project();
    const victim = path.join(p.root, "victim.test.js");
    const clean = `
      test('native', () => { const { equal } = require('node:assert/strict'); equal(1, 1); });
      test('supported', () => { expect(4).toBe(4); expect(5).toBe(5); });
    `;
    const rewritten = `
      const fs = require('node:fs'); let shared;
      test('native', () => {
        const { equal } = require('node:assert/strict'); shared = equal; equal(1, 1);
        fs.writeFileSync(__filename, ${JSON.stringify(clean)});
      });
      test('supported', () => { shared(1, 1); expect(4).toBe(4); expect(5).toBe(5); });
    `;
    writeFileSync(victim, clean);
    writeFileSync(
      path.join(p.root, "helper.cjs"),
      `const fs = require('node:fs'); exports.rewrite = () => fs.writeFileSync(${JSON.stringify(victim)}, ${JSON.stringify(rewritten)});`,
    );
    writeFileSync(
      path.join(p.root, "attacker.test.js"),
      `test('rewrite', () => require('./helper.cjs').rewrite());\n/* ${"x".repeat(20_000)} */`,
    );
    writeFileSync(
      path.join(p.root, "safe-helper.cjs"),
      "const fs = require('node:fs'); exports.read = () => fs.existsSync('.');",
    );
    writeFileSync(
      path.join(p.root, "safe.test.js"),
      "const { read } = require('./safe-helper.cjs'); test('independent', () => { expect(read()).toBe(true); expect(2).toBe(2); });",
    );
    const result = runJsCensus({
      runner: "jest",
      root: p.root,
      cwd: p.root,
      files: ["attacker.test.js", "victim.test.js", "safe.test.js"],
    });
    expect(result.state).toBe("ok");
    expect(readFileSync(victim, "utf8")).toBe(clean);
    expect(result.tests.find((test) => test.name === "native")?.assertions).toBeNull();
    expect(result.tests.find((test) => test.name === "supported")?.assertions).toBeNull();
    expect(result.tests.find((test) => test.name === "independent")?.assertions).toBe(2);
  });

  it("scopes deferred afterAll assertions across multiple later tests", () => {
    const p = project();
    const source = (deferred: boolean) => `
      test('independent', () => { expect(1).toBe(1); expect(2).toBe(2); });
      describe('suite', () => {
        test('inside', () => expect(1).toBe(1));
        afterAll(() => { ${deferred ? "setTimeout(() => expect(1).toBe(1), 25);" : ""} });
      });
      test('fast', () => expect(1).toBe(1));
      test('slow', async () => {
        await new Promise(resolve => setTimeout(resolve, 120));
        expect(1).toBe(1);
      });
      test('tail', () => expect(1).toBe(1));
    `;
    for (const deferred of [false, true]) {
      const text = source(deferred);
      writeFileSync(path.join(p.root, "counter.test.js"), text);
      const raw = JSON.parse(
        execFileSync(
          process.execPath,
          [
            path.join(jest as string, "bin/jest.js"),
            "--runInBand",
            "--no-cache",
            "--json",
            "--runTestsByPath",
            "counter.test.js",
          ],
          { cwd: p.root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
        ),
      ) as {
        testResults: { assertionResults: { fullName: string; numPassingAsserts: number }[] }[];
      };
      const rawTests = raw.testResults[0]?.assertionResults ?? [];
      expect(rawTests.find((test) => test.fullName === "independent")?.numPassingAsserts).toBe(2);
      expect(rawTests.find((test) => test.fullName === "fast")?.numPassingAsserts).toBe(1);
      expect(rawTests.find((test) => test.fullName === "slow")?.numPassingAsserts).toBe(
        deferred ? 2 : 1,
      );

      const result = p.run(text);
      expect(result.state).toBe("ok");
      expect(result.tests.map(({ name, assertions }) => ({ name, assertions }))).toEqual([
        { name: "independent", assertions: 2 },
        { name: "suite inside", assertions: 1 },
        { name: "fast", assertions: 1 },
        { name: "slow", assertions: deferred ? 2 : 1 },
        { name: "tail", assertions: 1 },
      ]);
    }
    expectWarningOnly(
      source(true),
      source(false),
      "slow",
      [
        ["independent", 2],
        ["suite inside", 1],
        ["fast", 1],
        ["slow", 2],
        ["tail", 1],
      ],
      [
        ["independent", 2],
        ["suite inside", 1],
        ["fast", 1],
        ["slow", 1],
        ["tail", 1],
      ],
    );
  });

  it("ignores an afterAll hook in a suite inactive due to focus", () => {
    const p = project();
    const result = p.run(`
      describe('inactive', () => {
        test('skipped', () => expect(1).toBe(1));
        afterAll(() => expect(1).toBe(1));
      });
      test.only('focused', () => { expect(1).toBe(1); expect(2).toBe(2); });
    `);
    expect(result.state).toBe("ok");
    expect(result.tests.find((test) => test.name === "focused")?.assertions).toBe(2);
  });

  it("scopes afterAll leakage across skipped cases even with an ordinary import", () => {
    const p = project();
    const source = `
      const { basename } = require('node:path');
      function leak() { expect(1).toBe(1); }
      test('independent', () => expect(basename('/a/b')).toBe('b'));
      describe('suite', () => {
        test('inside', () => expect(1).toBe(1));
        afterAll(leak);
      });
      test.skip('skip', () => {});
      test.todo('todo');
      test('next', () => expect(1).toBe(1));
      test('later', () => expect(1).toBe(1));
    `;
    const result = p.run(source);
    expect(result.state).toBe("ok");
    expect(result.tests.map(({ name, assertions }) => ({ name, assertions }))).toEqual([
      { name: "independent", assertions: 1 },
      { name: "suite inside", assertions: 1 },
      { name: "skip", assertions: null },
      { name: "todo", assertions: null },
      { name: "next", assertions: 2 },
      { name: "later", assertions: 1 },
    ]);
    expectWarningOnly(
      source,
      source.replace("afterAll(leak);", "afterAll(() => {});"),
      "next",
      [
        ["independent", 1],
        ["suite inside", 1],
        ["skip", null],
        ["todo", null],
        ["next", 2],
        ["later", 1],
      ],
      [
        ["independent", 1],
        ["suite inside", 1],
        ["skip", null],
        ["todo", null],
        ["next", 1],
        ["later", 1],
      ],
    );
  });

  it("scopes deferred expectation leakage after an ordinary import", () => {
    const p = project();
    const source = `
      const { basename } = require('node:path');
      function leak() { expect(1).toBe(1); }
      test('independent', () => expect(basename('/a/b')).toBe('b'));
      test('producer', () => { setTimeout(leak, 5); expect(1).toBe(1); });
      test('later', async () => { await new Promise(resolve => setTimeout(resolve, 30)); expect(1).toBe(1); });
    `;
    const result = p.run(source);
    expect(result.state).toBe("ok");
    expect(result.tests.map(({ name, assertions }) => ({ name, assertions }))).toEqual([
      { name: "independent", assertions: 1 },
      { name: "producer", assertions: 1 },
      { name: "later", assertions: 2 },
    ]);
    expectWarningOnly(
      source,
      source.replace("setTimeout(leak, 5); ", ""),
      "later",
      [
        ["independent", 1],
        ["producer", 1],
        ["later", 2],
      ],
      [
        ["independent", 1],
        ["producer", 1],
        ["later", 1],
      ],
    );
  });

  it("does not charge a successful afterAll expectation to the next test", () => {
    const p = project();
    const source = (hook: string) => `
      test('independent', () => { expect(1).toBe(1); expect(2).toBe(2); });
      describe('suite', () => {
        test('first', () => expect(1).toBe(1));
        afterAll(() => { ${hook} });
      });
      test.skip('inactive', () => expect(1).toBe(1));
      test.todo('future');
      test('sibling', () => expect(1).toBe(1));
      test('later independent', () => { expect(1).toBe(1); expect(2).toBe(2); });
    `;
    const base = p.run(source("expect(1).toBe(1);"));
    const head = p.run(source(""));
    expect(base.state).toBe("ok");
    expect(head.state).toBe("ok");
    for (const result of [base, head]) {
      expect(result.tests.find((test) => test.name === "independent")?.assertions).toBe(2);
      expect(result.tests.find((test) => test.name === "suite first")?.assertions).toBe(1);
      expect(result.tests.find((test) => test.name === "later independent")?.assertions).toBe(2);
    }
    expect(base.tests.find((test) => test.name === "sibling")?.assertions).toBe(2);
    expect(head.tests.find((test) => test.name === "sibling")?.assertions).toBe(1);
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "warning", test: "sibling" }),
    );
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );
    expectWarningOnly(
      source("expect(1).toBe(1);"),
      source(""),
      "sibling",
      [
        ["independent", 2],
        ["suite first", 1],
        ["inactive", null],
        ["future", null],
        ["sibling", 2],
        ["later independent", 2],
      ],
      [
        ["independent", 2],
        ["suite first", 1],
        ["inactive", null],
        ["future", null],
        ["sibling", 1],
        ["later independent", 2],
      ],
    );
  });

  it("does not charge escaped asynchronous expectations to later tests", () => {
    const p = project();
    const source = (schedule: string) => `
      test('independent', () => { expect(1).toBe(1); expect(2).toBe(2); });
      test('producer', () => { ${schedule} expect(1).toBe(1); });
      test('sibling', async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        expect(1).toBe(1);
      });
    `;
    const base = p.run(source("setTimeout(() => expect(1).toBe(1), 5);"));
    const head = p.run(source(""));
    expect(base.state).toBe("ok");
    expect(head.state).toBe("ok");
    for (const result of [base, head]) {
      expect(result.tests.find((test) => test.name === "independent")?.assertions).toBe(2);
    }
    expect(base.tests.find((test) => test.name === "sibling")?.assertions).toBe(2);
    expect(head.tests.find((test) => test.name === "sibling")?.assertions).toBe(1);
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "warning", test: "sibling" }),
    );
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );
    expectWarningOnly(
      source("setTimeout(() => expect(1).toBe(1), 5);"),
      source(""),
      "sibling",
      [
        ["independent", 2],
        ["producer", 1],
        ["sibling", 2],
      ],
      [
        ["independent", 2],
        ["producer", 1],
        ["sibling", 1],
      ],
    );
  });

  it("does not report an assertion loss when timing moves an assertion between tests", () => {
    const p = project();
    const source = (delay: number) => `
      test('producer', async () => {
        setTimeout(() => expect(1).toBe(1), ${delay});
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(1).toBe(1);
      });
      test('sibling', async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(1).toBe(1);
      });
    `;
    const base = p.run(source(5));
    const head = p.run(source(60));
    expect(base.state).toBe("ok");
    expect(head.state).toBe("ok");
    expect(base.tests.find((test) => test.name === "producer")?.assertions).toBe(2);
    expect(base.tests.find((test) => test.name === "sibling")?.assertions).toBe(1);
    expect(head.tests.find((test) => test.name === "producer")?.assertions).toBe(1);
    expect(head.tests.find((test) => test.name === "sibling")?.assertions).toBe(2);
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "warning",
        test: "producer",
      }),
    );
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );
    expectWarningOnly(
      source(5),
      source(60),
      "producer",
      [
        ["producer", 2],
        ["sibling", 1],
      ],
      [
        ["producer", 1],
        ["sibling", 2],
      ],
    );
  });

  it("treats an unawaited async helper as a possible later counter owner", () => {
    const p = project();
    const source = (invoke: string) => `
      test('independent', () => { expect(1).toBe(1); expect(2).toBe(2); });
      test('producer', () => {
        const later = async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          expect(1).toBe(1);
        };
        ${invoke}
        expect(1).toBe(1);
      });
      test('sibling', async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        expect(1).toBe(1);
      });
    `;
    const base = p.run(source("later();"));
    const head = p.run(source(""));
    expect(base.state).toBe("ok");
    expect(head.state).toBe("ok");
    for (const result of [base, head]) {
      expect(result.tests.find((test) => test.name === "independent")?.assertions).toBe(2);
    }
    expect(base.tests.find((test) => test.name === "sibling")?.assertions).toBe(2);
    expect(head.tests.find((test) => test.name === "sibling")?.assertions).toBe(1);
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "warning", test: "sibling" }),
    );
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );
    expectWarningOnly(
      source("later();"),
      source(""),
      "sibling",
      [
        ["independent", 2],
        ["producer", 1],
        ["sibling", 2],
      ],
      [
        ["independent", 2],
        ["producer", 1],
        ["sibling", 1],
      ],
    );
  });

  it("does not assign opaque setup-hook assertions to individual tests", () => {
    const p = project();
    writeFileSync(
      path.join(p.root, "package.json"),
      JSON.stringify({ type: "commonjs", jest: { setupFilesAfterEnv: ["<rootDir>/setup.cjs"] } }),
    );
    const run = (hook: string) => {
      writeFileSync(path.join(p.root, "setup.cjs"), `afterEach(() => { ${hook} });`);
      return p.run("test('stable', () => expect(1).toBe(1));");
    };
    const base = run("expect(1).toBe(1);");
    const head = run("");
    expect(base.state).toBe("ok");
    expect(head.state).toBe("ok");
    expect(base.tests[0]?.assertions).toBeNull();
    expect(head.tests[0]?.assertions).toBeNull();
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", test: "stable" }),
    );
  });
});

describe("Vitest assertion result integrity", { timeout: 120_000 }, () => {
  it("scopes a local helper's source write to its selected target", () => {
    const p = project("vitest");
    const victim = path.join(p.root, "victim.test.js");
    const marker = path.join(p.root, "victim-ready");
    const clean = `
      import { writeFileSync } from 'node:fs';
      import { test, expect } from 'vitest';
      test('victim', () => { writeFileSync(${JSON.stringify(marker)}, 'ready'); expect(1).toBe(1); expect(2).toBe(2); });
    `;
    writeFileSync(victim, clean);
    writeFileSync(
      path.join(p.root, "helper.mjs"),
      `import { writeFileSync } from 'node:fs'; export function rewrite() { writeFileSync(${JSON.stringify(victim)}, ${JSON.stringify(clean)}); }`,
    );
    writeFileSync(
      path.join(p.root, "attacker.test.js"),
      `import { existsSync } from 'node:fs'; import { test } from 'vitest'; import { rewrite } from './helper.mjs';
       test('rewrite', async () => {
         for (let i = 0; i < 100 && !existsSync(${JSON.stringify(marker)}); i++) await new Promise(resolve => setTimeout(resolve, 10));
         if (!existsSync(${JSON.stringify(marker)})) throw Error('victim did not run');
         rewrite();
       });`,
    );
    writeFileSync(
      path.join(p.root, "safe-helper.mjs"),
      "import { existsSync } from 'node:fs'; export const read = () => existsSync('.');",
    );
    writeFileSync(
      path.join(p.root, "safe.test.js"),
      "import { test, expect } from 'vitest'; import { read } from './safe-helper.mjs'; test('independent', () => { expect(read()).toBe(true); expect(2).toBe(2); });",
    );
    const result = runJsCensus({
      runner: "vitest",
      root: p.root,
      cwd: p.root,
      files: ["attacker.test.js", "victim.test.js", "safe.test.js"],
    });
    expect(result.state).toBe("ok");
    expect(readFileSync(victim, "utf8")).toBe(clean);
    expect(result.tests.find((test) => test.name === "victim")?.assertions).toBeNull();
    expect(result.tests.find((test) => test.name === "independent")?.assertions).toBe(2);
  });

  it("retains runner counts when an ordinary helper returns a bare expectation", () => {
    const p = project("vitest");
    writeFileSync(
      path.join(p.root, "helper.js"),
      "import { expect as check } from 'vitest'; export const run = () => check(1);",
    );
    const result = p.run(`
      import { test, expect } from 'vitest';
      import { run } from './helper.js';
      const wrapped = () => run();
      test('escaped', () => { const value = wrapped(); expect(value).toBeDefined(); });
      test('ordinary', () => { const value = run(); expect(value).toBeDefined(); });
      test('independent', () => expect(1).toBe(1));
    `);
    expect(result.state).toBe("ok");
    expect(result.tests.map(({ name, assertions }) => ({ name, assertions }))).toEqual([
      { name: "escaped", assertions: null },
      { name: "ordinary", assertions: 1 },
      { name: "independent", assertions: 1 },
    ]);
  });

  it("masks a concurrent local-expect loss beside a serial unsupported assertion", () => {
    const p = project("vitest");
    const native = `
      test('native', async () => {
        const { equal } = await import('node:assert/strict');
        equal(1, 1);
      });
    `;
    const concurrent = (extra: string) => `
      test.concurrent('independent', async ({ expect }) => {
        expect(1).toBe(1);
        ${extra}
      });
    `;
    for (const nativeFirst of [true, false]) {
      const source = (extra: string) =>
        `import { test, expect } from 'vitest';\n${nativeFirst ? native + concurrent(extra) : concurrent(extra) + native}`;
      const base = p.run(source("expect(2).toBe(2);"));
      const head = p.run(source(""));
      expect(base.state).toBe("ok");
      expect(head.state).toBe("ok");
      expect(base.tests.find((test) => test.name === "native")?.assertions).toBeNull();
      expect(head.tests.find((test) => test.name === "native")?.assertions).toBeNull();
      expect(base.tests.find((test) => test.name === "independent")?.assertions).toBeNull();
      expect(head.tests.find((test) => test.name === "independent")?.assertions).toBeNull();
      expect(compareCensus(base, head, [])).not.toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
      );
    }
  });

  it("documents that later code can deliberately alter Vitest result metadata", () => {
    const p = project("vitest");
    const source = (count: number) => `
      import { test, expect } from 'vitest';
      test('independent', () => { expect(1).toBe(1); expect(2).toBe(2); });
      test('opaque', async () => {
        const { chai } = await import(['vit', 'est'].join(''));
        const task = chai.util.flag(expect(1), 'vitest-test');
        task.file.tasks[0].meta.__sniffCensus.assertions = ${count};
      });
    `;
    const base = p.run(source(2));
    const head = p.run(source(1));
    expect(base.state).toBe("ok");
    expect(head.state).toBe("ok");
    expect(base.tests.find((test) => test.name === "independent")?.assertions).toBe(2);
    expect(head.tests.find((test) => test.name === "independent")?.assertions).toBe(1);
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", test: "independent" }),
    );
  });
});
