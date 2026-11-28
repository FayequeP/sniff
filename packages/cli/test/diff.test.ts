import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  computeDiff,
  GitError,
  parseNameStatus,
  parseNumstatBinaries,
  parsePatch,
} from "../src/diff.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const lines = (n: number, prefix = "line") =>
  Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}\n`).join("");

let repo: Repo;
let base: string;

beforeEach(() => {
  repo = createRepo();
  repo.write("src/keep.ts", lines(10));
  repo.write("src/gone.ts", lines(3));
  repo.write("src/old-name.ts", lines(20));
  base = repo.commit("base");
});

afterEach(() => repo.cleanup());

const diffHead = () => computeDiff({ cwd: repo.dir, base, head: "HEAD" });
const byPath = <T extends { path: string }>(files: T[], path: string) =>
  files.find((f) => f.path === path);

describe("computeDiff", () => {
  it("reports added, modified, deleted and renamed files with head-line ranges", () => {
    repo.write(
      "src/keep.ts",
      lines(10).replace("line 3\n", "changed 3\n").replace("line 7\n", "x\ny\n"),
    );
    repo.remove("src/gone.ts");
    repo.git("mv", "src/old-name.ts", "src/new-name.ts");
    repo.write("src/new-name.ts", lines(20).replace("line 20\n", "line twenty\n"));
    repo.write("src/added.ts", lines(4, "fresh"));
    repo.commit("head");

    const { files } = diffHead();
    expect(files).toEqual([
      { path: "src/added.ts", status: "A", ranges: [{ start: 1, end: 4 }] },
      { path: "src/gone.ts", status: "D", ranges: [] },
      {
        path: "src/keep.ts",
        status: "M",
        ranges: [
          { start: 3, end: 3 },
          { start: 7, end: 8 },
        ],
      },
      {
        path: "src/new-name.ts",
        oldPath: "src/old-name.ts",
        status: "R",
        ranges: [{ start: 20, end: 20 }],
      },
    ]);
  });

  it("marks a pure-deletion hunk as touched with no head lines", () => {
    repo.write("src/keep.ts", lines(10).replace("line 4\nline 5\n", ""));
    repo.commit("head");
    expect(byPath(diffHead().files, "src/keep.ts")).toEqual({
      path: "src/keep.ts",
      status: "M",
      ranges: [],
    });
  });

  it("includes uncommitted and untracked files when diffing the working tree", () => {
    repo.write("src/keep.ts", lines(10).replace("line 10\n", "line ten\n"));
    repo.write("src/untracked.py", "a = 1\nb = 2");
    repo.write("src/empty.ts", "");
    repo.write(".gitignore", "ignored.ts\n");
    repo.write("ignored.ts", "x\n");

    const { files, head } = computeDiff({ cwd: repo.dir, base });
    expect(head).toBe(base);
    expect(byPath(files, "src/keep.ts")?.ranges).toEqual([{ start: 10, end: 10 }]);
    expect(byPath(files, "src/untracked.py")).toEqual({
      path: "src/untracked.py",
      status: "A",
      ranges: [{ start: 1, end: 2 }],
    });
    expect(byPath(files, "src/empty.ts")).toEqual({
      path: "src/empty.ts",
      status: "A",
      ranges: [],
    });
    expect(byPath(files, "ignored.ts")).toBeUndefined();
    expect(byPath(files, ".gitignore")?.status).toBe("A");
  });

  it("handles CRLF line endings", () => {
    repo.write("src/crlf.ts", "a\r\nb\r\nc\r\n");
    base = repo.commit("crlf base");
    repo.write("src/crlf.ts", "a\r\nB\r\nc\r\nd\r\n");
    repo.commit("head");
    expect(byPath(diffHead().files, "src/crlf.ts")?.ranges).toEqual([
      { start: 2, end: 2 },
      { start: 4, end: 4 },
    ]);
  });

  it("handles paths with spaces, quotes and non-ASCII characters", () => {
    repo.write("src/my file.ts", lines(2));
    repo.write('src/quote"d.ts', lines(1));
    repo.write("src/café.py", lines(1));
    repo.write("src/tab\there.ts", lines(1));
    repo.commit("head");
    const files = diffHead().files.map((f) => [f.path, f.ranges]);
    expect(files).toEqual([
      ["src/café.py", [{ start: 1, end: 1 }]],
      ["src/my file.ts", [{ start: 1, end: 2 }]],
      ['src/quote"d.ts', [{ start: 1, end: 1 }]],
      ["src/tab\there.ts", [{ start: 1, end: 1 }]],
    ]);
  });

  it("ignores binary files, tracked and untracked", () => {
    repo.write("logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
    repo.write("src/weird.ts", Buffer.from([0x61, 0, 0x62]));
    repo.commit("head");
    repo.write("untracked.bin", Buffer.from([0, 0, 0]));
    expect(computeDiff({ cwd: repo.dir, base }).files).toEqual([]);
  });

  it("diffs against the merge-base, not the tip of a diverged base", () => {
    repo.git("checkout", "-q", "-b", "feature");
    repo.write("src/feature.ts", lines(2));
    repo.commit("feature work");
    repo.git("checkout", "-q", "main");
    repo.write("src/keep.ts", lines(12));
    repo.write("src/main-only.ts", lines(5));
    const mainTip = repo.commit("main moves on");
    repo.git("checkout", "-q", "feature");

    const diff = computeDiff({ cwd: repo.dir, base: mainTip, head: "HEAD" });
    expect(diff.base).toBe(base);
    expect(diff.files.map((f) => f.path)).toEqual(["src/feature.ts"]);
  });

  it("keeps separate one-line ranges even when diff.interHunkContext is set", () => {
    repo.git("config", "diff.interHunkContext", "10");
    repo.write("src/keep.ts", lines(10).replace("line 1\n", "one\n").replace("line 5\n", "five\n"));
    repo.commit("head");
    expect(byPath(diffHead().files, "src/keep.ts")?.ranges).toEqual([
      { start: 1, end: 1 },
      { start: 5, end: 5 },
    ]);
  });

  it("keeps ranges for a quoted path that contains an emoji", () => {
    repo.write('src/"🐶".ts', lines(1));
    repo.commit("head");
    expect(diffHead().files).toEqual([
      { path: 'src/"🐶".ts', status: "A", ranges: [{ start: 1, end: 1 }] },
    ]);
  });

  it("ignores a binary file whose name contains a tab", () => {
    repo.write("counts\tfile.py", Buffer.from([0, 1, 2]));
    repo.commit("head");
    expect(diffHead().files).toEqual([]);
  });

  it("returns repo-root-relative paths when run from a subdirectory", () => {
    repo.write("src/keep.ts", lines(11));
    repo.commit("head");
    const diff = computeDiff({ cwd: `${repo.dir}/src`, base, head: "HEAD" });
    expect(diff.files.map((f) => f.path)).toEqual(["src/keep.ts"]);
  });

  it("throws GitError for an unknown base", () => {
    expect(() => computeDiff({ cwd: repo.dir, base: "no-such-ref" })).toThrow(GitError);
  });

  it("rejects an unknown, option-like, or range head", () => {
    for (const head of ["no-such-ref", "--version", "HEAD...main"]) {
      expect(() => computeDiff({ cwd: repo.dir, base, head })).toThrow(GitError);
    }
  });
});

describe("parsePatch", () => {
  it("does not mistake added content that starts with '++' for a file header", () => {
    const patch = [
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,0 +2,2 @@",
      "+++ b/evil.ts",
      "+@@ -1 +99,5 @@",
      "\\ No newline at end of file",
      "@@ -9 +10 @@",
      "-old",
      "+new",
      "",
    ].join("\n");
    expect([...parsePatch(patch)]).toEqual([
      [
        "a.ts",
        [
          { start: 2, end: 3 },
          { start: 10, end: 10 },
        ],
      ],
    ]);
  });
});

describe("parseNumstatBinaries", () => {
  it("keeps tabs inside path names and handles renames", () => {
    const out = [
      "-\t-\tcounts\tfile.py",
      "1\t0\ttext.ts",
      "-\t-\t",
      "old.bin",
      "new\tname.bin",
      "",
    ].join("\0");
    expect([...parseNumstatBinaries(out)]).toEqual(["counts\tfile.py", "new\tname.bin"]);
  });
});

describe("parseNameStatus", () => {
  it("maps rename, copy, type-change and unmerged codes", () => {
    const out = [
      "R087",
      "old.ts",
      "new.ts",
      "C100",
      "a.ts",
      "b.ts",
      "T",
      "link.ts",
      "U",
      "c.ts",
      "",
    ].join("\0");
    expect(parseNameStatus(out)).toEqual([
      { path: "new.ts", oldPath: "old.ts", status: "R" },
      { path: "b.ts", status: "A" },
      { path: "link.ts", status: "M" },
      { path: "c.ts", status: "M" },
    ]);
  });
});
