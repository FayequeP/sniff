import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("keeps the public and package READMEs aligned with the released artifacts", () => {
  const root = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
  const packaged = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  expect(root).not.toMatch(
    /pre[- ](?:publication|release)|until publication|once .{0,100}(?:published|public)|after .{0,100}(?:published|publication)|proposed immutable|`v1` will/i,
  );
  expect(root).toContain("@sniffci/cli@1.0.0");
  expect(root).toContain(
    "https://raw.githubusercontent.com/FayequeP/sniff/v1.0.0/schema/verdict.v1.json",
  );
  expect(root).toContain("https://github.com/marketplace/actions/sniff-test-integrity");
  expect(root).toContain("FSL-1.1-MIT");
  expect(root).toContain("two years after that version is made available");
  for (const readme of [root, packaged]) {
    expect(readme).toContain("bun:test");
    expect(readme).toMatch(/(?:Bun-hosted CLI|running the CLI under Bun).*unsupported/);
  }
  expect(packaged).toContain("https://github.com/FayequeP/sniff#readme");
});
