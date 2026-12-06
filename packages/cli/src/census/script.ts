import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

export type ScriptRunner = "vitest" | "jest" | "mocha";
export type Equivalence = "auto" | "native" | "off";

export interface TestScript {
  runner: ScriptRunner;
  config?: string;
  ci?: boolean;
  projects: string[];
  root?: string;
  dir?: string;
  args?: string[];
  requires?: string[];
  witness?: true;
}

type Scripts = Record<string, unknown>;
type Leaf =
  | { runner: ScriptRunner; args: string[]; glob?: boolean }
  | { tool: string; unsupported?: string }
  | { launch: string };

const LAUNCHERS = new Set([
  "npm",
  "npx",
  "pnpm",
  "pnpx",
  "yarn",
  "yarnpkg",
  "nr",
  "ni",
  "bun",
  "bunx",
  "corepack",
  "run-s",
  "run-p",
  "npm-run-all",
  "npm-run-all2",
  "cross-env",
  "dotenv",
  "env",
]);
const TOOLS = new Set([
  "tsc",
  "vue-tsc",
  "tsd",
  "tstyche",
  "eslint",
  "oxlint",
  "biome",
  "prettier",
  "oxfmt",
  "dprint",
  "stylelint",
  "publint",
  "attw",
  "knip",
  "flow",
  "rollup",
  "tsup",
  "tsdown",
  "obuild",
  "unbuild",
  "esbuild",
  "tshy",
  "rimraf",
  "shx",
]);
const UNSUPPORTED: Record<string, string | null> = {
  node: "--test",
  tsx: "--test",
  bun: "test",
  deno: "test",
  vp: "test",
  playwright: "test",
  ava: null,
  tap: null,
  tape: null,
  uvu: null,
  jasmine: null,
  karma: null,
  wtr: null,
  "web-test-runner": null,
  cypress: null,
  mochify: null,
};

const COVERAGE: Record<string, { booleans: Set<string>; commands: Set<string> }> = {
  c8: {
    booleans: new Set([
      "all",
      "excludeNodeModules",
      "excludeAfterRemap",
      "a",
      "skipFull",
      "checkCoverage",
      "perFile",
      "100",
      "clean",
      "omitRelative",
      "allowExternal",
      "mergeAsync",
      "experimentalMonocart",
      "help",
      "version",
    ]),
    commands: new Set(["report", "check-coverage"]),
  },
  nyc: {
    booleans: new Set([
      "silent",
      "s",
      "all",
      "a",
      "cache",
      "c",
      "clean",
      "eager",
      "babelCache",
      "useSpawnWrap",
      "hookRequire",
      "hookRunInContext",
      "hookRunInThisContext",
      "checkCoverage",
      "perFile",
      "skipEmpty",
      "skipFull",
      "showProcessTree",
      "excludeNodeModules",
      "excludeAfterRemap",
      "autoWrap",
      "esModules",
      "compact",
      "preserveComments",
      "produceSourceMap",
      "sourceMap",
      "instrument",
      "inPlace",
      "exitOnError",
      "delete",
      "completeCopy",
      "h",
      "help",
      "version",
    ]),
    commands: new Set(["report", "check-coverage", "instrument", "merge"]),
  },
};

const NPM_FLAGS = new Set(["--yes", "-y", "--no"]);
const BUNX_FLAGS = new Set(["--no-install", "--no", "--no-yes", "-n", "--silent", "--verbose"]);
const NO_FLAGS = new Set<string>();
const EXEC: Record<
  string,
  {
    options: Set<string>;
    separator?: "optional" | "required";
    strict?: true;
    downloads?: true;
    shorthand?: true;
  }
> = {
  npx: { options: NPM_FLAGS, separator: "optional", strict: true },
  "npm exec": { options: NPM_FLAGS, separator: "required", strict: true },
  "npm x": { options: NPM_FLAGS, separator: "required", strict: true },
  bunx: { options: BUNX_FLAGS, separator: "optional", strict: true },
  "pnpm exec": { options: NO_FLAGS },
  "yarn exec": { options: NO_FLAGS },
  "yarnpkg exec": { options: NO_FLAGS },
  "cross-env": { options: NO_FLAGS },
  "pnpm <bin>": { options: NO_FLAGS, shorthand: true },
  "yarn <bin>": { options: NO_FLAGS, shorthand: true },
  "yarnpkg <bin>": { options: NO_FLAGS, shorthand: true },
  pnpx: { options: NO_FLAGS, downloads: true },
  "pnpm dlx": { options: NO_FLAGS, downloads: true },
  "yarn dlx": { options: NO_FLAGS, downloads: true },
  "yarnpkg dlx": { options: NO_FLAGS, downloads: true },
};
// Built-in commands and aliases, from source: pnpm 9.15.9, 10.34.9 and 11.29.0 (every
// `commandNames` list, plus the npm pass-through list in pnpm/src/pnpm.ts before 11), and the
// 11.29.0 Rust CLI (pnpm/crates/cli/src/cli_args/cli_command/commands.rs: every `CliCommand`
// subcommand name and alias).
const PNPM_COMMANDS = new Set([
  "access",
  "add",
  "adduser",
  "approve",
  "approve-builds",
  "audit",
  "bin",
  "bugs",
  "c",
  "cache",
  "cat-file",
  "cat-index",
  "catalog",
  "change",
  "ci",
  "clean",
  "clean-install",
  "completion",
  "completion-server",
  "config",
  "create",
  "dedupe",
  "deploy",
  "deprecate",
  "dislink",
  "dist-tag",
  "dist-tags",
  "dlx",
  "docs",
  "doctor",
  "edit",
  "env",
  "exec",
  "fetch",
  "find",
  "find-hash",
  "fund",
  "get",
  "help",
  "home",
  "i",
  "ic",
  "ignored-builds",
  "import",
  "info",
  "init",
  "install",
  "install-clean",
  "install-test",
  "issues",
  "it",
  "la",
  "lane",
  "licences",
  "licenses",
  "link",
  "list",
  "ll",
  "ln",
  "login",
  "logout",
  "ls",
  "m",
  "multi",
  "outdated",
  "owner",
  "owners",
  "pack",
  "pack-app",
  "patch",
  "patch-commit",
  "patch-remove",
  "peers",
  "permissions",
  "ping",
  "pipeline",
  "pkg",
  "prefix",
  "profile",
  "prune",
  "publish",
  "purge",
  "rb",
  "rebuild",
  "recursive",
  "remove",
  "repo",
  "restart",
  "rm",
  "root",
  "rt",
  "run",
  "run-script",
  "runtime",
  "s",
  "sbom",
  "se",
  "search",
  "self-update",
  "server",
  "set",
  "set-script",
  "setup",
  "shim",
  "show",
  "ss",
  "stage",
  "star",
  "stars",
  "start",
  "stop",
  "store",
  "t",
  "tasks",
  "team",
  "test",
  "token",
  "tst",
  "un",
  "undeprecate",
  "uni",
  "uninstall",
  "unlink",
  "unpublish",
  "unstar",
  "up",
  "update",
  "upgrade",
  "v",
  "version",
  "view",
  "whoami",
  "why",
  "with",
  "xmas",
]);
// Yarn 1.22.22 (src/cli/commands/index.js, aliases.js and `set version`) and Yarn 4.19.0
// (the first word of every command path in the standard plugin bundle).
const YARN_COMMANDS = new Set([
  "access",
  "add",
  "audit",
  "autoclean",
  "bin",
  "cache",
  "check",
  "config",
  "constraints",
  "create",
  "dedupe",
  "dlx",
  "exec",
  "explain",
  "generate-lock-entry",
  "generateLockEntry",
  "global",
  "help",
  "import",
  "info",
  "init",
  "install",
  "licenses",
  "link",
  "list",
  "lockfile",
  "login",
  "logout",
  "node",
  "npm",
  "outdated",
  "owner",
  "pack",
  "patch",
  "patch-commit",
  "plugin",
  "policies",
  "prune",
  "publish",
  "rebuild",
  "remove",
  "run",
  "search",
  "set",
  "stage",
  "tag",
  "team",
  "unlink",
  "unplug",
  "up",
  "upgrade",
  "upgrade-interactive",
  "upgradeInteractive",
  "version",
  "versions",
  "why",
  "workspace",
  "workspaces",
]);
const SCRIPT_COMMANDS = new Set(["test", "t", "tst", "run", "run-script", "rum", "urn"]);

interface FlagTable {
  pass: Record<string, keyof Omit<TestScript, "runner">>;
  values: Set<string>;
  booleans: Set<string>;
  subcommands: Set<string>;
}

const FLAGS: Record<Exclude<ScriptRunner, "mocha">, FlagTable> = {
  vitest: {
    pass: {
      config: "config",
      c: "config",
      project: "projects",
      p: "projects",
      root: "root",
      r: "root",
      dir: "dir",
    },
    values: new Set(["reporter", "outputFile", "maxWorkers", "minWorkers"]),
    booleans: new Set([
      "run",
      "coverage",
      "silent",
      "passWithNoTests",
      "color",
      "hideSkippedTests",
      "fileParallelism",
    ]),
    subcommands: new Set(["run"]),
  },
  jest: {
    pass: { config: "config", c: "config", rootDir: "root" },
    values: new Set([
      "maxWorkers",
      "w",
      "reporters",
      "coverageReporters",
      "coverageDirectory",
      "outputFile",
    ]),
    booleans: new Set([
      "coverage",
      "collectCoverage",
      "verbose",
      "silent",
      "runInBand",
      "i",
      "passWithNoTests",
      "colors",
      "logHeapUsage",
      "detectOpenHandles",
      "forceExit",
      "cache",
      "watchman",
      "json",
    ]),
    subcommands: new Set(),
  },
};

class Refusal extends Error {}

const refuse = (message: string): never => {
  throw new Refusal(message);
};

const globTokens = new WeakMap<string[], Set<number>>();

function slice(tokens: string[], start: number, end?: number): string[] {
  const items = tokens.slice(start, end);
  const globs = globTokens.get(tokens);
  if (globs)
    globTokens.set(
      items,
      new Set(
        [...globs]
          .filter((index) => index >= start && (end === undefined || index < end))
          .map((index) => index - start),
      ),
    );
  return items;
}

export function tokenizeScript(script: string): string[] {
  const tokens: string[] = [];
  const globs = new Set<number>();
  let current = "";
  let started = false;
  let glob = false;
  const push = () => {
    tokens.push(current);
    if (glob) globs.add(tokens.length - 1);
    glob = false;
  };
  for (let index = 0; index < script.length; index++) {
    const char = script[index] as string;
    if (char === "'" || char === '"') {
      const end = script.indexOf(char, index + 1);
      if (end < 0) refuse("has an unterminated quote");
      const quoted = script.slice(index + 1, end);
      if (char === '"' && /[\\$`]/.test(quoted)) refuse("uses shell expansion inside quotes");
      current += quoted;
      started = true;
      index = end;
    } else if (/\s/.test(char)) {
      if (started) push();
      current = "";
      started = false;
    } else if (char === "&" && script[index + 1] === "&") {
      if (started) push();
      tokens.push("&&");
      current = "";
      started = false;
      index++;
    } else if (/[|;&<>()$`\\]/.test(char)) {
      refuse(`uses shell syntax \`${char}\` that Sniff cannot classify`);
    } else {
      if (/[*?[\]{}~]/.test(char)) glob = true;
      current += char;
      started = true;
    }
  }
  if (started) push();
  globTokens.set(tokens, globs);
  return tokens;
}

function steps(tokens: string[]): string[][] {
  const result: string[][] = [];
  let start = 0;
  for (const [index, token] of [...tokens, "&&"].entries()) {
    if (token !== "&&") continue;
    if (index === start) refuse("has an empty command");
    result.push(slice(tokens, start, index));
    start = index + 1;
  }
  return result;
}

function unsupportedRunner(name: string, args: string[]): string | undefined {
  if (!(name in UNSUPPORTED)) return undefined;
  const marker = UNSUPPORTED[name];
  if (marker === null) return name;
  return args.includes(marker as string) ? `${name} ${marker}` : undefined;
}

const unsupportedReason = (runner: string) =>
  `runs \`${runner}\`, which Sniff's census does not support`;

function classify(step: string[]): Leaf {
  const [command = "", ...args] = step;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(command))
    refuse(`sets the environment variable ${command.split("=")[0]}`);
  const name = command.split("/").at(-1) ?? command;
  const unsupported = unsupportedRunner(name, args);
  if (unsupported) refuse(unsupportedReason(unsupported));
  if (LAUNCHERS.has(name)) return { launch: step.join(" ") };
  const runner = name === "vitest" || name === "jest" || name === "mocha";
  const known = runner || TOOLS.has(name) || name === "vite";
  if (known && command.includes("/") && !/^(?:\.\/)?node_modules\/\.bin\/[^/]+$/.test(command))
    refuse(`runs \`${command}\` by path, which Sniff cannot verify is the installed ${name}`);
  if (runner)
    return {
      runner: name,
      args,
      glob: [...(globTokens.get(step) ?? [])].some((index) => index > 0),
    };
  if (TOOLS.has(name) || (name === "vite" && args[0] === "build")) return { tool: step.join(" ") };
  return refuse(
    `runs \`${step.join(" ")}\`, which Sniff cannot classify as a test run or a non-test step`,
  );
}

function mochaRequires(args: string[]): { kept: string[]; requires: string[] } {
  const kept: string[] = [];
  const requires: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string;
    const next = args[index + 1];
    if (arg === "--") {
      kept.push(...args.slice(index));
      break;
    }
    if (arg.startsWith("--require=")) requires.push(arg.slice("--require=".length));
    else if ((arg === "-r" || arg === "--require") && next !== undefined && !next.startsWith("-")) {
      requires.push(next);
      index++;
    } else kept.push(arg);
  }
  return { kept, requires };
}

function options(
  runner: ScriptRunner,
  args: string[],
  glob = false,
  witnessed = false,
): TestScript {
  if (runner === "mocha") {
    if (glob)
      refuse(
        "passes an unquoted glob to mocha, which shells expand differently; quote it so Mocha expands it",
      );
    if (!witnessed) return { runner, projects: [], args };
    const { kept, requires } = mochaRequires(args);
    return requires.length
      ? { runner, projects: [], args: kept, requires }
      : { runner, projects: [], args: kept };
  }
  const table = FLAGS[runner];
  const script: TestScript = { runner, projects: [] };
  let positional = 0;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string;
    if (!arg.startsWith("-")) {
      if (positional++ === 0 && index === 0 && table.subcommands.has(arg)) continue;
      refuse(`passes \`${arg}\` to ${runner}, which filters the tests it runs`);
    }
    const match = /^--?([^=]+)(?:=(.*))?$/.exec(arg);
    const raw = match?.[1] ?? "";
    const inline = match?.[2];
    const name = raw.startsWith("no-")
      ? raw.slice(3).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      : raw;
    if (runner === "vitest" && name.startsWith("coverage.")) continue;
    if (runner === "jest" && name === "ci") {
      if (inline !== undefined) refuse(`passes \`${arg}\` to jest, which Sniff cannot preserve`);
      script.ci = !raw.startsWith("no-");
      continue;
    }
    if (table.booleans.has(name)) continue;
    const value = (): string => {
      if (inline !== undefined) return inline;
      const next = args[index + 1];
      if (next === undefined || next.startsWith("-"))
        refuse(`passes \`${arg}\` to ${runner} without a value`);
      index++;
      return next as string;
    };
    if (table.values.has(name)) {
      value();
      continue;
    }
    const key = table.pass[raw];
    if (!key) refuse(`passes \`${arg}\` to ${runner}, which Sniff cannot preserve`);
    const selected = value();
    if (key === "projects") script.projects.push(selected);
    else if (script[key as "config" | "root" | "dir"] !== undefined)
      refuse(`passes \`--${raw}\` to ${runner} more than once`);
    else script[key as "config" | "root" | "dir"] = selected;
  }
  return script;
}

export function resolveTestScript(
  scripts: Scripts | undefined,
  equivalence: Equivalence = "off",
  cwd?: string,
): TestScript | { reason: string } | undefined {
  const modeled = resolveModeledScript(scripts);
  if (equivalence === "off" || modeled === undefined) return modeled;
  if (
    !("reason" in modeled) &&
    !(modeled.runner === "mocha" && mochaRequires(modeled.args ?? []).requires.length)
  )
    return equivalence === "native" ? { ...modeled, witness: true } : modeled;
  return resolveWitnessedScript(scripts as Scripts, cwd);
}

const SCRIPT_FLAGS = new Set(["--silent", "-s", "--if-present", "--quiet", "-q"]);
const SCOPE_FLAGS = new Set([
  "-w",
  "--workspace",
  "--workspaces",
  "-ws",
  "--prefix",
  "-C",
  "--dir",
  "-r",
  "--recursive",
  "--filter",
  "-F",
  "--workspace-root",
]);
const RUN_ALL_FLAGS = new Set([
  "-s",
  "-p",
  "-l",
  "-n",
  "-c",
  "--serial",
  "--sequential",
  "--parallel",
  "--print-label",
  "--print-name",
  "--continue-on-error",
  "--silent",
]);

function scriptNames(scripts: Scripts, pattern: string): string[] {
  let matches: (name: string) => boolean;
  if (pattern.length > 2 && pattern.startsWith("/") && pattern.endsWith("/")) {
    const regex = new RegExp(pattern.slice(1, -1));
    matches = (name) => regex.test(name);
  } else if (pattern.includes("*")) {
    const regex = new RegExp(
      `^${pattern
        .split(/(\*\*|\*)/)
        .map((part) =>
          part === "**"
            ? ".*"
            : part === "*"
              ? "[^:]*"
              : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"),
        )
        .join("")}$`,
    );
    matches = (name) => regex.test(name);
  } else return [pattern];
  const names = Object.keys(scripts).filter(
    (name) => typeof scripts[name] === "string" && matches(name),
  );
  if (!names.length) refuse(`selects no scripts with the pattern \`${pattern}\``);
  return names;
}

function expandScript(scripts: Scripts, name: string, stack: string[], cwd?: string): Leaf[] {
  if (stack.includes(name) || stack.length > 8) refuse(`runs the script \`${name}\` recursively`);
  const body = scripts[name];
  if (typeof body !== "string") refuse(`runs the script \`${name}\`, which is not defined`);
  const leaves: Leaf[] = [];
  for (const hook of [`pre${name}`, name, `post${name}`]) {
    const text = scripts[hook];
    if (hook !== name && text === undefined) continue;
    if (typeof text !== "string") refuse(`has a \`${hook}\` script that is not a string`);
    for (const step of steps(tokenizeScript(text as string)))
      leaves.push(...expandStep(scripts, step, [...stack, name], cwd));
  }
  return leaves;
}

function expandStep(scripts: Scripts, step: string[], stack: string[], cwd?: string): Leaf[] {
  let tokens = step;
  while (tokens[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens = slice(tokens, 1);
  const [command = "", ...args] = tokens;
  if (!command) refuse("has an empty command");
  const name = command.split("/").at(-1) ?? command;
  if (name in COVERAGE) {
    const child = coverageCommand(name, args);
    return child === undefined
      ? [{ tool: tokens.join(" ") }]
      : expandStep(scripts, slice(tokens, 1 + child), stack, cwd);
  }
  const scoped = (owned: string[]) => {
    if (owned.some((arg) => SCOPE_FLAGS.has(arg.split("=")[0] as string)))
      refuse(`runs \`${tokens.join(" ")}\` in another package or directory`);
  };
  const launcher = execLauncher(scripts, name, args);
  if (launcher) {
    const entry = EXEC[launcher] as (typeof EXEC)[string];
    if (entry.shorthand && !shorthandBinary(name, args[0] as string, cwd))
      refuse(
        `runs \`${tokens.join(" ")}\`, which ${name} can resolve to a built-in command or a workspace script before a binary; use \`${name} exec ${args[0]}\``,
      );
    const offset = launcher.includes(" ") && !entry.shorthand ? 2 : 1;
    const rest = tokens.slice(offset);
    let index =
      entry.separator === "required"
        ? rest.indexOf("--")
        : rest.findIndex((arg) => !arg.startsWith("-") || (entry.separator && arg === "--"));
    if (index < 0) index = rest.length;
    const prefix = rest.slice(0, index);
    const separated = rest[index] === "--";
    const child = slice(tokens, offset + index + (separated ? 1 : 0));
    scoped(prefix);
    if (entry.downloads)
      refuse(
        `runs \`${tokens.join(" ")}\`, which downloads a package instead of running the installed one`,
      );
    const unparsed =
      prefix.some((arg) => !entry.options.has(arg)) ||
      (entry.separator === "required" && !separated) ||
      (!separated && prefix.length > 0 && ["true", "false", "null"].includes(child[0] ?? ""));
    if (entry.strict && unparsed)
      refuse(
        `runs \`${tokens.join(" ")}\` with ${launcher} arguments Sniff can't parse unambiguously`,
      );
    if (!child.length || unparsed)
      refuse(`runs \`${tokens.join(" ")}\`, whose command Sniff cannot resolve`);
    return expandStep(scripts, child, stack, cwd);
  }
  if (args.includes("--") && name !== "npm") refuse(`forwards arguments through \`${name}\``);
  const runner = name === "vitest" || name === "jest" || name === "mocha";
  if (!runner) scoped(args.includes("--") ? args.slice(0, args.indexOf("--")) : args);
  const named = (rest: string[]) => {
    const names = rest.filter((arg) => !SCRIPT_FLAGS.has(arg));
    if (names.length !== 1 || names[0]?.startsWith("-"))
      refuse(`runs \`${tokens.join(" ")}\`, whose script selection Sniff cannot resolve`);
    return scriptNames(scripts, names[0] as string).flatMap((script) =>
      expandScript(scripts, script, stack, cwd),
    );
  };
  if (name === "nr") return named(args);
  if (["run-s", "run-p", "npm-run-all", "npm-run-all2"].includes(name)) {
    const names = args.filter((arg) => !RUN_ALL_FLAGS.has(arg));
    if (!names.length || names.some((arg) => arg.startsWith("-") || /[{}\s]/.test(arg)))
      refuse(`runs \`${tokens.join(" ")}\`, whose script selection Sniff cannot resolve`);
    return names.flatMap((pattern) =>
      scriptNames(scripts, pattern).flatMap((script) => expandScript(scripts, script, stack, cwd)),
    );
  }
  if (["npm", "pnpm", "yarn", "yarnpkg", "bun"].includes(name)) {
    const [sub = "", ...rest] = args;
    if (["test", "t", "tst"].includes(sub) && rest.every((arg) => SCRIPT_FLAGS.has(arg)))
      return expandScript(scripts, "test", stack, cwd);
    if (["run", "run-script", "rum", "urn"].includes(sub)) return named(rest);
    if (name !== "npm" && sub && !sub.startsWith("-") && name !== "bun")
      return named([sub, ...rest]);
    refuse(`runs \`${tokens.join(" ")}\`, which Sniff cannot resolve to a script`);
  }
  if (LAUNCHERS.has(name)) refuse(`runs \`${tokens.join(" ")}\`, which Sniff cannot resolve`);
  if (runner) return [classify(tokens)];
  const unsupported = unsupportedRunner(name, args);
  return [unsupported ? { tool: tokens.join(" "), unsupported } : { tool: tokens.join(" ") }];
}

function execLauncher(scripts: Scripts, name: string, args: string[]): string | undefined {
  const [sub = ""] = args;
  if (["npx", "bunx", "pnpx", "cross-env"].includes(name)) return name;
  if (name === "npm" && (sub === "exec" || sub === "x")) return `npm ${sub}`;
  if (!["pnpm", "yarn", "yarnpkg"].includes(name)) return undefined;
  if (sub === "exec" || sub === "dlx") return `${name} ${sub}`;
  if (!sub || sub.startsWith("-") || SCRIPT_COMMANDS.has(sub) || Object.hasOwn(scripts, sub))
    return undefined;
  return `${name} <bin>`;
}

function shorthandBinary(name: string, word: string, cwd: string | undefined): boolean {
  if (!cwd || !/^[a-z0-9][a-z0-9._-]*$/i.test(word)) return false;
  if ((name === "pnpm" ? PNPM_COMMANDS : YARN_COMMANDS).has(word)) return false;
  if (name !== "pnpm" && yarnMayRedirect(cwd, word)) return false;
  const bin = join(cwd, "node_modules", ".bin", word);
  return existsSync(bin) || existsSync(`${bin}.cmd`);
}

function yarnMayRedirect(cwd: string, word: string): boolean {
  const hasScript = (dir: string) => {
    const manifest: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const scripts = (manifest as { scripts?: Record<string, unknown> } | null)?.scripts;
    return typeof scripts === "object" && scripts !== null && Object.hasOwn(scripts, word);
  };
  try {
    for (let dir = cwd; ; dir = dirname(dir)) {
      const rc = join(dir, ".yarnrc.yml");
      if (existsSync(rc) && /^plugins\s*:/m.test(readFileSync(rc, "utf8"))) return true;
      const manifest = join(dir, "package.json");
      const declared = existsSync(manifest)
        ? (JSON.parse(readFileSync(manifest, "utf8")) as { workspaces?: unknown } | null)
            ?.workspaces
        : undefined;
      if (declared !== undefined) {
        const patterns = Array.isArray(declared)
          ? declared
          : (declared as { packages?: unknown } | null)?.packages;
        if (!Array.isArray(patterns) || hasScript(dir)) return true;
        for (const pattern of patterns) {
          if (typeof pattern !== "string" || !/^[\w.@-]+(?:\/[\w.@-]+)*(?:\/\*)?$/.test(pattern))
            return true;
          const base = join(dir, pattern.replace(/\/\*$/, ""));
          const members = pattern.endsWith("/*")
            ? existsSync(base)
              ? readdirSync(base, { withFileTypes: true })
                  .filter((entry) => entry.isDirectory())
                  .map((entry) => join(base, entry.name))
              : []
            : [base];
          for (const member of members)
            if (existsSync(join(member, "package.json")) && hasScript(member)) return true;
        }
      }
      if (dirname(dir) === dir) return false;
    }
  } catch {
    return true;
  }
}

function coverageCommand(name: string, args: string[]): number | undefined {
  const { booleans, commands } = COVERAGE[name] as (typeof COVERAGE)[string];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string;
    if (arg === "--") refuse(`forwards arguments through \`${name}\``);
    if (!arg.startsWith("-")) {
      if (commands.has(arg)) return undefined;
      if (args.indexOf(arg) !== index)
        refuse(
          `runs \`${name} ${args.join(" ")}\`, whose command Sniff cannot tell from ${name}'s options`,
        );
      return index;
    }
    const flag = /^(?:--([^=]+)|-([^-=]))(=.*)?$/.exec(arg);
    if (!flag) refuse(`passes \`${arg}\` to ${name}, which Sniff cannot interpret`);
    const [, long, short, inline] = flag as RegExpExecArray;
    if (inline !== undefined || long?.startsWith("no-")) continue;
    if (
      booleans.has((long ?? short ?? "").replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()))
    ) {
      if (args[index + 1] === "true" || args[index + 1] === "false") index++;
      continue;
    }
    if (args[index + 1] === undefined || args[index + 1]?.startsWith("-"))
      refuse(`passes \`${arg}\` to ${name} without a value`);
    index++;
  }
  return refuse(`runs \`${name}\` without a command`);
}

function resolveWitnessedScript(scripts: Scripts, cwd?: string): TestScript | { reason: string } {
  try {
    const expanded = expandScript(scripts, "test", [], cwd);
    const leaves = expanded.filter(
      (leaf): leaf is Extract<Leaf, { runner: ScriptRunner }> => "runner" in leaf,
    );
    if (!leaves.length) {
      const other = expanded.flatMap((leaf) =>
        "unsupported" in leaf && leaf.unsupported ? [leaf.unsupported] : [],
      )[0];
      refuse(
        other
          ? unsupportedReason(other)
          : "runs no Vitest, Jest or Mocha command that Sniff can identify",
      );
    }
    if (leaves.length > 1) refuse("runs the test runner more than once");
    const [leaf] = leaves as [Extract<Leaf, { runner: ScriptRunner }>];
    return { ...options(leaf.runner, leaf.args, leaf.glob, true), witness: true };
  } catch (error) {
    if (error instanceof Refusal) return { reason: `The test script ${error.message}.` };
    throw error;
  }
}

function resolveModeledScript(
  scripts: Scripts | undefined,
): TestScript | { reason: string } | undefined {
  const script = scripts?.test;
  if (script === undefined) return undefined;
  try {
    if (typeof script !== "string") refuse("is not a string");
    for (const hook of ["pretest", "posttest"]) {
      if (typeof scripts?.[hook] === "string")
        refuse(`has a \`${hook}\` lifecycle script, which Sniff cannot verify`);
    }
    const leaves = steps(tokenizeScript(script as string)).map(classify);
    const index = leaves.findIndex((leaf) => "runner" in leaf);
    const first = leaves[0];
    if (first && "launch" in first && index !== 0)
      refuse(
        `runs \`${first.launch}\` through a package manager or wrapper, whose native launch environment Sniff does not establish`,
      );
    if (index < 0) refuse("does not run Vitest, Jest or Mocha");
    if (first && "tool" in first && index !== 0)
      refuse(`runs \`${first.tool}\` before the tests, which Sniff does not run`);
    const leaf = leaves[index] as Extract<Leaf, { runner: ScriptRunner }>;
    if (leaves.slice(index + 1).some((step) => "runner" in step))
      refuse("runs the test runner more than once");
    return options(leaf.runner, leaf.args, leaf.glob);
  } catch (error) {
    if (error instanceof Refusal) return { reason: `The test script ${error.message}.` };
    throw error;
  }
}

export function isPlainScript(script: TestScript): boolean {
  return (
    script.config === undefined &&
    script.root === undefined &&
    script.dir === undefined &&
    script.projects.length === 0 &&
    !script.args?.length
  );
}

export function projectTestScript(
  cwd: string,
  runner: ScriptRunner,
  equivalence: Equivalence = "off",
): TestScript {
  const packagePath = join(cwd, "package.json");
  if (!existsSync(packagePath)) return { runner, projects: [] };
  const parsed = z
    .object({ scripts: z.record(z.string(), z.unknown()).optional() })
    .safeParse(JSON.parse(readFileSync(packagePath, "utf8")));
  if (!parsed.success) throw new Error("Cannot read the runner's package configuration");
  const script = resolveTestScript(parsed.data.scripts, equivalence, cwd);
  if (!script) return { runner, projects: [] };
  if ("reason" in script) throw new Error(script.reason);
  if (script.runner !== runner)
    throw new Error(`The test script runs ${script.runner}, not ${runner}.`);
  return script;
}

export function vitestOptions(script: TestScript): Record<string, string | string[]> {
  return Object.fromEntries(
    Object.entries({
      config: script.config,
      project: script.projects.length ? script.projects : undefined,
      root: script.root,
      dir: script.dir,
    }).filter((entry): entry is [string, string | string[]] => entry[1] !== undefined),
  );
}

export function jestOptions(script: TestScript): string[] {
  return [
    ...(script.config === undefined ? [] : [`--config=${script.config}`]),
    ...(script.ci === undefined ? [] : [script.ci ? "--ci" : "--no-ci"]),
    ...(script.root === undefined ? [] : [`--rootDir=${script.root}`]),
  ];
}
