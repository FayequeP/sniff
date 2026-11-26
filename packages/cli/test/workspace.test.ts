import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { withWorkspace } from "../src/workspace.js";
import { cannedReport, installFakeStryker } from "./helpers/fake-stryker.js";
import { createRepo, type Repo } from "./helpers/repo.js";

let repo: Repo;
let base: string;

beforeEach(() => {
  repo = createRepo();
  repo.write(".gitignore", "node_modules\n");
  repo.write("pkg/src/f.ts", "export const f = 1;\n");
  base = repo.commit("base");
});

afterEach(() => repo.cleanup());

const root = () => realpathSync(repo.dir);
const worktrees = () => repo.git("worktree", "list", "--porcelain").match(/^worktree /gm)?.length;

describe("withWorkspace", () => {
  it("uses the live tree when no head is given", () => {
    expect(withWorkspace(root(), join(repo.dir, "pkg"), undefined, (at) => at)).toEqual({
      root: root(),
      cwd: join(root(), "pkg"),
    });
  });

  it("runs on a detached checkout of the head with the live node_modules linked", () => {
    repo.write("pkg/src/f.ts", "export const f = 2;\n");
    const head = repo.commit("head");
    repo.write("pkg/src/f.ts", "export const f = 3;\n");
    repo.write("node_modules/a/index.js", "");
    repo.write("pkg/node_modules/b/index.js", "");
    let seen = "";
    withWorkspace(root(), join(repo.dir, "pkg"), head, (at) => {
      seen = at.root;
      expect(at.cwd).toBe(join(at.root, "pkg"));
      expect(readFileSync(join(at.cwd, "src/f.ts"), "utf8")).toBe("export const f = 2;\n");
      expect(lstatSync(join(at.root, "node_modules")).isSymbolicLink()).toBe(true);
      expect(existsSync(join(at.cwd, "node_modules/b/index.js"))).toBe(true);
      expect(worktrees()).toBe(2);
    });
    expect(existsSync(seen)).toBe(false);
    expect(worktrees()).toBe(1);
    expect(repo.git("status", "--porcelain")).toBe(" M pkg/src/f.ts\n");
  });

  it("removes the checkout when the callback throws", () => {
    expect(() =>
      withWorkspace(root(), repo.dir, base, () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(worktrees()).toBe(1);
  });
});

describe("a fixed-ref verdict", () => {
  const SOURCE = "export const f = (a: number) => a > 1;\n";

  beforeEach(() => {
    repo.write("package.json", "{}");
    repo.write("stryker.config.json", "{}");
    repo.write(
      "canned.json",
      cannedReport("src/f.ts", SOURCE, [
        {
          id: "1",
          mutatorName: "EqualityOperator",
          replacement: "a >= 1",
          status: "$STATUS",
          coveredBy: ["0"],
          testsCompleted: 1,
          location: { start: { line: 1, column: 33 }, end: { line: 1, column: 38 } },
        },
      ]),
    );
    base = repo.commit("base");
    installFakeStryker(repo.dir);
    repo.write("src/f.ts", SOURCE);
    repo.write("src/f.test.ts", "weak\n");
    repo.commit("head");
  });

  it("cannot be flipped by uncommitted TS/JS tests", () => {
    repo.write("src/f.test.ts", "strong\n");
    expect(runCheck({ cwd: repo.dir, base, head: "HEAD" })).toMatchObject({
      status: "fail",
      score: { killed: 0, survived: 1 },
    });
    expect(runCheck({ cwd: repo.dir, base })).toMatchObject({
      status: "pass",
      score: { killed: 1, survived: 0 },
    });
  });

  it.todo("cannot be flipped by uncommitted Python tests (enabled by the mutmut engine, M4)");
});
