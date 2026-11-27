import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRepo, type Repo } from "./helpers/repo.js";

const script = fileURLToPath(new URL("../../../.github/scripts/ci-paths.sh", import.meta.url));
let repo: Repo;
let base: string;

beforeEach(() => {
  repo = createRepo();
  repo.write("README.md", "readme\n");
  repo.write("src/code.ts", "export const value = 0;\n");
  base = repo.commit("base");
});

afterEach(() => repo.cleanup());

function runFilter(event: string, diffBase: string, head: string): string {
  const output = join(repo.dir, ".git", "ci-output");
  writeFileSync(output, "");
  execFileSync("bash", [script], {
    cwd: repo.dir,
    env: {
      ...process.env,
      DIFF_BASE: diffBase,
      GITHUB_EVENT_NAME: event,
      GITHUB_OUTPUT: output,
      GITHUB_SHA: head,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return readFileSync(output, "utf8").trim();
}

describe("CI path filter", () => {
  it("skips only root README and docs changes", () => {
    repo.write("README.md", "updated\n");
    repo.write("docs/guide.md", "guide\n");
    const head = repo.commit("docs");
    expect(runFilter("push", base, head)).toBe("run=false");
  });

  it("runs for code mixed with documentation", () => {
    repo.write("README.md", "updated\n");
    repo.write("src/code.ts", "export const value = 1;\n");
    const head = repo.commit("mixed");
    expect(runFilter("push", base, head)).toBe("run=true");
  });

  it("runs for a fixture README", () => {
    repo.write("fixtures/README.md", "fixture\n");
    const head = repo.commit("fixture");
    expect(runFilter("push", base, head)).toBe("run=true");
  });

  it("runs when code is renamed into docs", () => {
    repo.remove("src/code.ts");
    repo.write("docs/code.ts", "export const value = 0;\n");
    const head = repo.commit("rename");
    expect(runFilter("push", base, head)).toBe("run=true");
  });

  it("runs when README becomes a directory", () => {
    repo.remove("README.md");
    repo.write("README.md/logic.js", "export const value = 1;\n");
    const head = repo.commit("directory");
    expect(runFilter("push", base, head)).toBe("run=true");
  });

  it("handles filenames containing newlines and fails open on missing or empty diffs", () => {
    repo.write("src/odd\nname.md", "not documentation\n");
    const head = repo.commit("unusual name");
    expect(runFilter("push", base, head)).toBe("run=true");
    expect(runFilter("push", head, head)).toBe("run=true");
    expect(runFilter("push", "", head)).toBe("run=true");
    expect(runFilter("push", "0".repeat(40), head)).toBe("run=true");
    expect(runFilter("pull_request", base, head)).toBe("run=true");
  });

  it("uses the actual PR merge parent instead of a stale event base", () => {
    repo.git("checkout", "-qb", "topic");
    repo.write("README.md", "updated\n");
    repo.write("src/code.ts", "export const value = 1;\n");
    repo.commit("topic");
    repo.git("checkout", "-q", "main");
    repo.write("src/code.ts", "export const value = 1;\n");
    const staleBase = repo.commit("same change");
    repo.write("src/code.ts", "export const value = 0;\n");
    repo.commit("revert");
    repo.git("merge", "--no-ff", "-qm", "merge topic", "topic");
    const merge = repo.git("rev-parse", "HEAD").trim();
    expect(repo.git("diff", "--name-only", staleBase, merge).trim()).toBe("README.md");
    expect(runFilter("pull_request", staleBase, merge)).toBe("run=true");
  });

  it("ignores unrelated base changes when the PR only changes docs", () => {
    repo.git("checkout", "-qb", "topic");
    repo.write("docs/guide.md", "guide\n");
    repo.commit("topic");
    repo.git("checkout", "-q", "main");
    repo.write("src/code.ts", "export const value = 1;\n");
    repo.commit("new base");
    repo.git("merge", "--no-ff", "-qm", "merge topic", "topic");
    const merge = repo.git("rev-parse", "HEAD").trim();
    expect(runFilter("pull_request", base, merge)).toBe("run=false");
  });
});
