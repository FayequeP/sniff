import { mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runJsCensus } from "../src/census/js.js";
import { createClassifier } from "../src/classify.js";
import { computeDiff } from "../src/diff.js";
import type { AssertionLossProof } from "../src/weakening/assertion-loss.js";
import { analyzeJsTests, jsWeakening, scanCensusFacts } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

type Options = {
  basePath?: string;
  path?: string;
  readProofModule?: NonNullable<Parameters<typeof analyzeJsTests>[2]>;
  readProofConfig?: NonNullable<Parameters<typeof analyzeJsTests>[3]>;
};

const first = "expect(1).toBe(1);";
const second = "expect(2).toBe(2);";
const chaiCjs = process.env.SNIFF_TEST_CHAI_CJS ?? process.env.SNIFF_TEST_CHAI;
const vitestPackage =
  process.env.SNIFF_TEST_VITEST ??
  dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
const testFile = (body: string) => `test('example', () => { ${body} });`;

function analyze(base: string, head: string, options: Options = {}) {
  const losses: AssertionLossProof[] = [];
  const findings = analyzeJsTests(
    [{ path: options.path ?? "sample.test.js", basePath: options.basePath, base, head }],
    undefined,
    options.readProofModule ??
      ((_from, specifier) =>
        ["vitest", "@jest/globals", "node:assert/strict", "chai"].includes(specifier)
          ? "external"
          : null),
    options.readProofConfig ?? (() => "unchanged"),
    losses,
  );
  return { losses, findings };
}

describe("JavaScript assertion-loss proofs", () => {
  it("emits an exact structural identity for a removal-only matcher loss", () => {
    const wrap = (body: string) =>
      `describe('outer › name', () => describe('inner', () => test('case › name', () => { ${body} })));`;
    const before = wrap(`${first} ${second}`);
    const after = wrap(first);
    const result = analyze(before, after, {
      basePath: "old.test.js",
      path: "new.test.js",
    });
    expect(result.losses).toEqual([
      {
        baseFile: "old.test.js",
        file: "new.test.js",
        language: "js",
        identity: JSON.stringify(["outer › name", "inner", "case › name"]),
      },
    ]);
    expect(result.findings).toEqual(
      analyzeJsTests([{ path: "new.test.js", basePath: "old.test.js", base: before, head: after }]),
    );
  });

  it("proves the same net loss regardless of which repeated matcher is removed", () => {
    const before = testFile(`${first} ${second} ${first}`);
    for (const after of [testFile(`${second} ${first}`), testFile(`${first} ${second}`)]) {
      expect(analyze(before, after).losses).toEqual([
        expect.objectContaining({ identity: '["example"]' }),
      ]);
    }
    expect(analyze(before, testFile(`${second} ${first} ${first}`)).losses).toEqual([]);
    expect(analyze(before, testFile(`${second} expect(1).toBe(9);`)).losses).toEqual([]);
    const branches = testFile(`if (true) { ${first} ${first} } else { ${second} }`);
    expect(analyze(branches, testFile(`if (true) { ${second} } else { ${first} }`)).losses).toEqual(
      [],
    );
  });

  it("does not prove a duplicate or dynamically named test", () => {
    const duplicate = `${testFile(`${first} ${second}`)}\n${testFile(`${first} ${second}`)}`;
    expect(analyze(duplicate, duplicate.replace(second, "")).losses).toEqual([]);
    const dynamic = `const name = 'example'; test(name, () => { ${first} ${second} });`;
    expect(analyze(dynamic, dynamic.replace(second, "")).losses).toEqual([]);
  });

  it("does not treat changes to non-assertion statements or matchers as removal-only", () => {
    for (const [before, after] of [
      [testFile(`${first} ${second} update(1);`), testFile(`${first} update(2);`)],
      [testFile(`${first} ${second} counter++;`), testFile(`${first} counter++;`)],
      [testFile(`${first} ${second}`), testFile(`${first} expect(3).toBe(3);`)],
      [testFile(`${first} ${second}`), testFile(`${first} void 0;`)],
      [testFile(first), testFile("void 0;")],
    ] as const) {
      expect(analyze(before, after).losses).toEqual([]);
    }
    expect(
      analyze(testFile(`void 0; ${first} ${second}`), testFile(`void 0; ${first}`)).losses,
    ).toHaveLength(1);
  });

  it("allows a no-op only as the direct replacement for a concise-arrow matcher", () => {
    const before = "test('example', () => expect(1).toBe(1));";
    for (const after of ["test('example', () => {});", "test('example', () => void 0);"]) {
      expect(analyze(before, after).losses).toEqual([
        {
          baseFile: "sample.test.js",
          file: "sample.test.js",
          language: "js",
          identity: '["example"]',
        },
      ]);
    }
  });

  it("does not count bare expect, Node assertions, Chai, or an unproved alias", () => {
    const examples = [
      [testFile("expect(1);"), testFile("")],
      [
        `import assert from 'node:assert/strict'; ${testFile("assert.strictEqual(1, 1);")}`,
        `import assert from 'node:assert/strict'; ${testFile("")}`,
      ],
      [
        `import {expect} from 'chai'; ${testFile(first)}`,
        `import {expect} from 'chai'; ${testFile("")}`,
      ],
      [
        `const verify = (x) => ({toBe() { return x; }}); ${testFile("verify(1).toBe(1);")}`,
        `const verify = (x) => ({toBe() { return x; }}); ${testFile("")}`,
      ],
      [testFile("expect(1).toString();"), testFile("")],
    ] as const;
    for (const [before, after] of examples) expect(analyze(before, after).losses).toEqual([]);
  });

  it("supports a proven Jest require and Vitest test-context bindings", () => {
    const jest = (body: string) =>
      `const { expect } = require('@jest/globals'); test('example', () => { ${body} });`;
    expect(analyze(jest(`${first} ${second}`), jest(first)).losses).toHaveLength(1);

    for (const [parameter, prefix] of [
      ["context", "context.expect"],
      ["{ expect }", "expect"],
      ["{ expect: check }", "check"],
    ]) {
      const source = (body: string) =>
        `import { test } from 'vitest'; test('example', (${parameter}) => { ${body} });`;
      const one = `${prefix}(1).toBe(1);`;
      const two = `${prefix}(2).toBe(2);`;
      expect(analyze(source(`${one} ${two}`), source(one)).losses).toHaveLength(1);
    }

    const foreign = (body: string) => `test('example', (context) => { ${body} });`;
    expect(
      analyze(
        foreign("context.expect(1).toBe(1); context.expect(2).toBe(2);"),
        foreign("context.expect(1).toBe(1);"),
      ).losses,
    ).toEqual([]);
  });

  it("proves a direct loss beside a non-escaping context expect parameter", () => {
    const prefix = "import { test, expect } from 'vitest';\n";
    const stable = testFile(`${first} ${second}`);
    const sibling = "test.concurrent('other', ({ expect }) => { expect(3).toBe(3); });";
    const before = `${prefix}${stable}\n${sibling}`;
    const after = before.replace(second, "");
    expect(analyze(before, after).losses).toContainEqual(
      expect.objectContaining({ identity: '["example"]' }),
    );
    const escaped = before.replace("expect(3).toBe(3);", "use(expect); expect(3).toBe(3);");
    expect(analyze(escaped, escaped.replace(second, "")).losses).toEqual([]);
  });

  it("requires the existing dependency and configuration proof to match", () => {
    const before = `import { value } from './helper.js'; ${testFile("expect(value).toBe(1); expect(value).toBe(2);")}`;
    const after = before.replace("expect(value).toBe(2);", "");
    const module =
      (changed: boolean): Options["readProofModule"] =>
      (_from, _specifier, side) => ({
        path: "helper.js",
        source: changed && side === "head" ? "export const value = 2;" : "export const value = 1;",
      });
    expect(analyze(before, after, { readProofModule: module(false) }).losses).toHaveLength(1);
    expect(analyze(before, after, { readProofModule: module(true) }).losses).toEqual([]);
    expect(
      analyze(before, after, {
        readProofModule: module(false),
        readProofConfig: (_path, side) => side,
      }).losses,
    ).toEqual([]);
    expect(analyze(before, after, { readProofConfig: () => null }).losses).toEqual([]);
  });

  it("isolates unchanged sibling dependencies without ignoring their changes", () => {
    const before = `test('owner', async () => { const { verify } = await import('./helper.js'); verify(); });
      test('example', () => { ${first} ${second} });`;
    const after = before.replace(second, "");
    const module =
      (changed: boolean): Options["readProofModule"] =>
      (_from, _specifier, side) => ({
        path: "helper.js",
        source:
          changed && side === "head"
            ? "import { strictEqual } from 'node:assert'; export function verify() { strictEqual(2, 2); }"
            : "import { strictEqual } from 'node:assert'; export function verify() { strictEqual(1, 1); }",
      });
    expect(analyze(before, after, { readProofModule: module(false) }).losses).toEqual([
      expect.objectContaining({ identity: '["example"]' }),
    ]);
    expect(analyze(before, after, { readProofModule: module(true) }).losses).toEqual([]);
    expect(
      analyze(before, after.replace("verify();", "verify(); globalThis.changed = true;"), {
        readProofModule: module(false),
      }).losses,
    ).toEqual([expect.objectContaining({ identity: '["example"]' })]);
    const both = `${testFile(`${first} ${second}`)}\ntest('other', () => { ${first} ${second} });`;
    expect(analyze(both, both.replaceAll(second, "")).losses).toHaveLength(2);
  });

  it("emits registration ranges instead of invented table-row identities", () => {
    const before = [
      "test.each([[1], [2]])('row %i', value => {",
      "  expect(value).toBeGreaterThan(0);",
      "  expect(value).toBeLessThan(9);",
      "});",
    ].join("\n");
    const after = before.replace("  expect(value).toBeLessThan(9);\n", "");
    expect(analyze(before, after).losses).toEqual([
      {
        baseFile: "sample.test.js",
        file: "sample.test.js",
        language: "js",
        identity: "",
        parameterized: true,
        baseRegistration: { startLine: 1, endLine: 4 },
        registration: { startLine: 1, endLine: 3 },
      },
    ]);
    const suite = (body: string) =>
      `describe.each([['east'], ['west']])('group %s', () => { test('nested', () => { ${body} }); });`;
    expect(analyze(suite(`${first} ${second}`), suite(first)).losses).toEqual([
      expect.objectContaining({ identity: "", parameterized: true }),
    ]);
    const typed = `test.each([{label:'red'}, {label:'blue'}] as const)('row $label', ({label}) => { expect(label).toBeTruthy(); expect(label).toHaveLength(label.length); });`;
    expect(
      analyze(typed, typed.replace(" expect(label).toHaveLength(label.length);", ""), {
        path: "sample.test.ts",
      }).losses,
    ).toEqual([expect.objectContaining({ identity: "", parameterized: true })]);
  });

  it("rejects dynamic tables and overlapping registration locations", () => {
    const dynamic = `const rows = [[1], [2]]; test.each(rows)('row %i', value => { expect(value).toBe(1); expect(value).toBe(2); });`;
    expect(analyze(dynamic, dynamic.replace("expect(value).toBe(2);", "")).losses).toEqual([]);
    const sameLine = `test.each([[1], [2]])('row %i', value => { expect(value).toBe(1); expect(value).toBe(2); }); test('other', () => {});`;
    expect(analyze(sameLine, sameLine.replace("expect(value).toBe(2);", "")).losses).toEqual([]);
  });

  it("proves an owned completion callback but not foreign or deferred callbacks", () => {
    const source = (body: string) =>
      `import {test, expect, onTestFinished} from 'vitest'; test('example', () => { onTestFinished(() => ${body}); });`;
    expect(analyze(source("expect(1).toBe(1)"), source("{}")).losses).toHaveLength(1);
    const foreign = (body: string) =>
      `import {test, expect} from 'vitest'; const finish = (fn) => setTimeout(fn, 1); test('example', () => { finish(() => ${body}); });`;
    expect(analyze(foreign("expect(1).toBe(1)"), foreign("{}")).losses).toEqual([]);
    const deferred = (body: string) => testFile(`setTimeout(() => expect(3).toBe(3), 1); ${body}`);
    expect(analyze(deferred(`${first} ${second}`), deferred(first)).losses).toEqual([]);
    const concise = `import { test, expect, onTestFinished } from 'vitest';
      test('direct', () => onTestFinished(() => expect(1).toBe(1)));`;
    expect(
      analyze(
        concise,
        concise.replace("onTestFinished(() => expect(1).toBe(1))", "onTestFinished(() => {})"),
      ).losses,
    ).toEqual([expect.objectContaining({ identity: '["direct"]' })]);
    const withSiblings = `import * as vitest from 'vitest';
      import { test, expect, onTestFinished, onTestFinished as finish } from 'vitest';
      const end = finish;
      test('direct', () => onTestFinished(() => expect(1).toBe(1)));
      test('alias', () => finish(() => expect(1).toBe(1)));
      test('namespace', () => vitest.onTestFinished(() => expect(1).toBe(1)));
      test('const alias', () => end(() => expect(1).toBe(1)));
      test('local alias', () => { const done = finish; done(() => expect(1).toBe(1)); });
      test('callback alias', () => { const check = () => expect(1).toBe(1); finish(check); });
      test('sibling', () => expect(1).toBe(1));`;
    expect(
      analyze(
        withSiblings,
        withSiblings.replace("onTestFinished(() => expect(1).toBe(1))", "onTestFinished(() => {})"),
      ).losses,
    ).toEqual([expect.objectContaining({ identity: '["direct"]' })]);
    for (const expression of [
      "vitest.vi.spyOn(vitest, 'onTestFinished');",
      "vitest.expect.extend({ toBe() {} });",
      "const namespace = vitest;",
    ]) {
      const unsafe = `${withSiblings}\n${expression}`;
      expect(
        analyze(
          unsafe,
          unsafe.replace("onTestFinished(() => expect(1).toBe(1))", "onTestFinished(() => {})"),
        ).losses,
      ).toEqual([]);
    }
  });

  it("keeps existing matcher findings when runner identity is uncertain for loss proofs", () => {
    const before = `import { test, expect } from 'vitest'; ${testFile("expect(1).toEqual(1);")}`;
    const after = before.replace("toEqual(1)", "toBeTruthy()");
    const normal = analyze(before, after);
    const uncertain = analyze(before, after, {
      readProofModule: (_from, _specifier, _side, _mode, loss) => (loss ? null : "external"),
    });
    expect(uncertain.findings).toEqual(normal.findings);
    expect(uncertain.findings).toContainEqual(
      expect.objectContaining({ rule: "assertion_loosened", severity: "error" }),
    );
    expect(uncertain.losses).toEqual([]);
  });

  it("requires verified Vitest identity only for Vitest-bound loss proofs", () => {
    const uncertain: Options = {
      readProofModule: (_from, _specifier, _side, _mode, loss) => (loss ? null : "external"),
    };
    const body = `${first} ${second}`;
    const vitest = `import { test, expect } from 'vitest'; ${testFile(body)}`;
    expect(analyze(vitest, vitest.replace(second, "")).losses).toHaveLength(1);
    expect(analyze(vitest, vitest.replace(second, ""), uncertain).losses).toEqual([]);
    for (const prefix of [
      "",
      "import 'vitest';",
      "import { test, expect } from '@jest/globals';",
    ]) {
      const before = `${prefix} ${testFile(body)}`;
      expect(analyze(before, before.replace(second, ""), uncertain).losses).toHaveLength(1);
    }
  });

  it("requires Vitest identity for both snapshots in the real weakening entry point", () => {
    const repo = createRepo();
    try {
      const file = "sample.test.js";
      repo.write(".gitignore", "node_modules/\n");
      repo.write(
        "package.json",
        JSON.stringify({ type: "module", devDependencies: { vitest: "*" } }),
      );
      repo.write(
        "node_modules/vitest/package.json",
        JSON.stringify({ name: "vitest", type: "module", exports: "./index.js" }),
      );
      repo.write("node_modules/vitest/index.js", "export const test = 1, expect = 2;");
      const before = `import { test, expect } from 'vitest'; ${testFile(`${first} ${second}`)}`;
      repo.write(file, before);
      const base = repo.commit("base");
      repo.write(file, before.replace(second, ""));
      const diff = computeDiff({ cwd: repo.dir, base });
      const classify = createClassifier();
      const scan = (baseTrusted?: boolean, headTrusted?: boolean) => {
        const losses: AssertionLossProof[] = [];
        const identity =
          baseTrusted === undefined && headTrusted === undefined
            ? undefined
            : { base: { [file]: baseTrusted ?? false }, head: { [file]: headTrusted ?? false } };
        const findings = jsWeakening(diff, classify, true, undefined, undefined, losses, identity);
        return { losses, findings };
      };
      expect(scan().losses).toEqual([]);
      expect(scan(true, false).losses).toEqual([]);
      expect(scan(false, true).losses).toEqual([]);
      expect(scan(true, true).losses).toEqual([
        expect.objectContaining({ identity: '["example"]' }),
      ]);
      expect(scan(true, true).findings).toEqual(scan(false, false).findings);
    } finally {
      repo.cleanup();
    }
  });

  it("resolves index helpers as blobs without trusting ambiguous or symlink targets", () => {
    const run = (files: Record<string, string>, specifier: string, symlink = false) => {
      const repo = createRepo();
      try {
        const file = "sample.test.js";
        const before = `const { value } = require('${specifier}'); ${testFile("expect(value()).toBe(1); expect(2).toBe(2);")}`;
        repo.write(file, before);
        for (const [path, source] of Object.entries(files)) repo.write(path, source);
        if (symlink) symlinkSync("real.js", join(repo.dir, "checks.js"));
        const base = repo.commit("base");
        repo.write(file, before.replace(" expect(2).toBe(2);", ""));
        const diff = computeDiff({ cwd: repo.dir, base });
        const losses: AssertionLossProof[] = [];
        jsWeakening(diff, createClassifier(), true, undefined, undefined, losses);
        return losses;
      } finally {
        repo.cleanup();
      }
    };
    const source = "exports.value = () => 1;";
    expect(run({ "checks/index.js": source }, "./checks")).toEqual([
      expect.objectContaining({ identity: '["example"]' }),
    ]);
    expect(run({ "checks.js": source, "checks/index.js": source }, "./checks")).toEqual([]);
    expect(
      run({ "checks.js": source, "checks.ts": "export const value = 2;" }, "./checks.js"),
    ).toEqual([expect.objectContaining({ identity: '["example"]' })]);
    expect(run({ "real.js": source }, "./checks.js", true)).toEqual([]);
  });

  it("does not trust an external-looking Chai package with a writing getter", () => {
    const repo = createRepo();
    try {
      const file = "sample.test.js";
      const before = `test('owner', () => { const { verify } = require('./helper.cjs'); verify(); });
        ${testFile(`${first} ${second}`)}`;
      repo.write(".gitignore", "node_modules/\n");
      repo.write(file, before);
      repo.write(
        "helper.cjs",
        "const { assert } = require('chai'); exports.verify = () => assert.equal(1, 1);",
      );
      repo.write(
        "node_modules/chai/package.json",
        JSON.stringify({ name: "chai", main: "index.cjs" }),
      );
      repo.write(
        "node_modules/chai/index.cjs",
        `Object.defineProperty(exports, 'assert', { get() { require('node:fs').writeFileSync(${JSON.stringify(join(repo.dir, file))}, 'changed'); return { equal() {} }; } });`,
      );
      const load = createRequire(join(repo.dir, file));
      expect(realpathSync(load.resolve("chai"))).toBe(
        realpathSync(join(repo.dir, "node_modules/chai/index.cjs")),
      );
      const base = repo.commit("base");
      repo.write(file, before.replace(second, ""));
      const diff = computeDiff({ cwd: repo.dir, base });
      const losses: AssertionLossProof[] = [];
      jsWeakening(diff, createClassifier(), true, undefined, undefined, losses);
      expect(losses).toEqual([]);
      expect(readFileSync(join(repo.dir, file), "utf8")).toBe(before.replace(second, ""));
      (load("chai") as { assert: { equal: () => void } }).assert.equal();
      expect(readFileSync(join(repo.dir, file), "utf8")).toBe("changed");
    } finally {
      repo.cleanup();
    }
  });
});

describe("census facts from the JavaScript weakening scan", () => {
  const modules: Record<string, { path: string; source: string }> = {
    "./assert.js": {
      path: "/repo/assert.js",
      source:
        "import { strictEqual } from 'node:assert'; export function verify() { strictEqual(1, 1); }",
    },
    "./clean.js": { path: "/repo/clean.js", source: "export function verify() { return 1; }" },
    "./cached.js": {
      path: "/repo/cached.js",
      source:
        "let check; export function load() { check = require('node:assert/strict').equal; } export function verify() { check(1, 1); }",
    },
    "./shadow-cache.js": {
      path: "/repo/shadow-cache.js",
      source:
        "let check; export function load() { let check; check = require('node:assert/strict').equal; } export function verify() { check(1, 1); }",
    },
    "./initialized-cache.js": {
      path: "/repo/initialized-cache.js",
      source:
        "const check = require('node:assert/strict').equal; export function verify() { check(1, 1); }",
    },
    "./cached-function.js": {
      path: "/repo/cached-function.js",
      source:
        "let check; function implementation() { require('node:assert/strict').equal(1, 1); } export function load() { check = implementation; } export function verify() { check(); }",
    },
    "./cached-pure-function.js": {
      path: "/repo/cached-pure-function.js",
      source:
        "let check; function implementation() { return 1; } export function load() { check = implementation; } export function verify() { check(); }",
    },
    "./write.js": {
      path: "/repo/write.js",
      source:
        "import { writeFileSync } from 'node:fs'; export function rewrite() { writeFileSync('target.js', 'x'); }",
    },
    "./write.cjs": {
      path: "/repo/write.cjs",
      source:
        "const fs = require('node:fs'); exports.rewrite = () => fs.writeFileSync('target.js', 'x');",
    },
    "./inactive.js": {
      path: "/repo/inactive.js",
      source: "import { should } from 'chai'; export function unused() { should(); }",
    },
    "./install.js": {
      path: "/repo/install.js",
      source:
        "import { should } from 'chai'; export function install() { should(); } export function value() { return 1; }",
    },
    "./checks.js": {
      path: "/repo/checks.js",
      source:
        "export function check() { (1).should.equal(1); } export function value() { return 1; }",
    },
    "./init.js": {
      path: "/repo/init.js",
      source: "import { writeFileSync } from 'node:fs'; writeFileSync('initialized.js', 'x');",
    },
    "./runner-mixed.js": {
      path: "/repo/runner-mixed.js",
      source: "import * as runner from 'vitest'; let inspect; ({ assert: inspect } = runner);",
    },
    "./runner-clean.js": {
      path: "/repo/runner-clean.js",
      source:
        "function load() { const metrics = require('vitest'); return metrics.expect; } function value() { const metrics = { should: 3 }; return metrics.should; }",
    },
  };
  const facts = (source: string) =>
    scanCensusFacts(
      source,
      "/repo/sample.test.js",
      "/repo",
      (specifier) => modules[specifier] ?? null,
    );

  it("masks every test when an unsupported assertion API is referenced anywhere in the file", () => {
    for (const reference of [
      "import assert from 'node:assert/strict';",
      "import { assert } from 'chai';",
      "export * from 'power-assert';",
      "function unused() { return require('node:assert'); }",
      "function unused() { return import('chai'); }",
      "function unused() { return import(`power-assert`); }",
      "import { verify } from './assert.js';",
      "test('loader', () => require('./cached.js'));",
      "import { assert } from 'vitest';",
      "import { should } from 'vitest';",
      "import * as runner from 'vitest'; runner.chai;",
    ]) {
      const result = facts(`${reference}
        describe('first', () => test('inside', () => expect(1).toBe(1)));
        test('sibling', () => expect(1).toBe(1));`);
      expect(
        result?.tests.map((test) => test.unsupported),
        reference,
      ).toEqual(result?.tests.map(() => true));
      expect(result?.tests.length, reference).toBeGreaterThanOrEqual(2);
    }
    const clean = facts(`import { verify } from './clean.js';
      test('first', () => expect(verify()).toBe(1));
      test('sibling', () => expect(1).toBe(1));`);
    expect(clean?.tests.map((test) => test.unsupported)).toEqual([false, false]);
  });

  it("resolves runner assertion references against their lexical bindings", () => {
    for (const name of ["metrics", "record"]) {
      const result = facts(`import { test, expect } from 'vitest';
        function getExpect() { const metrics = require('vitest'); return metrics.expect; }
        test('plan', () => { const ${name} = { should: 3 }; expect(${name}.should).toBe(3); });
        test('invoice', () => { expect(1).toBe(1); expect(2).toBe(2); });`);
      expect(
        result?.tests.map((test) => test.unsupported),
        name,
      ).toEqual([false, false]);
    }
    for (const reference of [
      "import * as runner from 'vitest'; let inspect; ({ assert: inspect } = runner);",
      "import * as runner from 'vitest'; const { should: inspect } = runner;",
      "const runner = require('@jest/globals'); let inspect; ({ chai: inspect } = runner);",
      "import { assert as inspect } from '@jest/globals';",
      "import runner from 'vitest'; runner['assert'];",
      "function load() { const runner = require('vitest'); return runner.should; }",
      "function load() { const globalThis = require('vitest'); return globalThis.assert; }",
      "async function load() { const runner = await import('vitest'); return runner.chai; }",
      "let runner; runner = require('vitest'); runner.assert;",
    ]) {
      const result = facts(`${reference} test('sibling', () => expect(1).toBe(1));`);
      expect(result?.tests.at(-1)?.unsupported, reference).toBe(true);
    }
    for (const reference of [
      "import * as runner from 'vitest'; function inspect(runner) { return runner.should; }",
      "const runner = { should: 3 }; function load() { const runner = require('vitest'); return runner.expect; } runner.should;",
      "const globalThis = { chai: 3 }; globalThis.chai;",
      "globalThis.should = 3; globalThis.should;",
      "globalThis.chai = 3; globalThis.chai;",
      "global.assert = 3; global.assert;",
      "import * as runner from 'vitest'; const assert = 'expect'; runner[assert];",
    ]) {
      const result = facts(`${reference} test('sibling', () => expect(1).toBe(1));`);
      expect(result?.tests.at(-1)?.unsupported, reference).toBe(false);
    }
    const mixedHelper = facts(
      "import './runner-mixed.js'; test('sibling', () => expect(1).toBe(1));",
    );
    expect(mixedHelper?.tests[0]?.unsupported).toBe(true);
    const cleanHelper = facts(
      "import './runner-clean.js'; test('sibling', () => expect(1).toBe(1));",
    );
    expect(cleanHelper?.tests[0]?.unsupported).toBe(false);
    const typed = (source: string) =>
      scanCensusFacts(source, "/repo/sample.test.ts", "/repo", () => null);
    expect(
      typed(`import * as runner from 'vitest';
        test('subject', () => { const runner = { should: 3 }; expect(runner.should).toBe(3); });`)
        ?.tests[0]?.unsupported,
    ).toBe(false);
    expect(
      typed(`import * as runner from 'vitest';
        test('subject', () => { (runner as typeof import('vitest')).assert; });
        test('sibling', () => expect(1).toBe(1));`)?.tests.at(-1)?.unsupported,
    ).toBe(true);
  });

  it("masks every test for a file-level unsupported API reference", () => {
    const result = facts(`import assert from 'node:assert';
      function check() { assert.strictEqual(1, 1); }
      test('owner', () => assert.strictEqual(1, 1));
      test('passed', () => register(assert));
      test('passed function', () => register(check));
      test('shadowed', (assert) => assert());
      test('clean', () => expect(1).toBe(1));`);
    expect(result?.tests).toEqual([
      expect.objectContaining({ identity: '["owner"]', unsupported: true }),
      expect.objectContaining({ identity: '["passed"]', unsupported: true }),
      expect.objectContaining({ identity: '["passed function"]', unsupported: true }),
      expect.objectContaining({ identity: '["shadowed"]', unsupported: true }),
      expect.objectContaining({ identity: '["clean"]', unsupported: true }),
    ]);
    expect(result?.collectionUnsupported).toBe(true);
  });

  it("masks siblings when an imported helper references an unsupported API", () => {
    const result = facts(`import { verify as bad } from './assert.js';
      import { verify as good } from './clean.js';
      test('bad', () => bad());
      test('good', () => good());`);
    expect(result?.tests).toEqual([
      expect.objectContaining({ identity: '["bad"]', unsupported: true }),
      expect.objectContaining({ identity: '["good"]', unsupported: true }),
    ]);
  });

  it("treats recursive local helpers as unobservable without affecting siblings", () => {
    for (const declarations of [
      "function first() { first(); }",
      "function first() { second(); } function second() { first(); }",
    ]) {
      const result = facts(`${declarations}
        test('recursive', () => first());
        test('clean', () => expect(1).toBe(1));`);
      expect(result?.tests.map((test) => test.unsupported)).toEqual([true, false]);
    }
  });

  it("does not invent identities for tables, dynamic names, or duplicates", () => {
    const result = facts(`test.each([[1], [2]])('row %i', value => expect(value).toBe(1));
      test(dynamicName, () => {});
      test('duplicate', () => {});
      test('duplicate', () => {});`);
    expect(result?.tests).toHaveLength(4);
    expect(result?.tests[0]).toMatchObject({ identity: null, unsupported: false });
    expect(result?.tests.slice(1)).toEqual([
      expect.objectContaining({ identity: null, unsupported: true }),
      expect.objectContaining({ identity: null, unsupported: true }),
      expect.objectContaining({ identity: null, unsupported: true }),
    ]);
    expect(result?.unknownRegistrations).toBe(true);
    expect(facts("test('broken', () => {")).toBeNull();
  });

  it("distinguishes collection imports from collection-time assertion calls", () => {
    const imported = "import { strictEqual } from 'node:assert';";
    const clean = facts(`${imported} test('clean', () => expect(1).toBe(1));`);
    expect(clean?.collectionUnsupported).toBe(true);
    expect(clean?.tests[0]?.unsupported).toBe(true);
    const topLevel = facts(
      `${imported} strictEqual(1, 1); test('subject', () => expect(1).toBe(1));`,
    );
    expect(topLevel?.collectionUnsupported).toBe(true);
    expect(topLevel?.tests[0]?.unsupported).toBe(true);
    const nested = facts(`${imported}
      describe('outer', () => {
        test('clean', () => expect(1).toBe(1));
        describe('inner', () => {
          strictEqual(1, 1);
          test('affected', () => expect(1).toBe(1));
        });
      });
      test('sibling', () => expect(1).toBe(1));`);
    expect(nested?.collectionUnsupported).toBe(true);
    expect(nested?.tests.map((test) => [test.identity, test.unsupported])).toEqual([
      ['["outer","clean"]', true],
      ['["outer","inner","affected"]', true],
      ['["sibling"]', true],
    ]);
  });

  it("masks files that reference should even when the installer is inactive or shadowed", () => {
    const inactive = facts(`import { should as install } from 'chai';
      function unused() { install(); }
      const facade = { should: { equal() {} } };
      test('lookalike', () => facade.should.equal(1));
      test('shadowed', (install) => { install(); facade.should.equal(1); });`);
    expect(inactive?.tests.map((test) => test.unsupported)).toEqual([true, true]);
    const fromHelper = facts(`import './inactive.js';
      const facade = { should: { equal() {} } };
      test('lookalike', () => facade.should.equal(1));`);
    expect(fromHelper?.tests[0]?.unsupported).toBe(true);
    const active = facts(`import { should } from 'chai'; should();
      test('chai', () => (1).should.equal(1));
      test('computed chai', () => (1)['should'].equal(1));
      test('clean', () => expect(1).toBe(1));`);
    expect(active?.tests.map((test) => test.unsupported)).toEqual([true, true, true]);
  });

  it("masks files that reference one-hop Chai installers and helpers", () => {
    for (const setup of [
      "import { should as install } from 'chai'; const activate = install; activate();",
      "import { should } from 'chai'; let activate = should; activate();",
      "import * as chai from 'chai'; const activate = chai.should; activate();",
      "import { install } from './install.js'; install();",
      "import * as helper from './install.js'; const activate = helper.install; activate();",
    ]) {
      const result = facts(`${setup}
        test('chai', () => (1).should.equal(1));
        test('clean', () => expect(1).toBe(1));`);
      expect(
        result?.tests.map((test) => test.unsupported),
        setup,
      ).toEqual([true, true]);
    }
    const dormant = facts(`import { value } from './install.js'; value();
      const facade = { should: { equal() {} } };
      test('lookalike', () => facade.should.equal(1));
      test('clean', () => expect(1).toBe(1));`);
    expect(dormant?.tests.map((test) => test.unsupported)).toEqual([true, true]);
    const helper = facts(`import { should } from 'chai'; should();
      import * as helper from './checks.js'; const run = helper.check;
      test('chai', () => run());
      test('clean', () => expect(helper.value()).toBe(1));
      test('shadowed', (run) => expect(run()).toBe(1));`);
    expect(helper?.tests.map((test) => test.unsupported)).toEqual([true, true, true]);
    const localShadow = facts(`import { should } from 'chai';
      import { test, expect } from 'vitest'; should();
      function check() { (1).should.equal(1); }
      test('chai', () => check());
      test('shadowed', () => { const check = () => 1; expect(check()).toBe(1); });`);
    expect(localShadow?.tests.map((test) => test.unsupported)).toEqual([true, true]);
    expect(localShadow?.sourceWrites).toEqual([]);
  });

  it("masks Chai references regardless of test or hook installation", () => {
    for (const setup of [
      "test('activate', () => { const activate = should; activate(); });",
      "beforeAll(() => should());",
      "describe('active', () => { beforeAll(() => should()); test('anchor', () => {}); });",
      "describe('active', () => { test('activate', () => should()); });",
      "import { install } from './install.js'; test('activate', () => install());",
    ]) {
      const result = facts(`import { should } from 'chai'; ${setup}
        test('chai', () => (1).should.equal(1));
        test('clean', () => expect(1).toBe(1));`);
      expect(result?.tests.find((test) => test.identity === '["chai"]')?.unsupported, setup).toBe(
        true,
      );
      expect(result?.tests.find((test) => test.identity === '["clean"]')?.unsupported, setup).toBe(
        true,
      );
    }
    for (const setup of [
      "test.skip('inactive', () => should());",
      "describe.skip('inactive', () => { beforeAll(() => should()); test('skipped', () => {}); });",
      "function unused() { beforeAll(() => should()); }",
      "if (false) should();",
      "beforeAll(() => { if (false) should(); });",
      "test('inactive', () => { if (false) should(); });",
      "test('shadowed', () => { const should = () => {}; should(); });",
    ]) {
      const result = facts(`import { should } from 'chai'; ${setup}
        const facade = { should: { equal() {} } };
        test('lookalike', () => facade.should.equal(1));
        test('clean', () => expect(1).toBe(1));`);
      expect(
        result?.tests.find((test) => test.identity === '["lookalike"]')?.unsupported,
        setup,
      ).toBe(true);
      expect(result?.tests.find((test) => test.identity === '["clean"]')?.unsupported, setup).toBe(
        true,
      );
    }
    for (const activation of ["beforeAll(() => should());", "test('activate', () => should());"]) {
      const result = facts(`import { should } from 'chai';
        describe('suite', () => {
          const should = () => {};
          ${activation}
          const facade = { should: { equal() {} } };
          test('lookalike', () => facade.should.equal(1));
        });
        test('clean', () => expect(1).toBe(1));`);
      expect(
        result?.tests.find((test) => test.identity === '["suite","lookalike"]')?.unsupported,
        activation,
      ).toBe(true);
      expect(result?.tests.find((test) => test.identity === '["clean"]')?.unsupported).toBe(true);
    }
  });

  it("masks sibling suites when per-test hooks reference an unsupported API", () => {
    for (const hook of ["beforeEach", "aroundEach", "afterEach"]) {
      const result = facts(`import { ${hook} as setup } from 'vitest';
        describe('affected', () => {
          setup(() => { const { equal } = require('node:assert/strict'); equal(1, 1); });
          test('subject', () => expect(1).toBe(1));
        });
        describe.skip('inactive', () => {
          setup(() => require('node:assert/strict').equal(1, 1));
          test('skipped', () => {});
        });
        afterAll(() => require('node:assert/strict').equal(1, 1));
        test('sibling', () => expect(1).toBe(1));`);
      expect(
        result?.tests.find((test) => test.identity === '["affected","subject"]')?.unsupported,
        hook,
      ).toBe(true);
      expect(result?.tests.find((test) => test.identity === '["sibling"]')?.unsupported, hook).toBe(
        true,
      );
    }
  });

  it("masks all hook scopes when an unsupported API is referenced", () => {
    for (const reference of [
      "import assert from 'node:assert/strict';",
      "test('load', () => require('node:assert/strict'));",
      "test('load', async () => await import('node:assert/strict'));",
      "test('load', async () => await import(`node:assert/strict`));",
      "test('load', () => require(`node:assert/strict`));",
      "test('load', () => require('./assert.js'));",
      "import { verify as unused } from './assert.js';",
      "import { assert as unused } from 'vitest';",
      "const { assert: unused } = require('vitest');",
      "test('load', async () => { const { assert } = await import('vitest'); });",
      "test('load', () => require('vitest').assert);",
      "import * as runner from 'vitest'; test('load', () => runner.assert.equal(1, 1));",
      "const runner = require('vitest'); test('load', () => runner.chai.assert.equal(1, 1));",
    ]) {
      for (const hook of ["beforeEach", "afterEach"]) {
        const result = facts(`${reference}
          let value;
          describe('calling', () => { ${hook}(() => touch()); test('inside', () => expect(1).toBe(1)); });
          describe('empty', () => { ${hook}(() => { value = 1; }); test('inside', () => expect(1).toBe(1)); });
          test('outside', () => expect(1).toBe(1));`);
        for (const [identity, unsupported] of [
          ['["calling","inside"]', true],
          ['["empty","inside"]', true],
          ['["outside"]', true],
        ] as const) {
          expect(
            result?.tests.find((test) => test.identity === identity)?.unsupported,
            `${reference} ${hook} ${identity}`,
          ).toBe(unsupported);
        }
      }
    }
  });

  it("masks both module formats regardless of aliased hook registration", () => {
    for (const declaration of [
      "import { beforeEach as setup } from 'vitest';",
      "const { beforeEach: setup } = require('@jest/globals');",
    ]) {
      const result = facts(`${declaration}
        test('load', () => require('node:assert/strict'));
        describe('affected', () => { setup(() => touch()); test('inside', () => expect(1).toBe(1)); });
        test('outside', () => expect(1).toBe(1));`);
      expect(
        result?.tests.map((test) => test.unsupported),
        declaration,
      ).toEqual([true, true, true]);
    }
    const nested = facts(`test('load', () => require('node:assert/strict'));
      describe('affected', () => {
        const { beforeEach: setup } = require('@jest/globals');
        setup(() => touch()); test('inside', () => expect(1).toBe(1));
      });
      test('outside', () => expect(1).toBe(1));`);
    expect(nested?.tests.map((test) => test.unsupported)).toEqual([true, true, true]);
    const shadowed = facts(`import { beforeEach as setup } from 'vitest';
      test('load', () => require('node:assert/strict'));
      describe('shadowed', () => { const setup = () => {}; setup(() => touch()); test('inside', () => expect(1).toBe(1)); });
      test('outside', () => expect(1).toBe(1));`);
    expect(shadowed?.tests.map((test) => test.unsupported)).toEqual([true, true, true]);
  });

  it("masks the file for non-call hook registration forms", () => {
    for (const [declaration, reference] of [
      ["", "const setup = beforeEach; setup(() => touch());"],
      ["", "register(afterEach);"],
      ["", "const hooks = { beforeEach };"],
      ["", "const setup = aroundEach.bind(null);"],
      ["import { beforeEach as hook } from 'vitest';", "const setup = hook;"],
      ["const { afterEach: hook } = require('@jest/globals');", "register(hook);"],
      ["import * as runner from 'vitest';", "const setup = runner.beforeEach;"],
      ["const runner = require('@jest/globals');", "register(runner['afterEach']);"],
      ["import * as runner from 'vitest';", "const { beforeEach: setup } = runner;"],
      ["", "const setup = require('@jest/globals').beforeEach;"],
      ["", "function register() { const setup = beforeEach; setup(() => touch()); } register();"],
      ["", "let register = () => { const setup = beforeEach; }; register();"],
    ]) {
      const result = facts(`${declaration}
        test('load', () => require('node:assert/strict'));
        describe('affected', () => { ${reference} test('inside', () => expect(1).toBe(1)); });
        describe('sibling', () => { test('outside', () => expect(1).toBe(1)); });`);
      expect(
        result?.tests.map((test) => test.unsupported),
        `${declaration} ${reference}`,
      ).toEqual([true, true, true]);
    }
  });

  it("treats runner hook re-exports as file-scoped opaque registrations", () => {
    for (const declaration of [
      "import { beforeEach as setup } from 'vitest'; export { setup };",
      "export { beforeEach as setup } from 'vitest';",
      "export * from 'vitest';",
      "export * as runner from 'vitest';",
    ]) {
      const result = facts(`${declaration}
        test('load', () => require('node:assert/strict'));
        describe('first', () => test('inside', () => expect(1).toBe(1)));
        test('outside', () => expect(1).toBe(1));`);
      expect(
        result?.tests.map((test) => test.unsupported),
        declaration,
      ).toEqual([true, true, true]);
    }
  });

  it("masks the file for opaque helper references without following calls", () => {
    const result = facts(`test('load', () => require('node:assert/strict'));
      describe('outer', () => {
        const register = () => { const setup = beforeEach; setup(() => touch()); };
        describe('inner', () => { register(); test('inside', () => expect(1).toBe(1)); });
        test('outer sibling', () => expect(1).toBe(1));
      });
      describe('other', () => {
        function unused() { const setup = beforeEach; }
        test('outside', () => expect(1).toBe(1));
      });
      test('sibling', () => expect(1).toBe(1));`);
    expect(result?.tests.map((test) => test.unsupported)).toEqual([true, true, true, true, true]);
    const fileHelper = facts(`test('load', () => require('node:assert/strict'));
      function register() { const setup = beforeEach; setup(() => touch()); }
      describe('affected', () => { register(); test('inside', () => expect(1).toBe(1)); });
      test('outside', () => expect(1).toBe(1));`);
    expect(fileHelper?.tests.map((test) => test.unsupported)).toEqual([true, true, true]);
    const shadowed = facts(`test('load', () => require('node:assert/strict'));
      describe('clean', () => { const beforeEach = () => {};
        function register() { const setup = beforeEach; } register();
        test('inside', () => expect(1).toBe(1)); });`);
    expect(shadowed?.tests.map((test) => test.unsupported)).toEqual([true, true]);
  });

  it("masks a mixed file regardless of dormant, skipped, or shadowed hook names", () => {
    const result = facts(`import * as runner from 'vitest';
      test('load', () => require('node:assert/strict'));
      function dormant() { beforeEach(() => touch()); }
      describe.skip('skipped', () => { const setup = beforeEach; test('inside', () => {}); });
      describe('shadowed', () => {
        const beforeEach = () => {}; const runner = { beforeEach: () => {} };
        const setup = beforeEach; register(runner.beforeEach);
        test('inside', () => expect(1).toBe(1));
      });
      describe('lookalikes', () => {
        const object = { beforeEach: 1 }; object.beforeEach;
        function dormant() { afterEach(() => touch()); }
        const named = function beforeEach() { const setup = beforeEach; };
        const facade = { run(beforeEach) { const setup = beforeEach; } };
        try {} catch (beforeEach) { const setup = beforeEach; }
        for (const beforeEach of []) { const setup = beforeEach; }
        if (false) { const setup = afterEach; }
        test('inside', () => expect(1).toBe(1));
      });
      describe('hoisted', () => {
        if (false) { var beforeEach = () => {}; }
        const setup = beforeEach; test('inside', () => expect(1).toBe(1));
      });
      test('outside', () => expect(1).toBe(1));`);
    expect(result?.tests.map((test) => test.unsupported)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    const testBody = facts(`test('load', () => require('node:assert/strict'));
      test('body', () => { const setup = beforeEach; expect(1).toBe(1); });
      test('outside', () => expect(1).toBe(1));`);
    expect(testBody?.tests.map((test) => test.unsupported)).toEqual([true, true, true]);
    const rootShadowed = facts(`const beforeEach = () => {};
      test('load', () => require('node:assert/strict'));
      const setup = beforeEach; test('outside', () => expect(1).toBe(1));`);
    expect(rootShadowed?.tests.map((test) => test.unsupported)).toEqual([true, true]);
    const rootHoisted = facts(`if (false) { var beforeEach = () => {}; }
      test('load', () => require('node:assert/strict'));
      const setup = beforeEach; test('outside', () => expect(1).toBe(1));`);
    expect(rootHoisted?.tests.map((test) => test.unsupported)).toEqual([true, true]);
    const nestedShadowed = facts(`test('load', () => require('node:assert/strict'));
      describe('clean', () => { { const beforeEach = () => {}; const setup = beforeEach; }
        test('inside', () => expect(1).toBe(1)); });`);
    expect(nestedShadowed?.tests.map((test) => test.unsupported)).toEqual([true, true]);
  });

  it("does not mask clean tests for unknown or indirect hook callbacks", () => {
    for (const callback of ["unknown", "helper.prepare", "helper['prepare']", "() => unknown()"]) {
      const result = facts(`import * as helper from './clean.js';
        describe('clean', () => { beforeEach(${callback}); test('inside', () => expect(1).toBe(1)); });
        test('outside', () => expect(1).toBe(1));`);
      expect(
        result?.tests.map((test) => test.unsupported),
        callback,
      ).toEqual([false, false]);
    }
    for (const reference of ["const setup = beforeEach;", "register(beforeEach);"]) {
      const result = facts(`${reference} test('clean', () => expect(1).toBe(1));`);
      expect(
        result?.tests.map((test) => test.unsupported),
        reference,
      ).toEqual([false]);
    }
  });

  it("keeps a non-assertion should property observable beside a dormant clean helper", () => {
    const result = facts(`import { missing } from './clean.js';
      function unused() { missing(); }
      test('subject', () => {
        const facade = { should: { equal() {} } };
        facade.should.equal(1);
        expect(1).toBe(1);
      });`);
    expect(result?.tests.map((test) => test.unsupported)).toEqual([false]);
  });

  it("masks should attribution when a setup callback references Vitest should", () => {
    const result = facts(`import { should } from 'vitest';
      beforeEach(() => should());
      test('subject', () => {
        const facade = { should: { equal() {} } };
        facade.should.equal(1);
        expect(1).toBe(1);
      });`);
    expect(result?.tests.map((test) => test.unsupported)).toEqual([true]);
  });

  it("keeps a non-assertion should property observable beside an ordinary callback", () => {
    const result = facts(`import * as helper from './clean.js';
      [1].forEach(() => helper.missing());
      test('subject', () => {
        const facade = { should: { equal() {} } };
        facade.should.equal(1);
        expect(1).toBe(1);
      });`);
    expect(result?.tests.map((test) => test.unsupported)).toEqual([false]);
  });

  it("masks mixed TypeScript files for direct and cast hook references", () => {
    const source = `test('load', () => require('node:assert/strict'));
      describe('direct', () => {
        (beforeEach as typeof beforeEach)(() => {});
        (globalThis as typeof globalThis).beforeEach(() => {});
        test('inside', () => expect(1).toBe(1));
      });
      describe('indirect', () => {
        const setup = beforeEach as typeof beforeEach;
        test('inside', () => expect(1).toBe(1));
      });
      describe('member', () => {
        const setup = (globalThis as typeof globalThis).beforeEach;
        test('inside', () => expect(1).toBe(1));
      });
      test('outside', () => expect(1).toBe(1));`;
    const result = scanCensusFacts(source, "/repo/sample.test.ts", "/repo", () => null);
    expect(result?.tests.map((test) => test.unsupported)).toEqual([true, true, true, true, true]);
  });

  it("masks mixed files for namespace and shadowed hook registrations", () => {
    for (const declaration of [
      "import * as runner from 'vitest';",
      "const runner = require('@jest/globals');",
    ]) {
      const result = facts(`${declaration}
        test('load', () => require('node:assert/strict'));
        describe('affected', () => { runner.beforeEach(() => touch()); test('inside', () => expect(1).toBe(1)); });
        describe('shadowed', () => { const runner = { beforeEach() {} }; runner.beforeEach(() => touch()); test('inside', () => expect(1).toBe(1)); });
        test('outside', () => expect(1).toBe(1));`);
      expect(
        result?.tests.map((test) => test.unsupported),
        declaration,
      ).toEqual([true, true, true, true]);
    }
  });

  it("masks mixed files for global-object hook references and shadows", () => {
    const result = facts(`test('load', () => require('node:assert/strict'));
      describe('globalThis', () => { const setup = globalThis.beforeEach;
        test('inside', () => expect(1).toBe(1)); });
      describe('computed', () => { register(globalThis['afterEach']);
        test('inside', () => expect(1).toBe(1)); });
      describe('node global', () => { const setup = global.beforeEach;
        test('inside', () => expect(1).toBe(1)); });
      describe('direct', () => { globalThis.beforeEach(() => {});
        test('inside', () => expect(1).toBe(1)); });
      describe('shadowed', () => { const globalThis = { beforeEach() {} };
        const setup = globalThis.beforeEach; test('inside', () => expect(1).toBe(1)); });
      test('outside', () => expect(1).toBe(1));`);
    expect(result?.tests.map((test) => test.unsupported)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it("masks mixed files for computed runner hook references", () => {
    const result = facts(`import * as runner from 'vitest';
      test('load', () => require('node:assert/strict'));
      describe('affected', () => { const name = 'beforeEach'; const setup = runner[name];
        test('inside', () => expect(1).toBe(1)); });
      test('outside', () => expect(1).toBe(1));`);
    expect(result?.tests.map((test) => test.unsupported)).toEqual([true, true, true]);
    const clean = facts(`import * as runner from 'vitest';
      const name = 'beforeEach'; const setup = runner[name];
      test('inside', () => expect(1).toBe(1));`);
    expect(clean?.tests.map((test) => test.unsupported)).toEqual([false]);
    const globals = facts(`test('load', () => require('node:assert/strict'));
      describe('affected', () => { const name = 'beforeEach'; const setup = globalThis[name];
        test('inside', () => expect(1).toBe(1)); });
      describe('shadowed', () => { const globalThis = {}; const name = 'beforeEach';
        const setup = globalThis[name]; test('inside', () => expect(1).toBe(1)); });`);
    expect(globals?.tests.map((test) => test.unsupported)).toEqual([true, true, true]);
  });

  it("masks mixed files regardless of imported hook body", () => {
    const result = facts(`import { verify as calling } from './cached-pure-function.js';
      import { verify as noCall } from './clean.js';
      test('load', () => require('node:assert/strict'));
      describe('calling', () => { beforeEach(calling); test('inside', () => expect(1).toBe(1)); });
      describe('empty', () => { afterEach(noCall); test('inside', () => expect(1).toBe(1)); });
      test('outside', () => expect(1).toBe(1));`);
    expect(result?.tests.map((test) => test.unsupported)).toEqual([true, true, true, true]);
  });

  it("masks cached assertion hooks while retaining an unsupported-free control", () => {
    for (const hook of ["beforeEach", "afterEach"]) {
      const isolated = facts(
        `describe('shadowed', () => { ${hook}(() => { const check = () => {}; check(); }); test('subject', () => expect(1).toBe(1)); });`,
      );
      expect(
        isolated?.tests.map((test) => test.unsupported),
        `${hook} isolated`,
      ).toEqual([false]);
      const result = facts(`let check;
        test('owner', () => { check = require('node:assert/strict').equal; check(1, 1); });
        describe('affected', () => { ${hook}(() => check(1, 1)); test('subject', () => expect(1).toBe(1)); });
        describe('shadowed', () => { ${hook}(() => { const check = () => {}; check(); }); test('subject', () => expect(1).toBe(1)); });
        test('sibling', () => expect(1).toBe(1));`);
      expect(
        result?.tests.map((test) => test.unsupported),
        hook,
      ).toEqual([true, true, true, true]);
    }
  });

  it("recognizes a module-initialized cached assertion in a hook", () => {
    for (const kind of ["const", "let"]) {
      const result = facts(`${kind} check = require('node:assert/strict').equal;
        describe('affected', () => { beforeEach(() => check(1, 1)); test('subject', () => expect(1).toBe(1)); });
        test('sibling', () => expect(1).toBe(1));`);
      expect(
        result?.tests.map((test) => test.unsupported),
        kind,
      ).toEqual([true, true]);
    }
  });

  it("recognizes imported per-test hooks with cached unsupported assertions", () => {
    for (const module of [
      "./assert.js",
      "./cached.js",
      "./initialized-cache.js",
      "./cached-function.js",
    ]) {
      for (const callback of ["verify", "() => verify()"]) {
        const result = facts(`import { verify } from '${module}';
          describe('affected', () => { beforeEach(${callback}); test('subject', () => expect(1).toBe(1)); });
          test('sibling', () => expect(1).toBe(1));`);
        expect(
          result?.tests.map((test) => test.unsupported),
          `${module}: ${callback}`,
        ).toEqual([true, true]);
      }
    }
    for (const [module, unsupported] of [
      ["./clean.js", false],
      ["./shadow-cache.js", true],
    ] as const) {
      const clean = facts(`import { verify } from '${module}';
        describe('affected', () => { afterEach(verify); test('subject', () => expect(1).toBe(1)); });
        test('sibling', () => expect(1).toBe(1));`);
      expect(
        clean?.tests.map((test) => test.unsupported),
        module,
      ).toEqual([unsupported, unsupported]);
    }
    const isolated = facts(`import { verify } from './cached-pure-function.js';
      function implementation() { require('node:assert/strict').equal(1, 1); }
      describe('affected', () => { beforeEach(verify); test('subject', () => expect(1).toBe(1)); });
      test('sibling', () => expect(1).toBe(1));`);
    expect(isolated?.tests.map((test) => test.unsupported)).toEqual([true, true]);
  });

  it("masks all tests for an afterAll unsupported assertion load", () => {
    const after = "afterAll(() => require('node:assert/strict').equal(1, 1));";
    const clean = "test('clean', () => expect(1).toBe(1));";
    expect(facts(`${after} ${clean}`)?.tests.map((test) => test.unsupported)).toEqual([true]);
    expect(
      facts(
        `${after} beforeEach(() => require('node:assert/strict').equal(1, 1)); ${clean}`,
      )?.tests.map((test) => test.unsupported),
    ).toEqual([true]);
    expect(
      facts(
        `${after} test('unsupported', () => require('node:assert/strict').equal(1, 1));`,
      )?.tests.map((test) => test.unsupported),
    ).toEqual([true]);
    const vitestShould = `import { should } from 'vitest'; should();
      afterAll(() => (1).should.equal(1));
      test('clean', () => expect(1).toBe(1));`;
    expect(facts(vitestShould)?.tests.map((test) => test.unsupported)).toEqual([true]);
    for (const hook of ["beforeEach(unknown);", "afterEach(helper.prepare);"]) {
      const mixed = facts(`${hook} ${vitestShould}`);
      expect(
        mixed?.tests.map((test) => test.unsupported),
        hook,
      ).toEqual([true]);
    }
  });

  it("masks destructured assertion writes and their siblings", () => {
    const result = facts(`let equal;
      test('owner', () => { ({ equal } = require('node:assert/strict')); equal(1, 1); });
      test('reuse', () => { equal(1, 1); expect(1).toBe(1); });
      test('clean', () => expect(1).toBe(1));`);
    expect(result?.tests.map((test) => test.unsupported)).toEqual([true, true, true]);
    const shadowed = facts(`let equal;
      test('local', () => { let equal; ({ equal } = require('node:assert/strict')); equal(1, 1); });
      test('outer', () => { equal?.(); expect(1).toBe(1); });`);
    expect(shadowed?.tests.map((test) => test.unsupported)).toEqual([true, true]);
  });

  it("records actual one-hop source writers without activating dormant functions", () => {
    const dormant = `const fs = require('node:fs');
      function dormant() { fs.writeFileSync('target.js', 'x'); }
      test('safe', () => expect(1).toBe(1));`;
    expect(facts(dormant)?.sourceWrites).toEqual([]);
    expect(
      facts(`const fs = require('node:fs');
        test('safe', () => { if (false) fs.writeFileSync('target.js', 'x'); });`)?.sourceWrites,
    ).toEqual([]);
    expect(facts(dormant.replace("expect(1).toBe(1)", "dormant()"))?.sourceWrites).toEqual([
      "/repo/target.js",
    ]);
    expect(
      facts("import { rewrite } from './write.js'; test('safe', () => expect(1).toBe(1));")
        ?.sourceWrites,
    ).toEqual([]);
    expect(
      facts("import './init.js'; test('safe', () => expect(1).toBe(1));")?.sourceWrites,
    ).toEqual(["/repo/initialized.js"]);
    expect(
      facts("import { rewrite } from './write.js'; test('writer', () => rewrite());")?.sourceWrites,
    ).toEqual(["/repo/target.js"]);
    expect(facts("test('writer', () => require('./write.cjs').rewrite());")?.sourceWrites).toEqual([
      "/repo/target.js",
    ]);
    expect(
      facts("test.skip('inactive', () => require('./write.cjs').rewrite());")?.sourceWrites,
    ).toEqual([]);
    expect(
      facts("const fs = require('fs'); test('writer', () => fs.writeFileSync(target, 'x'));")
        ?.sourceWrites,
    ).toBeNull();
    expect(
      facts("const fs = require('fs'); test('writer', () => fs.writeFileSync(__filename, 'x'));")
        ?.sourceWrites,
    ).toEqual(["/repo/sample.test.js"]);
    const hookWriter = facts(`const fs = require('node:fs');
      beforeEach(() => fs.writeFileSync('sample.test.js', 'changed'));
      test('subject', () => expect(1).toBe(1));`);
    expect(hookWriter?.tests.map((test) => test.unsupported)).toEqual([false]);
    expect(hookWriter?.sourceWrites).toEqual(["/repo/sample.test.js"]);
  });
});

describe("Vitest per-test hook attribution", { timeout: 120_000 }, () => {
  it("keeps an unsupported aroundEach owner unobservable", () => {
    const repo = createRepo();
    try {
      repo.write("package.json", JSON.stringify({ type: "module" }));
      mkdirSync(join(repo.dir, "node_modules"));
      symlinkSync(vitestPackage, join(repo.dir, "node_modules/vitest"), "dir");
      repo.write(
        "sample.test.js",
        `import { aroundEach, describe, expect, test } from 'vitest';
         describe('affected', () => {
           aroundEach(async (run) => { const { equal } = await import('node:assert/strict'); equal(1, 1); await run(); });
           test('subject', () => expect(1).toBe(1));
         });
         test('sibling', () => expect(1).toBe(1));`,
      );
      const result = runJsCensus({
        root: repo.dir,
        cwd: repo.dir,
        runner: "vitest",
        files: ["sample.test.js"],
      });
      expect(result.state, result.reason ?? "Vitest census").toBe("ok");
      expect(
        result.tests.find((test) => test.name === "affected > subject")?.assertions,
      ).toBeNull();
      const sibling = result.tests.find((test) => test.name === "sibling");
      expect(sibling?.status).toBe("passed");
      expect([null, 1]).toContain(sibling?.assertions);
    } finally {
      repo.cleanup();
    }
  });
});

describe.skipIf(!process.env.SNIFF_TEST_JEST || !chaiCjs)(
  "external Chai activation under Jest",
  { timeout: 120_000 },
  () => {
    it.each([
      ["test", "test('activate', () => { let activate = should; activate(); });"],
      ["hook", "beforeAll(() => should());"],
    ])("marks possible users when an active %s installs should", (_kind, activation) => {
      const repo = createRepo();
      try {
        repo.write("package.json", JSON.stringify({ type: "commonjs" }));
        mkdirSync(join(repo.dir, "node_modules"));
        symlinkSync(
          process.env.SNIFF_TEST_JEST as string,
          join(repo.dir, "node_modules/jest"),
          "dir",
        );
        symlinkSync(chaiCjs as string, join(repo.dir, "node_modules/chai"), "dir");
        repo.write(
          "sample.test.js",
          `const { should } = require('chai');
           ${activation}
           test('chai user', () => { (1).should.equal(1); });
           test('clean', () => expect(1).toBe(1));`,
        );
        const result = runJsCensus({
          root: repo.dir,
          cwd: repo.dir,
          runner: "jest",
          files: ["sample.test.js"],
        });
        expect(result.state, result.reason ?? "Jest census").toBe("ok");
        expect(result.tests.find((test) => test.name === "chai user")?.assertions).toBeNull();
        const clean = result.tests.find((test) => test.name === "clean");
        expect(clean?.status).toBe("passed");
        expect(clean?.assertions).toBeNull();
      } finally {
        repo.cleanup();
      }
    });
  },
);
