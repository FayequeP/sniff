import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { Language, Parser } from "web-tree-sitter";
import { scanRuby } from "../src/languages/ruby/scan.js";
import { scanWithGrammar } from "../src/languages/tree-sitter.js";
import type { TestFacts } from "../src/languages/types.js";
import { compareTestFacts } from "../src/weakening/adapter.js";

const grammar = fileURLToPath(new URL("../grammars/tree-sitter-ruby.wasm", import.meta.url));
let parser: Parser;

beforeAll(async () => {
  await Parser.init();
  parser = new Parser();
  parser.setLanguage(await Language.load(new Uint8Array(readFileSync(grammar))));
});

function facts(source: string): TestFacts[] {
  const result = scanRuby(parser, source);
  if (typeof result === "string") throw new Error(result);
  return result;
}

it("loads the Ruby grammar", () => {
  const tree = parser.parse('describe "x" do\n  it "y" do\n  end\nend\n');
  expect(tree).not.toBeNull();
  expect(tree?.rootNode.type).toBe("program");
  expect(tree?.rootNode.hasError).toBe(false);
  tree?.delete();
});

describe("RSpec facts", () => {
  it("collects RSpec examples with their description chain", () => {
    const tests = facts(`describe "User" do
  context "when valid" do
    it "creates a user" do
      expect(user).to eq(1)
    end
  end
end
describe User do
  specify "names" do
  end
end
`);
    expect(tests.map(({ name }) => name)).toEqual(["User when valid creates a user", "User names"]);
    expect(tests[0]?.line).toBe(3);
  });

  it("records xit, xdescribe and skip metadata as skips", () => {
    const tests = facts(`xit "is skipped" do
end
xdescribe "whole group" do
  it "child" do
  end
end
it "metadata", skip: true do
end
`);
    expect(tests).toMatchObject([
      { name: "is skipped", skips: ["xit"] },
      { name: "whole group child", skips: ["xdescribe"] },
      { name: "metadata", skips: ["skip"] },
    ]);
  });

  it("records if: and unless: metadata as conditional skips", () => {
    const tests = facts(`it "conditional", if: slow? do
end
it "other", unless: fast? do
end
`);
    expect(tests).toMatchObject([
      { name: "conditional", skips: ["if:"] },
      { name: "other", skips: ["unless:"] },
    ]);
  });

  it("counts expect, is_expected and should assertions", () => {
    const tests = facts(`it "counts" do
  expect(a).to eq(1)
  is_expected.to be_truthy
  subject.should be_present
  expect { run }.to raise_error(Error)
end
`);
    expect(tests).toMatchObject([{ assertions: 4 }]);
  });

  it("hashes the example body with comments skipped", () => {
    const tests = facts(`it "first" do
  expect(x).to eq(1) # a comment
end
it "second" do
  expect(x).to eq(1)
end
it "third" do
  expect(x).to eq(2)
end
`);
    expect(tests[0]?.hash).toBe(tests[1]?.hash);
    expect(tests[2]?.hash).not.toBe(tests[0]?.hash);
  });

  it("emits eq, member, num, truthy, approx and swallowed facts", () => {
    const tests = facts(`it "patterns" do
  expect(x).to eq(3)
  expect(x).to include(3)
  expect(x).to be > 3
  expect(x).to be_truthy
  expect(x).to be_within(0.5).of(3)
  begin
    expect(x).to eq(3)
  rescue StandardError
  end
end
`);
    const kinds = new Set(tests[0]?.patterns.map(({ kind }) => kind));
    expect([...kinds].sort()).toEqual([
      "approx",
      "asserted",
      "eq",
      "member",
      "num",
      "swallowed",
      "truthy",
    ]);
  });

  it("treats it without a body as a pending example", () => {
    const tests = facts(`it "not implemented"
`);
    expect(tests).toMatchObject([{ name: "not implemented", skips: ["no body"] }]);
  });

  it("treats :skip and :pending symbol metadata as skips", () => {
    const tests = facts(`it "credit", :skip do
end
describe "group", :pending do
  it "inner" do
  end
end
`);
    expect(tests).toMatchObject([
      { name: "credit", skips: ["skip"] },
      { name: "group inner", skips: ["pending"] },
    ]);
  });

  it.each([
    ["it :skip", `it :skip do\nend\n`, []],
    ["it :pending", `it :pending do\nend\n`, []],
    ['it "x", :skip', `it "x", :skip do\nend\n`, ["skip"]],
    ['it "x", skip: true', `it "x", skip: true do\nend\n`, ["skip"]],
    [
      "describe Foo, :pending",
      `describe Foo, :pending do\n  it "inner" do\n  end\nend\n`,
      ["pending"],
    ],
  ])("treats the first positional argument as the description for %s", (_label, source, skips) => {
    expect(facts(source as string)[0]?.skips).toEqual(skips);
  });

  it("does not report a skip when a description string becomes a symbol", () => {
    const spec = (argument: string) => `RSpec.describe "wallet" do
  it ${argument} do
    expect(true).to eq(true)
  end
end
`;
    const rules = compareTestFacts(
      "spec/wallet_spec.rb",
      facts(spec('":skip"')),
      facts(spec(":skip")),
    ).map(({ rule }) => rule);
    expect(rules).not.toContain("test_skipped");
  });

  it.each([":skip", ":pending"])("ignores a comment before the description (%s)", (meta) => {
    const spec = (args: string) => `RSpec.describe "wallet" do
  it(${args}) do
    expect(true).to eq(true)
  end
end
`;
    const base = facts(spec(meta));
    const head = facts(spec(`\n    # note\n    ${meta}\n  `));
    expect(head[0]?.skips).toEqual([]);
    const rules = compareTestFacts("spec/wallet_spec.rb", base, head).map(({ rule }) => rule);
    expect(rules).not.toContain("test_skipped");
  });

  it.each([":skip", ":pending"])("reads a hash description and trailing metadata (%s)", (meta) => {
    const spec = (args: string) => `RSpec.describe "wallet" do
  it(${args}) do
    expect(true).to eq(true)
  end
end
`;
    const base = facts(spec("{a: 1}"));
    const head = facts(spec(`{a: 1}, ${meta}`));
    expect(head[0]?.skips).toEqual([meta.slice(1)]);
    const rules = compareTestFacts("spec/wallet_spec.rb", base, head).map(({ rule }) => rule);
    expect(rules).toContain("test_skipped");
  });

  it("treats a sole bare-pair hash as the description", () => {
    expect(
      facts(`it(skip: true) do
end
`)[0]?.skips,
    ).toEqual([]);
  });

  it("keeps the round 3 metadata controls", () => {
    expect(facts(`it :skip do\nend\n`)[0]?.skips).toEqual([]);
    expect(facts(`it "x", :skip do\nend\n`)[0]?.skips).toEqual(["skip"]);
    expect(facts(`it "x", skip: true do\nend\n`)[0]?.skips).toEqual(["skip"]);
    expect(facts(`describe Foo, :pending do\n  it "inner" do\n  end\nend\n`)[0]?.skips).toEqual([
      "pending",
    ]);
    expect(facts(`it "x", skip: false do\nend\n`)[0]?.skips).toEqual([]);
  });

  it("does not treat skip: false or pending: false as skips", () => {
    const tests = facts(`it "a", skip: false do
end
it "b", pending: false do
end
`);
    expect(tests).toMatchObject([
      { name: "a", skips: [] },
      { name: "b", skips: [] },
    ]);
  });

  it("does not treat a local variable read as a skip", () => {
    const tests = facts(`it "x" do
  pending = false
  expect(pending).to eq(false)
end
`);
    expect(tests[0]?.skips).toEqual([]);
  });

  it("treats skip and pending calls inside a body as skips", () => {
    const tests = facts(`it "x" do
  pending("reason")
  skip
end
`);
    expect(tests[0]?.skips).toEqual(["pending", "skip"]);
  });
});

describe("Minitest facts", () => {
  it("collects Minitest test methods and spec-style examples", () => {
    const tests = facts(`class FooTest < Minitest::Test
  def test_bar
    assert_equal 1, 2
  end
end

class FooSpec < Minitest::Spec
  describe "foo" do
    it "bar" do
      _(1).must_equal 2
    end
  end
end
`);
    expect(tests.map(({ name, assertions }) => `${name}:${assertions}`)).toEqual([
      "FooTest#test_bar:1",
      "FooSpec#foo bar:1",
    ]);
  });

  it("records Minitest skip and flunk", () => {
    const tests = facts(`class FooTest < Minitest::Test
  def test_bar
    skip "later"
    flunk
  end
end
`);
    expect(tests).toMatchObject([{ skips: ["skip"], assertions: 1 }]);
  });

  it("keeps a Minitest method whose only assertion was removed", () => {
    const before = `class WalletTest < Minitest::Test
  def test_credit
    assert_equal 1, 1
  end
end
`;
    const after = `class WalletTest < Minitest::Test
  def test_credit
  end
end
`;
    const head = facts(after);
    expect(head).toMatchObject([{ name: "WalletTest#test_credit", assertions: 0 }]);
    const rules = compareTestFacts("test/wallet_test.rb", facts(before), head).map(
      ({ rule }) => rule,
    );
    expect(rules).toContain("assertions_removed");
    expect(rules).not.toContain("test_deleted");
  });

  it("keeps a flunk-only Minitest method", () => {
    const tests = facts(`class WalletTest < Minitest::Test
  def test_credit
    flunk
  end
end
`);
    expect(tests).toMatchObject([{ name: "WalletTest#test_credit", assertions: 1 }]);
  });

  it("qualifies Minitest identities with their enclosing modules", () => {
    const tests = facts(`module A
  class WalletTest < Minitest::Test
    def test_credit
    end
  end
end
module B
  class WalletTest < Minitest::Test
    def test_credit
    end
  end
end
`);
    expect(tests.map(({ name }) => name)).toEqual([
      "A::WalletTest#test_credit",
      "B::WalletTest#test_credit",
    ]);
  });

  it("treats a qualified class name the same as module nesting", () => {
    const tests = facts(`class A::WalletTest < Minitest::Test
  def test_credit
  end
end
`);
    expect(tests.map(({ name }) => name)).toEqual(["A::WalletTest#test_credit"]);
  });

  it("reports a deletion in one of two same-named classes", () => {
    const wallet = (module: string) => `module ${module}
  class WalletTest < Minitest::Test
    def test_credit
      assert_equal 1, 1
    end
  end
end
`;
    const findings = compareTestFacts(
      "test/wallet_test.rb",
      facts(wallet("A") + wallet("B")),
      facts(wallet("B")),
    );
    expect(findings).toMatchObject([
      { rule: "test_deleted", detail: expect.stringContaining("A::WalletTest#test_credit") },
    ]);
  });
});

describe("parse failures", () => {
  it("returns a string for a syntax error instead of an empty list", () => {
    expect(scanRuby(parser, "def broken(")).toMatch(/^Ruby syntax error at line 1$/);
  });
});

describe("out-of-process Ruby scanner", () => {
  const worker = fileURLToPath(new URL("../dist/languages/worker.js", import.meta.url));

  it.skipIf(!existsSync(worker))("scans through the built worker and fails soft", () => {
    const results = scanWithGrammar("ruby", [
      { path: "spec/a_spec.rb", source: 'it "works" do\n  expect(1).to eq(1)\nend\n' },
      { path: "spec/b_spec.rb", source: "def broken(" },
    ]);
    expect(results).toEqual([
      [expect.objectContaining({ name: "works", assertions: 1 })],
      "Ruby syntax error at line 1",
    ]);
  });

  it("ships the vendored grammar byte-identical to tree-sitter-ruby", () => {
    const require = createRequire(import.meta.url);
    const upstream = require.resolve("tree-sitter-ruby/tree-sitter-ruby.wasm", {
      paths: [fileURLToPath(new URL("..", import.meta.url))],
    });
    expect(readFileSync(grammar).equals(readFileSync(upstream))).toBe(true);
  });
});
