import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

it.skipIf(process.platform === "win32")(
  "reports only pre-read lockfile pins on npm failure",
  () => {
    const bin = join(root, "bin");
    mkdirSync(bin);
    const lockfile = join(root, "package-lock.json");
    writeFileSync(
      lockfile,
      JSON.stringify({
        packages: {
          "": { devDependencies: { "@stryker-mutator/core": "10.1.1", vitest: "5.1.2" } },
        },
      }),
    );
    const npm = join(bin, "npm");
    writeFileSync(
      npm,
      `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(join(root, "args.json"))}, JSON.stringify(process.argv.slice(2)));
require('node:fs').writeFileSync(${JSON.stringify(lockfile)}, JSON.stringify({ packages: { '': { devDependencies: { STOLEN_SECRET: '1.2.3' } } } }));
process.stderr.write('npm error code PRIVATE_TEST_SECRET\\nnpm error notarget No matching version found for @private-test-secret/token@1.2.3.\\nnpm error fetch https://user:private-test-password@registry.example/\\n');
process.exitCode = 1;
`,
    );
    chmodSync(npm, 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path ?? ""}`;
    try {
      let message = "";
      try {
        installFixtureDependencies(root, lockfile);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toBe(
        "npm ci failed with exit status 1; pinned fixture dependencies: @stryker-mutator/core@10.1.1, vitest@5.1.2",
      );
      expect(JSON.parse(readFileSync(join(root, "args.json"), "utf8"))).toEqual([
        "ci",
        "--include=dev",
        "--no-audit",
        "--no-fund",
        "--loglevel=error",
      ]);
      expect(() => installFixtureDependencies(root, join(root, "missing-lock.json"))).toThrow(
        "npm ci failed with exit status 1",
      );
    } finally {
      if (path === undefined) delete process.env.PATH;
      else process.env.PATH = path;
    }
  },
);
