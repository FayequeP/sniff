import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const bundle = readFileSync(new URL("../../../dist/index.js", import.meta.url), "utf8");

describe("dist/index.js", () => {
  it("bundles only the version for the placeholder Action, not zod", () => {
    expect(bundle).not.toMatch(/zod/i);
    expect(bundle.length).toBeLessThan(2_000);
  });
});
