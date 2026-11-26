import { chmodSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

let repo: Repo;
let base: string;

beforeEach(() => {
  repo = createRepo();
  repo.write("src/a.ts", "export const a = 1;\n");
  base = repo.commit("base");
});

afterEach(() => repo.cleanup());

describe("runCheck", () => {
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
    repo.write("src/a.test.ts", "it('x', () => { expect(1).toBe(1); });\n");
    repo.write("README.md", "hi\n");
    expect(runCheck({ cwd: repo.dir, base }).status).toBe("skipped");
  });

  it("keeps a config-only change out of mutation scope", () => {
    repo.write("vitest.config.ts", "export default {};\n");
    repo.write("stryker.config.mjs", "export default {};\n");
    expect(runCheck({ cwd: repo.dir, base }).status).toBe("skipped");
  });

  it("honours sniff.testGlobs from the root package.json", () => {
    repo.write("package.json", JSON.stringify({ sniff: { testGlobs: ["src/**"] } }));
    repo.write("src/a.ts", "export const a = 2;\n");
    expect(runCheck({ cwd: repo.dir, base }).status).toBe("skipped");
  });

  it("reads sniff.testGlobs from the head commit when --head is explicit", () => {
    repo.write("src/a.ts", "export const a = 2;\n");
    repo.commit("head");
    repo.write("package.json", JSON.stringify({ sniff: { testGlobs: ["src/**"] } }));
    expect(runCheck({ cwd: repo.dir, base, head: "HEAD" }).error?.code).toBe("engine_missing");

    repo.commit("config at head");
    expect(runCheck({ cwd: repo.dir, base, head: "HEAD" }).status).toBe("skipped");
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
