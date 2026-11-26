import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("../../../scripts/check-generated.mjs", import.meta.url));
let dir: string;

const git = (...args: string[]) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
const check = () => spawnSync(process.execPath, [script, "dist"], { cwd: dir, encoding: "utf8" });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sniff-generated-"));
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Sniff Test");
  git("config", "user.email", "test@sniff.invalid");
  git("config", "commit.gpgsign", "false");
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist/index.js"), "old\n");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("scripts/check-generated.mjs", () => {
  it("passes when generated files match the commit", () => {
    expect(check().status).toBe(0);
  });

  it("fails when a generated file is modified", () => {
    writeFileSync(join(dir, "dist/index.js"), "new\n");
    expect(check().status).toBe(1);
  });

  it("fails when a generated file is untracked", () => {
    writeFileSync(join(dir, "dist/extra.js"), "x\n");
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("?? dist/extra.js");
  });
});
