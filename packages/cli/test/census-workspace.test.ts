import { existsSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withCensusWorkspace } from "../src/workspace.js";
import { createRepo, type Repo } from "./helpers/repo.js";

let repo: Repo;
let head: string;

beforeEach(() => {
  repo = createRepo();
  repo.write(".gitignore", "node_modules\n");
  repo.write("test/a.test.js", "old\n");
  repo.write("test/delete.test.js", "delete\n");
  head = repo.commit("base");
});

afterEach(() => repo.cleanup());

describe("census snapshot", () => {
  it("overlays staged, unstaged, deleted and untracked files without changing the live tree", () => {
    repo.write("test/a.test.js", "staged\n");
    repo.git("add", "test/a.test.js");
    repo.write("test/a.test.js", "working\n");
    repo.remove("test/delete.test.js");
    repo.write("test/new file.test.js", "new\n");
    const status = repo.git("status", "--porcelain");
    let path = "";
    withCensusWorkspace(realpathSync(repo.dir), repo.dir, head, true, (at) => {
      path = at.root;
      expect(readFileSync(join(at.root, "test/a.test.js"), "utf8")).toBe("working\n");
      expect(readFileSync(join(at.root, "test/new file.test.js"), "utf8")).toBe("new\n");
      expect(existsSync(join(at.root, "test/delete.test.js"))).toBe(false);
    });
    expect(existsSync(path)).toBe(false);
    expect(repo.git("status", "--porcelain")).toBe(status);
    expect(repo.git("show", ":test/a.test.js")).toBe("staged\n");
  });

  it("keeps the explicit head independent of uncommitted edits", () => {
    repo.write("test/a.test.js", "dirty\n");
    withCensusWorkspace(realpathSync(repo.dir), repo.dir, head, false, (at) => {
      expect(readFileSync(join(at.root, "test/a.test.js"), "utf8")).toBe("old\n");
    });
  });

  it("preserves an untracked symlink as a symlink in the snapshot", () => {
    symlinkSync("a.test.js", join(repo.dir, "test/link.test.js"));
    withCensusWorkspace(realpathSync(repo.dir), repo.dir, head, true, (at) => {
      expect(readFileSync(join(at.root, "test/link.test.js"), "utf8")).toBe("old\n");
    });
  });

  it("preserves npm-style external directories and Yarn-style external links", () => {
    repo.write("node_modules/npm-external/index.js", "npm external\n");
    repo.write(
      ".yarn/unplugged/yarn-external/node_modules/yarn-external/index.js",
      "yarn external\n",
    );
    const target = "../.yarn/unplugged/yarn-external/node_modules/yarn-external";
    symlinkSync(target, join(repo.dir, "node_modules/yarn-external"));

    withCensusWorkspace(realpathSync(repo.dir), repo.dir, head, false, (at) => {
      expect(readFileSync(join(at.root, "node_modules/npm-external/index.js"), "utf8")).toBe(
        "npm external\n",
      );
      expect(readFileSync(join(at.root, "node_modules/yarn-external/index.js"), "utf8")).toBe(
        "yarn external\n",
      );
    });
  });

  it("checks workspace dependencies in directories whose names begin with two dots", () => {
    repo.write(
      "..apps/app/package.json",
      JSON.stringify({ dependencies: { local: "workspace:*" } }),
    );
    repo.write("packages/local/package.json", JSON.stringify({ name: "local", version: "1.0.0" }));
    const version = repo.commit("workspace");
    repo.write("node_modules/local/index.js", "live copy\n");
    expect(() =>
      withCensusWorkspace(realpathSync(repo.dir), repo.dir, version, false, () => {}),
    ).toThrow("Cannot isolate pnpm injected workspace dependencies");
  });
});
