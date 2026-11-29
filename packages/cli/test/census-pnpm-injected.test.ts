import { execFileSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import { withCensusWorkspace } from "../src/workspace.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const vitestPackage = dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
let repo: Repo;

afterEach(() => repo?.cleanup());

function fixture(
  injected: boolean,
  options: {
    global?: boolean;
    alias?: boolean;
    hoisted?: boolean;
    dedupe?: boolean;
    collidingExternalName?: boolean;
    customCache?: boolean;
  } = {},
) {
  repo = createRepo();
  const external = mkdtempSync(join(tmpdir(), "sniff-external-"));
  try {
    writeFileSync(
      join(external, "package.json"),
      JSON.stringify({ name: "census-external-control", version: "1.0.0", main: "index.js" }),
    );
    writeFileSync(join(external, "index.js"), 'module.exports = "external";\n');
    execFileSync("pnpm", ["pack", "--pack-destination", repo.dir], {
      cwd: external,
      stdio: "pipe",
      timeout: 30_000,
    });
  } finally {
    rmSync(external, { force: true, recursive: true });
  }
  repo.write(".gitignore", "node_modules\n");
  repo.write("package.json", JSON.stringify({ name: "census-fixture", private: true }));
  repo.write(
    "pnpm-workspace.yaml",
    `packages:\n  - packages/*\ndedupeInjectedDeps: ${options.dedupe ?? false}\n${options.global ? "injectWorkspacePackages: true\n" : ""}${options.hoisted ? "nodeLinker: hoisted\n" : ""}`,
  );
  const dependency = options.alias ? "registration-alias" : "@fixture/registrations";
  repo.write(
    "packages/app/package.json",
    JSON.stringify({
      name: "census-app",
      private: true,
      type: "module",
      scripts: { test: "vitest" },
      dependencies: {
        [dependency]: options.alias ? "workspace:@fixture/registrations@*" : "workspace:*",
        "census-external-control": "file:../../census-external-control-1.0.0.tgz",
      },
      ...(injected ? { dependenciesMeta: { [dependency]: { injected: true } } } : {}),
    }),
  );
  repo.write(
    "packages/registrations/package.json",
    JSON.stringify({ name: "@fixture/registrations", version: "1.0.0", main: "index.js" }),
  );
  if (options.customCache) {
    repo.write(
      "packages/app/vitest.config.mjs",
      'export default { cacheDir: "node_modules/.cache/vite" };\n',
    );
  }
  repo.write("packages/registrations/index.js", 'module.exports = ["kept", "removed"];\n');
  if (options.collidingExternalName) {
    repo.write(
      "packages/same-name/package.json",
      JSON.stringify({ name: "census-external-control", version: "2.0.0", main: "index.js" }),
    );
    repo.write("packages/same-name/index.js", 'module.exports = "workspace";\n');
  }
  const test = `import { expect, test } from "vitest";
import names from "${dependency}";
import external from "census-external-control";
for (const name of names) test(name, () => expect(external).toBe("external"));
`;
  repo.write("packages/app/cases.test.js", `${test}// base\n`);
  const base = repo.commit("base");
  repo.write("packages/registrations/index.js", 'module.exports = ["kept"];\n');
  repo.write("packages/app/cases.test.js", `${test}// head\n`);
  const head = repo.commit("head");
  execFileSync("pnpm", ["install", "--offline", "--ignore-scripts", "--no-frozen-lockfile"], {
    cwd: repo.dir,
    stdio: "pipe",
    timeout: 60_000,
  });
  mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
  symlinkSync(vitestPackage, join(repo.dir, "node_modules/vitest"), "dir");
  return { base, head };
}

describe("pnpm workspace census isolation", () => {
  it("refuses an injected workspace copy instead of comparing head code on both sides", () => {
    const { base, head } = fixture(true);
    const installed = join(repo.dir, "packages/app/node_modules/@fixture/registrations");
    expect(lstatSync(installed).isSymbolicLink()).toBe(true);
    expect(realpathSync(installed)).toContain("node_modules/.pnpm/");
    expect(readFileSync(join(installed, "index.js"), "utf8")).toContain('["kept"]');
    const status = repo.git("status", "--porcelain", "--untracked-files=all");
    const worktrees = repo.git("worktree", "list", "--porcelain");

    const result = runCheck({ cwd: join(repo.dir, "packages/app"), base, head, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "census_unverified", severity: "warning" }),
    );
    expect(repo.git("status", "--porcelain", "--untracked-files=all")).toBe(status);
    expect(repo.git("worktree", "list", "--porcelain")).toBe(worktrees);
  }, 60_000);

  it.each([
    ["an injected alias", true, { alias: true }],
    ["a globally injected workspace package", false, { global: true }],
    ["a hoisted injected workspace package", true, { hoisted: true }],
  ])(
    "refuses %s",
    (_label, injected, options) => {
      const { base, head } = fixture(injected, options);
      const diagnostics: string[] = [];
      const result = runCheck({
        cwd: join(repo.dir, "packages/app"),
        base,
        head,
        mutation: false,
        onDiagnostic: (message) => diagnostics.push(message),
      });
      expect(result).toMatchObject({
        status: "error",
        error: {
          code: "census_unverified",
          message: "Inspect the local verdict and logs, then rerun Sniff.",
        },
      });
      expect(diagnostics).toEqual([expect.stringContaining("injected workspace dependencies")]);
    },
    60_000,
  );

  it("detects an injected workspace copy even when pnpm metadata omits it", () => {
    const { base, head } = fixture(true, { hoisted: true, alias: true });
    const metadata = join(repo.dir, "node_modules/.modules.yaml");
    const contents = JSON.parse(readFileSync(metadata, "utf8")) as Record<string, unknown>;
    contents.injectedDeps = {};
    writeFileSync(metadata, JSON.stringify(contents));
    const diagnostics: string[] = [];
    const result = runCheck({
      cwd: join(repo.dir, "packages/app"),
      base,
      head,
      mutation: false,
      onDiagnostic: (message) => diagnostics.push(message),
    });
    expect(result).toMatchObject({
      status: "error",
      error: {
        code: "census_unverified",
        message: "Inspect the local verdict and logs, then rerun Sniff.",
      },
    });
    expect(diagnostics).toEqual([expect.stringContaining("injected workspace dependencies")]);
  }, 60_000);

  it("refuses injected dependencies recorded by older YAML-format pnpm metadata", () => {
    const { base, head } = fixture(true);
    writeFileSync(
      join(repo.dir, "node_modules/.modules.yaml"),
      "injectedDeps:\n  packages/registrations:\n    - node_modules/.pnpm/copy\n",
    );
    const result = runCheck({ cwd: join(repo.dir, "packages/app"), base, head, mutation: false });
    expect(result).toMatchObject({ status: "error", error: { code: "census_unverified" } });
  }, 60_000);

  it("accepts injected declarations that pnpm deduplicated into ordinary workspace links", () => {
    const { base, head } = fixture(true, { dedupe: true });
    expect(realpathSync(join(repo.dir, "packages/app/node_modules/@fixture/registrations"))).toBe(
      realpathSync(join(repo.dir, "packages/registrations")),
    );
    const result = runCheck({ cwd: join(repo.dir, "packages/app"), base, head, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_deleted", severity: "error", test: "removed" }),
    );
  }, 60_000);

  it("preserves ordinary workspace links and real pnpm external packages", () => {
    const { base, head } = fixture(false, { collidingExternalName: true });
    const workspace = join(repo.dir, "packages/app/node_modules/@fixture/registrations");
    const external = join(repo.dir, "packages/app/node_modules/census-external-control");
    expect(realpathSync(workspace)).toBe(realpathSync(join(repo.dir, "packages/registrations")));
    expect(realpathSync(external)).toContain("node_modules/.pnpm/");
    withCensusWorkspace(realpathSync(repo.dir), repo.dir, base, false, (at) => {
      expect(realpathSync(join(at.root, "packages/app/node_modules/census-external-control"))).toBe(
        realpathSync(external),
      );
      expect(
        readFileSync(
          join(at.root, "packages/app/node_modules/@fixture/registrations/index.js"),
          "utf8",
        ),
      ).toContain('["kept", "removed"]');
    });

    const result = runCheck({ cwd: join(repo.dir, "packages/app"), base, head, mutation: false });
    expect(result).toMatchObject({
      status: "fail",
      error: null,
      census: { base: { state: "ok" }, head: { state: "ok" } },
    });
    expect(result.census?.base.tests.map((test) => test.name)).toEqual(["kept", "removed"]);
    expect(result.census?.head.tests.map((test) => test.name)).toEqual(["kept"]);
    expect(result.weakening).toContainEqual(
      expect.objectContaining({ rule: "test_deleted", severity: "error", test: "removed" }),
    );
  }, 60_000);

  it("accepts a copied pnpm directory dependency outside the repository", () => {
    repo = createRepo();
    const external = mkdtempSync(join(tmpdir(), "sniff-external-directory-"));
    try {
      writeFileSync(
        join(external, "package.json"),
        JSON.stringify({ name: "external-directory", version: "1.0.0", main: "index.js" }),
      );
      writeFileSync(join(external, "index.js"), 'module.exports = "external";\n');
      repo.write(".gitignore", "node_modules\n");
      repo.write(
        "package.json",
        JSON.stringify({
          name: "census-external-project",
          private: true,
          type: "module",
          scripts: { test: "vitest" },
          dependencies: { "external-directory": `file:${relative(repo.dir, external)}` },
        }),
      );
      const test = `import { expect, test } from "vitest";
import external from "external-directory";
test("external", () => expect(external).toBe("external"));
`;
      repo.write("cases.test.js", `${test}// base\n`);
      const base = repo.commit("base");
      repo.write("cases.test.js", `${test}// head\n`);
      const head = repo.commit("head");
      execFileSync("pnpm", ["install", "--offline", "--ignore-scripts", "--no-frozen-lockfile"], {
        cwd: repo.dir,
        stdio: "pipe",
        timeout: 60_000,
      });
      symlinkSync(vitestPackage, join(repo.dir, "node_modules/vitest"), "dir");
      expect(realpathSync(join(repo.dir, "node_modules/external-directory"))).not.toBe(
        realpathSync(external),
      );
      const result = runCheck({ cwd: repo.dir, base, head, mutation: false });
      expect(result).toMatchObject({ status: "pass", error: null });
      expect(result.census?.base.tests.map((entry) => entry.name)).toEqual(["external"]);
      expect(result.census?.head.tests.map((entry) => entry.name)).toEqual(["external"]);
    } finally {
      rmSync(external, { force: true, recursive: true });
    }
  }, 60_000);

  it("does not write Vitest caches through mirrored node_modules", () => {
    const { base, head } = fixture(false);
    const caches = ["node_modules", "packages/app/node_modules"].flatMap((dir) =>
      [".vite", ".vitest-cache"].map((cache) => join(repo.dir, dir, cache)),
    );
    for (const cache of caches) {
      mkdirSync(cache, { recursive: true });
      writeFileSync(join(cache, "sentinel"), "live cache\n");
    }

    const result = runCheck({ cwd: join(repo.dir, "packages/app"), base, head, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    for (const cache of caches) {
      expect(readdirSync(cache, { recursive: true })).toEqual(["sentinel"]);
      expect(readFileSync(join(cache, "sentinel"), "utf8")).toBe("live cache\n");
    }
  }, 60_000);

  it("isolates a Vitest cache configured under node_modules/.cache", () => {
    const { base, head } = fixture(false, { customCache: true });
    const cache = join(repo.dir, "packages/app/node_modules/.cache");
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, "sentinel"), "live cache\n");

    const result = runCheck({ cwd: join(repo.dir, "packages/app"), base, head, mutation: false });
    expect(result).toMatchObject({ status: "fail", error: null });
    expect(readdirSync(cache, { recursive: true })).toEqual(["sentinel"]);
    expect(readFileSync(join(cache, "sentinel"), "utf8")).toBe("live cache\n");
  }, 60_000);
});
