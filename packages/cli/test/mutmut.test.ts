import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { MUTMUT_INSTALL, mutmutGlob, mutmutModule, runMutmut } from "../src/engines/mutmut.js";
import { createRepo, type Repo } from "./helpers/repo.js";

describe("mutmutModule", () => {
  it.each([
    ["app/pricing.py", "app.pricing"],
    ["src/shop/pricing.py", "shop.pricing"],
    ["src/shop/__init__.py", "shop"],
    ["lib/pkg/m.py", "lib.pkg.m"],
    ["tool.py", "tool"],
  ])("%s -> %s", (path, module) => {
    expect(mutmutModule(path)).toBe(module);
  });
});

describe("mutmutGlob", () => {
  it("builds exact globs for functions and methods", () => {
    expect(mutmutGlob("src/shop/pricing.py", "total", null)).toBe("shop.pricing.x_total__mutmut_*");
    expect(mutmutGlob("src/shop/edge.py", "_private", null)).toBe("shop.edge.x__private__mutmut_*");
    expect(mutmutGlob("src/shop/pricing.py", "__init__", "Cart")).toBe(
      "shop.pricing.xǁCartǁ__init____mutmut_*",
    );
    expect(mutmutGlob("src/shop/__init__.py", "greet", null)).toBe("shop.x_greet__mutmut_*");
  });
});

describe("runMutmut", () => {
  let repo: Repo | undefined;
  let bin: string | undefined;
  afterEach(() => {
    repo?.cleanup();
    if (bin) rmSync(bin, { recursive: true, force: true });
    repo = bin = undefined;
  });

  function fakePython(version: string): string {
    bin = mkdtempSync(join(tmpdir(), "sniff-python-"));
    const path = join(bin, "python");
    writeFileSync(path, `#!/bin/sh\necho ${version}\n`);
    chmodSync(path, 0o755);
    return path;
  }

  const files = [{ path: "app/m.py", status: "M" as const, ranges: [{ start: 1, end: 2 }] }];

  it("reports engine_missing with the install command when mutmut is not installed", () => {
    repo = createRepo();
    const result = runMutmut({
      root: repo.dir,
      projectDir: repo.dir,
      files,
      python: join(repo.dir, "no-such-python"),
    });
    expect(result.error).toEqual({
      code: "engine_missing",
      message: expect.stringContaining(MUTMUT_INSTALL),
    });
  });

  it("rejects an unsupported mutmut version", () => {
    repo = createRepo();
    const result = runMutmut({
      root: repo.dir,
      projectDir: repo.dir,
      files,
      python: fakePython("3.7.2"),
    });
    expect(result.version).toBe("3.7.2");
    expect(result.error?.code).toBe("engine_missing");
    expect(result.error?.message).toMatch(/mutmut 3\.7\.2 is not supported.*3\.8\.x/);
  });
});

describe("sniff_mutmut.py scan", () => {
  const helper = fileURLToPath(new URL("../py/sniff_mutmut.py", import.meta.url));
  const source = [
    "LIMIT = 1", // 1
    "", // 2
    "def plain(x):", // 3
    "    def inner():", // 4
    "        return x + 1", // 5
    "    return inner()", // 6
    "", // 7
    "@lru_cache", // 8
    "def cached(x):", // 9
    "    return x * 2", // 10
    "", // 11
    "class Cart:", // 12
    "    size = 3", // 13
    "    def add(self, n):", // 14
    "        return n + 1", // 15
    "    @staticmethod", // 16
    "    def make():", // 17
    "        return 0", // 18
    "    class Inner:", // 19
    "        def deep(self):", // 20
    "            return 1", // 21
    "", // 22
    "if LIMIT:", // 23
    "    def guarded():", // 24
    "        return 2", // 25
    "# a comment", // 26
  ].join("\n");

  it("lists touched mutable functions and skips the lines mutmut cannot mutate", () => {
    const dir = mkdtempSync(join(tmpdir(), "sniff-scan-"));
    try {
      writeFileSync(join(dir, "m.py"), source);
      const run = spawnSync("python3", ["-I", helper, "scan", dir], {
        encoding: "utf8",
        input: JSON.stringify({ files: [{ path: "m.py", ranges: [{ start: 1, end: 26 }] }] }),
      });
      expect(run.stderr).toBe("");
      expect(JSON.parse(run.stdout)).toEqual({
        functions: [
          { file: "m.py", class: null, name: "plain", lines: [3, 4, 5, 6] },
          { file: "m.py", class: "Cart", name: "add", lines: [14, 15] },
          { file: "m.py", class: "Cart", name: "make", lines: [17, 18] },
        ],
        skipped: [
          { file: "m.py", lines: [1, 8, 12, 13, 16], reason: "outside_function" },
          { file: "m.py", lines: [9, 10, 19, 20, 21, 23, 24, 25], reason: "not_mutable" },
        ],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("sniff_mutmut.py map", () => {
  const helper = fileURLToPath(new URL("../py/sniff_mutmut.py", import.meta.url));
  const minor = Number(
    spawnSync("python3", ["-I", "-c", "import sys; print(sys.version_info[1])"], {
      encoding: "utf8",
    }).stdout,
  );

  it.skipIf(minor < 12)("maps generic functions and reads only the target files' metadata", () => {
    const dir = mkdtempSync(join(tmpdir(), "sniff-map-"));
    try {
      mkdirSync(join(dir, "mutants", "app"), { recursive: true });
      mkdirSync(join(dir, "app"));
      writeFileSync(join(dir, "app", "g.py"), "def first[T](x: T) -> T:\n    return x\n");
      writeFileSync(
        join(dir, "mutants", "app", "g.py"),
        [
          "def x_first__mutmut_orig[T](x: T) -> T:",
          "    return x",
          "def x_first__mutmut_1[T](x: T) -> T:",
          "    return None",
          "",
        ].join("\n"),
      );
      writeFileSync(
        join(dir, "mutants", "app", "g.py.meta"),
        JSON.stringify({ exit_code_by_key: { "app.g.x_first__mutmut_1": 0 } }),
      );
      writeFileSync(join(dir, "mutants", "app", "asset.meta"), "not mutmut json");
      const run = spawnSync("python3", ["-I", helper, "map", dir], {
        encoding: "utf8",
        input: JSON.stringify({ files: ["app/g.py"], globs: ["app.g.x_first__mutmut_*"] }),
      });
      expect(run.stderr).toBe("");
      expect(JSON.parse(run.stdout)).toEqual({
        meta_files: 1,
        matched: 1,
        mutants: [
          {
            key: "app.g.x_first__mutmut_1",
            file: "app/g.py",
            function: "first",
            status: "survived",
            tests: [],
            line: 2,
            end_line: 2,
            original: "return x",
            replacement: "return None",
          },
        ],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
