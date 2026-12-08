import { execFileSync } from "node:child_process";
import {
  constants,
  cpSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import type { Verdict } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

type Runner = "jest" | "vitest";
type Mode = "working" | "fixed";
type Files = Record<string, string>;

const require = createRequire(import.meta.url);
const runners: Record<Runner, string | undefined> = {
  jest: process.env.SNIFF_TEST_JEST,
  vitest: process.env.SNIFF_TEST_VITEST ?? dirname(require.resolve("vitest/package.json")),
};
const repos: Repo[] = [];
const file = "sample.test.js";
const one = "expect(1).toBe(1);";
const two = `${one} expect(2).toBe(2);`;

afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});

function imports(runner: Runner) {
  return runner === "vitest"
    ? "import { afterAll, describe, expect, it, test } from 'vitest';\n"
    : "";
}

function fixture(runner: Runner, before: Files, symlinkRunner = false) {
  const repo = createRepo();
  repos.push(repo);
  repo.write(".gitignore", "node_modules/\n");
  repo.write(
    "package.json",
    JSON.stringify({
      private: true,
      type: runner === "vitest" ? "module" : "commonjs",
      scripts: { test: runner },
      devDependencies: { [runner]: "*" },
    }),
  );
  for (const [name, source] of Object.entries(before)) repo.write(name, source);
  const base = repo.commit("base");
  const modules = join(repo.dir, "node_modules");
  mkdirSync(modules);
  if (runner === "jest" || symlinkRunner) {
    symlinkSync(runners[runner] as string, join(modules, runner), "dir");
  } else {
    const source = realpathSync(runners.vitest as string);
    cpSync(source, join(modules, "vitest"), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
    });
    for (const name of readdirSync(dirname(source))) {
      if (name === "vitest" || name === ".bin") continue;
      const dependency = join(dirname(source), name);
      if (statSync(dependency, { throwIfNoEntry: false })?.isDirectory()) {
        symlinkSync(realpathSync(dependency), join(modules, name), "dir");
      }
    }
  }
  return { repo, base };
}

function check(
  project: ReturnType<typeof fixture>,
  after: Files,
  mode: Mode = "working",
  cwd = project.repo.dir,
) {
  for (const [name, source] of Object.entries(after)) project.repo.write(name, source);
  const head = mode === "fixed" ? project.repo.commit("head") : undefined;
  const status = project.repo.git("status", "--porcelain", "--untracked-files=all");
  const worktrees = project.repo.git("worktree", "list", "--porcelain");
  const verdict = runCheck({ cwd, base: project.base, head, mutation: false });
  expect(project.repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
  expect(project.repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
  return verdict;
}

function observed(verdict: Verdict, side: "base" | "head", name: string) {
  const matches = verdict.census?.[side].tests.filter((test) => test.name === name) ?? [];
  expect(matches, `${side} ${name}: ${JSON.stringify(verdict.census?.[side])}`).toHaveLength(1);
  return matches[0];
}

function countErrors(verdict: Verdict) {
  return verdict.weakening.filter(
    (finding) => finding.rule === "assertions_removed" && finding.severity === "error",
  );
}

function expectRemovalBlocks(verdict: Verdict, names: string[]) {
  const errors = countErrors(verdict);
  expect(errors, JSON.stringify(verdict.weakening)).toHaveLength(names.length);
  expect(errors).toEqual(
    expect.arrayContaining(
      names.map((name) =>
        expect.objectContaining({
          test: expect.stringMatching(new RegExp(`(?:^|\\W)${name}$`)),
          detail: expect.stringMatching(
            /^\d+ assertions? removed from a test that passed before and after\./,
          ),
        }),
      ),
    ),
  );
}

function warningFor(verdict: Verdict, name: string) {
  return verdict.weakening.some(
    (finding) =>
      finding.severity === "warning" &&
      [
        "assertions_removed",
        "assertion_count_unverified",
        "no_assertions",
        "weakening_unverified",
      ].includes(finding.rule) &&
      (finding.test?.includes(name) || finding.tests?.some((test) => test.includes(name))),
  );
}

function nativeJestCounts(project: ReturnType<typeof fixture>) {
  const output = execFileSync(
    process.execPath,
    [
      join(runners.jest as string, "bin/jest.js"),
      "--runInBand",
      "--json",
      "--runTestsByPath",
      file,
    ],
    { cwd: project.repo.dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const result = JSON.parse(output) as {
    testResults: { assertionResults: { fullName: string; numPassingAsserts: number }[] }[];
  };
  return Object.fromEntries(
    result.testResults.flatMap((suite) =>
      suite.assertionResults.map((test) => [test.fullName, test.numPassingAsserts]),
    ),
  );
}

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
        expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
        expect(observed(verdict, "base", "subject")?.assertions).toBeNull();
        expect(observed(verdict, "head", "subject")?.assertions).toBeNull();
        expect(warningFor(verdict, "subject"), JSON.stringify(verdict.weakening)).toBe(true);
        expectRemovalBlocks(verdict, ["subject"]);
      },
    );
  },
);

describe.each<Runner>(["vitest", "jest"])("%s option D count decisions", (runner) => {
  describe.skipIf(!runners[runner])("installed runner", { timeout: 120_000 }, () => {
    it.each<Mode>(["working", "fixed"])(
      "blocks clean losses beside numeric global object properties (%s)",
      (mode) => {
        for (const property of ["should", "total"]) {
          const source = `${imports(runner)}test('plan', () => { globalThis.${property} = 3; expect(globalThis.${property}).toBe(3); });
test('invoice', () => { ${two} });\n`;
          const verdict = check(
            fixture(runner, { [file]: source }),
            { [file]: source.replace(two, one) },
            mode,
          );
          expect(verdict.status, `${property}: ${JSON.stringify(verdict)}`).toBe("fail");
          expect(observed(verdict, "base", "invoice")?.assertions).toBe(2);
          expect(observed(verdict, "head", "invoice")?.assertions).toBe(1);
          expect(countErrors(verdict)).toEqual([expect.objectContaining({ test: "invoice" })]);
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "blocks a clean 2 to 1 loss and leaves the unchanged sibling alone (%s)",
      (mode) => {
        const source = `${imports(runner)}test('subject', () => { ${two} });\ntest('sibling', () => { ${two} });\n`;
        const project = fixture(runner, { [file]: source });
        const verdict = check(project, { [file]: source.replace(two, one) }, mode);
        expect(verdict, JSON.stringify(verdict)).toMatchObject({
          status: "fail",
          error: null,
          census: { base: { state: "ok" }, head: { state: "ok" } },
        });
        expect(observed(verdict, "base", "subject")?.assertions).toBe(2);
        expect(observed(verdict, "head", "subject")?.assertions).toBe(1);
        expect(observed(verdict, "base", "sibling")?.assertions).toBe(2);
        expect(observed(verdict, "head", "sibling")?.assertions).toBe(2);
        expect(countErrors(verdict)).toEqual([
          expect.objectContaining({ file, test: "subject", severity: "error" }),
        ]);
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "blocks either removal of a repeated matcher (%s)",
      (mode) => {
        const before = `${imports(runner)}test('subject', () => { ${one} expect(2).toBe(2); ${one} });\n`;
        for (const body of [`expect(2).toBe(2); ${one}`, `${one} expect(2).toBe(2);`]) {
          const after = `${imports(runner)}test('subject', () => { ${body} });\n`;
          const verdict = check(fixture(runner, { [file]: before }), { [file]: after }, mode);
          expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
          expect(observed(verdict, "base", "subject")?.assertions).toBe(3);
          expect(observed(verdict, "head", "subject")?.assertions).toBe(2);
          expect(countErrors(verdict)).toEqual([expect.objectContaining({ test: "subject" })]);
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "warns for hook registrations and sibling losses in a mixed file (%s)",
      (mode) => {
        const registrations = [
          "const register = () => beforeEach(() => check(1, 1)); register();",
          ...(runner === "jest"
            ? ["let setup; ({ beforeEach: setup } = globalThis); setup(() => check(1, 1));"]
            : []),
        ];
        for (const registration of registrations) {
          const source =
            `${imports(runner)}${runner === "vitest" ? "import { beforeEach } from 'vitest';\n" : ""}let check;\n` +
            "test('loader', () => { check = require('node:assert/strict').equal; check(1, 1); });\n" +
            `describe('affected', () => { ${registration} test('invoice', () => { ${two} }); });\n` +
            `test('unrelated', () => { ${two} });\n`;
          const verdict = check(
            fixture(runner, { [file]: source }),
            { [file]: source.replaceAll(two, one) },
            mode,
          );
          expect(verdict.status, JSON.stringify({ runner, mode, registration, verdict })).toBe(
            "fail",
          );
          expectRemovalBlocks(verdict, ["invoice", "unrelated"]);
          for (const side of ["base", "head"] as const) {
            expect(
              verdict.census?.[side].tests.find((test) => test.name.endsWith("invoice"))
                ?.assertions,
            ).toBeNull();
            expect(observed(verdict, side, "unrelated")?.assertions).toBeNull();
          }
          expect(warningFor(verdict, "invoice")).toBe(true);
          expect(warningFor(verdict, "unrelated")).toBe(true);
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "warns for opaque hook references and unrelated losses in mixed files (%s)",
      (mode) => {
        for (const form of [
          "alias",
          "after",
          "imported",
          "namespace",
          "computed",
          "passed",
          "helper",
        ] as const) {
          const hookImport =
            runner === "vitest"
              ? `import { ${form === "after" ? "afterEach" : "beforeEach"} as hook } from 'vitest'; ${form === "namespace" || form === "computed" ? "import * as runner from 'vitest';" : ""}\n`
              : form === "namespace" || form === "computed"
                ? "const runner = require('@jest/globals');\n"
                : form === "imported"
                  ? "const { beforeEach: hook } = require('@jest/globals');\n"
                  : "";
          const hook =
            runner === "vitest" || form === "imported"
              ? "hook"
              : form === "after"
                ? "afterEach"
                : "beforeEach";
          const reference =
            form === "namespace"
              ? "const setup = runner.beforeEach; setup(() => check(1, 1));"
              : form === "computed"
                ? "const name = 'beforeEach'; const setup = runner[name]; setup(() => check(1, 1));"
                : form === "passed"
                  ? `register(${hook});`
                  : form === "helper"
                    ? `function registerLocal() { const setup = ${hook}; setup(() => check(1, 1)); } registerLocal();`
                    : `const setup = ${hook}; setup(() => check(1, 1));`;
          const source =
            `${imports(runner)}${hookImport}let check;\n` +
            "test('loader', () => { check = require('node:assert/strict').equal; check(1, 1); });\n" +
            "function register(hook) { hook(() => check(1, 1)); }\n" +
            `describe('affected', () => { ${reference} test('invoice', () => { ${two} }); });\n` +
            `test('unrelated', () => { ${two} });\n`;
          const verdict = check(
            fixture(runner, { [file]: source }),
            { [file]: source.replaceAll(two, one) },
            mode,
          );
          expect(verdict.status, JSON.stringify({ runner, mode, form, verdict })).toBe("fail");
          expectRemovalBlocks(verdict, ["invoice", "unrelated"]);
          expect(warningFor(verdict, "unrelated")).toBe(true);
          expect(warningFor(verdict, "invoice")).toBe(true);
          for (const side of ["base", "head"] as const) {
            expect(
              verdict.census?.[side].tests.find((test) => test.name.endsWith("invoice"))
                ?.assertions,
            ).toBeNull();
            expect(observed(verdict, side, "unrelated")?.assertions).toBeNull();
          }
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "treats a runner hook re-export as an opaque file-scoped reference (%s)",
      (mode) => {
        const hook =
          runner === "vitest"
            ? "import { beforeEach } from 'vitest'; export { beforeEach as setup } from 'vitest';\n"
            : "module.exports.setup = beforeEach;\n";
        const source =
          `${imports(runner)}${hook}let check;\n` +
          "test('loader', () => { check = require('node:assert/strict').equal; check(1, 1); });\n" +
          `describe('affected', () => { beforeEach(() => check(1, 1)); test('invoice', () => { ${two} }); });\n` +
          `test('outside', () => { ${two} });\n`;
        const verdict = check(
          fixture(runner, { [file]: source }),
          { [file]: source.replaceAll(two, one) },
          mode,
        );
        expect(verdict.status, JSON.stringify({ runner, mode, verdict })).toBe("fail");
        expectRemovalBlocks(verdict, ["invoice", "outside"]);
        for (const name of ["invoice", "outside"]) {
          expect(warningFor(verdict, name)).toBe(true);
          for (const side of ["base", "head"] as const)
            expect(
              verdict.census?.[side].tests.find((test) => test.name.endsWith(name))?.assertions,
            ).toBeNull();
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "blocks clean losses with named, namespace, and unknown callbacks (%s)",
      (mode) => {
        const helperName = runner === "vitest" ? "prepare.js" : "prepare.cjs";
        const helper =
          runner === "vitest"
            ? "export function prepare() { Math.abs(-1); }\n"
            : "exports.prepare = function prepare() { Math.abs(-1); };\n";
        const load =
          runner === "vitest"
            ? `import { beforeEach } from 'vitest'; import * as helper from './${helperName}'; import { prepare } from './${helperName}';\n`
            : `const helper = require('./${helperName}'); const { prepare } = helper;\n`;
        const source =
          `${imports(runner)}${load}const callbacks = { prepare() { Math.abs(-1); } };\n` +
          `describe('named', () => { beforeEach(prepare); test('subject', () => { ${two} }); });\n` +
          `describe('namespace', () => { beforeEach(helper.prepare); test('subject', () => { ${two} }); });\n` +
          `describe('unknown', () => { beforeEach(callbacks.prepare); test('subject', () => { ${two} }); });\n`;
        const verdict = check(
          fixture(runner, { [file]: source, [helperName]: helper }),
          { [file]: source.replaceAll(two, one) },
          mode,
        );
        expect(verdict.status, JSON.stringify({ runner, mode, verdict })).toBe("fail");
        expect(countErrors(verdict)).toHaveLength(3);
        for (const suite of ["named", "namespace", "unknown"]) {
          const name = verdict.census?.base.tests.find((test) => test.name.startsWith(suite))?.name;
          expect(name).toBeDefined();
          expect(observed(verdict, "base", name as string)?.assertions).toBe(2);
          expect(observed(verdict, "head", name as string)?.assertions).toBe(1);
          expect(countErrors(verdict)).toContainEqual(expect.objectContaining({ test: name }));
        }
      },
    );

    it("keeps an unproved clean loss advisory beside an ordinary callback", () => {
      const helper = runner === "vitest" ? "helper.mjs" : "helper.cjs";
      const load =
        runner === "vitest"
          ? "import { prepare } from './helper.mjs';"
          : "const { prepare } = require('./helper.cjs');";
      const helperSource =
        runner === "vitest"
          ? "export { prepare } from './child.mjs';"
          : "module.exports = { prepare() {} };";
      const source =
        `${imports(runner)}${load} [1].forEach(() => prepare());\n` +
        `test('subject', () => { const facade = { should: { equal() {} } }; facade.should.equal(1); ${two} });\n`;
      const verdict = check(
        fixture(runner, {
          [file]: source,
          [helper]: helperSource,
          ...(runner === "vitest" ? { "child.mjs": "export function prepare() {}" } : {}),
        }),
        { [file]: source.replace(two, one) },
      );
      expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
      expect(observed(verdict, "base", "subject")?.assertions).toBeNull();
      expect(observed(verdict, "head", "subject")?.assertions).toBeNull();
      expect(warningFor(verdict, "subject")).toBe(true);
      expectRemovalBlocks(verdict, ["subject"]);
    });

    it("keeps a nonliteral afterAll assertion loss advisory", () => {
      const load =
        runner === "vitest"
          ? "afterAll(async () => { const { equal } = await import(['node:', 'assert/strict'].join('')); equal(1, 1); });"
          : "afterAll(() => { const { equal } = require(['node:', 'assert/strict'].join('')); equal(1, 1); });";
      const source = `${imports(runner)}${load}\ntest('subject', () => { ${two} });\n`;
      const verdict = check(fixture(runner, { [file]: source }), {
        [file]: source.replace(two, one),
      });
      expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
      expect(observed(verdict, "base", "subject")?.assertions).toBe(runner === "vitest" ? null : 2);
      expect(observed(verdict, "head", "subject")?.assertions).toBe(runner === "vitest" ? null : 1);
      expect(warningFor(verdict, "subject")).toBe(true);
      expectRemovalBlocks(verdict, ["subject"]);
    });

    it.each<Mode>(["working", "fixed"])(
      "does not block when a cached assertion is used by a per-test hook (%s)",
      (mode) => {
        for (const hook of ["beforeEach", "afterEach"] as const) {
          for (const callback of ["inline", "named", "direct"] as const) {
            const hookImport =
              runner === "vitest" ? `import { ${hook} as runHook } from 'vitest';\n` : "";
            const register = runner === "vitest" ? "runHook" : hook;
            const declaration = callback === "named" ? "const hookBody = () => check(1, 1);\n" : "";
            const body =
              callback === "named"
                ? "hookBody"
                : callback === "direct"
                  ? "() => require('node:assert/strict').equal(1, 1)"
                  : "() => check(1, 1)";
            const source =
              `${imports(runner)}${hookImport}let check;\n` +
              "test('loader', () => { check = require('node:assert/strict').equal; check(1, 1); });\n" +
              `${declaration}describe('affected', () => { ${register}(${body}); test('invoice', () => { ${two} }); });\n` +
              `test('unrelated', () => { ${two} });\n`;
            const after = source.replace(
              `test('invoice', () => { ${two} });`,
              `test('invoice', () => { ${one} });`,
            );
            const verdict = check(fixture(runner, { [file]: source }), { [file]: after }, mode);
            expect(verdict.status, JSON.stringify({ runner, hook, callback, verdict })).toBe(
              "fail",
            );
            expectRemovalBlocks(verdict, ["invoice"]);
            for (const side of ["base", "head"] as const) {
              const invoice = verdict.census?.[side].tests.find((test) =>
                test.name.endsWith("invoice"),
              );
              expect(invoice?.assertions).toBeNull();
              expect(
                observed(verdict, side, "unrelated")?.assertions,
                JSON.stringify({ runner, hook, callback, side, verdict }),
              ).toBeNull();
            }
            expect(warningFor(verdict, "invoice")).toBe(true);
          }
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "keeps object, enclosing-suite, and module-scalar hook caches unobservable (%s)",
      (mode) => {
        for (const hook of ["beforeEach", "afterEach"] as const) {
          for (const storage of ["object", "suite", "scalar"] as const) {
            const hookImport = runner === "vitest" ? `import { ${hook} } from 'vitest';\n` : "";
            const declaration = storage === "object" ? "const checks = {};" : "let check;";
            const accessor = storage === "object" ? "checks.equal" : "check";
            const loader = `test('loader', () => { ${accessor} = require('node:assert/strict').equal; ${accessor}(1, 1); });`;
            const affected = `describe('affected', () => { ${hook}(() => ${accessor}(1, 1)); test('invoice', () => { ${two} }); });`;
            const body =
              storage === "suite"
                ? `describe('outer', () => { ${declaration} ${loader} ${affected} });`
                : `${declaration} ${loader} ${affected}`;
            const source = `${imports(runner)}${hookImport}${body}\ntest('unrelated', () => { ${two} });\n`;
            const after = source.replace(
              `test('invoice', () => { ${two} });`,
              `test('invoice', () => { ${one} });`,
            );
            const verdict = check(fixture(runner, { [file]: source }), { [file]: after }, mode);
            expect(verdict.status, JSON.stringify({ runner, hook, storage, mode, verdict })).toBe(
              "fail",
            );
            expectRemovalBlocks(verdict, ["invoice"]);
            expect(warningFor(verdict, "invoice")).toBe(true);
            for (const side of ["base", "head"] as const) {
              expect(
                verdict.census?.[side].tests.find((test) => test.name.endsWith("invoice"))
                  ?.assertions,
              ).toBeNull();
              expect(observed(verdict, side, "unrelated")?.assertions).toBeNull();
            }
          }
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "warns for an unrelated sibling beside an object-cached assertion hook (%s)",
      (mode) => {
        const hookImport = runner === "vitest" ? "import { beforeEach } from 'vitest';\n" : "";
        const source =
          `${imports(runner)}${hookImport}const checks = {};\n` +
          "test('loader', () => { checks.equal = require('node:assert/strict').equal; checks.equal(1, 1); });\n" +
          `describe('affected', () => { beforeEach(() => checks.equal(1, 1)); test('invoice', () => { ${two} }); });\n` +
          `test('unrelated', () => { ${two} });\n`;
        const verdict = check(
          fixture(runner, { [file]: source }),
          {
            [file]: source.replaceAll(two, one),
          },
          mode,
        );
        expect(verdict.status, JSON.stringify({ runner, mode, verdict })).toBe("fail");
        expectRemovalBlocks(verdict, ["invoice", "unrelated"]);
        expect(warningFor(verdict, "invoice")).toBe(true);
        expect(warningFor(verdict, "unrelated")).toBe(true);
        expect(observed(verdict, "base", "unrelated")?.assertions).toBeNull();
        expect(observed(verdict, "head", "unrelated")?.assertions).toBeNull();
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "masks a no-call hook beside an unsupported reference (%s)",
      (mode) => {
        const hookImport = runner === "vitest" ? "import { beforeEach } from 'vitest';\n" : "";
        const source =
          `${imports(runner)}${hookImport}let value;\n` +
          "test('loader', () => { const check = require('node:assert/strict').equal; check(1, 1); });\n" +
          `describe('clean', () => { beforeEach(() => { value = 1; }); test('subject', () => { ${two} }); });\n`;
        const verdict = check(
          fixture(runner, { [file]: source }),
          {
            [file]: source.replace(two, one),
          },
          mode,
        );
        expect(verdict.status, JSON.stringify({ runner, mode, verdict })).toBe("fail");
        const names = verdict.census?.base.tests
          .filter((test) => test.name.endsWith("subject"))
          .map((test) => test.name);
        expect(names).toHaveLength(1);
        const name = names?.[0] as string;
        expectRemovalBlocks(verdict, ["subject"]);
        expect(warningFor(verdict, name)).toBe(true);
        expect(observed(verdict, "base", name)?.assertions).toBeNull();
        expect(observed(verdict, "head", name)?.assertions).toBeNull();
      },
    );

    it("warns for an independent sibling loss beside a cached-assertion hook", () => {
      const hookImport = runner === "vitest" ? "import { beforeEach } from 'vitest';\n" : "";
      const source =
        `${imports(runner)}${hookImport}let check;\n` +
        "test('loader', () => { check = require('node:assert/strict').equal; check(1, 1); });\n" +
        `describe('affected', () => { beforeEach(() => check(1, 1)); test('invoice', () => { ${two} }); });\n` +
        `test('unrelated', () => { ${two} });\n`;
      const after = source.replaceAll(two, one);
      const verdict = check(fixture(runner, { [file]: source }), { [file]: after });
      expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
      expectRemovalBlocks(verdict, ["invoice", "unrelated"]);
      expect(warningFor(verdict, "invoice")).toBe(true);
      expect(warningFor(verdict, "unrelated")).toBe(true);
      expect(observed(verdict, "base", "unrelated")?.assertions).toBeNull();
      expect(observed(verdict, "head", "unrelated")?.assertions).toBeNull();
    });

    it.each<Mode>(["working", "fixed"])(
      "warns for an independent sibling loss beside a direct native-assertion hook (%s)",
      (mode) => {
        for (const hook of ["beforeEach", "afterEach"] as const) {
          const hookImport = runner === "vitest" ? `import { ${hook} } from 'vitest';\n` : "";
          const source =
            `${imports(runner)}${hookImport}` +
            `describe('affected', () => { ${hook}(() => require('node:assert/strict').equal(1, 1)); test('invoice', () => { ${two} }); });\n` +
            `test('unrelated', () => { ${two} });\n`;
          const verdict = check(
            fixture(runner, { [file]: source }),
            {
              [file]: source.replaceAll(two, one),
            },
            mode,
          );
          expect(verdict.status, JSON.stringify({ runner, hook, mode, verdict })).toBe("fail");
          expectRemovalBlocks(verdict, ["invoice", "unrelated"]);
          expect(warningFor(verdict, "invoice")).toBe(true);
          expect(warningFor(verdict, "unrelated")).toBe(true);
          expect(observed(verdict, "base", "unrelated")?.assertions).toBeNull();
          expect(observed(verdict, "head", "unrelated")?.assertions).toBeNull();
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "does not block for an initialized cached assertion in a hook (%s)",
      (mode) => {
        for (const kind of ["const", "let"] as const) {
          const hookImport = runner === "vitest" ? "import { beforeEach } from 'vitest';\n" : "";
          const source =
            `${imports(runner)}${hookImport}${kind} check = require('node:assert/strict').equal;\n` +
            `describe('affected', () => { beforeEach(() => check(1, 1)); test('invoice', () => { ${two} }); });\n` +
            `test('unrelated', () => { ${two} });\n`;
          const after = source.replace(
            `test('invoice', () => { ${two} });`,
            `test('invoice', () => { ${one} });`,
          );
          const verdict = check(fixture(runner, { [file]: source }), { [file]: after }, mode);
          expect(verdict.status, JSON.stringify({ runner, kind, verdict })).toBe("fail");
          expectRemovalBlocks(verdict, ["invoice"]);
          for (const side of ["base", "head"] as const) {
            expect(
              verdict.census?.[side].tests.find((test) => test.name.endsWith("invoice"))
                ?.assertions,
            ).toBeNull();
            expect(observed(verdict, side, "unrelated")?.assertions).toBeNull();
          }
          expect(warningFor(verdict, "invoice")).toBe(true);
        }
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "masks siblings beside an imported cached-assertion hook (%s)",
      (mode) => {
        for (const hook of ["beforeEach", "afterEach"] as const) {
          const helperName = runner === "vitest" ? "hook.js" : "hook.cjs";
          const helper =
            runner === "vitest"
              ? "import assert from 'node:assert/strict'; let check; export function load() { check = assert.equal; check(1, 1); } export function runHook() { check(1, 1); }\n"
              : "const assert = require('node:assert/strict'); let check; exports.load = () => { check = assert.equal; check(1, 1); }; exports.runHook = () => check(1, 1);\n";
          const load =
            runner === "vitest"
              ? `import { ${hook} } from 'vitest'; import { load, runHook } from './${helperName}';\n`
              : `const { load, runHook } = require('./${helperName}');\n`;
          const source =
            `${imports(runner)}${load}test('loader', () => load());\n` +
            `describe('affected', () => { ${hook}(runHook); test('invoice', () => { ${two} }); });\n` +
            `test('unrelated', () => { ${two} });\n`;
          const after = source.replace(
            `test('invoice', () => { ${two} });`,
            `test('invoice', () => { ${one} });`,
          );
          const verdict = check(
            fixture(runner, { [file]: source, [helperName]: helper }),
            { [file]: after },
            mode,
          );
          expect(verdict.status, JSON.stringify({ runner, hook, verdict })).toBe("fail");
          expectRemovalBlocks(verdict, ["invoice"]);
          for (const side of ["base", "head"] as const) {
            const invoice = verdict.census?.[side].tests.find((test) =>
              test.name.endsWith("invoice"),
            );
            expect(invoice?.assertions).toBeNull();
            expect(observed(verdict, side, "unrelated")?.assertions).toBeNull();
          }
          expect(warningFor(verdict, "invoice")).toBe(true);
        }
      },
    );

    it("blocks a clean 1 to 0 loss", () => {
      const source = `${imports(runner)}test('subject', () => { ${one} });\n`;
      const loss = check(fixture(runner, { [file]: source }), {
        [file]: source.replace(one, ""),
      });
      expect(loss.status, JSON.stringify(loss)).toBe("fail");
      expect(observed(loss, "base", "subject")?.assertions).toBe(1);
      expect(observed(loss, "head", "subject")?.assertions).toBe(0);
      expect(countErrors(loss)).toContainEqual(expect.objectContaining({ test: "subject" }));
    });

    it("passes a numeric assertion increase", () => {
      const source = `${imports(runner)}test('subject', () => { ${one} });\n`;
      const increase = check(fixture(runner, { [file]: source }), {
        [file]: source.replace(one, two),
      });
      expect(increase.status, JSON.stringify(increase)).toBe("pass");
      expect(observed(increase, "base", "subject")?.assertions).toBe(1);
      expect(observed(increase, "head", "subject")?.assertions).toBe(2);
      expect(increase.weakening.filter((finding) => finding.rule === "assertions_removed")).toEqual(
        [],
      );
    });

    it("warns when the same test has another edit besides the assertion loss", () => {
      const source = `${imports(runner)}test('subject', () => { ${two} });\n`;
      const verdict = check(fixture(runner, { [file]: source }), {
        [file]: source.replace(two, `void 0; ${one}`),
      });
      expect(observed(verdict, "base", "subject")?.assertions).toBe(2);
      expect(observed(verdict, "head", "subject")?.assertions).toBe(1);
      expect(countErrors(verdict)).toEqual([]);
      expect(warningFor(verdict, "subject"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(verdict.status).toBe("pass");
    });

    it.each<Mode>(["working", "fixed"])(
      "keeps a cached unsupported assertion unobservable despite a static matcher loss (%s)",
      (mode) => {
        const owner =
          runner === "vitest"
            ? "test('owner', async () => { check = (await import('node:assert/strict')).ifError; });\n"
            : "test('owner', () => { check = require('node:assert/strict').ifError; });\n";
        const source =
          `${imports(runner)}let check;\n${owner}` +
          `test('subject', () => { expect(check).not.toThrow(); ${two} });\n` +
          `test('sibling', () => { ${one} });\n`;
        const verdict = check(
          fixture(runner, { [file]: source }),
          {
            [file]: source.replace(two, one),
          },
          mode,
        );

        expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
        for (const side of ["base", "head"] as const) {
          expect(observed(verdict, side, "owner")?.assertions).toBeNull();
          expect(observed(verdict, side, "subject")?.assertions).toBeNull();
          expect(observed(verdict, side, "sibling")?.assertions).toBeNull();
        }
        expectRemovalBlocks(verdict, ["subject"]);
      },
    );

    it("keeps a helper-only runtime loss advisory when the selected body is unchanged", () => {
      const helperImport =
        runner === "vitest"
          ? "import { extra } from './helper.js';\n"
          : "const { extra } = require('./helper.js');\n";
      const helper = (value: boolean) =>
        runner === "vitest"
          ? `export function extra() { return ${value}; }\n`
          : `exports.extra = () => ${value};\n`;
      const source = `${imports(runner)}${helperImport}// selected version one\ntest('subject', () => { ${one} if (extra()) expect(2).toBe(2); });\n`;
      const verdict = check(fixture(runner, { [file]: source, "helper.js": helper(true) }), {
        [file]: source.replace("version one", "version two"),
        "helper.js": helper(false),
      });
      expect(observed(verdict, "base", "subject")?.assertions).toBe(2);
      expect(observed(verdict, "head", "subject")?.assertions).toBe(1);
      expect(countErrors(verdict)).toEqual([]);
      expect(warningFor(verdict, "subject"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(verdict.status).toBe("pass");
    });

    it.each(["ordinary", "nonordinary"] as const)(
      "requires ordinary changed paths for count corroboration (%s)",
      (kind) => {
        const extra = kind === "ordinary" ? "other.js" : "notes.md";
        const source = `${imports(runner)}test('subject', () => { ${two} });\n`;
        const verdict = check(fixture(runner, { [file]: source, [extra]: "const other = 1;\n" }), {
          [file]: source.replace(two, one),
          [extra]: "const other = 2;\n",
        });
        expect(observed(verdict, "base", "subject")?.assertions).toBe(2);
        expect(observed(verdict, "head", "subject")?.assertions).toBe(1);
        if (kind === "ordinary") {
          expect(countErrors(verdict)).toEqual([expect.objectContaining({ test: "subject" })]);
          expect(verdict.status).toBe("fail");
        } else {
          expect(countErrors(verdict)).toEqual([]);
          expect(warningFor(verdict, "subject"), JSON.stringify(verdict.weakening)).toBe(true);
          expect(verdict.status).toBe("pass");
        }
      },
    );

    it("warns for a clean sibling beside an unsupported assertion", () => {
      const load =
        runner === "vitest"
          ? "const { equal } = await import('node:assert/strict');"
          : "const { equal } = require('node:assert/strict');";
      const source = `${imports(runner)}test('unsupported', ${runner === "vitest" ? "async " : ""}() => { ${load} equal(1, 1); });\ntest('subject', () => { ${two} });\n`;
      const verdict = check(fixture(runner, { [file]: source }), {
        [file]: source.replace(two, one),
      });
      expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
      expect(observed(verdict, "base", "unsupported")?.assertions).toBeNull();
      expect(observed(verdict, "head", "unsupported")?.assertions).toBeNull();
      expect(warningFor(verdict, "unsupported"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(observed(verdict, "base", "subject")?.assertions).toBeNull();
      expect(observed(verdict, "head", "subject")?.assertions).toBeNull();
      expect(warningFor(verdict, "subject")).toBe(true);
      expectRemovalBlocks(verdict, ["subject"]);
    });

    it.each<Mode>(["working", "fixed"])(
      "blocks mapped literal and tagged table rows without inventing their identities (%s)",
      (mode) => {
        const source = `${imports(runner)}
test.each([[1], [2]])('array %i', (value) => { expect(value).toBeGreaterThan(0); expect(value).toBeLessThan(9); });
it.each\`
  a | b | c | d
  \${1} | \${2} | \${3} | \${4}
  \${2} | \${3} | \${4} | \${5}
\`('tag $a', ({ a }) => { expect(a).toBeGreaterThan(0); expect(a).toBeLessThan(9); });
describe.each([['east'], ['west']])('group %s', () => {
  test('nested', () => { ${two} });
});
test('sibling', () => { ${two} });\n`;
        const head = source
          .replace(" expect(value).toBeLessThan(9);", "")
          .replace(" expect(a).toBeLessThan(9);", "")
          .replace(`test('nested', () => { ${two} });`, `test('nested', () => { ${one} });`);
        const verdict = check(fixture(runner, { [file]: source }), { [file]: head }, mode);
        expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
        const base = verdict.census?.base.tests ?? [];
        const after = verdict.census?.head.tests ?? [];
        expect(base).toHaveLength(7);
        expect(after).toHaveLength(7);
        const rows = base.filter((test) => test.name !== "sibling");
        expect(new Set(rows.map((test) => test.identity)).size).toBe(6);
        for (const row of rows) {
          expect(row.assertions).toBe(2);
          expect(after.find((test) => test.identity === row.identity)?.assertions).toBe(1);
        }
        expect(observed(verdict, "head", "sibling")?.assertions).toBe(2);
        expect(
          countErrors(verdict)
            .map((finding) => finding.test)
            .sort(),
        ).toEqual(rows.map((test) => test.name).sort());
      },
    );

    it("warns when a table data change reduces an unchanged callback's count", () => {
      const before = `${imports(runner)}
test.each([{ label: 'red', extra: true }, { label: 'blue', extra: true }])('row $label', ({ extra }) => {
  ${one}
  if (extra) expect(2).toBe(2);
});\n`;
      const after = before.replace("label: 'red', extra: true", "label: 'red', extra: false");
      const verdict = check(fixture(runner, { [file]: before }), { [file]: after });
      const rows = verdict.census?.base.tests ?? [];
      expect(rows).toHaveLength(2);
      const red = rows.find((row) => row.name.includes("red"));
      expect(red?.assertions).toBe(2);
      expect(
        verdict.census?.head.tests.find((row) => row.identity === red?.identity)?.assertions,
      ).toBe(1);
      expect(countErrors(verdict)).toEqual([]);
      expect(warningFor(verdict, "red"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(verdict.status).toBe("pass");
    });

    it("warns rather than guessing dynamic row identities", () => {
      const source = `${imports(runner)}
const rows = [[1], [2]];
test.each(rows)('dynamic %i', (value) => { expect(value).toBeGreaterThan(0); expect(value).toBeLessThan(9); });
test('anchor', () => { ${one} });\n`;
      const head = source.replace(" expect(value).toBeLessThan(9);", "");
      const verdict = check(fixture(runner, { [file]: source }), { [file]: head });
      expect(verdict.census?.base.tests).toHaveLength(3);
      expect(verdict.census?.head.tests).toHaveLength(3);
      expect(countErrors(verdict), JSON.stringify(verdict.weakening)).toEqual([]);
      expect(warningFor(verdict, "dynamic"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(verdict.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "test_deleted", severity: "error" }),
      );
    });

    it("warns rather than guessing between duplicate identities", () => {
      const source = `${imports(runner)}
test('duplicate', () => { ${two} });
test('duplicate', () => { ${two} });\n`;
      const head = source.replace(
        `test('duplicate', () => { ${two} });`,
        `test('duplicate', () => { ${one} });`,
      );
      const verdict = check(fixture(runner, { [file]: source }), { [file]: head });
      expect(verdict.census?.base.tests).toHaveLength(2);
      expect(verdict.census?.head.tests).toHaveLength(2);
      expect(countErrors(verdict), JSON.stringify(verdict.weakening)).toEqual([]);
      expect(warningFor(verdict, "duplicate"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(verdict.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "test_deleted", severity: "error" }),
      );
    });

    it("warns when literal tables produce the same runtime identity", () => {
      const row = `test.each([[1]])('row %i', () => { ${two} });`;
      const before = `${imports(runner)}${row} ${row}\n`;
      const after = before.replace(row, `test.each([[1]])('row %i', () => { ${one} });`);
      const verdict = check(fixture(runner, { [file]: before }), { [file]: after });
      const base = verdict.census?.base.tests ?? [];
      const head = verdict.census?.head.tests ?? [];
      expect(base).toHaveLength(2);
      expect(head).toHaveLength(2);
      expect(base[0]?.identity).toBe(base[1]?.identity);
      expect(countErrors(verdict), JSON.stringify(verdict.weakening)).toEqual([]);
      expect(warningFor(verdict, "row"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(verdict.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "test_deleted", severity: "error" }),
      );
    });

    it("keeps nested structural identity deletion as a separate blocking outcome", () => {
      const separator = runner === "jest" ? " " : " > ";
      const before = `${imports(runner)}describe('a${separator}b', () => test('c', () => { ${two} }));\ntest('anchor', () => { ${one} });\n`;
      const after = `${imports(runner)}describe('a', () => test('b${separator}c', () => { ${two} }));\ntest('anchor', () => { ${one} });\n`;
      const verdict = check(fixture(runner, { [file]: before }), { [file]: after });
      const old = verdict.census?.base.tests.find((test) => test.name !== "anchor");
      const current = verdict.census?.head.tests.find((test) => test.name !== "anchor");
      expect(old?.name).toBe(current?.name);
      expect(old?.identity).not.toBe(current?.identity);
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "test_deleted", severity: "error", test: old?.name }),
      );
      expect(countErrors(verdict)).toEqual([]);
      expect(verdict.status).toBe("fail");
    });

    it.each<Mode>(["working", "fixed"])(
      "retains synchronous and awaited callback counts beside a clean loss (%s)",
      (mode) => {
        const common = `${imports(runner)}
test('sync callback', () => { [1, 2].forEach((value) => expect(value).toBeGreaterThan(0)); });
test('awaited callback', async () => { await Promise.resolve(1).then((value) => expect(value).toBe(1)); });
test('all callback', async () => { await Promise.all([1, 2].map(async (value) => expect(value).toBeGreaterThan(0))); });
test('nested promise', () => Promise.resolve(1).then((value) => Promise.resolve(value).then((result) => expect(result).toBe(1))));
test('subject', () => { ${two} });\n`;
        const after = common.replace(
          `test('subject', () => { ${two} });`,
          `test('subject', () => { ${one} });`,
        );
        const verdict = check(fixture(runner, { [file]: common }), { [file]: after }, mode);
        for (const side of ["base", "head"] as const) {
          expect(observed(verdict, side, "sync callback")?.assertions).toBe(2);
          expect(observed(verdict, side, "awaited callback")?.assertions).toBe(1);
          expect(observed(verdict, side, "all callback")?.assertions).toBe(2);
          expect(observed(verdict, side, "nested promise")?.assertions).toBe(1);
        }
        expect(countErrors(verdict)).toEqual([expect.objectContaining({ test: "subject" })]);
        expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
      },
    );

    it("warns for a floating-work producer and recipient beside a clean loss", () => {
      const common = `${imports(runner)}
let release;
const gate = new Promise((resolve) => { release = resolve; });
test('subject', () => { ${two} });\n`;
      const tail = (schedule: string, edit: string) => `
test('producer', () => { ${schedule} ${one} });
test('recipient', async () => { ${edit} release(); await Promise.resolve(); ${one} });\n`;
      const before = common + tail("gate.then(() => expect(3).toBe(3));", "");
      const after =
        common.replace(`test('subject', () => { ${two} });`, `test('subject', () => { ${one} });`) +
        tail("", "void 0;");
      const verdict = check(fixture(runner, { [file]: before }), { [file]: after });
      expect(warningFor(verdict, "producer"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(warningFor(verdict, "recipient"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
      expect(countErrors(verdict)).toEqual([expect.objectContaining({ test: "subject" })]);
    });

    it("warns when a foreign listener masks the static loss", () => {
      const events =
        runner === "vitest"
          ? "import { EventEmitter } from 'node:events';\n"
          : "const { EventEmitter } = require('node:events');\n";
      const prefix = `${imports(runner)}${events}const emitter = new EventEmitter();\n`;
      const receiver = `test('receiver', () => { emitter.emit('fire'); ${two} });\n`;
      const before = `${prefix}test('producer', () => {});\n${receiver}`;
      const after = `${prefix}test('producer', () => { emitter.once('fire', () => expect(3).toBe(3)); });\n${receiver.replace(two, one)}`;
      const project = fixture(runner, { [file]: before });
      const baseCounts = runner === "jest" ? nativeJestCounts(project) : undefined;
      project.repo.write(file, after);
      const headCounts = runner === "jest" ? nativeJestCounts(project) : undefined;
      if (runner === "jest") expect([baseCounts?.receiver, headCounts?.receiver]).toEqual([2, 2]);
      const verdict = check(project, { [file]: after });
      expect(verdict.status, JSON.stringify(verdict)).toBe("pass");
      expect(countErrors(verdict)).toEqual([]);
      expect(warningFor(verdict, "receiver"), JSON.stringify(verdict.weakening)).toBe(true);
    });

    it.each<Mode>(["working", "fixed"])(
      "masks siblings beside an extensionless TypeScript helper's Node assertion (%s)",
      (mode) => {
        const owner =
          runner === "vitest"
            ? "test('owner', async () => { const { verify } = await import('./math'); verify(); });"
            : "test('owner', () => { const { verify } = require('./math'); verify(); });";
        const helper =
          runner === "vitest"
            ? "import { strictEqual } from 'node:assert'; export function verify() { strictEqual(1, 1); }\n"
            : "const { strictEqual } = require('node:assert'); exports.verify = () => strictEqual(1, 1);\n";
        const before = `${imports(runner)}${owner}\ntest('subject', () => { ${two} });\n`;
        const verdict = check(
          fixture(runner, { [file]: before, "math.ts": helper }),
          { [file]: before.replace(two, one) },
          mode,
        );
        expect(observed(verdict, "base", "owner")?.assertions).toBeNull();
        expect(observed(verdict, "head", "owner")?.assertions).toBeNull();
        expect(warningFor(verdict, "owner"), JSON.stringify(verdict.weakening)).toBe(true);
        expect(observed(verdict, "base", "subject")?.assertions).toBeNull();
        expect(observed(verdict, "head", "subject")?.assertions).toBeNull();
        expect(warningFor(verdict, "subject")).toBe(true);
        expectRemovalBlocks(verdict, ["subject"]);
      },
    );

    it.each(["extensionless", "explicit-js"] as const)(
      "keeps a clean %s helper observable beside the assertion loss",
      (kind) => {
        const specifier = kind === "extensionless" ? "./math" : "./math.js";
        const load =
          runner === "vitest"
            ? `import { value } from '${specifier}';\n`
            : `const { value } = require('${specifier}');\n`;
        const helper =
          runner === "vitest"
            ? "export function value() { return 1; }\n"
            : "exports.value = () => 1;\n";
        const unused =
          runner === "vitest"
            ? "import { strictEqual } from 'node:assert'; strictEqual(1, 1);\n"
            : "require('node:assert').strictEqual(1, 1);\n";
        const helperFile = kind === "extensionless" ? "math.ts" : "math.js";
        const before = `${imports(runner)}${load}test('subject', () => { expect(value()).toBe(1); expect(2).toBe(2); });\n`;
        const files = {
          [file]: before,
          [helperFile]: helper,
          ...(kind === "explicit-js" ? { "math.ts": unused } : {}),
        };
        const verdict = check(fixture(runner, files), {
          [file]: before.replace(" expect(2).toBe(2);", ""),
        });
        expect(observed(verdict, "base", "subject")?.assertions).toBe(2);
        expect(observed(verdict, "head", "subject")?.assertions).toBe(1);
        expect(countErrors(verdict)).toEqual([expect.objectContaining({ test: "subject" })]);
        expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
      },
    );

    it("preserves a newly skipped test as an independent blocking outcome", () => {
      const before = `${imports(runner)}test('subject', () => { ${two} });\ntest('anchor', () => { ${one} });\n`;
      const after = before.replace("test('subject'", "test.skip('subject'");
      const verdict = check(fixture(runner, { [file]: before }), { [file]: after });
      expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
      expect(observed(verdict, "base", "subject")?.status).toBe("passed");
      expect(observed(verdict, "head", "subject")?.status).toBe("skipped");
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "test_skipped", severity: "error", test: "subject" }),
      );
      expect(countErrors(verdict)).toEqual([]);
    });

    it.each(["deleted", "skipped", "focused", "failed", "unverified", "config"] as const)(
      "preserves the %s outcome in a mixed file",
      (kind) => {
        const owner = "test('owner', () => require('node:assert/strict').equal(1, 1));\n";
        const subject = `test('subject', () => { ${two} });\n`;
        const anchor = `test('anchor', () => { ${one} });\n`;
        const source = `${imports(runner)}${owner}${subject}${anchor}`;
        const config = runner === "vitest" ? "vitest.config.mjs" : "jest.config.cjs";
        const configSource =
          runner === "vitest" ? "export default {};\n" : "module.exports = {};\n";
        const project = fixture(runner, { [file]: source, [config]: configSource });
        const after =
          kind === "deleted"
            ? source.replace(subject, "")
            : kind === "skipped"
              ? source.replace("test('subject'", "test.skip('subject'")
              : kind === "focused"
                ? source.replace("test('subject'", "test.only('subject'")
                : kind === "failed"
                  ? source.replace(two, "expect(1).toBe(9);")
                  : kind === "unverified"
                    ? source.replace(subject, "test('subject', () => {\n")
                    : source.replace(two, one);
        const verdict = check(project, {
          [file]: after,
          ...(kind === "config" ? { [config]: `${configSource}\n` } : {}),
        });
        if (kind === "failed" || kind === "unverified" || kind === "config") {
          expect(verdict.status, JSON.stringify(verdict)).toBe("error");
          expect(verdict.error?.code).toBe(kind === "failed" ? "test_failed" : "census_unverified");
        } else {
          expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
          expect(verdict.weakening).toContainEqual(
            expect.objectContaining({
              rule: `test_${kind}`,
              severity: "error",
            }),
          );
        }
        if (kind === "config") {
          expect(verdict.weakening).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ rule: "test_config_changed" }),
              expect.objectContaining({ rule: "census_unverified" }),
            ]),
          );
        }
        expect(countErrors(verdict)).toEqual([]);
      },
    );

    it.each(["ordinary", "nonordinary"] as const)(
      "keeps static matcher loosening separate from counts with %s changed paths",
      (kind) => {
        const extra = kind === "ordinary" ? "other.js" : "notes.md";
        const source = `${imports(runner)}test('subject', () => { ${one} });\n`;
        const verdict = check(fixture(runner, { [file]: source, [extra]: "const other = 1;\n" }), {
          [file]: source.replace("toBe(1)", "toBeDefined()"),
          [extra]: "const other = 2;\n",
        });
        expect(observed(verdict, "base", "subject")?.assertions).toBe(1);
        expect(observed(verdict, "head", "subject")?.assertions).toBe(1);
        expect(countErrors(verdict)).toEqual([]);
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "assertion_loosened",
            severity: "warning",
          }),
        );
        expect(verdict.status).toBe("pass");
      },
    );
  });
});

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

      expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
      expect(observed(verdict, "base", "subject")?.assertions).toBeNull();
      expect(observed(verdict, "head", "subject")?.assertions).toBeNull();
      expect(observed(verdict, "base", "sibling")?.assertions).toBeNull();
      expect(observed(verdict, "head", "sibling")?.assertions).toBeNull();
      expect(warningFor(verdict, "subject")).toBe(true);
      expectRemovalBlocks(verdict, ["subject"]);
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
    expectRemovalBlocks(verdict, ["subject"]);
    expect(verdict.status).toBe("fail");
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
