import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import { runJsCensus } from "../src/census/js.js";
import { assertionEvidence, matchAssertionEvidence } from "../src/census/js-attribution.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "sniff-owner-unit-"));
  roots.push(root);
  const file = path.join(root, "owner.test.js");
  const inspect = (source: string) => {
    writeFileSync(file, source);
    const evidence = assertionEvidence(file, root);
    if (!evidence) return null;
    const slots = evidence.events.filter((event) => event.kind === "test");
    const tests = slots.map((event) => ({
      identity: JSON.stringify(event.names),
      status: event.inactive ? "skipped" : "passed",
    }));
    const masks = matchAssertionEvidence(evidence, tests, "jest");
    return {
      cases: tests.map((test) => test.identity),
      inactive: tests.filter((test) => test.status === "skipped").map((test) => test.identity),
      owners: [...masks.owners].map((index) => tests[index]?.identity),
      unreliable: [...masks.unreliable].map((index) => tests[index]?.identity),
      sourceSafe: evidence.crossFileSafe,
      collectionUnsupported: evidence.collectionUnsupported,
    };
  };
  return { root, file, inspect };
}

const id = (name: string) => JSON.stringify([name]);

describe("assertion ownership evidence", () => {
  it("does not attribute unexecuted callbacks or skipped-suite hooks to siblings", () => {
    const { inspect } = fixture();
    const evidence = inspect(`
      test.skip('inactive', () => unknown());
      describe.skip('suite', () => {
        beforeAll(() => unknown());
        test('nested', () => unknown());
      });
      test.todo('future');
      test('clean', () => expect(1).toBe(1));
    `);
    expect(evidence).toMatchObject({
      cases: [id("inactive"), JSON.stringify(["suite", "nested"]), id("future"), id("clean")],
      inactive: [id("inactive"), JSON.stringify(["suite", "nested"]), id("future")],
      owners: [],
      unreliable: [],
      sourceSafe: true,
    });
  });

  it("propagates aliases and literal member access without contaminating siblings", () => {
    const { inspect } = fixture();
    const evidence = inspect(`
      test('external', () => {
        const namespace = { default: require('chai') };
        const key = 'assert';
        const { [key]: check } = namespace.default;
        const equal = check['equal'];
        equal(1, 1);
      });
      test('clean', () => { expect(1).toBe(1); expect(2).toBe(2); });
    `);
    expect(evidence).toMatchObject({
      cases: [id("external"), id("clean")],
      owners: [id("external")],
      unreliable: [],
      sourceSafe: true,
    });
  });

  it("limits shared escaped references to their writers and readers", () => {
    const { inspect } = fixture();
    const evidence = inspect(`
      let saved;
      test('captures', () => { saved = () => require('node:assert/strict').equal(1, 1); });
      test('calls', () => { saved(); expect(1).toBe(1); });
      test('clean', () => { expect(1).toBe(1); expect(2).toBe(2); });
    `);
    expect(evidence).toMatchObject({
      owners: [id("captures"), id("calls")],
      unreliable: [],
      sourceSafe: true,
    });
  });

  it("treats unknown callbacks as possible later interference", () => {
    const { inspect } = fixture();
    const evidence = inspect(`
      test('earlier', () => expect(1).toBe(1));
      test('opaque', () => unknown(() => expect(1).toBe(1)));
      test('later', () => expect(1).toBe(1));
    `);
    expect(evidence).toMatchObject({
      owners: [],
      unreliable: [id("opaque"), id("later")],
      sourceSafe: false,
    });
  });

  it("keeps counts observable when a scheduled callback is proven inert", () => {
    const { inspect } = fixture();
    const evidence = inspect(`
      test('producer', () => { setTimeout(() => 1, 5); expect(1).toBe(1); });
      test('later', () => expect(1).toBe(1));
    `);
    expect(evidence).toMatchObject({ owners: [], unreliable: [], sourceSafe: true });
  });

  it("does not treat unawaited promise matchers as synchronous", () => {
    const { inspect } = fixture();
    const evidence = inspect(`
      test('earlier', () => expect(1).toBe(1));
      test('producer', () => {
        const pending = new Promise((resolve) => setTimeout(resolve, 5));
        expect(pending).resolves.toBe(1);
      });
      test('later', () => expect(1).toBe(1));
    `);
    expect(evidence).toMatchObject({
      unreliable: [id("producer"), id("later")],
      sourceSafe: false,
    });
  });

  it("detects an unsupported library call hidden in module initialization", () => {
    const { root, inspect } = fixture();
    writeFileSync(
      path.join(root, "helper.cjs"),
      "exports.value = require('chai').assert.equal(1, 1);",
    );
    const evidence = inspect(`
      const { value } = require('./helper.cjs');
      test('clean', () => expect(1).toBe(1));
    `);
    expect(evidence).toMatchObject({ collectionUnsupported: true, owners: [] });
  });

  it("follows literal local CommonJS re-export chains", () => {
    const { root, inspect } = fixture();
    writeFileSync(path.join(root, "inner.cjs"), "module.exports = { default: require('chai') };");
    writeFileSync(
      path.join(root, "outer.cjs"),
      "exports.assert = require('./inner.cjs').default.assert;",
    );
    const evidence = inspect(`
      test('external', () => require('./outer.cjs').assert.equal(1, 1));
      test('clean', () => expect(1).toBe(1));
    `);
    expect(evidence).toMatchObject({ owners: [id("external")], unreliable: [], sourceSafe: true });
  });

  it("scopes CommonJS import namespace ownership to possible readers", () => {
    const { root, inspect } = fixture();
    writeFileSync(
      path.join(root, "helper.cjs"),
      "module.exports = { check: () => unknown(), default: { check: () => require('chai').assert.equal(1, 1) } };",
    );
    const evidence = inspect(`
      test('external', async () => { const m = await import('./helper.cjs'); m.default.check(); });
      test('later', () => expect(1).toBe(1));
    `);
    expect(evidence).toMatchObject({
      owners: [id("external")],
      unreliable: [],
      sourceSafe: true,
    });
  });
});

describe("evidence-first assertion ownership", () => {
  const masks = (root: string, file: string, names: string[], runner: "jest" | "vitest" = "jest") =>
    matchAssertionEvidence(
      assertionEvidence(file, root),
      names.map((name) => ({ identity: id(name), status: "passed" })),
      runner,
    );

  it("keeps unknown ordinary code numeric while scoping imported assertion owners", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      import ordinary from 'ordinary';
      import { strictEqual as check } from 'node:assert';
      test('external', () => { ordinary(); check(1, 1); });
      test('clean', () => { ordinary(); expect(1).toBe(1); });
    `,
    );
    const result = masks(root, file, ["external", "clean"]);
    expect([...result.owners]).toEqual([0]);
    expect([...result.unreliable]).toEqual([]);
  });

  it("tracks shared writers and readers beside an ordinary import", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      import ordinary from 'ordinary';
      let saved;
      test('writer', () => { saved = require('node:assert/strict').equal; ordinary(); });
      test('reader', () => saved(1, 1));
      test('clean', () => ordinary());
    `,
    );
    const result = masks(root, file, ["writer", "reader", "clean"]);
    expect([...result.owners]).toEqual([0, 1]);
  });

  it("propagates locally imported namespaces into shared readers", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      let shared;
      test('writer', async () => { const chai = await import('chai'); shared = chai; });
      test('reader', () => { shared.assert.equal(1, 1); expect(1).toBe(1); });
      test('clean', () => expect(1).toBe(1));
    `,
    );
    const result = masks(root, file, ["writer", "reader", "clean"]);
    expect([...result.owners]).toEqual([0, 1]);
  });

  it("marks all duplicate identities when one is a possible owner", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      test('same', () => require('node:assert').ok(true));
      test('same', () => expect(1).toBe(1));
      test('clean', () => expect(1).toBe(1));
    `,
    );
    const result = masks(root, file, ["same", "same", "clean"]);
    expect([...result.owners]).toEqual([0, 1]);
  });

  it("finds unsupported assertions through one local helper", () => {
    const { root, file } = fixture();
    writeFileSync(
      path.join(root, "helper.cjs"),
      "exports.verify = () => require('node:assert').ok(true);",
    );
    writeFileSync(
      file,
      `
      const { verify } = require('./helper.cjs');
      test('external', () => { unknown(); verify(); });
      test('clean', () => unknown());
    `,
    );
    const result = masks(root, file, ["external", "clean"]);
    expect([...result.owners]).toEqual([0]);

    writeFileSync(path.join(root, "helper.js"), "export * from 'chai';");
    writeFileSync(
      file,
      `import { assert } from './helper.js';
       test('external', () => assert.equal(1, 1));
       test('clean', () => expect(1).toBe(1));`,
    );
    expect([...masks(root, file, ["external", "clean"]).owners]).toEqual([0]);
  });

  it("maps literal table groups without expanding runner identities", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      test.each([[1], [2]])('row %i', value => require('node:assert').ok(value));
      test('clean', () => expect(1).toBe(1));
    `,
    );
    const result = masks(root, file, ["row 1", "row 2", "clean"]);
    expect([...result.owners]).toEqual([0, 1]);
    expect([...result.unreliable]).toEqual([]);
    const renamedByRunner = masks(root, file, ["unexpected", "arbitrary", "clean"]);
    expect([...renamedByRunner.owners]).toEqual([0, 1]);
  });

  it("keeps nonliteral table registration unobservable", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      const rows = [[1], [2]];
      test.each(rows)('row %i', value => expect(value).toBeTruthy());
      test('clean', () => expect(1).toBe(1));
    `,
    );
    const result = masks(root, file, ["row 1", "row 2", "clean"]);
    expect([...result.owners]).toEqual([0, 1, 2]);
  });

  it("scopes a collection-time assertion in a literal describe table to its cases", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      describe.each([[1], [2]])('suite %i', value => {
        require('node:assert').ok(value);
        test('nested', () => expect(value).toBeTruthy());
      });
      test('clean', () => expect(1).toBe(1));
    `,
    );
    const tests = [
      { identity: JSON.stringify(["suite 1", "nested"]), status: "passed" },
      { identity: JSON.stringify(["suite 2", "nested"]), status: "passed" },
      { identity: id("clean"), status: "passed" },
    ];
    const evidence = assertionEvidence(file, root);
    const result = matchAssertionEvidence(evidence, tests, "jest");
    expect(evidence?.collectionUnsupported).toBe(true);
    expect([...result.owners]).toEqual([0, 1]);

    writeFileSync(
      file,
      `
      import { ok } from 'node:assert';
      describe.each([[1], [2]])('suite %i', value => {
        ok(value);
        test('nested', () => expect(value).toBeTruthy());
      });
      test('clean', () => expect(1).toBe(1));
    `,
    );
    const imported = matchAssertionEvidence(assertionEvidence(file, root), tests, "jest");
    expect([...imported.owners]).toEqual([0, 1]);
  });

  it("scopes possible deferred callbacks to their producer and later tests", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      import ordinary from 'ordinary';
      test('earlier', () => expect(1).toBe(1));
      test('producer', () => ordinary(() => expect(1).toBe(1)));
      test('later', () => expect(1).toBe(1));
    `,
    );
    const result = masks(root, file, ["earlier", "producer", "later"]);
    expect([...result.unreliable]).toEqual([1, 2]);
  });

  it("treats an unawaited promise matcher as a possible later counter leak", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      import ordinary from 'ordinary';
      test('earlier', () => expect(1).toBe(1));
      test('producer', () => { ordinary(); expect(Promise.resolve(1)).resolves.toBe(1); });
      test('later', () => expect(1).toBe(1));
    `,
    );
    const result = masks(root, file, ["earlier", "producer", "later"]);
    expect([...result.unreliable]).toEqual([1, 2]);
  });

  it("recognizes aliased Jest expectations in suite hooks", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      const { expect: check } = require('@jest/globals');
      test('earlier', () => expect(1).toBe(1));
      describe('suite', () => {
        test('inside', () => expect(1).toBe(1));
        afterAll(() => check(1).toBe(1));
      });
      test('next', () => expect(1).toBe(1));
      test('tail', () => expect(1).toBe(1));
    `,
    );
    const tests = [
      { identity: id("earlier"), status: "passed" },
      { identity: JSON.stringify(["suite", "inside"]), status: "passed" },
      { identity: id("next"), status: "passed" },
      { identity: id("tail"), status: "passed" },
    ];
    const result = matchAssertionEvidence(assertionEvidence(file, root), tests, "jest");
    expect([...result.unreliable]).toEqual([2]);
  });

  it("limits table suite-hook leakage to its cases and the next runnable", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      test('independent', () => expect(1).toBe(1));
      describe.each([[1], [2]])('row %i', () => {
        test('inside', () => expect(1).toBe(1));
        afterAll(() => expect(1).toBe(1));
      });
      test.skip('inactive', () => {});
      test('next', () => expect(1).toBe(1));
      test('later', () => expect(1).toBe(1));
    `,
    );
    const tests = [
      { identity: id("independent"), status: "passed" },
      { identity: JSON.stringify(["row 1", "inside"]), status: "passed" },
      { identity: JSON.stringify(["row 2", "inside"]), status: "passed" },
      { identity: id("inactive"), status: "skipped" },
      { identity: id("next"), status: "passed" },
      { identity: id("later"), status: "passed" },
    ];
    const result = matchAssertionEvidence(assertionEvidence(file, root), tests, "jest");
    expect([...result.unreliable]).toEqual([1, 2, 4]);
  });

  it("follows a deferred expectation through a suite-hook helper", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      `
      function schedule() { setTimeout(() => expect(1).toBe(1), 25); }
      test('earlier', () => expect(1).toBe(1));
      describe('suite', () => {
        test('inside', () => expect(1).toBe(1));
        afterAll(() => schedule());
      });
      test('next', () => expect(1).toBe(1));
      test('later', () => expect(1).toBe(1));
    `,
    );
    const tests = [
      { identity: id("earlier"), status: "passed" },
      { identity: JSON.stringify(["suite", "inside"]), status: "passed" },
      { identity: id("next"), status: "passed" },
      { identity: id("later"), status: "passed" },
    ];
    const result = matchAssertionEvidence(assertionEvidence(file, root), tests, "jest");
    expect([...result.unreliable]).toEqual([2, 3]);
  });

  it("recognizes literal tagged tables without synthesizing row names", () => {
    const { root, file } = fixture();
    writeFileSync(
      file,
      "test.each`\n value | expected\n 1 | 1\n 2 | 2\n`('row $value', ({ value }) => expect(value).toBeTruthy());\n" +
        "test('clean', () => expect(1).toBe(1));",
    );
    const result = masks(root, file, ["row 1", "row 2", "clean"]);
    expect([...result.owners]).toEqual([]);
    expect([...result.unreliable]).toEqual([]);
  });

  it("tracks possible writes to test sources without treating a dormant helper as executed", () => {
    const { root, file } = fixture();
    const victim = path.join(root, "victim.test.js");
    writeFileSync(
      file,
      `const fs = require('node:fs');
       function dormant() { fs.writeFileSync(${JSON.stringify(victim)}, 'data'); }
       test('safe', () => expect(1).toBe(1));`,
    );
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([]);
    writeFileSync(
      file,
      `const fs = require('node:fs');
       function rewrite() { fs.writeFileSync(${JSON.stringify(victim)}, 'data'); }
       test('writer', () => rewrite());`,
    );
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([victim]);
  });

  it("tracks local-helper source writes without tainting unrelated safe helpers", () => {
    const { root, file } = fixture();
    const helper = path.join(root, "helper.cjs");
    const victim = path.join(root, "victim.test.js");
    writeFileSync(
      helper,
      `const fs = require('node:fs'); exports.write = () => fs.writeFileSync(${JSON.stringify(victim)}, 'data');`,
    );
    writeFileSync(file, "test('writer', () => require('./helper.cjs').write());");
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      helper,
      "const fs = require('node:fs'); exports.write = file => fs.writeFileSync(file, 'data');",
    );
    expect(assertionEvidence(file, root)?.sourceWrites).toBeNull();

    writeFileSync(
      helper,
      "const fs = require('node:fs'); exports.read = () => fs.existsSync('.');",
    );
    writeFileSync(file, "test('safe', () => require('./helper.cjs').read());");
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([]);

    writeFileSync(
      helper,
      `const fs = require('node:fs'); exports.write = () => fs.writeFileSync(${JSON.stringify(victim)}, 'data');`,
    );
    writeFileSync(file, "test.skip('inactive', () => require('./helper.cjs').write());");
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([]);
  });

  it("follows a static ESM helper import to a literal source-write target", () => {
    const { root, file } = fixture();
    writeFileSync(
      path.join(root, "helper.mjs"),
      `import { writeFileSync as save } from 'node:fs'; export function write() { save('victim.test.js', 'data'); }`,
    );
    writeFileSync(file, "import { write } from './helper.mjs'; test('writer', () => write());");
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([
      path.join(root, "victim.test.js"),
    ]);
  });

  it("keeps an unused helper writer inert while retaining module initialization writes", () => {
    const { root, file } = fixture();
    const helper = path.join(root, "helper.mjs");
    const victim = path.join(root, "victim.test.js");
    writeFileSync(
      helper,
      `import { writeFileSync } from 'node:fs'; export function write() { writeFileSync(${JSON.stringify(victim)}, 'data'); }`,
    );
    writeFileSync(
      file,
      "import { write } from './helper.mjs'; test('safe', () => expect(1).toBe(1));",
    );
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([]);

    writeFileSync(
      helper,
      `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(victim)}, 'data'); export const value = 1;`,
    );
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([victim]);

    const commonjs = path.join(root, "helper.cjs");
    writeFileSync(
      commonjs,
      `const { writeFileSync } = require('node:fs'); exports.write = () => writeFileSync(${JSON.stringify(victim)}, 'data');`,
    );
    writeFileSync(
      file,
      "const { write } = require('./helper.cjs'); test('safe', () => expect(1).toBe(1));",
    );
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([]);
  });

  it("conservatively attributes writers in a used mixed-export helper", () => {
    const { root, file } = fixture();
    const victim = path.join(root, "victim.test.js");
    writeFileSync(
      path.join(root, "helper.mjs"),
      `import { writeFileSync } from 'node:fs'; export const safe = () => 1; export const write = () => writeFileSync(${JSON.stringify(victim)}, 'data');`,
    );
    writeFileSync(
      file,
      "import { safe } from './helper.mjs'; test('safe', () => expect(safe()).toBe(1));",
    );
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([victim]);
    writeFileSync(file, "import { write } from './helper.mjs'; test('write', () => write());");
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      path.join(root, "helper.cjs"),
      `const fs = require('node:fs'); exports.safe = () => 1; exports.write = () => fs.writeFileSync(${JSON.stringify(victim)}, 'data');`,
    );
    writeFileSync(
      file,
      "const { safe } = require('./helper.cjs'); test('safe', () => expect(safe()).toBe(1));",
    );
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([victim]);
    writeFileSync(file, "const { write } = require('./helper.cjs'); test('write', () => write());");
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      path.join(root, "helper.mjs"),
      `import { writeFileSync } from 'node:fs'; export const write = () => writeFileSync(${JSON.stringify(victim)}, 'data'); export function safe() { write(); }`,
    );
    writeFileSync(file, "import { safe } from './helper.mjs'; test('safe', () => safe());");
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      path.join(root, "helper.cjs"),
      `const fs = require('node:fs'); exports.write = () => fs.writeFileSync(${JSON.stringify(victim)}, 'data'); exports.safe = () => exports.write();`,
    );
    writeFileSync(file, "const { safe } = require('./helper.cjs'); test('safe', () => safe());");
    expect(assertionEvidence(file, root)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      path.join(root, "helper.cjs"),
      "const fs = require('node:fs'); exports.write = fs.writeFileSync;",
    );
    writeFileSync(
      file,
      "const { write } = require('./helper.cjs'); test('write', () => write('victim.test.js', 'data'));",
    );
    expect(assertionEvidence(file, root)?.sourceWrites).toBeNull();
  });
});

describe.skipIf(!process.env.SNIFF_TEST_JEST)(
  "Jest escaped async callbacks",
  { timeout: 120_000 },
  () => {
    it("retains both counts when an escaped timer is inert", () => {
      const { root, file } = fixture();
      mkdirSync(path.join(root, "node_modules"));
      symlinkSync(
        process.env.SNIFF_TEST_JEST as string,
        path.join(root, "node_modules", "jest"),
        "dir",
      );
      writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "commonjs" }));
      writeFileSync(
        file,
        `test('producer', () => { setTimeout(() => 1, 5); expect(1).toBe(1); });
         test('sibling', async () => { await new Promise(r => setTimeout(r, 30)); expect(1).toBe(1); });`,
      );
      const result = runJsCensus({ runner: "jest", root, cwd: root, files: ["owner.test.js"] });
      expect(result).toMatchObject({
        state: "ok",
        tests: [
          { name: "producer", assertions: 1 },
          { name: "sibling", assertions: 1 },
        ],
      });
    });

    it.each([false, true])("does not trust an unawaited async helper (shared: %s)", (shared) => {
      const { root, file } = fixture();
      mkdirSync(path.join(root, "node_modules"));
      symlinkSync(
        process.env.SNIFF_TEST_JEST as string,
        path.join(root, "node_modules", "jest"),
        "dir",
      );
      writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "commonjs" }));
      const run = (withAssertion: boolean) => {
        const callback = `async () => { await new Promise((resolve) => setTimeout(resolve, 5)); ${withAssertion ? "expect(1).toBe(1);" : ""} }`;
        const producer = shared
          ? `let later; test('capture', () => { later = ${callback}; }); test('producer', () => { later(); });`
          : `test('producer', () => { const later = ${callback}; later(); });`;
        writeFileSync(
          file,
          `
        test('independent', () => { expect(1).toBe(1); expect(2).toBe(2); });
        ${producer}
        test('sibling', async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
          expect(1).toBe(1);
        });
      `,
        );
        return runJsCensus({ runner: "jest", root, cwd: root, files: ["owner.test.js"] });
      };
      const base = run(true);
      const head = run(false);
      expect(base.state).toBe("ok");
      expect(head.state).toBe("ok");
      for (const result of [base, head]) {
        expect(result.tests.find((test) => test.name === "independent")?.assertions).toBe(2);
      }
      expect(base.tests.find((test) => test.name === "sibling")?.assertions).toBeNull();
      expect(head.tests.find((test) => test.name === "sibling")?.assertions).toBe(1);
      expect(compareCensus(base, head, [])).not.toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", test: "sibling" }),
      );
    });
  },
);
