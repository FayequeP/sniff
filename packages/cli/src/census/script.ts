import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export type ScriptRunner = "vitest" | "jest" | "mocha";

export interface TestScript {
  runner: ScriptRunner;
  config?: string;
  ci?: boolean;
  projects: string[];
  root?: string;
  dir?: string;
}

type Scripts = Record<string, unknown>;
type Leaf = { runner: ScriptRunner; args: string[] } | { tool: string } | { launch: string };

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

function classify(step: string[]): Leaf {
  const [command = "", ...args] = step;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(command))
    refuse(`sets the environment variable ${command.split("=")[0]}`);
  const name = command.split("/").at(-1) ?? command;
  if (name in UNSUPPORTED) {
    const marker = UNSUPPORTED[name];
    if (marker === null || args.includes(marker as string))
      refuse(
        `runs \`${name}${marker ? ` ${marker}` : ""}\`, which Sniff's census does not support`,
      );
  }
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

function options(runner: ScriptRunner, args: string[]): TestScript {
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
    const value = () => {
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

export function projectTestScript(cwd: string, runner: ScriptRunner): TestScript {
  const packagePath = join(cwd, "package.json");
  if (!existsSync(packagePath)) return { runner, projects: [] };
  const parsed = z
    .object({ scripts: z.record(z.string(), z.unknown()).optional() })
    .safeParse(JSON.parse(readFileSync(packagePath, "utf8")));
  if (!parsed.success) throw new Error("Cannot read the runner's package configuration");
  const script = resolveTestScript(parsed.data.scripts);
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
