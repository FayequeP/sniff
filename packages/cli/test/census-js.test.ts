import {
  existsSync,
  mkdirSync,
  mkdtempSync,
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

const require = createRequire(import.meta.url);
const vitestPackage =
  process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json"));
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
        reason: "Unsupported Vitest major version; Vitest 5 is required",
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
      { name: "zero", status: "passed", assertions: 0 },
      { name: "nested > two", status: "passed", assertions: 2 },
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
      tests: [{ name: "custom", assertions: 1 }],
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

  it("detects a sibling assertion loss when another test uses Chai", () => {
    const p = project("vitest");
    const source = `import { test, expect, assert } from 'vitest';
      test('sibling', () => { expect(1).toBe(1); expect(2).toBe(2); });
      test('chai', () => assert.equal(1, 1));`;
    p.write("sibling.test.js", source);
    const base = p.census("sibling.test.js");
    p.write("sibling.test.js", source.replace(" expect(2).toBe(2);", ""));
    const head = p.census("sibling.test.js");
    expect(base).toMatchObject({ state: "ok", tests: [{ assertions: 2 }, { assertions: null }] });
    expect(head).toMatchObject({ state: "ok", tests: [{ assertions: 1 }, { assertions: null }] });
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", test: "sibling" }),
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
      { name: "two", status: "passed", assertions: 2 },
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
      reason: "Jest Circus focus instrumentation did not run",
    });
  }, 30_000);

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
