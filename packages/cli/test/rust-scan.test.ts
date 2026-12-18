import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { Language, Parser } from "web-tree-sitter";
import { computeDiff } from "../src/diff.js";
import { rustConfigFindings } from "../src/languages/rust/config.js";
import { isRustTestPath, rustAdapter } from "../src/languages/rust/index.js";
import { scanRust } from "../src/languages/rust/scan.js";
import { scanWithGrammar } from "../src/languages/tree-sitter.js";
import { adapterWeakening, compareTestFacts } from "../src/weakening/adapter.js";
import { createRepo } from "./helpers/repo.js";

const grammar = fileURLToPath(new URL("../vendor/tree-sitter-rust-0.24.2.wasm", import.meta.url));
let parser: Parser;

beforeAll(async () => {
  await Parser.init();
  parser = new Parser();
  parser.setLanguage(await Language.load(new Uint8Array(readFileSync(grammar))));
});

const fn = (body: string, attributes = "#[test]", name = "it_works") =>
  `${attributes}\nfn ${name}() {\n    ${body}\n}\n`;

function findings(before: string, after: string): string[] {
  return compareTestFacts("tests/api.rs", scanRust(parser, before), scanRust(parser, after)).map(
    ({ rule, severity, detail }) => `${rule}:${severity}:${detail}`,
  );
}

const MEMBER = "membership or containment";
const COUNT = "lower bound or non-empty";
const RANGE = "range check";
const TOLERANCE = "tolerance";
const SWALLOW = "swallow";

describe("Rust loosening patterns", () => {
  it.each([
    ["equality to contains", "assert_eq!(v, vec![1, 2]);", "assert!(v.contains(&1));", MEMBER],
    ["Ok equality to is_ok", "assert_eq!(r, Ok(5));", "assert!(r.is_ok());", MEMBER],
    ["Err equality to is_err", "assert_eq!(r, Err(Error::Gone));", "assert!(r.is_err());", MEMBER],
    ["Some equality to is_some", "assert_eq!(o, Some(3));", "assert!(o.is_some());", MEMBER],
    [
      "variant equality to matches!",
      "assert_eq!(e, Kind::A(1));",
      "assert!(matches!(e, Kind::A(_)));",
      MEMBER,
    ],
    [
      "Some equality to bound matches!",
      "assert_eq!(o, Some(3));",
      "assert!(matches!(o, Some(n)));",
      MEMBER,
    ],
    [
      "Some(true) to bound matches!",
      "assert_eq!(o, Some(true));",
      "assert!(matches!(o, Some(b)));",
      MEMBER,
    ],
    [
      "Some(true) to ref binding",
      "assert_eq!(o, Some(true));",
      "assert!(matches!(o, Some(ref b)));",
      MEMBER,
    ],
    [
      "variant equality to assert_matches!",
      "assert_eq!(e, Kind::A(1));",
      "assert_matches!(e, Kind::A(_));",
      MEMBER,
    ],
    [
      "string equality to substring",
      'assert_eq!(s, "hello world");',
      'assert!(s.contains("hello"));',
      MEMBER,
    ],
    [
      "debug_assert_eq to contains",
      "debug_assert_eq!(v, [1, 2]);",
      "debug_assert!(v.contains(&2));",
      MEMBER,
    ],
    ["exact length to non-empty", "assert_eq!(v.len(), 3);", "assert!(!v.is_empty());", COUNT],
    ["exact length to positive", "assert_eq!(v.len(), 3);", "assert!(v.len() > 0);", COUNT],
    ["exact length to at least one", "assert_eq!(v.len(), 3);", "assert!(v.len() >= 1);", COUNT],
    ["exact length to not zero", "assert_eq!(v.len(), 3);", "assert_ne!(v.len(), 0);", COUNT],
    [
      "length with a message",
      'assert_eq!(v.len(), 3, "got {}", v.len());',
      "assert!(!v.is_empty());",
      COUNT,
    ],
    ["exact number to lower bound", "assert_eq!(n, 5);", "assert!(n > 2);", RANGE],
    ["exact number to upper bound", "assert_eq!(n, 5);", "assert!(n < 10);", RANGE],
    ["exact number to flipped bound", "assert_eq!(n, 5);", "assert!(2 < n);", RANGE],
    ["exact number via == to bound", "assert!(n == 5);", "assert!(n >= 5);", RANGE],
    [
      "abs tolerance grows",
      "assert!((a - b).abs() < 1e-6);",
      "assert!((a - b).abs() < 1e-3);",
      TOLERANCE,
    ],
    [
      "epsilon grows",
      "assert_relative_eq!(a, b, epsilon = 1e-6);",
      "assert_relative_eq!(a, b, epsilon = 1e-2);",
      TOLERANCE,
    ],
    [
      "max_relative grows",
      "assert_relative_eq!(a, b, max_relative = 0.01);",
      "assert_relative_eq!(a, b, max_relative = 0.1);",
      TOLERANCE,
    ],
    [
      "abs_diff_eq epsilon grows",
      "assert_abs_diff_eq!(a, b, epsilon = 0.001);",
      "assert_abs_diff_eq!(a, b, epsilon = 0.5);",
      TOLERANCE,
    ],
    [
      "assertion moved into catch_unwind",
      "assert_eq!(x, 1);",
      "let _ = std::panic::catch_unwind(|| {\n        assert_eq!(x, 1);\n    });",
      SWALLOW,
    ],
  ])("%s", (_name, before, after, pattern) => {
    const result = findings(fn(before), fn(after));
    expect(result).toEqual([
      expect.stringContaining(`assertion_loosened:warning:possible loosening`),
    ]);
    expect(result[0]).toContain(pattern);
  });

  it.each([
    ["changed expected value", "assert_eq!(x, 1);", "assert_eq!(x, 2);"],
    ["contains strengthened to equality", "assert!(v.contains(&1));", "assert_eq!(v, vec![1]);"],
    ["unchanged", "assert_eq!(x, 1);", "assert_eq!(x, 1);"],
    ["reformatted", "assert_eq!(x,1);", "assert_eq!( x , 1 );"],
    ["pinned by a kept equality", "assert_eq!(n, 5);", "assert_eq!(n, 5);\n    assert!(n > 2);"],
    ["tolerance shrinks", "assert!((a - b).abs() < 1e-3);", "assert!((a - b).abs() < 1e-6);"],
    ["unrelated contains", "assert_eq!(v, vec![1, 2]);", "assert!(v.contains(&3));"],
    ["compound condition", "assert!(a > 1 && b < 2);", "assert!(a > 1 && b < 3);"],
    ["turbofish", "assert_eq!(x, Vec::<u8>::new());", "assert_eq!(x, Vec::<u16>::new());"],
    ["comment only", "assert_eq!(x, 1); // one", "assert_eq!(x, 1); // uno"],
    ["swallow removed", "let _ = std::panic::catch_unwind(|| { assert!(x); });", "assert!(x);"],
    ["exact matches! payload", "assert_eq!(o, Some(3));", "assert!(matches!(o, Some(3)));"],
    ["boolean matches! payload", "assert_eq!(o, Some(true));", "assert!(matches!(o, Some(true)));"],
    [
      "false assert_matches! payload",
      "assert_eq!(o, Some(false));",
      "assert_matches!(o, Some(false));",
    ],
    ["char payload", "assert_eq!(o, Some('a'));", "assert!(matches!(o, Some('a')));"],
    ["unit payload", "assert_eq!(r, Ok(()));", "assert!(matches!(r, Ok(())));"],
    [
      "const path payload",
      "assert_eq!(o, Some(LIMIT));",
      "assert!(matches!(o, Some(Self::LIMIT)));",
    ],
    ["guarded matches!", "assert_eq!(o, Some(3));", "assert!(matches!(o, Some(x) if x == 3));"],
    [
      "exact assert_matches! payload",
      "assert_eq!(e, Kind::A(1));",
      "assert_matches!(e, Kind::A(1));",
    ],
  ])("no finding for %s", (_name, before, after) => {
    expect(findings(fn(before), fn(after))).toEqual([]);
  });
});

describe("Rust skips and test inventory", () => {
  const body = "assert_eq!(add(1, 2), 3);";
  it.each([
    ["#[ignore]", "#[test]\n#[ignore]", "#[ignore]"],
    ["#[ignore = reason]", '#[test]\n#[ignore = "slow"]', "#[ignore]"],
    ["cfg_attr ignore", "#[test]\n#[cfg_attr(miri, ignore)]", "#[cfg_attr(…, ignore)]"],
    ["cfg gate", '#[test]\n#[cfg(feature = "slow")]', '#[cfg(feature="slow")]'],
    ["tokio ignore", "#[tokio::test]\n#[ignore]", "#[ignore]"],
  ])("reports a newly added %s", (_name, attributes, label) => {
    expect(findings(fn(body), fn(body, attributes))).toEqual([
      `test_skipped:error:test is newly skipped by ${label}`,
    ]);
  });

  it("reports an early return as a skip", () => {
    expect(findings(fn(body), fn(`return;\n    ${body}`))).toEqual([
      "test_skipped:error:test is newly skipped by an early return",
    ]);
  });

  it("reports a module newly gated by cfg", () => {
    const module = (gate: string) => `#[cfg(test)]\n${gate}mod tests {\n${fn(body)}}\n`;
    expect(findings(module(""), module("#[cfg(windows)]\n"))).toEqual([
      "test_skipped:error:test is newly skipped by #[cfg(windows)]",
    ]);
  });

  it("does not treat cfg(test) or a removed ignore as a skip", () => {
    expect(
      findings(
        `#[cfg(test)]\nmod tests {\n${fn(body, "#[test]\n#[ignore]")}}`,
        `#[cfg(test)]\nmod tests {\n${fn(body)}}`,
      ),
    ).toEqual([]);
  });

  it("warns when a test newly expects a panic", () => {
    expect(findings(fn(body), fn(body, "#[test]\n#[should_panic]"))).toEqual([
      "assertion_loosened:warning:the test now expects a panic, which can hide a failing assertion",
    ]);
    expect(findings(fn(body, "#[test]\n#[should_panic]"), fn(body))).toEqual([]);
  });

  it.each([
    ["#[test]"],
    ["#[tokio::test]"],
    ['#[tokio::test(flavor = "multi_thread")]'],
    ["#[async_std::test]"],
    ["#[test_log::test]"],
    ["#[rstest]"],
    ["#[wasm_bindgen_test]"],
  ])("recognises %s and reports its deletion", (attributes) => {
    expect(
      findings(fn(body, attributes) + fn(body, "#[test]", "kept"), fn(body, "#[test]", "kept")),
    ).toEqual([
      "test_deleted:error:test it_works was removed and not moved to another changed test file",
    ]);
  });

  it("ignores deleted helper functions", () => {
    expect(findings(`fn helper() {}\n${fn(body)}`, fn(body))).toEqual([]);
  });

  it("pairs a renamed test by its body", () => {
    expect(findings(fn(body), fn(body, "#[test]", "adds_numbers"))).toEqual([]);
  });

  it("pairs a test moved into a module by its body", () => {
    expect(findings(fn(body), `mod nested {\n${fn(body)}}\n`)).toEqual([]);
  });

  it("names tests by their in-file module path", () => {
    const tests = scanRust(parser, `mod a {\n    mod b {\n${fn(body)}    }\n}\n`);
    expect(tests).toMatchObject([{ name: "a::b::it_works", line: 4 }]);
  });

  it("reports removed rstest cases", () => {
    const rows = (cases: string) =>
      `#[rstest]\n${cases}fn parses(#[case] input: &str) {\n    assert!(parse(input).is_ok());\n}\n`;
    expect(findings(rows('#[case("a")]\n#[case::named("b")]\n'), rows('#[case("a")]\n'))).toEqual([
      "test_deleted:error:parameter row [named] of parses was removed",
    ]);
  });

  it("keys unnamed rstest cases by their arguments and recognises #[rstest::rstest]", () => {
    const rows = (cases: string, attribute = "#[rstest]") =>
      `${attribute}\n${cases}fn parses(#[case] input: &str) {\n    assert!(parse(input).is_ok());\n}\n`;
    const three = '#[case("a")]\n#[case("b")]\n#[case("c")]\n';
    expect(findings(rows(three), rows('#[case("a")]\n#[case("c")]\n'))).toEqual([
      'test_deleted:error:parameter row [("b")] of parses was removed',
    ]);
    expect(
      findings(
        rows(three, "#[rstest::rstest]"),
        rows('#[case("a")]\n#[case("c")]\n', "#[rstest::rstest]"),
      ),
    ).toEqual(['test_deleted:error:parameter row [("b")] of parses was removed']);
    expect(findings(rows(three), rows(three, "#[rstest::rstest]"))).toEqual([]);
  });

  it("does not treat #[cfg(test)] on a test function as a skip", () => {
    expect(findings(fn(body), fn(body, "#[cfg(test)]\n#[test]"))).toEqual([]);
    expect(findings(fn(body), fn(body, "#[cfg(unix)]\n#[test]"))).toEqual([
      "test_skipped:error:test is newly skipped by #[cfg(unix)]",
    ]);
  });

  it("keeps string contents that look like comments in the test body hash", () => {
    const test = (name: string, url: string) =>
      fn(`assert_eq!(url(), "https://${url}.invalid/");`, "#[test]", name);
    expect(findings(test("old", "alpha"), test("new", "beta"))).toEqual([
      "test_deleted:error:test old was removed and not moved to another changed test file",
    ]);
    expect(findings(test("old", "alpha"), test("new", "alpha"))).toEqual([]);
    expect(
      findings(
        test("old", "alpha"),
        fn('assert_eq!(url(), "https://alpha.invalid/"); // moved', "#[test]", "new"),
      ),
    ).toEqual([]);
  });

  it("refuses #[path] modules and locally generated tests instead of reporting none", () => {
    expect(scanRust(parser, '#[path = "alternate.rs"]\nmod relocated;\n')).toMatch(/#\[path\]/);
    expect(scanRust(parser, "mod plain;\n")).toEqual([]);
    const generated =
      "macro_rules! mk {\n    () => {\n        #[test]\n        fn t() {}\n    };\n}\nmk!();\n";
    expect(scanRust(parser, generated)).toMatch(/macro_rules! mk/);
    expect(scanRust(parser, "macro_rules! helper {\n    () => { 1 };\n}\n")).toEqual([]);
    expect(findings(fn(body), generated)).toEqual([
      expect.stringContaining("test_parse_failed:warning:could not parse head"),
    ]);
    expect(scanRust(parser, "make_tests! {\n    // #[test]\n    fn a() {}\n}\n")).toEqual([]);
  });

  it("reports removed test_case rows", () => {
    const rows = (cases: string) =>
      `${cases}fn doubles(n: u32, expected: u32) {\n    assert_eq!(n * 2, expected);\n}\n`;
    expect(
      findings(
        rows('#[test_case(1, 2 ; "one")]\n#[test_case(2, 4 ; "two")]\n'),
        rows('#[test_case(1, 2 ; "one")]\n'),
      ),
    ).toEqual(["test_deleted:error:parameter row [two] of doubles was removed"]);
  });

  it("finds tests inside proptest! blocks", () => {
    const block = (tests: string) => `proptest! {\n${tests}}\n`;
    const one = "    #[test]\n    fn small(x in 0..10u32) { prop_assert!(x < 10); }\n";
    const two = "    #[test]\n    fn large(x in 10..20u32) { prop_assert!(x >= 10); }\n";
    expect(scanRust(parser, block(one + two))).toMatchObject([
      { name: "small", assertions: 1 },
      { name: "large", assertions: 1 },
    ]);
    expect(findings(block(one + two), block(one))).toEqual([
      "test_deleted:error:test large was removed and not moved to another changed test file",
    ]);
  });

  it("reads proptest! attributes and assertions from tokens, not comments", () => {
    const block = (head: string, inner = "prop_assert!(x > 0);") =>
      `proptest! {\n    ${head}\n    fn p(x in 1..10u32) {\n        ${inner}\n    }\n}\n`;
    expect(findings(block("#[test]"), block("#[test]\n    #[ignore]"))).toEqual([
      "test_skipped:error:test is newly skipped by #[ignore]",
    ]);
    expect(findings(block("#[test]"), block("#[ignore]\n    #[test]"))).toEqual([
      "test_skipped:error:test is newly skipped by #[ignore]",
    ]);
    expect(findings(block("#[test]"), block("#[test]\n    // explains p"))).toEqual([]);
    expect(
      findings(
        block("#[test]", "prop_assert!(x > 0);\n        // prop_assert!(true);"),
        block("#[test]"),
      ),
    ).toEqual([]);
    expect(
      scanRust(parser, block("#[test]", 'prop_assert!(x > 0); let s = "prop_assert!(no)";')),
    ).toMatchObject([{ name: "p", assertions: 1 }]);
    expect(scanRust(parser, "proptest! {\n    #[test]\n    const X: u32 = 1;\n}\n")).toMatch(
      /not followed by a function/,
    );
  });

  it("refuses tests generated by other macros", () => {
    expect(scanRust(parser, "make_tests! {\n    #[test]\n    fn a() {}\n}\n")).toBe(
      "tests generated inside make_tests! cannot be analysed",
    );
    expect(findings(fn(body), "make_tests! {\n    #[test]\n    fn a() {}\n}\n")).toEqual([
      expect.stringContaining("test_parse_failed:warning:could not parse head"),
    ]);
  });

  it("reports syntax errors as parse failures", () => {
    expect(scanRust(parser, "fn broken( {")).toMatch(/^Rust syntax error at line 1$/);
  });

  it("counts assertion macros and weak checks", () => {
    const tests = scanRust(
      parser,
      fn(
        "assert!(a);\n    assert_ne!(a, b);\n    insta::assert_snapshot!(out);\n    let v = parse(s).unwrap();\n    let w = load()?;\n    helper(v, w);",
      ),
    );
    expect(tests).toMatchObject([{ assertions: 5 }]);
  });

  it("warns on removed assertions and new tests without assertions", () => {
    expect(findings(fn("assert!(a);\n    assert!(b);"), fn("assert!(a);"))).toEqual([
      "assertions_removed:warning:assertions fell from 2 to 1",
    ]);
    expect(findings("", fn("helper();"))).toEqual([
      "no_assertions:warning:added or changed test has no assertions",
    ]);
  });
});

describe("Rust classification and configuration", () => {
  it.each([
    ["tests/api.rs", true],
    ["crates/core/tests/common/mod.rs", true],
    ["src/parser/tests.rs", true],
    ["src/parser_test.rs", true],
    ["src/parser_tests.rs", true],
    ["src/lib.rs", false],
    ["benches/tests/speed.rs", false],
    ["build.rs", false],
  ])("%s is a test file: %s", (path, expected) => {
    expect(isRustTestPath(path)).toBe(expected);
    expect(rustAdapter.classify(path)).toBe(expected ? "test" : "source");
  });

  it("treats only nextest configuration as a runner config", () => {
    expect(rustAdapter.isRunnerConfig(".config/nextest.toml")).toBe(true);
    expect(rustAdapter.isRunnerConfig("crates/a/.config/nextest.toml")).toBe(true);
    expect(rustAdapter.isRunnerConfig("Cargo.toml")).toBe(false);
  });

  it.each([
    ['[package]\nname = "a"\n', '[package]\nname = "a"\n\n[lib]\ntest = false\n'],
    ['[[test]]\nname = "api"\n', '[[test]]\nname = "api"\nharness = false\n'],
    ['[package]\nname = "a"\n', '[package]\nname = "a"\nautotests = false\n'],
    ['[[test]]\nname = "api"\n', '[package]\nname = "a"\n'],
  ])("reports test target changes in Cargo.toml", (before, after) => {
    expect(rustConfigFindings("Cargo.toml", before, after)).toEqual([
      expect.objectContaining({ rule: "test_config_changed", severity: "warning" }),
    ]);
  });

  it("ignores dependency-only Cargo.toml changes", () => {
    expect(
      rustConfigFindings(
        "Cargo.toml",
        '[dependencies]\nserde = "1.0.1"\n',
        '[dependencies]\nserde = "1.0.2"\n',
      ),
    ).toEqual([]);
  });

  it("reports nextest and cargo-mutants configuration changes", () => {
    expect(
      rustConfigFindings(".config/nextest.toml", "", "[profile.default]\nretries = 2\n"),
    ).toEqual([
      expect.objectContaining({ detail: "nextest configuration .config/nextest.toml changed" }),
    ]);
    expect(rustConfigFindings(".cargo/mutants.toml", null, 'exclude_globs = ["src/*"]\n')).toEqual([
      expect.objectContaining({
        detail: "cargo-mutants configuration .cargo/mutants.toml changed",
      }),
    ]);
  });
});

describe("Rust 2024 syntax", () => {
  it("scans raw borrows and addr_of! without a syntax error", () => {
    const facts = scanRust(
      parser,
      fn(
        "let raw = 1; let x = 2; let y = 3; let z = 4;\n    some_call(&raw);\n    let p = &raw const x;\n    let q = &raw mut y;\n    let r = ptr::addr_of!(z);\n    assert!(p == &1 && q == &2 && r == &3);",
      ),
    );
    expect(facts).toEqual([expect.objectContaining({ name: "it_works" })]);
  });

  // v0.24.2 still produces an ERROR for `fn f(x: Box<dyn 'a + Trait>)` (mp4-rs).
  // Keep it visible until upstream fixes the grammar; never patch it by hand.
  it.todo("scans a bounded dyn lifetime in a helper");
});

describe("out-of-process Rust scanner", () => {
  const worker = fileURLToPath(new URL("../dist/languages/worker.js", import.meta.url));
  it.skipIf(!existsSync(worker))("scans through the built worker and fails soft", () => {
    const results = scanWithGrammar("rust", [
      { path: "tests/a.rs", source: fn("assert!(x);") },
      { path: "tests/b.rs", source: "fn (" },
    ]);
    expect(results).toEqual([
      [expect.objectContaining({ name: "it_works", assertions: 1 })],
      "Rust syntax error at line 1",
    ]);
  });

  it.skipIf(!existsSync(worker))("feeds adapter weakening from git revisions", () => {
    const repo = createRepo();
    try {
      repo.write("tests/api.rs", fn("assert_eq!(v.len(), 3);"));
      repo.write("Cargo.toml", '[package]\nname = "a"\n');
      const base = repo.commit("base");
      repo.write("tests/api.rs", fn("assert!(!v.is_empty());", "#[test]\n#[ignore]"));
      repo.write("Cargo.toml", '[package]\nname = "a"\n\n[lib]\ntest = false\n');
      const head = repo.commit("head");
      const result = adapterWeakening({
        root: repo.dir,
        base,
        head,
        files: computeDiff({ cwd: repo.dir, base, head }).files,
      });
      expect(result.map(({ rule, file }) => `${rule}:${file}`)).toEqual([
        "test_config_changed:Cargo.toml",
        "assertion_loosened:tests/api.rs",
        "test_skipped:tests/api.rs",
      ]);
    } finally {
      repo.cleanup();
    }
  });

  it("ships the vendored grammar pinned by sha256", () => {
    expect(createHash("sha256").update(readFileSync(grammar)).digest("hex")).toBe(
      "158bd555055271ba754f52574fc12c8d5c6aa7316fefeddd3fa563297f50d5c8",
    );
  });
});

describe("Rust cfg evaluation under a test build", () => {
  const disabled = (source: string) => {
    const facts = scanRust(parser, source);
    if (typeof facts === "string") throw new Error(facts);
    return facts.map((test) => `${test.name}:${test.disabled === true}`);
  };

  it.each([
    ["#[cfg(windows)]", false],
    ['#[cfg(target_os = "linux")]', false],
    ["#[cfg(not(test))]", true],
    ["#[cfg(any())]", true],
    ["#[cfg(all())]", false],
    ["#[cfg(any(windows, not(test)))]", false],
    ["#[cfg(all(unix, not(test)))]", true],
    ["#[cfg(all(test, /* native */ unix))]", false],
    ["#[cfg(all(not(test), /* native */ unix))]", true],
    ["#[cfg(all(\n    not(test), // native\n    unix,\n))]", true],
    ["#[cfg(not(test, unix))]", false],
    ["#[cfg(all(test unix))]", false],
  ])("evaluates %s on a function", { timeout: 5_000 }, (gate, expected) => {
    expect(disabled(fn("assert!(true);", `${gate}\n#[test]`))).toEqual([`it_works:${expected}`]);
  });

  it("applies three-valued logic to all, any and not", { timeout: 5_000 }, () => {
    const leaf = { T: "test", F: "not(test)", U: "windows", L: "true", M: "false" } as const;
    const table: [string, "T" | "F" | "U"][] = [
      ["all(T, T)", "T"],
      ["all(T, F)", "F"],
      ["all(T, U)", "U"],
      ["all(F, U)", "F"],
      ["all(U, U)", "U"],
      ["all(F, L)", "F"],
      ["all(T, L)", "U"],
      ["any(F, F)", "F"],
      ["any(F, T)", "T"],
      ["any(F, U)", "U"],
      ["any(T, U)", "T"],
      ["any(U, U)", "U"],
      ["any(T, M)", "T"],
      ["any(F, M)", "U"],
      ["not(T)", "F"],
      ["not(F)", "T"],
      ["not(U)", "U"],
      ["not(L)", "U"],
      ["not(any(T, M))", "F"],
      ["not(all(F, L))", "T"],
      ["all()", "T"],
      ["any()", "F"],
    ];
    for (const [shape, expected] of table) {
      const gate = shape.replace(/[TFULM]/g, (key) => leaf[key as keyof typeof leaf]);
      const negated = `not(${gate})`;
      expect(disabled(fn("assert!(true);", `#[cfg(${gate})]\n#[test]`)), shape).toEqual([
        `it_works:${expected === "F"}`,
      ]);
      expect(
        disabled(fn("assert!(true);", `#[cfg(${negated})]\n#[test]`)),
        `not(${shape})`,
      ).toEqual([`it_works:${expected === "T"}`]);
    }
  });

  it("evaluates a commented module gate and inherits it", { timeout: 5_000 }, () => {
    const module = (gate: string) => `${gate}\nmod inner {\n${fn("assert!(true);")}}\n`;
    expect(disabled(module("#[cfg(all(test, /* native */ unix))]"))).toEqual([
      "inner::it_works:false",
    ]);
    expect(disabled(module("#[cfg(all(not(test), /* native */ unix))]"))).toEqual([
      "inner::it_works:true",
    ]);
  });

  it("evaluates gates on proptest! functions", { timeout: 5_000 }, () => {
    expect(
      disabled(
        "proptest! {\n    #[cfg(not(test))]\n    #[test]\n    fn holds(n in 0u8..) { prop_assert!(n >= 0); }\n}\n",
      ),
    ).toEqual(["holds:true"]);
  });
});
