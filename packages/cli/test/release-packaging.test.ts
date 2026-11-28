import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("ships the repository license with the CLI package", () => {
  const rootLicense = readFileSync(new URL("../../../LICENSE", import.meta.url), "utf8");
  const packageLicense = readFileSync(new URL("../LICENSE", import.meta.url), "utf8");
  expect(packageLicense).toBe(rootLicense);
});
