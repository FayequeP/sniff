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
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/check.js";
import type { Verdict } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

type Runner = "vitest" | "jest";
type Mode = "working" | "fixed";
type Files = Record<string, string>;

const require = createRequire(import.meta.url);
const runners: Record<Runner, string | undefined> = {
  vitest: process.env.SNIFF_TEST_VITEST ?? dirname(require.resolve("vitest/package.json")),
  jest: process.env.SNIFF_TEST_JEST,
};
const repos: Repo[] = [];
const one = "expect(1).toBe(1);";
const two = `${one} expect(2).toBe(2);`;

afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
  vi.unstubAllEnvs();
});

function fixture(runner: Runner, files: Files, jest?: object) {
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
      ...(jest ? { jest } : {}),
    }),
  );
  for (const [name, source] of Object.entries(files)) repo.write(name, source);
  const base = repo.commit("base");
  const source = realpathSync(runners[runner] as string);
  const modules = join(repo.dir, "node_modules");
  mkdirSync(modules);
  cpSync(source, join(modules, runner), { recursive: true, mode: constants.COPYFILE_FICLONE });
  for (const name of readdirSync(dirname(source))) {
    if (name === runner || name === ".bin") continue;
    const dependency = join(dirname(source), name);
    if (statSync(dependency, { throwIfNoEntry: false })?.isDirectory()) {
      symlinkSync(realpathSync(dependency), join(modules, name), "dir");
    }
  }
  expect(realpathSync(join(modules, runner))).toBe(join(realpathSync(modules), runner));
  return { repo, base };
}

function check(project: ReturnType<typeof fixture>, files: Files, mode: Mode) {
  for (const [name, source] of Object.entries(files)) project.repo.write(name, source);
  const head = mode === "fixed" ? project.repo.commit("head") : undefined;
  const status = project.repo.git("status", "--porcelain", "--untracked-files=all");
  const worktrees = project.repo.git("worktree", "list", "--porcelain");
  const verdict = runCheck({ cwd: project.repo.dir, base: project.base, head, mutation: false });
  expect(project.repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
  expect(project.repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
  expect(verdict.census?.base.state, JSON.stringify(verdict)).toBe("ok");
  expect(verdict.census?.head.state, JSON.stringify(verdict)).toBe("ok");
  return verdict;
}

function counts(verdict: Verdict, name: string) {
  return (["base", "head"] as const).map((side) => {
    const matches = verdict.census?.[side].tests.filter((test) => test.name === name) ?? [];
    expect(matches, `${side} ${name}: ${JSON.stringify(verdict.census?.[side])}`).toHaveLength(1);
    return matches[0]?.assertions;
  });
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
            /^\d+ assertions? removed from a test that passed before and after \(base line .* Restore the assertion, or have a maintainer approve the removal by overriding the required check\.$/,
          ),
        }),
      ),
    ),
  );
}

function warned(verdict: Verdict, name: string) {
  return verdict.weakening.some(
    (finding) =>
      finding.severity === "warning" &&
      [
        "assertions_removed",
        "assertion_count_unverified",
        "no_assertions",
        "weakening_unverified",
      ].includes(finding.rule) &&
      (finding.test === name || finding.tests?.includes(name)),
  );
}

describe("Vitest TypeScript helper resolution", { timeout: 120_000 }, () => {
  it.each([
    ["explicit .ts", "./checks.ts", "checks.ts"],
    ["extensionless", "./checks", "checks.ts"],
    ["index directory", "./checks", "checks/index.ts"],
    ["explicit index .ts", "./checks/index.ts", "checks/index.ts"],
    ["index .js fallback", "./checks/index.js", "checks/index.ts"],
  ] as const)(
    "warns for an independent loss beside a %s unsupported helper",
    (_label, specifier, helper) => {
      const before = `import { test, expect } from 'vitest';
import { check } from '${specifier}';
test('native', () => check());
test('independent', () => { ${two} });
`;
      const project = fixture("vitest", {
        "checks.test.ts": before,
        [helper]:
          "import { equal } from 'node:assert/strict'; export function check() { equal(1, 1); }\n",
      });
      const verdict = check(project, { "checks.test.ts": before.replace(two, one) }, "working");
      expect(counts(verdict, "native")).toEqual([null, null]);
      expect(warned(verdict, "native"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(counts(verdict, "independent")).toEqual([null, null]);
      expect(warned(verdict, "independent")).toBe(true);
      expectRemovalBlocks(verdict, ["independent"]);
      expect(verdict.status).toBe("fail");
    },
  );

  it.each<Mode>(["working", "fixed"])(
    "keeps a configured-project runtime loss advisory (%s)",
    (mode) => {
      const before = `import { test, expect } from 'vitest';\ntest('subject', () => { ${two} });\n`;
      const project = fixture("vitest", {
        "sample.test.js": before,
        "vitest.config.mjs": "export default { test: { globals: true } };\n",
      });
      const verdict = check(project, { "sample.test.js": before.replace(two, one) }, mode);
      expect(counts(verdict, "subject")).toEqual([2, 1]);
      expectRemovalBlocks(verdict, ["subject"]);
      expect(verdict.status).toBe("fail");
    },
  );
});

describe.each<Runner>(["vitest", "jest"])("%s helper boundary", (runner) => {
  describe.skipIf(!runners[runner])("physical runner", { timeout: 120_000 }, () => {
    const imports = runner === "vitest" ? "import { test, expect } from 'vitest';\n" : "";
    const load = (specifier: string) =>
      runner === "vitest"
        ? `import { value } from '${specifier}';\n`
        : `const { value } = require('${specifier}');\n`;
    const exported = (body: string, kind: "js" | "mjs" = "js") =>
      runner === "vitest" || kind === "mjs"
        ? `export function value() { ${body} }\n`
        : `exports.value = () => { ${body} };\n`;

    it.each<Mode>(["working", "fixed"])(
      "ignores an unrelated assertion-bearing .ts beside an explicit .js import (%s)",
      (mode) => {
        const before = `${imports}${load("./values.js")}test('subject', () => { expect(value()).toBe(1); expect(2).toBe(2); });\n`;
        const project = fixture(runner, {
          "sample.test.js": before,
          "values.js": exported("return 1;"),
          "values.ts": "import { equal } from 'node:assert/strict'; equal(1, 1);\n",
        });
        const verdict = check(
          project,
          { "sample.test.js": before.replace(" expect(2).toBe(2);", "") },
          mode,
        );
        expect(counts(verdict, "subject")).toEqual([2, 1]);
        expect(countErrors(verdict)).toEqual([expect.objectContaining({ test: "subject" })]);
        expect(verdict.status).toBe("fail");
      },
    );

    it("unions competing .mjs and .js candidates without hiding an independent loss", () => {
      vi.stubEnv("SNIFF_AUDIT_SOURCE_WRITE", "off");
      const owner = `${imports}${load("./values")}test('producer', () => { value(); });\n`;
      const victim = `${imports}test('victim', () => expect(1).toBe(1));\n`;
      const independent = `${imports}test('independent', () => { ${two} });\n`;
      const project = fixture(runner, {
        "owner.test.js": owner,
        "victim.test.js": victim,
        "independent.test.js": independent,
        "values.js": exported("return 1;"),
        "values.mjs": `import { writeFileSync } from 'node:fs'; ${exported("if (process.env.SNIFF_AUDIT_SOURCE_WRITE === 'on') writeFileSync('victim.test.js', 'x'); return 1;", "mjs")}`,
      });
      const verdict = check(
        project,
        {
          "owner.test.js": `${owner}// changed\n`,
          "victim.test.js": `${victim}// changed\n`,
          "independent.test.js": independent.replace(two, one),
        },
        "working",
      );
      expect(counts(verdict, "victim")).toEqual([null, null]);
      expect(warned(verdict, "victim"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(countErrors(verdict)).not.toContainEqual(expect.objectContaining({ test: "victim" }));
      const independentCounts = counts(verdict, "independent");
      if (independentCounts[0] === null || independentCounts[1] === null) {
        expect(warned(verdict, "independent"), JSON.stringify(verdict.weakening)).toBe(true);
        expect(countErrors(verdict)).toEqual([]);
        expect(verdict.status).toBe("pass");
      } else {
        expect(independentCounts).toEqual([2, 1]);
        expect(countErrors(verdict)).toEqual([expect.objectContaining({ test: "independent" })]);
        expect(verdict.status).toBe("fail");
      }
    });

    it("warns for a prototype-alias callback's runtime-only recipient drop", () => {
      const helper = runner === "vitest" ? "mutate.mjs" : "mutate.cjs";
      const definition = `const proto = Array.prototype;
const original = proto.forEach;
proto.forEach = function (fn, ...args) {
  if (this.length === 1 && this[0] === 92345) { setTimeout(() => original.call(this, fn, ...args), 5); return; }
  return original.call(this, fn, ...args);
};\n`;
      const restore =
        runner === "vitest"
          ? "export function restore() { proto.forEach = original; }\n"
          : "exports.restore = () => { proto.forEach = original; };\n";
      const importHelper =
        runner === "vitest"
          ? `import { afterAll } from 'vitest'; import { restore } from './${helper}';\n`
          : `const { restore } = require('./${helper}');\n`;
      const before = `${imports}${importHelper}afterAll(restore);
test('early', () => { ${two} });
test('producer', () => [92345].forEach(value => expect(value).toBe(92345)));
test('recipient', async () => { await new Promise(resolve => setTimeout(resolve, 30)); ${two} });
`;
      const after = before.replace("value => expect(value).toBe(92345)", "() => {}");
      const project = fixture(runner, { "sample.test.js": before, [helper]: definition + restore });
      const verdict = check(project, { "sample.test.js": after }, "working");
      expect(countErrors(verdict), JSON.stringify(verdict.weakening)).toEqual([]);
      expect(warned(verdict, "recipient"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(counts(verdict, "early")).toEqual([2, 2]);
      expect(verdict.status).toBe("pass");
    });
  });
});

describe.skipIf(!runners.jest)(
  "Jest opaque hook and resolver boundaries",
  { timeout: 120_000 },
  () => {
    it.each([
      ["explicit .ts", "./checks.ts", "checks.ts"],
      ["index directory", "./checks", "checks/index.js"],
    ] as const)("warns for a sibling beside a %s assertion helper", (_label, specifier, helper) => {
      const before = `const { check } = require('${specifier}');
test('native', () => check());
test('independent', () => { ${two} });
`;
      const project = fixture("jest", {
        "sample.test.js": before,
        [helper]:
          "const { equal } = require('node:assert/strict'); exports.check = () => equal(1, 1);\n",
      });
      const verdict = check(project, { "sample.test.js": before.replace(two, one) }, "working");
      expect(counts(verdict, "native")).toEqual([null, null]);
      expect(warned(verdict, "native"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(counts(verdict, "independent")).toEqual([null, null]);
      expect(warned(verdict, "independent")).toBe(true);
      expectRemovalBlocks(verdict, ["independent"]);
      expect(verdict.status).toBe("fail");
    });

    it("warns for a runtime-only drop from an overwritten imported afterAll hook", () => {
      const prefix = `let { verify } = require('./hook.cjs');
verify = () => { setTimeout(() => expect(3).toBe(3), 5); };
test('early', () => { ${two} });
`;
      const suite =
        "describe('suite', () => { test('inside', () => expect(1).toBe(1)); afterAll(verify); });\n";
      const recipient =
        "test('recipient', async () => { await new Promise(resolve => setTimeout(resolve, 30)); expect(1).toBe(1); });\n";
      const drain =
        "test('drain', async () => { await new Promise(resolve => setTimeout(resolve, 30)); expect(1).toBe(1); });\n";
      const before = prefix + suite + recipient + drain;
      const project = fixture("jest", {
        "sample.test.js": before,
        "hook.cjs": "exports.verify = () => expect(3).toBe(3);\n",
      });
      const verdict = check(
        project,
        { "sample.test.js": prefix + recipient + suite + drain },
        "working",
      );
      expect(countErrors(verdict), JSON.stringify(verdict.weakening)).toEqual([]);
      expect(warned(verdict, "recipient"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(counts(verdict, "recipient")).toEqual([2, 1]);
      expect(counts(verdict, "early")).toEqual([2, 2]);
      expect(verdict.status).toBe("pass");
    });

    it("keeps custom extension resolution opaque without suppressing a new skip", () => {
      const removed = `test('removed policy', () => { ${one} });\n`;
      const before = `const { value } = require('./values');
test('owner', () => expect(value()).toBe(1));
test('uncertain loss', () => { ${two} });
test('policy', () => { ${one} });
${removed}`;
      const after = before
        .replace(two, one)
        .replace("test('policy'", "test.skip('policy'")
        .replace(removed, "");
      const project = fixture(
        "jest",
        {
          "sample.test.js": before,
          "values.js": "exports.value = () => 1;\n",
          "values.custom":
            "const { equal } = require('node:assert/strict'); exports.value = () => { equal(1, 1); return 1; };\n",
        },
        { moduleFileExtensions: ["custom", "js", "json", "node"] },
      );
      const verdict = check(project, { "sample.test.js": after }, "working");
      expect(counts(verdict, "owner")).toEqual([null, null]);
      expect(counts(verdict, "uncertain loss")).toEqual([null, null]);
      expect(warned(verdict, "uncertain loss"), JSON.stringify(verdict.weakening)).toBe(true);
      expect(countErrors(verdict)).toEqual([]);
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({ rule: "test_skipped", severity: "error", test: "policy" }),
      );
      expect(verdict.weakening).toContainEqual(
        expect.objectContaining({
          rule: "test_deleted",
          severity: "error",
          test: "removed policy",
        }),
      );
      expect(verdict.status).toBe("fail");
    });
  },
);
