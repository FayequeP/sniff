import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { Language, Parser } from "web-tree-sitter";
import { scanJava, scanKotlin } from "../src/languages/jvm/scan.js";
import type { TestFacts } from "../src/languages/types.js";
import { scanBatch } from "../src/languages/worker.js";
import { compareTestFacts } from "../src/weakening/adapter.js";

const JAVA = fileURLToPath(new URL("../grammars/tree-sitter-java.wasm", import.meta.url));
const KOTLIN = fileURLToPath(new URL("../grammars/tree-sitter-kotlin.wasm", import.meta.url));
const worker = fileURLToPath(new URL("../dist/languages/worker.js", import.meta.url));
let java: Parser;
let kotlin: Parser;
let kotlinLanguage: Language;

beforeAll(async () => {
  await Parser.init();
  kotlinLanguage = await Language.load(new Uint8Array(readFileSync(KOTLIN)));
  java = new Parser();
  java.setLanguage(await Language.load(new Uint8Array(readFileSync(JAVA))));
  kotlin = new Parser();
  kotlin.setLanguage(kotlinLanguage);
});

function javaFacts(source: string): TestFacts[] {
  const facts = scanJava(java, source);
  if (typeof facts === "string") throw new Error(facts);
  return facts;
}

function kotlinFacts(source: string): TestFacts[] {
  const facts = scanKotlin(kotlin, source);
  if (typeof facts === "string") throw new Error(facts);
  return facts;
}

describe("JVM test inventory", () => {
  it("collects @Test, @ParameterizedTest, @RepeatedTest, @TestFactory and @TestTemplate methods", () => {
    const facts = javaFacts(`
      class SampleTest {
        @Test void plain() { }
        @ParameterizedTest @ValueSource(ints = {1}) void parameterized(int n) { }
        @RepeatedTest(3) void repeated() { }
        @TestFactory java.util.stream.Stream<Object> factory() { return null; }
        @TestTemplate void template() { }
        void helper() { }
      }
    `);
    expect(facts.map((fact) => fact.name)).toEqual([
      "SampleTest#plain",
      "SampleTest#parameterized",
      "SampleTest#repeated",
      "SampleTest#factory",
      "SampleTest#template",
    ]);
  });

  it("collects Kotlin functions annotated @Test", () => {
    const facts = kotlinFacts(`
      class SampleTest {
        @Test fun works() { assertEquals(1, 1) }
        fun helper() { }
      }
    `);
    expect(facts.map((fact) => fact.name)).toEqual(["SampleTest#works"]);
  });

  it("collects Kotest spec tests and their display names", () => {
    const facts = kotlinFacts(`
      class CalcSpec : FunSpec({
        test("adds numbers") { 1 + 1 shouldBe 2 }
        context("group") { it("works") { 3 shouldBe 3 } }
      })
    `);
    expect(facts.map((fact) => fact.name)).toEqual([
      "CalcSpec#adds numbers",
      "CalcSpec#group / works",
    ]);
    const spec = (call: string) => `class T : FunSpec({\n  ${call}\n})`;
    const configured = (value: string) =>
      spec(`test("x").config(enabled = ${value}) { 1 shouldBe 1 }`);
    expect(kotlinFacts(configured("false"))[0]?.skips).toContain("Kotest config(enabled = false)");
    expect(kotlinFacts(configured("true"))[0]?.skips).toEqual([]);
    expect(
      compareTestFacts(
        "T.kt",
        scanKotlin(kotlin, spec('test("x") { 1 shouldBe 1 }')),
        scanKotlin(kotlin, configured("false")),
      ).map((finding) => finding.rule),
    ).toEqual(["test_skipped"]);
    expect(
      kotlinFacts(`class T : FunSpec() {\n  init {\n    test("x") { 1 shouldBe 1 }\n  }\n}`).map(
        (fact) => fact.name,
      ),
    ).toEqual(["T#x"]);
    const helper = kotlinFacts(
      `fun checkFlag(enabled: Boolean) = Unit\nclass T : FunSpec({\n  test("x").config(invocations = 2) {\n    checkFlag(enabled = false)\n    1 shouldBe 1\n  }\n})`,
    )[0];
    expect(helper?.skips).toEqual([]);
    const tagged = (name: string) =>
      `test("${name}").config(tags = setOf(NamedTag("slow"))) { 1 shouldBe 1 }`;
    expect(
      kotlinFacts(`class T : FunSpec({\n  ${tagged("a")}\n})`).map((fact) => fact.name),
    ).toEqual(["T#a"]);
    const two = `class T : FunSpec({\n  ${tagged("a")}\n  ${tagged("b")}\n})`;
    const one = `class T : FunSpec({\n  ${tagged("a")}\n})`;
    expect(
      compareTestFacts("T.kt", scanKotlin(kotlin, two), scanKotlin(kotlin, one)).map(
        (finding) => `${finding.rule}:${finding.test}`,
      ),
    ).toEqual(["test_deleted:T.kt::T#b"]);
    expect(
      kotlinFacts(`class S : StringSpec({\n  "x" { 1 shouldBe 1 }\n})`).map((fact) => fact.name),
    ).toEqual(["S#x"]);
    const named = (name: string) => `test(name = "${name}") { 1 shouldBe 1 }`;
    const twoNamed = `class T : FunSpec({\n  ${named("x")}\n  ${named("y")}\n})`;
    const oneNamed = `class T : FunSpec({\n  ${named("x")}\n})`;
    expect(kotlinFacts(twoNamed).map((fact) => fact.name)).toEqual(["T#x", "T#y"]);
    expect(
      compareTestFacts("T.kt", scanKotlin(kotlin, twoNamed), scanKotlin(kotlin, oneNamed)).map(
        (finding) => `${finding.rule}:${finding.test}`,
      ),
    ).toEqual(["test_deleted:T.kt::T#y"]);
    expect(
      kotlinFacts(`class T : FunSpec({\n  test(\n    // c\n    "x") { 1 shouldBe 1 }\n})`).map(
        (fact) => fact.name,
      ),
    ).toEqual(["T#x"]);
    const stringTagged = `"x".config(tags = setOf(NamedTag("slow"))) { 1 shouldBe 1 }`;
    expect(
      kotlinFacts(`class S : StringSpec({\n  ${stringTagged}\n})`).map((fact) => fact.name),
    ).toEqual(["S#x"]);
    expect(
      compareTestFacts(
        "S.kt",
        scanKotlin(kotlin, `class S : StringSpec({\n  "x" { 1 shouldBe 1 }\n})`),
        scanKotlin(kotlin, `class S : StringSpec({\n  ${stringTagged}\n})`),
      ).map((finding) => finding.rule),
    ).toEqual([]);
    expect(scanKotlin(kotlin, `class T : FunSpec({\n  test { 1 shouldBe 1 }\n})`)).toMatch(
      /^Kotlin test name not found at line 2$/,
    );
  });

  it("ignores helpers, lifecycle methods and non-test members", () => {
    expect(
      javaFacts(`
        class Sample {
          @BeforeEach void setUp() { }
          @AfterEach void tearDown() { }
          @BeforeAll static void before() { }
          void helper() { assertEquals(1, 1); }
          int field = 1;
        }
      `),
    ).toEqual([]);
    expect(
      kotlinFacts(`
        class Sample {
          @BeforeEach fun setUp() { }
          fun helper() { assertEquals(1, 1) }
          val field = 1
        }
      `),
    ).toEqual([]);
  });

  it("resolves nested classes to their $Inner binary names", () => {
    const facts = javaFacts(`
      package com.x;
      class Outer {
        static class Inner {
          @Test void works() { }
        }
      }
    `);
    expect(facts.map((fact) => fact.name)).toEqual(["com.x.Outer$Inner#works"]);
  });

  it("counts JUnit Assertions, AssertJ, Hamcrest, kotlin.test and Kotest assertions", () => {
    const [junit] = javaFacts(`
      class Sample {
        @Test void checks() {
          assertEquals(1, 1);
          assertThat(value).isEqualTo(2);
          assertThat(value, is(equalTo(2)));
        }
      }
    `);
    expect(junit?.assertions).toBe(3);
    const [kotest] = kotlinFacts(`
      class Sample {
        @Test fun checks() {
          assertEquals(1, 1)
          1 shouldBe 1
        }
      }
    `);
    expect(kotest?.assertions).toBe(2);
  });

  it("records @Disabled, @Ignore, Assumptions and Kotest x-tests as skips", () => {
    const facts = javaFacts(`
      @Disabled("whole class")
      class Inherited {
        @Test void inherited() { }
      }
      class Sample {
        @Test @Disabled("later") void disabled() { }
        @Test @org.junit.Ignore void ignored() { }
        @Test void assumption() { assumeTrue(ready); }
      }
    `);
    expect(facts.map((fact) => fact.skips)).toEqual([
      ["@Disabled"],
      ["@Disabled"],
      ["@Ignore"],
      ["Assumptions.assumeTrue"],
    ]);
    const [kotest] = kotlinFacts(`class KSpec : FunSpec({ xtest("skipped") { } })`);
    expect(kotest?.skips).toEqual(["Kotest xtest"]);
  });

  it("records @EnabledIf conditions without treating them as skips", () => {
    const facts = javaFacts(`
      class Sample {
        @Test @EnabledIf("enabled") void conditional() { }
        @Test @DisabledIfSystemProperty(named = "ci", matches = "false") void system() { }
      }
    `);
    expect(facts.map((fact) => fact.skips)).toEqual([[], []]);
    expect(facts.map((fact) => fact.conditions)).toEqual([
      ["@EnabledIf"],
      ["@DisabledIfSystemProperty"],
    ]);
  });

  it("collects literal @CsvSource and @ValueSource rows", () => {
    const facts = javaFacts(`
      class Sample {
        @ParameterizedTest @CsvSource({"a,1", "b,2"}) void csv(String s, int n) { }
        @ParameterizedTest @ValueSource(ints = {1, 2}) void values(int n) { }
      }
    `);
    expect(facts[0]?.params).toEqual([
      {
        group: "CsvSource",
        rows: [
          { key: "a,1", skips: [] },
          { key: "b,2", skips: [] },
        ],
      },
    ]);
    expect(facts[1]?.params).toEqual([
      {
        group: "ValueSource",
        rows: [
          { key: "1", skips: [] },
          { key: "2", skips: [] },
        ],
      },
    ]);
    const values = (rows: string) =>
      javaFacts(
        `class Sample { @ParameterizedTest @ValueSource(strings = {${rows}}) void values(String s) { } }`,
      );
    expect(values('"", "foo"')[0]?.params).toEqual([
      {
        group: "ValueSource",
        rows: [
          { key: "", skips: [] },
          { key: "foo", skips: [] },
        ],
      },
    ]);
    expect(
      compareTestFacts(
        "Sample.java",
        scanJava(
          java,
          `class Sample { @ParameterizedTest @ValueSource(strings = {"", "foo"}) void values(String s) { } }`,
        ),
        scanJava(
          java,
          `class Sample { @ParameterizedTest @ValueSource(strings = {"foo"}) void values(String s) { } }`,
        ),
      ).map((finding) => finding.rule),
    ).toEqual(["test_deleted"]);
    const csv = (args: string) =>
      javaFacts(`class Sample { @ParameterizedTest @CsvSource(${args}) void csv(String s) { } }`)[0]
        ?.params;
    const rows = [
      { key: "foo;1", skips: [] },
      { key: "bar;2", skips: [] },
    ];
    expect(csv('value = {"foo;1", "bar;2"}, delimiterString = ";"')).toEqual([
      { group: "CsvSource", rows },
    ]);
    expect(csv('value = {"foo;1", "bar;2"}, delimiter = \';\'')).toEqual([
      { group: "CsvSource", rows },
    ]);
  });

  it("marks @MethodSource rows as unknown", () => {
    const facts = javaFacts(
      `class Sample { @ParameterizedTest @MethodSource("rows") void m(int n) { } }`,
    );
    expect(facts[0]?.params).toEqual([{ group: "MethodSource", rows: null }]);
  });

  it("detects expected-exception tests", () => {
    const facts = javaFacts(`
      class Sample {
        @Test void throwsCheck() { assertThrows(IllegalStateException.class, () -> run()); }
        @Test(expected = IllegalStateException.class) void expected() { run(); }
      }
    `);
    expect(facts.map((fact) => fact.expectsPanic)).toEqual([true, true]);
    const [kotlin] = kotlinFacts(`
      class Sample {
        @Test
        fun fails() {
          assertFailsWith<IllegalStateException> { run() }
        }
      }
    `);
    expect(kotlin?.expectsPanic).toBe(true);
  });

  it("hashes the body with comments skipped", () => {
    const hash = (body: string) => javaFacts(`class A { @Test void t() { ${body} } }`)[0]?.hash;
    const plain = hash("assertEquals(1, 1);");
    expect(hash("// note\nassertEquals(1, 1); /* block */")).toBe(plain);
    expect(hash("assertEquals(1, 2);")).not.toBe(plain);
  });

  it("emits eq, member, num, truthy, approx and swallowed facts", () => {
    const [fact] = javaFacts(`
      class Sample {
        @Test void facts() {
          assertEquals(3, xs.size());
          assertTrue(xs.contains(y));
          assertNotNull(x);
          assertEquals(a, b, 0.01);
          try { assertEquals(1, 2); } catch (Exception e) { }
        }
      }
    `);
    expect(new Set(fact?.patterns.map((pattern) => pattern.kind))).toEqual(
      new Set(["asserted", "eq", "num", "member", "truthy", "approx", "swallowed"]),
    );
  });

  it("returns a string for a syntax error instead of an empty list", () => {
    expect(scanJava(java, "class {")).toMatch(/^Java syntax error at line \d+$/);
    expect(scanKotlin(kotlin, "fun (")).toMatch(/^Kotlin syntax error at line \d+$/);
  });
});

describe("out-of-process JVM scanner", () => {
  it("loads a grammar once for a batch of files", async () => {
    const load = vi.fn(async () => kotlinLanguage);
    const files = Array.from({ length: 12 }, (_, index) => ({
      path: `F${index}.kt`,
      source: `class F${index} {\n  @Test\n  fun t${index}() {\n  }\n}`,
    }));
    const results = await scanBatch({ language: "kotlin", files }, load);
    expect(load).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(12);
    expect(results.every((result) => Array.isArray(result))).toBe(true);
  });

  it.skipIf(!existsSync(worker))("returns a string when the grammar fails to load", () => {
    const dir = mkdtempSync(join(tmpdir(), "sniff-jvm-grammar-"));
    try {
      const run = spawnSync(process.execPath, [worker], {
        input: JSON.stringify({
          grammars: dir,
          language: "java",
          files: [{ path: "A.java", source: "class A { }" }],
        }),
        encoding: "utf8",
      });
      expect(run.status).toBe(0);
      expect(JSON.parse(run.stdout)).toEqual([expect.stringMatching(/^the java scanner failed:/)]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
