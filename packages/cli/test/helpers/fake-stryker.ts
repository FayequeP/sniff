import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const BIN = `import fs from "node:fs";
import { pathToFileURL } from "node:url";
const config = (await import(pathToFileURL(process.argv[3]).href)).default;
fs.writeFileSync("config.dump.json", JSON.stringify(config));
let canned = fs.existsSync("canned.json") ? fs.readFileSync("canned.json", "utf8") : undefined;
const strength = ["node_modules/@acme/flags/flag", "src/f.test.ts"].find((f) => fs.existsSync(f));
if (canned && strength) {
  const strong = fs.readFileSync(strength, "utf8").includes("strong");
  canned = canned.replaceAll("$STATUS", strong ? "Killed" : "Survived");
}
if (canned !== undefined) fs.writeFileSync(config.jsonReporter.fileName, canned);
process.exitCode = fs.existsSync("exit-code") ? Number(fs.readFileSync("exit-code", "utf8")) : 0;
`;

export function installFakeStryker(dir: string, ...packages: string[]): void {
  for (const pkg of ["@stryker-mutator/core", ...packages]) {
    const at = join(dir, "node_modules", pkg);
    mkdirSync(join(at, "bin"), { recursive: true });
    writeFileSync(
      join(at, "package.json"),
      JSON.stringify({ name: pkg, version: "10.1.1", bin: { stryker: "bin/stryker.mjs" } }),
    );
    writeFileSync(join(at, "bin", "stryker.mjs"), BIN);
  }
}

export function cannedReport(file: string, source: string, mutants: unknown[]): string {
  return JSON.stringify({
    schemaVersion: "2",
    files: { [file]: { language: "typescript", source, mutants } },
    testFiles: { "src/f.test.ts": { tests: [{ id: "0", name: "f > compares" }] } },
  });
}

export function writeFile(dir: string, path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}
