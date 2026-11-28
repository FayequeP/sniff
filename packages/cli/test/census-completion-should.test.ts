import {
  constants,
  cpSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runJsCensus } from "../src/census/js.js";
import { runCheck } from "../src/check.js";
import type { Verdict } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const require = createRequire(import.meta.url);
const vitestPackage =
  process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json"));
const chaiPackage = process.env.SNIFF_TEST_CHAI;
const repos: Repo[] = [];

function copyPackage(source: string, destination: string) {
  const physical = realpathSync(source);
  cpSync(physical, destination, { recursive: true, mode: constants.COPYFILE_FICLONE });
  const dependencies = path.join(destination, "node_modules");
  mkdirSync(dependencies, { recursive: true });
  for (const name of readdirSync(path.dirname(physical))) {
    if (name === path.basename(physical) || name === ".bin") continue;
    const dependency = path.join(path.dirname(physical), name);
    const target = path.join(dependencies, name);
    if (
      statSync(dependency, { throwIfNoEntry: false })?.isDirectory() &&
      !statSync(target, { throwIfNoEntry: false })
    ) {
      symlinkSync(realpathSync(dependency), target, "dir");
    }
  }
}

function project(withChai = false) {
  const repo = createRepo();
  repos.push(repo);
  const root = repo.dir;
  const cwd = path.join(root, "app");
  mkdirSync(path.join(cwd, "node_modules"), { recursive: true });
  symlinkSync(vitestPackage, path.join(cwd, "node_modules", "vitest"), "dir");
  if (withChai) symlinkSync(chaiPackage as string, path.join(cwd, "node_modules", "chai"), "dir");
  repo.write(".gitignore", "node_modules/\n");
  writeFileSync(
    path.join(cwd, "package.json"),
    JSON.stringify({
      type: "module",
      scripts: { test: "vitest" },
      devDependencies: { vitest: "*" },
    }),
  );
  return {
    cwd,
    write(source: string) {
      writeFileSync(path.join(cwd, "sample.test.js"), source);
    },
    writeExtra(name: string, source: string) {
      mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
      writeFileSync(path.join(cwd, name), source);
    },
    census() {
      return runJsCensus({ root, cwd, files: ["app/sample.test.js"], runner: "vitest" });
    },
    check(before: string, after: string, name = "sample.test.js") {
      const runner = path.join(cwd, "node_modules", "vitest");
      rmSync(runner, { force: true });
      copyPackage(vitestPackage, runner);
      if (withChai) {
        const chai = path.join(cwd, "node_modules", "chai");
        rmSync(chai, { force: true });
        copyPackage(chaiPackage as string, chai);
      }
      const target = path.join(cwd, name);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, before);
      const base = repo.commit("base");
      writeFileSync(target, after);
      return runCheck({ cwd, base, mutation: false });
    },
  };
}

afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});

function expectFloatingWarning(verdict: Verdict, name: string) {
  expect(verdict.status, JSON.stringify(verdict)).toBe("pass");
  expect(verdict.census).toMatchObject({ base: { state: "ok" }, head: { state: "ok" } });
  for (const side of ["base", "head"] as const) {
    expect(verdict.census?.[side].tests.find((test) => test.name === "earlier")?.assertions).toBe(
      1,
    );
    expect(verdict.census?.[side].tests.find((test) => test.name === name)?.status).toBe("passed");
  }
  const before = verdict.census?.base.tests.find((test) => test.name === name)?.assertions;
  const after = verdict.census?.head.tests.find((test) => test.name === name)?.assertions;
  expect(before).not.toBeNull();
  expect(after).not.toBeNull();
  expect(before as number).toBeGreaterThan(after as number);
  expect(verdict.weakening).toContainEqual(
    expect.objectContaining({ rule: "assertions_removed", severity: "warning", test: name }),
  );
  expect(verdict.weakening).not.toContainEqual(
    expect.objectContaining({ rule: "assertions_removed", severity: "error", test: name }),
  );
}

describe("completion hooks and Chai should attribution", { timeout: 120_000 }, () => {
  it("counts genuine imported hooks, including aliases, and blocks a lost assertion", () => {
    const p = project();
    const source = `import * as vitest from 'vitest';
      import { test, expect, onTestFinished, onTestFinished as finish } from 'vitest';
      const end = finish;
      test('direct', () => onTestFinished(() => expect(1).toBe(1)));
      test('alias', () => finish(() => expect(1).toBe(1)));
      test('namespace', () => vitest.onTestFinished(() => expect(1).toBe(1)));
      test('const alias', () => end(() => expect(1).toBe(1)));
      test('local alias', () => { const done = finish; done(() => expect(1).toBe(1)); });
      test('callback alias', () => { const check = () => expect(1).toBe(1); finish(check); });
      test('sibling', () => expect(1).toBe(1));`;
    const verdict = p.check(
      source,
      source.replace("onTestFinished(() => expect(1).toBe(1))", "onTestFinished(() => {})"),
    );
    expect(verdict.census?.base).toMatchObject({
      state: "ok",
      tests: Array.from({ length: 7 }, () => ({ assertions: 1 })),
    });
    expect(verdict.census?.head.state).toBe("ok");
    expect(verdict.census?.head.tests.map(({ assertions }) => assertions)).toEqual([
      0, 1, 1, 1, 1, 1, 1,
    ]);
    expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error", test: "direct" }),
    );
  });

  it("does not trust shadowed imports or arbitrary member callback consumers", () => {
    const sources = [
      `import { test, expect, onTestFinished as finish } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('shadowed', () => { const finish = (fn) => setTimeout(fn, 5); finish(() => expect(1).toBe(1)); });
      test('member', () => { const other = { onTestFinished: (fn) => setTimeout(fn, 5) }; other.onTestFinished(() => expect(1).toBe(1)); });
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`,
      `import { test, expect } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('member alias', () => { const other = { onTestFinished: (fn) => setTimeout(fn, 5) }; const check = () => expect(1).toBe(1); other.onTestFinished(check); });
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`,
      `import { test, expect, onTestFinished as finish } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('method shadow', () => { const holder = { run(finish) { finish(() => expect(1).toBe(1)); } }; holder.run((fn) => setTimeout(fn, 5)); });
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`,
      `import * as vitest from 'vitest';
      import { test, expect } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('shadowed namespace', () => { const vitest = { onTestFinished: (fn) => setTimeout(fn, 5) }; vitest.onTestFinished(() => expect(1).toBe(1)); });
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`,
      `import { test, expect } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('member', () => { const other = { onTestFinished: (fn) => setTimeout(fn, 5) }; other.onTestFinished(() => expect(1).toBe(1)); });
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`,
    ];
    for (const source of sources) {
      const head = source.replaceAll("setTimeout(fn, 5)", "setTimeout(() => {}, 5)");
      expect(head).not.toBe(source);
      expectFloatingWarning(project().check(source, head), "later");
    }
  });

  it("tracks work deferred again from a named completion callback", () => {
    const source = `import { test, expect, onTestFinished } from 'vitest';
      function cleanup() { setTimeout(() => expect(1).toBe(1), 5); }
      test('earlier', () => expect(1).toBe(1));
      test('producer', () => onTestFinished(cleanup));
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`;
    const head = source.replace(
      "setTimeout(() => expect(1).toBe(1), 5)",
      "setTimeout(() => {}, 5)",
    );
    expect(head).not.toBe(source);
    expectFloatingWarning(project().check(source, head), "later");
  });

  it("does not trust mutable aliases or another package named Vitest", () => {
    const mutable = `import { test, expect, onTestFinished } from 'vitest';
      let finish = onTestFinished; finish = (fn) => setTimeout(fn, 5);
      test('earlier', () => expect(1).toBe(1));
      test('mutable', () => finish(() => expect(1).toBe(1)));
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`;
    expectFloatingWarning(
      project().check(mutable, mutable.replace("setTimeout(fn, 5)", "setTimeout(() => {}, 5)")),
      "later",
    );

    const nested = project();
    nested.writeExtra(
      "nested/node_modules/vitest/package.json",
      JSON.stringify({ name: "vitest", type: "module", exports: "./index.js" }),
    );
    nested.writeExtra(
      "nested/node_modules/vitest/index.js",
      "export function onTestFinished(fn) { setTimeout(fn, 5); }\n",
    );
    const different = `import { test, expect, onTestFinished } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('different package', () => onTestFinished(() => expect(1).toBe(1)));
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`;
    const differentHead = different.replace(
      "onTestFinished(() => expect(1).toBe(1))",
      "onTestFinished(() => {})",
    );
    const differentVerdict = nested.check(different, differentHead, "nested/sample.test.js");
    expect(differentVerdict.status, JSON.stringify(differentVerdict)).toBe("pass");
    expect(
      differentVerdict.census?.base.tests.find((test) => test.name === "different package")
        ?.assertions,
    ).toBe(1);
    expect(
      differentVerdict.census?.head.tests.find((test) => test.name === "different package")
        ?.assertions,
    ).toBe(0);
    expect(differentVerdict.weakening).toContainEqual(
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "warning",
        test: "different package",
      }),
    );
    expect(differentVerdict.weakening).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );
  });

  it("reports unverified census when Vitest's ESM namespace cannot be spied on", () => {
    const spy = `import * as vitest from 'vitest';
      import { test, expect, onTestFinished } from 'vitest';
      vitest.vi.spyOn(vitest, 'onTestFinished').mockImplementation((fn) => setTimeout(fn, 5));
      test('spy', () => onTestFinished(() => expect(1).toBe(1)));`;
    const computedSpy = `import * as vitest from 'vitest';
      import { test, expect, onTestFinished, should } from 'vitest';
      const key = 'onTestFinished';
      vitest.vi.spyOn(vitest, key).mockImplementation((fn) => setTimeout(fn, 5));
      should();
      test('spy', () => onTestFinished(() => expect(1).toBe(1)));`;
    for (const source of [spy, computedSpy]) {
      const verdict = project().check(source, `${source}\n`);
      expect(verdict).toMatchObject({ status: "error", error: { code: "census_unverified" } });
      expect(verdict.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
      );
    }
  });

  it("warns about a computed member of onTestFinished", () => {
    const computed = `import { test, expect, onTestFinished } from 'vitest';
      onTestFinished.other = (fn) => setTimeout(fn, 5);
      const key = 'other';
      test('earlier', () => expect(1).toBe(1));
      test('computed', () => onTestFinished[key](() => expect(1).toBe(1)));
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`;
    expectFloatingWarning(
      project().check(computed, computed.replace("setTimeout(fn, 5)", "setTimeout(() => {}, 5)")),
      "later",
    );
  });

  it.skipIf(!chaiPackage)(
    "warns for sibling losses beside activated external Chai should users",
    () => {
      const p = project(true);
      const source = `import { test, expect } from 'vitest';
      import { should as install } from 'chai';
      const activate = install;
      activate();
      test('chai user', () => (1).should.equal(1));
      test('sibling', () => expect(1).toBe(1));`;
      const verdict = p.check(source, source.replace("() => expect(1).toBe(1)", "() => {}"));
      expect(verdict.census?.base).toMatchObject({
        state: "ok",
        tests: [{ assertions: null }, { assertions: null }],
      });
      expect(verdict.census?.head).toMatchObject({
        state: "ok",
        tests: [{ assertions: null }, { assertions: null }],
      });
      expect(verdict.status, JSON.stringify(verdict)).toBe("pass");
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertions_removed",
          severity: "warning",
          test: "sibling",
        }),
      );
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "assertion_count_unverified",
          severity: "warning",
          tests: expect.arrayContaining(["chai user", "sibling"]),
        }),
      );
    },
  );

  it("attributes Vitest-provided Chai should activation in a test", () => {
    const p = project();
    p.write(`import { test, expect, should as install } from 'vitest';
      test('activate', () => install());
      test('chai user', () => (1).should.equal(1));
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "activate" },
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
  });

  it("attributes module-level Vitest Chai and locally called assertion helpers", () => {
    const p = project();
    p.write(`import { test, expect, should } from 'vitest';
      should();
      function check() { (1).should.equal(1); }
      test('chai user', () => check());
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
  });

  it.skipIf(!chaiPackage)("attributes Chai namespace activation and computed should access", () => {
    const p = project(true);
    p.write(`import { test, expect } from 'vitest';
      import * as chai from 'chai';
      const activate = chai.should;
      activate();
      function check() { (1)['should'].equal(1); }
      test('chai user', () => check());
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
  });

  it.skipIf(!chaiPackage)("tracks should installed by a local module initializer", () => {
    const p = project(true);
    p.writeExtra("install.mjs", `import { should } from 'chai'; should();`);
    p.write(`import './install.mjs';
      import { test, expect } from 'vitest';
      test('chai user', () => (1).should.equal(1));
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
    p.writeExtra(
      "install.mjs",
      `import { should } from 'chai'; export function unused() { should(); }`,
    );
    p.write(`import './install.mjs';
      import { test, expect } from 'vitest';
      const facade = { should: { equal: () => true } };
      test('lookalike', () => facade.should.equal(1));
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "lookalike", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
    p.writeExtra(
      "install.mjs",
      `import { should } from 'chai'; export function unused() { should(); } export function value() { return 1; }`,
    );
    p.write(`import { value } from './install.mjs'; value();
      import { test, expect } from 'vitest';
      const facade = { should: { equal: () => true } };
      test('lookalike', () => facade.should.equal(1));
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "lookalike", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
    p.writeExtra(
      "install.mjs",
      `import { should } from 'chai'; export function install() { should(); } export function value() { return 1; }`,
    );
    p.write(`import { install } from './install.mjs';
      import { test, expect } from 'vitest';
      install();
      test('chai user', () => (1).should.equal(1));
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
    p.write(`import * as helper from './install.mjs';
      import { test, expect } from 'vitest';
      const enable = helper.install;
      enable();
      test('chai user', () => (1).should.equal(1));
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
  });

  it.skipIf(!chaiPackage)("attributes should users imported from a local helper", () => {
    const p = project(true);
    p.writeExtra(
      "check.mjs",
      `export function check() { (1).should.equal(1); }
      export function value() { return 1; }`,
    );
    p.write(`import { should } from 'chai';
      import { check, value } from './check.mjs';
      import { test, expect } from 'vitest';
      should();
      const fake = { check: () => 1 };
      test('chai user', () => check());
      test('sibling', () => expect(value()).toBe(1));
      test('lookalike', () => expect(fake.check()).toBe(1));
      test('shadowed', () => { const check = () => 1; expect(check()).toBe(1); });`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
        { name: "lookalike", assertions: null },
        { name: "shadowed", assertions: null },
      ],
    });
    p.write(`import { should } from 'chai';
      import * as helper from './check.mjs';
      import { test, expect } from 'vitest';
      should();
      const run = helper.check;
      test('chai user', () => run());
      test('sibling', () => expect(helper.value()).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
    p.write(`import { should } from 'chai';
      import { test, expect } from 'vitest';
      should();
      function check() { (1).should.equal(1); }
      test('chai user', () => check());
      test('shadowed', () => { const check = () => 1; expect(check()).toBe(1); });`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "shadowed", assertions: null },
      ],
    });
  });

  it.skipIf(!chaiPackage)("recognizes Chai's side-effect registration entry point", () => {
    const p = project(true);
    p.write(`import 'chai/register-should.js';
      import { test, expect } from 'vitest';
      test('chai user', () => (1).should.equal(1));
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
  });

  it.skipIf(!chaiPackage)("attributes should users from CommonJS helper exports", () => {
    const p = project(true);
    p.writeExtra(
      "check.cjs",
      `exports.check = () => (1).should.equal(1); exports.value = () => 1;`,
    );
    p.write(`import { should } from 'chai';
      import { createRequire } from 'node:module';
      import { test, expect } from 'vitest';
      const require = createRequire(import.meta.url);
      const { check, value } = require('./check.cjs');
      should();
      test('chai user', () => check());
      test('sibling', () => expect(value()).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
  });

  it.skipIf(!chaiPackage)("recognizes Chai's legacy capitalized installer", () => {
    const p = project(true);
    p.write(`import chai from 'chai';
      import { test, expect } from 'vitest';
      chai.Should();
      test('chai user', () => (1).should.equal(1));
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "chai user", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
  });

  it.skipIf(!chaiPackage)("masks inactive or shadowed Chai installers at file scope", () => {
    const p = project(true);
    p.write(`import { test, expect } from 'vitest';
      import { should as install } from 'chai';
      const facade = { should: { equal: () => true } };
      test('shadowed installer', () => { const install = () => {}; install(); });
      test('lookalike', () => facade.should.equal(1));
      test('sibling', () => expect(1).toBe(1));`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "shadowed installer", assertions: null },
        { name: "lookalike", assertions: null },
        { name: "sibling", assertions: null },
      ],
    });
  });
});
