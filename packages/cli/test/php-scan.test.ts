import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { Language, Parser } from "web-tree-sitter";
import { constraintHolds, scanPhp } from "../src/languages/php/scan.js";
import { scanWithGrammar } from "../src/languages/tree-sitter.js";
import { compareTestFacts } from "../src/weakening/adapter.js";

const grammar = fileURLToPath(new URL("../grammars/tree-sitter-php_only.wasm", import.meta.url));
let parser: Parser;

beforeAll(async () => {
  await Parser.init();
  parser = new Parser();
  parser.setLanguage(await Language.load(new Uint8Array(readFileSync(grammar))));
});

function scan(source: string) {
  const result = scanPhp(parser, source);
  if (typeof result === "string") throw new Error(result);
  return result;
}

function scanString(source: string) {
  return scanPhp(parser, source);
}

const php = (body: string) => `<?php\n${body}\n`;

const method = (name: string, body: string, attributes = "") =>
  php(`class ExampleTest extends TestCase
{
${attributes}
    public function ${name}(): void
    {
        ${body}
    }
}`);

const provider = (body: string) =>
  php(`class ProviderTest extends TestCase
{
${body}
}`);

describe("PHPUnit test inventory", () => {
  it("collects PHPUnit test methods and Test attribute methods", () => {
    const tests = scan(
      php(`class ExampleTest extends TestCase
{
    public function testAddsNumbers(): void
    {
        $this->assertSame(3, add(1, 2));
    }

    #[Test]
    public function addsNumbersAgain(): void
    {
        $this->assertSame(3, add(1, 2));
    }
}`),
    );
    expect(tests.map(({ name }) => name)).toEqual(["testAddsNumbers", "addsNumbersAgain"]);
    expect(tests[0]).toMatchObject({ line: 4 });
  });

  it("ignores helper methods and non-test classes", () => {
    const tests = scan(
      php(`class Helpers
{
    public function testSomething(): void {}
}

class ExampleTest extends TestCase
{
    public function helper(): void {}
    protected function testProtected(): void {}
    private function testPrivate(): void {}
    public function testReal(): void {}
}`),
    );
    expect(tests.map(({ name }) => name)).toEqual(["testReal"]);
  });
});

describe("Pest test inventory", () => {
  it("collects Pest test and it closures with describe chains", () => {
    const tests = scan(
      php(`test('adds numbers', function () {
    expect(1 + 1)->toBe(2);
});

it('is true', function () {
    expect(true)->toBeTrue();
});

describe('math', function () {
    it('subtracts', function () {
        expect(2 - 1)->toBe(1);
    });

    describe('deep', function () {
        test('nests', function () {});
    });
});`),
    );
    expect(tests.map(({ name }) => name)).toEqual([
      "adds numbers",
      "it is true",
      "math → it subtracts",
      "math → deep → nests",
    ]);
  });

  it("reads Pest chain exception expectations", () => {
    const tests = scan(
      php(`test('a', function () { throw new Exception(); })->throws(Exception::class);
test('b', function () { throw new Exception(); })->throws(Exception::class, 'boom');
test('c', function () { throw new Exception(); })->throwsIf(true, Exception::class);
test('d', function () { throw new Exception(); })->throwsIf(false, Exception::class);`),
    );
    expect(tests.map(({ expectsPanic }) => expectsPanic)).toEqual([true, true, true, false]);
  });

  it("reads PHP boolean literals case-insensitively", () => {
    expect(scan(php("test('a', function () {})->skip(TRUE);"))[0]?.skips).toEqual(["->skip()"]);
    expect(scan(php("test('a', function () {})->skip(FALSE);"))[0]?.skips).toEqual([]);
    expect(
      scan(
        php("test('a', function () { throw new Exception(); })->throwsIf(TRUE, Exception::class);"),
      )[0]?.expectsPanic,
    ).toBe(true);
  });

  it("only records a Pest skip when it is certain", () => {
    const base = php("test('a', function () {});");
    const modified = (modifier: string) => php(`test('a', function () {})${modifier};`);
    const skips = (modifier: string) => scan(modified(modifier))[0]?.skips;
    expect(skips("->skip()")).toEqual(["->skip()"]);
    expect(skips("->skip('reason')")).toEqual(["->skip()"]);
    expect(skips("->skip(true)")).toEqual(["->skip()"]);
    expect(skips("->skip(false)")).toEqual([]);
    expect(skips("->skip(fn () => true)")).toEqual([]);
    const findings = (modifier: string) =>
      compareTestFacts("tests/a.php", scanPhp(parser, base), scanPhp(parser, modified(modifier)))
        .map(({ rule }) => rule)
        .filter((rule) => rule === "test_skipped");
    expect(findings("->skip(false)")).toEqual([]);
    expect(findings("->skip(true)")).toEqual(["test_skipped"]);
  });
});

describe("PHP assertions and expectations", () => {
  it("counts PHPUnit assertions and Pest expectation matchers", () => {
    const phpunit = scan(
      method(
        "testCounts",
        `$this->assertSame(1, 1);
        self::assertTrue(true);
        static::assertNull(null);
        $this->expectException(\\RuntimeException::class);`,
      ),
    );
    expect(phpunit[0]).toMatchObject({ assertions: 3 });

    const pest = scan(
      php(`test('counts', function () {
    expect($x)->toBe(1)->and($y)->toBeGreaterThan(0);
});`),
    );
    expect(pest[0]).toMatchObject({ assertions: 2 });
  });

  it("detects expectsPanic from expectException and throws", () => {
    const phpunit = scan(
      method(
        "testThrows",
        `$this->expectException(\\RuntimeException::class);
        throw new \\RuntimeException();`,
      ),
    );
    expect(phpunit[0]).toMatchObject({ expectsPanic: true });

    const pest = scan(
      php(`test('throws', function () {
    expect(fn () => danger())->toThrow(\\Exception::class);
});`),
    );
    expect(pest[0]).toMatchObject({ expectsPanic: true });

    const plain = scan(method("testPlain", "$this->assertTrue(true);"));
    expect(plain[0]).toMatchObject({ expectsPanic: false });
  });

  it("emits eq, member, num, truthy, approx and swallowed facts", () => {
    const facts = scan(
      method(
        "testPatterns",
        `$this->assertSame($a, $b);
        $this->assertContains($b, $a);
        $this->assertCount(3, $xs);
        $this->assertNotEmpty($xs);
        $this->assertEqualsWithDelta($a, $b, 0.01);
        try {
            $this->assertTrue($a);
        } catch (\\Throwable $e) {
        }`,
      ),
    );
    const kinds = facts[0]?.patterns.map(({ kind }) => kind) ?? [];
    expect(kinds).toEqual(
      expect.arrayContaining(["eq", "member", "num", "truthy", "approx", "asserted", "swallowed"]),
    );
  });
});

describe("PHP skips", () => {
  it("records markTestSkipped and markTestIncomplete", () => {
    const tests = scan(
      method(
        "testSkipped",
        `$this->markTestSkipped('later');
        $this->markTestIncomplete('todo');`,
      ),
    );
    expect(tests[0]).toMatchObject({ skips: ["markTestSkipped", "markTestIncomplete"] });
  });

  it("records Pest skip and todo", () => {
    const tests = scan(
      php(`test('a', function () {})->skip();
it('b', function () {})->todo();
test('c', function () { $this->markTestSkipped(); });`),
    );
    expect(tests.map(({ skips }) => skips)).toEqual([
      ["->skip()"],
      ["->todo()"],
      ["markTestSkipped"],
    ]);
  });
});

describe("PHP body hashes", () => {
  it("hashes the body with comments skipped", () => {
    const hash = (body: string) => scan(method("testHash", body))[0]?.hash;
    const plain = hash("$this->assertSame(1, $x);");
    expect(hash("// explains\n        $this->assertSame(1, $x);")).toBe(plain);
    expect(hash("/* explains */ $this->assertSame(1, $x);")).toBe(plain);
    expect(hash("$this->assertSame(2, $x);")).not.toBe(plain);
  });
});

describe("PHP data providers", () => {
  it("collects literal data provider rows with PHPUnit keys", () => {
    const tests = scan(
      provider(`    #[DataProvider('rows')]
    public function testRows(int $a): void {}

    public static function rows(): array
    {
        return [
            'one' => [1],
            2 => [2],
            [3],
        ];
    }

    #[TestWith([1, 2])]
    #[TestWith([3, 4])]
    public function testInline(int $a, int $b): void {}

    /** @dataProvider legacyRows */
    public function testLegacy(int $a): void {}

    public function legacyRows(): array
    {
        return [[1], [2]];
    }`),
    );
    expect(tests.map(({ name, params }) => ({ name, params }))).toEqual([
      {
        name: "testRows",
        params: [
          {
            group: "rows",
            rows: [
              { key: "one", skips: [] },
              { key: "#0", skips: [] },
              { key: "#1", skips: [] },
            ],
          },
        ],
      },
      {
        name: "testInline",
        params: [
          {
            group: "TestWith",
            rows: [
              { key: "#0", skips: [] },
              { key: "#1", skips: [] },
            ],
          },
        ],
      },
      {
        name: "testLegacy",
        params: [
          {
            group: "legacyRows",
            rows: [
              { key: "#0", skips: [] },
              { key: "#1", skips: [] },
            ],
          },
        ],
      },
    ]);
  });

  it("marks dynamic data provider rows as unknown", () => {
    const tests = scan(
      provider(`    #[DataProvider('dynamic')]
    public function testDynamic(int $n): void {}

    public static function dynamic(): iterable
    {
        foreach ([1, 2] as $n) {
            yield [$n];
        }
    }`),
    );
    expect(tests.find(({ name }) => name === "testDynamic")?.params).toEqual([
      { group: "dynamic", rows: null },
    ]);
  });

  it("keeps TestWith names and renumbers unnamed rows", () => {
    const inline = (attributes: string) =>
      php(`class ProviderTest extends TestCase
{
    ${attributes}
    public function testInline(int $a): void {}
}`);
    expect(scan(inline("#[TestWith([1], 'one')]\n    #[TestWith([2], 'two')]"))[0]?.params).toEqual(
      [
        {
          group: "TestWith",
          rows: [
            { key: "one", skips: [] },
            { key: "two", skips: [] },
          ],
        },
      ],
    );
    const findings = compareTestFacts(
      "tests/a.php",
      scanPhp(parser, inline("#[TestWith([1], 'one')]\n    #[TestWith([2], 'two')]")),
      scanPhp(parser, inline("#[TestWith([2], 'two')]")),
    );
    expect(findings.map(({ rule, detail }) => `${rule}:${detail}`)).toEqual([
      "test_deleted:parameter row [one] of testInline was removed",
    ]);
  });
});

describe("PHP gates", () => {
  it("keeps RequiresPhp requirements eligible when the PHP version is unknown", () => {
    const tests = scan(
      php(`class GateTest extends TestCase
{
    #[RequiresPhp('< 8.0')]
    public function testOld(): void {}

    #[RequiresPhp('>= 8.2')]
    public function testNew(): void {}

    #[RequiresPhp('>= 9.0')]
    public function testFuture(): void {}

    #[RequiresOperatingSystemFamily('Windows')]
    public function testWindows(): void {}

    #[RequiresOperatingSystemFamily('Linux')]
    public function testLinux(): void {}
}`),
    );
    const byName = new Map(tests.map(({ name, skips }) => [name, skips]));
    expect(byName.get("testOld")).toEqual([]);
    expect(byName.get("testNew")).toEqual([]);
    expect(byName.get("testFuture")).toEqual([]);
    expect(byName.get("testWindows")).toEqual([]);
    expect(byName.get("testLinux")).toEqual([]);
  });

  it("keeps unknown requirements eligible", () => {
    const tests = scan(
      php(`class GateTest extends TestCase
{
    #[RequiresPhpExtension('mysqli')]
    public function testExtension(): void {}

    #[RequiresFunction('curl_init')]
    public function testFunction(): void {}

    #[RequiresSetting('memory_limit', '1G')]
    public function testSetting(): void {}

    /** @requires PHP >= 8.0 */
    #[RequiresPhpunit('>= 11')]
    public function testPhpunit(): void {}
}`),
    );
    expect(tests.map(({ skips }) => skips)).toEqual([[], [], [], []]);
  });

  it("keeps class requirements eligible without a PHP version", () => {
    const tests = scan(
      php(`#[RequiresPhp('>= 9.0')]
class GateTest extends TestCase
{
    public function testCredit(): void {}

    #[RequiresPhp('>= 8.2')]
    public function testAllowed(): void {}
}`),
    );
    expect(tests.map(({ skips }) => skips)).toEqual([[], []]);
  });

  it("keeps class docblock requirements eligible without a PHP version", () => {
    const tests = scan(
      php(`/** @requires PHP < 8.0 */
class GateTest extends TestCase
{
    public function testOld(): void {}
}`),
    );
    expect(tests[0]?.skips).toEqual([]);
  });

  it("does not guess the runner OS from a requirement", () => {
    const tests = scan(
      php(`class GateTest extends TestCase
{
    #[RequiresOperatingSystem('Linux|Darwin')]
    public function testUnix(): void {}

    #[RequiresOperatingSystemFamily('Windows')]
    public function testWindows(): void {}
}`),
    );
    expect(tests.map(({ skips }) => skips)).toEqual([[], []]);
  });

  it("keeps RequiresPhp gates unknown without a known PHP version", () => {
    const tests = scan(
      php(`class GateTest extends TestCase
{
    #[RequiresPhp('< 8.4.0')]
    public function testOlder(): void {}

    #[RequiresPhp('>= 9.0')]
    public function testFuture(): void {}

    #[RequiresPhp('>= 8.5.1')]
    public function testPatch(): void {}
}`),
    );
    expect(tests.map(({ skips }) => skips)).toEqual([[], [], []]);
  });

  it.each([
    ["8.5", "== 8.5.0", null],
    ["8.5", ">= 9.0", false],
    ["8.5", "< 8.0", false],
    ["8.5", ">= 8.0", true],
    ["8.5", "< 8.5.1", null],
    ["8.5.3", "== 8.5.0", false],
    ["8.5.3", "< 8.5.1", false],
  ])("evaluates %s against %s as %s", (version, constraint, expected) => {
    expect(constraintHolds(constraint, version)).toBe(expected);
  });

  it("treats patch-sensitive RequiresPhp bounds as unknown", () => {
    const tests = scan(
      php(`class GateTest extends TestCase
{
    #[RequiresPhp('>= 8.5.1')]
    public function testPatch(): void {}
}`),
    );
    expect(tests[0]?.skips).toEqual([]);
  });
});

describe("PHP parse failures", () => {
  it("returns a string for a syntax error instead of an empty list", () => {
    expect(scanString("<?php class {")).toMatch(/^PHP syntax error at line \d+$/);
  });
});

describe("out-of-process PHP scanner", () => {
  const worker = fileURLToPath(new URL("../dist/languages/worker.js", import.meta.url));
  it.skipIf(!existsSync(worker))("scans through the built worker and fails soft", () => {
    const results = scanWithGrammar("php", [
      { path: "tests/a.php", source: php("test('works', function () { expect(1)->toBe(1); });") },
      { path: "tests/b.php", source: "<?php class {" },
    ]);
    expect(results).toEqual([
      [expect.objectContaining({ name: "works", assertions: 1 })],
      "PHP syntax error at line 1",
    ]);
  });

  it("ships the vendored grammar byte-identical to tree-sitter-php", () => {
    const require = createRequire(import.meta.url);
    const upstream = require.resolve("tree-sitter-php/tree-sitter-php_only.wasm", {
      paths: [fileURLToPath(new URL("..", import.meta.url))],
    });
    expect(readFileSync(grammar).equals(readFileSync(upstream))).toBe(true);
  });
});
