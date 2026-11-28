import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import { runJsCensus } from "../src/census/js.js";
import { assertionEvidence } from "../src/census/js-attribution.js";

type Runner = "vitest" | "jest";

const require = createRequire(import.meta.url);
const runners: Record<Runner, string | undefined> = {
  vitest: process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json")),
  jest: process.env.SNIFF_TEST_JEST,
};
const sandboxes: string[] = [];

function project(runner: Runner) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "sniff-symlink-root-"));
  sandboxes.push(sandbox);
  const physical = path.join(sandbox, "physical");
  const root = path.join(sandbox, "linked");
  const outside = path.join(sandbox, "outside");
  mkdirSync(path.join(physical, "node_modules"), { recursive: true });
  mkdirSync(outside);
  symlinkSync(physical, root, "dir");
  symlinkSync(runners[runner] as string, path.join(root, "node_modules", runner), "dir");
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({
      type: runner === "vitest" ? "module" : "commonjs",
      ...(runner === "jest" ? { jest: { testMatch: ["**/*.test.cjs"] } } : {}),
    }),
  );
  return { root, physical, outside };
}

afterEach(() => {
  for (const sandbox of sandboxes.splice(0)) rmSync(sandbox, { recursive: true, force: true });
});

describe("symlinked census roots", { timeout: 120_000 }, () => {
  it("finds in-root helpers without following symlink escapes", () => {
    const p = project("vitest");
    const owner = path.join(p.root, "owner.test.js");
    const victim = path.join(p.root, "victim.test.js");
    expect(realpathSync(p.root)).not.toBe(p.root);
    writeFileSync(victim, "export const value = 1;");
    writeFileSync(
      path.join(p.root, "assert-helper.mjs"),
      "import { equal } from 'node:assert/strict'; export const verify = () => equal(1, 1);",
    );
    writeFileSync(
      owner,
      `import { verify } from './assert-helper.mjs';
       test('owner', () => verify()); test('independent', () => expect(1).toBe(1));`,
    );
    expect(assertionEvidence(owner, p.root)).toMatchObject({ owners: [0], sourceWrites: [] });

    writeFileSync(
      path.join(p.root, "write-helper.mjs"),
      `import { writeFileSync } from 'node:fs'; export function rewrite() { writeFileSync(${JSON.stringify(victim)}, 'data'); }`,
    );
    writeFileSync(
      owner,
      "import { rewrite } from './write-helper.mjs'; test('writer', () => rewrite());",
    );
    expect(assertionEvidence(owner, p.root)?.sourceWrites).toEqual([victim]);

    writeFileSync(
      path.join(p.outside, "escape.mjs"),
      `import { equal } from 'node:assert/strict'; import { writeFileSync } from 'node:fs';
       export function escape() { equal(1, 1); writeFileSync(${JSON.stringify(victim)}, 'data'); }`,
    );
    symlinkSync(path.join(p.outside, "escape.mjs"), path.join(p.root, "escape.mjs"));
    writeFileSync(
      owner,
      "import { escape } from './escape.mjs'; test('external', () => escape());",
    );
    expect(assertionEvidence(owner, p.root)).toMatchObject({
      owners: [],
      sourceWrites: [],
      collectionUnsupported: false,
    });
    writeFileSync(path.join(p.outside, "escape.test.js"), "test('external', () => {});");
    symlinkSync(path.join(p.outside, "escape.test.js"), path.join(p.root, "escape.test.js"));
    expect(
      runJsCensus({ root: p.root, cwd: p.root, files: ["escape.test.js"], runner: "vitest" }).state,
    ).toBe("unverified");
  });

  it("treats a dangling write-target symlink as unobservable", () => {
    const p = project("vitest");
    symlinkSync(path.join(p.outside, "missing"), path.join(p.root, "dangling"));
    writeFileSync(
      path.join(p.root, "dangling.test.js"),
      `import { writeFileSync } from 'node:fs'; import { test, expect } from 'vitest';
       test('possible writer', () => { if (false) writeFileSync('dangling', 'data'); expect(1).toBe(1); });`,
    );
    expect(
      runJsCensus({ root: p.root, cwd: p.root, files: ["dangling.test.js"], runner: "vitest" }),
    ).toMatchObject({ state: "ok", tests: [{ name: "possible writer", assertions: null }] });
  });

  describe.each<Runner>(["vitest", "jest"])("%s", (runner) => {
    it.skipIf(!runners[runner]).each([false, true])(
      "canonicalizes one-hop writes without hiding a sibling (remove alias: %s)",
      (removeAlias) => {
        const p = project(runner);
        const extension = runner === "vitest" ? "js" : "cjs";
        const victimName = `victim.test.${extension}`;
        const writerName = `writer.test.${extension}`;
        const safeName = `safe.test.${extension}`;
        const victim = path.join(p.root, victimName);
        const target = removeAlias ? path.join(p.root, "victim-link") : victim;
        const marker = path.join(p.root, "victim-ready");
        const helper = runner === "vitest" ? "write-helper.mjs" : "write-helper.cjs";
        const clean =
          runner === "vitest"
            ? `import { writeFileSync } from 'node:fs'; import { test, expect } from 'vitest';
             test('victim', () => { writeFileSync(${JSON.stringify(marker)}, 'ready'); expect(1).toBe(1); expect(2).toBe(2); });`
            : "test('victim', () => { expect(1).toBe(1); expect(2).toBe(2); });";
        writeFileSync(victim, clean);
        writeFileSync(
          path.join(p.root, helper),
          runner === "vitest"
            ? `import { writeFileSync, unlinkSync } from 'node:fs'; export function rewrite() { writeFileSync(${JSON.stringify(target)}, ${JSON.stringify(clean)}); ${removeAlias ? `unlinkSync(${JSON.stringify(target)});` : ""} }`
            : `const fs = require('node:fs'); exports.rewrite = () => { fs.writeFileSync(${JSON.stringify(target)}, ${JSON.stringify(clean)}); ${removeAlias ? `fs.unlinkSync(${JSON.stringify(target)});` : ""} };`,
        );
        writeFileSync(
          path.join(p.root, writerName),
          runner === "vitest"
            ? `import { existsSync } from 'node:fs'; import { test } from 'vitest'; import { rewrite } from './${helper}';
             test('writer', async () => { for (let i = 0; i < 200 && !existsSync(${JSON.stringify(marker)}); i++) await new Promise(resolve => setTimeout(resolve, 10)); if (!existsSync(${JSON.stringify(marker)})) throw Error('victim did not run'); rewrite(); });`
            : `const { rewrite } = require('./${helper}'); test('writer', () => rewrite());`,
        );
        const safe = (extra: boolean) =>
          `${runner === "vitest" ? "import { test, expect } from 'vitest';" : ""}
         test('independent', () => { expect(1).toBe(1); ${extra ? "expect(2).toBe(2);" : ""} });`;
        const run = (extra: boolean) => {
          rmSync(marker, { force: true });
          if (removeAlias) {
            rmSync(target, { force: true });
            symlinkSync(victim, target);
          }
          writeFileSync(path.join(p.root, safeName), safe(extra));
          return runJsCensus({
            root: p.root,
            cwd: p.root,
            files: [writerName, victimName, safeName],
            runner,
          });
        };
        const base = run(true);
        const head = run(false);
        for (const result of [base, head]) {
          expect(result.state).toBe("ok");
          expect(result.tests.find((test) => test.name === "victim")?.assertions).toBeNull();
        }
        expect(readFileSync(victim, "utf8")).toBe(clean);
        expect(base.tests.find((test) => test.name === "independent")?.assertions).toBe(2);
        expect(head.tests.find((test) => test.name === "independent")?.assertions).toBe(1);
        expect(compareCensus(base, head, [])).toContainEqual(
          expect.objectContaining({ rule: "assertions_removed", test: "independent" }),
        );
      },
    );
  });
});
