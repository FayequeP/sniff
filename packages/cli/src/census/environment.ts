import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, posix, relative } from "node:path";
import { parse } from "yaml";
import type { TestScript } from "./script.js";

const NPMRC_KEYS = new Set([
  "registry",
  "prefix",
  "globalconfig",
  "userconfig",
  "python",
  "unsafe-perm",
  "umask",
  "init-module",
  "always-auth",
  "strict-ssl",
  "ca",
  "cafile",
  "cert",
  "key",
  "proxy",
  "https-proxy",
  "noproxy",
  "no-proxy",
  "local-address",
  "maxsockets",
  "fetch-retries",
  "fetch-retry-factor",
  "fetch-retry-mintimeout",
  "fetch-retry-maxtimeout",
  "fetch-timeout",
  "prefer-offline",
  "prefer-online",
  "offline",
  "cache",
  "audit",
  "audit-level",
  "fund",
  "update-notifier",
  "loglevel",
  "progress",
  "save",
  "save-exact",
  "save-prefix",
  "package-lock",
  "package-lock-only",
  "lockfile-version",
  "engine-strict",
  "legacy-peer-deps",
  "strict-peer-deps",
  "install-strategy",
  "install-links",
  "include",
  "omit",
  "ignore-scripts",
  "foreground-scripts",
  "bin-links",
  "git-tag-version",
  "sign-git-tag",
  "tag-version-prefix",
  "message",
  "access",
  "provenance",
  "init-author-name",
  "init-author-email",
  "init-author-url",
  "init-license",
  "init-version",
  "auto-install-peers",
  "strict-peer-dependencies",
  "shamefully-hoist",
  "public-hoist-pattern",
  "hoist",
  "hoist-pattern",
  "hoist-workspace-packages",
  "node-linker",
  "link-workspace-packages",
  "prefer-workspace-packages",
  "shared-workspace-lockfile",
  "save-workspace-protocol",
  "inject-workspace-packages",
  "dedupe-peer-dependents",
  "dedupe-direct-deps",
  "dedupe-injected-deps",
  "resolution-mode",
  "resolve-peers-from-workspace-root",
  "store-dir",
  "virtual-store-dir",
  "virtual-store-dir-max-length",
  "package-import-method",
  "lockfile",
  "prefer-frozen-lockfile",
  "ignore-workspace-root-check",
  "enable-pre-post-scripts",
  "side-effects-cache",
  "child-concurrency",
  "network-concurrency",
  "verify-store-integrity",
  "git-checks",
  "publish-branch",
  "minimum-release-age",
  "trust-policy",
  "strict-dep-builds",
  "manage-package-manager-versions",
  "package-manager-strict",
  "package-manager-strict-version",
]);
const WORKSPACE_KEYS = new Set([
  "packages",
  "catalog",
  "catalogs",
  "catalogMode",
  "cleanupUnusedCatalogs",
  "onlyBuiltDependencies",
  "onlyBuiltDependenciesFile",
  "ignoredBuiltDependencies",
  "neverBuiltDependencies",
  "allowBuilds",
  "strictDepBuilds",
  "overrides",
  "patchedDependencies",
  "allowNonAppliedPatches",
  "allowUnusedPatches",
  "peerDependencyRules",
  "packageExtensions",
  "allowedDeprecatedVersions",
  "auditConfig",
  "updateConfig",
  "supportedArchitectures",
  "ignoredOptionalDependencies",
  "linkWorkspacePackages",
  "preferWorkspacePackages",
  "sharedWorkspaceLockfile",
  "saveWorkspaceProtocol",
  "injectWorkspacePackages",
  "dedupePeerDependents",
  "dedupeDirectDeps",
  "dedupeInjectedDeps",
  "autoInstallPeers",
  "strictPeerDependencies",
  "resolvePeersFromWorkspaceRoot",
  "shamefullyHoist",
  "publicHoistPattern",
  "hoist",
  "hoistPattern",
  "hoistWorkspacePackages",
  "nodeLinker",
  "savePrefix",
  "saveExact",
  "minimumReleaseAge",
  "minimumReleaseAgeExclude",
  "trustPolicy",
  "trustPolicyExclude",
  "blockExoticSubdeps",
  "resolutionMode",
  "registry",
  "storeDir",
  "virtualStoreDir",
  "virtualStoreDirMaxLength",
  "packageImportMethod",
  "lockfile",
  "preferFrozenLockfile",
  "ignoreWorkspaceRootCheck",
  "engineStrict",
  "enablePrePostScripts",
  "gitChecks",
  "publishBranch",
  "sideEffectsCache",
  "childConcurrency",
  "networkConcurrency",
  "verifyStoreIntegrity",
  "managePackageManagerVersions",
  "packageManagerStrict",
  "packageManagerStrictVersion",
]);
const PNPM_FIELD_KEYS = new Set([
  "overrides",
  "patchedDependencies",
  "allowNonAppliedPatches",
  "onlyBuiltDependencies",
  "onlyBuiltDependenciesFile",
  "ignoredBuiltDependencies",
  "neverBuiltDependencies",
  "peerDependencyRules",
  "packageExtensions",
  "allowedDeprecatedVersions",
  "auditConfig",
  "updateConfig",
  "supportedArchitectures",
  "ignoredOptionalDependencies",
]);
const YARN_FILES = ["yarn.lock", ".yarnrc", ".yarnrc.yml", ".pnp.cjs", ".env.yarn"];

type Manifest = Record<string, unknown>;

const refuse = (message: string): never => {
  throw new Error(message);
};
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function npmrcKeys(file: string): string[] {
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^[;#]/.test(line))
    .map((line) => (line.split("=")[0] as string).trim().toLowerCase().replace(/_/g, "-"));
}

function checkNpmrc(file: string, label: string): void {
  if (!existsSync(file)) return;
  for (const key of npmrcKeys(file)) {
    if (!NPMRC_KEYS.has(key) && !key.startsWith("//") && !/^@[^:]+:registry$/.test(key))
      refuse(
        `${label} sets \`${key}\`, which npm can apply to the test run and Sniff does not reproduce`,
      );
  }
}

function userConfigFiles(): string[] {
  const home = homedir();
  const env = process.env;
  const prefix =
    env.npm_config_prefix ??
    (process.platform === "win32" ? dirname(process.execPath) : dirname(dirname(process.execPath)));
  const pnpmDirs = [
    join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "pnpm"),
    join(home, "Library", "Preferences", "pnpm"),
    ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "pnpm", "config")] : []),
  ];
  return [
    env.npm_config_userconfig ?? env.NPM_CONFIG_USERCONFIG ?? join(home, ".npmrc"),
    env.npm_config_globalconfig ?? env.NPM_CONFIG_GLOBALCONFIG ?? join(prefix, "etc", "npmrc"),
    ...pnpmDirs.map((dir) => join(dir, "rc")),
  ];
}

function unixify(ref: string): string {
  return ref.replace(/\\|:/g, "/");
}

function binValue(manifest: Manifest): unknown {
  const { bin, name } = manifest;
  if (!bin) {
    if (isObject(manifest.directories) && manifest.directories.bin)
      refuse(
        "The package sets `directories.bin`, which npm expands in a way Sniff does not reproduce",
      );
    return undefined;
  }
  if (Array.isArray(bin) || (typeof bin !== "string" && !isObject(bin)))
    refuse("The package sets `bin` in a form Sniff does not reproduce");
  if (typeof bin === "string" && typeof name !== "string") return bin;
  const entries =
    typeof bin === "string" ? { [name as string]: bin } : (bin as Record<string, unknown>);
  const result: Record<string, string> = {};
  for (const [key, target] of Object.entries(entries)) {
    if (typeof target !== "string") continue;
    const secure = (ref: string) => {
      const value = unixify(posix.join(".", posix.join("/", unixify(ref))));
      return value.startsWith("./") ? "" : value;
    };
    const base = posix.basename(secure(key));
    const resolved = secure(target);
    if (!base || !resolved) continue;
    result[base] = resolved;
  }
  return result;
}

function packageVariables(value: unknown, prefix: string, env: NodeJS.ProcessEnv): void {
  if (value === undefined) return;
  if (value === null || value === false) env[prefix] = "";
  else if (Array.isArray(value))
    value.forEach((item, index) => {
      packageVariables(item, `${prefix}_${index}`, env);
    });
  else if (isObject(value))
    for (const [key, item] of Object.entries(value))
      packageVariables(item, `${prefix}_${key}`, env);
  else env[prefix] = String(value);
}

export function launchEnvironment(
  root: string,
  cwd: string,
  script: TestScript,
): NodeJS.ProcessEnv {
  const packagePath = join(cwd, "package.json");
  const manifest: Manifest = existsSync(packagePath)
    ? (JSON.parse(readFileSync(packagePath, "utf8")) as Manifest)
    : {};
  if (manifest.config !== undefined)
    refuse(
      "The package sets `config`, which npm passes to the tests as npm_package_config_* variables",
    );
  if (isObject(manifest.pnpm))
    for (const key of Object.keys(manifest.pnpm))
      if (!PNPM_FIELD_KEYS.has(key))
        refuse(
          `The package sets \`pnpm.${key}\`, which pnpm can apply to the test run and Sniff does not reproduce`,
        );
  if (isObject(manifest.devEngines) && manifest.devEngines.runtime !== undefined)
    refuse(
      "The package sets `devEngines.runtime`, which can change the Node.js that runs the tests",
    );
  const directories: string[] = [];
  for (let dir = cwd; ; dir = dirname(dir)) {
    directories.push(dir);
    if (dir === root || dir === dirname(dir)) break;
  }
  for (const dir of directories) {
    const yarn = YARN_FILES.find((file) => existsSync(join(dir, file)));
    const manager = dir === cwd ? manifest.packageManager : undefined;
    if (yarn || (typeof manager === "string" && manager.startsWith("yarn@")))
      refuse(
        `The project uses Yarn (${yarn ?? "packageManager"}), whose script environment Sniff does not reproduce`,
      );
    if (existsSync(join(dir, "bunfig.toml")))
      refuse("The project has bunfig.toml, which can change how Bun runs the test script");
    checkNpmrc(join(dir, ".npmrc"), relative(root, join(dir, ".npmrc")));
    const workspace = join(dir, "pnpm-workspace.yaml");
    if (existsSync(workspace)) {
      const settings: unknown = parse(readFileSync(workspace, "utf8"));
      for (const key of isObject(settings) ? Object.keys(settings) : [])
        if (!WORKSPACE_KEYS.has(key))
          refuse(
            `${relative(root, workspace) || "pnpm-workspace.yaml"} sets \`${key}\`, which pnpm can apply to the test run and Sniff does not reproduce`,
          );
    }
  }
  for (const file of userConfigFiles())
    checkNpmrc(file, `The user or global configuration ${file}`);
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(?:npm|pnpm)_config_node_options$/i.test(key) && value)
      refuse(`The environment sets ${key}, which npm applies to the test run as NODE_OPTIONS`);
    if (!/^(?:npm_|pnpm_|INIT_CWD$|PNPM_SCRIPT_SRC_DIR$|PROJECT_CWD$|NODE$)/i.test(key))
      env[key] = value;
  }
  const bins = ancestors(cwd).map((dir) => join(dir, "node_modules", ".bin"));
  for (const key of Object.keys(env).filter((key) => /^path$/i.test(key)))
    env[key] = [...bins, env[key]].join(delimiter);
  env.INIT_CWD = cwd;
  env.NODE = process.execPath;
  env.npm_node_execpath = process.execPath;
  const scripts = isObject(manifest.scripts) ? manifest.scripts : {};
  const body = script.event === undefined ? undefined : scripts[script.event];
  if (script.event === undefined || typeof body !== "string") return env;
  env.npm_lifecycle_event = script.event;
  env.npm_lifecycle_script = body;
  env.npm_package_json = packagePath;
  packageVariables(manifest.name, "npm_package_name", env);
  packageVariables(manifest.version, "npm_package_version", env);
  packageVariables(manifest.engines, "npm_package_engines", env);
  packageVariables(binValue(manifest), "npm_package_bin", env);
  return env;
}

function ancestors(start: string): string[] {
  const result: string[] = [];
  for (let dir = start; ; dir = dirname(dir)) {
    result.push(dir);
    if (dir === dirname(dir)) return result;
  }
}
