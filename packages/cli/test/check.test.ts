import { chmodSync, mkdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

let repo: Repo;
let base: string;

const vitestPackage = dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
const testFile = "import { expect, it } from 'vitest';\nit('x', () => expect(1).toBe(1));\n";
const vitestDependency = { devDependencies: { vitest: "*" } };

function installVitest() {
  repo.write(".gitignore", "node_modules\n");
  mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
  symlinkSync(vitestPackage, join(repo.dir, "node_modules/vitest"));
}

beforeEach(() => {
  repo = createRepo();
  repo.write("src/a.ts", "export const a = 1;\n");
  base = repo.commit("base");
});

afterEach(() => repo.cleanup());

describe("runCheck", { timeout: 30_000 }, () => {
  it("emits a skipped verdict with --no-mutation", () => {
    repo.write("src/a.ts", "export const a = 2;\n");
    const head = repo.commit("head");
    expect(runCheck({ cwd: repo.dir, base, head: "HEAD", mutation: false })).toMatchObject({
      status: "skipped",
      base,
      head,
      error: null,
    });
  });

  it("fails closed with engine_missing when source changed and mutation is on", () => {
    repo.write("src/a.ts", "export const a = 2;\n");
    expect(runCheck({ cwd: repo.dir, base })).toMatchObject({
      status: "error",
      error: { code: "engine_missing" },
    });
  });

  it("is skipped when only tests and non-code files changed", () => {
    installVitest();
    repo.write("package.json", JSON.stringify(vitestDependency));
    repo.write("src/a.test.ts", testFile);
    repo.write("README.md", "hi\n");
    expect(runCheck({ cwd: repo.dir, base })).toMatchObject({
      status: "pass",
      error: null,
      score: { killed: 0, survived: 0, killRate: null },
      tool: { engines: {} },
      census: {
        base: { state: "ok", tests: [] },
        head: {
          state: "ok",
          tests: [{ file: "src/a.test.ts", name: "x", status: "passed", assertions: 1 }],
        },
      },
    });
  });

  it("keeps a config-only change out of mutation scope", () => {
    repo.write("vitest.config.ts", "export default {};\n");
    repo.write("stryker.config.mjs", "export default {};\n");
    expect(runCheck({ cwd: repo.dir, base })).toMatchObject({
      status: "error",
      error: { code: "census_unverified" },
      score: { killed: 0, survived: 0, killRate: null },
      tool: { engines: {} },
      census: {
        base: { state: "ok", tests: [] },
        head: { state: "ok", tests: [] },
      },
      weakening: [
        expect.objectContaining({
          rule: "test_config_changed",
          severity: "info",
          file: "stryker.config.mjs",
        }),
        expect.objectContaining({
          rule: "test_config_changed",
          severity: "info",
          file: "vitest.config.ts",
        }),
        expect.objectContaining({
          rule: "census_unverified",
          severity: "warning",
          file: "vitest.config.ts",
        }),
      ],
    });
  });

  it("honours sniff.testGlobs from the root package.json", () => {
    installVitest();
    repo.write(
      "package.json",
      JSON.stringify({ ...vitestDependency, sniff: { testGlobs: ["other/**"] } }),
    );
    repo.write("vitest.config.mjs", "export default { test: { include: ['src/**'] } };\n");
    base = repo.commit("runner setup");
    repo.write(
      "package.json",
      JSON.stringify({ ...vitestDependency, sniff: { testGlobs: ["src/**"] } }),
    );
    repo.write("src/a.ts", testFile);
    const verified = {
      status: "pass",
      error: null,
      score: { killed: 0, survived: 0, killRate: null },
      tool: { engines: {} },
      weakening: [],
      census: {
        base: { state: "ok", tests: [] },
        head: {
          state: "ok",
          tests: [
            { file: "src/a.ts", name: "x", runner: "vitest", status: "passed", assertions: 1 },
          ],
        },
      },
    };
    expect(runCheck({ cwd: repo.dir, base })).toMatchObject(verified);
    repo.write(
      "package.json",
      JSON.stringify({ ...vitestDependency, sniff: { testGlobs: ["other/**"] } }),
    );
    expect(runCheck({ cwd: repo.dir, base }).error?.code).toBe("engine_missing");
    repo.write("package.json", JSON.stringify(vitestDependency));
    expect(runCheck({ cwd: repo.dir, base })).toMatchObject(verified);
  });

  it("reads sniff.testGlobs from the head commit when --head is explicit", () => {
    installVitest();
    repo.write(
      "package.json",
      JSON.stringify({ ...vitestDependency, sniff: { testGlobs: ["other/**"] } }),
    );
    repo.write("vitest.config.mjs", "export default { test: { include: ['src/**'] } };\n");
    base = repo.commit("runner setup");
    repo.write("src/a.ts", testFile);
    repo.commit("head");
    repo.write(
      "package.json",
      JSON.stringify({ ...vitestDependency, sniff: { testGlobs: ["src/**"] } }),
    );
    expect(runCheck({ cwd: repo.dir, base, head: "HEAD" }).error?.code).toBe("engine_missing");

    repo.commit("config at head");
    expect(runCheck({ cwd: repo.dir, base, head: "HEAD" })).toMatchObject({
      status: "pass",
      error: null,
      score: { killed: 0, survived: 0, killRate: null },
      tool: { engines: {} },
      census: {
        base: { state: "ok", tests: [] },
        head: {
          state: "ok",
          tests: [{ file: "src/a.ts", name: "x", status: "passed", assertions: 1 }],
        },
      },
    });
  });

  it.skipIf(process.getuid?.() === 0)(
    "turns an unreadable untracked file into a git error verdict",
    () => {
      repo.write("secret.ts", "x\n");
      chmodSync(`${repo.dir}/secret.ts`, 0);
      expect(runCheck({ cwd: repo.dir, base, mutation: false })).toMatchObject({
        status: "error",
        error: { code: "git" },
      });
    },
  );

  it("ignores an unreadable root package.json", () => {
    repo.write("package.json", "{ not json");
    expect(runCheck({ cwd: repo.dir, base, mutation: false }).status).toBe("skipped");
  });

  it("returns a git error verdict for a bad base", () => {
    expect(runCheck({ cwd: repo.dir, base: "nope" })).toMatchObject({
      status: "error",
      base: null,
      head: null,
      error: { code: "git" },
    });
  });
});
