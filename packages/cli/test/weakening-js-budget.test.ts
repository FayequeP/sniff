import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BudgetExceeded, RunBudget } from "../src/budget.js";
import { runCheck } from "../src/check.js";
import { createClassifier } from "../src/classify.js";
import * as diffModule from "../src/diff.js";
import { jsWeakening } from "../src/weakening/js.js";
import { createRepo } from "./helpers/repo.js";

describe.skipIf(process.platform === "win32")("JavaScript analyzer budget", () => {
  it("stops a slow analyzer Git subprocess and its child", () => {
    const repo = createRepo();
    const scratch = mkdtempSync(join(tmpdir(), "sniff-js-git-budget-"));
    const marker = join(scratch, "pids.json");
    const originalPath = process.env.PATH;
    try {
      repo.write("case.test.mjs", "test('case',()=>expect(2).toEqual(2));\n");
      const base = repo.commit("base");
      repo.write("case.test.mjs", "test('case',()=>expect(2).toBeTruthy());\n");
      const head = repo.commit("head");
      const realGit = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim();
      const bin = join(scratch, "bin");
      mkdirSync(bin);
      const git = join(bin, "git");
      writeFileSync(
        git,
        `#!${process.execPath}
const { spawn, spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
if (args.includes('show') && args.some((arg) => arg.endsWith(':case.test.mjs'))) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  require('node:fs').writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, child.pid]));
  setInterval(() => {}, 1000);
} else process.exit(spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' }).status ?? 1);
`,
      );
      chmodSync(git, 0o755);
      process.env.PATH = `${bin}:${originalPath ?? ""}`;
      const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false, maxMinutes: 0.12 });
      expect(verdict).toMatchObject({
        status: "budget_exceeded",
        error: { code: "budget_exceeded" },
        base,
        head,
      });
      expect(existsSync(marker), "the analyzer Git subprocess was not started").toBe(true);
      const pids = JSON.parse(readFileSync(marker, "utf8")) as number[];
      expect(pids).toHaveLength(2);
      for (const pid of pids) {
        const ps = spawnSync("/bin/ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" });
        expect(ps.status !== 0 || /^\s*Z/.test(ps.stdout), `process ${pid} is alive`).toBe(true);
      }
    } finally {
      if (originalPath === undefined) delete process.env.PATH;
      else process.env.PATH = originalPath;
      if (existsSync(marker)) {
        for (const pid of JSON.parse(readFileSync(marker, "utf8")) as number[]) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {}
        }
      }
      repo.cleanup();
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 25_000);

  it.each(["symlink lookup", "configuration read"])(
    "does not swallow budget expiry during %s",
    (stage) => {
      const repo = createRepo();
      try {
        repo.write("package.json", "{}\n");
        repo.write("case.test.mjs", "test('case',()=>expect(2).toEqual(2));\n");
        const base = repo.commit("base");
        repo.write("case.test.mjs", "test('case',()=>expect(2).toBeTruthy());\n");
        const head = repo.commit("head");
        const diff = diffModule.computeDiff({ cwd: repo.dir, base, head });
        const original = diffModule.git;
        let interrupted = false;
        const spy = vi.spyOn(diffModule, "git").mockImplementation((cwd, args, budget) => {
          const target =
            stage === "symlink lookup"
              ? args.includes("ls-tree") && !args.includes("--name-only")
              : args.includes("show") && args.includes(`${base}:package.json`);
          if (target) {
            expect(budget).toBeInstanceOf(RunBudget);
            interrupted = true;
            throw new BudgetExceeded();
          }
          return original(cwd, args, budget);
        });
        try {
          expect(() => jsWeakening(diff, createClassifier(), false, new RunBudget(1))).toThrow(
            BudgetExceeded,
          );
          expect(interrupted).toBe(true);
        } finally {
          spy.mockRestore();
        }
      } finally {
        repo.cleanup();
      }
    },
    15_000,
  );

  it.each(["run", "resolver", "check"])(
    "cleans the resolver process tree on the %s deadline",
    (deadline) => {
      const repo = createRepo();
      const scratch = mkdtempSync(join(tmpdir(), "sniff-js-budget-"));
      const marker = join(scratch, "pids.json");
      const preload = join(scratch, "preload.cjs");
      const previousOptions = process.env.NODE_OPTIONS;
      try {
        repo.write(".gitignore", "node_modules/\n");
        repo.write("package.json", "{}\n");
        repo.write("node_modules/example-package/package.json", '{"main":"index.cjs"}\n');
        repo.write("node_modules/example-package/index.cjs", "exports.reading=2;\n");
        const test = (matcher: string) =>
          `const {reading}=require('example-package');test('case',()=>expect(reading).${matcher});\n`;
        repo.write("case.test.mjs", test("toEqual(2)"));
        const base = repo.commit("base");
        repo.write("case.test.mjs", test("toBeTruthy()"));
        const head = repo.commit("head");
        const diff = diffModule.computeDiff({ cwd: repo.dir, base, head });
        writeFileSync(
          preload,
          `if (process.execArgv.includes('--experimental-import-meta-resolve')) {
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  require('node:fs').writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, child.pid]));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}\n`,
        );
        process.env.NODE_OPTIONS = `${previousOptions ?? ""} --require=${preload}`.trim();
        const analyze = () =>
          jsWeakening(
            diff,
            createClassifier(),
            false,
            new RunBudget(deadline === "run" ? 0.08 : 0.25),
          );
        if (deadline === "check") {
          expect(
            runCheck({ cwd: repo.dir, base, head, mutation: false, maxMinutes: 0.08 }),
          ).toMatchObject({
            status: "budget_exceeded",
            error: { code: "budget_exceeded" },
          });
        } else if (deadline === "run") expect(analyze).toThrow(BudgetExceeded);
        else
          expect(analyze()).toEqual(
            expect.arrayContaining([expect.objectContaining({ severity: "warning" })]),
          );
        expect(existsSync(marker), "the resolver was not started").toBe(true);
        const pids = JSON.parse(readFileSync(marker, "utf8")) as number[];
        expect(pids).toHaveLength(2);
        for (const pid of pids) {
          const ps = spawnSync("/bin/ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" });
          expect(ps.status !== 0 || /^\s*Z/.test(ps.stdout), `process ${pid} is alive`).toBe(true);
        }
      } finally {
        if (previousOptions === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = previousOptions;
        if (existsSync(marker)) {
          for (const pid of JSON.parse(readFileSync(marker, "utf8")) as number[]) {
            try {
              process.kill(pid, "SIGKILL");
            } catch {}
          }
        }
        repo.cleanup();
        rmSync(scratch, { recursive: true, force: true });
      }
    },
    25_000,
  );
});
