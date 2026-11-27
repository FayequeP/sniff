import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildFixtureRepo, installFixtureDependencies } from "./fixtures/harness.js";

let root: string;

const fixture = (deletions: string) => {
  const dir = join(root, "fixtures", "f");
  mkdirSync(join(dir, "base", "src"), { recursive: true });
  writeFileSync(join(dir, "base", "src", "a.ts"), "a\n");
  writeFileSync(join(dir, "base", "src", "b.ts"), "b\n");
  writeFileSync(join(dir, "expected.json"), JSON.stringify({ status: "skipped", rules: [] }));
  writeFileSync(join(dir, "head.delete"), deletions);
  return join(root, "fixtures");
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sniff-harness-"));
  writeFileSync(join(root, "outside.txt"), "keep me\n");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("buildFixtureRepo deletions", () => {
  it("removes tracked paths listed in head.delete", () => {
    const { repo, deleted } = buildFixtureRepo("f", fixture("src/a.ts\n"));
    expect(deleted).toEqual(["src/a.ts"]);
    expect(repo.git("ls-files").trim()).toBe("src/b.ts");
    repo.cleanup();
  });

  it.each([
    ["a relative path outside the repo", () => "../../../outside.txt"],
    ["an absolute path", () => join(root, "outside.txt")],
    ["an untracked path", () => "src/missing.ts"],
  ])("refuses %s and deletes nothing", (_, path) => {
    expect(() => buildFixtureRepo("f", fixture(`${path()}\n`))).toThrow(/not a tracked path/);
    expect(existsSync(join(root, "outside.txt"))).toBe(true);
  });
});

it.skipIf(process.platform === "win32")("reports safe npm stderr diagnostics", () => {
  const bin = join(root, "bin");
  mkdirSync(bin);
  const npm = join(bin, "npm");
  writeFileSync(
    npm,
    `#!${process.execPath}
process.stderr.write('npm error code ETARGET\\nnpm error notarget No matching version found for @babel/helper-module-transforms@^8.1.4.\\nnpm error fetch https://user:private-test-password@registry.example/\\n');
process.exitCode = 1;
`,
  );
  chmodSync(npm, 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path ?? ""}`;
  try {
    let message = "";
    try {
      installFixtureDependencies(root);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("npm error code ETARGET");
    expect(message).toContain(
      "No matching version found for @babel/helper-module-transforms@^8.1.4",
    );
    expect(message).not.toContain("private-test-password");
    expect(message).not.toContain("registry.example");
  } finally {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
  }
});
