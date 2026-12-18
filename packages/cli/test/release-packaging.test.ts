import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("ships the repository license with the CLI package", () => {
  const rootLicense = readFileSync(new URL("../../../LICENSE", import.meta.url), "utf8");
  const packageLicense = readFileSync(new URL("../LICENSE", import.meta.url), "utf8");
  expect(packageLicense).toBe(rootLicense);
});

it("packs the release CLI and its runtime helpers", () => {
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const [pack] = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd,
      encoding: "utf8",
    }),
  ) as { name: string; version: string; files: { path: string }[] }[];
  if (!pack) throw new Error("npm pack returned no package");
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(manifest).toMatchObject({
    name: "@sniffci/cli",
    license: "FSL-1.1-MIT",
    bin: { sniff: "./dist/main.js" },
    engines: { node: "^22.18.0 || >=24.11.0" },
    repository: {
      type: "git",
      url: "git+https://github.com/FayequeP/sniff.git",
      directory: "packages/cli",
    },
  });
  expect(pack.name).toBe("@sniffci/cli");
  expect(pack.version).toBe(manifest.version);
  const files = pack.files.map((file) => file.path);
  expect(files).toEqual(
    expect.arrayContaining([
      "LICENSE",
      "README.md",
      "dist/main.js",
      "dist/index.js",
      "dist/budget.js",
      "dist/diff.js",
      "dist/weakening/js.js",
      "dist/census/js-attribution.js",
      "census/jest-environment.cjs",
      "census/jest-resolver.cjs",
      "census/jest-setup.cjs",
      "census/vitest-driver.mjs",
      "census/vitest-isolated.mjs",
      "census/vitest-setup.mjs",
      "py/sniff_census.py",
      "py/sniff_census_child.py",
      "py/sniff_mutmut.py",
      "py/sniff_pyscan.py",
      "dist/languages/worker.js",
      "grammars/tree-sitter-rust.wasm",
      "grammars/tree-sitter-rust.LICENSE",
      "grammars/tree-sitter-java.wasm",
      "grammars/tree-sitter-java.LICENSE",
      "grammars/tree-sitter-kotlin.wasm",
      "grammars/tree-sitter-kotlin.LICENSE",
    ]),
  );
});
