import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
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
  requires?: string[];
  witness?: true;
}

type Scripts = Record<string, unknown>;
type Leaf =
  | { runner: ScriptRunner; args: string[] }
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
const SCRIPT_COMMANDS = new Set(["test", "t", "tst", "run", "run-script", "rum", "urn"]);

interface FlagTable {
  pass: Record<string, keyof Omit<TestScript, "runner">>;
  values: Set<string>;
  booleans: Set<string>;
  subcommands: Set<string>;
}

const FLAGS: Record<ScriptRunner, FlagTable> = {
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
  mocha: {
    pass: {},
    values: new Set(["reporter", "R"]),
    booleans: new Set(["color", "colors", "exit"]),
    subcommands: new Set(),
  },
};

class Refusal extends Error {}

const refuse = (message: string): never => {
  throw new Refusal(message);
};

export function tokenizeScript(script: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let started = false;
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
      if (started) tokens.push(current);
      current = "";
      started = false;
    } else if (char === "&" && script[index + 1] === "&") {
      if (started) tokens.push(current);
      tokens.push("&&");
      current = "";
      started = false;
      index++;
    } else if (/[|;&<>()$`\\]/.test(char)) {
      refuse(`uses shell syntax \`${char}\` that Sniff cannot classify`);
    } else {
      current += char;
      started = true;
    }
  }
  if (started) tokens.push(current);
  return tokens;
}

function steps(tokens: string[]): string[][] {
  const result: string[][] = [[]];
  for (const token of tokens) {
    if (token === "&&") result.push([]);
    else result.at(-1)?.push(token);
  }
  if (result.some((step) => step.length === 0)) refuse("has an empty command");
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
  if (runner) return { runner: name, args };
  if (TOOLS.has(name) || (name === "vite" && args[0] === "build")) return { tool: step.join(" ") };
  return refuse(
    `runs \`${step.join(" ")}\`, which Sniff cannot classify as a test run or a non-test step`,
  );
}

function options(runner: ScriptRunner, args: string[], witnessed = false): TestScript {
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
    if (witnessed && runner === "mocha" && (raw === "require" || raw === "r")) {
      script.requires = [...(script.requires ?? []), value()];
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
): TestScript | { reason: string } | undefined {
  const modeled = resolveModeledScript(scripts);
  if (equivalence === "off" || modeled === undefined) return modeled;
  if (!("reason" in modeled))
    return equivalence === "native" ? { ...modeled, witness: true } : modeled;
  return resolveWitnessedScript(scripts as Scripts);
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

function expandScript(scripts: Scripts, name: string, stack: string[]): Leaf[] {
  if (stack.includes(name) || stack.length > 8) refuse(`runs the script \`${name}\` recursively`);
  const body = scripts[name];
  if (typeof body !== "string") refuse(`runs the script \`${name}\`, which is not defined`);
  const leaves: Leaf[] = [];
  for (const hook of [`pre${name}`, name, `post${name}`]) {
    const text = scripts[hook];
    if (hook !== name && text === undefined) continue;
    if (typeof text !== "string") refuse(`has a \`${hook}\` script that is not a string`);
    for (const step of steps(tokenizeScript(text as string)))
      leaves.push(...expandStep(scripts, step, [...stack, name]));
  }
  return leaves;
}

function expandStep(scripts: Scripts, step: string[], stack: string[]): Leaf[] {
  const tokens = [...step];
  while (tokens[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens.shift();
  const [command = "", ...args] = tokens;
  if (!command) refuse("has an empty command");
  const name = command.split("/").at(-1) ?? command;
  if (name in COVERAGE) {
    const child = coverageCommand(name, args);
    return child ? expandStep(scripts, child, stack) : [{ tool: tokens.join(" ") }];
  }
  const scoped = (owned: string[]) => {
    if (owned.some((arg) => SCOPE_FLAGS.has(arg.split("=")[0] as string)))
      refuse(`runs \`${tokens.join(" ")}\` in another package or directory`);
  };
  const launcher = execLauncher(scripts, name, args);
  if (launcher) {
    const entry = EXEC[launcher] as (typeof EXEC)[string];
    if (entry.shorthand)
      refuse(
        `runs \`${tokens.join(" ")}\`, which ${name} can resolve to a built-in command or a workspace script before a binary; use \`${name} exec ${args[0]}\``,
      );
    const rest = launcher.includes(" ") ? args.slice(1) : args;
    let index =
      entry.separator === "required"
        ? rest.indexOf("--")
        : rest.findIndex((arg) => !arg.startsWith("-") || (entry.separator && arg === "--"));
    if (index < 0) index = rest.length;
    const prefix = rest.slice(0, index);
    const separated = rest[index] === "--";
    const child = separated ? rest.slice(index + 1) : rest.slice(index);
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
    return expandStep(scripts, child, stack);
  }
  if (args.includes("--") && name !== "npm") refuse(`forwards arguments through \`${name}\``);
  const runner = name === "vitest" || name === "jest" || name === "mocha";
  if (!runner) scoped(args.includes("--") ? args.slice(0, args.indexOf("--")) : args);
  const named = (rest: string[]) => {
    const names = rest.filter((arg) => !SCRIPT_FLAGS.has(arg));
    if (names.length !== 1 || names[0]?.startsWith("-"))
      refuse(`runs \`${tokens.join(" ")}\`, whose script selection Sniff cannot resolve`);
    return scriptNames(scripts, names[0] as string).flatMap((script) =>
      expandScript(scripts, script, stack),
    );
  };
  if (name === "nr") return named(args);
  if (["run-s", "run-p", "npm-run-all", "npm-run-all2"].includes(name)) {
    const names = args.filter((arg) => !RUN_ALL_FLAGS.has(arg));
    if (!names.length || names.some((arg) => arg.startsWith("-") || /[{}\s]/.test(arg)))
      refuse(`runs \`${tokens.join(" ")}\`, whose script selection Sniff cannot resolve`);
    return names.flatMap((pattern) =>
      scriptNames(scripts, pattern).flatMap((script) => expandScript(scripts, script, stack)),
    );
  }
  if (["npm", "pnpm", "yarn", "yarnpkg", "bun"].includes(name)) {
    const [sub = "", ...rest] = args;
    if (["test", "t", "tst"].includes(sub) && rest.every((arg) => SCRIPT_FLAGS.has(arg)))
      return expandScript(scripts, "test", stack);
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
  if (!sub || sub.startsWith("-") || SCRIPT_COMMANDS.has(sub) || typeof scripts[sub] === "string")
    return undefined;
  return `${name} <bin>`;
}

function coverageCommand(name: string, args: string[]): string[] | undefined {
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
      return args.slice(index);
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

function resolveWitnessedScript(scripts: Scripts): TestScript | { reason: string } {
  try {
    const expanded = expandScript(scripts, "test", []);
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
    return { ...options(leaf.runner, leaf.args, true), witness: true };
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
    return options(leaf.runner, leaf.args);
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
    script.projects.length === 0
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
  const script = resolveTestScript(parsed.data.scripts, equivalence);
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
