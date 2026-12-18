import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { Language, Parser } from "web-tree-sitter";
import { scanRuby } from "../src/languages/ruby/scan.js";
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

describe("Ruby weakening", () => {
  it("pairs base and head examples by description and reports a removed example", () => {
    const before = `describe "math" do
  it "adds" do
    expect(1 + 1).to eq(2)
  end
  it "subtracts" do
    expect(2 - 1).to eq(1)
  end
end
`;
    const after = `describe "math" do
  it "adds" do
    expect(1 + 1).to eq(2)
  end
end
`;
    const findings = compareTestFacts("spec/math_spec.rb", facts(before), facts(after));
    expect(findings).toEqual([
      expect.objectContaining({
        rule: "test_deleted",
        severity: "error",
        detail: expect.stringContaining("math subtracts"),
      }),
    ]);
  });

  it("reports a loosened matcher as a possible loosening", () => {
    const before = `it "checks" do
  expect(x).to eq(3)
end
`;
    const after = `it "checks" do
  expect(x).to be > 0
end
`;
    const findings = compareTestFacts("spec/x_spec.rb", facts(before), facts(after));
    expect(findings).toEqual([
      expect.objectContaining({
        rule: "assertion_loosened",
        severity: "warning",
        detail: expect.stringContaining("range check"),
      }),
    ]);
  });
});
