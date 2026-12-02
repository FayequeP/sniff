import { spawnSync } from "node:child_process";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

  it("does not remove an entry that replaces the owned mutants directory", () => {
    repo = createRepo();
    repo.write("app/m.py", "def f(x):\n    return x * 2\n");
    repo.write("mutants/keep.txt", "original\n");
    repo.write("replacement/keep.txt", "replacement\n");
    bin = mkdtempSync(join(tmpdir(), "sniff-python-"));
    const python = join(bin, "python");
    writeFileSync(
      python,
      `#!/bin/sh
if [ "$1" = "-I" ]; then exec python3 "$@"; fi
case "$2" in
  *importlib.metadata*) echo 3.8.1 ;;
  *walk_mutatable_files*) echo '["app/m.py"]' ;;
  *) rm -rf mutants; ln -s replacement mutants; exit 1 ;;
esac
`,
    );
    chmodSync(python, 0o755);
    const result = runMutmut({ root: repo.dir, projectDir: repo.dir, files, python });
    expect(result.error).toMatchObject({
      code: "engine_failed",
      message: expect.stringContaining("mutants/ changed during the run"),
    });
    expect(lstatSync(join(repo.dir, "mutants")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(repo.dir, "mutants"))).toBe("replacement");
    expect(readFileSync(join(repo.dir, "replacement/keep.txt"), "utf8")).toBe("replacement\n");
    expect(readFileSync(join(repo.dir, "mutants.sniff-bak/keep.txt"), "utf8")).toBe("original\n");
  });

  it("reports a failed mutmut run before inspecting incomplete results", () => {
    repo = createRepo();
    repo.write("app/m.py", "def f():\n    return 1\n");
    repo.write("mutants/keep.txt", "original\n");
    bin = mkdtempSync(join(tmpdir(), "sniff-python-"));
    const python = join(bin, "python");
    writeFileSync(
      python,
      `#!/bin/sh
if [ "$1" = "-I" ]; then exec python3 "$@"; fi
case "$2" in
  *importlib.metadata*) echo 3.8.1 ;;
  *walk_mutatable_files*) echo '["app/m.py"]' ;;
  *) mkdir -p mutants/app
     cat > mutants/app/m.py <<'MUTANT'
def x_f__mutmut_orig():
    return 1
def x_f__mutmut_1():
    return 2
MUTANT
     echo '{"exit_code_by_key":{}}' > mutants/app/m.py.meta
     echo 'synthetic baseline failed' >&2
     exit 1 ;;
esac
`,
    );
    chmodSync(python, 0o755);
    const result = runMutmut({ root: repo.dir, projectDir: repo.dir, files, python });
    expect(result.error).toMatchObject({
      code: "engine_failed",
      message: expect.stringContaining("mutmut run exited with 1:\nsynthetic baseline failed"),
    });
    expect(result.skipped).toEqual([]);
    expect(readFileSync(join(repo.dir, "mutants/keep.txt"), "utf8")).toBe("original\n");
  });

  it.each([
    { name: "success without metadata", secondFile: false, code: undefined, noMatch: false },
    {
      name: "a no-match response without metadata",
      secondFile: false,
      code: undefined,
      noMatch: true,
    },
    { name: "metadata for only one of two files", secondFile: true, code: 1, noMatch: false },
    { name: "a matched mutant without a result", secondFile: false, code: null, noMatch: false },
  ])("fails closed on $name", ({ secondFile, code, noMatch }) => {
    repo = createRepo();
    repo.write("app/m.py", "def f():\n    return 1\n");
    repo.write("mutants/keep.txt", "original\n");
    if (secondFile) repo.write("app/other.py", "def g():\n    return 2\n");
    const paths = secondFile ? ["app/m.py", "app/other.py"] : ["app/m.py"];
    bin = mkdtempSync(join(tmpdir(), "sniff-python-"));
    const python = join(bin, "python");
    const writeMetadata =
      code === undefined
        ? ""
        : `mkdir -p mutants/app
cat > mutants/app/m.py <<'MUTANT'
def x_f__mutmut_orig():
    return 1
def x_f__mutmut_1():
    return 2
MUTANT
echo '${JSON.stringify({ exit_code_by_key: { "app.m.x_f__mutmut_1": code } })}' > mutants/app/m.py.meta`;
    writeFileSync(
      python,
      `#!/bin/sh
if [ "$1" = "-I" ]; then exec python3 "$@"; fi
case "$2" in
  *importlib.metadata*) echo 3.8.1 ;;
  *walk_mutatable_files*) echo '${JSON.stringify(paths)}' ;;
  *) ${writeMetadata}
     ${noMatch ? "echo 'Filtered for specific mutants, but nothing matches' >&2; exit 1" : "exit 0"} ;;
esac
`,
    );
    chmodSync(python, 0o755);
    const result = runMutmut({
      root: repo.dir,
      projectDir: repo.dir,
      files: paths.map((path) => ({ path, status: "M", ranges: [{ start: 1, end: 2 }] })),
      python,
    });
    expect(result.error?.code).toBe("engine_failed");
    expect(result.error?.message).toContain(code === null ? "selected mutant" : "selected file");
    expect(result.skipped).toEqual([]);
    expect(result.counts).toEqual({ killed: 0, survived: 0, noCoverage: 0, excluded: 0 });
    expect(readFileSync(join(repo.dir, "mutants/keep.txt"), "utf8")).toBe("original\n");
    expect(
      lstatSync(join(repo.dir, "mutants.sniff-bak"), { throwIfNoEntry: false }),
    ).toBeUndefined();
  });

  it("keeps mapped mutants when another mutant has an ambiguous location", () => {
    repo = createRepo();
    repo.write("app/m.py", "def f():\n    yield 1\n    yield 1\n");
    bin = mkdtempSync(join(tmpdir(), "sniff-python-"));
    const python = join(bin, "python");
    const mapped = JSON.stringify({
      meta_files: 1,
      matched: 2,
      mutants: [
        {
          key: "app.m.x_f__mutmut_1",
          file: "app/m.py",
          function: "f",
          status: "survived",
          tests: [],
          error: "ambiguous_mutation",
        },
        {
          key: "app.m.x_f__mutmut_2",
          file: "app/m.py",
          function: "f",
          status: "survived",
          tests: [],
          line: 3,
          end_line: 3,
          original: "yield 1",
          replacement: "yield 2",
        },
      ],
    });
    writeFileSync(
      python,
      `#!/bin/sh
if [ "$1" = "-I" ]; then
  if [ "$3" = "map" ]; then echo '${mapped}'; exit 0; fi
  exec python3 "$@"
fi
case "$2" in
  *importlib.metadata*) echo 3.8.1 ;;
  *walk_mutatable_files*) echo '["app/m.py"]' ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(python, 0o755);
    const result = runMutmut({
      root: repo.dir,
      projectDir: repo.dir,
      files: [{ path: "app/m.py", status: "M", ranges: [{ start: 1, end: 3 }] }],
      python,
    });
    expect(result.error).toBeNull();
    expect(result.counts.survived).toBe(1);
    expect(result.mutants).toMatchObject([{ file: "app/m.py", line: 3 }]);
    expect(result.skipped).toEqual([
      { file: "app/m.py", lines: [1, 2, 3], reason: "ambiguous_mutation" },
    ]);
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

  it("warns when deleting a duplicated line has no unique source position", () => {
    const dir = mkdtempSync(join(tmpdir(), "sniff-map-"));
    try {
      mkdirSync(join(dir, "mutants", "app"), { recursive: true });
      mkdirSync(join(dir, "app"));
      writeFileSync(join(dir, "app", "m.py"), "def f():\n    yield 1\n    yield 1\n");
      writeFileSync(
        join(dir, "mutants", "app", "m.py"),
        [
          "def x_f__mutmut_orig():",
          "    yield 1",
          "    yield 1",
          "def x_f__mutmut_1():",
          "    yield 1",
          "def x_f__mutmut_2():",
          "    yield 1",
          "    yield 2",
          "",
        ].join("\n"),
      );
      writeFileSync(
        join(dir, "mutants", "app", "m.py.meta"),
        JSON.stringify({
          exit_code_by_key: { "app.m.x_f__mutmut_1": 0, "app.m.x_f__mutmut_2": 0 },
        }),
      );
      const run = spawnSync("python3", ["-I", helper, "map", dir], {
        encoding: "utf8",
        input: JSON.stringify({
          files: ["app/m.py"],
          modules: { "app/m.py": "app.m" },
          globs: ["app.m.x_f__mutmut_*"],
        }),
      });
      expect(run.stderr).toBe("");
      expect(JSON.parse(run.stdout).mutants).toMatchObject([
        { key: "app.m.x_f__mutmut_1", error: "ambiguous_mutation" },
        { key: "app.m.x_f__mutmut_2", line: 3, end_line: 3 },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checks selected generated methods against their exact result keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "sniff-map-"));
    try {
      mkdirSync(join(dir, "mutants", "app"), { recursive: true });
      mkdirSync(join(dir, "app"));
      writeFileSync(
        join(dir, "app", "m.py"),
        "class Cart:\n    def charge(self):\n        return 1\n",
      );
      writeFileSync(
        join(dir, "mutants", "app", "m.py"),
        [
          "class Cart:",
          "    def xǁCartǁcharge__mutmut_orig(self):",
          "        return 1",
          "    def xǁCartǁcharge__mutmut_1(self):",
          "        return 2",
          "    def xǁCartǁcharge__mutmut_2(self):",
          "        return 3",
          "def x_other__mutmut_1():",
          "    return 4",
          "",
        ].join("\n"),
      );
      const first = "app.m.xǁCartǁcharge__mutmut_1";
      const second = "app.m.xǁCartǁcharge__mutmut_2";
      const extra = "app.m.xǁCartǁcharge__mutmut_3";
      const request = {
        files: ["app/m.py"],
        modules: { "app/m.py": "app.m" },
        globs: ["app.m.xǁCartǁcharge__mutmut_*"],
      };
      const map = (results: Record<string, number | null>) => {
        writeFileSync(
          join(dir, "mutants", "app", "m.py.meta"),
          JSON.stringify({ exit_code_by_key: results }),
        );
        return spawnSync("python3", ["-I", helper, "map", dir], {
          encoding: "utf8",
          input: JSON.stringify(request),
        });
      };

      const complete = map({ [first]: 0, [second]: 1 });
      expect(complete.status, complete.stderr).toBe(0);
      expect(JSON.parse(complete.stdout)).toMatchObject({
        matched: 2,
        mutants: [
          { key: first, status: "survived" },
          { key: second, status: "killed" },
        ],
      });
      const incompleteResults: Record<string, number | null>[] = [
        {},
        { [first]: 0 },
        { [first]: 0, [second]: null },
        { [first]: 0, [extra]: 1 },
      ];
      for (const results of incompleteResults) {
        const incomplete = map(results);
        expect(incomplete.status).not.toBe(0);
        expect(incomplete.stderr).toContain("selected mutant");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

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
        input: JSON.stringify({
          files: ["app/g.py"],
          modules: { "app/g.py": "app.g" },
          globs: ["app.g.x_first__mutmut_*"],
        }),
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
