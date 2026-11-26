import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/version.js";

const bin = new URL("../dist/main.js", import.meta.url);

describe("sniff --version", () => {
  it("matches the package version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(VERSION).toBe(pkg.version);
  });

  it("prints the version from the built bin", () => {
    expect(execFileSync(process.execPath, [bin.pathname, "--version"], { encoding: "utf8" })).toBe(
      `${VERSION}\n`,
    );
  });
});
