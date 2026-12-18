import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  attributeTests,
  findRustProject,
  modulePath,
  nextestConfigRefusal,
  parseJunit,
  rustPackageScope,
  toolConfig,
} from "../src/languages/rust/census.js";
import { docTests, rustAdapter } from "../src/languages/rust/index.js";
import type { TestFacts } from "../src/languages/types.js";

const facts = (...names: string[]): TestFacts[] =>
  names.map((name, index) => ({
    name,
    line: index + 1,
    hash: name,
    assertions: 1,
    skips: [],
    params: [],
    patterns: [],
  }));

const suite = (binary: string, kind: string, tests: Record<string, boolean>) => ({
  "package-name": "demo",
  "binary-id": binary,
  "binary-name": binary.includes("::") ? (binary.split("::")[1] ?? binary) : binary,
  kind,
  testcases: Object.fromEntries(
    Object.entries(tests).map(([name, ignored]) => [
      name,
      { ignored, "filter-match": { status: "matches" } },
    ]),
  ),
});

let directory: string | undefined;
afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = undefined;
});

describe("nextest JUnit parsing", () => {
  it("maps passed, failed, flaky and skipped testcases", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="nextest-run" tests="4">
  <testsuite name="demo::api" tests="4">
    <testcase name="adds" classname="demo::api" time="0.001"/>
    <testcase name="fails" classname="demo::api"><failure type="test failure">boom &amp; &lt;bang&gt;</failure></testcase>
    <testcase name="flaky" classname="demo::api"><flakyFailure type="test failure">x</flakyFailure></testcase>
    <testcase name="slow" classname="demo::api"><skipped/></testcase>
    <testcase name="a&amp;b" classname="demo::api"></testcase>
  </testsuite>
</testsuites>`;
    expect(parseJunit(xml)).toEqual(
      new Map([
        ["demo::api\0adds", "passed"],
        ["demo::api\0fails", "failed"],
        ["demo::api\0flaky", "failed"],
        ["demo::api\0slow", "skipped"],
        ["demo::api\0a&b", "passed"],
      ]),
    );
  });

  it("refuses duplicate and nameless testcases", () => {
    expect(
      parseJunit('<testcase name="a" classname="x"/><testcase name="a" classname="x"/>'),
    ).toMatch(/more than once/);
    expect(parseJunit('<testcase classname="x"/>')).toMatch(/no name/);
  });
});

describe("nextest tool configuration", () => {
  it("points the store at Sniff's scratch directory as a TOML string", () => {
    const text = toolConfig('/tmp/sniff/st"ore');
    expect(text.split("\n").slice(0, 2)).toEqual(["[store]", 'dir = "/tmp/sniff/st\\"ore"']);
  });
});

describe("nextest configuration refusals", () => {
  it.each([
    ["[profile.sniff]\nretries = 0\n", /defines a sniff profile/],
    ["[profile.default]\nretries = 2\n", /sets retries/],
    ['[profile.default]\ndefault-filter = "not test(slow)"\n', /sets default-filter/],
    ['[profile.default]\nflaky-result = "pass"\n', /sets flaky-result/],
    ['[profile.default.junit]\npath = "x.xml"\n', /sets junit/],
    ["[[profile.default.overrides]]\nfilter = 'test(x)'\nretries = 3\n", /sets overrides/],
    ['[scripts.setup.db]\ncommand = "x"\n', /defines scripts/],
    ['[store]\ndir = "out"\n', /store directory/],
    ["not = [toml", /cannot be parsed/],
  ])("refuses %s", (text, pattern) => {
    expect(nextestConfigRefusal(text)).toMatch(pattern);
  });

  it("accepts harmless settings", () => {
    expect(nextestConfigRefusal(null)).toBeNull();
    expect(
      nextestConfigRefusal('[profile.default]\nslow-timeout = "60s"\ntest-threads = 2\n'),
    ).toBeNull();
    expect(nextestConfigRefusal("[profile.ci]\nretries = 2\n")).toBeNull();
  });
});

describe("Rust package scope", () => {
  const workspace = (root: string, ...packages: [string, string][]) => ({
    workspace_root: root,
    packages: packages.map(([name, path]) => ({ name, manifest_path: join(root, path) })),
  });
  const virtual = workspace("/repo", ["a", "crates/a/Cargo.toml"], ["b", "crates/b/Cargo.toml"]);
  const rooted = workspace(
    "/repo",
    ["root", "Cargo.toml"],
    ["a", "crates/a/Cargo.toml"],
    ["b", "crates/b/Cargo.toml"],
  );

  it("takes only changed Rust paths, unioned over base and head", () => {
    expect(
      rustPackageScope(
        ["crates/a/tests/a.rs", "crates/a/tests/old.rs", "crates/b/src/lib.rs"],
        virtual,
        "/repo",
      ),
    ).toEqual(new Set(["a", "b"]));
    expect(
      rustPackageScope(["crates/a/tests/x.rs", "crates/b/tests/x.rs"], virtual, "/repo"),
    ).toEqual(new Set(["a", "b"]));
  });

  it("ignores non-Rust paths, so they add no package and never refuse", () => {
    expect(rustPackageScope(["crates/a/tests/a.rs", "test_a.py"], virtual, "/repo")).toEqual(
      new Set(["a"]),
    );
    expect(rustPackageScope(["crates/a/tests/a.rs", "a.test.js"], virtual, "/repo")).toEqual(
      new Set(["a"]),
    );
    expect(rustPackageScope(["Cargo.toml", "Cargo.lock"], virtual, "/repo")).toEqual(new Set());
  });

  it("adds no root package for a non-Rust test beside a member change", () => {
    expect(rustPackageScope(["crates/a/tests/a.rs", "test_a.py"], rooted, "/repo")).toEqual(
      new Set(["a"]),
    );
  });

  it("ignores changed Rust paths outside the workspace root", () => {
    expect(rustPackageScope(["../other/src/lib.rs"], virtual, "/repo")).toEqual(new Set());
    expect(
      rustPackageScope(["crates/a/tests/a.rs", "../other/src/lib.rs"], virtual, "/repo"),
    ).toEqual(new Set(["a"]));
  });

  it("refuses a changed Rust path under the root that no package owns", () => {
    expect(rustPackageScope(["tools/gen.rs"], virtual, "/repo")).toBe(
      "could not map changed Rust files to Cargo packages",
    );
  });

  it.skipIf(process.platform === "win32")(
    "maps changed files through an aliased root and takes the longest package prefix",
    () => {
      const real = mkdtempSync(join(tmpdir(), "sniff-rust-ownership-"));
      const alias = `${real}-link`;
      symlinkSync(real, alias, "dir");
      try {
        mkdirSync(join(real, "crates", "a"), { recursive: true });
        const metadata = workspace(real, ["a", "crates/a/Cargo.toml"], ["root", "Cargo.toml"]);
        expect(rustPackageScope(["crates/a/tests/a.rs"], metadata, alias)).toEqual(new Set(["a"]));
        expect(
          rustPackageScope(["crates/a/tests/missing.rs", "src/lib.rs"], metadata, alias),
        ).toEqual(new Set(["a", "root"]));
        expect(rustPackageScope(["../elsewhere/a.rs"], metadata, alias)).toEqual(new Set());
      } finally {
        rmSync(alias, { force: true });
        rmSync(real, { recursive: true, force: true });
      }
    },
  );
});

describe("Rust test attribution", () => {
  const root = resolve("/repo");
  const at = (path: string) => join(root, path);

  it("derives module paths from the target root", () => {
    expect(modulePath(at("src/lib.rs"), at("src/lib.rs"))).toBe("");
    expect(modulePath(at("src/lib.rs"), at("src/parser/mod.rs"))).toBe("parser");
    expect(modulePath(at("src/lib.rs"), at("src/parser/lexer.rs"))).toBe("parser::lexer");
    expect(modulePath(at("tests/api.rs"), at("tests/common/mod.rs"))).toBe("common");
    expect(modulePath(at("src/lib.rs"), at("tests/api.rs"))).toBeNull();
    expect(modulePath(at("src/lib.rs"), at("src/my-file.rs"))).toBeNull();
  });

  it("attributes unit and integration tests by module path and test name", () => {
    const targets = new Map([
      ["demo\0demo\0lib", at("src/lib.rs")],
      ["demo\0api\0test", at("tests/api.rs")],
    ]);
    const suites = [
      suite("demo", "lib", {
        "parser::tests::lexes": false,
        "parser::tests::slow": true,
        "other::tests::x": false,
      }),
      suite("demo::api", "test", { creates: false, deletes: false }),
    ];
    const outcomes = new Map([
      ["demo\0parser::tests::lexes", "passed" as const],
      ["demo::api\0creates", "passed" as const],
      ["demo::api\0deletes", "failed" as const],
    ]);
    const result = attributeTests(
      ["src/parser.rs", "tests/api.rs"],
      [facts("tests::lexes", "tests::slow"), facts("creates", "deletes")],
      suites,
      targets,
      outcomes,
      root,
    );
    expect(result.problems).toEqual([]);
    expect(
      result.tests.map(
        ({ file, name, identity, status }) => `${file} ${name} ${identity} ${status}`,
      ),
    ).toEqual([
      'src/parser.rs tests::lexes ["demo","parser::tests::lexes"] passed',
      'src/parser.rs tests::slow ["demo","parser::tests::slow"] skipped',
      'tests/api.rs creates ["demo::api","creates"] passed',
      'tests/api.rs deletes ["demo::api","deletes"] failed',
    ]);
  });

  it("attributes each generated row to its test function", () => {
    const result = attributeTests(
      ["tests/api.rs"],
      [facts("kept", "check", "tests::check")],
      [
        suite("demo::api", "test", {
          kept: false,
          "check::one": false,
          "check::two": true,
          "tests::check": false,
          "tests::check::inner": false,
        }),
      ],
      new Map([["demo\0api\0test", at("tests/api.rs")]]),
      new Map([
        ["demo::api\0kept", "passed" as const],
        ["demo::api\0check::one", "failed" as const],
        ["demo::api\0tests::check", "passed" as const],
      ]),
      root,
    );
    expect(result.problems).toEqual([]);
    expect(result.tests.map(({ name, status }) => `${name} ${status}`)).toEqual([
      "kept passed",
      "check::one failed",
      "check::two skipped",
      "tests::check passed",
    ]);
  });

  it("refuses files it cannot scan and tests that run in several binaries", () => {
    const targets = new Map([
      ["demo\0a\0test", at("tests/a.rs")],
      ["demo\0b\0test", at("tests/b.rs")],
    ]);
    const suites = [
      suite("demo::a", "test", { "common::shared": false }),
      suite("demo::b", "test", { "common::shared": false }),
    ];
    const outcomes = new Map([
      ["demo::a\0common::shared", "passed" as const],
      ["demo::b\0common::shared", "passed" as const],
    ]);
    const result = attributeTests(
      ["tests/common/mod.rs", "tests/c.rs"],
      [facts("shared"), "Rust syntax error at line 3"],
      suites,
      targets,
      outcomes,
      root,
    );
    expect(result.problems).toEqual([
      "test shared in tests/common/mod.rs runs in both demo::a and demo::b",
      "tests in tests/c.rs cannot be attributed: Rust syntax error at line 3",
    ]);
  });

  it("lets only functions compiled under test claim rows", () => {
    const disabled = (name: string) => ({ ...facts(name)[0], name, disabled: true }) as TestFacts;
    const result = attributeTests(
      ["tests/api.rs"],
      [[disabled("check"), disabled("check::rows"), ...facts("check::rows::inner")]],
      [suite("demo::api", "test", { "check::rows::inner::case_1": false })],
      new Map([["demo\0api\0test", at("tests/api.rs")]]),
      new Map([["demo::api\0check::rows::inner::case_1", "passed" as const]]),
      root,
    );
    expect(result.problems).toEqual([]);
    expect(result.tests.map(({ name, claimants }) => `${name} ${claimants ?? "-"}`)).toEqual([
      "check::rows::inner::case_1 -",
    ]);
  });

  it("does not let a disabled exact name hide a generated row", () => {
    const result = attributeTests(
      ["tests/api.rs"],
      [
        [
          ...facts("check"),
          { ...facts("check::case_2")[0], name: "check::case_2", disabled: true } as TestFacts,
        ],
      ],
      [suite("demo::api", "test", { "check::case_1": false, "check::case_2": false })],
      new Map([["demo\0api\0test", at("tests/api.rs")]]),
      new Map([
        ["demo::api\0check::case_1", "passed" as const],
        ["demo::api\0check::case_2", "passed" as const],
      ]),
      root,
    );
    expect(result.problems).toEqual([]);
    expect(result.tests.map(({ name }) => name)).toEqual(["check::case_1", "check::case_2"]);
  });

  it("reports a row once and lists every eligible candidate generator", () => {
    for (const order of [
      ["group", "group::rows"],
      ["group::rows", "group"],
    ]) {
      const result = attributeTests(
        ["tests/api.rs"],
        [
          order.map(
            (name) =>
              ({
                ...facts(name)[0],
                name,
                skips: name === "group" ? ["#[cfg(windows)]"] : [],
              }) as TestFacts,
          ),
        ],
        [suite("demo::api", "test", { "group::rows::case_1": false })],
        new Map([["demo\0api\0test", at("tests/api.rs")]]),
        new Map([["demo::api\0group::rows::case_1", "passed" as const]]),
        root,
      );
      expect(result.problems).toEqual([]);
      expect(result.tests.map(({ name, claimants }) => `${name} ${claimants?.join(",")}`)).toEqual([
        "group::rows::case_1 group\0group,group::rows\0group::rows",
      ]);
    }
  });

  it("refuses a listed test without an outcome", () => {
    const result = attributeTests(
      ["tests/api.rs"],
      [facts("creates")],
      [suite("demo::api", "test", { creates: false })],
      new Map([["demo\0api\0test", at("tests/api.rs")]]),
      new Map(),
      root,
    );
    expect(result.problems).toEqual(["nextest did not report demo::api creates"]);
  });
});

describe("Rust census helpers", () => {
  it("finds the Cargo workspace that owns a file", () => {
    directory = mkdtempSync(join(tmpdir(), "sniff-rust-"));
    mkdirSync(join(directory, "crates", "a", "src"), { recursive: true });
    writeFileSync(join(directory, "Cargo.lock"), "");
    expect(findRustProject({ root: directory, cwd: directory }, "crates/a/src/lib.rs")).toEqual({
      cwd: directory,
    });
    rmSync(join(directory, "Cargo.lock"));
    expect(findRustProject({ root: directory, cwd: directory }, "crates/a/src/lib.rs")).toMatch(
      /Cargo\.lock/,
    );
  });

  it("extracts doc-test blocks and warns when they change", () => {
    const source = (body: string) =>
      `/// Adds.\n///\n/// \`\`\`\n/// ${body}\n/// \`\`\`\npub fn add() {}\n`;
    expect(docTests(source("assert_eq!(add(), 1);"))).toBe("```\nassert_eq!(add(), 1);\n```");
    expect(rustAdapter.sourceFindings?.("src/lib.rs", source("a();"), source("a();"))).toEqual([]);
    expect(rustAdapter.sourceFindings?.("src/lib.rs", source("a();"), source("b();"))).toEqual([
      expect.objectContaining({
        rule: "census_unverified",
        severity: "warning",
        file: "src/lib.rs",
      }),
    ]);
    expect(rustAdapter.sourceFindings?.("src/lib.rs", "/// prose", "/// changed prose")).toEqual(
      [],
    );
  });
});
