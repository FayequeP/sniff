import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import { runJsCensus } from "../src/census/js.js";
import { matchCensusFacts, readCensusModule } from "../src/census/js-attribution.js";
import type { CensusRun } from "../src/census/types.js";
import type { AssertionLossProof } from "../src/weakening/assertion-loss.js";
import { analyzeJsTests, type CensusFacts, scanCensusFacts } from "../src/weakening/js.js";

const roots: string[] = [];
const require = createRequire(import.meta.url);
const vitest =
  process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json"));

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "sniff-owner-unit-"));
  roots.push(root);
  const file = path.join(root, "owner.test.js");
  const inspect = (source: string) => {
    writeFileSync(file, source);
    return facts(root, file);
  };
  return { root, file, inspect };
}

const id = (name: string) => JSON.stringify([name]);

function facts(root: string, file: string): CensusFacts | null {
  return scanCensusFacts(readFileSync(file, "utf8"), file, root, (specifier) =>
    readCensusModule(file, root, specifier),
  );
}

function fact(evidence: CensusFacts | null, identity: string) {
  const matches = evidence?.tests.filter((test) => test.identity === identity) ?? [];
  expect(matches, `${identity}: ${JSON.stringify(evidence)}`).toHaveLength(1);
  return matches[0];
}

function prepareVitest(root: string) {
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  symlinkSync(vitest, path.join(root, "node_modules", "vitest"), "dir");
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(
    path.join(root, "vitest.config.mjs"),
    "export default { test: { globals: true } };\n",
  );
}

function runPair(
  root: string,
  file: string,
  before: string,
  after: string,
  baseState: "ok" | "failed" = "ok",
) {
  prepareVitest(root);
  const run = (source: string) => {
    writeFileSync(file, source);
    return runJsCensus({ runner: "vitest", root, cwd: root, files: ["owner.test.js"] });
  };
  const base = run(before);
  const head = run(after);
  expect(base.state, base.reason ?? "base census").toBe(baseState);
  expect(head.state, head.reason ?? "head census").toBe("ok");
  return { base, head };
}

function runJestPair(root: string, file: string, before: string, after: string) {
  const jest = process.env.SNIFF_TEST_JEST;
  if (!jest) return null;
  mkdirSync(path.join(root, "node_modules"), { recursive: true });
  symlinkSync(jest, path.join(root, "node_modules", "jest"), "dir");
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "commonjs" }));
  const run = (source: string) => {
    writeFileSync(file, source);
    return runJsCensus({ runner: "jest", root, cwd: root, files: ["owner.test.js"] });
  };
  const base = run(before);
  const head = run(after);
  expect(base.state, base.reason ?? "base census").toBe("ok");
  expect(head.state, head.reason ?? "head census").toBe("ok");
  return { base, head };
}

function observed(run: CensusRun, name: string) {
  const tests = run.tests.filter((test) => test.name === name);
  expect(tests, `${name}: ${JSON.stringify(run.tests)}`).toHaveLength(1);
  return tests[0];
}

function expectAdvisory(base: CensusRun, head: CensusRun, name: string) {
  expect(compareCensus(base, head, [])).toContainEqual(
    expect.objectContaining({ rule: "assertions_removed", severity: "warning", test: name }),
  );
  expect(compareCensus(base, head, [])).not.toContainEqual(
    expect.objectContaining({ rule: "assertions_removed", severity: "error", test: name }),
  );
}

function expectRuntimeDrop(root: string, file: string, before: string, name: string) {
  const { base, head } = runPair(
    root,
    file,
    before,
    before.replace("enabled = true", "enabled = false"),
  );
  const beforeCount = observed(base, name)?.assertions;
  const afterCount = observed(head, name)?.assertions;
  expect(typeof beforeCount).toBe("number");
  expect(typeof afterCount).toBe("number");
  expect(beforeCount as number).toBeGreaterThan(afterCount as number);
  expectAdvisory(base, head, name);
  return { base, head };
}

describe("assertion ownership evidence", () => {
  it("does not attribute unexecuted callbacks or skipped-suite hooks to siblings", () => {
    const { root, file } = fixture();
    const source = `
      test.skip('inactive', () => unknown());
      describe.skip('suite', () => {
        beforeAll(() => unknown());
        test('nested', () => unknown());
      });
      test.todo('future');
      test('clean', () => expect(1).toBe(1));
    `;
    const { base, head } = runPair(root, file, source, source);
    for (const result of [base, head]) {
      expect(observed(result, "inactive")?.status).toBe("skipped");
      expect(observed(result, "suite > nested")?.status).toBe("skipped");
      expect(observed(result, "future")?.status).toBe("todo");
      expect(observed(result, "clean")?.assertions).toBe(1);
    }
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", test: "clean" }),
    );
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
    expect(fact(evidence, id("external"))?.unsupported).toBe(true);
    expect(fact(evidence, id("clean"))?.unsupported).toBe(false);
  });

  it("limits shared escaped references to their writers and readers", () => {
    const { inspect } = fixture();
    const evidence = inspect(`
      let saved;
      test('captures', () => { saved = () => require('node:assert/strict').equal(1, 1); });
      test('calls', () => { saved(); expect(1).toBe(1); });
      test('clean', () => { expect(1).toBe(1); expect(2).toBe(2); });
    `);
    expect([
      ...matchCensusFacts(
        evidence,
        ["captures", "calls", "clean"].map((name) => ({ identity: id(name), line: null })),
      ),
    ]).toEqual([0, 1]);
  });

  it("treats unknown callbacks as possible later interference", () => {
    const { root, file } = fixture();
    const before = `
      const enabled = true;
      function unknown(callback) { setTimeout(() => { if (enabled) callback(); }, 1); }
      test('earlier', () => expect(1).toBe(1));
      test('opaque', () => unknown(() => expect(1).toBe(1)));
      test('later', async () => {
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(1).toBe(1);
      });
    `;
    const { base, head } = runPair(
      root,
      file,
      before,
      before.replace("enabled = true", "enabled = false"),
    );
    expect(observed(base, "earlier")?.assertions).toBe(1);
    expect(observed(head, "earlier")?.assertions).toBe(1);
    expect(observed(base, "later")?.assertions).toBeGreaterThan(
      observed(head, "later")?.assertions ?? -1,
    );
    expectAdvisory(base, head, "later");
  });

  it("keeps counts observable when a scheduled callback is proven inert", () => {
    const { root, file } = fixture();
    const before = `
      test('producer', () => { setTimeout(() => 1, 5); expect(1).toBe(1); });
      test('later', () => expect(1).toBe(1));
      test('clean', () => { expect(1).toBe(1); expect(2).toBe(2); });
    `;
    const after = before.replace("expect(2).toBe(2);", "");
    const { base, head } = runPair(root, file, before, after);
    for (const run of [base, head]) {
      expect(observed(run, "producer")?.assertions).toBe(1);
      expect(observed(run, "later")?.assertions).toBe(1);
    }
    const proofs: AssertionLossProof[] = [];
    analyzeJsTests(
      [{ path: "owner.test.js", base: before, head: after }],
      undefined,
      () => "external",
      () => "unchanged",
      proofs,
    );
    expect(compareCensus(base, head, [], proofs)).toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error", test: "clean" }),
    );
  });

  it("does not treat unawaited promise matchers as synchronous", () => {
    const { root, file } = fixture();
    const before = `
      const enabled = true;
      test('earlier', () => expect(1).toBe(1));
      test('producer', () => {
        const pending = new Promise((resolve) => setTimeout(() => resolve(1), 5));
        if (enabled) expect(pending).resolves.toBe(1);
      });
      test('later', async () => {
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(1).toBe(1);
      });
    `;
    const { base, head } = runPair(
      root,
      file,
      before,
      before.replace("enabled = true", "enabled = false"),
      "failed",
    );
    expect(observed(base, "producer")?.status).toBe("failed");
    expect(observed(head, "producer")?.status).toBe("passed");
    expect(observed(base, "earlier")?.assertions).toBe(1);
    expect(observed(head, "earlier")?.assertions).toBe(1);
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );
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
    expect(evidence?.collectionUnsupported).toBe(true);
    expect(fact(evidence, id("clean"))?.unsupported).toBe(false);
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
    expect([
      ...matchCensusFacts(
        evidence,
        ["external", "clean"].map((name) => ({ identity: id(name), line: null })),
      ),
    ]).toEqual([0]);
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
    expect(fact(evidence, id("external"))?.unsupported).toBe(true);
    expect(fact(evidence, id("later"))?.unsupported).toBe(false);
  });
});

describe("evidence-first assertion ownership", () => {
  const unobservable = (root: string, file: string, names: string[]) =>
    matchCensusFacts(
      facts(root, file),
      names.map((name) => ({ identity: id(name), line: null })),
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
    expect([...unobservable(root, file, ["external", "clean"])]).toEqual([0]);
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
    expect([...unobservable(root, file, ["writer", "reader", "clean"])]).toEqual([0, 1]);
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
    expect([...unobservable(root, file, ["writer", "reader", "clean"])]).toEqual([0, 1]);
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
    expect([...unobservable(root, file, ["same", "same", "clean"])]).toEqual([0, 1]);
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
    expect([...unobservable(root, file, ["external", "clean"])]).toEqual([0]);

    writeFileSync(path.join(root, "helper.js"), "export * from 'chai';");
    writeFileSync(
      file,
      `import { assert } from './helper.js';
       test('external', () => assert.equal(1, 1));
       test('clean', () => expect(1).toBe(1));`,
    );
    expect([...unobservable(root, file, ["external", "clean"])]).toEqual([0]);
  });

  it("maps literal table groups without expanding runner identities", () => {
    const { root, file } = fixture();
    const source = `
      import { ok } from 'node:assert';
      test.each([[1], [2]])('row %i', value => ok(value));
      test('clean', () => expect(1).toBe(1));
    `;
    const { base, head } = runPair(root, file, source, source.replace("row %i", "case %i"));
    for (const [run, names] of [
      [base, ["row 1", "row 2"]],
      [head, ["case 1", "case 2"]],
    ] as const) {
      for (const name of names) expect(observed(run, name)?.assertions).toBeNull();
      expect(observed(run, "clean")?.assertions).toBe(1);
    }
    const evidence = facts(root, file);
    expect(evidence?.tests.filter((test) => test.identity === null)).toEqual([
      expect.objectContaining({ registration: expect.any(Object), unsupported: true }),
    ]);
    writeFileSync(
      file,
      source
        .replace("import { ok } from 'node:assert';", "")
        .replace("ok(value)", "require('node:assert').ok(value)"),
    );
    expect(facts(root, file)?.tests.filter((test) => test.identity === null)).toEqual([
      expect.objectContaining({ registration: expect.any(Object), unsupported: true }),
    ]);
  });

  it("keeps nonliteral table registration unobservable", () => {
    const { root, file } = fixture();
    const source = `
      const rows = [[1], [2]];
      test.each(rows)('row %i', value => expect(value).toBeTruthy());
      test('clean', () => expect(1).toBe(1));
    `;
    const { base, head } = runPair(root, file, source, source);
    for (const run of [base, head]) {
      for (const name of ["row 1", "row 2"]) expect(observed(run, name)?.assertions).toBeNull();
      expect(observed(run, "clean")?.assertions).toBe(1);
    }
  });

  it("scopes a collection-time assertion in a literal describe table to its cases", () => {
    const { root, file } = fixture();
    const source = `
      import { ok } from 'node:assert';
      describe.each([[1], [2]])('suite %i', value => {
        ok(value);
        test('nested', () => expect(value).toBeTruthy());
      });
      test('clean', () => expect(1).toBe(1));
    `;
    const { base, head } = runPair(root, file, source, source);
    expect(facts(root, file)?.collectionUnsupported).toBe(true);
    for (const run of [base, head]) {
      for (const name of ["suite 1 > nested", "suite 2 > nested"]) {
        expect(observed(run, name)?.assertions).toBeNull();
      }
      expect(observed(run, "clean")?.assertions).toBe(1);
    }
    writeFileSync(
      file,
      source
        .replace("import { ok } from 'node:assert';", "")
        .replace("ok(value)", "require('node:assert').ok(value)"),
    );
    expect(facts(root, file)?.collectionUnsupported).toBe(true);
  });

  it("scopes possible deferred callbacks to their producer and later tests", () => {
    const { root, file } = fixture();
    const before = `
      const enabled = true;
      function ordinary(callback) { setTimeout(() => { if (enabled) callback(); }, 1); }
      test('earlier', () => expect(1).toBe(1));
      test('producer', () => ordinary(() => expect(1).toBe(1)));
      test('later', async () => {
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(1).toBe(1);
      });
    `;
    const { base, head } = expectRuntimeDrop(root, file, before, "later");
    expect(observed(base, "earlier")?.assertions).toBe(1);
    expect(observed(head, "earlier")?.assertions).toBe(1);
  });

  it("treats an unawaited promise matcher as a possible later counter leak", () => {
    const { root, file } = fixture();
    const before = `
      const enabled = true;
      function ordinary() {}
      test('earlier', () => expect(1).toBe(1));
      test('producer', () => { ordinary(); if (enabled) expect(new Promise(resolve => setTimeout(() => resolve(1), 5))).resolves.toBe(1); });
      test('later', async () => {
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(1).toBe(1);
      });
    `;
    const { base, head } = runPair(
      root,
      file,
      before,
      before.replace("enabled = true", "enabled = false"),
      "failed",
    );
    expect(observed(base, "producer")?.status).toBe("failed");
    expect(observed(head, "producer")?.status).toBe("passed");
    expect(observed(base, "earlier")?.assertions).toBe(1);
    expect(observed(head, "earlier")?.assertions).toBe(1);
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
    );
  });

  it("recognizes aliased Jest expectations in suite hooks", () => {
    const { root, file } = fixture();
    const source = `
      const { expect: check } = require('@jest/globals');
      const enabled = true;
      test('earlier', () => expect(1).toBe(1));
      describe('suite', () => {
        test('inside', () => expect(1).toBe(1));
        afterAll(() => { if (enabled) check(1).toBe(1); });
      });
      test('next', () => expect(1).toBe(1));
      test('tail', () => expect(1).toBe(1));
    `;
    writeFileSync(file, source);
    expect(fact(facts(root, file), id("earlier"))?.unsupported).toBe(false);
    const before = source.replace(
      "const { expect: check } = require('@jest/globals');",
      "const check = expect;",
    );
    const { base, head } = runPair(
      root,
      file,
      before,
      before.replace("enabled = true", "enabled = false"),
    );
    for (const run of [base, head]) {
      expect(observed(run, "next")?.assertions).toBe(1);
      expect(observed(run, "tail")?.assertions).toBe(1);
    }
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error", test: "next" }),
    );
    const jest = runJestPair(
      root,
      file,
      source,
      source.replace("enabled = true", "enabled = false"),
    );
    if (jest) {
      expect(observed(jest.base, "next")?.assertions).toBe(2);
      expect(observed(jest.head, "next")?.assertions).toBe(1);
      expectAdvisory(jest.base, jest.head, "next");
    }
  });

  it("limits table suite-hook leakage to its cases and the next runnable", () => {
    const { root, file } = fixture();
    const before = `
      const enabled = true;
      test('independent', () => expect(1).toBe(1));
      describe.each([[1], [2]])('row %i', () => {
        test('inside', () => expect(1).toBe(1));
        afterAll(() => { if (enabled) expect(1).toBe(1); });
      });
      test.skip('inactive', () => {});
      test('next', () => expect(1).toBe(1));
      test('later', () => expect(1).toBe(1));
    `;
    const after = before.replace("enabled = true", "enabled = false");
    const { base, head } = runPair(root, file, before, after);
    for (const run of [base, head]) {
      expect(observed(run, "inactive")?.status).toBe("skipped");
      expect(observed(run, "independent")?.assertions).toBe(1);
      expect(observed(run, "next")?.assertions).toBe(1);
    }
    expect(compareCensus(base, head, [])).not.toContainEqual(
      expect.objectContaining({ rule: "assertions_removed", severity: "error", test: "next" }),
    );
    const jest = runJestPair(root, file, before, after);
    if (jest) {
      expect(observed(jest.base, "next")?.assertions).toBe(2);
      expect(observed(jest.head, "next")?.assertions).toBe(1);
      expectAdvisory(jest.base, jest.head, "next");
    }
  });

  it("follows a deferred expectation through a suite-hook helper", () => {
    const { root, file } = fixture();
    const before = `
      const enabled = true;
      function schedule() { setTimeout(() => { if (enabled) expect(1).toBe(1); }, 25); }
      test('earlier', () => expect(1).toBe(1));
      describe('suite', () => {
        test('inside', () => expect(1).toBe(1));
        afterAll(() => schedule());
      });
      test('next', async () => {
        await new Promise(resolve => setTimeout(resolve, 40));
        expect(1).toBe(1);
      });
      test('later', () => expect(1).toBe(1));
    `;
    const { base, head } = expectRuntimeDrop(root, file, before, "next");
    expect(observed(base, "earlier")?.assertions).toBe(1);
    expect(observed(head, "earlier")?.assertions).toBe(1);
  });

  it("recognizes literal tagged tables without synthesizing row names", () => {
    const { root, file } = fixture();
    const one = `\${1}`;
    const two = `\${2}`;
    const source = `test.each\`\n value | expected\n ${one} | ${one}\n ${two} | ${two}\n\`('row $value', ({ value }) => expect(value).toBeTruthy());\ntest('clean', () => expect(1).toBe(1));`;
    const { base, head } = runPair(root, file, source, source);
    for (const run of [base, head]) {
      for (const name of ["row 1", "row 2", "clean"])
        expect(observed(run, name)?.assertions).toBe(1);
    }
    expect(facts(root, file)?.tests.filter((test) => test.identity === null)).toEqual([
      expect.objectContaining({ registration: expect.any(Object), unsupported: false }),
    ]);
    expect(
      compareCensus(base, head, []).filter((finding) => finding.rule === "assertions_removed"),
    ).toEqual([]);
    writeFileSync(file, source.replaceAll(one, "1").replaceAll(two, "2"));
    expect(facts(root, file)?.tests.filter((test) => test.identity === null)).toEqual([
      expect.objectContaining({ registration: expect.any(Object), unsupported: true }),
    ]);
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
    expect(facts(root, file)?.sourceWrites).toEqual([]);
    writeFileSync(
      file,
      `const fs = require('node:fs');
       function rewrite() { fs.writeFileSync(${JSON.stringify(victim)}, 'data'); }
       test('writer', () => rewrite());`,
    );
    expect(facts(root, file)?.sourceWrites).toEqual([victim]);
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
    expect(facts(root, file)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      helper,
      "const fs = require('node:fs'); exports.write = file => fs.writeFileSync(file, 'data');",
    );
    expect(facts(root, file)?.sourceWrites).toBeNull();

    writeFileSync(
      helper,
      "const fs = require('node:fs'); exports.read = () => fs.existsSync('.');",
    );
    writeFileSync(file, "test('safe', () => require('./helper.cjs').read());");
    expect(facts(root, file)?.sourceWrites).toEqual([]);

    writeFileSync(
      helper,
      `const fs = require('node:fs'); exports.write = () => fs.writeFileSync(${JSON.stringify(victim)}, 'data');`,
    );
    writeFileSync(file, "test.skip('inactive', () => require('./helper.cjs').write());");
    expect(facts(root, file)?.sourceWrites).toEqual([]);
  });

  it("follows a static ESM helper import to a literal source-write target", () => {
    const { root, file } = fixture();
    writeFileSync(
      path.join(root, "helper.mjs"),
      `import { writeFileSync as save } from 'node:fs'; export function write() { save('victim.test.js', 'data'); }`,
    );
    writeFileSync(file, "import { write } from './helper.mjs'; test('writer', () => write());");
    expect(facts(root, file)?.sourceWrites).toEqual([path.join(root, "victim.test.js")]);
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
    expect(facts(root, file)?.sourceWrites).toEqual([]);

    writeFileSync(
      helper,
      `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(victim)}, 'data'); export const value = 1;`,
    );
    expect(facts(root, file)?.sourceWrites).toEqual([victim]);

    const commonjs = path.join(root, "helper.cjs");
    writeFileSync(
      commonjs,
      `const { writeFileSync } = require('node:fs'); exports.write = () => writeFileSync(${JSON.stringify(victim)}, 'data');`,
    );
    writeFileSync(
      file,
      "const { write } = require('./helper.cjs'); test('safe', () => expect(1).toBe(1));",
    );
    expect(facts(root, file)?.sourceWrites).toEqual([]);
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
    expect(facts(root, file)?.sourceWrites).toEqual([victim]);
    writeFileSync(file, "import { write } from './helper.mjs'; test('write', () => write());");
    expect(facts(root, file)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      path.join(root, "helper.cjs"),
      `const fs = require('node:fs'); exports.safe = () => 1; exports.write = () => fs.writeFileSync(${JSON.stringify(victim)}, 'data');`,
    );
    writeFileSync(
      file,
      "const { safe } = require('./helper.cjs'); test('safe', () => expect(safe()).toBe(1));",
    );
    expect(facts(root, file)?.sourceWrites).toEqual([victim]);
    writeFileSync(file, "const { write } = require('./helper.cjs'); test('write', () => write());");
    expect(facts(root, file)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      path.join(root, "helper.mjs"),
      `import { writeFileSync } from 'node:fs'; export const write = () => writeFileSync(${JSON.stringify(victim)}, 'data'); export function safe() { write(); }`,
    );
    writeFileSync(file, "import { safe } from './helper.mjs'; test('safe', () => safe());");
    expect(facts(root, file)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      path.join(root, "helper.cjs"),
      `const fs = require('node:fs'); exports.write = () => fs.writeFileSync(${JSON.stringify(victim)}, 'data'); exports.safe = () => exports.write();`,
    );
    writeFileSync(file, "const { safe } = require('./helper.cjs'); test('safe', () => safe());");
    expect(facts(root, file)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      path.join(root, "helper.cjs"),
      "const fs = require('node:fs'); exports.write = fs.writeFileSync;",
    );
    writeFileSync(
      file,
      "const { write } = require('./helper.cjs'); test('write', () => write('victim.test.js', 'data'));",
    );
    expect(facts(root, file)?.sourceWrites).toBeNull();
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
      expect(base.tests.find((test) => test.name === "sibling")?.assertions).toBe(2);
      expect(head.tests.find((test) => test.name === "sibling")?.assertions).toBe(1);
      expectAdvisory(base, head, "sibling");
    });
  },
);
