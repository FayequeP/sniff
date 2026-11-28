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
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import type { Verdict } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

type Runner = "vitest" | "jest";
type Mode = "working" | "fixed";
type Shape =
  | "direct"
  | "callable"
  | "destructured"
  | "namespace"
  | "default"
  | "alias"
  | "function alias"
  | "computed member"
  | "computed key alias"
  | "re-export"
  | "helper";

const require = createRequire(import.meta.url);
const runners: Record<Runner, string | undefined> = {
  vitest: process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json")),
  jest: process.env.SNIFF_TEST_JEST,
};
const chai = process.env.SNIFF_TEST_CHAI ?? path.dirname(require.resolve("chai/package.json"));
const repos: Repo[] = [];

afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});

function copyBlockingPackage(packagePath: string, destination: string) {
  const source = realpathSync(packagePath);
  cpSync(source, destination, { recursive: true, mode: constants.COPYFILE_FICLONE });
  const dependencies = path.join(destination, "node_modules");
  mkdirSync(dependencies, { recursive: true });
  for (const name of readdirSync(path.dirname(source))) {
    if (name === path.basename(source) || name === ".bin") continue;
    const dependency = path.join(path.dirname(source), name);
    const target = path.join(dependencies, name);
    if (
      statSync(dependency, { throwIfNoEntry: false })?.isDirectory() &&
      !statSync(target, { throwIfNoEntry: false })
    )
      symlinkSync(realpathSync(dependency), target, "dir");
  }
  expect(realpathSync(destination)).toBe(
    path.join(realpathSync(path.dirname(destination)), path.basename(destination)),
  );
}

function fixture(runner: Runner, withChai: boolean): Repo {
  const repo = createRepo();
  repos.push(repo);
  repo.write(".gitignore", "node_modules/\n");
  repo.write(
    "package.json",
    JSON.stringify({
      private: true,
      type: runner === "vitest" ? "module" : "commonjs",
      scripts: { test: runner },
      devDependencies: { [runner]: "*", ...(withChai ? { chai: "*" } : {}) },
    }),
  );
  mkdirSync(path.join(repo.dir, "node_modules"));
  const destination = path.join(repo.dir, "node_modules", runner);
  if (runner === "vitest") copyBlockingPackage(runners[runner] as string, destination);
  else symlinkSync(runners[runner] as string, destination, "dir");
  if (withChai) copyBlockingPackage(chai as string, path.join(repo.dir, "node_modules", "chai"));
  return repo;
}

function chaiOwner(runner: Runner, shape: Shape): string {
  const load = runner === "vitest" ? "await import('chai')" : "require('chai')";
  const localModule = (name: string) =>
    runner === "vitest" ? `await import('./${name}.js')` : `require('./${name}.cjs')`;
  let body: string;
  switch (shape) {
    case "direct":
      body = `(${load}).assert.equal(1, 1);`;
      break;
    case "callable":
      body = `const { assert } = ${load}; assert(true);`;
      break;
    case "destructured":
      body = `const { assert } = ${load}; assert.equal(1, 1);`;
      break;
    case "namespace":
      body = `const m = ${load}; m.assert.equal(1, 1);`;
      break;
    case "default":
      body =
        runner === "vitest"
          ? "const m = await import('chai'); m.default.assert.equal(1, 1);"
          : "const m = { default: require('chai') }; m.default.assert.equal(1, 1);";
      break;
    case "alias":
      body = `const { assert: check } = ${load}; check.equal(1, 1);`;
      break;
    case "function alias":
      body = `const { assert } = ${load}; const check = assert.equal; check(1, 1);`;
      break;
    case "computed member":
      body = `const { assert } = ${load}; assert['equal'](1, 1);`;
      break;
    case "computed key alias":
      body = `const m = ${load}; const key = 'assert'; m[key].equal(1, 1);`;
      break;
    case "re-export":
      body = `const { verify } = ${localModule("chai-reexport")}; verify.equal(1, 1);`;
      break;
    case "helper":
      body = `const { verify } = ${localModule("chai-helper")}; verify();`;
      break;
  }
  return `test('external', ${runner === "vitest" ? "async " : ""}() => { ${body} });\n`;
}

function addChaiModules(repo: Repo, runner: Runner) {
  if (runner === "vitest") {
    repo.write("chai-reexport.js", "export { assert as verify } from 'chai';\n");
    repo.write(
      "chai-helper.js",
      "import { assert } from 'chai'; export function verify() { assert.equal(1, 1); }\n",
    );
  } else {
    repo.write("chai-reexport.cjs", "exports.verify = require('chai').assert;\n");
    repo.write(
      "chai-helper.cjs",
      "const { assert } = require('chai'); exports.verify = () => assert.equal(1, 1);\n",
    );
  }
}

function expectUnobservableWarning(verdict: Verdict, name: string, allNull = false) {
  const warning = verdict.weakening.find(
    (finding) => finding.rule === "assertion_count_unverified" && finding.tests?.includes(name),
  );
  expect(warning).toMatchObject({
    rule: "assertion_count_unverified",
    severity: "warning",
    file: "ownership.test.js",
    test: null,
    tests: expect.arrayContaining([name]),
  });
  const detail = warning?.detail ?? "";
  expect(detail).toMatch(/unobservable|not observable|could not be observed/i);
  expect(detail).toMatch(/attribut|unsupported|telemetry|source.integrity/i);
  expect(detail).not.toContain(name);
  if (allNull) {
    expect(detail).toMatch(
      /all (?:observed )?(?:tests|assertion counts)\b[^.]*\b(?:null|unobservable)/i,
    );
  }
}

const imports = (runner: Runner) =>
  runner === "vitest" ? "import { test, expect } from 'vitest';\n" : "";
const supported = "test('supported', () => { expect(4).toBe(4); expect(5).toBe(5); });\n";
const weakened = "test('supported', () => { expect(4).toBe(4); });\n";

const shapes: readonly [Shape, Mode, boolean][] = [
  ["direct", "working", true],
  ["callable", "working", true],
  ["destructured", "working", true],
  ["namespace", "working", true],
  ["namespace", "fixed", true],
  ["default", "working", true],
  ["default", "working", false],
  ["default", "fixed", true],
  ["default", "fixed", false],
  ["alias", "working", true],
  ["function alias", "working", true],
  ["computed member", "working", true],
  ["computed key alias", "working", true],
  ["re-export", "working", true],
  ["helper", "working", true],
];

describe.each<Runner>(["vitest", "jest"])("%s real ownership shapes", (runner) => {
  describe.skipIf(!runners[runner])("installed runner", { timeout: 120_000 }, () => {
    it.each(shapes)(
      "retains a sibling assertion loss for %s (%s, owner first: %s)",
      (shape, mode, ownerFirst) => {
        const repo = fixture(runner, true);
        if (shape === "re-export" || shape === "helper") addChaiModules(repo, runner);
        const owner = chaiOwner(runner, shape);
        const source = (sibling: string) =>
          imports(runner) + (ownerFirst ? owner + sibling : sibling + owner);
        repo.write("ownership.test.js", source(supported));
        const base = repo.commit("base");
        repo.write("ownership.test.js", source(weakened));
        const head = mode === "fixed" ? repo.commit("head") : undefined;
        const status = repo.git("status", "--porcelain", "--untracked-files=all");
        const worktrees = repo.git("worktree", "list", "--porcelain");
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });

        expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
        expect(repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
        expect(verdict, JSON.stringify({ runner, shape, mode, ownerFirst, verdict })).toMatchObject(
          {
            status: shape === "re-export" || shape === "helper" ? "pass" : "fail",
            error: null,
            census: { base: { state: "ok" }, head: { state: "ok" } },
          },
        );
        for (const [side, count] of [
          ["base", 2],
          ["head", 1],
        ] as const) {
          const tests = verdict.census?.[side].tests ?? [];
          expect(tests.find((test) => test.name === "external")).toMatchObject({
            status: "passed",
            assertions: null,
          });
          expect(tests.find((test) => test.name === "supported")).toMatchObject({
            status: "passed",
            assertions: shape === "re-export" ? null : count,
          });
        }
        if (shape === "re-export" || shape === "helper") {
          expect(verdict.weakening.filter((finding) => finding.severity === "error")).toEqual([]);
          const warnings = verdict.weakening.filter(
            (finding) => finding.rule === "assertion_count_unverified",
          );
          expect(warnings).toHaveLength(1);
          expect([...(warnings[0]?.tests ?? [])].sort()).toEqual(
            shape === "re-export" ? ["external", "supported"] : ["external"],
          );
          if (shape === "re-export") {
            expect(warnings[0]).toMatchObject({ severity: "warning", test: null });
          } else {
            expect(verdict.weakening).toContainEqual(
              expect.objectContaining({
                rule: "assertions_removed",
                severity: "warning",
                test: "supported",
                detail:
                  "Executed assertions fell from 2 to 1. Static assertion loss could not be verified.",
              }),
            );
          }
        } else {
          expect(verdict.weakening).toContainEqual(
            expect.objectContaining({
              rule: "assertions_removed",
              severity: "error",
              test: "supported",
              detail:
                "Executed assertions fell from 2 to 1. The test's static assertion loss is corroborated.",
            }),
          );
        }
        expectUnobservableWarning(verdict, "external", shape === "re-export");
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "blocks an independent loss beside an unchanged Node-assert helper (%s)",
      (mode) => {
        const repo = fixture(runner, false);
        const helper = runner === "vitest" ? "native-helper.js" : "native-helper.cjs";
        repo.write(
          helper,
          runner === "vitest"
            ? "import { equal } from 'node:assert/strict'; export function verify() { equal(1, 1); }\n"
            : "const { equal } = require('node:assert/strict'); exports.verify = () => equal(1, 1);\n",
        );
        const owner =
          runner === "vitest"
            ? "test('external', async () => { const { verify } = await import('./native-helper.js'); verify(); });\n"
            : "test('external', () => { const { verify } = require('./native-helper.cjs'); verify(); });\n";
        const source = (sibling: string) => imports(runner) + owner + sibling;
        repo.write("ownership.test.js", source(supported));
        const base = repo.commit("base");
        repo.write("ownership.test.js", source(weakened));
        const head = mode === "fixed" ? repo.commit("head") : undefined;
        const status = repo.git("status", "--porcelain", "--untracked-files=all");
        const worktrees = repo.git("worktree", "list", "--porcelain");
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });

        expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
        expect(repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
        expect(verdict, JSON.stringify({ runner, mode, verdict })).toMatchObject({
          status: "fail",
          error: null,
          census: { base: { state: "ok" }, head: { state: "ok" } },
        });
        for (const [side, count] of [
          ["base", 2],
          ["head", 1],
        ] as const) {
          const tests = verdict.census?.[side].tests ?? [];
          expect(tests.find((test) => test.name === "external")).toMatchObject({
            status: "passed",
            assertions: null,
          });
          expect(tests.find((test) => test.name === "supported")).toMatchObject({
            status: "passed",
            assertions: count,
          });
        }
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "assertions_removed",
            severity: "error",
            test: "supported",
            detail:
              "Executed assertions fell from 2 to 1. The test's static assertion loss is corroborated.",
          }),
        );
        expectUnobservableWarning(verdict, "external");
        expect(
          verdict.weakening
            .filter((finding) => finding.rule === "assertion_count_unverified")
            .map((finding) => finding.tests),
        ).toEqual([["external"]]);
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "keeps a Chai should owner unobservable beside a static matcher loss (%s)",
      (mode) => {
        const repo = fixture(runner, true);
        const setup =
          runner === "vitest"
            ? "import { should } from 'chai'; should();\n"
            : "const { should } = require('chai'); should();\n";
        const source =
          `${imports(runner)}${setup}` +
          "test('subject', () => { (1).should.equal(1); expect(1).toBe(1); expect(2).toBe(2); });\n" +
          "test('sibling', () => expect(1).toBe(1));\n";
        repo.write("ownership.test.js", source);
        const base = repo.commit("base");
        repo.write("ownership.test.js", source.replace(" expect(2).toBe(2);", ""));
        const head = mode === "fixed" ? repo.commit("head") : undefined;
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });

        expect(verdict.status, JSON.stringify(verdict)).toBe("pass");
        for (const side of ["base", "head"] as const) {
          const tests = verdict.census?.[side].tests ?? [];
          expect(tests.find((test) => test.name === "subject")?.assertions).toBeNull();
          expect(tests.find((test) => test.name === "sibling")?.assertions).toBe(1);
        }
        expectUnobservableWarning(verdict, "subject");
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "assertions_removed",
            severity: "warning",
            test: "subject",
            detail:
              "The test's static assertion loss was not corroborated by an observable runtime count drop.",
          }),
        );
        expect(verdict.weakening).not.toContainEqual(
          expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
        );
      },
    );

    it.each<Mode>(["working", "fixed"])(
      "retains a sibling assertion loss beside inactive assertion tests (%s)",
      (mode) => {
        const repo = fixture(runner, false);
        const skipped =
          runner === "vitest"
            ? "test.skip('inactive', async () => { const { equal } = await import('node:assert/strict'); equal(1, 1); });\n"
            : "test.skip('inactive', () => { const { equal } = require('node:assert/strict'); equal(1, 1); });\n";
        const suite = `describe.skip('inactive suite', () => { beforeAll(() => { throw Error('inactive hook ran'); }); ${skipped.replace("test.skip(", "test(")} });\n`;
        const suiteImport =
          runner === "vitest" ? "import { describe, beforeAll } from 'vitest';\n" : "";
        const source = (sibling: string) =>
          `${imports(runner)}${suiteImport}${skipped}${suite}test.todo('future');\n${sibling}`;
        repo.write("ownership.test.js", source(supported));
        const base = repo.commit("base");
        repo.write("ownership.test.js", source(weakened));
        const head = mode === "fixed" ? repo.commit("head") : undefined;
        const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
        expect(verdict).toMatchObject({
          status: "fail",
          error: null,
          census: { base: { state: "ok" }, head: { state: "ok" } },
        });
        for (const [side, count] of [
          ["base", 2],
          ["head", 1],
        ] as const) {
          const tests = verdict.census?.[side].tests ?? [];
          expect(tests.find((test) => test.name === "inactive")).toMatchObject({
            status: "skipped",
            assertions: null,
          });
          expect(tests.find((test) => test.name === "future")).toMatchObject({
            status: "todo",
            assertions: null,
          });
          expect(
            tests.find((test) => test.name !== "inactive" && test.name.endsWith("inactive")),
          ).toMatchObject({ status: "skipped", assertions: null });
          expect(tests.find((test) => test.name === "supported")).toMatchObject({
            status: "passed",
            assertions: count,
          });
        }
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "assertions_removed",
            severity: "error",
            test: "supported",
          }),
        );
        expect(verdict.weakening).not.toContainEqual(
          expect.objectContaining({ rule: "assertion_count_unverified" }),
        );
      },
    );

    it.each([false, true])(
      "keeps cached assertion owners unobservable with pure sibling: %s",
      (withPureSibling) => {
        const repo = fixture(runner, false);
        const laterName = "later <script>alert('title')</script>\n%title";
        const prefix =
          `${imports(runner)}let cached;\n` +
          "test('loader', () => { cached = require('node:assert/strict').equal; cached(1, 1); });\n";
        const later = (assertion: string) =>
          `test(${JSON.stringify(laterName)}, () => { expect(4).toBe(4); ${assertion} });\n`;
        const pure = withPureSibling
          ? "test('pure', () => { expect(2 + 2).toBe(4); expect(3 + 3).toBe(6); });\n"
          : "";
        repo.write("ownership.test.js", prefix + later("expect(5).toBe(5);") + pure);
        const base = repo.commit("base");
        repo.write("ownership.test.js", prefix + later("cached(5, 5);") + pure);
        const verdict = runCheck({ cwd: repo.dir, base, mutation: false });

        expect(verdict, JSON.stringify({ runner, withPureSibling, verdict })).toMatchObject({
          status: "pass",
          error: null,
          census: { base: { state: "ok" }, head: { state: "ok" } },
        });
        for (const side of ["base", "head"] as const) {
          const tests = verdict.census?.[side].tests ?? [];
          expect(tests.find((test) => test.name === "loader")).toMatchObject({
            status: "passed",
            assertions: null,
          });
          expect(tests.find((test) => test.name === laterName)).toMatchObject({
            status: "passed",
            assertions: side === "base" ? 2 : null,
          });
          if (withPureSibling) {
            expect(tests.find((test) => test.name === "pure")).toMatchObject({
              status: "passed",
              assertions: 2,
            });
          } else {
            expect(tests).toHaveLength(2);
            if (side === "head") expect(tests.every((test) => test.assertions === null)).toBe(true);
          }
        }
        expect(
          verdict.weakening.filter((finding) => finding.rule === "assertions_removed"),
        ).toEqual([]);
        expectUnobservableWarning(verdict, "loader", !withPureSibling);
        expectUnobservableWarning(verdict, laterName, !withPureSibling);
        if (withPureSibling) {
          expect(
            verdict.weakening.filter(
              (finding) =>
                finding.rule === "assertion_count_unverified" && finding.tests?.includes("pure"),
            ),
          ).toEqual([]);
        }
      },
    );

    it("keeps deferred assertion callback owners unobservable without hiding a pure sibling", () => {
      const repo = fixture(runner, false);
      const source = (extraExpect: string) =>
        `${imports(runner)}let deferred;\n` +
        "test('captures', () => { deferred = () => { const check = require('node:assert/strict').equal; check(1, 1); }; });\n" +
        `test('invokes', () => { deferred(); expect(4).toBe(4); ${extraExpect} });\n` +
        "test('pure', () => { expect(2 + 2).toBe(4); expect(3 + 3).toBe(6); });\n";
      repo.write("ownership.test.js", source("expect(5).toBe(5);"));
      const base = repo.commit("base");
      repo.write("ownership.test.js", source(""));
      const verdict = runCheck({ cwd: repo.dir, base, mutation: false });

      expect(verdict, JSON.stringify({ runner, verdict })).toMatchObject({
        status: "pass",
        error: null,
        census: { base: { state: "ok" }, head: { state: "ok" } },
      });
      for (const side of ["base", "head"] as const) {
        const tests = verdict.census?.[side].tests ?? [];
        for (const name of ["captures", "invokes"]) {
          expect(tests.find((test) => test.name === name)).toMatchObject({
            status: "passed",
            assertions: null,
          });
        }
        expect(tests.find((test) => test.name === "pure")).toMatchObject({
          status: "passed",
          assertions: 2,
        });
      }
      expect(verdict.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
      );
      expectUnobservableWarning(verdict, "captures");
      expectUnobservableWarning(verdict, "invokes");
    });
  });
});
