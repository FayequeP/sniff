import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VERSION } from "../src/version.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const schema = JSON.parse(
  readFileSync(new URL("../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);

const sniff = (args: string[], cwd?: string) =>
  spawnSync(process.execPath, [bin, ...args], { cwd, encoding: "utf8" });

describe("sniff --version", () => {
  it("matches the package version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(VERSION).toBe(pkg.version);
  });

  it("prints the version from the built bin", () => {
    expect(execFileSync(process.execPath, [bin, "--version"], { encoding: "utf8" })).toBe(
      `${VERSION}\n`,
    );
  });
});

describe("sniff check", () => {
  let repo: Repo;
  let base: string;

  beforeEach(() => {
    repo = createRepo();
    repo.write("src/a.ts", "export const a = 1;\n");
    base = repo.commit("base");
    repo.write("src/a.ts", "export const a = 2;\n");
  });

  afterEach(() => repo.cleanup());

  it("prints a skipped verdict that validates against schema/verdict.v1.json", () => {
    const result = sniff(["check", "--no-mutation", "--base", base], repo.dir);
    expect(result.status).toBe(0);
    const verdict = JSON.parse(result.stdout);
    expect(validate(verdict), JSON.stringify(validate.errors)).toBe(true);
    expect(verdict.status).toBe("skipped");
  });

  it("exits 2 with an error verdict that still validates", () => {
    const result = sniff(["check", "--base", "missing-ref"], repo.dir);
    expect(result.status).toBe(2);
    expect(validate(JSON.parse(result.stdout))).toBe(true);
  });

  it("exits 2 with an error verdict for a quoted emoji source path", () => {
    repo.git("checkout", "--", "src/a.ts");
    repo.write('src/"🐶".ts', "export const dog = 1;\n");
    repo.commit("head");
    const result = sniff(["check", "--base", base, "--head", "HEAD"], repo.dir);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).error.code).toBe("engine_missing");
  });

  it("rejects bad usage", () => {
    expect(sniff(["check", "--threshold", "2"], repo.dir).status).toBe(2);
    const ok = ["check", "--no-mutation", "--base", base];
    expect(sniff([...ok, "--threshold", ""], repo.dir).status).toBe(2);
    expect(sniff([...ok, "--threshold", "  "], repo.dir).status).toBe(2);
    expect(
      sniff(["check", "--no-mutation", "--threshold", "0", "--base", base], repo.dir).status,
    ).toBe(0);
    expect(sniff(["check", "--bogus"], repo.dir).status).toBe(2);
  });
});
