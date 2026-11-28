import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import { runJsCensus } from "../src/census/js.js";
import { assertionEvidence } from "../src/census/js-attribution.js";

const require = createRequire(import.meta.url);
const vitestPackage =
  process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json"));
const chaiPackage = process.env.SNIFF_TEST_CHAI;
const roots: string[] = [];

function project(withChai = false) {
  const root = mkdtempSync(path.join(tmpdir(), "sniff-completion-"));
  roots.push(root);
  const cwd = path.join(root, "app");
  mkdirSync(path.join(cwd, "node_modules"), { recursive: true });
  symlinkSync(vitestPackage, path.join(cwd, "node_modules", "vitest"), "dir");
  if (withChai) symlinkSync(chaiPackage as string, path.join(cwd, "node_modules", "chai"), "dir");
  writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ type: "module" }));
  return {
    cwd,
    write(source: string) {
      writeFileSync(path.join(cwd, "sample.test.js"), source);
    },
    writeExtra(name: string, source: string) {
      writeFileSync(path.join(cwd, name), source);
    },
    census() {
      return runJsCensus({ root, cwd, files: ["app/sample.test.js"], runner: "vitest" });
    },
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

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
    p.write(source);
    const base = p.census();
    p.write(source.replace("onTestFinished(() => expect(1).toBe(1))", "onTestFinished(() => {})"));
    const head = p.census();
    expect(base).toMatchObject({
      state: "ok",
      tests: Array.from({ length: 7 }, () => ({ assertions: 1 })),
    });
    expect(head.state).toBe("ok");
    expect(head.tests.map(({ assertions }) => assertions)).toEqual([0, 1, 1, 1, 1, 1, 1]);
    expect(compareCensus(base, head, [])).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", test: "direct" }),
    );
  });

  it("does not trust shadowed imports or arbitrary member callback consumers", () => {
    const p = project();
    p.write(`import { test, expect, onTestFinished as finish } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('shadowed', () => { const finish = (fn) => setTimeout(fn, 5); finish(() => expect(1).toBe(1)); });
      test('member', () => { const other = { onTestFinished: (fn) => setTimeout(fn, 5) }; other.onTestFinished(() => expect(1).toBe(1)); });
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "earlier", assertions: 1 },
        { name: "shadowed", assertions: null },
        { name: "member", assertions: null },
        { name: "later", assertions: null },
      ],
    });
    p.write(`import { test, expect } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('member alias', () => { const other = { onTestFinished: (fn) => setTimeout(fn, 5) }; const check = () => expect(1).toBe(1); other.onTestFinished(check); });
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "earlier", assertions: 1 },
        { name: "member alias", assertions: null },
        { name: "later", assertions: null },
      ],
    });
    p.write(`import { test, expect, onTestFinished as finish } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('method shadow', () => { const holder = { run(finish) { finish(() => expect(1).toBe(1)); } }; holder.run((fn) => setTimeout(fn, 5)); });
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "earlier", assertions: 1 },
        { name: "method shadow", assertions: null },
        { name: "later", assertions: null },
      ],
    });
    p.write(`import * as vitest from 'vitest';
      import { test, expect } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('shadowed namespace', () => { const vitest = { onTestFinished: (fn) => setTimeout(fn, 5) }; vitest.onTestFinished(() => expect(1).toBe(1)); });
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "earlier", assertions: 1 },
        { name: "shadowed namespace", assertions: null },
        { name: "later", assertions: null },
      ],
    });
    p.write(`import { test, expect } from 'vitest';
      test('earlier', () => expect(1).toBe(1));
      test('member', () => { const other = { onTestFinished: (fn) => setTimeout(fn, 5) }; other.onTestFinished(() => expect(1).toBe(1)); });
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "earlier", assertions: 1 },
        { name: "member", assertions: null },
        { name: "later", assertions: null },
      ],
    });
  });

  it("tracks work deferred again from a named completion callback", () => {
    const p = project();
    p.write(`import { test, expect, onTestFinished } from 'vitest';
      function cleanup() { setTimeout(() => expect(1).toBe(1), 5); }
      test('earlier', () => expect(1).toBe(1));
      test('producer', () => onTestFinished(cleanup));
      test('later', async () => { await new Promise((resolve) => setTimeout(resolve, 30)); expect(1).toBe(1); });`);
    expect(p.census()).toMatchObject({
      state: "ok",
      tests: [
        { name: "earlier", assertions: 1 },
        { name: "producer", assertions: null },
        { name: "later", assertions: null },
      ],
    });
  });

  it("does not trust mutable aliases or another package named Vitest", () => {
    const p = project();
    p.write(`import { test, expect, onTestFinished } from 'vitest';
      let finish = onTestFinished; finish = (fn) => setTimeout(fn, 5);
      test('mutable', () => finish(() => expect(1).toBe(1)));`);
    expect(assertionEvidence(path.join(p.cwd, "sample.test.js"), p.cwd)?.delayed).toEqual([0]);
    const nested = path.join(p.cwd, "nested");
    mkdirSync(path.join(nested, "node_modules", "vitest"), { recursive: true });
    writeFileSync(path.join(nested, "node_modules", "vitest", "package.json"), "{}");
    const file = path.join(nested, "sample.test.js");
    writeFileSync(
      file,
      `import { onTestFinished } from 'vitest';
      test('different package', () => onTestFinished(() => expect(1).toBe(1)));`,
    );
    expect(assertionEvidence(file, p.cwd)?.delayed).toEqual([0]);
    p.write(`import * as vitest from 'vitest';
      import { onTestFinished } from 'vitest';
      vitest.vi.spyOn(vitest, 'onTestFinished').mockImplementation((fn) => setTimeout(fn, 5));
      test('spy', () => onTestFinished(() => expect(1).toBe(1)));`);
    expect(assertionEvidence(path.join(p.cwd, "sample.test.js"), p.cwd)?.delayed).toEqual([0]);
    p.write(`import * as vitest from 'vitest';
      import { onTestFinished, should } from 'vitest';
      const key = 'onTestFinished';
      vitest.vi.spyOn(vitest, key).mockImplementation((fn) => setTimeout(fn, 5));
      should();
      test('spy', () => onTestFinished(() => expect(1).toBe(1)));`);
    expect(assertionEvidence(path.join(p.cwd, "sample.test.js"), p.cwd)).toMatchObject({
      delayed: [0],
      shouldActivated: true,
    });
    p.write(`import { onTestFinished } from 'vitest';
      onTestFinished.other = (fn) => setTimeout(fn, 5);
      const key = 'other';
      test('computed', () => onTestFinished[key](() => expect(1).toBe(1)));`);
    expect(assertionEvidence(path.join(p.cwd, "sample.test.js"), p.cwd)?.delayed).toEqual([0]);
  });

  it.skipIf(!chaiPackage)(
    "attributes activated external Chai should users without hiding siblings",
    () => {
      const p = project(true);
      const source = `import { test, expect } from 'vitest';
      import { should as install } from 'chai';
      const activate = install;
      activate();
      test('chai user', () => (1).should.equal(1));
      test('sibling', () => expect(1).toBe(1));`;
      p.write(source);
      const base = p.census();
      p.write(source.replace("() => expect(1).toBe(1)", "() => {}"));
      const head = p.census();
      expect(base).toMatchObject({ state: "ok", tests: [{ assertions: null }, { assertions: 1 }] });
      expect(head).toMatchObject({ state: "ok", tests: [{ assertions: null }, { assertions: 0 }] });
      expect(compareCensus(base, head, [])).toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", test: "sibling" }),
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
        { name: "sibling", assertions: 1 },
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
        { name: "sibling", assertions: 1 },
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
        { name: "sibling", assertions: 1 },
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
        { name: "sibling", assertions: 1 },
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
        { name: "lookalike", assertions: 0 },
        { name: "sibling", assertions: 1 },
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
        { name: "lookalike", assertions: 0 },
        { name: "sibling", assertions: 1 },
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
        { name: "sibling", assertions: 1 },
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
        { name: "sibling", assertions: 1 },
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
        { name: "sibling", assertions: 1 },
        { name: "lookalike", assertions: 1 },
        { name: "shadowed", assertions: 1 },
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
        { name: "sibling", assertions: 1 },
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
        { name: "shadowed", assertions: 1 },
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
        { name: "sibling", assertions: 1 },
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
        { name: "sibling", assertions: 1 },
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
        { name: "sibling", assertions: 1 },
      ],
    });
  });

  it.skipIf(!chaiPackage)(
    "does not mistake an inactive or shadowed Chai installer for activation",
    () => {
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
          { name: "shadowed installer", assertions: 0 },
          { name: "lookalike", assertions: 0 },
          { name: "sibling", assertions: 1 },
        ],
      });
    },
  );
});
