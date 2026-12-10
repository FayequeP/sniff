import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  check,
  cleanupRepos,
  countErrors,
  file,
  fixture,
  imports,
  type Mode,
  nativeJestCounts,
  observed,
  one,
  runners,
  two,
  warningFor,
} from "./helpers/option-d-js.js";

afterEach(cleanupRepos);

describe.skipIf(!runners.vitest)(
  "Vitest binding reference regressions",
  { timeout: 120_000 },
  () => {
    it.each<Mode>(["working", "fixed"])(
      "resolves unrelated should properties independently of runner bindings (%s)",
      (mode) => {
        for (const name of ["metrics", "record"]) {
          const source = `${imports("vitest")}function getExpect() { const metrics = require('vitest'); return metrics.expect; }
test('plan', () => { const ${name} = { should: 3 }; expect(${name}.should).toBe(3); });
test('invoice', () => { ${two} });\n`;
          const verdict = check(
            fixture("vitest", { [file]: source }),
            { [file]: source.replace(two, one) },
            mode,
          );
          expect(verdict.status, `${name}: ${JSON.stringify(verdict)}`).toBe("fail");
          expect(observed(verdict, "base", "invoice")?.assertions).toBe(2);
          expect(observed(verdict, "head", "invoice")?.assertions).toBe(1);
          expect(countErrors(verdict)).toEqual([expect.objectContaining({ test: "invoice" })]);
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "masks sibling counts when a runner assertion is destructured by assignment (%s)",
      (mode) => {
        const source = `${imports("vitest")}import * as runner from 'vitest';
let inspect; ({ assert: inspect } = runner);
test('unsupported', () => inspect.equal(1, 1));
test('subject', () => { ${two} });\n`;
        const verdict = check(
          fixture("vitest", { [file]: source }),
          { [file]: source.replace(two, one) },
          mode,
        );
        expect(verdict.status, JSON.stringify(verdict)).toBe("pass");
        expect(observed(verdict, "base", "subject")?.assertions).toBeNull();
        expect(observed(verdict, "head", "subject")?.assertions).toBeNull();
        expect(warningFor(verdict, "subject"), JSON.stringify(verdict.weakening)).toBe(true);
        expect(countErrors(verdict)).toEqual([]);
      },
    );
  },
);

describe.skipIf(!runners.jest)("Jest counter interference", { timeout: 120_000 }, () => {
  it.each<Mode>(["working", "fixed"])(
    "warns for an independent loss when afterAll uses a native assertion (%s)",
    (mode) => {
      const source =
        "afterAll(() => require('node:assert/strict').equal(1, 1));\n" +
        `test('subject', () => { ${two} });\n` +
        `test('sibling', () => { ${one} });\n`;
      const verdict = check(
        fixture("jest", { [file]: source }),
        {
          [file]: source.replace(two, one),
        },
        mode,
      );

      expect(verdict.status, JSON.stringify(verdict)).toBe("pass");
      expect(observed(verdict, "base", "subject")?.assertions).toBeNull();
      expect(observed(verdict, "head", "subject")?.assertions).toBeNull();
      expect(observed(verdict, "base", "sibling")?.assertions).toBeNull();
      expect(observed(verdict, "head", "sibling")?.assertions).toBeNull();
      expect(warningFor(verdict, "subject")).toBe(true);
      expect(countErrors(verdict)).toEqual([]);
    },
  );

  it.each<Mode>(["working", "fixed"])(
    "warns for an imported afterAll reorder and a harmless recipient edit (%s)",
    (mode) => {
      const suite =
        "describe('suite', () => { test('inside', () => expect(1).toBe(1)); afterAll(verify); });\n";
      const alpha = "test('alpha', () => { expect(1).toBe(1); });\n";
      const beta = "test('beta', () => { expect(1).toBe(1); });\n";
      const prefix = "const { verify } = require('./helper.cjs');\n";
      const project = fixture("jest", {
        "helper.cjs": "exports.verify = () => { expect(1).toBe(1); };\n",
        [file]: prefix + suite + alpha + beta,
      });
      const before = nativeJestCounts(project);
      const headSource = prefix + suite + beta + alpha.replace("{ expect", "{ void 0; expect");
      project.repo.write(file, headSource);
      const after = nativeJestCounts(project);
      expect([before.alpha, after.alpha]).toEqual([2, 1]);
      const verdict = check(project, { [file]: headSource }, mode);
      expect(verdict.status, JSON.stringify(verdict)).toBe("pass");
      expect(countErrors(verdict)).toEqual([]);
      expect(warningFor(verdict, "alpha"), JSON.stringify(verdict.weakening)).toBe(true);
    },
  );

  it("retains a static loss warning when an afterAll assertion masks the runtime drop", () => {
    const prefix = "const { verify } = require('./helper.cjs');\n";
    const suite =
      "describe('suite', () => { test('inside', () => expect(1).toBe(1)); afterAll(verify); });\n";
    const other = `test('other', () => { ${one} });\n`;
    const subject = `test('subject', () => { ${two} });\n`;
    const project = fixture("jest", {
      "helper.cjs": "exports.verify = () => { expect(3).toBe(3); };\n",
      [file]: prefix + suite + other + subject,
    });
    const before = nativeJestCounts(project);
    const afterSource = prefix + other + suite + subject.replace(two, one);
    project.repo.write(file, afterSource);
    const after = nativeJestCounts(project);
    expect([before.subject, after.subject]).toEqual([2, 2]);
    const verdict = check(project, { [file]: afterSource });
    expect(verdict.status, JSON.stringify(verdict)).toBe("pass");
    expect(countErrors(verdict)).toEqual([]);
    expect(verdict.weakening).toContainEqual(
      expect.objectContaining({
        rule: "assertions_removed",
        severity: "warning",
        test: expect.stringContaining("subject"),
      }),
    );
  });
});

describe("Vitest TypeScript and test-owned completion", { timeout: 120_000 }, () => {
  it("keeps a symlinked runner's static loss unverified", () => {
    const before = `import { test, expect } from 'vitest';\ntest('subject', () => { ${two} });\n`;
    const verdict = check(fixture("vitest", { [file]: before }, true), {
      [file]: before.replace(two, one),
    });
    expect(observed(verdict, "base", "subject")?.assertions).toBe(2);
    expect(observed(verdict, "head", "subject")?.assertions).toBe(1);
    expect(countErrors(verdict)).toEqual([]);
    expect(warningFor(verdict, "subject"), JSON.stringify(verdict.weakening)).toBe(true);
    expect(verdict.status).toBe("pass");
  });

  describe.each(["genuine", "fake"] as const)("nested %s Vitest project", (kind) => {
    it.each<Mode>(["working", "fixed"])("classifies a direct matcher loss (%s)", (mode) => {
      const name = "packages/app/nested/sample.test.js";
      const before = `import { test, expect } from 'vitest';\ntest('subject', () => { ${two} });\n`;
      const project = fixture("vitest", {
        "packages/app/package.json": JSON.stringify({
          private: true,
          type: "module",
          scripts: { test: "vitest" },
          devDependencies: { vitest: "*" },
        }),
        [name]: before,
      });
      if (kind === "fake") {
        const fake = "packages/app/nested/node_modules/vitest";
        project.repo.write(
          `${fake}/package.json`,
          JSON.stringify({ name: "vitest", type: "module", exports: "./index.js" }),
        );
        project.repo.write(
          `${fake}/index.js`,
          "export function test() {} export function expect() { return { toBe() {} }; }\n",
        );
        const resolved = execFileSync(
          process.execPath,
          [
            "--experimental-import-meta-resolve",
            "--input-type=module",
            "--eval",
            "process.stdout.write(import.meta.resolve(process.argv[1], process.argv[2]))",
            "--",
            "vitest",
            pathToFileURL(join(project.repo.dir, name)).href,
          ],
          { encoding: "utf8" },
        );
        expect(realpathSync(fileURLToPath(resolved))).toBe(
          realpathSync(join(project.repo.dir, fake, "index.js")),
        );
      }
      const verdict = check(
        project,
        { [name]: before.replace(two, one) },
        mode,
        join(project.repo.dir, "packages/app"),
      );
      expect(observed(verdict, "base", "subject")?.assertions).toBe(2);
      expect(observed(verdict, "head", "subject")?.assertions).toBe(1);
      if (kind === "fake") {
        expect(verdict.status, JSON.stringify(verdict)).toBe("pass");
        expect(countErrors(verdict)).toEqual([]);
        expect(warningFor(verdict, "subject"), JSON.stringify(verdict.weakening)).toBe(true);
      } else {
        expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
        expect(countErrors(verdict)).toEqual([
          expect.objectContaining({ file: name, test: "subject", severity: "error" }),
        ]);
      }
    });
  });

  it.each<Mode>(["working", "fixed"])(
    "corroborates uniquely observed inline as-const table rows (%s)",
    (mode) => {
      const name = "sample.test.ts";
      const before = `import { test, expect } from 'vitest';
test.each([{ label: 'red' }, { label: 'blue' }] as const)('row $label', ({ label }) => { expect(label).toBeTruthy(); expect(label).toHaveLength(label.length); });\n`;
      const after = before.replace(" expect(label).toHaveLength(label.length);", "");
      const verdict = check(fixture("vitest", { [name]: before }), { [name]: after }, mode);
      const rows = verdict.census?.base.tests ?? [];
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((row) => row.identity)).size).toBe(2);
      for (const row of rows) {
        expect(row.assertions).toBe(2);
        expect(
          verdict.census?.head.tests.find((test) => test.identity === row.identity)?.assertions,
        ).toBe(1);
      }
      expect(
        countErrors(verdict)
          .map((finding) => finding.test)
          .sort(),
      ).toEqual(rows.map((row) => row.name).sort());
    },
  );

  it("blocks loss of a matcher in a test-owned onTestFinished callback", () => {
    const before = `import { test, expect, onTestFinished } from 'vitest';
test('owned', () => { onTestFinished(() => { expect(1).toBe(1); }); });\n`;
    const verdict = check(fixture("vitest", { [file]: before }), {
      [file]: before.replace("expect(1).toBe(1);", ""),
    });
    expect(observed(verdict, "base", "owned")?.assertions).toBe(1);
    expect(observed(verdict, "head", "owned")?.assertions).toBe(0);
    expect(countErrors(verdict)).toContainEqual(expect.objectContaining({ test: "owned" }));
    expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
  });
});
