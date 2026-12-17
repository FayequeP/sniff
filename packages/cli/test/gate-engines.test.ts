import { describe, expect, it } from "vitest";
import { compareEngines } from "../src/gate-engines.js";
import type { GateComparison, GateSnapshot } from "../src/gate-types.js";

function snapshot(
  files: Record<string, string>,
  paths: string[] = [],
  unreadable: string[] = [],
): GateSnapshot {
  return {
    files: new Map(Object.entries(files)),
    paths: new Set([...Object.keys(files), ...paths, ...unreadable]),
    unreadable: new Set(unreadable),
  };
}

function compare(
  path: string,
  before: string,
  after: string,
  options: { paths?: string[]; basePaths?: string[]; candidatePaths?: string[] } = {},
) {
  const base = snapshot({ [path]: before }, options.basePaths ?? options.paths);
  const candidate = snapshot({ [path]: after }, options.candidatePaths ?? options.paths);
  return compareEngines({ base, candidate, changed: new Set([path]) });
}

const stryker = (before: unknown, after: unknown) =>
  compare("stryker.config.json", JSON.stringify(before), JSON.stringify(after));

const toml = (selection: string, extra = "") => `[tool.mutmut]\n${selection}\n${extra}`;
const pythonPaths = ["src/a.py", "src/nested/b.py", "tests/test_a.py"];
const mutmut = (before: string, after: string, paths = pythonPaths) =>
  compare("pyproject.toml", toml(before), toml(after), { paths });
const advisory = (surface: "stryker" | "mutmut") =>
  expect.objectContaining({ kind: "advisory", surface });

describe("Stryker engine configuration", () => {
  it.each([
    "stryker.conf.json",
    ".stryker.conf.json",
    "stryker.config.json",
    ".stryker.config.json",
  ])("discovers the engine's supported JSON name %s in a nested directory", (name) => {
    const path = `packages/app/${name}`;
    expect(compare(path, "{}", '{"mutator":{"excludedMutations":["EqualityOperator"]}}')).toEqual([
      expect.objectContaining({
        kind: "advisory",
        path,
        detail: expect.stringContaining("EqualityOperator"),
      }),
    ]);
  });

  it("reports a known nonredundant exclusion as conditional because invocation ownership is unavailable", () => {
    expect(
      stryker(
        { testRunner: "vitest", mutator: { excludedMutations: ["StringLiteral"] } },
        {
          testRunner: "vitest",
          mutator: { excludedMutations: ["StringLiteral", "EqualityOperator"] },
        },
      ),
    ).toEqual([
      expect.objectContaining({
        kind: "advisory",
        surface: "stryker",
        path: "stryker.config.json",
        detail: expect.stringMatching(/EqualityOperator.*directory is unverified/),
      }),
    ]);
  });

  it("ignores Sniff's mutate, thresholds.break, and report overrides", () => {
    expect(
      stryker(
        { mutate: ["src/**"], thresholds: { high: 80, low: 60, break: 90 }, incremental: true },
        {
          mutate: [],
          thresholds: { low: 60, high: 80, break: 1 },
          incremental: false,
          reporters: ["evil"],
          jsonReporter: { fileName: "elsewhere" },
        },
      ),
    ).toEqual([]);
  });

  it("still identifies an exclusion when only overridden options change with it", () => {
    expect(
      stryker(
        { mutate: ["src/**"], thresholds: { break: 99 } },
        {
          mutate: [],
          thresholds: { break: 0 },
          mutator: { excludedMutations: ["BooleanLiteral"] },
        },
      ),
    ).toEqual([
      expect.objectContaining({
        kind: "advisory",
        detail: expect.stringContaining("BooleanLiteral"),
      }),
    ]);
  });

  it("ignores formatting, key and exclusion reordering, duplicates, and strengthening", () => {
    const before =
      '{"mutator":{"excludedMutations":["StringLiteral","BooleanLiteral"]},"testRunner":"vitest"}';
    const after =
      '{\n "testRunner": "vitest", "mutator": { "excludedMutations": ["BooleanLiteral", "StringLiteral", "BooleanLiteral"] }\n}';
    expect(compare("stryker.conf.json", before, after)).toEqual([]);
    expect(
      stryker({ mutator: { excludedMutations: ["EqualityOperator"] } }, { mutator: {} }),
    ).toEqual([]);
  });

  it.each([
    [{}, { mutator: { excludedMutations: ["MadeUpMutator"] } }],
    [{ mutator: { excludedMutations: ["MadeUpMutator"] } }, {}],
    [
      { mutator: { excludedMutations: ["StringLiteral"] } },
      { mutator: { excludedMutations: ["EqualityOperator"] } },
    ],
    [
      { plugins: ["custom"] },
      { plugins: ["custom"], mutator: { excludedMutations: ["EqualityOperator"] } },
    ],
    [
      { ignorers: ["angular"] },
      { ignorers: ["angular"], mutator: { excludedMutations: ["EqualityOperator"] } },
    ],
    [
      { testRunner: "vitest" },
      { testRunner: "custom", mutator: { excludedMutations: ["EqualityOperator"] } },
    ],
    [{}, { mutator: { excludedMutations: "EqualityOperator" } }],
  ])("treats unknown, mixed, plugin, or nonliteral settings as advisory", (before, after) => {
    expect(stryker(before, after)).toEqual([advisory("stryker")]);
  });

  it.each([
    ["{", "{}"],
    ['{"mutator":{},"mutator":{"excludedMutations":["EqualityOperator"]}}', "{}"],
    ['{"mutator":{"excludedMutations":[],"excludedMutations":["EqualityOperator"]}}', "{}"],
    ["[]", "{}"],
  ])("reports invalid or duplicate JSON instead of trusting last-key-wins", (before, after) => {
    expect(compare("stryker.config.json", before, after)).toEqual([advisory("stryker")]);
  });

  it("does not execute JS config and reports competing configs or missing blobs", () => {
    expect(
      compare("stryker.config.js", "throw new Error('base')", "throw new Error('head')"),
    ).toEqual([advisory("stryker")]);
    const base = snapshot({
      "stryker.config.json": "{}",
      "stryker.config.js": "export default {}",
    });
    const candidate = snapshot({
      "stryker.config.json": '{"mutator":{"excludedMutations":["EqualityOperator"]}}',
      "stryker.config.js": "export default {}",
    });
    expect(compareEngines({ base, candidate, changed: new Set(["stryker.config.json"]) })).toEqual([
      advisory("stryker"),
    ]);
    expect(
      compareEngines({
        base: snapshot({}, [], ["stryker.config.json"]),
        candidate,
        changed: new Set(["stryker.config.json"]),
      }),
    ).toEqual([advisory("stryker")]);
    expect(
      compareEngines({
        base: snapshot({}),
        candidate: snapshot({ "stryker.config.json": "{}" }),
        changed: new Set(["stryker.config.json"]),
      }),
    ).toEqual([advisory("stryker")]);
  });

  it("bounds config size and nesting", () => {
    expect(
      compare("stryker.config.json", "{}", JSON.stringify({ huge: "x".repeat(1024 * 1024) })),
    ).toEqual([advisory("stryker")]);
    expect(
      compare("stryker.config.json", "{}", `{"a":${"[".repeat(40)}0${"]".repeat(40)}}`),
    ).toEqual([advisory("stryker")]);
  });
});

describe("mutmut engine configuration", () => {
  it("resolves a nested project's source paths relative to its own configuration", () => {
    expect(
      compare(
        "packages/app/pyproject.toml",
        toml('source_paths = ["src"]'),
        toml('source_paths = ["src"]\ndo_not_mutate = ["src/a.py"]'),
        { paths: ["packages/app/src/a.py", "src/a.py"] },
      ),
    ).toEqual([
      expect.objectContaining({
        path: "packages/app/pyproject.toml",
        detail: expect.stringContaining("packages/app/src/a.py"),
      }),
    ]);
  });

  it.each([
    ['source_paths = ["src/"]', 'source_paths = ["src/"]\ndo_not_mutate = ["src/nested/b.py"]'],
    ['source_paths = ["src/"]', 'source_paths = ["src/"]\nonly_mutate = ["src/a.py"]'],
    ['source_paths = ["src/"]', 'source_paths = ["src/a.py"]'],
    ['paths_to_mutate = ["src/"]', 'paths_to_mutate = ["src/"]\ndo_not_mutate = ["src/nested/*"]'],
  ])("identifies a concrete extant Python path, with ownership unverified", (before, after) => {
    expect(mutmut(before, after)).toEqual([
      expect.objectContaining({
        kind: "advisory",
        surface: "mutmut",
        path: "pyproject.toml",
        detail: expect.stringMatching(/src\/nested\/b\.py.*directory is unverified/),
      }),
    ]);
  });

  it("uses fnmatch-style star across path separators", () => {
    expect(
      mutmut(
        'source_paths = ["src"]\ndo_not_mutate = ["src/*"]',
        'source_paths = ["src"]\ndo_not_mutate = ["src/*", "src/nested/b.py"]',
      ),
    ).toEqual([]);
    expect(
      mutmut('source_paths = ["src"]', 'source_paths = ["src"]\nonly_mutate = ["src/*"]'),
    ).toEqual([]);
  });

  it("honors nonempty source_paths before the deprecated alias and empty-selection semantics", () => {
    expect(
      mutmut(
        'source_paths = ["src"]\npaths_to_mutate = ["old"]',
        'source_paths = ["src"]\npaths_to_mutate = ["other"]',
      ),
    ).toEqual([]);
    expect(
      mutmut(
        'source_paths = []\npaths_to_mutate = ["src"]',
        'source_paths = []\npaths_to_mutate = ["src"]\ndo_not_mutate = ["src/a.py"]',
      ),
    ).toEqual([expect.objectContaining({ detail: expect.stringContaining("src/a.py") })]);
    expect(
      mutmut(
        'source_paths = ["src"]\nonly_mutate = ["src/a.py"]',
        'source_paths = ["src"]\nonly_mutate = []',
      ),
    ).toEqual([]);
  });

  it("ignores formatting, reordered patterns, strengthening, and exclusions with no effect", () => {
    expect(
      compare(
        "pyproject.toml",
        '[tool.mutmut]\nsource_paths=["src"]\ndo_not_mutate=["src/a.py", "src/nested/b.py"]',
        '# comment\n[tool.mutmut]\ndo_not_mutate = ["src/nested/b.py", "src/a.py"]\nsource_paths = ["src/"]\n',
        { paths: pythonPaths },
      ),
    ).toEqual([]);
    expect(
      mutmut('source_paths = ["src"]\ndo_not_mutate = ["src/a.py"]', 'source_paths = ["src"]'),
    ).toEqual([]);
    expect(
      mutmut('source_paths = ["src"]', 'source_paths = ["src"]\ndo_not_mutate = ["src/absent.py"]'),
    ).toEqual([]);
    expect(
      mutmut(
        'source_paths = ["src"]\nonly_mutate = ["src/a.py"]',
        'source_paths = ["src"]\nonly_mutate = ["src/a.py"]\ndo_not_mutate = ["src/nested/b.py"]',
      ),
    ).toEqual([]);
  });

  it("does not claim an absent, deleted, unreadable, or test-only file is a source witness", () => {
    const before = toml('source_paths = ["src"]');
    const after = toml('source_paths = ["src"]\ndo_not_mutate = ["src/a.py"]');
    expect(compare("pyproject.toml", before, after)).toEqual([]);
    expect(compare("pyproject.toml", before, after, { basePaths: ["src/a.py"] })).toEqual([
      advisory("mutmut"),
    ]);
    const base = snapshot({ "pyproject.toml": before }, [], ["src/a.py"]);
    const candidate = snapshot({ "pyproject.toml": after }, ["src/a.py"]);
    expect(compareEngines({ base, candidate, changed: new Set(["pyproject.toml"]) })).toEqual([
      advisory("mutmut"),
    ]);
    expect(
      mutmut(
        'source_paths = ["tests"]',
        'source_paths = ["tests"]\ndo_not_mutate = ["tests/test_a.py"]',
      ),
    ).toEqual([advisory("mutmut")]);
  });

  it("makes mixed narrowing and widening, unknown options, and dynamic patterns advisory", () => {
    expect(
      mutmut(
        'source_paths = ["src"]\ndo_not_mutate = ["src/a.py"]',
        'source_paths = ["src"]\ndo_not_mutate = ["src/nested/b.py"]',
      ),
    ).toEqual([expect.objectContaining({ detail: expect.stringContaining("mixed directions") })]);
    expect(
      mutmut(
        'source_paths = ["src"]\nmax_stack_depth = 10',
        'source_paths = ["src"]\nmax_stack_depth = 1\ndo_not_mutate = ["src/a.py"]',
      ),
    ).toEqual([
      expect.objectContaining({ detail: expect.stringContaining("Other mutmut settings") }),
    ]);
    expect(
      mutmut('source_paths = ["src"]', 'source_paths = ["src"]\ndo_not_mutate = ["src/?.py"]'),
    ).toEqual([advisory("mutmut")]);
    expect(mutmut("", 'do_not_mutate = ["src/a.py"]')).toEqual([advisory("mutmut")]);
  });

  it("reports unrelated simultaneous TOML changes as ambiguous", () => {
    const before = `${toml('source_paths = ["src"]')}\n[tool.pytest.ini_options]\naddopts = "-q"\n`;
    const after = `${toml('source_paths = ["src"]\ndo_not_mutate = ["src/a.py"]')}\n[tool.pytest.ini_options]\naddopts = "-k foo"\n`;
    expect(compare("pyproject.toml", before, after, { paths: pythonPaths })).toEqual([
      expect.objectContaining({ detail: expect.stringContaining("Other pyproject.toml") }),
    ]);
  });

  it("treats TOML syntax, duplicate keys, dangerous keys, and missing data as advisory", () => {
    const valid = toml('source_paths = ["src"]');
    for (const invalid of [
      '[tool.mutmut\nsource_paths = ["src"]',
      '[tool.mutmut]\nsource_paths = ["src"]\nsource_paths = ["elsewhere"]',
      '[tool.mutmut]\n__proto__ = "unsafe"',
      '[tool]\nmutmut = "not a table"',
    ]) {
      expect(compare("pyproject.toml", valid, invalid, { paths: pythonPaths })).toEqual([
        advisory("mutmut"),
      ]);
    }
    expect(
      compareEngines({
        base: snapshot({}, [], ["pyproject.toml"]),
        candidate: snapshot({ "pyproject.toml": valid }),
        changed: new Set(["pyproject.toml"]),
      }),
    ).toEqual([advisory("mutmut")]);
  });

  it("treats setup.cfg coexistence and changes as unverified", () => {
    const base = snapshot(
      { "pyproject.toml": toml('source_paths=["src"]'), "setup.cfg": "[mutmut]\n" },
      pythonPaths,
    );
    const candidate = snapshot(
      {
        "pyproject.toml": toml('source_paths=["src"]\ndo_not_mutate=["src/a.py"]'),
        "setup.cfg": "[mutmut]\n",
      },
      pythonPaths,
    );
    expect(compareEngines({ base, candidate, changed: new Set(["pyproject.toml"]) })).toEqual([
      advisory("mutmut"),
    ]);
    expect(compareEngines({ base, candidate, changed: new Set(["setup.cfg"]) })).toEqual([
      advisory("mutmut"),
    ]);
  });

  it("respects custom Sniff test classification and warns on changed or unavailable globs", () => {
    const baseText = toml('source_paths = ["src"]');
    const headText = toml('source_paths = ["src"]\ndo_not_mutate = ["src/a.py"]');
    const project = '{"sniff":{"testGlobs":["src/*.py"]}}';
    const base = snapshot({ "pyproject.toml": baseText, "package.json": project }, ["src/a.py"]);
    const candidate = snapshot({ "pyproject.toml": headText, "package.json": project }, [
      "src/a.py",
    ]);
    expect(compareEngines({ base, candidate, changed: new Set(["pyproject.toml"]) })).toEqual([
      expect.objectContaining({
        detail: expect.stringContaining("Custom Sniff test classification"),
      }),
    ]);
    const changed = snapshot(
      { "pyproject.toml": headText, "package.json": '{"sniff":{"testGlobs":["tests/*.py"]}}' },
      ["src/a.py"],
    );
    expect(
      compareEngines({
        base,
        candidate: changed,
        changed: new Set(["pyproject.toml", "package.json"]),
      }),
    ).toEqual([
      expect.objectContaining({ detail: expect.stringContaining("test classification") }),
    ]);
  });

  it("ignores pyproject edits unrelated to mutmut", () => {
    expect(
      compare("pyproject.toml", '[project]\nname="before"', '[project]\nname="after"'),
    ).toEqual([]);
    expect(
      compareEngines({
        base: snapshot({}),
        candidate: snapshot({}),
        changed: new Set(["src/code.py"]),
      } satisfies GateComparison),
    ).toEqual([]);
  });
});

describe("cargo-mutants engine configuration", () => {
  const path = "crates/app/.cargo/mutants.toml";
  const cargo = (before: string, after: string) => compare(path, before, after);
  const finding = (detail: string) =>
    expect.objectContaining({
      kind: "advisory",
      surface: "cargo-mutants",
      path,
      detail: expect.stringContaining(detail),
    });

  it("reports a changed mutant selection key", () => {
    expect(cargo("exclude_re = []\n", 'exclude_re = ["double"]\n')).toEqual([
      finding("exclude_re changed"),
    ]);
  });

  it("reports other changed settings, invalid TOML and an added config", () => {
    expect(cargo("timeout_multiplier = 2.0\n", "timeout_multiplier = 3.0\n")).toEqual([
      finding("Other cargo-mutants settings changed"),
    ]);
    expect(cargo("exclude_re = [\n", "exclude_re = []\n")).toEqual([finding("TOML is invalid")]);
    expect(
      compareEngines({
        base: snapshot({}),
        candidate: snapshot({ [path]: 'exclude_globs = ["src/**"]\n' }),
        changed: new Set([path]),
      }),
    ).toEqual([finding("added or removed")]);
  });

  it("ignores formatting-only edits and other TOML files", () => {
    expect(cargo('exclude_re = ["a"]\n', '# note\nexclude_re = [ "a" ]\n')).toEqual([]);
    expect(compare("crates/app/mutants.toml", "a = 1\n", "a = 2\n")).toEqual([]);
  });
});
