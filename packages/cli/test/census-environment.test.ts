import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { launchEnvironment } from "../src/census/environment.js";
import { projectTestScript } from "../src/census/script.js";

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sniff-launch-env-"));
  const home = join(root, "home");
  mkdirSync(home);
  for (const key of ["HOME", "USERPROFILE", "XDG_CONFIG_HOME", "LOCALAPPDATA"])
    vi.stubEnv(key, home);
  vi.stubEnv("npm_config_userconfig", join(home, ".npmrc"));
  vi.stubEnv("npm_config_globalconfig", join(home, "npmrc"));
  vi.stubEnv("npm_config_node_options", "");
  vi.stubEnv("NPM_CONFIG_NODE_OPTIONS", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function write(file: string, text: string) {
  mkdirSync(join(root, file, ".."), { recursive: true });
  writeFileSync(join(root, file), text);
}

function launch(manifest: Record<string, unknown>, dir = "packages/app") {
  write(join(dir, "package.json"), JSON.stringify(manifest));
  return () => projectTestScript(root, join(root, dir), "jest");
}

describe("package-manager launch environment", () => {
  it("reproduces npm's environment for the script that runs the runner", () => {
    vi.stubEnv("npm_lifecycle_event", "sniff");
    vi.stubEnv("npm_package_config_locale", "fr");
    vi.stubEnv("INIT_CWD", "/elsewhere");
    write(
      ".npmrc",
      "registry=https://registry.npmjs.org/\n//registry.npmjs.org/:_authToken=x\n@scope:registry=https://npm.example/\n",
    );
    const cwd = join(root, "packages/app");
    const { env, event } = launch({
      name: "@scope/app",
      version: "1.2.3",
      engines: { node: ">=20" },
      bin: "./bin/cli.js",
      scripts: { test: "npm run unit", unit: "jest --ci" },
    })();
    expect(event).toBe("unit");
    expect(env).toMatchObject({
      npm_lifecycle_event: "unit",
      npm_lifecycle_script: "jest --ci",
      npm_package_json: join(cwd, "package.json"),
      npm_package_name: "@scope/app",
      npm_package_version: "1.2.3",
      npm_package_engines_node: ">=20",
      npm_package_bin_app: "bin/cli.js",
      INIT_CWD: cwd,
      NODE: process.execPath,
      npm_node_execpath: process.execPath,
    });
    expect(env).not.toHaveProperty("npm_package_config_locale");
    const path = Object.entries(env).find(([key]) => /^path$/i.test(key))?.[1] ?? "";
    expect(path.split(delimiter).slice(0, 3)).toEqual([
      join(cwd, "node_modules", ".bin"),
      join(root, "packages", "node_modules", ".bin"),
      join(root, "node_modules", ".bin"),
    ]);
  });

  it("sets the lifecycle event of a direct test script", () => {
    expect(launch({ scripts: { test: "jest" } })().env).toMatchObject({
      npm_lifecycle_event: "test",
      npm_lifecycle_script: "jest",
    });
  });

  it.each([
    [{ config: { locale: "fr" }, scripts: { test: "jest" } }, "sets `config`"],
    [
      { pnpm: { executionEnv: { nodeVersion: "22" } }, scripts: { test: "jest" } },
      "`pnpm.executionEnv`",
    ],
    [
      { devEngines: { runtime: { name: "node" } }, scripts: { test: "jest" } },
      "`devEngines.runtime`",
    ],
    [{ packageManager: "yarn@4.5.0", scripts: { test: "jest" } }, "uses Yarn"],
    [{ bin: ["a.js"], scripts: { test: "jest" } }, "`bin` in a form"],
  ])("refuses a package setting npm or pnpm applies to the run: %j", (manifest, reason) => {
    expect(launch(manifest)).toThrow(reason);
  });

  it.each([
    [".npmrc", "node-options=--conditions=alt\n", "sets `node-options`"],
    ["packages/app/.npmrc", "script-shell=/bin/zsh\n", "sets `script-shell`"],
    [".npmrc", "locale=fr\n", "sets `locale`"],
    ["home/.npmrc", "node-options=--require ./preload.cjs\n", "The user or global configuration"],
    [
      "pnpm-workspace.yaml",
      "packages: [packages/*]\nnodeOptions: --conditions=alt\n",
      "sets `nodeOptions`",
    ],
    ["yarn.lock", "", "uses Yarn (yarn.lock)"],
    ["bunfig.toml", "[run]\nbun = true\n", "bunfig.toml"],
    ["packages/app/.env.yarn", "LOCALE=fr\n", "uses Yarn (.env.yarn)"],
  ])("refuses %s with runtime settings", (file, text, reason) => {
    write(file, text);
    expect(launch({ scripts: { test: "jest" } })).toThrow(reason);
  });

  it("accepts install-only pnpm workspace settings", () => {
    write(
      "pnpm-workspace.yaml",
      "packages: [packages/*]\ncatalog:\n  jest: ^30.0.0\nonlyBuiltDependencies: [esbuild]\n",
    );
    write(".npmrc", "auto-install-peers=true\nshamefully-hoist=true\n");
    expect(launch({ scripts: { test: "jest" } })().event).toBe("test");
  });

  it("refuses node-options set in the environment", () => {
    vi.stubEnv("npm_config_node_options", "--conditions=alt");
    expect(launch({ scripts: { test: "jest" } })).toThrow(/npm_config_node_options/i);
  });

  it("scrubs inherited npm variables without inventing a lifecycle when there is no test script", () => {
    vi.stubEnv("npm_lifecycle_event", "sniff");
    write("packages/app/package.json", "{}");
    const env = launchEnvironment(root, join(root, "packages/app"), {
      runner: "jest",
      projects: [],
    });
    expect(env).not.toHaveProperty("npm_lifecycle_event");
  });
});
