import fs, {
  chmodSync,
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runJsCensus } from "../src/census/js.js";
import { runCheck } from "../src/check.js";
import { scanCensusFacts } from "../src/weakening/js.js";
import { createRepo, type Repo } from "./helpers/repo.js";

type Runner = "vitest" | "jest";

const require = createRequire(import.meta.url);
const runners: Record<Runner, string | undefined> = {
  vitest: process.env.SNIFF_TEST_VITEST ?? path.dirname(require.resolve("vitest/package.json")),
  jest: process.env.SNIFF_TEST_JEST,
};
const sandboxes: string[] = [];
const repos: Repo[] = [];

function project(runner: Runner) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "sniff-symlink-root-"));
  sandboxes.push(sandbox);
  const repo = createRepo();
  repos.push(repo);
  const physical = repo.dir;
  const root = path.join(sandbox, "linked");
  const outside = path.join(sandbox, "outside");
  mkdirSync(path.join(physical, "node_modules"), { recursive: true });
  mkdirSync(outside);
  symlinkSync(physical, root, "dir");
  if (runner === "jest") {
    symlinkSync(runners[runner] as string, path.join(root, "node_modules", runner), "dir");
  } else {
    const source = realpathSync(runners.vitest as string);
    const destination = path.join(root, "node_modules", "vitest");
    cpSync(source, destination, { recursive: true, mode: constants.COPYFILE_FICLONE });
    const dependencies = path.join(destination, "node_modules");
    mkdirSync(dependencies, { recursive: true });
    for (const name of readdirSync(path.dirname(source))) {
      if (name === "vitest" || name === ".bin") continue;
      const dependency = path.join(path.dirname(source), name);
      const target = path.join(dependencies, name);
      if (
        statSync(dependency, { throwIfNoEntry: false })?.isDirectory() &&
        !statSync(target, { throwIfNoEntry: false })
      ) {
        symlinkSync(realpathSync(dependency), target, "dir");
      }
    }
  }
  repo.write(".gitignore", "node_modules/\nvictim-ready\n");
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({
      type: runner === "vitest" ? "module" : "commonjs",
      scripts: { test: runner },
      devDependencies: { [runner]: "*" },
    }),
  );
  return { root, physical, outside, repo };
}

afterEach(() => {
  for (const sandbox of sandboxes.splice(0)) rmSync(sandbox, { recursive: true, force: true });
  for (const repo of repos.splice(0)) repo.cleanup();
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
      `import { test, expect } from 'vitest'; import { verify } from './assert-helper.mjs';
       test('owner', () => verify()); test('independent', () => expect(1).toBe(1));`,
    );
    const facts = (name: string) =>
      scanCensusFacts(readFileSync(owner, "utf8"), owner, p.root, (specifier) => {
        if (specifier !== `./${name}`) return null;
        const helper = path.join(p.root, name);
        return { path: helper, source: readFileSync(helper, "utf8") };
      });
    expect(facts("assert-helper.mjs")).toMatchObject({
      tests: [
        { identity: JSON.stringify(["owner"]), unsupported: true },
        { identity: JSON.stringify(["independent"]), unsupported: true },
      ],
      sourceWrites: [],
    });
    expect(
      runJsCensus({ root: p.root, cwd: p.root, files: ["owner.test.js"], runner: "vitest" }),
    ).toMatchObject({
      state: "ok",
      tests: [
        { name: "owner", assertions: null },
        { name: "independent", assertions: null },
      ],
    });

    writeFileSync(
      path.join(p.root, "write-helper.mjs"),
      `import { writeFileSync } from 'node:fs'; export function rewrite() { writeFileSync(${JSON.stringify(victim)}, 'data'); }`,
    );
    writeFileSync(
      owner,
      "import { test } from 'vitest'; import { rewrite } from './write-helper.mjs'; test('writer', () => rewrite());",
    );
    expect(facts("write-helper.mjs")?.sourceWrites).toEqual([victim]);

    writeFileSync(
      path.join(p.outside, "escape.mjs"),
      `import { equal } from 'node:assert/strict'; import { writeFileSync } from 'node:fs';
       export function escape() { equal(1, 1); writeFileSync(${JSON.stringify(victim)}, 'data'); }`,
    );
    symlinkSync(path.join(p.outside, "escape.mjs"), path.join(p.root, "escape.mjs"));
    writeFileSync(
      owner,
      "import { test } from 'vitest'; import { escape } from './escape.mjs'; test('external', () => escape());",
    );
    const read = vi.spyOn(fs, "readFileSync");
    syncBuiltinESMExports();
    try {
      const result = runJsCensus({
        root: p.root,
        cwd: p.root,
        files: ["owner.test.js"],
        runner: "vitest",
      });
      expect(result).toMatchObject({
        state: "ok",
        tests: [{ name: "external", status: "passed", assertions: null }],
      });
      const readPaths = read.mock.calls.flatMap(([file]) => {
        if (typeof file === "string") return [path.resolve(file)];
        if (Buffer.isBuffer(file)) return [path.resolve(file.toString())];
        if (file instanceof URL && file.protocol === "file:") return [fileURLToPath(file)];
        return [];
      });
      const physicalReadPaths = readPaths
        .filter((file) => existsSync(file))
        .map((file) => realpathSync(file));
      expect(readPaths.some((file) => file.endsWith(`${path.sep}owner.test.js`))).toBe(true);
      expect(physicalReadPaths).toContain(realpathSync(owner));
      expect(readPaths).not.toContain(path.resolve(p.root, "escape.mjs"));
      expect(readPaths).not.toContain(path.resolve(p.outside, "escape.mjs"));
      expect(physicalReadPaths).not.toContain(realpathSync(path.join(p.outside, "escape.mjs")));
    } finally {
      read.mockRestore();
      syncBuiltinESMExports();
    }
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
       test('possible writer', () => { if (process.env.SNIFF_TEST_DANGLING_WRITE === '1') writeFileSync('dangling', 'data'); expect(1).toBe(1); });`,
    );
    vi.stubEnv("SNIFF_TEST_DANGLING_WRITE", "0");
    try {
      expect(
        runJsCensus({ root: p.root, cwd: p.root, files: ["dangling.test.js"], runner: "vitest" }),
      ).toMatchObject({ state: "ok", tests: [{ name: "possible writer", assertions: null }] });
      expect(lstatSync(path.join(p.root, "dangling")).isSymbolicLink()).toBe(true);
      expect(statSync(path.join(p.outside, "missing"), { throwIfNoEntry: false })).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps a provably inert dangling writer observable", () => {
    const p = project("vitest");
    symlinkSync(path.join(p.outside, "missing"), path.join(p.root, "dangling"));
    const source = `import { writeFileSync } from 'node:fs'; import { test, expect } from 'vitest';
       test('inert writer', () => { if (false) writeFileSync('dangling', 'data'); expect(1).toBe(1); });`;
    const file = path.join(p.root, "inert.test.js");
    writeFileSync(file, source);
    expect(scanCensusFacts(source, file, p.root, () => null)?.sourceWrites).toEqual([]);
    expect(
      runJsCensus({ root: p.root, cwd: p.root, files: ["inert.test.js"], runner: "vitest" }),
    ).toMatchObject({ state: "ok", tests: [{ name: "inert writer", assertions: 1 }] });
  });

  describe.each<Runner>(["vitest", "jest"])("%s", (runner) => {
    it.skipIf(!runners[runner]).each([false, true])(
      "canonicalizes one-hop writes without hiding a sibling (remove alias: %s)",
      (removeAlias) => {
        const p = project(runner);
        const jestVersion =
          runner === "jest"
            ? JSON.parse(readFileSync(path.join(runners.jest as string, "package.json"), "utf8"))
                .version
            : "";
        const extension =
          runner === "jest" && Number.parseInt(jestVersion, 10) >= 30 ? "cjs" : "js";
        const victimName = `victim.test.${extension}`;
        const writerName = `writer.test.${extension}`;
        const safeName = `safe.test.${extension}`;
        const victim = path.join(p.root, victimName);
        const targetName = removeAlias ? "victim-link" : victimName;
        const target = path.join(p.root, targetName);
        const marker = path.join(p.root, "victim-ready");
        const helper = runner === "vitest" ? "write-helper.mjs" : "write-helper.cjs";
        const clean =
          runner === "vitest"
            ? `import { writeFileSync } from 'node:fs'; import { test, expect } from 'vitest';
             test('victim', () => { writeFileSync('victim-ready', 'ready'); expect(1).toBe(1); expect(2).toBe(2); });`
            : "test('victim', () => { expect(1).toBe(1); expect(2).toBe(2); });";
        writeFileSync(victim, clean);
        writeFileSync(
          path.join(p.root, helper),
          runner === "vitest"
            ? `import { writeFileSync, unlinkSync } from 'node:fs'; export function rewrite() { writeFileSync(${JSON.stringify(targetName)}, ${JSON.stringify(clean)}); ${removeAlias ? `unlinkSync(${JSON.stringify(targetName)});` : ""} }`
            : `const fs = require('node:fs'); exports.rewrite = () => { fs.writeFileSync(${JSON.stringify(targetName)}, ${JSON.stringify(clean)}); ${removeAlias ? `fs.unlinkSync(${JSON.stringify(targetName)});` : ""} };`,
        );
        writeFileSync(
          path.join(p.root, writerName),
          runner === "vitest"
            ? `import { existsSync } from 'node:fs'; import { test } from 'vitest'; import { rewrite } from './${helper}';
             test('writer', async () => { for (let i = 0; i < 200 && !existsSync('victim-ready'); i++) await new Promise(resolve => setTimeout(resolve, 10)); if (!existsSync('victim-ready')) throw Error('victim did not run'); rewrite(); });`
            : `const { rewrite } = require('./${helper}'); test('writer', () => rewrite());`,
        );
        const safe = (extra: boolean) =>
          `${runner === "vitest" ? "import { test, expect } from 'vitest';" : ""}
         test('independent', () => { expect(1).toBe(1); ${extra ? "expect(2).toBe(2);" : ""} });`;
        const run = (extra: boolean) => {
          rmSync(marker, { force: true });
          if (removeAlias) {
            rmSync(target, { force: true });
            symlinkSync(victimName, target);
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
        if (removeAlias) symlinkSync(victimName, target);
        const baseRevision = p.repo.commit("base");
        const head = run(false);
        for (const result of [base, head]) {
          expect(result.state).toBe("ok");
          expect(result.tests.find((test) => test.name === "victim")?.assertions).toBeNull();
        }
        expect(readFileSync(victim, "utf8")).toBe(clean);
        expect(base.tests.find((test) => test.name === "independent")?.assertions).toBe(2);
        expect(head.tests.find((test) => test.name === "independent")?.assertions).toBe(1);
        if (removeAlias) symlinkSync(victimName, target);
        rmSync(marker, { force: true });
        const writer = path.join(p.root, writerName);
        chmodSync(victim, 0o755);
        chmodSync(writer, 0o755);
        const modeChanges = p.repo.git("diff", "--summary", "--", victimName, writerName);
        expect(modeChanges).toContain(`mode change 100644 => 100755 ${victimName}`);
        expect(modeChanges).toContain(`mode change 100644 => 100755 ${writerName}`);
        if (removeAlias) {
          expect(p.repo.git("ls-tree", baseRevision, targetName)).toContain(`120000 blob`);
          expect(lstatSync(target).isSymbolicLink()).toBe(true);
          expect(readlinkSync(target)).toBe(victimName);
        }
        const status = p.repo.git("status", "--porcelain", "--untracked-files=all");
        const verdict = runCheck({ cwd: p.root, base: baseRevision, mutation: false });
        expect(p.repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
        if (removeAlias) {
          expect(lstatSync(target).isSymbolicLink()).toBe(true);
          expect(readlinkSync(target)).toBe(victimName);
        }
        expect(verdict.status, JSON.stringify(verdict)).toBe("fail");
        for (const side of ["base", "head"] as const) {
          expect(
            verdict.census?.[side].tests.find((test) => test.name === "victim")?.assertions,
          ).toBeNull();
        }
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "assertions_removed",
            severity: "error",
            test: "independent",
          }),
        );
        expect(verdict.weakening).toContainEqual(
          expect.objectContaining({
            rule: "assertion_count_unverified",
            severity: "warning",
            tests: expect.arrayContaining(["victim"]),
          }),
        );
      },
    );
  });
});
